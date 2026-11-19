// Publishing to GitHub, tested against a simulated GitHub API (no account or network needed).
//   node tests/publish-mock.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { publishToGitHub, waitUntilLive, whoAmI } = await import(path.join(ROOT, "site/build/publish.mjs"));

let bad = 0;
const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) bad++; };

// A small in-memory GitHub: one user, their repos, files, Pages settings and builds
function fakeGitHub({ login = "SaveTheLibrary", repoExists = false, files = {}, pages = null, conflictsOnce = 0, notReadyOnce = 0, rateLimited = false, offline = false, tokenOk = true } = {}) {
  const st = { repo: repoExists, files: { ...files }, pages, builds: [], puts: [], conflicts: conflictsOnce, notReady: notReadyOnce, created: false };
  const repo = `${login.toLowerCase()}.github.io`;
  globalThis.fetch = async (url, opts = {}) => {
    if (offline) throw new TypeError("Failed to fetch");
    const u = new URL(url), p = u.pathname, m = (opts.method || "GET").toUpperCase();
    const res = (status, body, headers = {}) => new Response(status === 204 ? null : JSON.stringify(body ?? {}), { status, headers });
    if (rateLimited) return res(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
    if (!tokenOk) return res(401, { message: "Bad credentials" });
    if (p === "/user") return res(200, { login });
    if (p === `/repos/${login}/${repo}` && m === "GET") return st.repo ? res(200, { default_branch: "main" }) : res(404, {});
    if (p === "/user/repos" && m === "POST") { st.repo = true; st.created = true; return res(201, { default_branch: "main" }); }
    const cm = p.match(new RegExp(`^/repos/${login}/${repo.replace(/\./g, "\\.")}/contents/(.*)$`));
    if (cm) {
      const f = decodeURIComponent(cm[1]);
      if (m === "GET" && f === "") return res(200, Object.keys(st.files).map(name => ({ name })));
      if (m === "GET") return st.files[f] ? res(200, { sha: "sha-" + f }) : res(404, {});
      if (m === "PUT") {
        if (st.notReady > 0) { st.notReady--; return res(404, { message: "Not Found" }); }
        if (st.conflicts > 0) { st.conflicts--; return res(409, { message: "is at sha but expected" }); }
        const body = JSON.parse(opts.body); st.files[f] = true; st.puts.push({ f, sha: body.sha || null });
        st.builds.push({ status: "built", created_at: new Date().toISOString() });
        return res(200, {});
      }
    }
    if (p === `/repos/${login}/${repo}/pages`) {
      if (m === "GET") return st.pages ? res(200, { source: st.pages }) : res(404, {});
      if (m === "POST") { st.pages = JSON.parse(opts.body).source; return res(201, {}); }
    }
    if (p === `/repos/${login}/${repo}/pages/builds/latest`) return st.builds.length ? res(200, st.builds[st.builds.length - 1]) : res(404, {});
    return res(404, { message: "unexpected " + m + " " + p });
  };
  return st;
}
const page = { html: "<!doctype html><title>x</title>", image: new Blob(["png"]), title: "Save the Library" };
const run = async (opts, confirm = () => true) => { const st = fakeGitHub(opts); try { const out = await publishToGitHub("token", page, () => {}, confirm); return { st, out }; } catch (e) { return { st, err: e }; } };

// 1. A brand-new account: creates the site, uploads the page, image and .nojekyll, turns on Pages
{ const { st, out, err } = await run({});
  ok(!err && st.created && ["index.html", "og-image.png", ".nojekyll"].every(f => st.files[f]) && st.pages && st.pages.branch === "main", "new account: site created, files uploaded, Pages switched on");
  ok(out && out.url === "https://savethelibrary.github.io/", "new account: the address is name.github.io"); }
// 2. Re-publishing our own page: updates files with their current versions, no question asked
{ let asked = 0; const { st, err } = await run({ repoExists: true, files: { "index.html": 1, "og-image.png": 1, ".nojekyll": 1 }, pages: { branch: "main", path: "/" } }, ({ theirs }) => { asked++; return theirs.length === 0; });
  ok(!err && st.puts.every(p => p.sha), "re-publish: each file is replaced using its current version (no conflicts)");
  ok(asked <= 1, "re-publish: at most one confirmation"); }
// 3. Someone else's site is there: asks first, and leaves it alone on "no"
{ let seen = null; const { st, err } = await run({ repoExists: true, files: { "index.md": 1, "_config.yml": 1 } }, (info) => { seen = info; return false; });
  ok(err && /left as it is/.test(err.message) && st.puts.length === 0, "existing site: nothing is changed when the group says no");
  ok(seen && seen.theirs.includes("index.md") && seen.theirs.includes("_config.yml"), "existing site: the question names the files that are there"); }
// 4. Pages published from another branch: a clear message instead of a silent no-show
{ const { st, err } = await run({ repoExists: true, files: {}, pages: { branch: "gh-pages", path: "/" } });
  ok(err && /gh-pages/.test(err.message) && /Settings → Pages/.test(err.message) && st.puts.length === 0, "Pages from another branch: explains how to fix it and uploads nothing"); }
// 5. A new repository that isn't ready yet, and an edit clash: both retried
{ const { st, err } = await run({ notReadyOnce: 1 });
  ok(!err && st.files["index.html"], "new repository not ready yet: the upload is retried");
  const r2 = await run({ repoExists: true, files: { "index.html": 1 }, conflictsOnce: 1 });
  ok(!r2.err && r2.st.puts.find(p => p.f === "index.html"), "a clash with another edit: re-read and retried"); }
// 6. Rate limits, an expired sign-in and no internet give plain messages
{ const r = await run({ rateLimited: true }); ok(r.err && /Wait a few minutes/.test(r.err.message), "rate limited: asks the group to wait");
  const e = await run({ tokenOk: false }); ok(e.err && /expired/.test(e.err.message) && e.err.expired === true, "expired sign-in: says so, and marks it so the token is dropped");
  const o = await run({ offline: true }); ok(o.err && /internet connection/.test(o.err.message) && !o.err.expired, "offline: says to check the connection, and keeps the sign-in"); }
// 7. "It's live" waits for the build of this upload, not an older one
{ const st = fakeGitHub({ repoExists: true });
  st.builds.push({ status: "built", created_at: new Date(Date.now() - 3600e3).toISOString() });
  const since = Date.now(); setTimeout(() => st.builds.push({ status: "built", created_at: new Date().toISOString() }), 50);
  const orig = globalThis.setTimeout; globalThis.setTimeout = (f, ms) => orig(f, Math.min(ms, 20));
  const live = await waitUntilLive("token", "SaveTheLibrary", "savethelibrary.github.io", () => {}, since);
  globalThis.setTimeout = orig;
  ok(live === true && st.builds.length === 2, "live check: an older finished build doesn't count; the new one does"); }
{ fakeGitHub({}); ok(await whoAmI("t") === "SaveTheLibrary", "who's signed in is read from GitHub"); }

console.log(bad ? `\n${bad} failed.` : "\nPublishing behaves correctly in every case.");
process.exitCode = bad ? 1 : 0;
