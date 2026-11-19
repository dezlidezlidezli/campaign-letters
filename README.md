# Campaign Letters

A free tool for community groups to make letter-writing campaign pages. People answer one question about their own situation, type their first name, and send a personal email from their own account to the people making a decision. Every letter is worded differently.

It started as [Save Our Midsems](https://saveourmidsems.github.io), built by hand for ANUSA. That page is now built from a content file by the same engine, letter for letter.

## How it fits together

| Folder | What it is |
|---|---|
| `engine/` | The campaign page: template, letter composer, page script, and the validator/renderer (`core.mjs`). Shared by everything below. |
| `site/` | The builder website: landing page (`index.html`) and the step-by-step builder (`build/`). Runs entirely in the visitor's browser. |
| `worker/` | A tiny Cloudflare Worker: serves `site/` and does the one server-side step of "Sign in with GitHub". |
| `campaigns/` | Campaigns kept as files, e.g. `save-our-midsems/campaign.yaml` and its fact ledger. |
| `tools/` | Node scripts: build a campaign from its file, run the checks, bundle the engine into `site/`. |
| `tests/` | `dryrun.mjs` drives the whole builder with a fictional campaign (`fixtures/northbridge/`). |
| `reference/` | The original hand-built Save Our Midsems page, used for the parity test. |
| `docs/` | The original handover, and [SETUP.md](docs/SETUP.md) for putting the builder online. |

## How a group makes a campaign

1. **Start**: name the campaign and make its GitHub account (a guide walks through it; the builder checks it exists).
2. **Material**: drop in emails, statements, notes. Key points are pulled out in the browser.
3. **Set it up**: copy one prompt into Claude or ChatGPT (free plans work), paste the reply, then keep, edit or drop each suggestion: who's writing, who decides, the question, tick boxes, personal fields, points, asks.
4. **Recipients**: lists of people, To/Cc, and the choices writers see, with a live preview.
5. **Write**: a second prompt writes every variation. If a free plan cuts it short, the builder asks for only the rest.
6. **Check**: hundreds of test letters checked automatically, sample letters to read, and an optional second-opinion review.
7. **Design**: colour, headline type, band and corners, with a live preview.
8. **Publish**: one click to the campaign's own `name.github.io`, or download and upload.

Generic phrasing (greetings, closings, sign-offs, lead-ins) is built in; the AI writes only campaign-specific wording. Nothing about writers is stored anywhere; the builder saves a group's work in their own browser.

## Commands

```bash
npm install
```

```bash
npm run dev
```

Opens the builder at <http://127.0.0.1:8787>.

```bash
node tools/check.js save-our-midsems
```

Content checks, a 300-letter sweep, send links, page behaviour, and parity with the original page.

```bash
node tools/build.js save-our-midsems
```

Writes `out/save-our-midsems/index.html` and `og-image.png`.

```bash
node tests/dryrun.mjs
```

The end-to-end builder test (needs `npm run dev` running). Screenshots land in `out/dryrun/`.
