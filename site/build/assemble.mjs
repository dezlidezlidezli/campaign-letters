// Turns the builder's saved state (profile, brief, pasted AI replies, edits) into a campaign
// content object in the same shape as campaigns/<slug>/campaign.yaml, plus its fact ledger.
import * as yaml from "../vendor/js-yaml.mjs";

/* ---------- Reading what people paste back ---------- */
// Accept the whole AI reply: find the YAML block, fix curly quotes, and parse it.
export function readReply(text) {
  if (!text || !text.trim()) return { error: "Nothing pasted yet." };
  let t = text.replace(/\r\n?/g, "\n");
  const fence = t.match(/```(?:ya?ml|json)?[^\n]*\n([\s\S]*?)```/i);
  if (fence) t = fence[1];
  else if (/```/.test(t)) t = t.split(/```(?:ya?ml)?/i)[1] || t;   // reply cut off before the closing fence
  t = t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/ /g, " ");
  try {
    const data = yaml.load(t);
    if (!data || typeof data !== "object") return { error: "That doesn't look like the reply. Copy the whole answer, including the code block." };
    return { data, truncated: !fence && /```/.test(text) };
  } catch (e) {
    const where = e.mark ? ` (around line ${e.mark.line + 1})` : "";
    return { error: `The reply couldn't be read${where}. It may have been cut off, or have a stray quote mark.`, detail: e.reason || e.message };
  }
}

const str = (v) => (v == null ? "" : String(v).trim());
const strs = (a) => (Array.isArray(a) ? a.map(str) : []);
const id = (v) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export const slugId = id;

// Who's writing and who decides, as worked out by the AI in round 0 and edited by the group.
export function ctxOf(s) {
  const c = (s.plan && s.plan.context) || {};
  const person = str(c.person) || "person", people = str(c.people) || "people";
  return {
    person, people, People: people.charAt(0).toUpperCase() + people.slice(1),
    writer: str(c.writer) || `someone affected by this decision`,
    decider: str(c.decider) || "the decision-makers", org: str(c.org),
    spelling: /american/i.test(c.spelling || "") ? "American" : "Australian/British",
  };
}

