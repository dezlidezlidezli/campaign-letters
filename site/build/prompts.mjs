// The prompts people copy into their own Claude or ChatGPT (free plans work: no file upload,
// short replies). The group supplies the substance (material, recipients, approval). The AI:
//   round 0  reads the material, works out the context, and PROPOSES the campaign and its form
//   rounds   writes many differently-worded versions of what the group approved
//   review   checks it all, in a fresh chat
// Generic phrasing (greetings, closings, sign-offs, lead-ins) is built into the tool, not asked for.
import { planArgs, activePlan, ctxOf } from "./assemble.mjs";
export const PROMPT_LIMIT = 14000;

const bullets = (arr) => (arr || []).filter(Boolean).map(x => "- " + x).join("\n");
const sec = (title, body) => (body && String(body).trim() ? `## ${title}\n${String(body).trim()}\n\n` : "");
export const factList = (s) => (s.facts || []).filter(f => f.include !== false && f.claim).map(f => "- " + f.claim).join("\n") || "(none: make no factual claims beyond what's written in this prompt)";

function context(s) {
  const c = ctxOf(s);
  return sec("The campaign", `${s.brief.title}: ${s.brief.intro}${s.brief.notes ? `\n${s.brief.notes}` : ""}`)
    + sec("Who sends the letters", `Individual ${c.people}, each from their own email, in their own name, to ${c.decider}. ${s.profile.groupName || "A community group"} runs the campaign.`)
    + sec("Tone", s.brief.tone)
    + sec("Facts you may use (nothing else)", factList(s))
    + sec("Never mention", bullets(s.brief.doNotMention) || "(nothing on this list)");
}

const rules = (c) => `## Rules
- Say only what the group has said here, in different words. Don't add new facts, figures, dates, names or claims.
- No guesses about rules, laws, visas, money or deadlines.
- Each writer speaks only for themselves. Never say other groups, committees or named people agree.
- No criticism of people or offices beyond what's written here.
- Never use anything from the "Never mention" list.
- Plain words, short sentences. No exclamation marks, rhetorical questions, or clichés like "as a passionate ${c.person}".
- Write "I am", "do not", "cannot" in full; the page varies contractions itself.
- ${c.spelling} spelling.`;

const FORMAT = `## Reply format
Reply with ONE code block of YAML and nothing else. Put "double quotes" around every piece of text, and use straight quotes, not curly ones.`;

