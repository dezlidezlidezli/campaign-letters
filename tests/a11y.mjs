// Accessibility audit: runs axe (WCAG 2.1 A and AA) on the landing page, every builder step, the GitHub guide,
// and a finished campaign page in light and dark mode. Needs `npm run dev` running and `node tests/dryrun.mjs` run once.
//   node tests/a11y.mjs            prints every problem and exits 1 if there are any
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = await import(path.join(ROOT, "node_modules/playwright-core/index.mjs"));
const AXE = path.join(ROOT, "node_modules/axe-core/axe.min.js");
const BASE = "http://127.0.0.1:8787";
const state = JSON.parse(fs.readFileSync(path.join(ROOT, "out/review/4-youth-centre/state.json"), "utf8"));
Object.assign(state, { v: 3 });
state.review.readThrough = true;
state.published = { url: "https://savetheyouthcentre.github.io/", at: new Date().toISOString(), hash: "old", via: "github" };

const b = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
let total = 0;
async function audit(label, setup, { scheme = "light", width = 1180 } = {}) {
  const ctx = await b.newContext({ viewport: { width, height: 900 }, colorScheme: scheme });
  const page = await ctx.newPage();
  await setup(page, ctx);
  await page.waitForTimeout(700);
  await page.addScriptTag({ path: AXE });
  const res = await page.evaluate(async () => await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }, iframes: false, rules: { region: { enabled: false } } }));
  const bad = res.violations.filter(v => v.impact !== "minor");
  total += bad.length;
  console.log(`${bad.length ? "✗" : "✓"} ${label} (${scheme}, ${width}px)`);
  for (const v of bad) {
    console.log(`    ${v.impact} · ${v.id}: ${v.help}`);
    v.nodes.slice(0, 4).forEach(n => console.log(`      ${n.target.join(" ")}  ${(n.failureSummary || "").split("\n").slice(1, 2).join(" ").trim()}`));
    if (v.nodes.length > 4) console.log(`      …and ${v.nodes.length - 4} more`);
  }
  await ctx.close();
}
const builderAt = (step, extra = async () => {}) => async (page, ctx) => {
  await ctx.addInitScript((s) => { try { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("campaign-builder-v1", s); sessionStorage.setItem("seeded", "1"); } } catch (_) {} }, JSON.stringify({ ...state, step }));
  await page.goto(BASE + "/build/");
  await page.waitForTimeout(900);
  await extra(page);
};

for (const scheme of ["light", "dark"]) {
  await audit("Landing page", async (p) => { await p.goto(BASE + "/"); }, { scheme });
  await audit("Privacy page", async (p) => { await p.goto(BASE + "/privacy/"); }, { scheme });
  await audit("Start (empty)", async (p) => { await p.goto(BASE + "/build/"); }, { scheme });
  for (const [i, name] of ["Start", "Your material", "Shape the letter", "Write and check", "Recipients", "Design and publish"].entries())
    await audit(name, builderAt(i, async (p) => { if (i === 2) await p.click('[data-unok="who"]').catch(() => {}); }), { scheme });
  await audit("GitHub guide", builderAt(0, async (p) => { await p.click('[data-guide="github"]'); }), { scheme });
  const site = path.join(ROOT, "out/dryrun/site/index.html");
  if (fs.existsSync(site)) await audit("Campaign page", async (p) => { await p.goto("file://" + site); }, { scheme });
  await audit("Midsems page", async (p) => { await p.goto("file://" + path.join(ROOT, "out/save-our-midsems/index.html")); }, { scheme });
}
await audit("Design and publish, phone", builderAt(5), { width: 390 });
await audit("Campaign page, phone", async (p) => { await p.goto("file://" + path.join(ROOT, "out/dryrun/site/index.html")); }, { width: 390 });
await b.close();
console.log(total ? `\n${total} problem types found.` : "\nNo accessibility problems found.");
process.exitCode = total ? 1 : 0;