/* ---------- Normalising each round's reply ---------- */
// Round 0: the proposed structure. Returns a plan the group then edits.
export function takePlan(d, material) {
  const problems = [];
  const used = new Set();
  const FILLER = new Set(["a", "an", "the", "to", "or", "and", "i", "im", "i-m", "my", "when", "for", "of", "in", "on", "at", "is", "it", "s", "t", "weren", "don", "can"]);
  const uid = (label, prefix) => { let b = id(label).split("-").filter(w => !FILLER.has(w)).slice(0, 3).join("-") || prefix; let k = b, n = 2; while (used.has(k)) k = b + "-" + n++; used.add(k); return k; };
  const items = (arr, prefix) => (Array.isArray(arr) ? arr : []).map(x => typeof x === "string" ? { label: x, point: x } : x).map(x => ({ id: uid(x.label, prefix), label: str(x.label), point: str(x.point), keep: true })).filter(x => x.label);
  const pts = (material || []).filter(x => x.keep !== false);
  const v = {
    intro: str(d.intro),
    facts: (d.facts || []).map(f => {
      const from = strs(Array.isArray(f.from) ? f.from : [f.from]).map(m => pts[Number(String(m).replace(/\D/g, "")) - 1]).filter(Boolean);
      return { claim: str(f.claim), source: from.map(m => m.source).filter(Boolean)[0] || "", from: from.map(m => m.text), include: true };
    }).filter(f => f.claim),
    question: str(d.question),
    options: items(d.answers, "answer"),
    identities: items(d.boxes, "box"),
    plans: { label: str(d.plans_box) },
    extra: [...items(d.every_letter, "point").map(x => ({ ...x, every: true })), ...items(d.some_letters, "point").map(x => ({ ...x, every: false }))],
    asks: strs(d.asks).filter(Boolean).map(t => ({ text: t, keep: true })),
    keyword: str(d.keyword),
    context: { person: str((d.context || {}).person), people: str((d.context || {}).people), writer: str((d.context || {}).writer),
      decider: str((d.context || {}).decider), org: str((d.context || {}).org), spelling: str((d.context || {}).spelling) },
    fields: (Array.isArray(d.about_fields) ? d.about_fields : []).filter(f => f && ["describe", "unit", "id"].includes(f.kind) && str(f.label)).slice(0, 3).map(f => ({
      kind: f.kind, label: str(f.label), prefix: str(f.prefix) || (f.kind === "unit" ? "in the" : ""), placeholder: str(f.placeholder), keep: true,
      options: (f.options || []).map(o => (o && typeof o === "object") ? { label: str(o.label), phrase: str(o.phrase || o.label).toLowerCase() } : { label: str(o), phrase: str(o) }).filter(o => o.label),
    })),
    strip: d.strip && Array.isArray(d.strip.cells) && d.strip.cells.length ? {
      cells: d.strip.cells.map(c => (c && typeof c === "object") ? `${c.highlight ? "*" : ""}${str(c.label).replace(/\s+/g, "_")}${(c.span || 1) > 1 ? ":" + c.span : ""}${c.highlight ? "*" : ""}` : str(c).replace(/\s+/g, "_")).join(" "),
      left: str((d.strip.caption || [])[0]), right: str((d.strip.caption || [])[1]), label: str(d.strip.description),
    } : null,
  };
  if (!v.context.people || !v.context.decider) problems.push("the context (who's writing and who decides) is missing");
  if (!v.intro) problems.push(`"intro" is missing`);
  if (!v.question) problems.push(`"question" is missing`);
  if (v.options.length < 2) problems.push("fewer than 2 answers");
  if (!v.asks.length) problems.push("no asks");
  if (!v.extra.some(x => x.every)) problems.push("no every_letter point");
  return { value: v, problems };
}

// Round 1: page text, answers, identities, asks, greetings
export function takeFrame(d, s) {
  const pl = activePlan(s.plan), problems = [];
  const v = {
    description: str(d.description), og_tagline: str(d.og_tagline), share_text: str(d.share_text),
    answers: {}, leads: strs(d.leads).filter(Boolean).map(t => t.replace(/[.:,]$/, "")), tails: strs(d.tails).filter(Boolean),
    plans_lines: strs(d.plans_lines).filter(Boolean), identities: {}, asks: {}, greetings: {},
  };
  pl.options.forEach(o => {
    const t = str((d.answers || {})[o.id]).replace(/\.$/, "");
    if (t) v.answers[o.id] = t.charAt(0).toLowerCase() + t.slice(1); else problems.push(`no wording for the answer "${o.label}" (${o.id})`);
  });
  pl.identities.forEach(i => { const l = strs((d.identities || {})[i.id]).filter(Boolean); if (l.length) v.identities[i.id] = l; else problems.push(`no paragraphs for "${i.label}" (${i.id})`); });
  pl.asks.forEach((a, i) => {
    const k = "ask" + (i + 1), x = (d.asks || {})[k] || {};
    const list = strs(x.list).filter(Boolean), prose = strs(x.prose).filter(Boolean).map(t => t.replace(/\.$/, "").replace(/^./, c => c.toLowerCase()));
    if (list.length && prose.length) v.asks[k] = { list, prose }; else problems.push(`ask ${i + 1} needs list and prose versions (${k})`);
  });
  if (!v.description) problems.push(`"description" is missing`);
  if (v.leads.length < 2) problems.push("fewer than 2 leads");
  if (pl.plans.label && !v.plans_lines.length) problems.push("no plans_lines");
  v.tails.push("");
  return { value: v, problems };
}

