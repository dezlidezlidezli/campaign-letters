// Regenerates the PDF and Word files in this folder from _sources/. Run: node demo-material/_sources/make.mjs
import { chromium } from "../../node_modules/playwright-core/index.mjs";
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, "..");
const b = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
for (const [src, out] of [["nurse-memo.html", "2-nurse-staffing/board-memo.pdf"], ["rent-notice.html", "3-student-rents/rent-increase-notice.pdf"]]) {
  const p = await b.newPage(); await p.goto("file://" + path.join(here, src)); await p.pdf({ path: path.join(root, out), format: "A4" }); console.log("wrote", out);
}
await b.close();
