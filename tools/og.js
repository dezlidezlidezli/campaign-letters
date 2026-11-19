// Draws the 1200x630 link-preview image from the campaign's title, tagline, colours and visual,
// by rendering an HTML card in headless Chrome and screenshotting it.
const { esc, visualHtml } = require("./lib");

function cardHtml(raw) {
  const vis = visualHtml(raw.visual);
  const c = raw.colors;
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..100,500..900&display=block">
<style>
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
