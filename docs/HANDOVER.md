# Campaign letter pages: handover

## The job

Build a reusable tool that produces letter-writing campaign pages on demand.

Each page lets a student pick a few options about their own situation, enter a first name, and send a personalised email to the people making a decision, from their own email app. The first page was built by hand for **Save Our Midsems**, an ANU Students' Association (ANUSA) campaign against moving mid-semester exams into the teaching break. It is live at https://saveourmidsems.github.io. That page is the reference implementation, and it's included here.

The aim is that a future campaign takes an afternoon, not a day: Malakai gives you a brief, and you research, write, check, build and publish a page of the same quality.

## Who you're working with

- **Malakai King** is ANUSA's General Secretary. He's technically literate but not a programmer, so explain decisions in plain terms and keep his part to filling in a brief and approving drafts.
- **You choose the stack.** Nothing here is prescribed.
- **Keep running costs at or near zero.** No servers, databases or paid services are needed for the core tool. Free static hosting (GitHub Pages) has worked well.
- **Keep it focused.** This tool makes one kind of page very well. Don't grow it into a general campaign platform.

## What's in this bundle

| Path | What it is |
|---|---|
| `HANDOVER.md` | This document |
| `reference/save-our-midsems/index.html` | The finished Save Our Midsems page: one self-contained file with all its HTML, CSS, JS and content. The live site may have small later edits, so diff against https://saveourmidsems.github.io before treating this copy as final. |
| `reference/save-our-midsems/og-image.png` | Its 1200×630 link-preview image |
| `reference/save-our-midsems/make_og_image.py` | How that image was drawn (Pillow + Archivo) |
| `reference/tests/sweep.js` | A jsdom script that renders 300 letter variants and checks them for text glitches. The reference passes cleanly, with 300 distinct letters out of 300. |

The reference page has its campaign content hard-coded inside the script. Your first job is to separate the engine from the content.

## Recommended shape

This is a suggestion, so change it if you see a better way.

**One repo** holds three things:

1. **The page engine.** A campaign-agnostic template with the HTML structure, CSS and runtime JS: letter composition, seeded variation, send buttons and share prompt.
2. **One folder per campaign.** Each holds a content file (YAML or JSON) and a fact ledger.
3. **A build-and-check workflow.** Something Malakai can invoke in Claude Code, such as a skill or slash command like `/new-campaign`, which runs the pipeline below.

The build output for each campaign is a static `index.html` plus `og-image.png`, published to its own GitHub Pages site. Open decision: one repo per campaign (its own URL, as with saveourmidsems.github.io), or one site with sub-paths. See the open decisions below.

### Campaign content file: what changes per campaign

Everything campaign-specific lives here, so a new campaign never touches engine code. Roughly:

- **Identity:** slug, title, one-sentence intro, colours, headline, and an optional "what's at stake" visual. For midsems this was a 14-cell semester strip with a BREAK block.
- **Lead question:** the personal, low-stress question that drives the letter. Each option maps to one argument id. For midsems: *What do you use the break for?* → family, work, study, rest, placement, caring.
- **Identity snippets:** optional "Any of these apply?" checkboxes, each adding its own paragraph. For midsems: international, regional or rural, disabled.
- **Arguments:** keyed by id. Each one has:
  - `primary`: 2–3 paragraph variants, including at least one first-person ("I…") variant
  - `extra`: optional follow-up sentences
  - `secondary`: short one-line versions used as supporting points, including a first-person variant
- **Always-included arguments:** for midsems these were lack of consultation, plus a chance of "no certainty about exam dates" and "no public data".
- **Asks:** each ask has a list form and a short prose form. One ask is mandatory and the rest are optional.
- **Phrasing pools:** subject lines, topic sentences, openers, greetings per recipient group, closings and sign-offs.
- **Recipient groups:** for example "Key decision-makers" and "Key decision-makers and AQAC". Each recipient has a role, title, surname, a To address and an optional Cc address. See the rules below.
- **Campaign inbox:** the Bcc address.
- **Do-not-mention list:** names or organisations the letters must never reference.
- **Subject keyword:** a word every subject line must contain. See "Counting sends".

### The pipeline the workflow should run

1. **Intake.** Ask Malakai for:
   - the campaign statement and the decision being opposed or sought
   - the deadline and date of the decision, if known
   - who decides, if known
   - the lead question
   - the campaign inbox
   - the site name
   - anything that must not be mentioned
   - tone

   Ask only for what research can't find.