// Round 2: arguments, a few at a time
export function takeArguments(d, wanted) {
  const out = {}, problems = [];
  const src = d.arguments || d;
  for (const k of wanted) {
    const a = src[k];
    if (!a) { problems.push(`argument "${k}" is missing`); continue; }
    out[k] = { primary: strs(a.primary).filter(Boolean), extra: strs(a.extra).filter(Boolean), secondary: strs(a.secondary).filter(Boolean) };
    if (out[k].primary.length < 2) problems.push(`"${k}" needs at least 2 primary versions`);
    if (out[k].secondary.length < 2) problems.push(`"${k}" needs at least 2 secondary versions`);
  }
  return { value: out, problems };
}

// Round 3: subjects, openings, closings
export function takePhrasing(d, keyword) {
  const v = { subjects: [...new Set(strs(d.subjects).filter(Boolean))], topics: strs(d.topics).filter(Boolean), ask_first: strs(d.ask_first).filter(Boolean),
 };
  const problems = [];
  if (keyword) v.subjects.filter(x => !x.toLowerCase().includes(keyword.toLowerCase())).forEach(x => problems.push(`subject missing "${keyword}": ${x}`));
  if (v.subjects.length < 30) problems.push(`only ${v.subjects.length} subject lines; 30 or more are needed`);
  for (const k of ["topics", "ask_first"]) if (!v[k].length) problems.push(`"${k}" is missing`);
  return { value: v, problems };
}

// Prompt 2's reply (or a continuation of it): merge whatever sections arrived into gen, and
// report what's still missing so the builder can ask for just that.
export function takeWriting(d, s) {
  const pl = activePlan(s.plan), gen = s.gen || (s.gen = { frame: null, args: {}, phrasing: null });
  const fr = gen.frame || (gen.frame = { answers: {}, identities: {}, asks: {}, leads: [], tails: [""], plans_lines: [] });
  const ph = gen.phrasing || (gen.phrasing = { subjects: [], topics: [], ask_first: [] });
  const pg = d.page || {};
  if (str(pg.description || d.description)) fr.description = str(pg.description || d.description);
  if (str(pg.og_tagline || d.og_tagline)) fr.og_tagline = str(pg.og_tagline || d.og_tagline);
  if (str(pg.share_text || d.share_text)) fr.share_text = str(pg.share_text || d.share_text);
  Object.entries(d.answers || {}).forEach(([k, t]) => { t = str(t).replace(/\.$/, ""); if (t) fr.answers[k] = t.charAt(0).toLowerCase() + t.slice(1); });
  if (strs(d.leads).filter(Boolean).length) fr.leads = strs(d.leads).filter(Boolean).map(t => t.replace(/[.:,]$/, ""));
  if (strs(d.tails).filter(Boolean).length) fr.tails = [...strs(d.tails).filter(Boolean), ""];
  if (strs(d.plans_lines).filter(Boolean).length) fr.plans_lines = strs(d.plans_lines).filter(Boolean);
  Object.entries(d.identities || {}).forEach(([k, l]) => { l = strs(l).filter(Boolean); if (l.length) fr.identities[k] = l; });
  Object.entries(d.asks || {}).forEach(([k, a]) => { const list = strs((a || {}).list).filter(Boolean), prose = strs((a || {}).prose).filter(Boolean).map(t => t.replace(/\.$/, "").replace(/^./, c => c.toLowerCase())); if (list.length && prose.length) fr.asks[k] = { list, prose }; });
  const pts = d.points || d.arguments || {};
  Object.entries(pts).forEach(([k, a]) => { if (a && typeof a === "object") gen.args[k] = { primary: strs(a.primary).filter(Boolean), extra: strs(a.extra).filter(Boolean), secondary: strs(a.secondary).filter(Boolean) }; });
  const kw = str(s.brief.keyword).toLowerCase();
  if (strs(d.subjects).filter(Boolean).length) ph.subjects = [...new Set([...(ph.subjects || []), ...strs(d.subjects).filter(x => x && (!kw || x.toLowerCase().includes(kw)))])];
  if (strs(d.topics).filter(Boolean).length) ph.topics = strs(d.topics).filter(Boolean);
  if (strs(d.ask_first).filter(Boolean).length) ph.ask_first = strs(d.ask_first).filter(Boolean);
  return { value: gen, missing: writingMissing(s), problems: writingProblems(s) };
}

