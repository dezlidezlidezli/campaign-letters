// The builder's Worker. Two jobs:
//   1. Serve the builder and landing page (static files in site/, via Workers assets).
//   2. "Sign in with GitHub": swap GitHub's one-time code for an access token. GitHub requires a
//      secret for that swap, and secrets can't live in a web page, so this is the only server step.
// The token goes straight back to the visitor's browser tab (inside a one-off page that is never cached
// or kept in history, not in any address) and is never stored here. Campaign pages are published to each campaign's own GitHub
// account by the browser itself. Free plan, no KV, no database.
//
// Secrets (set once, see docs/SETUP.md): GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET

const SCOPE = "public_repo";   // create and update the campaign's public <name>.github.io repo

// "__Host-" cookies can only be set by this exact host over https, so a sibling subdomain can't plant a state
const STATE = "__Host-gh_state";
function cookie(req, name) {
  const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
}
const randomState = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
const back = (origin, hash) => new Response(null, {
  status: 302,
  headers: { location: `${origin}/build/#${hash}`, "set-cookie": `${STATE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, "cache-control": "no-store" },
});

async function authStart(req, env, origin) {
  if (!env.GITHUB_CLIENT_ID) return back(origin, "auth_error=setup");
  const state = randomState();
  const u = new URL("https://github.com/login/oauth/authorize");
  u.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  u.searchParams.set("redirect_uri", `${origin}/api/auth/callback`);
  u.searchParams.set("scope", SCOPE);
  u.searchParams.set("state", state);
  u.searchParams.set("allow_signup", "true");
  // Always show the account picker, so people can pick the campaign's account, not their personal one
  u.searchParams.set("prompt", "select_account");
  return new Response(null, { status: 302, headers: { location: u.toString(), "set-cookie": `${STATE}=${state}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`, "cache-control": "no-store" } });
}

async function authCallback(req, env, origin, url) {
  const code = url.searchParams.get("code"), state = url.searchParams.get("state");
  if (url.searchParams.get("error")) return back(origin, "auth_error=cancelled");
  if (!code || !state || state !== cookie(req, STATE)) return back(origin, "auth_error=expired");
  let r;
  try { r = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "user-agent": "campaign-letters-builder" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${origin}/api/auth/callback` }),
  }); } catch (_) { return back(origin, "auth_error=unreachable"); }
  const data = await r.json().catch(() => ({}));
  if (!data.access_token) return back(origin, "auth_error=rejected");
  return handOver(data.access_token);
}

// A tiny page that puts the token into this tab's sessionStorage, then replaces itself with the builder,
// so the token never appears in an address, the history or a cache. It only takes the token if this tab
// started the sign-in (the builder sets "auth_pending" just before it leaves for GitHub).
function handOver(token) {
  const t = JSON.stringify(String(token)).replace(/</g, "\\u003c");
  const html = `<!doctype html><meta charset="utf-8"><title>Signing in…</title><meta name="referrer" content="no-referrer"><p>Signing in…</p>
<script>try { if (sessionStorage.getItem("auth_pending")) { sessionStorage.setItem("gh_token", ${t}); sessionStorage.setItem("gh_fresh", "1"); } } catch (_) {} location.replace("/build/#publish");</script>`;
  return new Response(html, { headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'none'",
    "set-cookie": `${STATE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  } });
}

// Signing out revokes the token at GitHub, so a copy of it (if one ever leaked) stops working too
async function signOut(req, env, origin) {
  if (req.method !== "POST" || req.headers.get("origin") !== origin) return new Response(null, { status: 403 });
  const { token } = await req.json().catch(() => ({}));
  if (typeof token !== "string" || !token || !env.GITHUB_CLIENT_ID) return new Response(null, { status: 204 });
  try {
    await fetch(`https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/token`, {
      method: "DELETE",
      headers: { accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "campaign-letters-builder",
        authorization: "Basic " + btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`) },
      body: JSON.stringify({ access_token: token }),
    });
  } catch (_) {}
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = env.PUBLIC_ORIGIN || url.origin;
    if (url.pathname === "/api/auth/start") return authStart(req, env, origin);
    if (url.pathname === "/api/auth/callback") return authCallback(req, env, origin, url);
    if (url.pathname === "/api/auth/signout") return signOut(req, env, origin);
    if (url.pathname === "/api/config") return new Response(JSON.stringify({ githubSignIn: !!env.GITHUB_CLIENT_ID }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    return env.ASSETS.fetch(req);
  },
};