2. **Research,** with your research agent. Cover:
   - the decision itself and any public reporting
   - the people and committees responsible, with current titles
   - committee membership
   - public email addresses, preferring published role mailboxes
   - relevant dates from official calendars
   - any rules or regulations the arguments touch
3. **Fact ledger.** Every factual claim the letters can make goes into a ledger with its source URL and a status: verified, from Malakai's brief, or unverified. Unverified claims don't go into letters.
4. **Draft the content file.** Write it from the ledger and the brief, following the content rules below.
5. **Independent review.** A separate agent that hasn't seen the drafting reviews the content. It checks every pool sentence against the ledger, then grammar, tone, and anything that speaks for people who haven't agreed.
6. **Build and test.** See "Testing" below.
7. **Preview for Malakai.** Show the page and three or four sample letters from different seeds.
8. **Publish** to GitHub Pages using `gh`. Before publishing, confirm the repo name and that it will be public.
9. **Launch checklist,** done by Malakai:
   - send a test letter to himself from a phone
   - confirm the Bcc arrives
   - set up the inbox rule
   - refresh the link preview in Facebook's Sharing Debugger

## Requirements learned from Save Our Midsems

Almost every item here came from Malakai's feedback while iterating on the reference page. Treat them as requirements for the engine.

### Page and copy

- **Every word must justify itself.** No helper text ("Tick whatever matters to you. The letter writes itself."), no campaign statement on the page, no "student-built" footer, and no explainer under the recipient options.
- **The intro is one sentence** stating what's happening, for example: "ANU wants to move mid-semester exams into the teaching break from 2027, without asking students."
- **Low stress, little reading.** The form is three steps: the lead question, first name, and who to send to. Everything else is folded under a closed "Make it more personal" section: year, college, identity checkboxes, "already made plans", their own words, student number.
- **Lead with experience, not concerns.** The first version asked "What worries you?", which Malakai replaced with "What do you use the break for?". Each answer drives which arguments appear. The first ticked use leads, up to three more become supporting points, and consultation is always included.
- **First name only.** The letter signs off with it.

### Recipients

- **Two radio options,** with the smaller "Key decision-makers" selected on every page load, even if the visitor's browser remembers the other choice.
- **No list of individuals in the form.** The radio labels show a count of primary (To) recipients only, computed from the data and not typed by hand. Cc'd duplicates aren't counted.
- **Role mailbox in To, person in Cc.** Where a role has an office mailbox, it goes in To and the person goes in Cc. Midsems examples:
  - office.dvce@ (Cc Mathew Davies)
  - chair.ab@ (Cc Nicholas Biddle)
  - pvc.ed@ (Cc Merryn McKinnon)
  - registrar@ (Cc Scott Pearsall)
  - enrolmentsfees.manager@ (Cc the Associate Director, Examinations)

  Model this as part of the recipient data, not special cases.
- **Exclude addresses that auto-reply.** Two AQAC members were removed for this. Allow an exclude flag per recipient.
- **Short address display.** The draft's To and Cc lines show the first two addresses then "and N more". Tapping "N more" expands the list. Copy buttons copy every address.

### Sending

- **No Gmail, and no Outlook on the web.** It needs a sign-in flow, so it was removed.
- **On phones:** "Open in Outlook app" (`ms-outlook://compose?...`), "Other email app" (`mailto:`), and "Copy letter".
- **On desktop:** "Open in email app" (`mailto:`) and "Copy letter".
- **Separate addresses with commas** in every link. Encode each address but keep the commas literal. The first version used semicolons for Outlook, which broke it.
- **Every send button and "Copy letter" stay disabled until a first name is entered.** The status line says what's missing ("Add your first name.").
- **Fallback when nothing opens.** If the page is still visible 1.5 seconds after a send tap, nothing opened, so show: "Nothing opened? Copy the letter and paste it into an email instead."
- **Share prompt after sending.** If the page was hidden for more than a second and then comes back, the email app really opened. Then show "Sent it? Send this to a friend." with a Share button (`navigator.share`, only where supported) and Copy link. Don't show it on the tap itself.
- **The campaign inbox is Bcc'd on every send button.** It's hidden from the draft preview but disclosed in one line under the buttons: "A copy of each letter sent from these buttons goes to the campaign (as a Bcc), so it can count them. Nothing else you type is shared."
- **Students send letters themselves.** The page never sends on anyone's behalf.

### Letter variation

The goal is that letters don't look like they came from a tool, even when a recipient reads dozens.

