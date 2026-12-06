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

Also put the full address into the share-image tags, so every app shows the picture when the link is shared: in `site/index.html`, `site/build/index.html` and `site/privacy/index.html`, change `content="/img/og.png"` to `content="https://campaigns.yourdomain.org/img/og.png"`.

From then on, share only that address: "Sign in with GitHub" works from one address only (the one in the GitHub app's callback URL).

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

The builder never stores anyone's GitHub sign-in on a server. It goes straight to their browser tab (never into an address or the browser history) and is forgotten when they close the tab. **Sign out** on Design and publish cancels it at GitHub, and a sign-in for the wrong account is cancelled straight away. It asks for GitHub's `public_repo` permission, which is what creating and updating the campaign's public site needs; that's one reason each campaign gets its own GitHub account.

## Updating

After changing anything in `engine/`, `site/` or `worker/` (`npm run deploy` bundles the engine first; running `wrangler deploy` on its own would ship an old copy):

```bash
npm run deploy
```

## Before you tell groups about it

1. Run the tests: `npm test`, then `npm run dev` and `npm run test:browser` in another terminal.
2. On the live builder, make a throwaway campaign with one of the folders in `demo-material/`, using a throwaway GitHub account named after it. Publish with **Sign in with GitHub**, open the page on a phone, send yourself a letter, and check the Bcc copy arrives.
3. Change something, come back to **Design and publish**, and check it offers **Publish the changes** and the live page updates.
4. Press **Sign out**, then check the builder asks you to sign in again. Sign in once as a different (personal) account and check it says it didn't keep that sign-in.
5. Delete the throwaway GitHub account afterwards (Settings → Account → Delete account).
