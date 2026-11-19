// The pre-publish checks, run in the browser on the assembled campaign.
// Mirrors tools/check.js (which also tests page behaviour in a simulated browser).
import { validate, runtimeData, renderPage } from "../engine/core.mjs";
import { composeLetter } from "../engine/compose.mjs";
import engineFiles from "../engine/engine-files.mjs";

export function textProblems(body, subject, raw) {
  const p = [];
  const both = subject + "\n" + body;
  if (/undefined|null|NaN/.test(both)) p.push("a gap where text should be");
  if (/[^\n]  /.test(both)) p.push("a double space");
  if (/\.\.|,,|\.,|,\.|;;|;\.|:\./.test(both)) p.push("doubled punctuation");
  if (/(^|[\s(])i([\s,.;:!?)]|$)/m.test(both)) p.push('a lowercase "i"');
  if (/(^|\n\n)[a-z]/.test(body)) p.push("a paragraph starting with a lowercase letter");
  if (/\n\n\n|^\s|\s$/.test(body)) p.push("an empty paragraph");
  if (/\[Your|\{\w+\}|\{\{/.test(both)) p.push("a leftover placeholder");
  const sents = body.split(/(?<=[.!?;:])\s+/).map(s => s.replace(/^- |^\d+\. /, "").trim()).filter(s => s.length > 25);
  if (new Set(sents).size !== sents.length) p.push("the same sentence twice");
  for (const t of raw.do_not_mention || []) if (new RegExp(`\\b${String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(both)) p.push(`a mention of "${t}"`);
  if (raw.subject_keyword && !subject.toLowerCase().includes(String(raw.subject_keyword).toLowerCase())) p.push("a subject without the keyword");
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
  return v;
}

// Returns { ok, sections: [{ name, ok, detail, problems[] }], samples, html }
export function runChecks(raw, ledger, { seeds = 300 } = {}) {
  const sections = [];
  const v = validate(raw, ledger);
  sections.push({ name: "Content", ok: !v.errors.length, detail: v.errors.length ? "Some parts need fixing before the page can be built." : "Everything the letters need is there and connected.", problems: v.errors, warnings: v.warnings, notes: v.notes });
  if (v.errors.length) return { ok: false, sections };

  const C = runtimeData(raw);
  let html = "";
  try { html = renderPage(raw, engineFiles); new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]); }
  catch (e) { sections.push({ name: "Page", ok: false, detail: "The page couldn't be built.", problems: [e.message] }); return { ok: false, sections }; }

  const problems = [], bodies = new Set();
  for (let i = 0; i < seeds; i++) {
    const L = composeLetter(C, "sw" + i, scenario(i, raw, C));
    bodies.add(L.body);
    textProblems(L.body, L.subject, raw).forEach(p => problems.push(`Letter ${i + 1} has ${p}.`));
  }
  const varied = bodies.size >= seeds * 0.95;
  sections.push({ name: "Letters", ok: !problems.length && varied, detail: `${seeds} test letters written, ${bodies.size} of them different.`, problems: varied ? problems : problems.concat(["Too many letters came out the same. Add more variety to the wording."]) });

  const linkProblems = [];
  for (const o of C.recipients) {
    const L = composeLetter(C, "links", { name: "Sam", option: o.id });
    if (/%2C|;/i.test(L.mailto.split("?")[0]) || /cc=[^&]*(%2C|;)/i.test(L.mailto)) linkProblems.push(`${o.label}: addresses aren't separated by plain commas.`);
    if (!L.mailto.includes("bcc=" + encodeURIComponent(C.campaign_inbox)) || !L.outlook.includes("bcc=" + encodeURIComponent(C.campaign_inbox))) linkProblems.push(`${o.label}: the campaign inbox isn't Bcc'd.`);
    if (L.toList.length !== o.to.length) linkProblems.push(`${o.label}: recipient count is off.`);
  }
  sections.push({ name: "Send buttons", ok: !linkProblems.length, detail: C.recipients.map(o => `${o.label}: ${o.to.length} To, ${o.cc.length} Cc`).join(". ") + ". Every button Bcc's " + C.campaign_inbox + ".", problems: linkProblems });

  const samples = [0, 1, 2, 3].map(k => {
    const uses = C.lead.options.filter((_, j) => (j + k) % 3 === 0).slice(0, 3).map(o => o.id);
    return composeLetter(C, "sample-" + k, { name: ["Sam", "Priya", "Jordan", "Wei"][k], uses, idents: k === 2 && C.identities[0] ? [C.identities[0].id] : [], option: C.recipients[0].id });
  });
  return { ok: sections.every(s => s.ok), sections, samples, html, warnings: v.warnings, notes: v.notes };
}
