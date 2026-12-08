// The pre-publish checks, run in the browser on the assembled campaign.
// Mirrors tools/check.js (which also tests page behaviour in a simulated browser).
import { validate, runtimeData, renderPage } from "../engine/core.mjs";
import { composeLetter } from "../engine/compose.mjs";
import engineFiles from "../engine/engine-files.mjs";

// Each problem: { kind, text, where } where "where" is the offending snippet
export function textProblems(body, subject, raw) {
  const p = [];
  const both = subject + "\n" + body;
  const snip = (re) => { const m = both.match(re); if (!m) return ""; const i = Math.max(0, m.index - 40); return both.slice(i, m.index + m[0].length + 40).replace(/\s+/g, " ").trim(); };
  const add = (kind, text, re) => p.push({ kind, text, where: re ? snip(re) : "" });
  if (/\b(undefined|null|NaN)\b/.test(both)) add("gap", "a gap where text should be", /\b(undefined|null|NaN)\b/);
  if (/[^\n]  /.test(both)) add("tidy", "a double space", /[^\n]  /);
  if (/\.\.|,,|\.,|,\.|;;|;\.|:\./.test(both)) add("tidy", "doubled punctuation", /\.\.|,,|\.,|,\.|;;|;\.|:\./);
  if (/(^|[\s(])i([\s,.;:!?)]|$)/m.test(both)) add("tidy", 'a lowercase "i"', /(^|[\s(])i([\s,.;:!?)]|$)/m);
  if (/(^|\n\n)[a-z]/.test(body)) add("tidy", "a paragraph starting with a lowercase letter", /(^|\n\n)[a-z]/);
  if (/\n\n\n|^\s|\s$/.test(body)) add("tidy", "an empty paragraph");
  if (/\w \s*[,.;:](\s|$)/.test(body.replace(/^- /gm, ""))) add("tidy", "a space before a comma or full stop", /\w \s*[,.;:](\s|$)/);
  if (/\[Your|\{\w+\}|\{\{/.test(both)) add("gap", "a leftover placeholder", /\[Your|\{\w+\}|\{\{/);
  // The greeting is built from recipients' names: stray punctuation there means a name was read wrongly
  const greet = body.split("\n")[0] || "";
  if (/[:;]\s*[,\s]|\(\s*\)|,\s*,|\s,/.test(greet.replace(/,$/, ""))) p.push({ kind: "greeting", text: "a greeting with stray punctuation (check the names on Recipients)", where: greet });
  const sents = body.replace(/([.!?;:])\s+/g, "$1\u0001").split("\u0001").map(s => s.replace(/^- |^\d+\. /, "").trim()).filter(s => s.length > 25);
  const dup = sents.find((x, i) => sents.indexOf(x) !== i);
  if (dup) p.push({ kind: "dup", text: "the same sentence twice", where: dup });
  for (const t of raw.do_not_mention || []) { const re = new RegExp(`\\b${String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"); if (re.test(both)) add("banned", `a mention of "${t}"`, re); }
  return p;
}

function scenario(i, raw, C) {
  const v = { name: ["Sam", "Alex", "Jordan", "Priya", "Wei"][i % 5], uses: [], idents: [] };
  C.lead.options.forEach((o, k) => { if ((i >> k) & 1) v.uses.push(o.id); });
  C.identities.forEach((o, k) => { if ((i >> (C.lead.options.length + k)) & 1) v.idents.push(o.id); });
  v.plans = !!C.lead.plans && i % 4 === 0;
  v.option = C.recipients[i % 3 === 0 ? C.recipients.length - 1 : 0].id;
  const years = raw.personal.year ? raw.personal.year.options : [];
  if (years.length && i % 5 === 1) v.stage = years[i % years.length].value;
  const groups = raw.personal.group ? raw.personal.group.options : [];
  if (groups.length && i % 7 === 2) v.college = groups[i % groups.length];
  if (i % 9 === 4) v.uid = "u7654321";
  if (i % 11 === 5) v.own = "This matters to me because of my own situation.";
  v.inputs = {};
  (C.inputs || []).forEach((inp, k) => {
    if (inp.kind === "checks") v.inputs[inp.id] = inp.options.filter((_, j) => ((i >> (k + j)) & 1)).map(o => o.id);
    else if (inp.kind === "choice") v.inputs[inp.id] = (i + k) % 3 ? (inp.options[(i + k) % inp.options.length] || {}).id || "" : "";
    else v.inputs[inp.id] = (i + k) % 2 ? String((raw.inputs || []).find(x => x.id === inp.id)?.placeholder || "Westside").replace(/^e\.g\.\s*/i, "") : "";
  });
  return v;
}

// Returns { ok, sections: [{ name, ok, detail, problems[] }], samples, html }
export function runChecks(raw, ledger, { seeds = 300 } = {}) {
  const sections = [];
  const v = validate(raw, ledger);
  sections.push({ name: "Content", ok: !v.errors.length, detail: v.errors.length ? "Some parts need fixing before the page can be built." : "Everything the letters need is in place.", problems: v.errors, warnings: v.warnings, notes: v.notes });
  if (v.errors.length) return { ok: false, sections };

  const C = runtimeData(raw);
  let html = "";
  try { html = renderPage(raw, engineFiles); new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]); }
  catch (e) { sections.push({ name: "Page", ok: false, detail: "The page couldn't be built.", problems: [e.message] }); return { ok: false, sections }; }

  const problems = [], bodies = new Set(), byKind = {};
  for (let i = 0; i < seeds; i++) {
    const L = composeLetter(C, "sw" + i, scenario(i, raw, C));
    bodies.add(L.body);
    textProblems(L.body, L.subject, raw).forEach(p => {
      const k = p.kind + ":" + p.text;
      if (!byKind[k]) { byKind[k] = { ...p, count: 0 }; problems.push(byKind[k]); }
      byKind[k].count++;
    });
  }
  const varied = bodies.size >= seeds * 0.95;
  const letterProblems = problems.map(p => ({ kind: p.kind, text: `${p.count} letter${p.count === 1 ? "" : "s"} had ${p.text}`, where: p.where }));
  if (!varied) letterProblems.push({ kind: "variety", text: "Too many letters came out the same.", where: "" });
  sections.push({ name: "Letters", ok: !letterProblems.length, detail: `${seeds} test letters written${bodies.size === seeds ? ", every one different" : `, ${bodies.size} of them different`}.`, problems: letterProblems });

  const linkProblems = [];
  for (const o of C.recipients) {
    const L = composeLetter(C, "links", { name: "Sam", option: o.id });
    if (/%2C|;/i.test(L.mailto.split("?")[0]) || /cc=[^&]*(%2C|;)/i.test(L.mailto)) linkProblems.push(`${o.label}: addresses aren't separated by plain commas.`);
    if (!L.mailto.includes("bcc=" + encodeURIComponent(C.campaign_inbox)) || !L.outlook.includes("bcc=" + encodeURIComponent(C.campaign_inbox))) linkProblems.push(`${o.label}: the campaign inbox isn't Bcc'd.`);
    if (L.toList.length !== o.to.length) linkProblems.push(`${o.label}: recipient count is off.`);
  }
  // The longest realistic email link: a full letter with a long personal note. Some email apps refuse links over ~2,000 characters.
  const longest = Math.max(...C.recipients.map(o => composeLetter(C, "long", { name: "Alexandra", option: o.id, uses: C.lead.options.slice(0, 3).map(x => x.id), own: "x".repeat(400) }).mailto.length));
  sections.push({ name: "Send buttons", ok: !linkProblems.length, longest, detail: C.recipients.map(o => `${o.label}: ${o.to.length} To, ${o.cc.length} Cc`).join(". ") + ". Every button Bcc's " + C.campaign_inbox + ".", problems: linkProblems });

  const samples = [0, 1, 2, 3].map(k => {
    const uses = C.lead.options.filter((_, j) => (j + k) % 3 === 0).slice(0, 3).map(o => o.id);
    return composeLetter(C, "sample-" + k, { name: ["Sam", "Priya", "Jordan", "Wei"][k], uses, idents: k === 2 && C.identities[0] ? [C.identities[0].id] : [], option: C.recipients[0].id });
  });
  return { ok: sections.every(s => s.ok), sections, samples, html, warnings: v.warnings, notes: v.notes };
}
