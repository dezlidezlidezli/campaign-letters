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
page.on("pageerror", e => errors.push((e.stack || e.message).split("\n").slice(0, 3).join(" <- ")));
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
await page.fill('[data-bind="brief.inbox"]', "nsu.president+library@example.org");
await page.fill('[data-bind="brief.account"]', "KeepNorthbridgeLibraryOpen");
ok(!(await page.isDisabled(".nav .btn:not(.quiet)")), "can carry on before the account exists (it's only needed to publish)");
await page.click('[data-act="checkAccount"]'); await page.waitForTimeout(400);
ok(/no account called/.test(await page.textContent("#acct-check")), "a missing GitHub account is reported");
ok(!/Found/.test(await page.textContent("#acct-check")), "a missing account isn't marked as found");
accountExists = true;
await page.click('[data-act="checkAccount"]'); await page.waitForTimeout(400);
ok(/Found KeepNorthbridgeLibraryOpen/.test(await page.textContent("#acct-check")), "an existing account is found");
await snap("start");
await page.click('[data-guide="github"]'); await page.waitForTimeout(200); await snap("guide", false); await page.click("[data-close]");
await next();

/* 2. Material */
ok((await h1()) === "Add your material", "material step");
await page.setInputFiles("#files", path.join(FIX, "provost-email.txt")); await page.waitForTimeout(800);
ok(await page.isVisible(".pick [data-edit]"), "found points show straight after the first file");
await page.click("#drop summary");
await page.fill("#pasteText", read("survey.txt")); await page.click('[data-act="addText"]'); await page.waitForTimeout(800);
const points = await page.$$eval(".pick [data-edit]", els => els.map(e => e.textContent));
ok(points.length >= 15, `${points.length} key points found`);
ok(points.some(p => p.includes("$420,000")) && points.some(p => p.startsWith("61%")), "the key figures are among them");
ok(!points.some(p => /^(From|Subject):|Dear students|Regards/.test(p)), "email headers and greetings are left out");
await page.click("details.card summary"); await page.waitForTimeout(150);
await snap("material");
await next();

/* 3. Shape the letter */
ok((await h1()) === "Shape the letter", "shape step");
const p1 = await page.evaluate(async () => { const m = await import("/build/prompts.mjs"); return m.planPrompt(JSON.parse(localStorage.getItem("campaign-builder-v1"))); });
fs.writeFileSync(path.join(OUT, "prompt-1.txt"), p1);
ok(p1.length < 14000, `prompt 1 is ${p1.length} characters`);
await paste("plan", read("reply-1-plan.md"));
ok(await page.isVisible("#sec-who"), "the suggestion opens as sections to approve");
ok((await page.inputValue('[data-bind="plan.context.decider"]')) === "the University", "context was detected");
const mockFields = await page.$$eval(".form-mock .mock-block .mock-legend", els => els.map(e => e.textContent.trim()));
ok(mockFields.length === 7 && mockFields.includes("How many nights a week?"), `the form preview shows the designed fields: ${mockFields.join(" / ")}`);
// A human edit, made by clicking the field in the preview: drop the speculative "access requirements" option
await page.click('[data-sel="f1"]'); await page.waitForTimeout(250);
await page.fill('[data-fieldopts="1"]', "I live off campus | Off-campus students used the library overnight twice as often as college residents, and can't use college study rooms.\nI work while I study | Working students can only study after their shifts, and closing at 10pm cuts them off.");
await page.click(".poster h1"); await page.waitForTimeout(300);
await snap("shape-form");
ok(/Next to approve \(5 left\)/.test(await page.textContent(".nav")), "the fixed bar says how many sections are left");
for (const key of ["who", "facts", "form", "points", "asks"]) { await page.click(`[data-ok="${key}"]`); await page.waitForTimeout(250); }
ok(/Next: write every version/.test(await page.textContent(".nav")), "once every section is approved, Next moves on");
await snap("shape-approved");
await next();