// Sections still needed, phrased for a "please continue" message.
export function writingMissing(s) {
  const pl = activePlan(s.plan), g = s.gen || {}, fr = g.frame || {}, ph = g.phrasing || {}, m = [];
  if (!fr.description) m.push("page (description, og_tagline, share_text)");
  const ans = pl.options.filter(o => !(fr.answers || {})[o.id]).map(o => o.id); if (ans.length) m.push("answers for: " + ans.join(", "));
  if (!(fr.leads || []).length) m.push("leads");
  if ((fr.tails || []).filter(Boolean).length < 2) m.push("tails");
  if (pl.plans.label && !(fr.plans_lines || []).length) m.push("plans_lines");
  const ids = pl.identities.filter(i => !(fr.identities || {})[i.id]).map(i => i.id); if (ids.length) m.push("identities for: " + ids.join(", "));
  const asks = pl.asks.map((_, i) => "ask" + (i + 1)).filter(k => !(fr.asks || {})[k]); if (asks.length) m.push("asks for: " + asks.join(", "));
  const pts = planArgs(s.plan).filter(a => { const w = (g.args || {})[a.id]; return !w || w.primary.length < 2 || w.secondary.length < 2; }).map(a => a.id);
  if (pts.length) m.push("points for: " + pts.join(", "));
  if ((ph.subjects || []).length < 30) m.push(`subjects (${30 - (ph.subjects || []).length} more)`);
  if (!(ph.topics || []).length) m.push("topics");
  if (!(ph.ask_first || []).length) m.push("ask_first");
  return m;
}
function writingProblems(s) {
  const kw = s.brief.keyword, ph = (s.gen || {}).phrasing || {};
  return kw ? (ph.subjects || []).filter(x => !x.toLowerCase().includes(kw.toLowerCase())).map(x => `subject missing "${kw}": ${x}`) : [];
}

/* ---------- Recipients pasted or uploaded from a spreadsheet ---------- */
// Accepts CSV, tab-separated (pasted from Excel/Sheets), or loose lines with email addresses in them.
export function parseRecipients(text, groups) {
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter(l => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(",") && !/@[^,]*,/.test(lines[0]) || /^(name|title|role|email|to)\b/i.test(lines[0]) ? "," : null;
  const split = (l) => sep ? csvSplit(l, sep) : [l];
  const head = split(lines[0]).map(h => h.trim().toLowerCase());
  const hasHead = head.some(h => /^(name|full name|role|position|email|to|cc|title|group|list)$/.test(h));
  const col = (re) => head.findIndex(h => re.test(h));
  const ix = hasHead ? { name: col(/^(full )?name$/), title: col(/^(title|honorific)$/), role: col(/^(role|position|job)/), to: col(/^(email|to|address|e-mail)/), cc: col(/^cc/), group: col(/^(group|list)/) } : null;
  const groupFor = (v) => { const g = groups.find(g => g.label.toLowerCase() === String(v || "").trim().toLowerCase() || g.id === String(v || "").trim()); return g ? g.id : groups[0].id; };
  return (hasHead ? lines.slice(1) : lines).map(l => {
    const cells = split(l).map(c => c.trim());
    let p;
    if (ix) {
      const get = (i) => (i >= 0 ? cells[i] || "" : "");
      p = { name: get(ix.name), title: get(ix.title), role: get(ix.role), to: get(ix.to), cc: get(ix.cc), group: groupFor(get(ix.group)) };
    } else {
      const emails = l.match(EMAIL) || [];
      const rest = l.replace(EMAIL, " ").split(/[\t,;|<>()]+/).map(x => x.trim()).filter(Boolean);
      p = { name: rest[0] || "", role: rest.slice(1).join(", "), to: emails[0] || "", cc: emails[1] || "", group: groups[0].id };
    }
    const m = (p.name || "").match(/^(Professor|Prof\.?|Associate Professor|Assoc\.? Prof\.?|Dr\.?|Mr\.?|Ms\.?|Mrs\.?|Mx\.?)\s+(.+)$/i);
    if (m && !p.title) { p.title = m[1].replace(/\.$/, ""); p.name = m[2]; }
    return newPerson({ ...p, to: (p.to.match(EMAIL) || [""])[0].toLowerCase(), cc: ((p.cc || "").match(EMAIL) || [""])[0].toLowerCase(), groups: [p.group] });
  }).filter(p => p.to || p.name);
}
function csvSplit(line, sep) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}
export const newPerson = (p = {}) => ({
  name: str(p.name), title: str(p.title), role: str(p.role), to: str(p.to), to_status: p.to_status || "guessed", cc: str(p.cc), cc_status: p.cc_status || "guessed",
  groups: p.groups && p.groups.length ? p.groups : ["g1"], exclude: !!p.exclude,
});

