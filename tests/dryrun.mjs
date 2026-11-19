// End-to-end dry run of the builder with the FICTIONAL Northbridge campaign.
// Usage: start the builder (npm run dev), then: node tests/dryrun.mjs [http://127.0.0.1:8787]
// Drives every step in a fresh headless browser, pastes the fixture replies a careful AI might
// give, downloads the finished page, and saves screenshots to out/dryrun/.
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIX = path.join(ROOT, "tests/fixtures/northbridge");
const OUT = path.join(ROOT, "out/dryrun");
const BASE = process.argv[2] || "http://127.0.0.1:8787";
const read = (f) => fs.readFileSync(path.join(FIX, f), "utf8");
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });

const log = [];
const ok = (cond, msg) => { log.push(`${cond ? "✓" : "✗"} ${msg}`); console.log(`${cond ? "✓" : "✗"} ${msg}`); if (!cond) process.exitCode = 1; };

let browser;
try { browser = await chromium.launch({ channel: "chrome" }); } catch (_) { browser = await chromium.launch(); }
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error" && !/favicon|fonts|Failed to load resource/.test(m.text())) errors.push(m.text()); });
let shot = 0;
const snap = async (name, full = true) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(OUT, `${String(++shot).padStart(2, "0")}-${name}.png`), fullPage: full }); };
const paste = async (key, text) => { await page.fill(`[data-paste="${key}"]`, text); await page.waitForTimeout(900); };
const next = async () => { await page.click(".nav .btn:not(.quiet)"); await page.waitForTimeout(300); };
const h1 = () => page.textContent(".poster h1");

// GitHub's account lookup: first pretend the account doesn't exist, then that it does
let accountExists = false;
await page.route("https://api.github.com/users/*", r => accountExists
  ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ login: "KeepNorthbridgeLibraryOpen" }) })
  : r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));

await page.goto(BASE + "/build/");
await page.evaluate(() => localStorage.clear());
await page.reload();

/* 1. Start */
ok((await h1()) === "Start a campaign", "opens on the start step");
await page.fill('[data-bind="brief.title"]', "Keep the Library Open");
await page.fill('[data-bind="profile.groupName"]', "Northbridge Student Union (fictional)");
await page.fill('[data-bind="brief.account"]', "KeepNorthbridgeLibraryOpen");
ok(await page.isDisabled(".nav .btn:not(.quiet)"), "can't continue before the account is checked");
await page.click('[data-act="checkAccount"]'); await page.waitForTimeout(400);
ok(/no account called/.test(await page.textContent("#acct-check")), "a missing GitHub account is reported");
ok(await page.isDisabled(".nav .btn:not(.quiet)"), "still blocked while the account doesn't exist");
accountExists = true;
await page.click('[data-act="checkAccount"]'); await page.waitForTimeout(400);
ok(/Found KeepNorthbridgeLibraryOpen/.test(await page.textContent("#acct-check")), "an existing account is found");
await snap("start");
await page.click('[data-guide="github"]'); await page.waitForTimeout(200); await snap("guide", false); await page.click("[data-close]");
await next();

/* 2. Material */
ok((await h1()) === "Add your material", "material step");
await page.setInputFiles("#files", path.join(FIX, "provost-email.txt")); await page.waitForTimeout(800);
await page.fill("#pasteText", read("survey.txt")); await page.click('[data-act="addText"]'); await page.waitForTimeout(800);
const points = await page.$$eval(".pick [data-edit]", els => els.map(e => e.textContent));
ok(points.length >= 15, `${points.length} key points found`);
ok(points.some(p => p.includes("$420,000")) && points.some(p => p.startsWith("61%")), "the key figures are among them");
ok(!points.some(p => /^(From|Subject):|Dear students|Regards/.test(p)), "email headers and greetings are left out");
await snap("material");
await next();

/* 3. Set it up */
ok((await h1()) === "Set it up", "set-up step");
const p1 = await page.evaluate(async () => { const m = await import("/build/prompts.mjs"); return m.planPrompt(JSON.parse(localStorage.getItem("campaign-builder-v1"))); });
fs.writeFileSync(path.join(OUT, "prompt-1.txt"), p1);
ok(p1.length < 14000, `prompt 1 is ${p1.length} characters`);
await paste("plan", read("reply-1-plan.md"));
ok(/Suggestion in/.test(await page.textContent('[data-result="plan"]')), "the suggested set-up is accepted");
ok((await page.inputValue('[data-bind="plan.context.decider"]')) === "the University", "context was detected");
ok(await page.isVisible("text=How do you study?") || (await page.$$eval('[data-bind^="plan.fields"]', e => e.length)) > 0, "suggested 'more personal' fields are shown");
await page.uncheck('[data-bind="plan.identities.2.keep"]');   // a human edit: drop a speculative box
await snap("setup");
await page.click('[data-act="approvePlan"]'); await page.waitForTimeout(300);
await next();

/* 4. Recipients */
ok((await h1()) === "Recipients", "recipients step");
await page.click('[data-act="addGroup"]'); await page.waitForTimeout(200);
await page.fill('[data-bind="recipients.groups.1.label"]', "University Services Committee");
await page.click('[data-act="showImport"][data-g="g1"]');
await page.fill('[data-import="g1"] textarea', read("recipients.tsv"));
await page.click('[data-act="importPeople"][data-g="g1"]'); await page.waitForTimeout(300);
const people = await page.evaluate(() => JSON.parse(localStorage.getItem("campaign-builder-v1")).recipients.people);
ok(people.length === 6, `${people.length} people imported`);
ok(people.filter(p => p.groups[0] === "g2").length === 3, "the committee members landed in the committee list");
await page.click('[data-status="0.to"][data-v="confirmed"]'); await page.waitForTimeout(200);
await page.click('[data-status="1.to"][data-v="confirmed"]'); await page.waitForTimeout(200);
await page.fill('[data-bind="brief.inbox"]', "nsu.president+library@example.org"); await page.waitForTimeout(300);
const radios = await page.$$eval(".mock-radios label", ls => ls.map(l => l.textContent.trim()));
ok(radios.length === 2 && /\(3\)$/.test(radios[0]) && /\(6\)$/.test(radios[1]), `preview choices: ${radios.join(" / ")}`);
await snap("recipients");
await page.setViewportSize({ width: 400, height: 860 }); await snap("recipients-phone"); await page.setViewportSize({ width: 1280, height: 900 });
await next();