/* 4. Write and check */
ok((await h1()) === "Write and check", "write step");
const p2 = await page.evaluate(async () => { const m = await import("/build/prompts.mjs"); return m.writePrompt(JSON.parse(localStorage.getItem("campaign-builder-v1"))); });
fs.writeFileSync(path.join(OUT, "prompt-2.txt"), p2);
ok(p2.length < 14000, `prompt 2 is ${p2.length} characters`);
await paste("write", read("reply-2-write-part1.md"));
ok(await page.isVisible("dialog.guide >> text=Your AI stopped partway"), "a cut-off reply opens the 'stopped partway' pop-up");
await snap("write-stopped-popup", false);
await page.click('[data-act="copyContinue"]'); await page.waitForTimeout(200);
await page.click("dialog.guide .guide-foot [data-close]"); await page.waitForTimeout(300);
ok((await page.textContent('[data-round="write"] h2')) === "Ask for the rest", "the card behind it now asks for only the rest");
await paste("write", read("reply-3-write-part2.md"));
let left = await page.evaluate(async () => { const a = await import("/build/assemble.mjs"); return a.writingMissing(JSON.parse(localStorage.getItem("campaign-builder-v1"))); });
if (left.length) { fs.writeFileSync(path.join(OUT, "still-missing.txt"), left.join("\n")); await page.click("dialog.guide .guide-foot [data-close]").catch(() => {}); await paste("write", "```yaml\nfields:\n  any-of-these:\n    i-have-access: [\"x\", \"y\"]\n```"); }
ok(await page.isVisible("text=Everything's written"), "the second part completes it"); 
const checks = await page.$$eval(".card .status b", bs => bs.map(b => b.textContent));
fs.writeFileSync(path.join(OUT, "checks.txt"), checks.join("\n"));
ok(checks.filter(t => /^(Content|Letters):/.test(t)).length === 2, "the letter checks ran on the same step (send buttons are checked at publish)");
ok(!(await page.$(".status.bad")), "no automatic check failed");
const letters = await page.$$eval(".letters .letter", ls => ls.map(l => l.innerText));
fs.writeFileSync(path.join(OUT, "sample-letters.txt"), letters.join("\n\n-----\n\n"));
ok(letters.length === 4, "four sample letters shown");
await page.click('details.card:has([data-round="review"]) > summary'); await page.waitForTimeout(200);
await paste("review", read("reply-4-review.md"));
await page.click('[data-act="acceptAll"]'); await page.waitForTimeout(300);
const fixed = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("campaign-builder-v1")).gen));
ok(!fixed.includes("three deadlines in week 9") && fixed.includes("deadlines earlier in semester"), "Accept all applied the review's fixes");
await page.check('[data-bind="review.readThrough"]'); await page.waitForTimeout(300);
await snap("write-and-check");
await next();

/* 5. Recipients */
ok((await h1()) === "Recipients", "recipients step");
await page.click('[data-act="addGroup"]'); await page.waitForTimeout(200);
await page.fill('[data-bind="recipients.groups.1.label"]', "University Services Committee");
await page.click('[data-act="showImport"][data-g="g1"]');
await page.fill('[data-import="g1"] textarea', read("recipients.tsv"));
await page.click('[data-act="importPeople"][data-g="g1"]'); await page.waitForTimeout(300);
const people = await page.evaluate(() => JSON.parse(localStorage.getItem("campaign-builder-v1")).recipients.people);
ok(people.length === 6, `${people.length} people imported`);
ok(people.filter(p => p.groups[0] === "g2").length === 3, "the committee members landed in the committee list");
ok(people.every(p => p.to_status === "confirmed"), "pasted addresses count as checked");
await page.click('[data-status="0.to"]'); await page.waitForTimeout(200);
ok(/Mark as checked/.test(await page.textContent('[data-status="0.to"]')), "an address can be marked as not checked again");
await page.click('[data-status="0.to"]'); await page.waitForTimeout(300);
const radios = await page.$$eval(".mock-radios label", ls => ls.map(l => l.textContent.trim()));
ok(radios.length === 2 && /\(3\)$/.test(radios[0]) && /\(6\)$/.test(radios[1]), `preview choices: ${radios.join(" / ")}`);
await snap("recipients");
await page.setViewportSize({ width: 400, height: 860 }); await snap("recipients-phone"); await page.setViewportSize({ width: 1280, height: 900 });
await next();

