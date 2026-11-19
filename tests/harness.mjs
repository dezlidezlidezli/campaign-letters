// Runs the builder's real code from the command line, so a person (or an agent playing the
// group's AI) can take a campaign from material to a built page without clicking through screens.
//
//   node tests/harness.mjs init   <demo-folder> <work-folder> "<campaign title>" "<group name>"
//        reads the material (needs `npm run dev` running, for the PDF/Word readers), writes prompt-1.txt
//   node tests/harness.mjs plan   <work-folder> <reply-1 file>     accepts and approves the set-up, writes prompt-2.txt
//   node tests/harness.mjs write  <work-folder> <reply file>       merges a reply; writes continue.txt if parts are missing,
//                                                                   otherwise builds the page and runs every check
//   node tests/harness.mjs review <work-folder> <reply file>       applies a second-opinion reply (accept all) and rechecks
//   node tests/harness.mjs design <work-folder> "<description>"    writes element-prompt.txt (or a change prompt, if one is in)
//   node tests/harness.mjs element <work-folder> <reply file>      puts the reply's element on the page, rebuilds and rechecks
//
// The work folder holds state.json (the builder's saved state) and everything the steps write.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const A = await import(path.join(ROOT, "site/build/assemble.mjs"));
const P = await import(path.join(ROOT, "site/build/prompts.mjs"));
const CH = await import(path.join(ROOT, "site/build/checks.mjs"));
const core = await import(path.join(ROOT, "site/engine/core.mjs"));
const compose = await import(path.join(ROOT, "site/engine/compose.mjs"));
const [cmd, ...args] = process.argv.slice(2);
const read = (f) => fs.readFileSync(f, "utf8");
const loadState = (dir) => JSON.parse(read(path.join(dir, "state.json")));
const saveState = (dir, s) => fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(s, null, 1));
const out = (dir, name, text) => { fs.writeFileSync(path.join(dir, name), text); console.log(`wrote ${path.relative(ROOT, path.join(dir, name))} (${text.length} chars)`); };

function fresh() {
  return {
    v: 2, step: 0, profile: { groupName: "" },
    brief: { title: "", account: "", accountMade: true, accountChecked: "", notes: "", tone: "Firm, reasonable and personal.", doNotMention: [], inbox: "", intro: "" },
    material: { sources: [], text: "", points: [], phrases: [], dates: [], emails: [] },
    facts: [], recipients: { groups: [{ id: "g1", label: "Key decision-makers" }], choices: [], people: [] },
    plan: null, gen: { frame: null, args: {}, phrasing: null }, pastes: {},
    review: { findings: [], pasted: false, readThrough: false },
    design: { palette: "Cobalt", custom: "", font: "poster", uppercase: "auto", band: "solid", corners: "square", hideStrip: false, strip: { cells: "", left: "", right: "", label: "" } },
  };
}

async function extract(files) {
  // The PDF and Word readers run in a browser, so use the builder's own extraction code in one
  const { chromium } = await import(path.join(ROOT, "node_modules/playwright-core/index.mjs"));
  const b = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  const page = await b.newPage();
  await page.goto("http://127.0.0.1:8787/build/");
  const res = await page.evaluate(async (files) => {
    const ex = await import("/build/extract.mjs");
    let text = "";
    for (const f of files) text += "\n\n" + await ex.fileToText(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name)) + "\n";
    return { text, d: ex.digest(text) };
  }, files.map(f => ({ name: path.basename(f), b64: fs.readFileSync(f).toString("base64") })));
  await b.close();
  return res;
}

function addRecipients(s, text) {
  // Lists come from a "List" column if there is one; the first list is the key decision-makers
  const lines = text.split(/\r?\n/).filter(Boolean);
  const head = lines[0].toLowerCase().split(",").map(x => x.trim());
  const li = head.indexOf("list");
  if (li >= 0) {
    const names = [...new Set(lines.slice(1).map(l => (l.match(/,([^,]*)$/) || [])[1]).map(x => (x || "").trim()).filter(Boolean))];
    s.recipients.groups = names.map((n, i) => ({ id: "g" + (i + 1), label: i === 0 ? n : n }));
  }
  s.recipients.people.push(...A.parseRecipients(text, s.recipients.groups));
}

