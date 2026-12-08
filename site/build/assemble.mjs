// Turns the builder's saved state (profile, brief, pasted AI replies, edits) into a campaign
// content object in the same shape as campaigns/<slug>/campaign.yaml, plus its fact ledger.
import { takeVisual } from "./visual.mjs";
import { writerSubjectRe } from "../engine/core.mjs";
import * as yaml from "../vendor/js-yaml.mjs";

/* ---------- Reading what people paste back ---------- */
// Pasted replies and backup files are untrusted: a key such as "__proto__" would otherwise reach
// Object.prototype when the data is merged into the builder's state. Returns a plain copy without them.
const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export function noProto(x, depth = 0) {
  if (depth > 40) return null;
  if (Array.isArray(x)) return x.map(v => noProto(v, depth + 1));
  if (x && typeof x === "object") {
    const out = {};
    for (const k of Object.keys(x)) if (!BAD_KEYS.has(k)) out[k] = noProto(x[k], depth + 1);
    return out;
  }
  return x;
}
// Accept the whole AI reply: find the YAML block, fix curly quotes, and parse it.
export function readReply(text) {
  if (!text || !text.trim()) return { error: "Nothing pasted yet." };
  if (text.length > 300000) return { error: "That's far longer than a reply to this prompt should be. Check you copied just the AI's reply." };
  let t = text.replace(/\r\n?/g, "\n");
  const fence = t.match(/```(?:ya?ml|json)?[^\n]*\n([\s\S]*?)```/i);
  const cut = !fence && /```/.test(t);
  if (fence) t = fence[1];
  else if (cut) t = t.split(/```(?:ya?ml)?[^\n]*\n?/i)[1] || t;   // reply cut off before the closing fence
  t = t.replace(/ /g, " ");
  // Curly quotes: inside text they're apostrophes or quotations; as YAML delimiters they need to be straight
  const tries = [t.replace(/[‘’]/g, "'").replace(/[“”]/g, "'"), t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"')];
  let firstErr;
  for (const x of tries) {
    try { const data = yaml.load(x); if (data && typeof data === "object") return { data: noProto(data), truncated: cut }; } catch (e) { firstErr = firstErr || e; }
  }
  // A reply cut off mid-sentence: keep everything up to the last complete top-level section
  // (only the last few dozen section starts are tried, so a huge paste can't freeze the page)
  const lines = tries[0].split("\n");
  for (let end = lines.length - 1, tried = 0; end > 0 && tried < 40; end--) {
    if (!/^[A-Za-z_][\w-]*\s*:/.test(lines[end])) continue;
    tried++;
    try { const data = yaml.load(lines.slice(0, end).join("\n")); if (data && typeof data === "object") return { data: noProto(data), truncated: true }; } catch (_) {}
  }
  const e = firstErr || {};
  const where = e.mark ? ` (around line ${e.mark.line + 1})` : "";
  return { error: `The reply couldn't be read${where}. It may have been cut off, or have a stray quote mark.`, detail: e.reason || e.message };
}

const str = (v) => (v == null ? "" : String(v).trim());
const strs = (a) => (Array.isArray(a) ? a.map(str) : []);
// Subject lines are one line: line breaks and tabs from a reply become single spaces
const oneLine = (t) => t.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
const id = (v) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export const slugId = id;
// Lowercase the first letter unless the first word is an acronym or a name ("ANU", "Centrelink", "PhD")
export const lcFirst = (t, keep = []) => {
  const w = (t.match(/^[^\s,.;:]+/) || [""])[0];
  if (!w || /^[A-Z]{2,}|^[A-Z][a-z]*[A-Z]/.test(w) || keep.some(k => k && t.startsWith(k)) || /^I\b/.test(t)) return t;
  return t.charAt(0).toLowerCase() + t.slice(1);
};

// Who's writing and who decides, as worked out by the AI in round 0 and edited by the group.
export function ctxOf(s) {
  const c = (s.plan && s.plan.context) || {};
  const person = str(c.person) || "person", people = str(c.people) || "people";
  return {
    person, people, People: people.charAt(0).toUpperCase() + people.slice(1),
    writer: str(c.writer) || `someone affected by this decision`,
    decider: str(c.decider) || "the decision-makers", org: str(c.org),
    spelling: /american/i.test(c.spelling || "") ? "American" : "Australian/British",
    decided: !!c.decided,
  };
}

