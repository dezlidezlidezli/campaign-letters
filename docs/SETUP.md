# Putting the builder online

About 20 minutes, once. Everything here is free and needs no credit card.

## 1. Cloudflare (hosts the builder)

1. Make a free account at <https://dash.cloudflare.com/sign-up>. If it ever asks for a card, stop: something's wrong.
2. In this folder, run:

   ```bash
   npx wrangler login
   ```

   ```bash
   npm run deploy
   ```

   This prints an address like `https://campaign-builder.<you>.workers.dev`. The builder works there straight away, with **Download** as the way to publish.

## 2. Your domain (optional)

In the Cloudflare dashboard: **Workers & Pages → campaign-builder → Settings → Domains & Routes → Add → Custom domain**, for example `campaigns.yourdomain.org`.

- If the domain's DNS is already on Cloudflare, that's it.
- If not, Cloudflare shows the one DNS record to add at your registrar.

Then add this to `wrangler.toml` and run `npm run deploy` again:

```toml
[vars]
PUBLIC_ORIGIN = "https://campaigns.yourdomain.org"
```

## 3. "Sign in with GitHub" (one-click publishing)

1. On GitHub, signed in as whichever account should own the builder (ideally an organisation account that outlives any one person), go to **Settings → Developer settings → OAuth Apps → New OAuth App**.
   - Application name: `Campaign Letters`
   - Homepage URL: your builder's address
   - Authorization callback URL: your builder's address + `/api/auth/callback`
2. Press **Register application**, then **Generate a new client secret**.
3. Give both values to the Worker:

   ```bash
   npx wrangler secret put GITHUB_CLIENT_ID
   ```

   ```bash
   npx wrangler secret put GITHUB_CLIENT_SECRET
   ```

The builder never stores anyone's GitHub sign-in: it goes straight to their browser tab and is forgotten when they close it.

## Updating

After changing anything in `engine/`, `site/` or `worker/`:

```bash
npm run deploy
```
