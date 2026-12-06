// "Sign in with GitHub", tested against a pretend GitHub (no account or network needed).
//   node tests/auth-mock.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The Worker is an ES module, but this project's .js files are CommonJS to Node: load its source as a module
const src = fs.readFileSync(path.join(ROOT, "worker/index.js"), "utf8");
const worker = (await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"))).default;

let bad = 0;
const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) bad++; };
const ORIGIN = "https://campaigns.example.org";
const env = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "secret", PUBLIC_ORIGIN: ORIGIN, ASSETS: { fetch: () => new Response("asset") } };
const TOKEN = "gho_pretend</script><b>";
const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), opts });
  if (String(url).includes("/login/oauth/access_token")) {
    const body = JSON.parse(opts.body);
    return new Response(JSON.stringify(body.code === "good" ? { access_token: TOKEN } : { error: "bad_verification_code" }));
  }
  return new Response(null, { status: 204 });
};
const get = (p, headers = {}) => worker.fetch(new Request(ORIGIN + p, { headers }), env);

// 1. Starting: a state cookie only this host can set, and GitHub's account picker
const start = await get("/api/auth/start");
const set = start.headers.get("set-cookie") || "", state = (set.match(/__Host-gh_state=([0-9a-f]+)/) || [])[1];
const to = new URL(start.headers.get("location"));
ok(start.status === 302 && to.host === "github.com" && to.searchParams.get("state") === state && to.searchParams.get("prompt") === "select_account", "start: sends people to GitHub's account picker with a random state");
ok(state && /Path=\/;/.test(set) && /Secure/.test(set) && /HttpOnly/.test(set), "start: state cookie is __Host-, Secure, HttpOnly");
ok(to.searchParams.get("redirect_uri") === ORIGIN + "/api/auth/callback", "start: GitHub returns to this builder's own address");

// 2. A good return: the token is handed over inside a no-store page, never in an address
const cb = await get(`/api/auth/callback?code=good&state=${state}`, { cookie: `__Host-gh_state=${state}` });
const html = await cb.text();
ok(cb.status === 200 && !cb.headers.get("location"), "callback: no redirect carrying the token");
ok(cb.headers.get("cache-control") === "no-store" && cb.headers.get("referrer-policy") === "no-referrer", "callback: page is never cached and sends no referrer");
ok(html.includes('sessionStorage.getItem("auth_pending")') && html.includes('location.replace("/build/#publish")'), "callback: only a tab that started sign-in takes the token, then the page replaces itself");
ok(!html.includes("</script><b>") && html.includes("\\u003c/script>"), "callback: the token can't close the script tag");
ok(/__Host-gh_state=;.*Max-Age=0/.test(cb.headers.get("set-cookie") || ""), "callback: the state cookie is cleared");

// 3. Wrong or missing state, cancelled, or a refused code: a fixed error code, and no token
const r1 = await get(`/api/auth/callback?code=good&state=forged`, { cookie: `__Host-gh_state=${state}` });
ok(/#auth_error=expired$/.test(r1.headers.get("location") || ""), "callback: a forged state is refused");
const r2 = await get(`/api/auth/callback?error=access_denied`);
ok(/#auth_error=cancelled$/.test(r2.headers.get("location") || ""), "callback: cancelling says so");
const r3 = await get(`/api/auth/callback?code=bad&state=${state}`, { cookie: `__Host-gh_state=${state}` });
ok(/#auth_error=rejected$/.test(r3.headers.get("location") || ""), "callback: a refused code gives no token");

// 4. Signing out revokes the token at GitHub, and only from the builder's own pages
calls.length = 0;
const so = (origin) => worker.fetch(new Request(ORIGIN + "/api/auth/signout", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token: "gho_x" }) }), env);
const out1 = await so("https://evil.example");
ok(out1.status === 403 && calls.length === 0, "sign-out: refused from another site");
const out2 = await so(ORIGIN);
const rev = calls.find(c => c.url === "https://api.github.com/applications/cid/token");
ok(out2.status === 204 && rev && rev.opts.method === "DELETE" && JSON.parse(rev.opts.body).access_token === "gho_x", "sign-out: asks GitHub to revoke the token");

// 5. Not set up yet: a plain message code
const off = await worker.fetch(new Request(ORIGIN + "/api/auth/start"), { ...env, GITHUB_CLIENT_ID: "" });
ok(/#auth_error=setup$/.test(off.headers.get("location") || ""), "not set up: says to use Download");

console.log(bad ? `\n${bad} failed.` : "\nSign-in behaves correctly in every case.");
process.exitCode = bad ? 1 : 0;
