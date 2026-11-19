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
    + sec("Never mention", bullets(s.brief.doNotMention));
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

/* ---------- Round 0: read the material, work out the context, propose the campaign ---------- */
export function planPrompt(s) {
  const material = (s.material.points || []).filter(x => x.keep !== false).map((x, i) => `[m${i + 1}] ${x.text}`).join("\n");
  return `You are helping a community group set up a letter-writing campaign page. People affected by a decision visit the page, answer ONE easy question about their own life, tick any boxes that apply to them, type their first name, and send a personal email from their own account to the people making the decision. Their answers decide which points their letter leads with.

Read the group's material and PROPOSE how to set this up: who is writing, who decides, what the page asks, and which optional fields would make letters more personal. The group reviews every suggestion before anything is written.

${sec("Campaign name", s.brief.title)}${sec("Run by", s.profile.groupName)}${sec("Anything else the group said", s.brief.notes)}${sec("Never mention", bullets(s.brief.doNotMention))}## The group's material (numbered key points)
${material || "(none)"}

## Propose
- context: who is writing and who decides, in the words a letter would use.
  - person / people: what the writers are, singular and plural ("student"/"students", "resident"/"residents", "nurse"/"nurses").
  - writer: how a writer describes themselves in one phrase, e.g. "a student at ANU", "a resident of Marrickville".
  - decider: who the letters ask, as it would appear mid-sentence ("the University", "the Council", "the board").
  - org: the deciding organisation's short name ("ANU", "Inner West Council").
  - spelling: "Australian/British" or "American".
- about_fields: 0-3 optional fields under "Make it more personal" that let a writer say who they are. Choose what fits THIS campaign:
  - a "describe" dropdown whose options replace the writer's noun, each with a label and a lowercase phrase. E.g. label "Second-year undergraduate", phrase "second-year undergraduate student"; or label "Renter", phrase "renter".
  - a "unit" dropdown for where they belong, with a lowercase linking word. E.g. label "Faculty", prefix "in the", options ["Faculty of Arts", "Faculty of Science"]; or label "Suburb", prefix "in", options [...].
  - an "id" text field only if decision-makers would expect one (e.g. a student number), with a placeholder.
- intro: ONE sentence saying what's happening, e.g. "ANU wants to move mid-semester exams into the teaching break from 2027, without asking students."
- facts: factual claims a letter could safely make, one sentence each, ONLY from the material, with the point numbers they come from. Leave out opinions and anything you'd need to guess.
- question: a personal, low-stress question about the writer's own life or experience, NOT "what worries you?". Good: "What do you use the break for?"
- answers: 4-7 answers. For each: a short label and the point a letter makes when someone picks it (one sentence).
- boxes: 0-4 "Any of these apply?" tick boxes about who the writer is, each with the point it adds. Only where the material gives a real reason.
- plans_box: an optional extra tick box under the question, or "".
- every_letter: 1-2 points every letter makes (often about process, e.g. people weren't consulted).
- some_letters: 0-2 points for about half of letters.
- asks: 2-5 things the letter asks for, most important first.
- strip: an optional picture of what's at stake: one row of cells with one highlighted, e.g. 14 semester weeks with a 2-week BREAK, or 7 nights with the closed ones highlighted. Use null if nothing fits.
- keyword: one short word from the campaign that every email subject can contain, for filing.

## Rules
- Use only what's in the material. Don't add facts, figures, dates or names.
- Don't put words in the mouths of groups or people who haven't agreed.
- Plain words. Labels under 6 words.

${FORMAT}
\`\`\`yaml
context:
  person: ""
  people: ""
  writer: ""
  decider: ""
  org: ""
  spelling: "Australian/British"
about_fields:
  - kind: "describe"
    label: ""
    options:
      - label: ""
        phrase: ""
  - kind: "unit"
    label: ""
    prefix: "in the"
    options: ["", ""]
  - kind: "id"
    label: ""
    placeholder: ""
intro: ""
facts:
  - claim: ""
    from: ["m1"]
question: ""
answers:
  - label: ""
    point: ""
boxes:
  - label: ""
    point: ""
plans_box: ""
every_letter:
  - label: ""
    point: ""
some_letters: []
asks: ["", ""]
strip:
  cells: ["Mon", "Tue", {label: "CLOSED", span: 2, highlight: true}]
  caption: ["", ""]
  description: ""
keyword: ""
\`\`\``;
}