/* ---------- Generic phrasing every campaign shares ---------- */
export const DEFAULTS = {
  openers: ["My name is {name} and I am {who}.", "I am {who}.", "I am {name}, {who}.", ""],
  supporting_leads: ["I also have wider concerns.", "This is not the only problem.", "There are other problems too.", "", "Beyond this, I am concerned that:", "A few other things worry me:"],
  // {decider} = "the Council", {Decider} = "The Council", {people} = "residents"
  ask_leads: ["I ask {decider} to:", "Specifically, I am asking {decider} to:", "I urge {decider} to:", "What I would like to see:"],
  ask_prose: ["I would ask {decider} to", "Please", "At the very least, I hope {decider} will", "I urge {decider} to"],
  closings_long: [
    "Thank you for considering my concerns. I would welcome a response explaining how the views of {people} will be taken into account before this decision is made.",
    "Thank you for your time. I would appreciate a reply setting out how {people} will be consulted before any decision is made.",
    "Thank you for reading my letter. I hope to hear how {decider} will involve {people} before this goes any further.",
    "I would be grateful for a reply explaining what happens next and how {people} can have a say.",
  ],
  closings_short: ["Thank you for your time.", "I hope you will reconsider.", "I would appreciate a reply.", "I look forward to hearing from you."],
  signoffs: ["Kind regards,", "Yours sincerely,", "Regards,", "Best,", "Best regards,", "Warm regards,", "Sincerely,", "Cheers,", "All the best,", "With regards,"],
};

// Poster colours that keep white text readable on the band (all at least 4.5:1).
export const PALETTES = [
  { name: "Cobalt", band: "#2140c4", accent: "#2140c4", accent_dark: "#8fa4ff" },
  { name: "Signal red", band: "#b3261e", accent: "#b3261e", accent_dark: "#ff8a80" },
  { name: "Forest", band: "#1d6b3a", accent: "#1d6b3a", accent_dark: "#7fd49c" },
  { name: "Ink", band: "#16181d", accent: "#16181d", accent_dark: "#c9ced8" },
  { name: "Plum", band: "#6b2266", accent: "#6b2266", accent_dark: "#e59bdf" },
  { name: "Teal", band: "#0e6470", accent: "#0e6470", accent_dark: "#7fd3df" },
];

