// Engine core: validate a campaign and render its page. Pure functions, no file or network access,
// so the same code runs in Node (tools/), in the browser (the builder) and in the Worker (hosting).
import { DISPLAY_FONTS } from "./fonts-data.mjs";
const ADDRESS_STATUSES = ["confirmed", "brief", "guessed", "unrecorded"];
const LEDGER_STATUSES = ["verified", "brief", "unverified"];
const FIRST_PERSON = /\b(I|I'm|I've|I'd|[Mm]e|[Mm]y)\b/;
const PLAIN_EMAIL = /^[A-Za-z0-9._+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

// Every string in an object, with its path, for content-wide scans.
function strings(obj, at = "", out = []) {
  if (typeof obj === "string") out.push([at, obj]);
  else if (Array.isArray(obj)) obj.forEach((v, i) => strings(v, `${at}[${i}]`, out));
  else if (obj && typeof obj === "object") Object.entries(obj).forEach(([k, v]) => strings(v, at ? `${at}.${k}` : k, out));
  return out;
}

/* Validate the content file. Returns { errors, warnings, notes }. Errors fail the build. */
// opts.hosted: the campaign will be served by the hosting Worker (no raw HTML visuals, site_url set by the host).
export function validate(raw, ledger, opts = {}) {
  const errors = [], warnings = [], notes = [];
  const err = (m) => errors.push(m), warn = (m) => warnings.push(m);
  const need = (cond, m) => { if (!cond) err(m); return !!cond; };
  const list = (v) => Array.isArray(v) ? v : [];

  for (const k of ["slug", "site_url", "title", "headline", "intro", "description", "og_alt", "share_text", "campaign_inbox", "lead", "writer", "arguments", "asks", "pools", "recipients", "colors"])
    need(raw[k] !== undefined && raw[k] !== null && raw[k] !== "", `Missing required field: ${k}`);
  if (errors.length) return { errors, warnings, notes };

  // An unquoted comma inside a { … } line silently splits a value into a stray key. Catch it.
  const KNOWN = {
    "lead.options": ["id", "label", "argument", "text"],
    "recipients.people": ["name", "title", "surname", "greet_as", "role", "groups", "to", "to_status", "cc", "cc_status", "exclude", "source", "note"],
    "recipients.options": ["id", "label", "groups", "greetings"],
    "personal.year.options": ["value", "label", "about"],
  };
  for (const [where, keys] of Object.entries(KNOWN)) {
    const arr = where.split(".").reduce((o, k) => (o ? o[k] : undefined), raw) || [];
    arr.forEach((o, i) => { if (o && typeof o === "object") Object.keys(o).filter(k => !keys.includes(k)).forEach(k => err(`${where}[${i}] has an unknown field "${k}". If it's part of a value, put that value in "quotes".`)); });
  }
  (function nulls(o, at) {
    if (o === null && !/^(subject_keyword|visual)$/.test(at)) err(`${at} is empty. If a value contains a comma or colon, put it in "quotes".`);
    else if (o && typeof o === "object") Object.entries(o).forEach(([k, v]) => nulls(v, at ? `${at}.${k}` : k));
  })(raw, "");

  need(/^https?:\/\/.+\/$/.test(raw.site_url), "site_url must be an absolute URL ending in /");
  need(/^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/.test(raw.slug || ""), "slug must be 3-50 lowercase letters, numbers or hyphens");
  if (opts.hosted && raw.visual && raw.visual.type !== "strip") err("Hosted campaigns can only use the strip visual");
  need(PLAIN_EMAIL.test(raw.campaign_inbox), "campaign_inbox is not a plain email address");
  for (const k of ["band", "band_ink", "accent", "accent_dark"]) need(/^#[0-9a-fA-F]{6}$/.test(raw.colors[k] || ""), `colors.${k} must be a #rrggbb colour`);
  // Text on the band must be readable: white (or the ink colour) on a solid band, the colour itself on the paper band
  const lum = (h) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  if (/^#[0-9a-f]{6}$/i.test((raw.colors || {}).band || "") && /^#[0-9a-f]{6}$/i.test((raw.colors || {}).band_ink || "")) {
    const paper = (raw.theme || {}).band === "paper";
    const r = paper ? ratio(raw.colors.band, "#f6f2ea") : ratio(raw.colors.band, raw.colors.band_ink);
    if (r < 4.5) err(`colors.band: the page colour is too light to read ${paper ? "on the paper band" : "white text on"} (contrast ${r.toFixed(1)}:1, needs 4.5:1). Pick a darker colour on Design and publish.`);
  }
  if (/[.!?]\s+\S/.test(raw.intro.trim().replace(/[.!?]$/, ""))) warn("intro looks like more than one sentence");

  if (raw.variety && !["standard", "more"].includes(raw.variety)) err('variety must be "standard" or "more"');
  if (raw.theme) {
    const t = raw.theme;
    if (t.font && !FONTS[t.font]) err(`theme.font must be one of ${Object.keys(FONTS).join(", ")}`);
    if (t.corners && !["square", "round"].includes(t.corners)) err('theme.corners must be "square" or "round"');
    if (t.band && !["solid", "paper"].includes(t.band)) err('theme.band must be "solid" or "paper"');
  }

  // Arguments
  const args = raw.arguments || {};
  const argIds = Object.keys(args);
  for (const [id, a] of Object.entries(args)) {
    need(list(a.primary).length >= 2, `arguments.${id}: needs at least 2 primary variants`);
    need(list(a.secondary).length >= 2, `arguments.${id}: needs at least 2 secondary variants`);
    need(list(a.primary).some(t => FIRST_PERSON.test(t)), `arguments.${id}: needs a first-person ("I…") primary variant`);
    need(list(a.secondary).some(t => FIRST_PERSON.test(t)), `arguments.${id}: needs a first-person ("I…") secondary variant`);
  }
  // Every argument id referenced anywhere must exist (letters silently drop missing ones otherwise)
  const refs = [];
  list(raw.lead.options).forEach(o => refs.push([`lead option "${o.id}"`, o.argument]));
  refs.push(["fallback_primary", raw.fallback_primary]);
  list(raw.always).forEach(a => refs.push(["always", a]));
  list(raw.sometimes).forEach(s => refs.push(["sometimes", s.argument]));
  for (const [where, id] of refs) need(argIds.includes(id), `${where} refers to argument "${id}", which doesn't exist`);
  const used = new Set(refs.map(r => r[1]));
  argIds.filter(id => !used.has(id)).forEach(id => warn(`argument "${id}" is never used`));
  list(raw.sometimes).forEach(s => need(typeof s.chance === "number" && s.chance > 0 && s.chance <= 1, `sometimes "${s.argument}": chance must be between 0 and 1`));

  // Lead question
  const L = raw.lead;
  need(L.question, "lead.question is missing");
  const leadIds = list(L.options).map(o => o.id);
  need(leadIds.length >= 2, "lead.options needs at least 2 options");
  need(new Set(leadIds).size === leadIds.length, "lead.options ids must be unique");
  list(L.options).forEach(o => need(o.id && o.label && o.text && /^[a-z0-9-]+$/.test(o.id), `lead option ${JSON.stringify(o.id)} needs a lowercase id, label and text`));
  if (raw.variety !== "more") need(list(L.leads).length >= 2, "lead.leads needs at least 2 entries");   // builder letters don't use lead-ins
  need(list(L.tails).length >= 1, "lead.tails needs at least 1 entry (use \"\" for none)");
  need(Number.isInteger(L.max_supporting) && L.max_supporting >= 0, "lead.max_supporting must be a whole number");
  if (L.plans) need(L.plans.label && list(L.plans.lines).length, "lead.plans needs a label and lines");

  // Personal section
  const per = raw.personal || {};
  list(per.identities && per.identities.options).forEach(o => need(o.id && o.label && list(o.lines).length, `identity ${JSON.stringify(o.id)} needs id, label and lines`));

  // Campaign-designed fields
  const KINDS = { checks: ["paragraph"], choice: ["paragraph"], text: ["sentence", "signature"] };
  const inIds = new Set();
  list(raw.inputs).forEach((inp, i) => {
    const at = `inputs[${i}] ${JSON.stringify(inp.label || inp.id || "")}`;
    if (!need(inp.id && /^[a-z0-9-]+$/.test(inp.id) && !inIds.has(inp.id), `${at}: needs a unique lowercase id`)) return;
    inIds.add(inp.id);
    need(inp.label, `${at}: needs a label`);
    if (!need(KINDS[inp.kind], `${at}: kind must be checks, choice or text`)) return;
    need(KINDS[inp.kind].includes(inp.effect), `${at}: a ${inp.kind} field can't have the effect "${inp.effect}"`);
    need(!inp.place || ["main", "more"].includes(inp.place), `${at}: place must be main or more`);
    if (inp.effect === "paragraph") {
      need(list(inp.options).length >= 1, `${at}: needs options`);
      list(inp.options).forEach(o => need(o.id && /^[a-z0-9-]+$/.test(o.id) && o.label && list(o.lines).length, `${at}: option ${JSON.stringify(o.label || o.id)} needs an id, label and paragraph versions`));
    }
    if (inp.effect === "sentence") need(list(inp.templates).length && list(inp.templates).every(t => t.includes("{value}")), `${at}: needs sentence versions containing {value}`);
  });

  // Asks
  const asks = list(raw.asks);
  need(asks.filter(a => a.required).length === 1, "asks: exactly one ask must be required: true");
  asks.forEach((a, i) => need(list(a.list).length && list(a.prose).length, `asks[${i}] needs list and prose forms`));
  need(Number.isInteger(raw.min_asks) && raw.min_asks >= 1 && raw.min_asks <= asks.length, "min_asks must be between 1 and the number of asks");

  // Pools
  const P = raw.pools;
  for (const k of ["subjects", "openers", "topics", "ask_first", "supporting_leads", "ask_leads", "ask_prose", "signoffs"])
    need(list(P[k]).length, `pools.${k} is empty`);
  need(P.closings && list(P.closings.long).length && list(P.closings.short).length, "pools.closings needs long and short lists");
  if (list(P.subjects).length < 20) err(`pools.subjects has ${list(P.subjects).length}; at least 20 are needed so subject lines vary`);
  if (new Set(list(P.subjects)).size !== list(P.subjects).length) err("pools.subjects has duplicates");
  list(P.signoffs).forEach(s => { if (/thank/i.test(s)) err(`Sign-off "${s}" thanks the reader; these were removed for midsems`); if (!/,$/.test(s)) err(`Sign-off "${s}" should end with a comma`); });
  list(P.ask_leads).forEach(s => need(/:$/.test(s), `ask lead "${s}" should end with ":"`));
  list(P.openers).forEach(s => (s.match(/\{(\w+)\}/g) || []).forEach(m => need(["{name}", "{who}"].includes(m), `opener uses unknown slot ${m}`)));
  // Recipients shouldn't be able to filter every letter with one rule, so subjects must not share a word
  if (raw.subject_keyword) warn("subject_keyword is set: a word in every subject lets recipients filter out every letter with one rule");
  const common = commonSubjectWord(list(P.subjects));
  if (common) warn(`"${common.word}" is in ${common.share}% of subject lines, which makes the letters easy to filter. Vary the subjects more.`);

  // Leftover placeholders and do-not-mention terms, across every string in the file
  if (raw.variety === "more") {
    // Every piece of wording is at least a short sentence
    for (const a of raw.arguments ? Object.entries(raw.arguments) : []) for (const k of ["primary", "secondary", "extra"]) list(a[1][k]).forEach(t => { if (String(t).trim().split(/\s+/).length < 3) err(`arguments.${a[0]}.${k}: "${t}" is too short to be a sentence`); });
    // Any supporter may get any subject line, so one that names a kind of writer is wrong for the others
    const kindRe = writerSubjectRe(raw);
if (kindRe) for (const sub of [...new Set(list((raw.pools || {}).subjects))]) if (kindRe.test(sub)) err(`pools.subjects: "${sub}" describes the writer, but any supporter may get any subject line. Reword it so it fits everyone.`);
    // List asks follow "I ask the Council to:", so each starts with what to do, not "I" or "Please"
    (raw.asks || []).forEach((a, i) => (a.list || []).forEach(t => { if (/^(I|I'm|Please|We)\b/.test(String(t))) err(`asks[${i}].list: "${t}" should start with what to do (like "Keep…"), because it follows "I ask … to:"`); }));
  }
  // The custom element is code, not letter text: its spacing and braces are fine
  const all = strings(raw).filter(([p]) => !p.startsWith("do_not_mention") && !/^visual\.(html|css)$/.test(p));
  // A custom element is code: whatever made it, it must not be able to run script or load anything
  if (raw.visual && raw.visual.type === "html") {
    const h = String(raw.visual.html || ""), c = String(raw.visual.css || "");
    if (/<!--|<\s*\/?\s*(script|style|iframe|object|embed|link|meta|img|a|form|input|button|base|foreignobject|use|image|math|title|desc|textarea|select|template|noscript|noembed|noframes|xmp|plaintext|listing|video|audio)\b|[\s/"']on\w+\s*=|javascript:|[\s/"']id\s*=|url\s*\(|https?:/i.test(h)) err("visual.html has something that isn't allowed (scripts, links, images, ids or event handlers). Paste the element's reply again.");
    if (/<|url\s*\(|@import|image-set|https?:|\/\/|\\|expression\s*\(/i.test(c)) err("visual.css has something that isn't allowed (outside files or markup). Paste the element's reply again.");
  }
  for (const [p, s] of all) {
    if (/\[(?:Your|TODO|TBC)|TODO|\bXXX\b|\{\{/.test(s)) err(`${p}: leftover placeholder in "${s}"`);
    if (!p.startsWith("pools.openers") && !/^inputs\[\d+\]\.templates/.test(p) && /\{\w+\}/.test(s)) err(`${p}: unexpected {slot} in "${s}"`);
    if (/  /.test(s)) err(`${p}: double space in "${s}"`);
  }
  for (const term of list(raw.do_not_mention)) {
    const re = new RegExp(`\\b${String(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    for (const [p, s] of strings(raw).filter(([p]) => !p.startsWith("do_not_mention"))) if (re.test(s.replace(/<[^>]*>/g, " "))) err(`${p} mentions "${term}", which is on the do-not-mention list`);
  }

  // Recipients
  const R = raw.recipients;
  const people = list(R.people);
  const groups = new Set(people.flatMap(p => list(p.groups)));
  need(list(R.options).length >= 1, "recipients.options is empty");
  list(R.options).forEach(o => {
    need(o.id && /^[a-z0-9-]+$/.test(o.id) && o.label, `recipient option ${JSON.stringify(o.id)} needs a lowercase id and label`);
    need(list(o.greetings).length, `recipient option "${o.id}" needs greetings`);
    list(o.groups).forEach(g => need(groups.has(g), `recipient option "${o.id}" uses group "${g}", which no recipient is in`));
  });
  people.forEach((p, i) => {
    const who = p.name || p.role || `people[${i}]`;
    need(p.to && PLAIN_EMAIL.test(p.to), `${who}: "to" must be a plain email address`);
    if (p.cc) need(PLAIN_EMAIL.test(p.cc), `${who}: "cc" must be a plain email address`);
    need(ADDRESS_STATUSES.includes(p.to_status), `${who}: to_status must be one of ${ADDRESS_STATUSES.join(", ")}`);
    if (p.cc) need(ADDRESS_STATUSES.includes(p.cc_status), `${who}: cc_status must be one of ${ADDRESS_STATUSES.join(", ")}`);
    need(list(p.groups).length, `${who}: needs at least one group`);
  });
  const compiled = compileRecipients(raw);
  compiled.forEach(o => need(o.to.length, `recipient option "${o.id}" has nobody to send to`));
  if (compiled.length > 1 && compiled[0].to.length > Math.min(...compiled.map(o => o.to.length))) warn("The first recipient option (selected on load) should be the smallest");
  const shaky = [];
  people.filter(p => !p.exclude).forEach(p => {
    if (["guessed", "unrecorded"].includes(p.to_status)) shaky.push(`${p.to} (${p.to_status})`);
    if (p.cc && ["guessed", "unrecorded"].includes(p.cc_status)) shaky.push(`${p.cc} (${p.cc_status})`);
  });
  if (shaky.length) warn(`${shaky.length} recipient address(es) not confirmed yet; check them before launch:\n      ${shaky.join("\n      ")}`);
  people.filter(p => p.exclude).forEach(p => notes.push(`Excluded: ${p.name || p.to} (${p.exclude})`));

  // Fact ledger
  if (!ledger) warn("No ledger.yaml next to the campaign file");
  else {
    const claims = list(ledger.claims);
    claims.forEach((c, i) => {
      need(c.id && c.claim, `ledger claims[${i}] needs id and claim`);
      need(LEDGER_STATUSES.includes(c.status), `ledger "${c.id}": status must be one of ${LEDGER_STATUSES.join(", ")}`);
      if (c.status === "verified") need(/^https?:\/\//.test(c.source || ""), `ledger "${c.id}": verified claims need a source URL`);
    });
    const unv = claims.filter(c => c.status === "unverified");
    if (unv.length) notes.push(`Ledger has ${unv.length} unverified claim(s), which must stay out of letters: ${unv.map(c => c.id).join(", ")}`);
    notes.push(`Ledger: ${claims.filter(c => c.status === "verified").length} verified, ${claims.filter(c => c.status === "brief").length} from the brief, ${unv.length} unverified`);
  }
  return { errors, warnings, notes };
}

const greetName = (p) => p.greet_as || (p.title && p.surname ? `${p.title} ${p.surname}` : (p.name || p.role).split(" ")[0]);

export function compileRecipients(raw) {
  const people = (raw.recipients.people || []).filter(p => !p.exclude);
  return (raw.recipients.options || []).map(o => {
    const entries = people.filter(p => (p.groups || []).some(g => (o.groups || []).includes(g)));
    // Each address once, whatever its capitals; anyone already in To isn't copied in Cc as well
    const uniq = (a) => { const seen = new Set(); return a.filter(x => { const k = String(x).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };
    const to = uniq(entries.map(p => p.to)), toKeys = new Set(to.map(x => String(x).toLowerCase()));
    return {
      id: o.id, label: o.label, greetings: o.greetings || [],
      to,
      cc: uniq(entries.filter(p => p.cc).map(p => p.cc)).filter(x => !toKeys.has(String(x).toLowerCase())),
      // Builder campaigns: someone without a name means a group greeting, not "Dear … and Board"
      greetNames: entries.map(p => raw.variety === "more" && !p.greet_as && !p.name ? "" : greetName(p)),
    };
  });
}

// The data the runtime sees: only what letters and the page need (no address statuses or notes).
export function runtimeData(raw) {
  const per = raw.personal || {};
  return {
    title: raw.title,
    share_text: raw.share_text,
    storage_prefix: raw.storage_prefix || raw.slug,
    variety: raw.variety === "more" ? "more" : "standard",
    third_party: ((raw.personal || {}).year ? raw.personal.year.options : []).filter(o => o.about === "other").map(o => o.value),
    stage_labels: Object.fromEntries(((raw.personal || {}).year ? raw.personal.year.options : []).map(o => [o.value, o.label])),
    campaign_inbox: raw.campaign_inbox,
    writer: raw.writer,
    lead: {
      max_supporting: raw.lead.max_supporting,
      options: raw.lead.options.map(({ id, label, text, argument }) => ({ id, label, text, argument, ...(optionFor(raw, label) ? { for: optionFor(raw, label) } : {}) })),
      plans: raw.lead.plans ? { lines: raw.lead.plans.lines } : null,
      leads: raw.lead.leads,
      tails: raw.lead.tails.map(t => t || ""),
    },
    identities: ((per.identities && per.identities.options) || []).map(({ id, lines }) => ({ id, lines })),
    inputs: (raw.inputs || []).map(i => ({ id: i.id, kind: i.kind, effect: i.effect, templates: i.templates || [],
      options: (i.options || []).map(o => ({ id: o.id, lines: o.lines || [], ...(optionFor(raw, o.label) ? { for: optionFor(raw, o.label) } : {}) })) })),
    arguments: Object.entries(raw.arguments).map(([id, a]) => ({ id, primary: a.primary, extra: a.extra || [], secondary: a.secondary })),
    fallback_primary: raw.fallback_primary,
    always: raw.always || [],
    sometimes: raw.sometimes || [],
    asks: raw.asks.map(a => ({ required: !!a.required, list: a.list, prose: a.prose })),
    min_asks: raw.min_asks,
    pools: { ...raw.pools, openers: raw.pools.openers.map(t => t || "") , supporting_leads: raw.pools.supporting_leads.map(t => t || "") },
    recipients: compileRecipients(raw),
  };
}

// Headline type styles a campaign can pick. "poster" is the Save Our Midsems look and the default.
export const FONTS = {
  poster:    { name: "Poster",    family: "Archivo", css: "Archivo:wdth,wght@62..100,700..900", stack: '"Archivo", "Arial Narrow", "Helvetica Neue", Arial, sans-serif', stretch: "62%", weight: 900, upper: true, leading: ".86", canvas: "extra-condensed 900" },
  editorial: { name: "Editorial", family: "Fraunces", css: "Fraunces:opsz,wght@9..144,700..900", stack: '"Fraunces", Georgia, "Times New Roman", serif', stretch: "100%", weight: 900, upper: false, leading: ".95", canvas: "900" },
  friendly:  { name: "Friendly",  family: "Bricolage Grotesque", css: "Bricolage+Grotesque:opsz,wght@12..96,700..800", stack: '"Bricolage Grotesque", "Trebuchet MS", Arial, sans-serif', stretch: "100%", weight: 800, upper: false, leading: ".95", canvas: "800" },
  heavy:     { name: "Heavy",     family: "Anton", css: "Anton", stack: '"Anton", Impact, "Arial Narrow", sans-serif', stretch: "100%", weight: 400, upper: true, leading: ".95", canvas: "400" },
};
// The headline font is built into the page itself, so a published page loads nothing from elsewhere
function fontFace(key) {
  const f = DISPLAY_FONTS[key] || DISPLAY_FONTS.poster;
  return `@font-face { font-family: "${f.family}"; font-style: normal; font-weight: ${f.weight};${f.stretch ? ` font-stretch: ${f.stretch};` : ""} font-display: swap; src: url(data:font/woff2;base64,${f.woff2}) format("woff2"); }`;
}
export function themeOf(raw) {
  const t = raw.theme || {};
  const font = FONTS[t.font] || FONTS.poster;
  return { key: FONTS[t.font] ? t.font : "poster", font, upper: t.uppercase == null ? font.upper : !!t.uppercase,
    radius: t.corners === "round" ? "12px" : "3px", band: t.band === "paper" ? "paper" : "solid" };
}

// The most common meaningful word across subject lines, if it's in more than 60% of them
const SUBJECT_STOP = new Set("a an the to of in on at for and or but with about from please my our your is are be not no this that it its i we".split(" "));
export function commonSubjectWord(subjects) {
  if (subjects.length < 5) return null;
  const count = {};
  subjects.forEach(x => new Set((x.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) || []).filter(w => !SUBJECT_STOP.has(w))).forEach(w => { count[w] = (count[w] || 0) + 1; }));
  const [word, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0] || [];
  return word && n / subjects.length > 0.6 ? { word, share: Math.round(100 * n / subjects.length) } : null;
}

// Subject lines that present the sender ("a local resident", "a nurse's view", "a young person asks"): wrong for other kinds of writer
export function writerSubjectRe(raw) {
  const kinds = [...new Set([...(((raw.personal || {}).year || {}).options || []).map(o => String(o.label || "").toLowerCase()), String((raw.writer || {}).noun || "").toLowerCase()].filter(k => k && k.length > 3))];
  const K = kinds.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  // "a local resident", "from a parent", "a nurse's view", "a young person asks": phrases that present the sender
  return kinds.length > 1 ? new RegExp(`\\b(a|an|one|from|as)\\s+([a-z]+\\s+)?(${K})\\b|\\b(${K})('s|’s|\\s+(writes|asks|speaks|says|here))\\b`, "i") : null;
  }

// An option labelled for one kind of writer ("Nurse: I have worked nights") belongs to that "Who are you?" answer only
export function optionFor(raw, label) {
  const m = String(label || "").match(/^([^:]{2,40}):\s/); if (!m) return "";
  const norm = (t) => String(t).toLowerCase().trim().replace(/s$/, "");
  const kind = (((raw.personal || {}).year || {}).options || []).find(o => norm(o.label) === norm(m[1]));
  return kind ? kind.value : "";
}

export const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function visualHtml(v) {
  if (!v) return { html: "", css: "" };
  if (v.type === "html") return { html: v.html || "", css: v.css || "" };
  if (v.type !== "strip") throw new Error(`Unknown visual type "${v.type}"`);
  const cells = v.cells.map(c => typeof c === "object" ? c : { label: String(c) });
  const cols = cells.reduce((n, c) => n + (c.span || 1), 0);
  const cellHtml = cells.map(c => `<div class="wk${c.highlight ? " brk" : ""}"${c.span > 1 ? ` style="grid-column: span ${c.span}"` : ""}>${esc(c.label)}</div>`).join("");
  const cap = (v.caption || []).map(t => `<span>${esc(t)}</span>`).join("");
  return {
    html: `    <div class="strip" aria-label="${esc(v.label || "")}">
      <div class="weeks" style="--cols: ${cols}" aria-hidden="true">${cellHtml}</div>
      ${cap ? `<div class="strip-cap">${cap}</div>` : ""}
    </div>`,
    css: "",
  };
}

// files: { template, runtime, compose } — the engine's source files as text.
export function renderPage(raw, files) {
  const tpl = files.template;
  const runtime = files.compose + "\n" + files.runtime;
  const per = raw.personal || {};
  const vis = visualHtml(raw.visual);
  const chip = (group, id, label) => `<label class="chip"><input type="checkbox" id="${group}-${esc(id)}" value="${esc(id)}"><span>${esc(label)}</span></label>`;
  const opts = compileRecipients(raw);
  const select = (id, f) => `            <div class="field">
              <label for="${id}">${esc(f.label)}</label>
              <select id="${id}">
                <option value="">Prefer not to say</option>
${f.options.map(o => typeof o === "object" ? `                <option value="${esc(o.value)}">${esc(o.label)}</option>` : `                <option>${esc(o)}</option>`).join("\n")}
              </select>
            </div>`;
  const parts = [];
  const selects = [per.year && select("stage", per.year), per.group && select("college", per.group)].filter(Boolean);
  if (selects.length) parts.push(`          <div class="row">\n${selects.join("\n")}\n          </div>`);
  if (per.identities && per.identities.options && per.identities.options.length) parts.push(`          <div class="field">
            <span class="lbl" id="idLbl">${esc(per.identities.label || "Any of these apply?")}</span>
            <div class="chips" id="ident" role="group" aria-labelledby="idLbl">${per.identities.options.map(o => chip("id", o.id, o.label)).join("")}</div>
          </div>`);
  parts.push(`          <div class="field">
            <label for="own">In your own words</label>
            <textarea id="own" maxlength="600" placeholder="${esc(per.own_words_placeholder || "How would this affect you?")}"></textarea>
          </div>`);
  if (per.student_number) parts.push(`          <div class="field">
            <label for="uid">${esc(per.student_number.label)}</label>
            <input type="text" id="uid" maxlength="20" autocomplete="off" placeholder="${esc(per.student_number.placeholder || "")}">
          </div>`);

  const T = themeOf(raw);
  // Optional page wording, footer and logo (the builder's "Wording and footer"); blank keeps the default
  const pg = raw.page || {};
  const httpsUrl = (u) => /^https:\/\/[^\s"<>]+$/.test(String(u || "")) ? String(u) : "";
  const contact = String(pg.contact || "").trim();
  const contactHtml = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? `<a href="mailto:${esc(contact)}">${esc(contact)}</a>` : httpsUrl(contact) ? `<a href="${esc(contact)}" rel="noopener">${esc(contact.replace(/^https:\/\//, ""))}</a>` : esc(contact);
  const footer = [pg.authorised ? `<p>${esc(pg.authorised)}</p>` : "", contact ? `<p>Contact: ${contactHtml}</p>` : ""].filter(Boolean).join("");
  // Campaign-designed fields: "main" ones get their own section of the form, "more" ones go under "Make it more personal"
  const inputHtml = (inp, main) => {
    const id = `in-${esc(inp.id)}`;
    let control = "";
    if (inp.kind === "checks") control = `<div class="chips" id="${id}" role="group" aria-label="${esc(inp.label)}">${(inp.options || []).map(o => `<label class="chip"${optionFor(raw, o.label) ? ` data-for="${esc(optionFor(raw, o.label))}" hidden` : ""}><input type="checkbox" id="${id}-${esc(o.id)}" value="${esc(o.id)}"><span>${esc(o.label)}</span></label>`).join("")}</div>`;
    else if (inp.kind === "choice" && main) control = `<div class="chips" id="${id}" role="radiogroup" aria-label="${esc(inp.label)}">${(inp.options || []).map(o => `<label class="chip"><input type="radio" name="${id}" id="${id}-${esc(o.id)}" value="${esc(o.id)}"><span>${esc(o.label)}</span></label>`).join("")}</div>`;
    else if (inp.kind === "choice") control = `<select id="${id}"><option value="">Prefer not to say</option>${(inp.options || []).map(o => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join("")}</select>`;
    else control = `<input type="text" id="${id}" autocomplete="off" maxlength="80" placeholder="${esc(inp.placeholder || "")}">`;
    if (main) return `      <fieldset>\n        <legend>${inp.kind === "text" ? `<label for="${id}">${esc(inp.label)}</label>` : esc(inp.label)}</legend>\n        ${control}\n      </fieldset>`;
    return `          <div class="field">\n            ${inp.kind === "text" || (inp.kind === "choice") ? `<label for="${id}">${esc(inp.label)}</label>` : `<span class="lbl">${esc(inp.label)}</span>`}\n            ${control}\n          </div>`;
  };
  const mainInputs = (raw.inputs || []).filter(i => i.place === "main").map(i => inputHtml(i, true)).join("\n");
  const moreInputs = (raw.inputs || []).filter(i => i.place !== "main").map(i => inputHtml(i, false));
  if (moreInputs.length) parts.splice(parts.findIndex(x => x.includes('for="own"')), 0, ...moreInputs);
  const fine = raw.fine_print ? esc(raw.fine_print.trim()) + " " : "";
  const slots = {
    lang: esc(raw.lang || "en-AU"), title: esc(raw.title), description: esc(raw.description), site_url: esc(raw.site_url),
    og_alt: esc(raw.og_alt), headline: esc(raw.headline), intro: esc(raw.intro),
    // A paper band goes dark with the rest of the page in dark mode
    // One long word ("saveourmidsems") must still fit a phone: shrink the headline to its longest word
    h1_size: (() => { const n = Math.max(...String(raw.headline || raw.title || "").split(/\s+/).map(w => w.length), 1); return n > 7 ? `clamp(1.8rem, ${Math.min(13, 120 / n).toFixed(1)}vw, ${Math.min(7, 90 / n).toFixed(1)}rem)` : "clamp(3.2rem, 13vw, 7rem)"; })(),
    band_dark: T.band === "paper" ? ` --band: #1b1e23; --band-ink: ${raw.colors.accent_dark || "#c9ced8"};` : "",
    color_band: T.band === "paper" ? "#f6f2ea" : raw.colors.band, color_band_ink: T.band === "paper" ? raw.colors.band : raw.colors.band_ink,
    font_face: fontFace(T.key), display_stack: T.font.stack, radius: T.radius,
    display_stretch: T.font.stretch, display_weight: String(T.font.weight), display_case: T.upper ? "uppercase" : "none", display_leading: T.font.leading, color_accent: raw.colors.accent, color_accent_dark: raw.colors.accent_dark,
    visual_html: vis.html, visual_css: vis.css,
    lead_question: esc(raw.lead.question), lead_aria: esc(raw.lead.aria_label || raw.lead.question),
    lead_options: raw.lead.options.map(o => optionFor(raw, o.label) ? chip("use", o.id, o.label).replace('<label class="chip">', `<label class="chip" data-for="${esc(optionFor(raw, o.label))}" hidden>`) : chip("use", o.id, o.label)).join(""),
    plans_html: raw.lead.plans ? `        <label class="check" for="plans"><input type="checkbox" id="plans"><span>${esc(raw.lead.plans.label)}</span></label>` : "",
    name_placeholder: esc(raw.name_placeholder || "e.g. Alex"),
    recipient_options: opts.map((o, i) => `<label for="mode-${o.id}"><input type="radio" name="mode" id="mode-${o.id}" value="${o.id}"${i === 0 ? " checked" : ""}><span>${esc(o.label)} (<span id="n-${o.id}">${o.to.length}</span>)</span></label>`).join("\n          "),
    personal_html: parts.join("\n"), main_inputs: mainInputs,
    og_title: esc(pg.og_title || raw.title),
    name_label: esc(pg.name_label || "Your first name"), send_label: esc(pg.send_label || "Send it to"),
    more_label: esc(pg.more_label || "Make it more personal"), letter_label: esc(pg.letter_label || "Your letter"),
    logo_html: httpsUrl(pg.logo) ? `    <img class="logo" src="${esc(pg.logo)}" alt="${esc(raw.title)} logo">\n` : "",
    footer_html: footer ? `<footer class="wrap site-foot">${footer}</footer>\n` : "",
    fine_print: fine,
  };
  // The template is split at the script's place first, so campaign text containing the marker can't move it
  const fill = (part) => part.replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!Object.hasOwn(slots, k)) throw new Error(`Template slot ${m} has no value`); return slots[k]; });
  const [before, after] = tpl.split("/*@@RUNTIME@@*/");
  // JSON inside <script>: escape "<" so no content string can close the tag
  const json = JSON.stringify(runtimeData(raw)).replace(/</g, "\\u003c");
  const js = runtime.replace("/*@@CAMPAIGN@@*/null", () => json);
  return fill(before) + js + fill(after);
}

