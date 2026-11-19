#!/usr/bin/env node
// Usage: node tools/build.js <slug> [--no-image]
// Validates campaigns/<slug>/campaign.yaml and writes out/<slug>/index.html and og-image.png.
const fs = require("fs");
const path = require("path");
const { ROOT, loadCampaign, validate, renderPage, outDir } = require("./lib");

async function build(slug, { image = true, quiet = false } = {}) {
  const { raw, ledger } = loadCampaign(slug);
  const { errors, warnings, notes } = validate(raw, ledger);
  const log = quiet ? () => {} : console.log;
  notes.forEach(n => log("  note: " + n));
  warnings.forEach(w => log("  warning: " + w));
  if (errors.length) {
    console.error(`\n${slug}: ${errors.length} problem(s) in the content file:`);
    errors.forEach(e => console.error("  ✗ " + e));
    const e = new Error("Content validation failed"); e.validation = errors; throw e;
  }
  const html = renderPage(raw);
  const dir = outDir(slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html);
  // Syntax-check the inlined script
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  new Function(script);
  log(`  built ${path.relative(ROOT, path.join(dir, "index.html"))} (${(html.length / 1024).toFixed(1)} KB)`);
  if (image) {
    const { makeOgImage } = require("./og");
    const r = await makeOgImage(raw, path.join(dir, "og-image.png"));
    if (!r.fontOk) console.warn("  warning: Archivo didn't load for the preview image (offline?); it used a fallback font");
    log(`  built ${path.relative(ROOT, path.join(dir, "og-image.png"))} (headline ${r.size}px)`);
  }
  return { raw, html, dir };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const slug = args.find(a => !a.startsWith("--"));
  if (!slug) { console.error("Usage: node tools/build.js <slug> [--no-image]"); process.exit(2); }
  build(slug, { image: !args.includes("--no-image") }).catch(e => { if (!e.validation) console.error(e); process.exit(1); });
}

module.exports = { build };