// Greetings for each recipient choice, built from the list names: "Dear members of the
// Northbridge leadership and the University Services Committee," and so on.
export function greetingsFor(lists, org) {
  const lead = org ? `the ${org} leadership` : "the leadership";
  const extra = lists.slice(1).map(g => g.label).filter(Boolean);
  if (!extra.length) return [`Dear members of ${lead},`, "Dear decision-makers,", "Dear all,"];
  const names = extra.length > 1 ? extra.slice(0, -1).join(", the ") + " and the " + extra[extra.length - 1] : extra[0];
  return [`Dear members of ${lead} and the ${names},`, `Dear decision-makers and members of the ${names},`, "Dear all,"];
}
const fillCtx = (t, c) => t.replace(/\{decider\}/g, c.decider).replace(/\{Decider\}/g, c.decider.charAt(0).toUpperCase() + c.decider.slice(1)).replace(/\{people\}/g, c.people);

// The choices students see. If the group hasn't set any, each list adds to the one before it.
export function recipientChoices(R) {
  const groups = R.groups.filter(g => g.label || g.id === "g1");
  const set = (R.choices || []).filter(c => c.label && (c.groups || []).length);
  if (set.length) return set.map((c, i) => ({ id: "c" + (i + 1), label: c.label, groups: groups.filter(g => c.groups.includes(g.id)).map(g => g.id) })).filter(c => c.groups.length);
  return groups.map((g, i) => ({ id: "c" + (i + 1), label: i === 0 ? g.label : `${groups[0].label} and the ${g.label}`, groups: groups.slice(0, i + 1).map(x => x.id) }));
}

export const pagesUrl = (account) => `https://${String(account || "").toLowerCase()}.github.io/`;

/* ---------- Assemble the campaign ---------- */
// Strip editor text, e.g. "1 2 3 4 5 6 *BREAK:2* 7 8": *cell* is highlighted, :N spans N columns.
export function parseStrip(t) {
  return String(t || "").trim().split(/\s+/).filter(Boolean).map(c => {
    const m = c.match(/^(\*?)([^*:]+?)(?::(\d))?\*?$/);
    if (!m) return c;
    const span = Number(m[3] || 1), hl = !!m[1];
    return hl || span > 1 ? { label: m[2].replace(/_/g, " "), ...(span > 1 ? { span } : {}), ...(hl ? { highlight: true } : {}) } : m[2].replace(/_/g, " ");
  });
}

// Each answer to the lead question is its own argument; "extra" points are added to every letter or some.
// The plan with only the suggestions the group kept.
export function activePlan(pl) {
  const keep = (a) => (a || []).filter(x => x.keep !== false && (x.label || x.text));
  return { ...pl, options: keep(pl.options), identities: keep(pl.identities), extra: keep(pl.extra), asks: keep(pl.asks), plans: pl.plans || { label: "" } };
}

export function planArgs(plan) {
  const pl = activePlan(plan);
  return [
    ...pl.options.map(o => ({ id: o.id, label: o.label, point: o.point, always: false, sometimes: false })),
    ...(pl.extra || []).map(x => ({ id: x.id, label: x.label, point: x.point, always: !!x.every, sometimes: !x.every })),
  ].filter(a => a.id && a.label);
}

// A lighter version of a colour for links and buttons in dark mode
function lighten(hex) {
  const n = parseInt(hex.slice(1), 16), mix = (v) => Math.round(v + (255 - v) * 0.55);
  return "#" + [n >> 16, (n >> 8) & 255, n & 255].map(v => mix(v).toString(16).padStart(2, "0")).join("");
}