/* 5. Write */
ok((await h1()) === "Write every version", "write step");
const p2 = await page.evaluate(async () => { const m = await import("/build/prompts.mjs"); return m.writePrompt(JSON.parse(localStorage.getItem("campaign-builder-v1"))); });
fs.writeFileSync(path.join(OUT, "prompt-2.txt"), p2);
ok(p2.length < 14000, `prompt 2 is ${p2.length} characters`);
await paste("write", read("reply-2-write-part1.md"));
ok((await page.textContent('[data-round="write"] h3')) === "Ask for the rest", "a cut-off reply asks for only the rest");
const cont = await page.evaluate(async () => { const a = await import("/build/assemble.mjs"); return a.writingMissing(JSON.parse(localStorage.getItem("campaign-builder-v1"))); });
fs.writeFileSync(path.join(OUT, "prompt-2-continue.txt"), cont.join("\n"));
ok(cont.some(m => /points for/.test(m)) && cont.some(m => /subjects/.test(m)), `still missing: ${cont.join("; ")}`);
await snap("write-partial");
await paste("write", read("reply-3-write-part2.md"));
ok(await page.isVisible("text=Everything's written"), "the second part completes it");
await next();

/* 6. Check */
ok((await h1()) === "Check", "check step");
const checks = await page.$$eval(".card .status b", bs => bs.map(b => b.textContent));
fs.writeFileSync(path.join(OUT, "checks.txt"), checks.join("\n"));
ok(checks.filter(t => /^(Content|Letters|Send buttons):/.test(t)).length === 3, "all three automatic checks ran");
ok(!(await page.$(".status.bad")), "no automatic check failed");
const letters = await page.$$eval(".letters .letter", ls => ls.map(l => l.innerText));
fs.writeFileSync(path.join(OUT, "sample-letters.txt"), letters.join("\n\n-----\n\n"));
ok(letters.length === 4, "four sample letters shown");
await page.click("details.card summary"); await page.waitForTimeout(200);
await paste("review", read("reply-4-review.md"));
await page.click('[data-fix="0"]'); await page.waitForTimeout(300);
await page.click('[data-fix="1"]'); await page.waitForTimeout(300);
ok(!(await page.$('[data-skip="2"]')) && !(await page.$('[data-fix="2"]')), "a 'no change needed' suggestion is filtered out");
const fixed = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("campaign-builder-v1")).gen));
ok(!fixed.includes("three deadlines in week 9") && fixed.includes("deadlines earlier in semester"), "accepted review fixes were applied");
await page.check('[data-bind="review.readThrough"]'); await page.waitForTimeout(300);
await snap("check");
await next();

/* 7. Design */
ok((await h1()) === "Design", "design step");
await page.waitForTimeout(800);
await snap("design-poster");
await page.click('.font-card:has(input[value="editorial"])'); await page.waitForTimeout(400);
await page.click('.opt:has(input[value="paper"])'); await page.waitForTimeout(900);
await snap("design-editorial-paper");
await page.click('.font-card:has(input[value="poster"])'); await page.waitForTimeout(300);
await page.click('.opt:has(input[value="solid"])'); await page.waitForTimeout(600);
await next();

/* 8. Publish (download path; GitHub sign-in isn't configured locally) */
ok((await h1()) === "Publish", "publish step");
await snap("publish");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-act="download"]')]);
const zipPath = path.join(OUT, "keepnorthbridgelibraryopen.zip"); await dl.saveAs(zipPath);
const unzip = (buf) => { const out = {}; let o = 0; while (buf.readUInt32LE(o) === 0x04034b50) { const n = buf.readUInt16LE(o + 26), size = buf.readUInt32LE(o + 18); const name = buf.slice(o + 30, o + 30 + n).toString(); out[name] = buf.slice(o + 30 + n, o + 30 + n + size); o += 30 + n + size; } return out; };
const files = unzip(fs.readFileSync(zipPath));
ok(["index.html", "og-image.png", "campaign.yaml", "ledger.yaml"].every(f => files[f]), "download has the page, image, content and ledger");
const site = path.join(OUT, "site"); fs.mkdirSync(site, { recursive: true });
Object.entries(files).forEach(([n, b]) => fs.writeFileSync(path.join(site, n), b));
ok(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);

// Look at the finished page itself, at phone width
const pg2 = await ctx.newPage(); await pg2.setViewportSize({ width: 400, height: 860 });
await pg2.goto("file://" + path.join(site, "index.html")); await pg2.waitForTimeout(600);
await pg2.fill("#name", "Sam"); await pg2.check("#use-after-late-shift").catch(() => {}); await pg2.waitForTimeout(200);
await pg2.screenshot({ path: path.join(OUT, `${String(++shot).padStart(2, "0")}-finished-page-phone.png`), fullPage: true });
const overflow = await pg2.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
ok(!overflow, "finished page has no sideways scroll at 400px");

fs.writeFileSync(path.join(OUT, "log.txt"), log.join("\n"));
await browser.close();
console.log(`\nScreenshots and outputs in ${path.relative(ROOT, OUT)}/`);