/* ---------- Round 1: page text, answers, boxes, asks ---------- */
export function framePrompt(s) {
  const pl = activePlan(s.plan), c = ctxOf(s);
  return `You are writing the varied wording for a one-page site where ${c.people} send a personal email to ${c.decider}. The group has decided WHAT to say. Write several genuinely different versions of each piece so hundreds of letters don't look alike: vary sentence structure and order, not just synonyms.

${context(s)}## What the group has decided
Question writers answer: "${pl.question}"
Answers:
${pl.options.map(o => `- [${o.id}] ${o.label}${o.point ? ": " + o.point : ""}`).join("\n")}
${pl.plans.label ? `Extra tick box: "${pl.plans.label}"\n` : ""}"Any of these apply?" boxes:
${pl.identities.map(i => `- [${i.id}] ${i.label}: ${i.point}`).join("\n") || "(none)"}
What the letter asks for (the first is the main ask):
${pl.asks.map((a, i) => `- [ask${i + 1}] ${a.text}`).join("\n")}

## Write
- description: 1-2 sentences for link previews, ending with a reason to act now.
- og_tagline: one short line for the preview image, under 50 characters.
- share_text: one line people send a friend, ending with ":".
- answers: for each answer id, a short first-person phrase (lowercase start, no full stop) saying what the writer does, written so it can follow ANY of the leads. Example for a question about a mid-semester break: "visit family", "pick up extra shifts so I can cover rent".
- leads: 5 different sentence starts that lead straight into those phrases, ending just before them with no punctuation. Example: "Like many students, I rely on the break. I use it to". Several answers may be joined with "and" after one lead.
- tails: 4 short sentences that close that paragraph.
${pl.plans.label ? `- plans_lines: 3 first-person sentences for the extra tick box.\n` : ""}${pl.identities.length ? `- identities: for each box id, 2 first-person paragraphs (2-3 sentences) on how this affects the writer, based only on the point given.\n` : ""}- asks: for each ask id, 2 "list" versions (full sentences starting with a verb) and 2 "prose" versions (lowercase phrases that finish "I would ask ${c.decider} to ...", no full stop).

${rules(c)}

${FORMAT}
\`\`\`yaml
description: ""
og_tagline: ""
share_text: ""
answers:
  ${pl.options[0] ? pl.options[0].id : "answer-id"}: ""
leads: ["", "", "", "", ""]
tails: ["", "", "", ""]
${pl.plans.label ? `plans_lines: ["", "", ""]\n` : ""}${pl.identities.length ? `identities:\n  ${pl.identities[0].id}: ["", ""]\n` : ""}asks:
  ask1:
    list: ["", ""]
    prose: ["", ""]
\`\`\``;
}

/* ---------- Rounds 2+: points, a few at a time ---------- */
export function argumentsPrompt(s, ids) {
  const args = planArgs(s.plan).filter(a => ids.includes(a.id)), c = ctxOf(s);
  return `You are writing paragraph variations for personal letters from ${c.people} to ${c.decider}. Hundreds of people may send these, so write genuinely different versions: different structure, order and wording, not synonyms.

${context(s)}## The points to write (the group's own words)
${args.map(a => `- [${a.id}] ${a.label}: ${a.point}`).join("\n")}

For EACH point write:
- primary: 3 paragraph versions, 2-3 sentences each, used when this point leads the letter. Versions 1-2 talk about ${c.people} in general. Version 3 is first person ("I ...") about the writer's own life.
- extra: 2 optional follow-up sentences that can go after any primary version.
- secondary: 3 one-sentence versions used as a supporting point. Version 3 is first person.

Every version must make sense on its own and after any other. Don't start with "Also", "Furthermore" or "Additionally".

${rules(c)}

${FORMAT}
\`\`\`yaml
${args.map(a => `${a.id}:\n  primary: ["", "", ""]\n  extra: ["", ""]\n  secondary: ["", "", ""]`).join("\n")}
\`\`\``;
}

/* ---------- Last round: subjects and opening sentences ---------- */
export function phrasingPrompt(s) {
  const asks = activePlan(s.plan).asks, c = ctxOf(s), kw = s.brief.keyword, main = asks[0] ? asks[0].text : "";
  return `You are writing subject lines and opening sentences for personal letters from ${c.people} to ${c.decider}, so that dozens of letters arriving in one inbox don't look like they came from a template.

${context(s)}## The main ask
${main}

## Write (greetings, closings and sign-offs are handled separately)
- subjects: 32 email subject lines, all different in structure, from formal ("Concern: ...") to casual ("Please don't ...").${kw ? ` EVERY subject must contain "${kw}" exactly as written.` : ""} Under 70 characters each.
- topics: 6 opening sentences saying why the writer is writing. Mix forms like "I am writing to ask ...", "I recently found out ...", "I want to register my opposition to ...".
- ask_first: 3 opening sentences that lead with the main ask.

${rules(c)}

${FORMAT}
\`\`\`yaml
subjects: []
topics: []
ask_first: []
\`\`\``;
}