const writeReport = (dir, s) => {
  const { raw, ledger } = A.assemble(s);
  const res = CH.runChecks(raw, ledger, { seeds: 300 });
  const site = path.join(dir, "site"); fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, "campaign.yaml"), A.toYaml(raw));
  fs.writeFileSync(path.join(site, "ledger.yaml"), A.toYaml(ledger));
  if (res.html) fs.writeFileSync(path.join(site, "index.html"), res.html);
  const lines = [];
  res.sections.forEach(sec => { lines.push(`${sec.ok ? "OK " : "BAD"} ${sec.name}: ${sec.detail}`); (sec.problems || []).forEach(p => lines.push("    - " + (typeof p === "string" ? p : `${p.text}${p.where ? `: "…${p.where}…"` : ""}`))); });
  (res.warnings || []).forEach(w => lines.push("WARN " + w.replace(/\n\s*/g, " | ")));
  out(dir, "checks.txt", lines.join("\n") + "\n");
  if (res.samples) out(dir, "sample-letters.txt", res.samples.map((L, i) => `===== Sample ${i + 1} =====\nSubject: ${L.subject}\n\n${L.body}`).join("\n\n"));
  // Twelve full letters with a spread of ticks, choices and typed answers, to read like a recipient would
  if (res.html) {
    const C = core.runtimeData(raw), letters = [];
    for (let i = 0; i < 12; i++) {
      const v = { name: ["Sam", "Priya", "Jordan", "Wei", "Aroha", "Lucas"][i % 6], option: C.recipients[i % C.recipients.length].id, inputs: {} };

      const yrs = raw.personal.year ? raw.personal.year.options : [];
      if (yrs.length && i % 2) v.stage = yrs[i % yrs.length].value;
      // Only answers this writer could see on the page (some are shown to one kind of writer only)
      v.uses = C.lead.options.filter((o, j) => ((i * 7 + j * 3) % 5) < 2 && (!o.for || o.for === v.stage)).map(o => o.id);
      // People writing for someone else don't fill in the personal options in these test letters
      const onBehalf = () => v.stage && (C.third_party || []).includes(v.stage);
      (C.inputs || []).forEach((inp, k) => {
        if (onBehalf() && inp.effect !== "who") return;
        if (inp.kind === "checks") v.inputs[inp.id] = inp.options.filter((_, j) => (i + j + k) % 3 === 0).map(o => o.id);
        else if (inp.kind === "choice") v.inputs[inp.id] = (inp.options[(i + k) % inp.options.length] || {}).id;
        else v.inputs[inp.id] = String((raw.inputs || []).find(x => x.id === inp.id)?.placeholder || "Westside").replace(/^e\.g\.\s*/i, "");
      });

      if (raw.personal.group && i % 3 === 1) v.college = raw.personal.group.options[i % raw.personal.group.options.length];
      // Stand-in for what a writer types in their own words (test data, different for each letter)
      if (i % 4 === 3) v.own = ["Honestly, this one hit close to home for me.", "I have thought about this a lot over the past few weeks.", "Please take the time to read what people are telling you."][Math.floor(i / 4) % 3];
      // Each campaign gets its own seeds, like real supporters (otherwise letter 3 of every demo opens the same way)
      const L = compose.composeLetter(C, raw.title + "-" + i, v);
      letters.push(`===== Letter ${i + 1} (ticks: ${v.uses.join(", ") || "none"}${v.stage ? "; writer: " + v.stage : ""}${Object.keys(v.inputs).length ? "; fields: " + JSON.stringify(v.inputs) : ""}${v.own ? `; the supporter typed in their own words: "${v.own}"` : ""}) =====\nTo: ${L.toList.join(", ")}\nCc: ${L.ccList.join(", ")}\nSubject: ${L.subject}\n\n${L.body}`);
    }
    out(dir, "letters.txt", letters.join("\n\n"));
  }
  out(dir, "review-prompt.txt", P.reviewPrompt(s, A.contentForReview(raw), (res.samples || []).slice(0, 3)));
  if (res.html) {
    try { console.log(execFileSync("node", [path.join(ROOT, "tools/check.js"), site], { encoding: "utf8" })); }
    catch (e) { console.log(e.stdout || e.message); }
  }
  console.log(lines.join("\n"));
};