/* ---------- Prompt 1: read the material, work out the context, design the campaign and its form ---------- */
export function planPrompt(s) {
  const material = (s.material.points || []).filter(x => x.keep !== false).map((x, i) => `[m${i + 1}] ${x.text}`).join("\n");
  return `You are helping a community group set up a letter-writing campaign page. People affected by a decision visit the page, fill in a short form about their own situation, type their first name, and send a personal email from their own account to the people making the decision. What they pick in the form decides what their letter says, so every letter is different.

Read the group's material and PROPOSE how to set this up: who is writing, who decides, the facts, the points, the asks, and the FORM itself. The group reviews every suggestion before anything is written.

${sec("Campaign name", s.brief.title)}${sec("Run by", s.profile.groupName)}${sec("Anything else the group said", s.brief.notes)}${sec("Never mention", bullets(s.brief.doNotMention))}## The group's material (numbered key points)
${material || "(none)"}

## Propose
- context: who is writing and who decides, in the words a letter would use.
  - person / people: what the writers are, singular and plural ("student"/"students", "resident"/"residents", "nurse"/"nurses").
  - writer: how a writer describes themselves in one phrase that names the place or thing, e.g. "a student at ANU", "a resident of Marrickville" (never "this service" or "these plans": it's the first thing a reader sees).
  - decider: who the letters ask, as it would appear mid-sentence ("the University", "the Council", "the board").
  - org: the deciding organisation's short name as people say it ("ANU", "the Council").
  - spelling: "Australian/British" or "American".
  - decided: "yes" if the decision has already been made (letters ask for it to be reversed), otherwise "no".
- intro: ONE sentence saying what's happening, e.g. "ANU wants to move mid-semester exams into the teaching break from 2027, without asking students."
- facts: factual claims a letter could safely make, one sentence each, ONLY from the material, with the point numbers they come from. Always include: anything saying people weren't asked or consulted, and any number of jobs, people, dollars or dates that affects the writers. Leave out opinions, chat messages, and anything the material itself says is unchecked.
- question: the main question of the form. Personal and low-stress, about the writer's own life, NOT "what worries you?". Good: "What do you use the break for?"
- answers: 4-7 answers (tick boxes). For each: a short label and the point a letter makes when someone picks it, as ONE first-person sentence true for any single writer who ticks it ("I use…", never "I or my family…"). The first one a writer ticks leads their letter. Each answer is something the writer does or values, never what they don't do ("I haven't used it" belongs in a "Who are you?" field). If an answer only fits one kind of writer, start its label with that kind and a colon ("Staff: I work weekend shifts"): the page then shows it only to people who say they're that kind. Otherwise every answer must be something ANY kind of writer could tick: never put a kind of person (a patient, a parent) among the answers; use a "who" field for that.
- fields: 0-5 MORE form fields, designed for THIS campaign, that would make letters more personal and varied. Only include fields where the material gives a reason; "fields: []" is fine. If different kinds of people will write (young people and parents, nurses and patients, staff and students), add a "Who are you?" choice field with effect "who". Don't offer an option (a room type, a ward) unless the facts cover it. Don't add a field that asks again what the answers already cover (if an answer is "I fit study around work", don't also ask "Do you work?"). For a "unit" field the prefix is one short word ("in", "at", "on"). Every tick-box option must be true for anyone who could tick it: if only one kind of writer could say it (e.g. "I was at the staff meeting"), put that kind in the label ("Staff: I was at the staff meeting") or leave it out. A choice field needs at least 2 options. Each field has:
  - label: the question or label shown.
  - kind: "checks" (tick any), "choice" (pick one) or "text" (type a short answer).
  - effect: what it does to the letter:
    - "paragraph": each option adds its own short first-person paragraph (checks or choice). Give each option a label and the point its paragraph makes. E.g. "Any of these apply?" with "I'm an international student".
    - "who": changes how the writer describes themselves (choice only). Give "who": "describe" (options replace the writer's noun, e.g. label "Renter", phrase "renter") or "unit" (where they belong, with a linking word, e.g. prefix "in", options "Building A"). At most one of each.
    - "sentence": wraps what they typed in a sentence (text only), e.g. label "Your suburb", "I live in {value}."
    - "signature": goes under their name (text only), e.g. a student number. Only if decision-makers would expect it.
  - place: "main" (shown with the main question, for things most people should answer) or "more" (folded under "Make it more personal").
- every_letter: 1-2 points every letter makes (often about process, e.g. people weren't consulted). Put the campaign's key figure in one of them (a price, percentage, number of jobs or date), so every letter carries it. Don't repeat an answer's point here.
- some_letters: 0-2 points for about half of letters.
- asks: 2-5 things the letter asks for, most important first.
- visual_idea: one sentence describing a simple element for under the page's headline that shows what's at stake at a glance, using only the facts. E.g. "A row of 14 weeks with the 2-week break highlighted", "9,400 in large type with 'visits last year' under it". Use "visual_idea: null" if nothing fits.

## Rules
- Use only what's in the material. Don't add facts, figures, dates or names.
- Don't put words in the mouths of groups or people who haven't agreed.
- Plain words. Labels under 6 words. Keep the form short: people should finish it in under two minutes.

${FORMAT} Inside text, use 'single quotes', never double quotes.
\`\`\`yaml
context:
  person: ""
  people: ""
  writer: ""
  decider: ""
  org: ""
  spelling: "Australian/British"
  decided: "no"
intro: ""
facts:
  - claim: ""
    from: ["m1"]
question: ""
answers:
  - label: ""
    point: ""
fields:
  # FORMAT EXAMPLES ONLY: design your own fields for this campaign, or use fields: []
  - label: ""
    kind: "checks"
    effect: "paragraph"
    place: "more"
    options:
      - label: ""
        point: ""
  - label: ""
    kind: "choice"
    effect: "who"
    who: "describe"
    place: "more"
    options:
      - label: ""
        phrase: ""
        about: "self"   # "other" only for someone writing on behalf of the person affected (a parent of a young person who uses the centre), not for someone affected themselves
  - label: ""
    kind: "choice"
    effect: "who"
    who: "unit"
    prefix: "in"
    place: "more"
    options:
      - label: ""
  - label: ""
    kind: "text"
    effect: "sentence"
    place: "more"
    placeholder: "a short example answer"
    example: "a sentence using {value}"
every_letter:
  - label: ""
    point: ""
some_letters: []
asks: ["", ""]
visual_idea: ""
\`\`\``;
}

