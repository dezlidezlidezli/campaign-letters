// Node wrapper around engine/core.mjs: reads campaign and engine files from disk.
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");
const core = require("../engine/core.mjs");

const ROOT = path.resolve(__dirname, "..");
// A slug names campaigns/<slug>; a path (with a slash) names any folder holding campaign.yaml
const campaignDir = (slug) => slug.includes("/") ? path.resolve(slug) : path.join(ROOT, "campaigns", slug);
const outDir = (slug) => path.join(ROOT, "out", path.basename(slug));
const engineFiles = () => Object.fromEntries(["template.html", "runtime.js", "compose.js"].map(f => [f.split(".")[0], fs.readFileSync(path.join(ROOT, "engine", f), "utf8")]));

function loadCampaign(slug) {
  const dir = campaignDir(slug);
  const file = path.join(dir, "campaign.yaml");
  if (!fs.existsSync(file)) throw new Error(`No campaign file at ${path.relative(ROOT, file)}`);
  const raw = yaml.load(fs.readFileSync(file, "utf8"));
  const ledgerFile = path.join(dir, "ledger.yaml");
  const ledger = fs.existsSync(ledgerFile) ? yaml.load(fs.readFileSync(ledgerFile, "utf8")) : null;
  return { raw, ledger, dir };
}

const renderPage = (raw) => core.renderPage(raw, engineFiles());

module.exports = { ...core, ROOT, campaignDir, outDir, loadCampaign, renderPage, engineFiles };