// "a student at ANU" with person "student" -> suffix "at ANU" (used after "a third-year student ...")
function writerSuffix(c) {
  const m = c.writer.match(new RegExp("^an?\\s+" + c.person.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b\\s*(.*)$", "i"));
  return m ? m[1].trim() : "";
}

export function assemble(s) {
  const c = ctxOf(s), B = s.brief, pl = activePlan(s.plan), G = s.gen || {}, fr = G.frame || {}, ph = G.phrasing || {};
  const account = str(B.account), slug = account.toLowerCase() || "campaign";
  const palette = s.design.custom && /^#[0-9a-f]{6}$/i.test(s.design.custom)
    ? { band: s.design.custom.toLowerCase(), accent: s.design.custom.toLowerCase(), accent_dark: lighten(s.design.custom) }
    : (PALETTES.find(p => p.name === s.design.palette) || PALETTES[0]);
  const groups = s.recipients.groups;
  const options = recipientChoices(s.recipients).map(ch => ({ ...ch, greetings: greetingsFor(groups.filter(g => ch.groups.includes(g.id)), c.org) }));
  const A = planArgs(pl);
  const args = {};
  A.forEach(a => { const w = (G.args || {})[a.id]; args[a.id] = { label: a.label, primary: (w && w.primary) || [], extra: (w && w.extra) || [], secondary: (w && w.secondary) || [] }; });
  const asks = pl.asks.map((a, i) => { const g = (fr.asks || {})["ask" + (i + 1)] || {}; return { ...(i === 0 ? { required: true } : {}), list: g.list || [a.text], prose: g.prose || [] }; });
  const strip = s.design.strip && s.design.strip.cells && !s.design.hideStrip ? { type: "strip", label: s.design.strip.label || "", cells: parseStrip(s.design.strip.cells), caption: [s.design.strip.left, s.design.strip.right].filter(Boolean) } : null;
  const always = A.filter(a => a.always).map(a => a.id);
  const fields = ((s.plan && s.plan.fields) || []).filter(f => f.keep !== false && f.label);
  const describe = fields.find(f => f.kind === "describe" && f.options.length), unit = fields.find(f => f.kind === "unit" && f.options.length), idField = fields.find(f => f.kind === "id");
  const raw = {
    slug, site_url: pagesUrl(account || "campaign"), storage_prefix: slug, lang: "en-AU",
    title: B.title, headline: B.title, intro: B.intro, description: fr.description || B.intro,
    og_alt: `${B.title}: ${fr.og_tagline || ""}`.replace(/: $/, ""), og_tagline: fr.og_tagline || "", share_text: fr.share_text || `Two minutes to write to the people deciding:`,
    fine_print: "Send it from your own email. If a button doesn't work, copy and paste instead.",
    colors: { band: palette.band, band_ink: "#ffffff", accent: palette.accent, accent_dark: palette.accent_dark },
    theme: { font: s.design.font || "poster", ...(s.design.uppercase === "upper" ? { uppercase: true } : s.design.uppercase === "as" ? { uppercase: false } : {}), corners: s.design.corners || "square", band: s.design.band || "solid" },
    ...(strip && strip.cells.length ? { visual: strip } : {}),
    campaign_inbox: str(B.inbox), subject_keyword: str(B.keyword) || null, do_not_mention: B.doNotMention || [],
    name_placeholder: "e.g. Alex",
    lead: {
      question: pl.question, aria_label: pl.question, max_supporting: 3,
      options: pl.options.map(o => ({ id: o.id, label: o.label, argument: o.id, text: (fr.answers || {})[o.id] || "" })),
      ...(pl.plans.label && (fr.plans_lines || []).length ? { plans: { label: pl.plans.label, lines: fr.plans_lines } } : {}),
      leads: fr.leads || [], tails: fr.tails && fr.tails.length ? fr.tails : [""],
    },
    writer: { default: c.writer, noun: c.person, group_prefix: (unit && unit.prefix) || "in", suffix: writerSuffix(c) },
    personal: {
      ...(describe ? { year: { label: describe.label, options: describe.options.map(o => ({ value: o.phrase, label: o.label })) } } : {}),
      ...(unit ? { group: { label: unit.label, options: unit.options.map(o => o.label) } } : {}),
      ...(pl.identities.length ? { identities: { label: "Any of these apply?", options: pl.identities.map(i => ({ id: i.id, label: i.label, lines: (fr.identities || {})[i.id] || [] })) } } : {}),
      own_words_placeholder: "How would this affect you?",
      ...(idField ? { student_number: { label: idField.label, placeholder: idField.placeholder || "" } } : {}),
    },
    arguments: args,
    fallback_primary: always[0] || (A[0] && A[0].id),
    always, sometimes: A.filter(a => a.sometimes && !a.always).map(a => ({ argument: a.id, chance: 0.55 })),
    min_asks: Math.min(2, asks.length || 1), asks,
    pools: {
      subjects: ph.subjects || [], openers: DEFAULTS.openers, topics: ph.topics || [], ask_first: ph.ask_first || [],
      supporting_leads: DEFAULTS.supporting_leads, ask_leads: DEFAULTS.ask_leads.map(t => fillCtx(t, c)), ask_prose: DEFAULTS.ask_prose.map(t => fillCtx(t, c)),
      closings: { long: DEFAULTS.closings_long.map(t => fillCtx(t, c)), short: DEFAULTS.closings_short }, signoffs: DEFAULTS.signoffs,
    },
    recipients: {
      options,
      people: s.recipients.people.filter(p => p.to).map(p => {
        const parts = p.name.trim().split(/\s+/);
        return { name: p.name, ...(p.title ? { title: p.title, surname: parts[parts.length - 1] } : {}), role: p.role || "", groups: p.groups,
          to: p.to, to_status: p.to_status, ...(p.cc ? { cc: p.cc, cc_status: p.cc_status } : {}), ...(p.exclude ? { exclude: "excluded by the group" } : {}) };
      }),
    },
  };
  const ledger = { claims: (s.facts || []).filter(f => f.claim).map((f, i) => ({ id: "fact-" + (i + 1), claim: f.claim, status: f.include === false ? "unverified" : (/^https?:\/\//.test(f.source || "") ? "verified" : "brief"), ...(f.source ? { source: f.source } : {}) })) };
  return { raw, ledger };
}

/* ---------- Review: every sentence a letter can contain, labelled ---------- */
export function contentForReview(raw) {
  const out = [];
  const add = (label, arr) => (arr || []).filter(Boolean).forEach(t => out.push(`[${label}] ${t}`));
  add("intro", [raw.intro]);
  add("topic", raw.pools.topics); add("ask-first", raw.pools.ask_first);
  Object.entries(raw.arguments).forEach(([k, a]) => { add(k, a.primary); add(k + " extra", a.extra); add(k + " short", a.secondary); });
  add("answers", (raw.lead.options || []).map(o => "I use it to " + o.text + "."));
  add("lead-in", raw.lead.leads); add("tail", raw.lead.tails);
  if (raw.lead.plans) add("plans", raw.lead.plans.lines);
  ((raw.personal.identities || {}).options || []).forEach(o => add(o.id, o.lines));
  raw.asks.forEach(a => { add("ask", a.list); add("ask phrase", a.prose); });
  add("closing", raw.pools.closings.long.concat(raw.pools.closings.short));
  add("subject", raw.pools.subjects);
  return out.join("\n");
}

// Apply a reviewer's fix to every place the quoted text appears in the saved replies.
export function applyFix(s, quote, replacement) {
  let n = 0;
  const walk = (o) => {
    if (Array.isArray(o)) {
      for (let i = o.length - 1; i >= 0; i--) {
        if (typeof o[i] === "string" && o[i].includes(quote)) {
          const v = o[i].split(quote).join(replacement).replace(/\s{2,}/g, " ").trim(); n++;
          if (v) o[i] = v; else o.splice(i, 1);
        } else if (o[i] && typeof o[i] === "object") walk(o[i]);
      }
    } else if (o && typeof o === "object") {
      for (const k of Object.keys(o)) {
        if (typeof o[k] === "string" && o[k].includes(quote)) { o[k] = o[k].split(quote).join(replacement).replace(/\s{2,}/g, " ").trim(); n++; }
        else if (o[k] && typeof o[k] === "object") walk(o[k]);
      }
    }
  };
  walk(s.gen);
  return n;
}

export const toYaml = (o) => yaml.dump(o, { lineWidth: 140, noRefs: true, quotingType: '"' });