/* ---------- Normalising each round's reply ---------- */
// Round 0: the proposed structure. Returns a plan the group then edits.
// The form fields prompt 1 designed. Only combinations the engine supports survive.
const FIELD_EFFECTS = { checks: ["paragraph"], choice: ["paragraph", "who"], text: ["sentence", "signature"] };
function takeFields(arr, uid) {
  const out = [], seenWho = new Set();
  (Array.isArray(arr) ? arr : []).forEach(f => {
    if (!f || !str(f.label)) return;
    let kind = FIELD_EFFECTS[f.kind] ? f.kind : (f.options && f.options.length ? "checks" : "text");
    // "Pick one" from a single option isn't a choice: it becomes a tick box
    if (kind === "choice" && (f.options || []).filter(o => o && str(o.label)).length < 2 && f.effect !== "who") kind = "checks";
    let effect = FIELD_EFFECTS[kind].includes(f.effect) ? f.effect : FIELD_EFFECTS[kind][0];
    const who = effect === "who" ? (f.who === "unit" ? "unit" : "describe") : "";
    if (who && seenWho.has(who)) effect = "paragraph"; else if (who) seenWho.add(who);
    const opts = (f.options || []).map(o => (o && typeof o === "object") ? o : { label: o }).filter(o => str(o.label));
    const used = new Set();
    out.push({
      id: uid(f.label, "field"), label: str(f.label), kind, effect, who: effect === "who" ? who : "", place: f.place === "main" ? "main" : "more",
      prefix: who === "unit" ? (str(f.prefix) || "in") : "", placeholder: str(f.placeholder), example: str(f.example), keep: true,
      options: kind === "text" ? [] : opts.map(o => {
        let k = id(o.label).split("-").slice(0, 3).join("-") || "option", n = 2, b = k; while (used.has(k)) k = b + "-" + n++; used.add(k);
        return { id: k, label: str(o.label), point: str(o.point), phrase: lcFirst(str(o.phrase || o.label)), about: /other|someone|child|family|behalf/i.test(str(o.about)) || /\b(parents?|carers?|guardians?|grandparents?|family members?|relatives?|on behalf)\b/i.test(str(o.label)) ? "other" : "self" };
      }),
    });
  });
  return out.slice(0, 6);
}

