// A custom element under the headline: the group describes it, their AI writes HTML and CSS,
// and this file makes the reply safe to put on the page (no scripts, no outside files, styles kept inside the element).

const TAGS = new Set(("div span p strong em b i small br ul ol li h2 h3 h4 figure figcaption table thead tbody tr th td time abbr mark sup sub "
  + "svg g rect circle ellipse line polyline polygon path text tspan defs lineargradient stop").split(" "));
// Drawing tags only count inside <svg>, and page tags only outside it: anything in another namespace
// (MathML, or a tag that changes meaning when the markup is read again) is dropped
const SVG_NS = "http://www.w3.org/2000/svg", HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_TAGS = new Set("svg g rect circle ellipse line polyline polygon path text tspan defs lineargradient stop".split(" "));
const ATTRS = new Set(("class style role colspan rowspan datetime title viewbox width height x y x1 y1 x2 y2 cx cy r rx ry d points fill stroke "
  + "stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity fill-opacity transform text-anchor dominant-baseline font-size "
  + "font-weight font-family letter-spacing xmlns preserveaspectratio offset stop-color gradientunits").split(" "));
export const WRAP = "custom-visual";

// ---- CSS rules: strict, because the page is sent to supporters and reads their names ----
// Only the page's own colour variables, which are checked for contrast in light and dark mode
const PAGE_VARS = new Set(["--band", "--band-ink", "--accent", "--accent-ink", "--ink", "--paper", "--surface", "--muted", "--line", "--display", "--body", "--radius"]);
const NAMED = new Set(("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen canvas canvastext linktext graytext highlight buttonface buttontext field fieldtext mark marktext accentcolor accentcolortext activetext visitedtext buttonborder selecteditem selecteditemtext window windowtext windowframe menu menutext infotext infobackground background threedface threedshadow threedhighlight threeddarkshadow threedlightshadow buttonhighlight buttonshadow activeborder activecaption inactiveborder inactivecaption inactivecaptiontext captiontext appworkspace scrollbar highlighttext").split(" "));
// Values that could load something from elsewhere, or escape the element
const OUTSIDE = /url\s*\(|attr\s*\(|env\s*\(|image-set|image\s*\(|src\s*\(|cross-fade|element\s*\(|\/\/|https?:|expression\s*\(|javascript:|@|\\|</i;
const BANNED_PROP = /^(behavior|-moz-binding|z-index|animation|animation-[a-z-]+|transition|transition-[a-z-]+|content|cursor|pointer-events|-webkit-user-modify)$/i;
// "c\olor:red" or "\75rl(…)": decode CSS escapes before anything is checked
const decode = (css) => String(css).replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => { const n = parseInt(h, 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; }).replace(/\\(.)/g, "$1");
// "(" without ")" would swallow the rest of the page's stylesheet
const balanced = (t) => { let p = 0, b = 0; for (const ch of t) { if (ch === "(") p++; else if (ch === ")" && --p < 0) return false; else if (ch === "[") b++; else if (ch === "]" && --b < 0) return false; } return !p && !b; };
export function cleanDeclarations(block) {
  return decode(block).replace(/\/\*[\s\S]*?(\*\/|$)/g, "").split(";").map(d => {
    const i = d.indexOf(":"); if (i < 0) return "";
    const prop = d.slice(0, i).trim().toLowerCase(), val = d.slice(i + 1).trim();
    if (!/^-?[a-z][a-z-]*$/.test(prop) || BANNED_PROP.test(prop) || !val) return "";   // no custom properties ("--x: red")
    if (OUTSIDE.test(val) || /["'{}]|\/\*/.test(val) || !balanced(val)) return "";
    if (prop === "position" && /fixed|sticky/i.test(val)) return "";
    // Every var() must be one of the page's own, with no fallback; then no colour may be left over
    let ok = true;
    const rest = val.replace(/var\(\s*(--[\w-]+)\s*\)/gi, (_, n) => { if (!PAGE_VARS.has(n.toLowerCase())) ok = false; return " "; });
    if (!ok || /var\s*\(/i.test(rest)) return "";
    if (/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|light-dark)\s*\(/i.test(rest)) return "";
    if ((rest.toLowerCase().match(/[a-z]+/g) || []).some(w => NAMED.has(w))) return "";
    return `${prop}: ${val}`;
  }).filter(Boolean).join("; ");
}
export const keepPageColours = cleanDeclarations;   // the style="" attribute goes through the same rules

// Pull the html and css out of a reply: ```html and ```css blocks, or one block with a <style> inside
export function readVisualReply(text) {
  const t = String(text || "");
  // A free plan sometimes stops before the closing ``` of the last block: take what's there
  const block = (lang) => { const m = t.match(new RegExp("```\\s*" + lang + "\\b[^\\n]*\\n([\\s\\S]*?)(```|$)", "i")); return m ? m[1] : ""; };
  let html = block("html"), css = block("css");
  // No html block: an unlabelled block (or plain markup) may be the html, but never a block labelled css
  if (!html) { const any = t.match(/```(?!\s*css\b)[^\n]*\n([\s\S]*?)(```|$)/i); html = any ? any[1] : (/<\w/.test(t.replace(/```\s*css\b[\s\S]*?(```|$)/i, "")) ? t.replace(/```\s*css\b[\s\S]*?(```|$)/i, "") : ""); }
  html = html.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_, c) => { css += "\n" + c; return ""; });
  if (!html.trim()) return { error: "There's no HTML in that reply. Copy the whole reply, including the parts in code boxes." };
  return { html: html.trim(), css: css.trim() };
}

// Keep only harmless tags and attributes
export function cleanHtml(html, doc = globalThis.document) {
  const tpl = doc.createElement("template");
  tpl.innerHTML = html;
  let removed = 0;
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) continue;                      // text
      if (n.nodeType !== 1) { n.remove(); continue; }      // comments and anything else that isn't an element
      const el = n, tag = el.tagName.toLowerCase();
      const ns = el.namespaceURI, rightNs = SVG_TAGS.has(tag) ? ns === SVG_NS : ns === HTML_NS;
      if (!TAGS.has(tag) || !rightNs) {
        removed++;
        if (/^(script|style|iframe|object|embed|link|meta|form|input|button|img|video|audio|a|base|foreignobject|use|image|math|title|desc|textarea|select|option|template|noscript|noembed|noframes|xmp|plaintext|listing|svg)$/.test(tag) || (ns !== HTML_NS && ns !== SVG_NS)) el.remove();
        else { walk(el); el.replaceWith(...el.childNodes); }
        continue;
      }
      for (const a of [...el.attributes]) {
        const n = a.name.toLowerCase();
        const ok = ATTRS.has(n) || n.startsWith("aria-");
        if (!ok || (n !== "style" && /javascript:|url\s*\(/i.test(a.value))) { el.removeAttribute(a.name); if (!ok && !n.startsWith("data-")) removed++; }
        else if (/^(fill|stroke|stop-color)$/.test(n) && !/^\s*(none|currentcolor|transparent|var\(--[\w-]+\))\s*$/i.test(a.value)) el.setAttribute(n, "currentColor");
        else if (n === "style") el.setAttribute("style", cleanDeclarations(a.value));
      }
      walk(el);
    }
  };
  walk(tpl.content);
  const box = doc.createElement("div");
  box.append(tpl.content.cloneNode(true));
  return { html: box.innerHTML.trim(), removed };
}

// Put every rule inside .custom-visual so the element can't restyle the form or the letter
export function scopeCss(css) {
  // Strings and comments go first (a "}" inside a string would end a rule early), and nothing may contain "<"
  const src = decode(String(css || "")).replace(/\/\*[\s\S]*?(\*\/|$)/g, "").replace(/"[^"]*"|'[^']*'/g, '""').replace(/</g, "");
  let out = "", i = 0;
  const scopeSel = (sel) => sel.split(",").map(x => x.trim()).filter(Boolean).map(x => {
    if (/^(:root|html|body)\b/.test(x)) return "";   // page-wide rules are dropped, not moved onto the wrapper
    x = x.replace(new RegExp("^\\." + WRAP + "\\b"), "").trim();
    if (!x || /^[~+>]/.test(x) || /\/\*|["'\\]/.test(x) || !balanced(x)) return "";   // the wrapper itself stays as the page sets it; "~ form" reaches outside
    return `.${WRAP} ${x}`;
  }).filter(Boolean).join(", ");
  while (i < src.length) {
    const open = src.indexOf("{", i);
    if (open < 0) break;
    // "@layer a, b;" and other statements without a block don't swallow the next rule
    let head = src.slice(i, open); head = head.slice(head.lastIndexOf(";") + 1).trim();
    let depth = 1, j = open + 1;
    while (j < src.length && depth) { if (src[j] === "{") depth++; else if (src[j] === "}") depth--; j++; }
    const body = src.slice(open + 1, depth ? j : j - 1);   // a reply cut off inside its last rule keeps what's there
    if (/^@media\b/i.test(head) && !/[{}]/.test(head) && balanced(head)) { const inner = scopeCss(body); if (inner) out += `${head} {\n${inner}\n}\n`; }
    else if (!head.startsWith("@") && head && !/[{}]/.test(head) && scopeSel(head)) {
      const decls = cleanDeclarations(body.replace(/\{[^{}]*\}/g, ""));   // nested rules are dropped
      if (decls) out += `${scopeSel(head)} { ${decls} }\n`;
    }
    i = j;
  }
  return out.trim();
}

// The whole thing: reply text → { html, css, removed } or { error }
export function takeVisual(text, doc) {
  const r = readVisualReply(text);
  if (r.error) return r;
  const c = cleanHtml(r.html, doc);
  // Read the cleaned markup again: if cleaning it a second time changes anything, it's a trick, not a design
  if (c.html && cleanHtml(c.html, doc).html !== c.html) return { error: "That reply has markup that couldn't be made safe. Ask your AI for plain HTML and CSS." };
  if (!c.html) return { error: "Nothing usable was left in that reply after removing scripts and outside files. Ask your AI for plain HTML and CSS." };
  return { html: `<div class="${WRAP}">${c.html}</div>`, css: scopeCss(r.css), removed: c.removed };
}