/* 6. Design and publish (download path; GitHub sign-in isn't configured locally) */
ok((await h1()) === "Design and publish", "design and publish step");
await page.waitForTimeout(800);
await snap("design-poster");
await page.click('.look:has-text("Formal submission")'); await page.waitForTimeout(400);
ok(await page.isChecked('.font-card input[value="editorial"]') && await page.isChecked('.opt input[value="paper"]'), "a ready-made look sets the type and band in one click");
ok(/Ready to publish|Almost ready/.test(await page.textContent(".card.ready")), "a summary says what's going live");
await page.click('[data-act="darkPreview"]'); await page.waitForTimeout(600);
ok(/<html data-theme="dark"/.test(await page.evaluate(() => document.querySelector("#pv").srcdoc)), "the preview can show dark mode");
await page.screenshot({ path: "out/dryrun/10b-design-viewport.png" });
await page.click('[data-act="darkPreview"]'); await page.waitForTimeout(300);
await page.click('.font-card:has(input[value="editorial"])'); await page.waitForTimeout(400);
await page.click('.opt:has(input[value="paper"])'); await page.waitForTimeout(400);
// Your own element: describe it, paste an AI's reply, see it in the preview
await page.click('#visual-card summary'); await page.fill('[data-bind="design.visualIdea"]', ""); await page.click('[data-act="copyVisual"]'); await page.waitForTimeout(200);
ok(/Describe it first/.test(await page.textContent("#toast")), "asks for a description before copying the element prompt");
await page.click('#visual-card .chip-btn'); await page.click('[data-act="copyVisual"]'); await page.waitForTimeout(200);
const vprompt = await page.evaluate(() => navigator.clipboard.readText().catch(() => ""));
ok(!vprompt || (/var\(--band-ink\)/.test(vprompt) && /No JavaScript/.test(vprompt)), "the element prompt explains the page's colours and rules");
const vreply = "Here you go:\n```html\n<div class=\"weeks-row\" role=\"img\" aria-label=\"Opening hours cut\">\n    <span>Mon</span><span class=\"cut\" onclick=\"alert(1)\">Sat</span><img src=\"https://evil.example/x.png\"><script>alert(1)</script></div>\n```\n```css\n.weeks-row { display: flex; gap: 4px; }\n.cut { background: var(--band-ink); color: var(--band); background-image: url(https://evil.example/t.png); }\nbody { background: red; }\n```";
await page.fill("#visualReply", vreply); await page.waitForTimeout(1500);
const pv = await page.evaluate(() => document.querySelector("#pv").srcdoc);
ok(/class="custom-visual"><div class="weeks-row"/.test(pv) && /\.custom-visual \.cut/.test(pv), "the pasted element appears in the preview, its styles kept inside it");
const vcss = (pv.match(/\.custom-visual[^<]*/g) || []).join(" ");
ok(!/evil\.example|onclick|alert\(1\)|<script>alert/.test(pv) && !/(^|\})\s*body\s*\{/.test(vcss), "scripts, outside files and page-wide styles are removed");
ok(!/Fix these before publishing/.test(await page.textContent("#panel")), "an indented element reply isn't flagged as a text problem");
await snap("design-element");
await page.click('details.card:has([data-bind="page.authorised"]) > summary'); await page.waitForTimeout(150);
await page.fill('[data-bind="page.authorised"]', "Authorised by A. Organiser, Northbridge Student Union (fictional)");
await page.fill('[data-bind="page.name_label"]', "First name"); await page.waitForTimeout(900);
await snap("design-editorial-paper");
await page.click('.font-card:has(input[value="poster"])'); await page.waitForTimeout(300);
await page.click('.opt:has(input[value="solid"])'); await page.waitForTimeout(600);
const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-act="download"]')]);
const zipPath = path.join(OUT, "keepnorthbridgelibraryopen.zip"); await dl.saveAs(zipPath);
const unzip = (buf) => { const out = {}; let o = 0; while (buf.readUInt32LE(o) === 0x04034b50) { const n = buf.readUInt16LE(o + 26), size = buf.readUInt32LE(o + 18); const name = buf.slice(o + 30, o + 30 + n).toString(); out[name] = buf.slice(o + 30 + n, o + 30 + n + size); o += 30 + n + size; } return out; };
const files = unzip(fs.readFileSync(zipPath));
ok(["index.html", "og-image.png", "campaign.yaml", "ledger.yaml"].every(f => files[f]), "download has the page, image, content and ledger");
const htmlOut = files["index.html"].toString();
ok(htmlOut.includes("Authorised by A. Organiser") && htmlOut.includes(">First name<"), "custom wording and footer reach the page");
const site = path.join(OUT, "site"); fs.mkdirSync(site, { recursive: true });
Object.entries(files).forEach(([n, b]) => fs.writeFileSync(path.join(site, n), b));
ok(errors.length === 0, `no page errors${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);

// Look at the finished page itself, at phone width
const pg2 = await ctx.newPage(); await pg2.setViewportSize({ width: 400, height: 860 });
await pg2.goto("file://" + path.join(site, "index.html")); await pg2.waitForTimeout(600);
await pg2.fill("#name", "Sam"); await pg2.check("#use-after-late-shift");
await pg2.check("#in-many-nights-week-most-nights"); await pg2.click("#more summary"); await pg2.fill("#in-live", "Westside"); await pg2.fill("#in-student-number", "n7654321");
await pg2.waitForTimeout(200);
const letter = await pg2.textContent("#oBody");
ok(/most nights|Most nights/.test(letter), "the main-form choice adds its paragraph to the letter");
ok(/Westside/.test(letter) && /n7654321/.test(letter), "typed answers go into a sentence and the sign-off");
await pg2.screenshot({ path: path.join(OUT, `${String(++shot).padStart(2, "0")}-finished-page-phone.png`), fullPage: true });
const overflow = await pg2.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
ok(!overflow, "finished page has no sideways scroll at 400px");

fs.writeFileSync(path.join(OUT, "log.txt"), log.join("\n"));
await browser.close();
console.log(`\nScreenshots and outputs in ${path.relative(ROOT, OUT)}/`);