- **Seeded per visitor.** On first visit, generate a random seed and store it in localStorage plus a one-year cookie. All choices come from a hash of seed + key (the reference uses FNV-1a). This keeps one person's letter stable across edits and reloads. "Reword" draws a new seed.
- **Structural variation, not just synonyms.** Reword changes all of these:
  - **Shape:** standard, personal-first, short, or ask-first. Ask-first sometimes has no separate list of asks.
  - **Tone:** contracted ("I'm", "don't") or formal.
  - **Opener:** whether the name appears in the first line.
  - **Topic sentence**
  - **Greeting:** names for three or fewer recipients, otherwise a group greeting.
  - **Extras:** whether optional extra sentences appear.
  - **Order:** of supporting points, break uses and identity paragraphs.
  - **Asks:** which optional asks appear, and in which format (numbered, bullets or prose).
  - **Closing**
  - **Signature:** whether year and college appear in it.
- **Mix "students" and "I" voices.** Every argument has first-person variants alongside third-person ones.
- **Pool sizes:**
  - **Subject lines:** 32 at present, from formal to casual. Generate at least 30 per campaign.
  - **Sign-offs:** 10. No thanking sign-offs: "Many thanks," and "Thank you," were removed. "Cheers," stays.
- **Scale:** For a letter where only a name is entered, the estimated space is about 300 million bodies, or about 3 trillion with subject, greeting and sign-off. Every tick multiplies it. Whole letters almost never repeat, but individual sentences do, so a student's own words are the best defence.

### Content rules

These came out of a fact-check of every pool sentence.

- **No claim without a source, and no speculation about rules.** A line suggesting exams in the break might affect student visa work hours was removed. At least one migration guide treats breaks inside a teaching period as "in session", so the line implied a right students probably don't have.
- **Don't speak for people or groups who haven't agreed.** "ANUSA and the student members of Academic Board are ready to work with the University" became "ANUSA is ready…".
- **No unverifiable institutional criticism.** "Student Hub is already struggling with ECAs" was dropped because nothing public supported it.
- **Respect the do-not-mention list.** For midsems, PARSA (the postgraduate association) was removed from every pool.
- **Use verifiable specifics where they help.** The published 2027 calendar's existing mid-semester exam weeks (starting 29 March and 19 April) became a supporting line.
- **Validate references.** During iteration, removing unused arguments accidentally deleted one that was still referenced, and letters silently dropped it. The build must fail when an argument id referenced by an option, rule or always-included list is missing.

### Visual design

- **Avoid the generic AI look.** Malakai asked for this explicitly. The accepted direction:
  - a flat colour poster band at the top
  - a very condensed, uppercase display headline (Archivo at 62% width, weight 900)
  - the device's system font for body text
  - plain checkboxes and radio buttons
  - square corners and plain section rules
- **What was rejected:** highlighter-swipe headlines, numbered step circles, pill toggles, card-style recipient lists, rotated "stamp" badges and rounded everything.
- **One campaign-specific visual,** showing what's at stake. For midsems, the semester strip with the break block.
- **Light and dark mode,** from colour tokens.
- **Works at 400px wide** with no sideways scroll. Most students will open the page on a phone, from a group chat or Instagram story.

### Hosting and link previews

- **Self-host on GitHub Pages or similar.** Claude.ai artifact hosting blocks `mailto:` and app links for everyone, so the send buttons don't work there.
- **The output is one `index.html`** with everything inlined, except Google Fonts, plus `og-image.png` at the site root.
- **Open Graph and Twitter tags use absolute URLs:** `og:title`, `og:description`, `og:image` (1200×630), `og:url`, `twitter:card=summary_large_image`, and a canonical link.
- **Generate the preview image per campaign** from the same title and visual. Rendering an HTML card with Playwright and screenshotting it is probably simpler than the Pillow script in the bundle.
- **Per-visitor storage only.** A draft of the form is remembered in the visitor's browser (localStorage) so a reload doesn't lose it. The recipient choice is not restored.

### Counting sends

- **The Bcc to a plus-addressed campaign inbox counts letters actually sent.** For midsems, sa.gensec+midsems-campaign@anu.edu.au. Plus addressing is on by default in Microsoft 365.
- **Inbox rules may not see the Bcc.** Bcc'd addresses don't appear in the received headers, so an Outlook rule matching the plus address may miss everything.
- **Recommended, not yet done for midsems:** make every subject line contain one campaign keyword, so a single "Subject includes" rule can file every letter.
- **Undercounts:** letters copied and pasted manually won't include the Bcc.
- **Optional click counter:** a privacy-friendly counter of page visits and send-button taps, such as GoatCounter or Cloudflare Web Analytics. It needs no cookies and no personal data, works on self-hosted pages only, and isn't built yet.

