// Draws the 1200x630 link-preview image from the campaign's title, tagline, colours and visual,
// by rendering an HTML card in headless Chrome and screenshotting it.
const { esc, visualHtml } = require("./lib");
const fs = require("fs"), path = require("path");

// The builder's own copy of Archivo (both subsets, so macrons like ā draw too): no network needed
const ARCHIVO_RANGES = {
  "latin-ext": "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
  "latin": "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
};
function archivoFace() {
  return Object.keys(ARCHIVO_RANGES).map(sub => {
    const b64 = fs.readFileSync(path.join(__dirname, "..", "site", "fonts", `archivo-${sub}.woff2`)).toString("base64");
    return `@font-face { font-family: "Archivo"; font-style: normal; font-weight: 500 900; font-stretch: 62% 100%; font-display: block; src: url(data:font/woff2;base64,${b64}) format("woff2"); unicode-range: ${ARCHIVO_RANGES[sub]}; }`;
  }).join("\n");
}

function cardHtml(raw) {
  const vis = visualHtml(raw.visual);
  const c = raw.colors;
  return `<!doctype html><html><head><meta charset="utf-8">
<style>
  ${archivoFace()}
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
  body { background: ${c.band}; color: ${c.band_ink}; font-family: "Archivo", "Arial Narrow", Arial, sans-serif;
         padding: 44px 72px 50px; display: flex; flex-direction: column; gap: 22px; }
  h1 { margin: 0; font-stretch: 62%; font-weight: 900; text-transform: uppercase; line-height: .84; letter-spacing: -.005em;
       flex: 1; display: flex; align-items: flex-start; overflow-wrap: anywhere; }
  .tag { margin: 0; font-weight: 500; font-size: 40px; line-height: 1.15; }
  :root { --band: ${c.band}; --band-ink: ${c.band_ink}; }
  .strip { display: grid; gap: 6px; }
  .weeks { display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
           border: 2px solid color-mix(in srgb, var(--band-ink) 55%, transparent); }
  .wk { font-size: 26px; text-align: center; padding-block: 6px; font-weight: 500;
        border-right: 1px solid color-mix(in srgb, var(--band-ink) 35%, transparent); }
  .wk:last-child { border-right: 0; }
  .wk.brk { background: var(--band-ink); color: var(--band); font-weight: 800; letter-spacing: .06em; }
  .strip-cap { display: none; }
  ${vis.css}
</style></head><body>
<h1 id="h">${esc(raw.headline)}</h1>
<p class="tag">${esc(raw.og_tagline || raw.intro)}</p>
${vis.html}
<script>
  // Largest headline size that fits the space left above the tagline
  window.fit = () => {
    const h = document.getElementById("h");
    let size = 260;
    h.style.fontSize = size + "px";
    while (size > 60 && (h.scrollHeight > h.clientHeight + 1 || h.scrollWidth > h.clientWidth + 1)) { size -= 4; h.style.fontSize = size + "px"; }
    return size;
  };
</script>
</body></html>`;
}

async function launch() {
  const { chromium } = require("playwright-core");
  try { return await chromium.launch({ channel: "chrome" }); }
  catch (_) { return await chromium.launch(); }
}

async function makeOgImage(raw, file) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.setContent(cardHtml(raw), { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const fontOk = await page.evaluate(() => document.fonts.check('900 100px "Archivo"'));
    const size = await page.evaluate(() => window.fit());
    await page.screenshot({ path: file, type: "png" });
    return { size, fontOk };
  } finally { await browser.close(); }
}

module.exports = { makeOgImage, cardHtml, launch };