/* ---------- Review (paste into a NEW chat) ---------- */
export function reviewPrompt(s, contentText, samples = []) {
  const c = ctxOf(s);
  return `You are an independent editor and fact-checker. You haven't seen how this was written. ${c.People} will send these sentences, in their own name, to ${c.decider}, so every sentence must be true, fair and well written.

## Facts the group has checked
${factList(s)}

## Never mention
${bullets(s.brief.doNotMention) || "(nothing)"}

## Check every sentence below for
1. Claims not supported by the checked facts (numbers, dates, names, causes, invented examples).
2. Speaking for people or groups who haven't agreed.
3. Criticism of people or offices that the facts don't support.
4. Anything on the "Never mention" list.
5. Grammar, spelling, clumsy phrasing, and anything angry, sarcastic or over the top.
6. Subject lines that describe the writer ("A young person asks…") or get the ask wrong, since any supporter may get any subject.
7. A sentence that leans on something not said before it ("its statement", "the analysis", "these wards").

Only report real problems. Copy the WHOLE sentence or item that has the problem EXACTLY as it appears in "The sentences" (without the [label] in front, never just part of a sentence) so it can be found and replaced, and give the whole corrected sentence as the replacement. Change only what's wrong: the replacement must still say what the facts say. Use "" to delete it. Each point needs at least one version starting with "I", so never remove or rewrite away the last one. A replacement must add something: if the fixed sentence would only repeat a sentence next to it, use "" instead. Don't delete subject lines; reword them instead.
${samples.length ? `\nAlso read the ${samples.length} sample letters at the end, built from these sentences, and report sentences that join badly, repeat each other, or contradict each other. Quote the piece from "The sentences" that causes it.` : ""}

## Reply format
Reply with ONE code block of YAML and nothing else, with "double quotes" around every piece of text. If there are no problems, reply with: findings: []
\`\`\`yaml
findings:
  - quote: "exact text from below"
    problem: "what's wrong, in a few words"
    replacement: "the fixed text"
\`\`\`

## The sentences
${contentText}${samples.length ? `\n\n## Sample letters (for reading only; quote from "The sentences" above)\n${samples.map((L, i) => `--- Letter ${i + 1} ---\n${L.body}`).join("\n\n")}` : ""}`;
}