## Hard rules

- **No open-tracking pixels or hidden tokens in letters.** This was considered and rejected. It can't work through `mailto:` anyway, and covert tracking of staff could discredit a campaign.
- **Disclose the Bcc** on the page.
- **The page never sends email itself, and never stores names or letters on a server.**
- **Guessed addresses are flagged.** Recipient addresses inferred from a pattern (firstname.lastname@) are marked as unverified in the ledger, and Malakai is told before launch.
- **No impersonation.** Letters come from real students, in their own name, from their own account.

## Testing

Run these before every preview and publish:

- **Script check:** a syntax check of the inlined script.
- **Variant sweep:** extend `reference/tests/sweep.js` to render at least 300 seeds across combinations of every checkbox and both recipient options. Fail on:
  - `undefined`, `null` or `NaN`
  - double spaces, or doubled punctuation (`..`, `,,`, `.,`)
  - a lowercase standalone "i"
  - a paragraph starting lowercase
  - an empty paragraph
  - a leftover placeholder such as `[Your first name]`
  - a sentence repeated within one letter
  - any term from the do-not-mention list
  - a subject line missing the keyword
- **Content validation:** every option maps to an existing argument, and every argument has at least one first-person primary variant and one first-person secondary variant.
- **Button links:** for both recipient options, check that To, Cc and Bcc appear in every send link with literal commas, and that the counts match the data.
- **Behaviour simulation:** simulate the visibility-change cases and check the share prompt appears only after the app opened, and the fallback message only when nothing opened.
- **Rendered check:** one look at phone and desktop widths, in light and dark mode.

## First milestone

Rebuild Save Our Midsems from a content file using the new engine, and get a page that behaves the same as `reference/save-our-midsems/index.html`:

- the same form steps, recipient groups, counts and send-button behaviour
- comparable letter variety
- a clean variant sweep

Then do a dry run of `/new-campaign` on an invented example campaign, kept clearly fictional and unpublished, to prove the pipeline end to end.

## Open decisions for Malakai

1. **Hosting:** one GitHub repo and URL per campaign, like saveourmidsems.github.io, or one ANUSA campaigns site with a path per campaign? Per-campaign URLs read better on posters and in group chats.
2. **Whose GitHub account or organisation** owns the sites, so they outlive his term as General Secretary.
3. **The subject keyword** for midsems, which needs a change to the live page.
4. **Whether to add the click counter.**

## Parked ideas

These were suggested and not yet built:

- **Editable preview:** let the student edit the letter preview directly. This is the strongest anti-template measure.
- **Sticky send bar:** fix the send buttons to the bottom of the screen on phones.
- **Deadline line:** a "Decision expected [date]" line, only when the date is solid.
- **Favicon**
- **Mandarin interface:** a Mandarin version of the form for international students, with the letter itself staying in English.

## Reference data: Save Our Midsems recipients

The key decision-makers option (5 To, 5 Cc):

| To (role mailbox) | Cc (person) | Address status |
|---|---|---|
| office.dvce@anu.edu.au | Assoc. Prof. Mathew Davies, Interim DVC (Education), Chair of AQAC | Cc confirmed on ANU research portal |
| pvc.ed@anu.edu.au | Prof. Merryn McKinnon, PVC (Learning and Teaching) | Cc confirmed |
| chair.ab@anu.edu.au | Prof. Nicholas Biddle, Chair of Academic Board | Cc confirmed |
| registrar@anu.edu.au | Mr Scott Pearsall, University Registrar | Cc pattern-guessed |
| enrolmentsfees.manager@anu.edu.au | Zhengwen (Wendy) Zhuang, Associate Director, Examinations | Both supplied by Malakai |

The role mailboxes were supplied by Malakai. The second option adds the Academic Quality Assurance Committee (AQAC), with 23 To recipients in total.

Address checks were made in October 2026:
- **Confirmed:** 12 personal addresses still on the lists, on ANU's research portal or library pages.
- **Unconfirmed:** the rest follow the firstname.lastname@anu.edu.au pattern.
- **Role mailboxes used** where no personal address was published: the director.university.experience@ mailbox, and the sa.undergraduate@ and sa.postgraduate@ mailboxes for the two ANUSA student reps.
- **Removed for auto-replying:** Sverre Molland and Alex Shaw.

Re-verify everything for any new campaign, because committee memberships and interim titles change often.