if (cmd === "init") {
  const [demo, dir, title, group] = args;
  fs.mkdirSync(dir, { recursive: true });
  const files = fs.readdirSync(demo).filter(f => !/^recipients/.test(f) && !f.startsWith(".")).map(f => path.join(demo, f));
  const s = fresh();
  s.brief.title = title; s.profile.groupName = group;
  s.brief.account = title.replace(/[^A-Za-z0-9]/g, "");
  s.brief.accountChecked = s.brief.account.toLowerCase();
  const { text, d } = await extract(files);
  s.material = { sources: files.map(f => ({ name: path.basename(f) })), text, points: d.points, phrases: d.phrases, dates: d.dates, emails: d.emails };
  const rec = fs.readdirSync(demo).find(f => /^recipients/.test(f));
  if (rec) addRecipients(s, read(path.join(demo, rec)));
  s.brief.inbox = "organiser+campaign@example.org";
  saveState(dir, s);
  out(dir, "key-points.txt", s.material.points.map(p => `${p.keep ? "[x]" : "[ ]"} ${p.text}`).join("\n") + "\n\nRecipients:\n" + s.recipients.people.map(p => `${p.title} ${p.name} | ${p.role} | to ${p.to} | cc ${p.cc} | ${p.groups[0]}`).join("\n") + "\nLists: " + s.recipients.groups.map(g => g.label).join(" / ") + "\n");
  out(dir, "prompt-1.txt", P.planPrompt(s));
} else if (cmd === "plan") {
  const [dir, file] = args; const s = loadState(dir);
  const r = A.readReply(read(file));
  if (r.error) { console.log("REPLY ERROR:", r.error, r.detail || ""); process.exit(1); }
  const t = A.takePlan(r.data, s.material.points);
  if (t.problems.length) { console.log("PROBLEMS (the builder would show a fix-up message):\n- " + t.problems.join("\n- ")); out(dir, "fix-1.txt", P.fixPrompt(t.problems)); process.exit(1); }
  const v = t.value;
  s.plan = { formV: 2, question: v.question, options: v.options, extra: v.extra, asks: v.asks, context: v.context, fields: v.fields, stripSuggested: !!v.strip, approved: true };
  s.facts = v.facts; s.brief.intro = v.intro;
  if (v.strip) s.design.strip = v.strip;
  s.gen = { frame: null, args: {}, phrasing: null };
  saveState(dir, s);
  console.log("Set-up accepted:", JSON.stringify({ context: v.context, question: v.question, answers: v.options.map(o => o.label), fields: v.fields.map(f => `${f.label} [${f.kind}/${f.effect}${f.who ? "/" + f.who : ""}/${f.place}]`), facts: v.facts.length, strip: !!v.strip }, null, 1));
  out(dir, "prompt-2.txt", P.writePrompt(s));
} else if (cmd === "write") {
  const [dir, file] = args; const s = loadState(dir);
  const r = A.readReply(read(file));
  if (r.error) { console.log("REPLY ERROR:", r.error, r.detail || ""); process.exit(1); }
  const res = A.takeWriting(r.data, s);
  saveState(dir, s);
  if (res.missing.length) { console.log("STILL MISSING:\n- " + res.missing.join("\n- ")); out(dir, "continue.txt", P.continuePrompt(res.missing)); process.exit(2); }
  console.log("All wording in. Building and checking…");
  writeReport(dir, s);
} else if (cmd === "review") {
  const [dir, file] = args; const s = loadState(dir);
  const r = A.readReply(read(file));
  if (r.error) { console.log("REPLY ERROR:", r.error); process.exit(1); }
  const f = (r.data.findings || []).filter(x => x && x.quote && x.quote !== x.replacement);
  let n = 0, miss = [];
  f.forEach(x => { const k = A.applyFix(s, String(x.quote), String(x.replacement == null ? "" : x.replacement)); k ? n++ : miss.push(x.quote); });
  console.log(`Applied ${n} of ${f.length} fixes.${miss.length ? " Not found:\n- " + miss.join("\n- ") : ""}`);
  saveState(dir, s);
  writeReport(dir, s);
} else if (cmd === "design") {
  const [dir, idea] = args; const s = loadState(dir);
  const V = s.design.visual && s.design.visual.html ? s.design.visual : null;
  if (V) s.design.visualChange = idea; else s.design.visualIdea = idea;
  saveState(dir, s);
  out(dir, "element-prompt.txt", V ? P.designPrompt(s, s.design.visualIdea, V.src, idea) : P.designPrompt(s, idea));
} else if (cmd === "element") {
  const [dir, file] = args; const s = loadState(dir);
  const { JSDOM } = await import(path.join(ROOT, "node_modules/jsdom/lib/api.js"));
  const V = await import(path.join(ROOT, "site/build/visual.mjs"));
  const text = read(file);
  if (!fs.existsSync(path.join(dir, "site/index.html"))) { console.log("No page has been built yet: run `write` until it says all checks passed, then add the element."); process.exit(1); }
  const r = V.takeVisual(text, new JSDOM("").window.document);
  if (r.error) { console.log("ELEMENT ERROR:", r.error); process.exit(1); }
  const src = { html: (text.match(/```\s*html\b[^\n]*\n([\s\S]*?)```/i) || [])[1] || r.html, css: (text.match(/```\s*css\b[^\n]*\n([\s\S]*?)(```|$)/i) || [])[1] || "" };
  s.design.visual = { html: r.html, css: r.css, removed: r.removed, src };
  saveState(dir, s);
  console.log(`Element added (${r.removed} unsupported part(s) left out).`);
  writeReport(dir, s);
  // A phone-width screenshot of the top of the page, light and dark, so the element can be looked at
  const { chromium } = await import(path.join(ROOT, "node_modules/playwright-core/index.mjs"));
  const b = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  for (const scheme of ["light", "dark"]) {
    const pg = await (await b.newContext({ viewport: { width: 390, height: 760 }, colorScheme: scheme })).newPage();
    await pg.goto("file://" + path.resolve(dir, "site/index.html")); await pg.waitForTimeout(400);
    await pg.screenshot({ path: path.join(dir, `element-${scheme}.png`) });
    const over = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    console.log(`element-${scheme}.png written${over ? " — WARNING: the page scrolls sideways at 390px" : ""}`);
  }
  await b.close();
} else {
  console.log(read(fileURLToPath(import.meta.url)).split("\n").slice(0, 14).join("\n"));
}
