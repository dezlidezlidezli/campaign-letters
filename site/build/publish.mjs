import { themeOf } from "../engine/core.mjs";
// Getting the finished page out: the link-preview image (drawn on a canvas), a download (zip),
// and publishing to the campaign's own GitHub account as <account>.github.io.

/* ---------- Link-preview image, 1200 x 630 ---------- */
export async function drawPreview(raw) {
  const T = themeOf(raw), fam = `"${T.font.family}"`;
  await Promise.all([document.fonts.load(`${T.font.canvas} 100px ${fam}`), document.fonts.load('500 40px "Archivo"')]).catch(() => {});
  const W = 1200, H = 630, X = 72;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const paper = T.band === "paper";
  const ink = paper ? raw.colors.band : raw.colors.band_ink, band = paper ? "#f6f2ea" : raw.colors.band;
  g.fillStyle = band; g.fillRect(0, 0, W, H);

  const strip = raw.visual && raw.visual.type === "strip" ? raw.visual : null;
  const stripH = strip ? 44 : 0;
  const tagY = H - 50 - stripH - (strip ? 24 : 0);
  const head = T.upper ? String(raw.headline || raw.title).toUpperCase() : String(raw.headline || raw.title);
  const words = head.split(/\s+/);
  const maxW = W - 2 * X, maxH = tagY - 60 - 44;
  // Largest size whose wrapped lines fit
  let size = 260, lines = [];
  for (; size >= 60; size -= 4) {
    g.font = `${T.font.canvas} ${size}px ${fam}, "Arial Narrow", sans-serif`;
    lines = []; let cur = "";
    for (const w of words) { const t = cur ? cur + " " + w : w; if (g.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; } }
    lines.push(cur);
    if (lines.length * size * (T.upper ? 0.86 : 0.98) <= maxH && lines.every(l => g.measureText(l).width <= maxW)) break;
  }
  g.fillStyle = ink; g.textBaseline = "top";
  lines.forEach((l, i) => g.fillText(l, X - size * 0.02, 44 + i * size * (T.upper ? 0.86 : 0.98)));

  g.font = `500 40px "Archivo", Arial, sans-serif`; g.textBaseline = "alphabetic";
  const tag = String(raw.og_tagline || "").trim();
  g.fillText(tag.toLowerCase() === String(raw.headline || raw.title || "").trim().toLowerCase() ? "" : tag, X, tagY, maxW);

  if (strip) {
    const cells = strip.cells.map(x => typeof x === "object" ? x : { label: String(x) });
    const cols = cells.reduce((n, x) => n + (x.span || 1), 0), cw = maxW / cols, top = H - 50 - stripH;
    g.globalAlpha = 0.55; g.strokeStyle = ink; g.lineWidth = 2; g.strokeRect(X, top, maxW, stripH); g.globalAlpha = 1;
    let col = 0;
    g.font = `500 26px "Archivo", Arial, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    cells.forEach((x, i) => {
      const x0 = X + col * cw, w = (x.span || 1) * cw;
      if (x.highlight) { g.fillStyle = ink; g.fillRect(x0, top, w, stripH); g.fillStyle = band; g.font = `800 26px "Archivo", Arial, sans-serif`; }
      else { g.fillStyle = ink; g.font = `500 26px "Archivo", Arial, sans-serif`; if (i) { g.globalAlpha = 0.35; g.fillRect(x0, top, 1, stripH); g.globalAlpha = 1; } }
      g.fillText(x.label, x0 + w / 2, top + stripH / 2 + 1, w - 6);
      col += x.span || 1;
    });
    g.textAlign = "left";
  }
  return new Promise(res => c.toBlob(res, "image/png"));
}

/* ---------- Zip (stored, no compression) ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export async function zip(files) {   // files: [{ name, data: Uint8Array|string|Blob }]
  const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
  for (const f of files) {
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : f.data;
    const name = enc.encode(f.name), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [8, 0, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]].forEach(([o, v, n]) => n === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4]].forEach(([o, v, n]) => n === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4]].forEach(([o, v, n]) => n === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: "application/zip" });
}

/* ---------- GitHub ---------- */
const API = "https://api.github.com";
async function gh(token, path, opts = {}) {
  let r;
  try { r = await fetch(API + path, { ...opts, headers: { accept: "application/vnd.github+json", authorization: "Bearer " + token, "x-github-api-version": "2022-11-28", ...(opts.body ? { "content-type": "application/json" } : {}) } }); }
  catch (_) { throw Object.assign(new Error("Couldn't reach GitHub. Check your internet connection and try again."), { offline: true }); }
  if (r.status === 403 || r.status === 429) {
    const left = r.headers.get("x-ratelimit-remaining");
    if (left === "0" || r.status === 429) throw new Error("GitHub is limiting requests for a while. Wait a few minutes and try again.");
  }
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, data };
}
const b64 = async (data) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function whoAmI(token) {
  const r = await gh(token, "/user");
  if (!r.ok) throw Object.assign(new Error("GitHub sign-in has expired. Sign in again."), { expired: r.status === 401 });
  return r.data.login;
}

// Publish index.html + og-image.png to <login>.github.io. progress(text) reports each step.
export async function publishToGitHub(token, { html, image, title }, progress = () => {}, confirmReplace = () => true) {
  const login = await whoAmI(token);
  const repo = `${login.toLowerCase()}.github.io`;
  const url = `https://${repo}/`;
  progress(`Signed in as ${login}`);
  let r = await gh(token, `/repos/${login}/${repo}`);
  if (r.status === 404) {
    progress(`Creating ${repo}`);
    r = await gh(token, "/user/repos", { method: "POST", body: JSON.stringify({ name: repo, description: title, homepage: url, auto_init: true, has_issues: false, has_wiki: false, has_projects: false }) });
    if (!r.ok) throw new Error("GitHub wouldn't create the site: " + ((r.data && r.data.message) || r.status));
    await new Promise(res => setTimeout(res, 1500));
  } else if (!r.ok) throw new Error("Couldn't reach the site on GitHub: " + ((r.data && r.data.message) || r.status));
  const branch = (r.data && r.data.default_branch) || "main";
  // Anything already there that this builder didn't put there needs a yes first
  const ref = encodeURIComponent(branch);
  const root = await gh(token, `/repos/${login}/${repo}/contents/?ref=${ref}`);
  // Not knowing what's there is not the same as nothing being there
  if (!root.ok && root.status !== 404) throw new Error("Couldn't check what's already on the site: " + ((root.data && root.data.message) || root.status) + ". Try again in a minute.");
  const OURS = new Set(["index.html", "og-image.png", ".nojekyll", "README.md"]);
  const theirs = Array.isArray(root.data) ? root.data.map(f => f.name).filter(n => !OURS.has(n)) : [];
  const hasPage = Array.isArray(root.data) && root.data.some(f => f.name === "index.html");
  if ((hasPage || theirs.length) && !confirmReplace({ hasPage, theirs, url })) throw new Error("Not published: the existing site was left as it is.");
  const pagesNow = await gh(token, `/repos/${login}/${repo}/pages`);
  const src = pagesNow.ok && pagesNow.data && pagesNow.data.source;
  if (src && (src.branch !== branch || (src.path || "/") !== "/")) throw new Error(`This account's site is published from "${src.branch}${src.path || ""}", not from its main branch. Change it in the repository's Settings → Pages to "${branch}" and "/ (root)", then publish again.`);
  const files = [["index.html", html], ["og-image.png", image], [".nojekyll", ""]];
  for (const [path, data] of files) {
    progress(`Uploading ${path}`);
    const cur = await gh(token, `/repos/${login}/${repo}/contents/${path}?ref=${ref}`);
    const body = { message: `Update ${path}`, content: await b64(data), branch, ...(cur.ok && cur.data && cur.data.sha ? { sha: cur.data.sha } : {}) };
    let put = await gh(token, `/repos/${login}/${repo}/contents/${path}`, { method: "PUT", body: JSON.stringify(body) });
    // A brand-new repository can take a moment to be ready; a clash means someone else changed it: re-read and retry
    for (let k = 0; k < 3 && (put.status === 409 || put.status === 404 || put.status === 422); k++) {
      await new Promise(res => setTimeout(res, 1500 * (k + 1)));
      const again = await gh(token, `/repos/${login}/${repo}/contents/${path}?ref=${ref}`);
      put = await gh(token, `/repos/${login}/${repo}/contents/${path}`, { method: "PUT", body: JSON.stringify({ ...body, ...(again.ok && again.data && again.data.sha ? { sha: again.data.sha } : {}) }) });
    }
    if (!put.ok) throw new Error(`Couldn't upload ${path}: ${(put.data && put.data.message) || put.status}`);
  }
  progress("Turning on GitHub Pages");
  const pages = await gh(token, `/repos/${login}/${repo}/pages`);
  if (pages.status === 404) {
    const on = await gh(token, `/repos/${login}/${repo}/pages`, { method: "POST", body: JSON.stringify({ source: { branch, path: "/" } }) });
    if (!on.ok && on.status !== 409) throw new Error("Couldn't turn on GitHub Pages: " + ((on.data && on.data.message) || on.status));
  }
  return { login, repo, url, at: Date.now() };
}

// After publishing, GitHub takes a minute or so to build. Resolves true once the page answers.
// "since": the upload time, so an earlier build that's already finished doesn't count.
export async function waitUntilLive(token, login, repo, onTick = () => {}, since = 0) {
  for (let i = 0; i < 60; i++) {
    const r = await gh(token, `/repos/${login}/${repo}/pages/builds/latest`);
    const st = r.data && r.data.status;
    const fresh = !since || (r.data && Date.parse(r.data.created_at || r.data.updated_at || 0) >= since - 120000);   // allow for a computer clock that's a little fast
    onTick(st || "waiting");
    if (st === "built" && fresh) return true;
    if (st === "errored" && fresh) return false;
    await new Promise(res => setTimeout(res, 5000));
  }
  return false;
}
