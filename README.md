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

1. **Start**: name the campaign, the group and the inbox that gets a Bcc copy of every letter, and make the campaign's own GitHub account (a guide with real screenshots walks through it; the builder checks it exists).
2. **Your material**: drop in emails, statements, notes, PDFs or Word files. Key points are pulled out in the browser; nothing is uploaded.
3. **Shape the letter**: copy one prompt into Claude or ChatGPT (free plans work), paste the reply, then approve each section: who's writing and to whom, the facts, the form (question, tick boxes, extra fields), the points and the asks.
4. **Write and check**: a second prompt writes every version of every piece. If a free plan stops early, the builder asks for only the rest. Hundreds of test letters are checked automatically, with one-click fixes or a message to paste back to the AI, and an optional second opinion from a fresh chat.
5. **Recipients**: lists of people, To and Cc, and the choices supporters see, with a live preview.
6. **Design and publish**: ready-made looks, colour, type, band, corners, page wording, an optional custom element under the headline (described in words, built by the group's AI, cleaned and previewed here), then one click to publish to the campaign's own `name.github.io`, or download and upload. The builder tells the group when the live page is out of date and lets them publish the changes.

Generic phrasing (greetings, openings, closings, sign-offs) is built in; the AI writes only campaign-specific wording. Nothing supporters type leaves their own device until they send their letter from their own email: the campaign page keeps their unsent draft on their device only. (The fonts are built into the page and the builder serves its own, so nothing loads from Google or anywhere else.) The builder saves a group's work in the group's browser, with backup files to move between computers.

## Commands

```bash
npm install
```

```bash
npm run dev
```

Opens the builder at <http://127.0.0.1:8787>.

```bash
npm test
```

The quick tests: parity with Save Our Midsems, the custom-element security cases, and publishing against a simulated GitHub (new account, existing site, conflicts, rate limits, expired sign-in, offline). `npm run test:browser` (with `npm run dev` running) adds the end-to-end builder test, the finished-page checks and the accessibility audit.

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

```bash
node tests/a11y.mjs
```

Accessibility audit (axe, WCAG 2.1 AA) of the landing page, every builder step and a finished campaign page, light and dark. Run `tests/dryrun.mjs` first.

```bash
node tests/visual-security.mjs
```

Tries every known way an AI-written custom element could escape its box (scripts, outside files, page-wide styles, colours outside the palette).

```bash
npm run test:letters
```

Writes 300 letters for each saved demo campaign (including two held out from tuning) and counts the problems reviewers looked for: lost ticks, "writing" twice, bare commands, broken greetings, missing identity, doubled closings, repeated figures and repeated paragraphs.

```bash
node tests/harness.mjs
```

Runs the builder's own code from the command line, so a person or an agent playing the group's AI can take a demo campaign (`demo-material/`) from material to a finished page. Run it with no arguments for the steps.