/* ---------- Review (paste into a NEW chat) ---------- */
export function reviewPrompt(s, contentText) {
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

Only report real problems. Copy the problem text EXACTLY as it appears so it can be found and replaced, and give a replacement. Use "" to delete it.

## Reply format
Reply with ONE code block of YAML and nothing else, with "double quotes" around every piece of text. If there are no problems, reply with: findings: []
\`\`\`yaml
findings:
  - quote: "exact text from below"
    problem: "what's wrong, in a few words"
    replacement: "the fixed text"
\`\`\`

## The sentences
${contentText}`;
}

/* ---------- Prompt 2: write everything in one go ---------- */
// One prompt for all the variety. If a free plan cuts the reply off, continuePrompt() asks for
// only the missing sections, and the builder merges the pieces.
export function writePrompt(s) {
  const pl = activePlan(s.plan), c = ctxOf(s), kw = s.brief.keyword, args = planArgs(s.plan);
  return `You are writing every variation of a personal letter that ${c.people} will send, from their own email, to ${c.decider}. The group has decided WHAT to say. Write several genuinely different versions of each piece so hundreds of letters don't look alike: vary sentence structure and order, not just synonyms. Greetings, closings and sign-offs are handled separately.

${context(s)}## What the group has decided
Question writers answer: "${pl.question}"
Answers:
${pl.options.map(o => `- [${o.id}] ${o.label}: ${o.point}`).join("\n")}
${pl.plans.label ? `Extra tick box: "${pl.plans.label}"\n` : ""}"Any of these apply?" boxes:
${pl.identities.map(i => `- [${i.id}] ${i.label}: ${i.point}`).join("\n") || "(none)"}
Points in every letter or some letters:
${pl.extra.map(x => `- [${x.id}] ${x.label}: ${x.point}`).join("\n") || "(none)"}
What the letter asks for (the first is the main ask):
${pl.asks.map((a, i) => `- [ask${i + 1}] ${a.text}`).join("\n")}

## Write
1. page: description (1-2 sentences for link previews, ending with a reason to act now), og_tagline (under 50 characters), share_text (one line for a friend, ending with ":").
2. answers: for each answer id, a short first-person phrase (lowercase, no full stop) saying what the writer does, that can follow ANY lead. Example for a question about a mid-semester break: "visit family".
3. leads: 5 sentence starts that lead straight into those phrases, no punctuation at the end. Example: "Like many students, I rely on the break. I use it to".
4. tails: 4 short sentences that close that paragraph.
${pl.plans.label ? "5. plans_lines: 3 first-person sentences for the extra tick box.\n" : ""}${pl.identities.length ? "6. identities: for each box id, 2 first-person paragraphs (2-3 sentences) based only on its point.\n" : ""}7. asks: for each ask id, 2 "list" versions (full sentences starting with a verb) and 2 "prose" versions (lowercase phrases finishing "I would ask ${c.decider} to ...", no full stop).
8. points: for EACH answer id and point id: "primary" = 3 paragraphs of 2-3 sentences (versions 1-2 about ${c.people} in general, version 3 first person "I ..."); "extra" = 2 optional follow-up sentences; "secondary" = 3 one-sentence versions (version 3 first person). Each must make sense on its own. Don't start with "Also" or "Furthermore".
9. subjects: 30 email subject lines, all different in structure, formal to casual, under 70 characters.${kw ? ` EVERY subject must contain "${kw}".` : ""}
10. topics: 6 opening sentences saying why the writer is writing ("I am writing to ask ...", "I recently found out ...").
11. ask_first: 3 opening sentences that lead with the main ask.

${rules(c)}

${FORMAT} Write the sections in this order. If you run out of room, stop at the end of a section; you'll be asked to continue.
\`\`\`yaml
page:
  description: ""
  og_tagline: ""
  share_text: ""
answers:
  ${pl.options[0] ? pl.options[0].id : "answer-id"}: ""
leads: []
tails: []
${pl.plans.label ? "plans_lines: []\n" : ""}${pl.identities.length ? `identities:\n  ${pl.identities[0].id}: ["", ""]\n` : ""}asks:
  ask1: { list: ["", ""], prose: ["", ""] }
points:
${args.slice(0, 1).map(a => `  ${a.id}:\n    primary: ["", "", ""]\n    extra: ["", ""]\n    secondary: ["", "", ""]`).join("\n")}
subjects: []
topics: []
ask_first: []
\`\`\``;
}

export function continuePrompt(missing) {
  return `Thanks. Your reply stopped before the end. Please continue with ONLY these missing parts, in the same YAML format, in one code block:
${bullets(missing)}`;
}

export function fixPrompt(problems) {
  return `Your last reply had these problems:
${bullets(problems)}

Please send the whole YAML block again with only these fixed. Same format: one code block, "double quotes" around every piece of text.`;
}
