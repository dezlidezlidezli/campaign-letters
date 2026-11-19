// Engine core: validate a campaign and render its page. Pure functions, no file or network access,
// so the same code runs in Node (tools/), in the browser (the builder) and in the Worker (hosting).
const ADDRESS_STATUSES = ["confirmed", "brief", "guessed", "unrecorded"];
const LEDGER_STATUSES = ["verified", "brief", "unverified"];
const FIRST_PERSON = /\b(I|I'm|I've|I'd|[Mm]e|[Mm]y)\b/;
const PLAIN_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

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
    "personal.year.options": ["value", "label"],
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
  if (/[.!?]\s+\S/.test(raw.intro.trim().replace(/[.!?]$/, ""))) warn("intro looks like more than one sentence");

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
  need(list(L.leads).length >= 2, "lead.leads needs at least 2 entries");
  need(list(L.tails).length >= 1, "lead.tails needs at least 1 entry (use \"\" for none)");
  need(Number.isInteger(L.max_supporting) && L.max_supporting >= 0, "lead.max_supporting must be a whole number");
  if (L.plans) need(L.plans.label && list(L.plans.lines).length, "lead.plans needs a label and lines");

  // Personal section
  const per = raw.personal || {};
  list(per.identities && per.identities.options).forEach(o => need(o.id && o.label && list(o.lines).length, `identity ${JSON.stringify(o.id)} needs id, label and lines`));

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
  if (list(P.subjects).length < 30) err(`pools.subjects has ${list(P.subjects).length}; at least 30 are required`);
  if (new Set(list(P.subjects)).size !== list(P.subjects).length) err("pools.subjects has duplicates");
  list(P.signoffs).forEach(s => { if (/thank/i.test(s)) err(`Sign-off "${s}" thanks the reader; these were removed for midsems`); if (!/,$/.test(s)) err(`Sign-off "${s}" should end with a comma`); });
  list(P.ask_leads).forEach(s => need(/:$/.test(s), `ask lead "${s}" should end with ":"`));
  list(P.openers).forEach(s => (s.match(/\{(\w+)\}/g) || []).forEach(m => need(["{name}", "{who}"].includes(m), `opener uses unknown slot ${m}`)));
  if (raw.subject_keyword) {
    const kw = String(raw.subject_keyword).toLowerCase();
    list(P.subjects).forEach(s => { if (!s.toLowerCase().includes(kw)) err(`Subject missing keyword "${raw.subject_keyword}": ${s}`); });
  } else warn("No subject_keyword set, so one inbox rule can't file every letter");

  // Leftover placeholders and do-not-mention terms, across every string in the file
  const all = strings(raw).filter(([p]) => !p.startsWith("do_not_mention"));
  for (const [p, s] of all) {
    if (/\[(?:Your|TODO|TBC)|TODO|\bXXX\b|\{\{/.test(s)) err(`${p}: leftover placeholder in "${s}"`);
    if (!p.startsWith("pools.openers") && /\{\w+\}/.test(s)) err(`${p}: unexpected {slot} in "${s}"`);
    if (/  /.test(s)) err(`${p}: double space in "${s}"`);
  }
  for (const term of list(raw.do_not_mention)) {
    const re = new RegExp(`\\b${String(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    for (const [p, s] of all) if (re.test(s)) err(`${p} mentions "${term}", which is on the do-not-mention list`);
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
  if (shaky.length) warn(`${shaky.length} recipient address(es) not confirmed; tell Malakai before launch:\n      ${shaky.join("\n      ")}`);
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
    const uniq = (a) => [...new Set(a)];
    return {
      id: o.id, label: o.label, greetings: o.greetings || [],
      to: uniq(entries.map(p => p.to)),
      cc: uniq(entries.filter(p => p.cc).map(p => p.cc)),
      greetNames: entries.map(greetName),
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
    campaign_inbox: raw.campaign_inbox,
    writer: raw.writer,
    lead: {
      max_supporting: raw.lead.max_supporting,
      options: raw.lead.options.map(({ id, label, text, argument }) => ({ id, label, text, argument })),
      plans: raw.lead.plans ? { lines: raw.lead.plans.lines } : null,
      leads: raw.lead.leads,
      tails: raw.lead.tails.map(t => t || ""),
    },
    identities: ((per.identities && per.identities.options) || []).map(({ id, lines }) => ({ id, lines })),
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
export function themeOf(raw) {
  const t = raw.theme || {};
  const font = FONTS[t.font] || FONTS.poster;
  return { key: FONTS[t.font] ? t.font : "poster", font, upper: t.uppercase == null ? font.upper : !!t.uppercase,
    radius: t.corners === "round" ? "12px" : "3px", band: t.band === "paper" ? "paper" : "solid" };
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
            <textarea id="own" placeholder="${esc(per.own_words_placeholder || "How would this affect you?")}"></textarea>
          </div>`);
  if (per.student_number) parts.push(`          <div class="field">
            <label for="uid">${esc(per.student_number.label)}</label>
            <input type="text" id="uid" autocomplete="off" placeholder="${esc(per.student_number.placeholder || "")}">
          </div>`);

  const T = themeOf(raw);
  const fine = raw.fine_print ? esc(raw.fine_print.trim()) + " " : "";
  const slots = {
    lang: esc(raw.lang || "en-AU"), title: esc(raw.title), description: esc(raw.description), site_url: esc(raw.site_url),
    og_alt: esc(raw.og_alt), headline: esc(raw.headline), intro: esc(raw.intro),
    color_band: T.band === "paper" ? "#f6f2ea" : raw.colors.band, color_band_ink: T.band === "paper" ? raw.colors.band : raw.colors.band_ink,
    font_link: esc(`https://fonts.googleapis.com/css2?family=${T.font.css}&display=swap`), display_stack: T.font.stack, radius: T.radius,
    display_stretch: T.font.stretch, display_weight: String(T.font.weight), display_case: T.upper ? "uppercase" : "none", display_leading: T.font.leading, color_accent: raw.colors.accent, color_accent_dark: raw.colors.accent_dark,
    visual_html: vis.html, visual_css: vis.css,
    lead_question: esc(raw.lead.question), lead_aria: esc(raw.lead.aria_label || raw.lead.question),
    lead_options: raw.lead.options.map(o => chip("use", o.id, o.label)).join(""),
    plans_html: raw.lead.plans ? `        <label class="check" for="plans"><input type="checkbox" id="plans"><span>${esc(raw.lead.plans.label)}</span></label>` : "",
    name_placeholder: esc(raw.name_placeholder || "e.g. Alex"),
    recipient_options: opts.map((o, i) => `<label for="mode-${o.id}"><input type="radio" name="mode" id="mode-${o.id}" value="${o.id}"${i === 0 ? " checked" : ""}><span>${esc(o.label)} (<span id="n-${o.id}">${o.to.length}</span>)</span></label>`).join("\n          "),
    personal_html: parts.join("\n"),
    fine_print: fine,
  };
  let html = tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!(k in slots)) throw new Error(`Template slot ${m} has no value`); return slots[k]; });
  // JSON inside <script>: escape "<" so no content string can close the tag
  const json = JSON.stringify(runtimeData(raw)).replace(/</g, "\\u003c");
  const js = runtime.replace("/*@@CAMPAIGN@@*/null", () => json);
  html = html.replace("/*@@RUNTIME@@*/", () => js);
  return html;
}

