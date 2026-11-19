// The builder's Worker. Two jobs:
//   1. Serve the builder and landing page (static files in site/, via Workers assets).
//   2. "Sign in with GitHub": swap GitHub's one-time code for an access token. GitHub requires a
//      secret for that swap, and secrets can't live in a web page, so this is the only server step.
// The token goes straight back to the visitor's browser (in the URL fragment, which never reaches a
// server log) and is never stored here. Campaign pages are published to each campaign's own GitHub
// account by the browser itself. Free plan, no KV, no database.
//
// Secrets (set once, see docs/SETUP.md): GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET

const SCOPE = "public_repo";   // create and update the campaign's public <name>.github.io repo

function cookie(req, name) {
  const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
}
const randomState = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
const back = (origin, hash) => new Response(null, {
  status: 302,
  headers: { location: `${origin}/build/#${hash}`, "set-cookie": "gh_state=; Path=/api/auth; Max-Age=0; HttpOnly; Secure; SameSite=Lax", "cache-control": "no-store" },
});

async function authStart(req, env, origin) {
  if (!env.GITHUB_CLIENT_ID) return back(origin, "auth_error=" + encodeURIComponent("GitHub sign-in isn't set up on this builder yet. Use Download instead."));
  const state = randomState();
  const u = new URL("https://github.com/login/oauth/authorize");
  u.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  u.searchParams.set("redirect_uri", `${origin}/api/auth/callback`);
  u.searchParams.set("scope", SCOPE);
  u.searchParams.set("state", state);
  u.searchParams.set("allow_signup", "true");
  // Always show the account picker, so people can pick the campaign's account, not their personal one
  u.searchParams.set("prompt", "select_account");
  return new Response(null, { status: 302, headers: { location: u.toString(), "set-cookie": `gh_state=${state}; Path=/api/auth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`, "cache-control": "no-store" } });
}

async function authCallback(req, env, origin, url) {
  const code = url.searchParams.get("code"), state = url.searchParams.get("state");
  if (url.searchParams.get("error")) return back(origin, "auth_error=" + encodeURIComponent("GitHub sign-in was cancelled."));
  if (!code || !state || state !== cookie(req, "gh_state")) return back(origin, "auth_error=" + encodeURIComponent("Sign-in expired. Please try again."));
  let r;
  try { r = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "user-agent": "campaign-letters-builder" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${origin}/api/auth/callback` }),
  }); } catch (_) { return back(origin, "auth_error=" + encodeURIComponent("Couldn't reach GitHub. Please try again.")); }
  const data = await r.json().catch(() => ({}));
  if (!data.access_token) return back(origin, "auth_error=" + encodeURIComponent("GitHub didn't accept the sign-in. Please try again."));
  return back(origin, "gh_token=" + encodeURIComponent(data.access_token));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = env.PUBLIC_ORIGIN || url.origin;
    if (url.pathname === "/api/auth/start") return authStart(req, env, origin);
    if (url.pathname === "/api/auth/callback") return authCallback(req, env, origin, url);
    if (url.pathname === "/api/config") return new Response(JSON.stringify({ githubSignIn: !!env.GITHUB_CLIENT_ID }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    return env.ASSETS.fetch(req);
  },
};
