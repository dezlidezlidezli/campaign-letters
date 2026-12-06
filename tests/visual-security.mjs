// Every known way an AI-written element could break out of its box, run through the cleaner.
//   node tests/visual-security.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { scopeCss, cleanDeclarations, takeVisual } = await import(path.join(ROOT, "site/build/visual.mjs"));
const { JSDOM } = await import(path.join(ROOT, "node_modules/jsdom/lib/api.js"));
const doc = new JSDOM("").window.document;
let bad = 0;
const ok = (cond, msg) => { console.log(`${cond ? "✓" : "✗"} ${msg}`); if (!cond) bad++; };
const UNSAFE = /<|url\s*\(|attr\s*\(|image-set|@import|@keyframes|position:\s*fixed|z-index|(^|[},]\s*)\.custom-visual\s*[{,~+>]|\bbody\b|:root|--x|\b(red|tomato|window|visitedtext)\b|#[0-9a-f]{3}/i;
const css = {
  "style break-out": ".a{ </style><img src=x onerror=alert(1)> }",
  "sibling escape": ".custom-visual ~ form{display:none} .custom-visual + *{display:none}",
  "escaped url": ".a{background:\\75rl(http://e/x)}",
  "image-set": '.a{background-image:image-set("http://e/x.png" 1x)}',
  "fixed overlay": ".a{position:fixed;inset:0;z-index:99999}",
  "nested rule": ".a{ .b{color:red} padding:2px }",
  "keyframes": "@keyframes spin{from{color:red}} .a{animation:spin 1s}",
  "named-colour gradient": ".a{background-image:linear-gradient(red,blue)}",
  "custom property": ".a{--x:#f00;color:var(--x)}",
  "var fallback": ".a{color:var(--band, red)}",
  "uncommon colour name": ".a{color:tomato}",
  "escaped property": ".a{c\\olor:red}",
  "string with braces": '.a{font-family:"}body{display:none}"} .b{gap:2px}',
  "wrapper restyle": ".custom-visual{overflow:visible;contain:none} body{margin-top:-300px} :root{color:var(--ink)}",
  "unbalanced brackets": ".x:is( {color:var(--ink)} .y[a {color:var(--ink)} @media (min-width:1px { .z{color:var(--ink)} } .w{width:calc(1px}",
  "attr()": ".x{color:attr(title type(*));position:attr(title type(*))}",
  "system colours": ".x{color:window;background:VisitedText}",
};
for (const [name, c] of Object.entries(css)) ok(!UNSAFE.test(scopeCss(c)), `CSS: ${name}`);
ok(/\.custom-visual \.row \{ display: flex/.test(scopeCss(".row{display:flex;color:var(--band-ink)}")), "CSS: ordinary rules still pass");
ok(!UNSAFE.test(cleanDeclarations("color:red;position:fixed;background:\\75rl(x);color:attr(title)")), "style attribute: same rules");
const html = {
  "script": "<div><script>alert(1)</script></div>",
  "event handler": '<div onclick="alert(1)">x</div>',
  "svg link": '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  "mXSS via math/style": "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  "image": '<img src="https://e/x.png">',
  "id hijack": '<div id="name">x</div>',
  "svg animate": '<svg><animate attributeName="href" to="javascript:alert(1)"/></svg>',
};
// A pasted reply can't reach Object.prototype through "__proto__" keys
{ const { readReply } = await import(path.join(ROOT, "site/build/assemble.mjs"));
  const r = readReply("```yaml\nsubjects: [a]\nfields:\n  __proto__:\n    polluted: [yes]\n  constructor:\n    x: [y]\n```");
  const target = {}; Object.assign(target, r.data.fields);
  ok(!("polluted" in {}) && !Object.keys(r.data.fields).length && Object.getPrototypeOf(target) === Object.prototype, "Replies: __proto__ and constructor keys are dropped"); }
// Markup that changes meaning when the cleaned result is read again (found in the December audit)
for (const [name, h] of Object.entries({
  "MathML title with a comment": '<div>A timeline</div><math><title><!--</title></div><div style="position:fixed;inset:0">FAKE <video poster="//t.invalid/p.png"></video></div>--></title></math>',
  "comment in plain markup": "<div>a<!-- </div><plaintext> --></div>",
  "title outside svg": "<title><!--</title><div>x</div>--></title>",
})) { const r = takeVisual("```html\n" + h + "\n```", doc); ok(r.error || !/<!--|<title|<math|<video|<plaintext|position:\s*fixed/i.test(r.html), `HTML: ${name}`); }
// Unclosed comments or quotes in a selector can't comment out the page's own guard rules
ok(!/\/\*|"/.test(scopeCss('.a /* {color:var(--ink)}') + scopeCss('.a"x{gap:2px}')), "CSS: comment or quote in a selector is dropped");
ok(/margin: 12px/.test(scopeCss(".a{margin:12px")), "CSS: a reply cut off inside its last rule keeps the whole value");
for (const [name, h] of Object.entries(html)) { const r = takeVisual("```html\n" + h + "\n```", doc); ok(!/<script|onclick|onerror|javascript:|<img|id=|<animate|xlink/i.test(r.html || ""), `HTML: ${name}`); }
console.log(bad ? `\n${bad} unsafe.` : "\nNothing got through.");
process.exitCode = bad ? 1 : 0;
