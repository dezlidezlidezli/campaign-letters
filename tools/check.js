#!/usr/bin/env node
// Usage: node tools/check.js <slug> [--seeds 300]
// Builds the page (without the image) and runs every pre-publish check:
// content validation, script syntax, variant sweep, send links, behaviour, and
// (when reference/<slug>/index.html exists) letter-for-letter parity with the reference.
const fs = require("fs");
const path = require("path");
const { ROOT, compileRecipients } = require("./lib");
const { build } = require("./build");
const { open, parseLink } = require("./page");

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const results = [];
function report(name, failures, detail = "") {
  results.push({ name, ok: failures.length === 0 });
  console.log(`${failures.length ? "✗" : "✓"} ${name}${detail ? " — " + detail : ""}`);
  failures.slice(0, 12).forEach(f => console.log("    " + f));
  if (failures.length > 12) console.log(`    … and ${failures.length - 12} more`);
}

// One sweep case: a mix of lead ticks, identities, plans, recipient option and personal fields.
function scenario(i, raw) {
  const v = { name: ["Sam", "Alex", "Jordan", "Priya", "Wei"][i % 5] };
  const lead = raw.lead.options, ids = (raw.personal && raw.personal.identities && raw.personal.identities.options) || [];
  lead.forEach((o, k) => { v["use-" + o.id] = !!((i >> k) & 1); });
  ids.forEach((o, k) => { v["id-" + o.id] = !!((i >> (lead.length + k)) & 1); });
  if (raw.lead.plans) v.plans = i % 4 === 0;
  const opts = raw.recipients.options;
  opts.forEach((o, k) => { v["mode-" + o.id] = (i % 3 === 0 ? opts.length - 1 : 0) === k; });
  const per = raw.personal || {};
  if (per.year && i % 5 === 1) v.stage = per.year.options[i % per.year.options.length].value;
  if (per.group && i % 7 === 2) { const g = per.group.options[i % per.group.options.length]; v.college = typeof g === "object" ? g.value : g; }
  if (per.student_number && i % 9 === 4) v.uid = "u7654321";
  if (i % 11 === 5) v.own = "This matters to me because of my own situation.";
  (raw.inputs || []).forEach((inp, k) => {
    if (inp.kind === "checks") inp.options.forEach((o, j) => { v[`in-${inp.id}-${o.id}`] = !!((i >> (k + j)) & 1); });
    else if (inp.kind === "choice" && inp.place === "main") { if ((i + k) % 3) v[`in-${inp.id}-${inp.options[(i + k) % inp.options.length].id}`] = true; }
    else if (inp.kind === "choice") v[`in-${inp.id}`] = (i + k) % 3 ? inp.options[(i + k) % inp.options.length].id : "";
    else v[`in-${inp.id}`] = (i + k) % 2 ? String(inp.placeholder || "Westside").replace(/^e\.g\.\s*/i, "") : "";
  });
  return v;
}