/* ---------- Prompt 2: write everything in one go ---------- */
// One prompt for all the variety. If a free plan cuts the reply off, continuePrompt() asks for
// only the missing sections, and the builder merges the pieces.
export function writePrompt(s) {
  const pl = activePlan(s.plan), c = ctxOf(s), args = planArgs(s.plan);
  const who = pl.fields.filter(f => f.effect === "who" && f.who === "describe").flatMap(f => f.options.map(o => o.label));
  const para = pl.fields.filter(f => f.effect === "paragraph"), sent = pl.fields.filter(f => f.effect === "sentence");
  let n = 0; const step = () => ++n + ".";
  return `You are writing every variation of a personal letter that ${c.people} will send, from their own email, to ${c.decider}. The group has decided WHAT to say. Write several genuinely different versions of each piece so hundreds of letters don't look alike: vary sentence structure and order, not just synonyms.

${context(s)}${who.length ? `## Different kinds of writer\nWriters say which of these they are: ${who.join(", ")}. Pieces about people in general must read truthfully from ANY of them. First-person versions ("I ...") are only used by writers speaking for themselves, never by someone writing on another person's behalf. Don't make a writer claim to do something only one kind of writer does.\n\n` : ""}## What the group has decided
${c.decided ? "The decision has ALREADY been made; letters ask for it to be reconsidered or reversed.\n" : ""}Question writers answer: "${pl.question}"
Answers:
${pl.options.map(o => `- [${o.id}] ${o.label}: ${o.point}`).join("\n")}
${para.map(f => `Form field [${f.id}] "${f.label}" (${f.kind === "checks" ? "tick any" : "pick one"}):\n${f.options.map(o => `- [${o.id}] ${o.label}: ${o.point}`).join("\n")}`).join("\n")}${sent.map(f => `\nForm field [${f.id}] "${f.label}": they type a short answer${f.placeholder ? ` like "${f.placeholder.replace(/^e\.g\.\s*/i, "")}"` : ""}.`).join("")}
Points in every letter or some letters:
${pl.extra.map(x => `- [${x.id}] ${x.label}: ${x.point}`).join("\n") || "(none)"}
What the letter asks for (the first is the main ask):
${pl.asks.map((a, i) => `- [ask${i + 1}] ${a.text}`).join("\n")}

## How the page puts a letter together (so your pieces join well)
Greeting. Opening ("I am a ${c.person}…" is added for them) + a topic sentence. One "primary" paragraph for the answer they ticked first. Each of their other ticks is told by that answer's first-person "secondary" sentence, sometimes followed by a tail. Paragraphs for form-field options. Supporting points: "secondary" sentences, sometimes as a bulleted list after a lead-in like "A few other points:". The asks. A built-in closing and sign-off.

## Write
${step()} page: description (1-2 sentences for link previews, ending with a reason to act now), og_tagline (under 50 characters), share_text (one line for a friend, ending with ":").
${step()} tails: 6 short sentences, each built differently, that can close a paragraph about the writer's own situation, whatever they ticked.
${para.length ? `${step()} fields: for each form field id above, for each option id, 3 first-person paragraphs (2-3 sentences, each built differently) based only on that option's point.\n` : ""}${sent.length ? `${step()} templates: for each form field id they type into, 3 short first-person sentences containing {value} exactly where their answer goes, natural for any typical answer and true for ANY kind of writer who might fill it in. Don't start them with "I am writing".\n` : ""}${step()} asks: for each ask id, 2 "list" versions (full sentences starting with a verb that also follow "I ask ${c.decider} to:", so "Keep…" or "Withdraw…", never "Don't…") and 2 "prose" versions (lowercase phrases finishing "I would ask ${c.decider} to ...", no full stop).
${step()} points: one entry for EACH answer id AND EACH point id listed above: "primary" = 3 paragraphs of 2-3 sentences (versions 1-2 about ${c.people} in general, version 3 in the first person, "I ...", using only what the point and facts say: don't invent events); "extra" = 2 optional follow-up sentences; "secondary" = 3 one-sentence statements (not requests: the asks come later) in a calm tone (version 3 first person)${pl.extra.some(x => x.every) ? `; for the points in every letter (${pl.extra.filter(x => x.every).map(x => x.id).join(", ")}) give 5 secondary versions, each built differently, with the last one in the first person, since every letter uses one` : ""}. Each must make sense on its own in a letter that hasn't mentioned the subject yet: name the thing (for example "the Saturday opening hours", not "they"; "the review the decision rests on", not "the review"), never "it" or "those" pointing back. Don't start anything with "Also" or "Furthermore".
${step()} subjects: 30 email subject lines about the campaign as a whole (letters differ, so don't name one particular point, date or detail), all different in structure, formal to casual, under 70 characters, never starting "Re:" or "Fwd:". Don't describe the writer ("a commuter writes"), since anyone may send any subject. Don't repeat a word or phrase across most of them (not even the campaign's name): recipients must not be able to filter them all out with one rule.
${step()} topics: 10 opening sentences (at least 8 words each) saying why the writer is writing. Each is the first thing the reader sees, so name the subject (for example "the plan to close the pool on Sundays"), never "this change" or "these plans". Readers compare openings first, so make each start differently and differ in length: at most two start "I am writing", others like "I recently found out ...", "I was surprised to learn ...", ${c.decided ? '"Since the decision was announced ...",' : '"Before the decision is made ...",'} "I'd like to ask ...". Don't say who the writer is; the page does that.
${step()} ask_first: 5 opening sentences, each built differently, that lead with the main ask, written to the reader ("I am asking ${c.decider} to …", "Please …"), not a bare command.

${rules(c)}

## Before you reply, check every sentence
A separate reviewer will check your work against exactly this list, so get it right first time:
1. Every claim (numbers, dates, names, causes) is in the "Facts you may use" list. No invented examples or experiences.
2. Nobody is said to agree or support this unless the facts say so.
3. No criticism of people or offices beyond what the facts support.
4. Nothing from the "Never mention" list.
5. Correct grammar and spelling. Nothing angry, sarcastic or over the top.
6. No sentence appears twice word for word. Figures may recur across pieces, but say them differently each time.

${FORMAT} Inside text, use 'single quotes', never double quotes. Write the sections in this order. If you run out of room, stop at the end of a section; you'll be asked to continue.
\`\`\`yaml
page:
  description: ""
  og_tagline: ""
  share_text: ""
tails: []
${para.slice(0, 1).map(f => `fields:\n  ${f.id}:\n    ${(f.options[0] || {}).id || "option-id"}: ["", "", ""]\n`).join("")}${sent.slice(0, 1).map(f => `templates:\n  ${f.id}: ["", "", ""]\n`).join("")}asks:
  ask1: { list: ["", ""], prose: ["", ""] }
  # …and one line for every other ask id
points:
  # one entry like this for EVERY answer id and point id listed above
${args.slice(0, 1).map(a => `  ${a.id}:\n    primary: ["", "", ""]\n    extra: ["", ""]\n    secondary: ["", "", ""]`).join("\n")}
subjects: []
topics: []
ask_first: []
\`\`\``;
}

export function continuePrompt(missing, avoid = "") {
  const subj = missing.some(m => /^subjects/.test(m));
  return `Thanks. Your reply stopped before the end. Please continue with ONLY these missing parts, in the same YAML format as before (one code block, "double quotes" around every piece of text, 'single quotes' inside text, the same section names and ids):
${bullets(missing)}${subj ? `\n\nFor subjects: every one different in structure, and no word or phrase in most of them${avoid ? ` (especially not "${avoid}")` : ""}, so recipients can't filter them out with one rule.` : ""}`;
}

export function fixPrompt(problems) {
  return `Your last reply had these problems:
${bullets(problems)}

Please send the whole YAML block again with only these fixed. Same format: one code block, "double quotes" around every piece of text.`;
}

/* ---------- The group's own element under the headline (any chat) ---------- */
// idea: what the group typed. current: { html, css } when asking for a change. change: what to change.
export function designPrompt(s, idea, current = null, change = "") {
  const title = s.brief.title || "the campaign";
  const head = `I'm making a web page for a letter-writing campaign called "${title}"${s.profile.groupName ? ` by ${s.profile.groupName}` : ""}. ${s.brief.intro ? `It says: "${s.brief.intro}"` : ""}

Under the page's headline there's room for one small element that shows what's at stake at a glance.`;
  const rules = `## How it must be built
- Plain HTML and CSS only. No JavaScript, no images or files, no links, no web fonts, no external anything.
- It sits inside a coloured band at the top of the page, below the headline. Use these CSS variables so it matches the page in light and dark mode:
  - var(--band): the band's background colour
  - var(--band-ink): text and line colour on the band (use it as a background with var(--band) text to highlight something)
  - var(--display): the headline font; var(--radius): the page's corner radius
  Don't set any other colours, except see-through versions of these (for example color-mix(in srgb, var(--band-ink) 40%, transparent)).
- At most 720px wide, and it must still read well on a 320px phone: use flex-wrap, grid with minmax(0, 1fr), or percentages, never fixed widths over 300px.
- Accessible: if it's a diagram, give the outer element role="img" and an aria-label saying what it shows in a sentence.
- Use only these facts; invent no numbers or dates:
${factList(s)}
- Keep it simple and calm: one idea, readable in two seconds.`;
  const fmt = `## Reply with exactly two code blocks and nothing else
\`\`\`html
<div class="…">…</div>
\`\`\`
\`\`\`css
.… { … }
\`\`\``;
  if (current && current.html) return `${head}

Here is the element as it is now:
\`\`\`html
${current.html}
\`\`\`
\`\`\`css
${current.css || ""}
\`\`\`

Change it like this: ${change || "(describe the change)"}

${rules}

${fmt}`;
  return `${head}

What we'd like: ${idea || "(describe the element)"}

${rules}

${fmt}`;
}