export function takePlan(d, material) {
  const problems = [];
  const used = new Set();
  const FILLER = new Set(["a", "an", "the", "to", "or", "and", "i", "im", "i-m", "my", "when", "for", "of", "in", "on", "at", "is", "it", "s", "t", "weren", "don", "can", "how", "do", "does", "you", "your", "what", "where", "which", "who", "any", "these", "this", "apply"]);
  const uid = (label, prefix) => { let b = id(label).split("-").filter(w => !FILLER.has(w)).slice(0, 3).join("-") || id(label).split("-").slice(0, 3).join("-") || prefix; let k = b, n = 2; while (used.has(k)) k = b + "-" + n++; used.add(k); return k; };
  const items = (arr, prefix) => (Array.isArray(arr) ? arr : []).map(x => typeof x === "string" ? { label: x, point: x } : x).map(x => ({ id: uid(x.label, prefix), label: str(x.label), point: str(x.point), keep: true })).filter(x => x.label);
  const pts = (material || []).filter(x => x.keep !== false);
  const v = {
    intro: str(d.intro),
    facts: (d.facts || []).map(f => {
      const from = (Array.isArray(f.from) ? strs(f.from) : str(f.from).split(/[,\s]+/)).filter(Boolean).map(m => pts[Number(String(m).replace(/\D/g, "")) - 1]).filter(Boolean);
      return { claim: str(f.claim), source: from.map(m => m.source).filter(Boolean)[0] || "", from: from.map(m => m.text), include: true };
    }).filter(f => f.claim),
    question: str(d.question),
    options: items(d.answers, "answer"),
    extra: [...items(d.every_letter, "point").map(x => ({ ...x, every: true })), ...items(d.some_letters, "point").map(x => ({ ...x, every: false }))],
    asks: strs(d.asks).filter(Boolean).map(t => ({ text: t, keep: true })),
    context: { person: str((d.context || {}).person), people: str((d.context || {}).people), writer: str((d.context || {}).writer),
      decider: str((d.context || {}).decider), org: str((d.context || {}).org), spelling: str((d.context || {}).spelling),
      decided: /^(true|yes|already|made)/i.test(str((d.context || {}).decided)) },
    fields: takeFields(d.fields, uid),
    visualIdea: str(d.visual_idea) || (d.strip && d.strip.description ? str(d.strip.description) : ""),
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

// Prompt 2's reply (or a continuation of it): merge whatever sections arrived into gen, and
// report what's still missing so the builder can ask for just that.
export function takeWriting(d, s) {
  const pl = activePlan(s.plan), gen = s.gen || (s.gen = { frame: null, args: {}, phrasing: null });
  const fr = gen.frame || (gen.frame = { answers: {}, asks: {}, leads: [], tails: [""] });
  const fv = gen.fields || (gen.fields = {}), ft = gen.templates || (gen.templates = {});
  const ph = gen.phrasing || (gen.phrasing = { subjects: [], topics: [], ask_first: [] });
  const pg = d.page || {};
  if (str(pg.description || d.description)) fr.description = str(pg.description || d.description);
  if (str(pg.og_tagline || d.og_tagline)) fr.og_tagline = str(pg.og_tagline || d.og_tagline);
  if (str(pg.share_text || d.share_text)) fr.share_text = str(pg.share_text || d.share_text);
  Object.entries(d.answers || {}).forEach(([k, t]) => { t = str(t).replace(/\.$/, ""); if (t) fr.answers[k] = lcFirst(t, [ctxOf(s).org]); });
  if (strs(d.leads).filter(Boolean).length) fr.leads = strs(d.leads).filter(Boolean).map(t => t.replace(/[.:,]$/, ""));
  if (strs(d.tails).filter(Boolean).length) fr.tails = [...strs(d.tails).filter(Boolean), ""];
  Object.entries(d.fields || {}).forEach(([fid, opts]) => {
    if (!opts || typeof opts !== "object") return;
    fv[fid] = fv[fid] || {};
    Object.entries(opts).forEach(([oid, l]) => { l = strs(l).filter(Boolean); if (l.length) fv[fid][oid] = l; });
  });
  Object.entries(d.templates || {}).forEach(([fid, l]) => { l = strs(l).filter(t => t.includes("{value}")); if (l.length) ft[fid] = l; });
  Object.entries(d.asks || {}).forEach(([k, a]) => { const list = strs((a || {}).list).filter(Boolean), prose = strs((a || {}).prose).filter(Boolean).map(t => lcFirst(t.replace(/\.$/, ""), [ctxOf(s).org])); if (list.length && prose.length) fr.asks[k] = { list, prose }; });
  const pts = d.points || d.arguments || {};
  Object.entries(pts).forEach(([k, a]) => { if (a && typeof a === "object") gen.args[k] = { primary: strs(a.primary).filter(Boolean), extra: strs(a.extra).filter(Boolean), secondary: strs(a.secondary).filter(Boolean) }; });
  if (strs(d.subjects).filter(Boolean).length) ph.subjects = [...new Set([...(ph.subjects || []), ...strs(d.subjects).map(oneLine).filter(Boolean)])];
  if (strs(d.topics).filter(Boolean).length) ph.topics = strs(d.topics).filter(Boolean);
  if (strs(d.ask_first).filter(Boolean).length) ph.ask_first = strs(d.ask_first).filter(Boolean);
  return { value: gen, missing: writingMissing(s), problems: writingProblems(s) };
}

// Sections still needed, phrased for a "please continue" message.
export function writingMissing(s) {
  const pl = activePlan(s.plan), g = s.gen || {}, fr = g.frame || {}, ph = g.phrasing || {}, m = [];
  if (!fr.description) m.push("page (description, og_tagline, share_text)");
  if ((fr.tails || []).filter(Boolean).length < 2) m.push("tails");
  pl.fields.filter(f => f.effect === "paragraph").forEach(f => {
    const miss = f.options.filter(o => !((g.fields || {})[f.id] || {})[o.id]).map(o => o.id);
    if (miss.length) m.push(`fields for ${f.id}: ${miss.join(", ")}`);
  });
  const tm = pl.fields.filter(f => f.effect === "sentence" && !(g.templates || {})[f.id]).map(f => f.id);
  if (tm.length) m.push("templates for: " + tm.join(", "));
  const asks = pl.asks.map((_, i) => "ask" + (i + 1)).filter(k => !(fr.asks || {})[k]); if (asks.length) m.push("asks for: " + asks.join(", "));
  const pts = planArgs(s.plan).filter(a => { const w = (g.args || {})[a.id]; return !w || w.primary.length < 2 || w.secondary.length < 2; }).map(a => a.id);
  if (pts.length) m.push("points for: " + pts.join(", "));
  if ((ph.subjects || []).length < 30) m.push((ph.subjects || []).length ? `subjects (${30 - ph.subjects.length} more)` : "subjects (30)");
  if (!(ph.topics || []).length) m.push("topics");
  if (!(ph.ask_first || []).length) m.push("ask_first");
  return m;
}
function writingProblems(s) {
  return [];
}

/* ---------- Recipients pasted or uploaded from a spreadsheet ---------- */
// Accepts CSV, tab-separated (pasted from Excel/Sheets), or loose lines with email addresses in them.
export function parseRecipients(text, groups) {
  const EMAIL = /[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter(l => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(",") && !/@[^,]*,/.test(lines[0]) || /^(name|title|role|email|to)\b/i.test(lines[0]) ? "," : null;
  const split = (l) => sep ? csvSplit(l, sep) : [l];
  const head = split(lines[0]).map(h => h.trim().toLowerCase());
  const hasHead = head.some(h => /^(name|full name|role|position|email|to|cc|title|group|list)$/.test(h));
  const col = (re) => head.findIndex(h => re.test(h));
  const ix = hasHead ? { name: col(/^(full )?name$/), title: col(/^(title|honorific)$/), role: col(/^(role|position|job)/), to: col(/^(email|to|address|e-mail)/), cc: col(/^cc/), group: col(/^(group|list)/) } : null;
  const groupFor = (v) => { const g = groups.find(g => g.label.toLowerCase() === String(v || "").trim().toLowerCase() || g.id === String(v || "").trim()); return g ? g.id : groups[0].id; };
  return (hasHead ? lines.slice(1) : lines).flatMap(l => {
    const cells = split(l).map(c => c.trim());
    let p;
    if (ix) {
      const get = (i) => (i >= 0 ? cells[i] || "" : "");
      p = { name: get(ix.name), title: get(ix.title), role: get(ix.role), to: get(ix.to), cc: get(ix.cc), group: groupFor(get(ix.group)) };
    } else {
      // No header: "Dr Sam Lee, Chair, chair@x.org, sam.lee@x.org" (commas or tabs). Words are the name then the role;
      // the first address is To and a second is Cc. Anything less tidy is read as loose text.
      const cs = (l.includes("\t") ? l.split("\t") : csvSplit(l, ",")).map(c => c.trim());
      const isAddr = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c);
      const addrs = cs.filter(isAddr), words = cs.filter(c => c && !isAddr(c));
      if (cs.length >= 2 && addrs.length >= 1 && addrs.length <= 2 && words.length <= 3 && words.every(w => !w.includes("@") && w.length <= 80))
      {
        p = { name: words[0] || "", role: words.slice(1).join(", "), to: addrs[0], cc: addrs[1] || "", group: groups[0].id };
        const rl = p.name.match(/^([^:]{2,60}):\s*(.+)$/);
        if (rl) { p.role = [rl[1].trim(), p.role].filter(Boolean).join(", "); p.name = rl[2].trim(); }
      }
      else return looseLine(l, groups[0].id);
    }
    const m = (p.name || "").match(TITLE_RE);
    if (m && !p.title) { p.title = m[1].replace(/\.$/, ""); p.name = m[2]; }
    return [newPerson({ ...p, to: (p.to.match(EMAIL) || [""])[0].toLowerCase(), cc: ((p.cc || "").match(EMAIL) || [""])[0].toLowerCase(), groups: [p.group], to_status: "confirmed", cc_status: "confirmed" })];
  }).filter(p => p.to);
}
const TITLE_RE = /^(Professor|Prof\.?|Associate Professor|Assoc\.? Prof\.?|A\/Prof\.?|Dr\.?|Mr\.?|Ms\.?|Mrs\.?|Mx\.?|Miss|Cr\.?|Cllr\.?|Councillor|Hon\.?|Sir|Dame)\s+(.+)$/i;
const HONORIFIC = "(?:Associate Professor|Assoc\\.? Prof\\.?|A\\/Prof\\.?|Professor|Prof\\.?|Dr\\.?|Mr\\.?|Ms\\.?|Mrs\\.?|Mx\\.?|Miss|Cr\\.?|Cllr\\.?|Hon\\.?)";
const NAME_WITH_TITLE = new RegExp(`\\b(${HONORIFIC})\\s+([A-Z][a-zA-Z'’-]+(?:\\s+(?:van|de|da|di|von|le|[A-Z][a-zA-Z'’-]+))+)`);
const NAME_PLAIN = /\b([A-Z][a-z][a-zA-Z'’-]+(?:\s+[A-Z][a-z][a-zA-Z'’-]+){1,2})\s*[<(]?\s*$/;
// A line written loosely, e.g. "the Librarian (Dr Helen Achebe) - librarian@x.example but cc her own one h.achebe@x.example,
// and Dr Raj Patel (raj.patel@x.example)". Each address starts a person, unless the words just before it say "cc".
function looseLine(line, group) {
  const EMAIL = /[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const out = []; let last = 0, m;
  while ((m = EMAIL.exec(line))) {
    const before = line.slice(last, m.index); last = m.index + m[0].length;
    const addr = m[0].toLowerCase();
    if (/\bcc\b/i.test(before) && out.length && !out[out.length - 1].cc) { out[out.length - 1].cc = addr; out[out.length - 1].cc_status = "confirmed"; continue; }
    // A name with a title wins; otherwise two or three capitalised words right before the address
    let title = "", name = "", rest = before;
    const t = before.match(NAME_WITH_TITLE);
    if (t) { title = t[1].replace(/\.$/, ""); name = t[2]; rest = before.replace(t[0], " "); }
    else { const p = before.match(NAME_PLAIN); if (p && !/\b(University|Council|Committee|Board|Office|Students?|Librarian|Director|Chair|Services?)\b/.test(p[1])) { name = p[1]; rest = before.replace(p[1], " "); } }
    const role = rest
      .replace(/^[\s,;:.)\-–—]*(ok so|so|and maybe|and|maybe|also|plus|then)\b/i, "")
      .replace(/\b(go(es)? through|via|through|is|are|at|on)\s*$/i, "")
      .replace(/[<>()[\]]|\s[-–—]\s/g, " ").replace(/^[\s,;:.]+|[\s,;:.]+$/g, "").replace(/\s+/g, " ")
      .replace(/^the\s+/i, "").replace(/members$/i, "member");
    out.push(newPerson({ name, title, role: role.replace(/^[a-z]/, c => c.toUpperCase()), to: addr, groups: [group], to_status: "confirmed" }));
  }
  return out;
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
  // Every builder letter says who the writer is; the order (who first, why first, "As a …") varies instead
  openers: ["My name is {name} and I am {who}.", "I am {who}.", "I am {name}, {who}.", "I am writing as {who}.",
    "I wanted to write to you myself as {who}.", "By way of introduction, I am {who}.", "I am {name}, and I am {who}.",
    "I write to you as {who}.", "I am {name}, writing as {who}."],
  // Neutral, so any kind of supporting point reads naturally after it; "" means none
  supporting_leads: ["", "", "", "I would also like you to know that:", "A few other points:"],
  // {decider} = "the Council", {Decider} = "The Council", {people} = "residents"
  ask_leads: ["I ask {decider} to:", "Specifically, I am asking {decider} to:", "I urge {decider} to:", "What I would like to see:"],
  ask_prose: ["I would ask {decider} to", "I hope {decider} will", "I urge {decider} to", "I am asking {decider} to", "I ask {decider} to"],
  closings_long: [
    "Thank you for considering my concerns. I would welcome a response explaining how the views of {people} will be taken into account before this decision is made.",
    "Thank you for your time. I would appreciate a reply setting out how {people} will be consulted before any decision is made.",
    "Thank you for reading my letter. I hope to hear how {decider} will involve {people} before this goes any further.",
    "I would be grateful for a reply explaining what happens next and how {people} can have a say.",
  ],
  // When the decision has already been made
  closings_long_decided: [
    "Thank you for considering my concerns. I would welcome a reply explaining whether {decider} will reconsider before the change takes effect.",
    "Thank you for your time. I would appreciate a reply setting out how {people} can still have a say.",
    "Thank you for reading my letter. I hope {decider} will look at this again before the change goes ahead.",
    "I would be grateful for a reply explaining what happens next and how {people} can still be heard.",
  ],
  closings_short: ["Thank you for your time.", "I hope you will reconsider.", "I would appreciate a reply.", "I look forward to hearing from you."],
  // Suitable for writing to people in charge; no thanking sign-offs, nothing too casual
  signoffs: ["Kind regards,", "Yours sincerely,", "Regards,", "Best regards,", "Sincerely,", "With regards,"],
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

// Greetings for each recipient choice. List names are the group's own labels ("All councillors"), so
// they're never put into a greeting.
export function greetingsFor(lists, org, decider) {
  const isBody = (x) => /\b(council|board|committee|senate|assembly|trust|executive|panel|commission|cabinet)$/i.test(x);
  const d = String(decider || "").replace(/^the\s+/i, "");
  const o = isBody(String(org || "").replace(/^the\s+/i, "")) || !isBody(d) ? String(org || "").replace(/^the\s+/i, "") : d;
  // "Dear members of the Council," reads naturally for a council, a board or a committee; "leadership" didn't
  // "members of" only fits a body ("the Council", "the Board"), not a school or a company
  const body = /\b(council|board|committee|senate|assembly|trust|executive|panel|commission|cabinet)$/i.test(o);
  return o && body ? [`Dear members of the ${o},`, "Dear decision-makers,", "Dear all,"] : ["Dear decision-makers,", "Dear all,"];
}
// Functions as replacements, so a "$" in what the group typed is kept as it is
const fillCtx = (t, c) => t.replace(/\{decider\}/g, () => c.decider).replace(/\{Decider\}/g, () => c.decider.charAt(0).toUpperCase() + c.decider.slice(1)).replace(/\{people\}/g, () => c.people);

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
  return { ...pl, options: keep(pl.options), extra: keep(pl.extra), asks: keep(pl.asks),
    fields: (pl.fields || []).filter(f => f.keep !== false && f.label && (f.kind === "text" || (f.options || []).length)) };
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
  const options = recipientChoices(s.recipients).map(ch => ({ ...ch, greetings: greetingsFor(groups.filter(g => ch.groups.includes(g.id)), c.org, c.decider) }));
  const A = planArgs(pl);
  const args = {};
  A.forEach(a => { const w = (G.args || {})[a.id]; args[a.id] = { label: a.label, primary: (w && w.primary) || [], extra: (w && w.extra) || [], secondary: (w && w.secondary) || [] }; });
  const asks = pl.asks.map((a, i) => { const g = (fr.asks || {})["ask" + (i + 1)] || {}; return { ...(i === 0 ? { required: true } : {}), list: g.list || [a.text], prose: g.prose || [] }; });
  // Re-cleaned every time, so a hand-edited backup file can't put anything unsafe on the page
  const cleanVis = (v) => { if (!v.src) return { html: "", css: "" }; if (typeof document === "undefined") return v; const c = takeVisual("```html\n" + v.src.html + "\n```\n```css\n" + (v.src.css || "") + "\n```", document); return c.error ? { html: "", css: "" } : c; };
  const visC = s.design.visual && s.design.visual.html && !s.design.hideVisual ? cleanVis(s.design.visual) : null;
  const vis = visC && visC.html ? { type: "html", html: visC.html, css: visC.css || "" } : null;
  const strip = vis ? vis : s.design.strip && s.design.strip.cells && !s.design.hideStrip ? { type: "strip", label: s.design.strip.label || "", cells: parseStrip(s.design.strip.cells), caption: [s.design.strip.left, s.design.strip.right].filter(Boolean) } : null;
  const always = A.filter(a => a.always).map(a => a.id);
  // "who" fields use the engine's built-in describe/unit slots; everything else is a designed input
  const describe = pl.fields.find(f => f.effect === "who" && f.who === "describe"), unit = pl.fields.find(f => f.effect === "who" && f.who === "unit");
  const inputs = pl.fields.filter(f => f.effect !== "who").map(f => ({
    id: f.id, label: f.label, kind: f.kind, effect: f.effect, place: f.place,
    ...(f.kind === "text" ? { placeholder: f.placeholder || "" } : {}),
    ...(f.effect === "sentence" ? { templates: (G.templates || {})[f.id] || [] } : {}),
    ...(f.effect === "paragraph" ? { options: f.options.map(o => ({ id: o.id, label: o.label, lines: ((G.fields || {})[f.id] || {})[o.id] || [] })) } : {}),
  }));
  const raw = {
    slug, site_url: pagesUrl(account || "campaign"), storage_prefix: slug, lang: "en-AU", variety: "more",
    title: B.title, headline: B.title, intro: B.intro, description: str((s.page || {}).og_description) || fr.description || B.intro,
    page: Object.fromEntries(Object.entries(s.page || {}).filter(([k, v]) => k !== "og_description" && str(v)).map(([k, v]) => [k, str(v)])),
    og_alt: `${B.title}: ${fr.og_tagline || ""}`.replace(/: $/, ""), og_tagline: fr.og_tagline || "", share_text: fr.share_text || `Two minutes to write to the people deciding:`,
    fine_print: "Send it from your own email. If a button doesn't work, copy and paste instead.",
    colors: { band: palette.band, band_ink: "#ffffff", accent: palette.accent, accent_dark: palette.accent_dark },
    theme: { font: s.design.font || "poster", ...(s.design.uppercase === "upper" ? { uppercase: true } : s.design.uppercase === "as" ? { uppercase: false } : {}), corners: s.design.corners || "square", band: s.design.band || "solid" },
    ...(strip && (strip.type === "html" || strip.cells.length) ? { visual: strip } : {}),
    campaign_inbox: str(B.inbox), do_not_mention: B.doNotMention || [],
    name_placeholder: "e.g. Alex",
    lead: {
      question: pl.question, aria_label: pl.question, max_supporting: 3,
      // Builder letters tell each tick with the AI's own "I…" sentences; the short answer phrases and lead-ins
      // are only kept for campaigns that still have them
      options: pl.options.map(o => ({ id: o.id, label: o.label, argument: o.id, text: (fr.answers || {})[o.id] || lcFirst(o.label) })),
      leads: (fr.leads || []).length ? fr.leads : ["For me, I", "In my case, I"], tails: fr.tails && fr.tails.length ? fr.tails : [""],
    },
    writer: { default: c.writer, noun: c.person, group_prefix: (unit && unit.prefix) || "in", suffix: describe ? (/^(at|in|from)\s/i.test(writerSuffix(c)) ? writerSuffix(c) : "") : writerSuffix(c) },
    personal: {
      ...(describe ? { year: { label: describe.label, options: describe.options.map(o => ({ value: o.phrase, label: o.label, ...(o.about === "other" ? { about: "other" } : {}) })) } } : {}),
      ...(unit ? { group: { label: unit.label, options: unit.options.map(o => o.label) } } : {}),
      own_words_placeholder: "How would this affect you?",
    },
    ...(inputs.length ? { inputs } : {}),
    arguments: args,
    fallback_primary: always[0] || (A[0] && A[0].id),
    always, sometimes: A.filter(a => a.sometimes && !a.always).map(a => ({ argument: a.id, chance: 0.55 })),
    min_asks: Math.min(2, asks.length || 1), asks,
    pools: {
      subjects: ph.subjects || [], openers: DEFAULTS.openers, topics: ph.topics || [], ask_first: ph.ask_first || [],
      supporting_leads: DEFAULTS.supporting_leads, ask_leads: DEFAULTS.ask_leads.map(t => fillCtx(t, c)), ask_prose: DEFAULTS.ask_prose.map(t => fillCtx(t, c)),
      closings: { long: (c.decided ? DEFAULTS.closings_long_decided : DEFAULTS.closings_long).map(t => fillCtx(t, c)), short: DEFAULTS.closings_short }, signoffs: DEFAULTS.signoffs,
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
  // Drop subject lines that present one kind of writer, as long as plenty are left
  const re = writerSubjectRe(raw);
  // …and questions ("How many hands are on the ward?"), which read as rhetorical in a subject line
  if (raw.pools && Array.isArray(raw.pools.subjects)) { const keep = raw.pools.subjects.filter(t => !(re && re.test(t)) && !/\?\s*$/.test(t)); if (keep.length >= 20) raw.pools.subjects = keep; }
  // Stray spaces typed into names, titles and page wording ("Sam  Lee", "Dr ") are tidied rather than blocking the build
  const tidy = (t) => typeof t === "string" ? t.replace(/[ \t]{2,}/g, " ").trim() : t;
  raw.title = tidy(raw.title);
  (raw.recipients.people || []).forEach(p => { for (const k of ["name", "title", "role", "to", "cc"]) if (p[k] != null) p[k] = tidy(p[k]); });
  if (raw.page) for (const k of Object.keys(raw.page)) raw.page[k] = tidy(raw.page[k]);
  return { raw, ledger };
}

/* ---------- Review: every sentence a letter can contain, labelled ---------- */
// Only the AI-written wording: built-in greetings, closings and sign-offs aren't sent for review,
// because the reviewer's fixes can only be applied to wording the AI wrote.
export function contentForReview(raw) {
  const out = [];
  const add = (label, arr) => (arr || []).filter(Boolean).forEach(t => out.push(`[${label}] ${t}`));
  add("intro", [raw.intro]);
  add("topic", raw.pools.topics); add("ask-first", raw.pools.ask_first);
  Object.entries(raw.arguments).forEach(([k, a]) => { add(k, a.primary); add(k + " extra", a.extra); add(k + " short", a.secondary); });
  add("tail", raw.lead.tails);
  if (raw.lead.plans) add("plans", raw.lead.plans.lines);
  ((raw.personal.identities || {}).options || []).forEach(o => add(o.id, o.lines));
  (raw.inputs || []).forEach(i => { (i.options || []).forEach(o => add(`${i.id}: ${o.label}`, o.lines)); add(`${i.id} (their answer goes in {value})`, i.templates); });
  raw.asks.forEach(a => { add("ask", a.list); add("ask phrase", a.prose); });
  add("subject", raw.pools.subjects);
  return out.join("\n");
}

// Apply a reviewer's fix to every place the quoted text appears in the saved replies.
// After a fix, a passage can say the same thing twice ("Residents use the bus to… Residents use the bus to…"):
// drop a sentence that repeats, or nearly repeats, one before it in the same passage
const words = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 2);
export function dropRepeats(text) {
  const sents = text.replace(/([.!?])\s+/g, "$1\u0001").split("\u0001");
  if (sents.length < 2) return text;
  const kept = [];
  for (const t of sents) {
    const w = new Set(words(t));
    const dup = w.size >= 3 && kept.some(k => { const kw = new Set(words(k)); const shared = [...w].filter(x => kw.has(x)).length; return shared / Math.min(w.size, kw.size) >= 0.8; });
    if (!dup) kept.push(t);
  }
  return kept.join(" ");
}

export function applyFix(s, quote, replacement) {
  // (quote and replacement may be adjusted below when the quote is a sentence as assembled in a letter)
  let n = 0;
  // Lead-ins and answer phrases are joined into sentences, so they can be reworded but never emptied
  const protect = (o) => o === (s.gen.frame || {}).leads || o === (s.gen.frame || {}).answers;
  const walk = (o) => {
    if (Array.isArray(o)) {
      for (let i = o.length - 1; i >= 0; i--) {
        // A replacement that contains the quote ("x" → "x on Route 412") isn't applied again where it's already in
        if (typeof o[i] === "string" && o[i].includes(quote) && !(replacement.includes(quote) && o[i].includes(replacement))) {
          let v = dropRepeats(o[i].split(quote).join(replacement).replace(/\s{2,}/g, " ").trim());
          // A fix that leaves loose punctuation ("I , but…") isn't applied: the sentence would read broken
          if (/\s[,.;:]|^\s*[,.;:]/.test(v)) continue;
          // A fix that leaves a scrap ("I") removes the whole item instead
          if (v && v.split(/\s+/).length < 3 && o[i].split(/\s+/).length >= 3) v = "";
          if (!v && protect(o)) continue;
          // The only "I…" version of a point is needed by every letter written in the first person: keep it
          const FP = /\b(I|I'm|I've|I'd|me|my|My)\b/;
          if (!FP.test(v) && FP.test(o[i]) && o.filter(t => typeof t === "string" && FP.test(t)).length === 1) continue;
          n++;
          if (v) o[i] = v; else o.splice(i, 1);
        } else if (o[i] && typeof o[i] === "object") walk(o[i]);
      }
    } else if (o && typeof o === "object") {
      for (const k of Object.keys(o)) {
        if (typeof o[k] === "string" && o[k].includes(quote) && !(replacement.includes(quote) && o[k].includes(replacement))) { const v = dropRepeats(o[k].split(quote).join(replacement).replace(/\s{2,}/g, " ").trim()); if (!v && protect(o)) continue; o[k] = v; n++; }
        else if (o[k] && typeof o[k] === "object") walk(o[k]);
      }
    }
  };
  walk(s.gen);
  if (!n) {
    // The quote may be a sentence as it appears in a letter: a lead-in + the stored phrase, or with contractions
    const EXP = [[/\bI'm\b/g, "I am"], [/\bdon't\b/g, "do not"], [/\bcan't\b/g, "cannot"], [/\bI'd\b/g, "I would"], [/\bI've\b/g, "I have"], [/\bisn't\b/g, "is not"], [/\bwon't\b/g, "will not"], [/\bit's\b/g, "it is"], [/\bwouldn't\b/g, "would not"]];
    const exp = (t) => EXP.reduce((x, [re, r]) => x.replace(re, r), t);
    const leads = ((s.gen.frame || {}).leads || []).slice().sort((a, b) => b.length - a.length);
    const variants = [exp(quote)];
    for (const q of [quote, exp(quote)]) { const l = leads.find(l => q.startsWith(l + " ")); if (l) variants.push(q.slice(l.length + 1).replace(/[.]$/, "")); }
    variants.push(quote.replace(/^I\s+/, ""));
    for (const v of variants) {
      if (!v || v === quote) continue;
      let rep = replacement;
      const l = leads.find(l => rep.startsWith(l + " "));
      if (l) rep = rep.slice(l.length + 1);
      if (!v.startsWith("I ") && /^I\s/.test(rep)) rep = rep.replace(/^I\s+/, "");
      if (!/[.!?]$/.test(v)) rep = rep.replace(/[.]$/, "");
      const before = n; const q2 = v; const save = quote;
      const keepRep = replacement; replacement = rep; quote = q2; walk(s.gen); quote = save; replacement = keepRep;
      if (n > before) break;
    }
  }
  if (s.brief && typeof s.brief.intro === "string" && s.brief.intro.includes(quote)) { s.brief.intro = s.brief.intro.split(quote).join(replacement).trim(); n++; }
  // A replacement can duplicate something already there: keep one of each
  const dedupe = (o) => { if (Array.isArray(o)) { const seen = new Set(); for (let i = o.length - 1; i >= 0; i--) if (typeof o[i] === "string") { if (seen.has(o[i])) o.splice(i, 1); else seen.add(o[i]); } o.forEach(dedupe); } else if (o && typeof o === "object") Object.values(o).forEach(dedupe); };
  dedupe(s.gen);
  return n;
}

export const toYaml = (o) => yaml.dump(o, { lineWidth: 140, noRefs: true, quotingType: '"' });
