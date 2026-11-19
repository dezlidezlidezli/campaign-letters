// Measures the letter problems reviewers kept finding, across every saved demo campaign (300 letters each).
// Unlike a reviewer's impression of 12 letters, these are counts, so they can be compared run to run.
//   node tests/letter-quality.mjs [folder …]      (default: every out/review-*/*/site/index.html)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { composeLetter } = createRequire(import.meta.url)(path.join(ROOT, "engine/compose.js"));
const folders = process.argv.slice(2).length ? process.argv.slice(2)
  : fs.readdirSync(path.join(ROOT, "out")).filter(d => /^review-(round10|heldout)$/.test(d))
      .flatMap(d => fs.readdirSync(path.join(ROOT, "out", d)).map(x => path.join(ROOT, "out", d, x)))
      .filter(d => fs.existsSync(path.join(d, "site/index.html")));

// Hard rules are zero. The last three are regression guards set just above what the builder does now: a change
// that makes letters more repetitive fails here. (figureTwice still counts some different facts that share a figure.)
const LIMITS = { tickLost: 0, writingTwice: 0, bareCommand: 0, badGreeting: 0, noIdentity: 0, closingTwice: 0.04, figureTwice: 0.2, topParagraph: 0.2 };
const FIG = /\$\d[\d,]*|\b\d+%|\b\d+(\.\d+)?[\s-]?(minutes?|kilometres?|km|metres?)\b|\b\d{1,2}\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/gi;
let failed = false;
console.log("campaign".padEnd(34), Object.keys(LIMITS).map(k => k.padStart(13)).join(""));
for (const dir of folders) {
  const C = JSON.parse(fs.readFileSync(path.join(dir, "site/index.html"), "utf8").match(/const C = (\{.*?\});\n/s)[1]);
  const kinds = Object.keys(C.stage_labels || {});
  const n = { tickLost: 0, writingTwice: 0, bareCommand: 0, badGreeting: 0, noIdentity: 0, closingTwice: 0, figureTwice: 0 };
  const paras = new Map(); let ticks = 0, letters = 0;
  for (let i = 0; i < 300; i++) {
    const stage = kinds.length && i % 2 ? kinds[i % kinds.length] : "";
    const uses = C.lead.options.filter((o, j) => (i * 7 + j * 3) % 5 < 2 && (!o.for || o.for === stage)).map(o => o.id);
    const L = composeLetter(C, "q-" + i, { name: "Sam", stage, uses, option: C.recipients[i % C.recipients.length].id, own: i % 4 === 3 ? "This matters to me." : "" });
    const b = L.body, low = b.toLowerCase(), ps = b.split("\n\n"); letters++;
    for (const id of uses) {
      ticks++;
      const a = C.arguments.find(x => x.id === C.lead.options.find(o => o.id === id).argument);
      const words = new Set((a.primary.concat(a.secondary).join(" ").toLowerCase().match(/[a-z]{5,}/g) || []));
      if ([...words].filter(w => low.includes(w)).length < 3) n.tickLost++;
    }
    if ((ps[1].match(/\bwrit/gi) || []).length > 1) n.writingTwice++;
    if (ps.slice(1, -1).some(p => /^(Keep|Withdraw|Reverse|Maintain|Pause|Stop|Publish|Release|Consult|Talk|Remove|Continue|Ask|Defer|Fund|Restore)\b/.test(p))) n.bareCommand++;
    if (/[:;]\s*[,\s]|,\s*,|\s,|\(\s*\)/.test(ps[0])) n.badGreeting++;
    if (!/\bI am\b|\bI'm\b|\bMy name is\b|\bAs (a|an|someone)\b|\bwrit\w* (to you )?(myself )?as\b|\bThis letter is from\b/.test(ps[1])) n.noIdentity++;
    if ((b.match(/\bI hope\b/g) || []).length > 1 || (b.match(/\breply\b/gi) || []).length > 1) n.closingTwice++;
    // A figure counts as repeated only when two sentences with it say mostly the same thing
    const sents = b.split(/(?<=[.!?])\s+|\n/).filter(x => FIG.test(x)); FIG.lastIndex = 0;
    const words = (x) => new Set(x.toLowerCase().match(/[a-z]{4,}/g) || []);
    if (sents.some((x, k) => sents.slice(k + 1).some(y => { const fx = (x.match(FIG) || []).map(z => z.toLowerCase().replace(/[\s-]+/g, "")); FIG.lastIndex = 0; const fy = (y.match(FIG) || []).map(z => z.toLowerCase().replace(/[\s-]+/g, "")); FIG.lastIndex = 0;
      if (!fx.some(z => fy.includes(z))) return false; const a = words(x), c = words(y); return [...a].filter(w => c.has(w)).length / Math.max(1, Math.min(a.size, c.size)) >= 0.5; }))) n.figureTwice++;
    // Everyone asks for the same things, so the list of asks isn't counted as sameness
    ps.slice(1, -2).filter(p => p !== "This matters to me." && !/:\n(- |1\. )/.test(p)).forEach(p => paras.set(p, (paras.get(p) || 0) + 1));
  }
  const top = Math.max(...paras.values()) / letters;
  const rate = { tickLost: n.tickLost / Math.max(1, ticks), writingTwice: n.writingTwice / letters, bareCommand: n.bareCommand / letters, badGreeting: n.badGreeting / letters,
    noIdentity: n.noIdentity / letters, closingTwice: n.closingTwice / letters, figureTwice: n.figureTwice / letters, topParagraph: top };
  const cells = Object.keys(LIMITS).map(k => { const bad = rate[k] > LIMITS[k]; if (bad) failed = true; return ((bad ? "✗ " : "") + (100 * rate[k]).toFixed(1) + "%").padStart(13); });
  console.log(path.relative(path.join(ROOT, "out"), dir).padEnd(34), cells.join(""));
}
console.log(failed ? "\nSome measures are over their limits (marked ✗)." : "\nAll measures within limits.");
process.exitCode = failed ? 1 : 0;