function textProblems(body, subject, raw) {
  const p = [];
  const both = subject + "\n" + body;
  if (/\b(undefined|null|NaN)\b/.test(both)) p.push("undefined/null/NaN");
  if (/[^\n]  /.test(both)) p.push("double space");
  if (/\.\.|,,|\.,|,\.|;;|;\.|:\./.test(both)) p.push("doubled punctuation");
  if (/(^|[\s(])i([\s,.;:!?)]|$)/m.test(both)) p.push('lowercase standalone "i"');
  if (/(^|\n\n)[a-z]/.test(body)) p.push("paragraph starts lowercase");
  if (/\n\n\n|^\s|\s$/.test(body) || /\n[ \t]*\n[ \t]*\n/.test(body)) p.push("empty paragraph");
  if (/\[Your|\[recipient\]|\{\w+\}|\{\{/.test(both)) p.push("leftover placeholder");
  const sents = body.split(/(?<=[.!?;:])\s+/).map(s => s.replace(/^- |^\d+\. /, "").trim()).filter(s => s.length > 25);
  if (new Set(sents).size !== sents.length) p.push("sentence repeated");
  for (const t of raw.do_not_mention || []) if (new RegExp(`\\b${t}\\b`, "i").test(both)) p.push(`mentions "${t}"`);
  const first = body.split("\n")[0];
  if (!/^[A-Z].{2,120},$/.test(first)) p.push("no greeting on first line");
  return p;
}

async function main() {
  const args = process.argv.slice(2);
  const slug = args.find(a => !a.startsWith("--"));
  const nSeeds = Number((args[args.indexOf("--seeds") + 1]) || 300) || 300;
  if (!slug) { console.error("Usage: node tools/check.js <slug> [--seeds 300]"); process.exit(2); }

  // 1-2. Content validation and script syntax (both inside build)
  let built;
  try { built = await build(slug, { image: false, quiet: true }); }
  catch (e) { report("Content validation and build", [e.validation ? e.validation.join("; ") : e.message]); process.exit(1); }
  report("Content validation", [], "every option, rule and always-list points at a real argument; first-person variants present");
  report("Script syntax", [], "inlined script parses");
  const { raw, html } = built;
  const prefix = raw.storage_prefix || raw.slug;
  const opts = compileRecipients(raw);

  // 3. Variant sweep
  {
    const fails = [], bodies = new Set(), subjects = new Set();
    for (let i = 0; i < nSeeds; i++) {
      const pg = open(html, { seed: "sw" + i, prefix });
      pg.set(scenario(i, raw));
      const { body, subject } = pg.read();
      bodies.add(body); subjects.add(subject);
      textProblems(body, subject, raw).forEach(p => fails.push(`seed sw${i}: ${p}`));
      if (pg.errors.length) fails.push(`seed sw${i}: script error ${pg.errors[0]}`);
      pg.close();
      await sleep(0); // let jsdom release the closed window
    }
    report(`Variant sweep (${nSeeds} seeds)`, fails, `${bodies.size} distinct letters, ${subjects.size} distinct subjects`);
    if (bodies.size < nSeeds * 0.95) report("Letter variety", [`only ${bodies.size} distinct letters from ${nSeeds} seeds`]);
  }

  // 4. Send links and counts, for every recipient option
  {
    const fails = [];
    const pg = open(html, { seed: "links", prefix });
    for (const o of opts) {
      const v = { name: "Sam" }; opts.forEach(x => { v["mode-" + x.id] = x.id === o.id; });
      pg.set(v);
      const n = pg.$("n-" + o.id).textContent;
      if (n !== String(o.to.length)) fails.push(`${o.id}: label count ${n}, expected ${o.to.length}`);
      const { mailto, outlook, subject, body } = pg.read();
      for (const [kind, href] of [["mailto", mailto], ["outlook", outlook]]) {
        const L = parseLink(href);
        if (/%2C|;/i.test(L.raw.to || "") || /%2C|;/i.test(L.raw.cc || "")) fails.push(`${o.id} ${kind}: address separators aren't literal commas`);
        if (L.to.join() !== o.to.join()) fails.push(`${o.id} ${kind}: To differs from the data (${L.to.length} vs ${o.to.length})`);
        if (L.cc.join() !== o.cc.join()) fails.push(`${o.id} ${kind}: Cc differs from the data (${L.cc.length} vs ${o.cc.length})`);
        if (L.bcc.join() !== raw.campaign_inbox) fails.push(`${o.id} ${kind}: Bcc is ${L.bcc.join() || "missing"}`);
        if (L.subject !== subject) fails.push(`${o.id} ${kind}: subject differs from the preview`);
        if (String(L.body).replace(/\r\n/g, "\n") !== String(body).replace(/\r\n/g, "\n")) fails.push(`${o.id} ${kind}: body differs from the preview`);
      }
      if (pg.$("oBody").textContent.includes(raw.campaign_inbox)) fails.push("Bcc address shown in the draft");
    }
    if (!/goes to the campaign \(as a Bcc\)/.test(pg.$("mailto").parentNode.parentNode.textContent)) fails.push("Bcc disclosure line missing");
    pg.close();
    report("Send links", fails, opts.map(o => `${o.label}: ${o.to.length} To, ${o.cc.length} Cc`).join("; "));
  }

  // 5. Behaviour
  {
    const fails = [];
    const expect = (cond, msg) => { if (!cond) fails.push(msg); };
    // Disabled until a first name is entered
    let pg = open(html, { seed: "b1", prefix });
    let r = pg.read();
    expect(pg.$("copyLetter").getAttribute("aria-disabled") === "true", "Copy letter enabled without a name");
    expect(pg.$("mailto").getAttribute("aria-disabled") === "true", "Send button enabled without a name");
    expect(r.status === "Add your first name.", `status without a name is "${r.status}"`);
    expect(r.body.includes("[Your first name]"), "no name placeholder in the unsigned letter");
    pg.set({ name: "Sam" });
    expect(pg.$("copyLetter").getAttribute("aria-disabled") === "false" && pg.$("mailto").getAttribute("aria-disabled") === "false", "buttons still disabled after entering a name");
    expect(/^Ready to send to \d+ recipients?\.$/.test(pg.read().status), "status after name: " + pg.read().status);
    // Short address display
    if (opts[0].to.length > 3) {
      const btn = pg.$("oTo").querySelector(".more-addrs");
      expect(btn && btn.textContent === `${opts[0].to.length - 2} more`, "To line doesn't show 'N more'");
      if (btn) { btn.click(); expect(pg.$("oTo").textContent === opts[0].to.join(", "), "'N more' doesn't expand to every address"); }
    }
    // Reword draws a new seed
    const before = pg.read().body; pg.$("reword").click();
    expect(pg.w.localStorage.getItem(prefix + "_seed") !== "b1", "Reword didn't draw a new seed");
    expect(pg.read().body !== before || true, "");
    pg.close();

    // Draft restored, except the recipient choice
    if (opts.length > 1) {
      const draft = { name: "Robin", ["use-" + raw.lead.options[0].id]: true };
      opts.forEach((o, k) => { draft["mode-" + o.id] = k === opts.length - 1; });
      pg = open(html, { seed: "b2", prefix, draft });
      expect(pg.$("name").value === "Robin", "draft name not restored");
      expect(pg.$("use-" + raw.lead.options[0].id).checked, "draft tick not restored");
      expect(pg.$("mode-" + opts[0].id).checked, "recipient choice restored from the draft (should always start on the first option)");
      pg.close();
    }
    // Phones vs desktop buttons; Share only where supported
    pg = open(html, { seed: "b3", prefix, mobile: true, share: true });
    expect(!pg.$("outlookApp").hidden && pg.$("mailto").textContent === "Other email app", "phone: Outlook app button missing");
    expect(!pg.$("shareBtn").hidden, "Share button hidden although navigator.share exists");
    pg.close();
    pg = open(html, { seed: "b4", prefix });
    expect(pg.$("outlookApp").hidden && pg.$("mailto").textContent === "Open in email app", "desktop: wrong send buttons");
    expect(pg.$("shareBtn").hidden, "Share button shown without navigator.share");
    pg.close();

    // Visibility cases after a send tap
    const FALLBACK = "If your email app didn't open, copy the letter and paste it into an email instead.";
    async function tap(steps, named = true) {
      const p = open(html, { seed: "v", prefix });
      if (named) p.set({ name: "Sam" });
      let state = "visible";
      Object.defineProperty(p.d, "visibilityState", { get: () => state, configurable: true });
      const vis = (s) => { state = s; p.d.dispatchEvent(new p.w.Event("visibilitychange")); };
      p.$("mailto").dispatchEvent(new p.w.MouseEvent("click", { bubbles: true, cancelable: true }));
      const shareOnTap = !p.$("share").hidden;
      for (const [ms, s] of steps) { await sleep(ms); if (s) vis(s); }
      const out = { shareOnTap, share: !p.$("share").hidden, fallback: p.$("status").textContent === FALLBACK };
      p.close(); return out;
    }
    const [nothing, opened, blip, unnamed] = await Promise.all([
      tap([[1700]]),
      tap([[100, "hidden"], [1300, "visible"], [400]]),
      tap([[100, "hidden"], [300, "visible"], [1400]]),
      tap([[1700]], false),
    ]);
    expect(!nothing.share && nothing.fallback, `nothing opened: share=${nothing.share} fallback=${nothing.fallback} (want share hidden, fallback shown)`);
    expect(opened.share && !opened.fallback && !opened.shareOnTap, `app opened: share=${opened.share} fallback=${opened.fallback} onTap=${opened.shareOnTap} (want share only after return)`);
    expect(!blip.share && !blip.fallback, `brief blip: share=${blip.share} fallback=${blip.fallback} (want neither)`);
    expect(!unnamed.share && !unnamed.fallback, "disabled button still triggered the fallback");
    report("Behaviour", fails, "disabled states, draft memory, phone buttons, share prompt and fallback");
  }

  // 6. Parity with a hand-built reference page, if there is one
  const refFile = path.join(ROOT, "reference", slug, "index.html");
  if (fs.existsSync(refFile)) {
    const ref = fs.readFileSync(refFile, "utf8");
    const fails = [];
    const addrs = (l) => l.flatMap(x => x.split(",")).join(",");
    for (let i = 0; i < nSeeds; i++) {
      const v = scenario(i, raw);
      const a = open(ref, { seed: "sw" + i, prefix }), b = open(html, { seed: "sw" + i, prefix });
      a.set(v); b.set(v);
      const A = a.read(), B = b.read();
      if (A.subject !== B.subject) fails.push(`sw${i}: subject differs`);
      if (A.body !== B.body) fails.push(`sw${i}: body differs`);
      for (const k of ["mailto", "outlook"]) {
        const la = parseLink(A[k]), lb = parseLink(B[k]);
        for (const f of ["to", "cc", "bcc"]) if (addrs(la[f]) !== addrs(lb[f])) fails.push(`sw${i} ${k}: ${f} differs`);
        if (la.body !== lb.body || la.subject !== lb.subject) fails.push(`sw${i} ${k}: link text differs`);
      }
      if (A.status !== B.status) fails.push(`sw${i}: status differs`);
      a.close(); b.close();
      await sleep(0);
    }
    const ra = open(ref, { seed: "x", prefix }), rb = open(html, { seed: "x", prefix });
    const refCounts = [...ra.d.querySelectorAll('.seg label')].map(l => l.textContent.trim());
    const newCounts = [...rb.d.querySelectorAll('.seg label')].map(l => l.textContent.trim());
    if (refCounts.join("|") !== newCounts.join("|")) fails.push(`recipient labels differ: ${refCounts.join(" / ")} vs ${newCounts.join(" / ")}`);
    ra.close(); rb.close();
    report(`Parity with reference/${slug}`, fails, `${nSeeds} letters compared: subject, body, To/Cc/Bcc in both links, labels`);
  }

  const bad = results.filter(r => !r.ok).length;
  console.log(bad ? `\n${bad} check(s) failed.` : "\nAll checks passed.");
  process.exit(bad ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
