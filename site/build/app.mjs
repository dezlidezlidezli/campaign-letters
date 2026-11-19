// The campaign builder. Everything is saved in this browser (localStorage) on every change, so
// people can close the tab and pick up where they left off. Nothing leaves the browser until they
// copy a prompt into their own AI, or publish to their own GitHub account.
import { recipientChoices, readReply, takePlan, takeWriting, writingMissing, parseRecipients, newPerson, planArgs, activePlan, ctxOf,
  assemble, contentForReview, applyFix, PALETTES, pagesUrl, slugId, toYaml, parseStrip, greetingsFor } from "./assemble.mjs";
import { planPrompt, writePrompt, continuePrompt, reviewPrompt, fixPrompt, PROMPT_LIMIT } from "./prompts.mjs";
import { fileToText, digest } from "./extract.mjs";
import { runChecks } from "./checks.mjs";
import { FONTS, themeOf } from "../engine/core.mjs";
import { drawPreview, zip, publishToGitHub, waitUntilLive, whoAmI } from "./publish.mjs";
import { GUIDES } from "./guide.mjs";

/* ===================== State, saved on every change ===================== */
const KEY = "campaign-builder-v1";
const fresh = () => ({
  v: 2, step: 0,
  profile: { groupName: "" },
  brief: { title: "", account: "", accountMade: false, accountChecked: "", notes: "", tone: "Firm, reasonable and personal.", doNotMention: [], inbox: "", keyword: "", intro: "" },
  material: { sources: [], text: "", points: [], phrases: [], dates: [], emails: [] },
  facts: [],
  recipients: { groups: [{ id: "g1", label: "Key decision-makers" }], choices: [], people: [] },
  plan: null,
  gen: { frame: null, args: {}, phrasing: null },
  pastes: {},
  review: { findings: [], pasted: false, readThrough: false },
  design: { palette: "Cobalt", custom: "", font: "poster", uppercase: "auto", band: "solid", corners: "square", hideStrip: false, strip: { cells: "", left: "", right: "", label: "" } },
  published: null,
});
let S;
try { S = Object.assign(fresh(), JSON.parse(localStorage.getItem(KEY) || "null") || {}); } catch (_) { S = fresh(); }
if (!S.recipients.choices) S.recipients.choices = [];
S.design = Object.assign({ font: "poster", uppercase: "auto", band: "solid", corners: "square" }, S.design);
if (S.v !== 2) { S.v = 2; if (S.step > 7) S.step = 7; }
let saveTimer, savedAt = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(S)); savedAt = Date.now(); showSaved(); }
    catch (_) { $("#saved").textContent = "Couldn't save in this browser. Download a backup file."; }
  }, 200);
}
function showSaved() { const el = $("#saved"); if (el) el.textContent = savedAt ? "Saved in this browser ✓" : ""; }
window.addEventListener("beforeunload", () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {} });

/* ===================== Helpers ===================== */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lines = (t) => String(t || "").split("\n").map(x => x.trim()).filter(Boolean);
const getPath = (o, p) => p.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) { const ks = p.split("."); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] == null ? (a[k] = {}) : a[k]), o); t[last] = v; }
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2000); }
async function copy(text, what = "Copied") {
  try { await navigator.clipboard.writeText(text); toast(what); }
  catch (_) { const ta = Object.assign(document.createElement("textarea"), { value: text }); document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast(what); }
}
const ACCOUNT_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const status = (kind, title, items = [], extra = "") => `<div class="status ${kind}"><b>${title}</b>${items.length ? `<ul>${items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}${extra}</div>`;
const field = (path, label, { hint = "", type = "text", placeholder = "", area = false, linesMode = false } = {}) => {
  const v = getPath(S, path);
  const val = linesMode ? (v || []).join("\n") : (v == null ? "" : v);
  return `<label class="f">${label}${hint ? `<span class="hint">${hint}</span>` : ""}${area || linesMode
    ? `<textarea data-bind="${path}"${linesMode ? " data-lines" : ""} placeholder="${esc(placeholder)}">${esc(val)}</textarea>`
    : `<input type="${type}" data-bind="${path}" value="${esc(val)}" placeholder="${esc(placeholder)}">`}</label>`;
};

function contrastRatio(a, b) {
  const lum = (h) => { const n = parseInt(h.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05);
}

/* ===================== Steps ===================== */
const planReady = () => !!(S.plan && S.plan.approved);
const writingDone = () => planReady() && !writingMissing(S).length;
let lastCheck = null;

const STEPS = [
  { key: "start", title: "Start", done: () => !!(S.brief.title && S.profile.groupName && ACCOUNT_RE.test(S.brief.account) && S.brief.accountMade && S.brief.accountChecked === S.brief.account.toLowerCase()) },
  { key: "material", title: "Your material", done: () => S.material.points.some(p => p.keep !== false) },
  { key: "plan", title: "Set it up", done: planReady },
  { key: "people", title: "Recipients", done: () => S.recipients.people.some(p => p.to) && EMAIL_RE.test(S.brief.inbox) },
  { key: "write", title: "Write it", done: writingDone },
  { key: "check", title: "Check", done: () => S.review.readThrough && lastCheck && lastCheck.ok },
  { key: "look", title: "Design", done: () => !!S.design.looked },
  { key: "publish", title: "Publish", done: () => !!S.published },
];

function renderNav() {
  $("#steps").innerHTML = STEPS.map((st, i) => `<li><a href="#" data-go="${i}" style="--step:var(--c${i + 1})" class="${st.done() ? "done" : ""}"${i === S.step ? ' aria-current="step"' : ""}>${st.title}</a></li>`).join("")
    + `<li class="side"><span class="hint">Your work saves in this browser as you go.</span><button class="linkbtn" data-act="backup">Download a backup file</button><button class="linkbtn" data-act="restore">Open a backup file</button><button class="linkbtn" data-act="reset">Start again</button></li>`;
}
function render() {
  renderNav();
  const st = STEPS[S.step];
  document.documentElement.style.setProperty("--step", `var(--c${S.step + 1})`);
  $("#panel").innerHTML = VIEWS[st.key]();
  AFTER[st.key] && AFTER[st.key]();
  save();
}
function go(i) {
  // Only let people move forward once the steps before are done
  const firstOpen = STEPS.findIndex(st => !st.done());
  if (i > S.step && firstOpen !== -1 && i > firstOpen) { toast(`Finish "${STEPS[firstOpen].title}" first`); i = firstOpen; }
  S.step = Math.max(0, Math.min(STEPS.length - 1, i)); render(); window.scrollTo({ top: 0, behavior: "smooth" });
}
const head = (_, title, intro) => `<div class="poster"><h1>${title}</h1>${intro ? `<p>${intro}</p>` : ""}</div>`;
const nav = (nextLabel = "Next", nextOk = true, why = "") => `<div class="nav">${S.step ? `<button class="btn quiet" data-go="${S.step - 1}">Back</button>` : "<span></span>"}${S.step < STEPS.length - 1 ? `<span class="row">${!nextOk && why ? `<span class="hint">${why}</span>` : ""}<button class="btn" data-go="${S.step + 1}"${nextOk ? "" : " disabled"}>${nextLabel}</button></span>` : ""}</div>`;
const stepOf = (key) => STEPS.findIndex(s => s.key === key);

/* ---------- The copy → paste card used by both prompts ---------- */
function round({ key, title, intro, prompt, freshChat = false, resultHtml = "" }) {
  const size = prompt.length;
  return `<div class="round" data-round="${key}">
    <section><h3>${title}</h3>
      ${intro ? `<p class="hint">${intro}</p>` : ""}
      <ol class="how"><li>Copy the prompt.</li><li>Paste it into ${freshChat ? "a new chat in " : ""}Claude or ChatGPT. Free plans work.</li><li>Paste the whole reply below.</li></ol>
      <div class="row"><button class="btn" data-copy-prompt="${key}">Copy prompt</button>
        <a class="btn quiet sm" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a>
        <a class="btn quiet sm" href="https://chatgpt.com/" target="_blank" rel="noopener">Open ChatGPT</a>
        ${size > PROMPT_LIMIT ? `<span class="meter">Long for a free plan. Untick some key points.</span>` : ""}</div>
    </section>
    <section><label class="f">Reply
      <textarea class="paste" data-paste="${key}" placeholder="Paste the whole reply here.">${esc(S.pastes[key] || "")}</textarea></label>
      <div data-result="${key}">${resultHtml}</div>
    </section></div>`;
}
const PROMPTS = {}, HANDLERS = {};

/* ===================== Views ===================== */
const VIEWS = {
  start() {
    const acct = S.brief.account, ok = ACCOUNT_RE.test(acct);
    return head("", "Start a campaign", "")
      + `<div class="howto">
          <div><span class="howto-n">1</span><b>Add what you have</b><p>Emails, statements, notes. We find the key points.</p></div>
          <div><span class="howto-n">2</span><b>Shape it</b><p>The question people answer and the points their letters make.</p></div>
          <div><span class="howto-n">3</span><b>No two letters alike</b><p>Every paragraph comes in several versions.</p></div>
          <div><span class="howto-n">4</span><b>Publish a free page</b><p>People send from their own email, on their phone.</p></div>
        </div>
        <div class="card"><div class="grid2">
          ${field("brief.title", "Campaign name", { placeholder: "Save Our Midsems" })}
          ${field("profile.groupName", "Your group", { placeholder: "Northbridge Residents' Association" })}
        </div></div>
        <div class="card"><h2>GitHub account</h2>
          <p>The page lives on a free GitHub account named after the campaign. Its name is the web address.</p>
          <label class="f">Account name<span class="prefix"><input type="text" data-bind="brief.account" value="${esc(acct)}" placeholder="SaveOurMidsems" autocapitalize="off" spellcheck="false" aria-label="GitHub account name"><span>.github.io</span></span></label>
          <div id="acct-status">${acctStatus()}</div>
          <div class="row"><button class="btn" data-guide="github">Show me how to make it (5 min)</button>
            <button class="btn quiet" data-act="checkAccount"${ok ? "" : " disabled"}>I've made it: check</button></div>
          <div id="acct-check">${S.brief.accountMade && S.brief.accountChecked === acct.toLowerCase() ? status("ok", `Found ${esc(acct)} on GitHub.`) : ""}</div>
        </div>`
      + nav("Next: your material", STEPS[0].done(), "Make the account and check it to continue.");
  },
  material() {
    const m = S.material, kept = m.points.filter(p => p.keep !== false).length;
    return head("", "Add your material", "We pull out the key points. Nothing leaves this browser.")
      + `<div class="drop" id="drop"><h3>Drop files here</h3><p class="hint">PDF, Word (.docx), text or web pages.</p>
          <label class="btn quiet sm">Choose files<input type="file" id="files" multiple accept=".pdf,.docx,.txt,.md,.html,.htm,.eml,text/*" hidden></label>
          ${m.sources.length ? `<p class="hint">Read: ${m.sources.map(s => esc(s.name)).join(", ")}</p>` : ""}</div>
        <div class="card"><label class="f">Or paste text<textarea id="pasteText" placeholder="Paste an email, a statement, meeting notes…"></textarea></label>
          <div class="row"><button class="btn quiet sm" data-act="addText">Add this text</button></div></div>
        <div id="mat-status"></div>
        ${m.points.length ? `<div class="card"><h2>Key points</h2><p class="hint">Untick anything wrong or private. Click to edit.</p>
          <div class="picks">${m.points.map((p, i) => `<label class="pick"><input type="checkbox" data-bind="material.points.${i}.keep" ${p.keep !== false ? "checked" : ""}><span contenteditable="true" data-edit="material.points.${i}.text">${esc(p.text)}</span></label>`).join("")}</div>
          <div class="row"><input type="text" id="ownPoint" placeholder="Add a point of your own" style="flex:1;min-width:220px"><button class="btn quiet sm" data-act="addPoint">Add</button></div>
          ${m.dates.length ? `<p class="hint">Dates mentioned: ${m.dates.map(esc).join(" · ")}</p>` : ""}
          ${m.emails.length ? `<p class="hint">Email addresses found: ${m.emails.map(esc).join(", ")}. You can add them on the Recipients step.</p>` : ""}
          <p class="meter">${kept} of ${m.points.length} points ticked</p></div>` : ""}
        <div class="card">${field("brief.notes", "Anything else? (optional)", { area: true, placeholder: "The board meets on 3 March. We want the plan paused until people are consulted." })}
          ${field("brief.doNotMention", "Never mention", { linesMode: true, hint: "One name or group per line." })}</div>`
      + nav("Next: set it up", STEPS[1].done(), "Add some material first.");
  },
  plan() {
    PROMPTS.plan = () => planPrompt(S);
    HANDLERS.plan = (d) => { const r = takePlan(d, S.material.points); if (!r.problems.length) acceptPlan(r.value); return r; };
    return head("", "Set it up", "Get a suggestion, then keep, edit or drop each part.")
      + round({ key: "plan", title: "Get a suggestion", prompt: planPrompt(S), resultHtml: S.plan ? status("ok", "Suggestion in. Go through it below: keep, edit or drop each part.") : "" })
      + (S.plan ? planEditor(S.plan) : "")
      + nav("Next: recipients", planReady(), "Approve the set-up to continue.");
  },
  people() {
    const R = S.recipients, c = ctxOf(S), choices = recipientChoices(R), custom = (R.choices || []).length > 0;
    const sel = Math.min(S._previewChoice || 0, Math.max(0, choices.length - 1));
    const lists = R.groups.map((g, gi) => {
      const ppl = R.people.map((p, i) => ({ p, i })).filter(x => x.p.groups[0] === g.id);
      return `<section class="list">
        <div class="list-head"><input type="text" class="list-name" data-bind="recipients.groups.${gi}.label" value="${esc(g.label)}" placeholder="${gi ? "e.g. Services Committee" : "Key decision-makers"}" aria-label="List name">
          ${gi ? `<button class="linkbtn" data-act="removeGroup" data-i="${gi}">Remove list</button>` : ""}</div>
        ${ppl.map(({ p, i }) => personCard(p, i, gi)).join("") || `<p class="hint empty">Nobody in this list yet.</p>`}
        <div class="row"><button class="btn quiet sm" data-act="addPerson" data-g="${g.id}">Add a person</button><button class="btn quiet sm" data-act="showImport" data-g="${g.id}">Paste a list</button></div>
        <div class="import" data-import="${g.id}" hidden><textarea placeholder="One per line, or paste from a spreadsheet:&#10;Prof Jane Citizen, Chair of the Board, chair@org.example, jane.citizen@org.example"></textarea>
          <div class="row"><button class="btn sm" data-act="importPeople" data-g="${g.id}">Add these</button><label class="btn quiet sm">Upload CSV<input type="file" data-csv="${g.id}" accept=".csv,.tsv,.txt" hidden></label></div></div>
      </section>`;
    }).join("");
    const found = (S.material.emails || []).filter(e => !R.people.some(p => p.to === e || p.cc === e));
    const ch = choices[sel], inChoice = ch ? R.people.filter(p => p.to && !p.exclude && ch.groups.includes(p.groups[0])) : [];
    const greet = ch ? greetingsFor(R.groups.filter(g => ch.groups.includes(g.id)), c.org)[0] : "";
    const guessed = R.people.filter(p => (p.to && p.to_status !== "confirmed") || (p.cc && p.cc_status !== "confirmed")).length;
    return head("", "Recipients", "")
      + `<div class="explain"><div><b>To</b><span>The office or role mailbox, if there is one (registrar@, office.ceo@). Offices answer; busy people's inboxes often don't.</span></div>
          <div><b>Cc</b><span>The person behind that office. Leave empty if <b>To</b> is already the person.</span></div>
          <div><b>Checked</b><span>You've seen the address written down on an official page. Guessed addresses can bounce.</span></div></div>
        <div class="split">
          <div class="stack">
            ${lists}
            ${R.groups.length < 6 ? `<button class="btn quiet" data-act="addGroup">Add another list</button>` : ""}
            ${found.length ? `<div class="card inset"><h3>Found in your material</h3><p class="hint">${found.map(esc).join(", ")}</p><div class="row"><button class="btn quiet sm" data-act="emailsToPeople">Add to ${esc(R.groups[0].label || "the first list")}</button></div></div>` : ""}
            <div class="card"><h2>What writers can choose</h2>
              <p class="hint">${custom ? "Each choice sends to the lists ticked under it. The first is picked when the page opens, so make it the smallest." : "Each list adds to the one before. Set your own choices to mix lists differently."}</p>
              ${custom ? R.choices.map((cc, i) => `<div class="choice-edit"><div class="row"><input type="text" data-bind="recipients.choices.${i}.label" value="${esc(cc.label)}" placeholder="What writers see" style="flex:1;min-width:200px"><button class="linkbtn" data-act="removeChoice" data-i="${i}">Remove</button></div>
                <div class="row">${R.groups.map(g => `<label class="hint tick"><input type="checkbox" data-choice="${i}" value="${g.id}" ${cc.groups.includes(g.id) ? "checked" : ""}> ${esc(g.label || "(unnamed list)")}</label>`).join("")}</div></div>`).join("") : ""}
              <div class="row">${custom ? ((R.choices.length < 4) ? `<button class="btn quiet sm" data-act="addChoice">Add a choice</button>` : "") + `<button class="btn quiet sm" data-act="resetChoices">Back to automatic</button>` : `<button class="btn quiet sm" data-act="customChoices">Set my own choices</button>`}</div></div>
            <div class="card"><h2>Counting letters</h2>
              ${field("brief.inbox", "Your campaign inbox", { type: "email", hint: "Every send button secretly copies (Bcc) this address so you can count letters. The page tells writers. Tip: add +campaign before the @, like you+library@example.org.", placeholder: "you+campaign@example.org" })}</div>
          </div>
          <aside class="preview-side" aria-label="Live preview">
            <div class="card"><span class="eyebrow">On your page, writers see</span>
              <fieldset class="mock-radios"><legend>Send it to</legend>${choices.map((x, i) => {
                const n = new Set(R.people.filter(p => p.to && !p.exclude && x.groups.includes(p.groups[0])).map(p => p.to)).size;
                return `<label><input type="radio" name="pv" data-pv="${i}" ${i === sel ? "checked" : ""}> ${esc(x.label || "(unnamed)")} (${n})</label>`;
              }).join("")}</fieldset></div>
            <div class="card mail"><span class="eyebrow">Each letter goes out like this</span>
              <div class="mail-row"><b>To</b><span>${inChoice.length ? inChoice.map(p => esc(p.to)).join(", ") : "<i>nobody yet</i>"}</span></div>
              <div class="mail-row"><b>Cc</b><span>${inChoice.filter(p => p.cc).map(p => esc(p.cc)).join(", ") || "<i>none</i>"}</span></div>
              <div class="mail-row"><b>Bcc</b><span>${esc(S.brief.inbox) || "<i>your campaign inbox</i>"} <em>(for counting)</em></span></div>
              <div class="mail-body">${esc(greet)}<br><br><i>…the writer's letter…</i></div></div>
            ${guessed ? status("warn", `${guessed} address${guessed === 1 ? " is" : "es are"} still guessed.`, [], "<p>Check them on an official page before you publish.</p>") : ""}
          </aside>
        </div>`
      + nav("Next: write it", STEPS[3].done(), "Add at least one person and your campaign inbox.");
  },
  write() {
    if (!planReady()) return head("", "Write every version", "") + status("warn", "Approve the set-up first.") + nav();
    PROMPTS.write = () => (S.gen.frame || Object.keys(S.gen.args).length) && writingMissing(S).length ? continuePrompt(writingMissing(S)) : writePrompt(S);
    HANDLERS.write = (d) => { const r = takeWriting(d, S); return { problems: [], missing: r.missing }; };
    const missing = writingMissing(S), started = !!(S.gen.frame || Object.keys(S.gen.args).length);
    const parts = writingParts();
    return head("", "Write every version", "")
      + round({ key: "write", title: started && missing.length ? "Ask for the rest" : "Write the versions",
          intro: started && missing.length ? "The reply stopped early. This asks for only what's missing; use the same chat." : "",
          prompt: PROMPTS.write(), resultHtml: "" })
      + `<div class="card"><h2>What's written so far</h2><ul class="parts">${parts.map(p => `<li class="${p.ok ? "ok" : ""}"><span>${p.ok ? "✓" : "○"}</span>${esc(p.label)}</li>`).join("")}</ul></div>`
      + (writingDone() ? status("ok", "Everything's written. Next, check it.") : "")
      + nav("Next: check", writingDone(), "Finish writing to continue.");
  },
  check() {
    if (!writingDone()) return head("", "Check", "") + status("warn", "Finish writing first.") + nav();
    const { raw, ledger } = assemble(S);
    PROMPTS.review = () => reviewPrompt(S, contentForReview(raw));
    HANDLERS.review = (d) => { takeFindings(d); return { problems: [] }; };
    lastCheck = runChecks(raw, ledger);
    const open = S.review.findings.filter(f => f.state === "open");
    return head("", "Check", "")
      + checksCard(lastCheck)
      + `<div class="card"><h2>Read it like a recipient</h2>${(lastCheck.samples || []).length ? `<div class="letters">${lastCheck.samples.map(L => `<div class="letter"><b>${esc(L.subject)}</b>${esc(L.body)}</div>`).join("")}</div>` : ""}
          <label class="pick"><input type="checkbox" data-bind="review.readThrough" ${S.review.readThrough ? "checked" : ""}> I've read these letters and I'm happy to put my group's name behind them</label></div>
        <details class="card"${S.review.pasted ? " open" : ""}><summary><h2 style="display:inline">Get a second opinion</h2> <span class="hint">Optional, recommended</span></summary>
          <div class="stack" style="margin-top:14px">
            <p class="hint">A fresh AI that hasn't seen the drafting checks every sentence against your facts and suggests fixes you can accept or ignore.</p>
            <div id="builtin-ai"></div>
            ${round({ key: "review", title: "Ask a fresh chat", freshChat: true, prompt: reviewPrompt(S, contentForReview(raw)),
              resultHtml: S.review.pasted ? (S.review.findings.length ? status(open.length ? "warn" : "ok", open.length ? `${open.length} suggestion${open.length === 1 ? "" : "s"} to look at` : "All suggestions dealt with.") : status("ok", "No problems found.")) : "" })}
            ${S.review.findings.length ? `<div>${S.review.findings.map((f, i) => `<div class="finding">
              <span class="hint">${esc(f.problem)}</span><div><del>${esc(f.quote)}</del>${f.replacement ? ` → <ins>${esc(f.replacement)}</ins>` : " → <i>remove</i>"}</div>
              <div class="row">${f.state === "open" ? `<button class="btn sm" data-fix="${i}">Accept</button><button class="btn quiet sm" data-skip="${i}">Keep mine</button>` : `<span class="chip ${f.state === "applied" ? "ok" : ""}">${f.state === "applied" ? "Fixed" : f.state === "missing" ? "Text not found" : "Kept"}</span>`}</div></div>`).join("")}</div>` : ""}
          </div></details>`
      + nav("Next: design", STEPS[5].done(), "Tick that you've read the letters, and fix any failed checks.");
  },
  look() {
    const D = S.design, { raw } = assemble(S), T = themeOf(raw), band = raw.colors.band;
    const contrast = contrastRatio(band, "#ffffff");
    S.design.looked = true;
    const opt = (name, value, label, extra = "") => `<label class="opt"><input type="radio" name="${name}" data-bind="design.${name}" value="${value}" ${String(D[name] ?? "") === String(value) ? "checked" : ""}><span>${label}</span>${extra}</label>`;
    return head("", "Design", "")
      + `<div class="designer">
        <div class="stack">
          <div class="card"><h2>Colour</h2>
            <div class="swatches">${PALETTES.map(p => `<label class="swatch"><input type="radio" name="palette" data-bind="design.palette" value="${p.name}" ${D.palette === p.name && !D.custom ? "checked" : ""}><i style="background:${p.band}"></i>${p.name}</label>`).join("")}
              <label class="swatch"><input type="color" data-bind="design.custom" value="${esc(D.custom || band)}" aria-label="Pick any colour" style="width:26px;height:26px;border:0;padding:0;background:none"> Your own</label></div>
            ${D.custom && contrast < 4.5 ? status("warn", "That colour is too light for white text.", [], "<p>Pick a darker shade, or use the paper band below, which puts your colour on a light background.</p>") : ""}
          </div>
          <div class="card"><h2>Headline type</h2>
            <div class="fonts">${Object.entries(FONTS).map(([k, f]) => `<label class="font-card"><input type="radio" name="font" data-bind="design.font" value="${k}" ${T.key === k ? "checked" : ""}>
              <span class="font-sample" style="font-family:${esc(f.stack)};font-stretch:${f.stretch};font-weight:${f.weight};text-transform:${f.upper ? "uppercase" : "none"}">${esc((S.brief.title || "Save the library").split(" ").slice(0, 3).join(" "))}</span><span class="hint">${f.name}</span></label>`).join("")}</div>
            <div class="row">${opt("uppercase", "auto", "Style's default")}${opt("uppercase", "upper", "ALL CAPITALS")}${opt("uppercase", "as", "As written")}</div></div>
          <div class="card"><h2>Band and corners</h2>
            <div class="row">${opt("band", "solid", "Solid colour band")}${opt("band", "paper", "Colour on paper")}</div>
            <div class="row">${opt("corners", "square", "Square corners")}${opt("corners", "round", "Rounded corners")}</div>
            ${D.strip && D.strip.cells ? `<label class="pick" style="padding:10px 12px"><input type="checkbox" data-bind="design.hideStrip" ${D.hideStrip ? "checked" : ""}> Hide the "what's at stake" strip</label>` : ""}</div>
          <div class="card"><h2>Link preview</h2><p class="hint">What people see when the link is shared in a group chat.</p><img class="og" id="og" alt="Link preview image"></div>
        </div>
        <div class="preview-frame phone" id="pf"><div class="chrome"><i></i><i></i><i></i><span>${esc(raw.site_url.replace(/^https:\/\//, ""))}</span><span style="margin-left:auto" class="row"><button class="btn quiet sm" data-act="phone">Phone</button><button class="btn quiet sm" data-act="desktop">Desktop</button></span></div>
          <iframe id="pv" title="Preview of the campaign page" sandbox="allow-scripts"></iframe></div>
      </div>`
      + nav("Next: publish");
  },
  publish() {
    const { raw, ledger } = assemble(S);
    const res = runChecks(raw, ledger);
    const token = sessionStorage.getItem("gh_token");
    const url = pagesUrl(S.brief.account);
    return head("", "Publish", esc(url))
      + (res.ok ? "" : status("bad", "Fix these first:", res.sections.filter(s => !s.ok).flatMap(s => s.problems).slice(0, 8)))
      + `<div class="card"><h2>Publish with GitHub</h2>
          <p>Sign in as <b>${esc(S.brief.account)}</b>, the campaign's account, not a personal one. GitHub will ask you to let this builder create the site.</p>
          <div id="gh-area">${token ? `<p class="hint">Checking who's signed in…</p>` : `<a class="btn" href="/api/auth/start">Sign in with GitHub</a>`}</div>
          <div id="pub-log" class="stack"></div></div>
        <div class="card inset"><h2>Or download it and upload it yourself</h2><p>Two files and three clicks on GitHub.</p>
          <div class="row"><button class="btn quiet" data-act="download"${res.ok ? "" : " disabled"}>Download the page</button><button class="btn quiet sm" data-guide="upload">Show me how</button></div></div>
        <div class="card"><h2>Before you share the link</h2><ol class="stack" style="padding-left:20px;margin:0;gap:10px">
          <li>Open the page on your phone and send a test letter to yourself.</li>
          <li>Check the Bcc copy arrived at <b>${esc(S.brief.inbox || "your campaign inbox")}</b>.</li>
          <li>${S.brief.keyword ? `Make an inbox rule: subject contains <b>${esc(S.brief.keyword)}</b> → move to a folder. That counts every letter.` : "Make an inbox rule to file the Bcc copies so you can count letters."}</li>
          <li>Paste the link into <a href="https://developers.facebook.com/tools/debug/" target="_blank" rel="noopener">Facebook's Sharing Debugger</a> and press "Scrape again" so the preview shows.</li></ol></div>`
      + nav();
  },
};

function personCard(p, i, gi) {
  const stat = (k) => `<span class="seg2" role="group" aria-label="Address status"><button type="button" class="${p[k + "_status"] === "confirmed" ? "on" : ""}" data-status="${i}.${k}" data-v="confirmed">Checked</button><button type="button" class="${p[k + "_status"] !== "confirmed" ? "on" : ""}" data-status="${i}.${k}" data-v="guessed">Guessed</button></span>`;
  const R = S.recipients;
  return `<div class="person">
    <div class="person-who"><input type="text" data-bind="recipients.people.${i}.title" value="${esc(p.title)}" placeholder="Title" aria-label="Title" class="t">
      <input type="text" data-bind="recipients.people.${i}.name" value="${esc(p.name)}" placeholder="Full name" aria-label="Name">
      <input type="text" data-bind="recipients.people.${i}.role" value="${esc(p.role)}" placeholder="Role" aria-label="Role"></div>
    <div class="person-addr"><b>To</b><input type="email" data-bind="recipients.people.${i}.to" value="${esc(p.to)}" placeholder="office@org.example" aria-label="To address">${p.to ? stat("to") : ""}</div>
    <div class="person-addr"><b>Cc</b><input type="email" data-bind="recipients.people.${i}.cc" value="${esc(p.cc)}" placeholder="optional: the person" aria-label="Cc address">${p.cc ? stat("cc") : ""}</div>
    <div class="row person-tools">${R.groups.length > 1 ? `<label class="hint">Move to <select data-group="${i}">${R.groups.map(g => `<option value="${g.id}"${p.groups[0] === g.id ? " selected" : ""}>${esc(g.label || "(unnamed list)")}</option>`).join("")}</select></label>` : ""}
      <button class="linkbtn" data-remove="recipients.people.${i}">Remove</button></div></div>`;
}

function writingParts() {
  const pl = activePlan(S.plan), g = S.gen, fr = g.frame || {}, ph = g.phrasing || {};
  return [
    { label: "Page text and link preview", ok: !!fr.description },
    { label: `Answers to "${pl.question}"`, ok: pl.options.every(o => (fr.answers || {})[o.id]) && (fr.leads || []).length > 0 },
    ...(pl.identities.length ? [{ label: '"Any of these apply?" paragraphs', ok: pl.identities.every(i => (fr.identities || {})[i.id]) }] : []),
    { label: "The asks", ok: pl.asks.every((_, i) => (fr.asks || {})["ask" + (i + 1)]) },
    ...planArgs(S.plan).map(a => ({ label: `Point: ${a.label}`, ok: !!((g.args || {})[a.id] && g.args[a.id].primary.length >= 2) })),
    { label: `Subject lines (${(ph.subjects || []).length} of 30)`, ok: (ph.subjects || []).length >= 30 },
    { label: "Opening sentences", ok: (ph.topics || []).length > 0 && (ph.ask_first || []).length > 0 },
  ];
}

/* ---------- Set-up editor: the AI's proposal, as panes the group keeps, edits or drops ---------- */
function planEditor(P) {
  const c = P.context || {};
  const keepBox = (path, x, label = "Keep") => `<input type="checkbox" data-bind="${path}.keep" ${x.keep !== false ? "checked" : ""} aria-label="${label}">`;
  const item = (path, x, { every = false } = {}) => `<div class="pick col">${keepBox(path, x)}
      <div class="stack" style="gap:6px"><input type="text" data-bind="${path}.label" value="${esc(x.label)}" aria-label="Label">
        <textarea data-bind="${path}.point" style="min-height:60px" aria-label="Point">${esc(x.point)}</textarea>
        ${every ? `<label class="hint tick"><input type="checkbox" data-bind="${path}.every" ${x.every ? "checked" : ""}> In every letter (otherwise about half)</label>` : ""}</div></div>`;
  const facts = S.facts.map((f, i) => `<div class="pick col"><input type="checkbox" data-bind="facts.${i}.include" ${f.include !== false ? "checked" : ""} aria-label="Use this fact">
      <div class="stack" style="gap:6px"><textarea data-bind="facts.${i}.claim" style="min-height:56px">${esc(f.claim)}</textarea>
      <input type="text" data-bind="facts.${i}.source" value="${esc(f.source)}" placeholder="Link to where this is written down (optional, makes it checkable)"></div></div>`).join("");
  const fieldPane = (f, i) => `<div class="pick col">${keepBox(`plan.fields.${i}`, f, "Show this field")}
      <div class="stack" style="gap:8px"><div class="row"><span class="chip">${f.kind === "describe" ? "Dropdown: who they are" : f.kind === "unit" ? "Dropdown: where they belong" : "Text box"}</span></div>
        <input type="text" data-bind="plan.fields.${i}.label" value="${esc(f.label)}" aria-label="Field label">
        ${f.kind === "id" ? `<input type="text" data-bind="plan.fields.${i}.placeholder" value="${esc(f.placeholder)}" placeholder="Example value">`
          : `<textarea data-fieldopts="${i}" style="min-height:90px" aria-label="Options">${esc(f.options.map(o => f.kind === "describe" && o.phrase !== o.label.toLowerCase() ? `${o.label} | ${o.phrase}` : o.label).join("\n"))}</textarea>
             <span class="hint">One option per line.${f.kind === "describe" ? ' Add " | words for the letter" to say it differently in the letter.' : ""}</span>
             ${f.kind === "unit" ? `<label class="hint tick">In the letter: "${esc(c.writer || "a " + (c.person || "person"))}" + <input type="text" data-bind="plan.fields.${i}.prefix" value="${esc(f.prefix)}" style="width:90px;padding:4px 8px"> + option</label>` : ""}`}</div></div>`;
  const stripPane = () => {
    const st = S.design.strip;
    const cells = parseStrip(st.cells);
    return `<div class="card"><h2>What's at stake</h2><p class="hint">An optional strip under the headline. ${P.stripSuggested ? "Here's a suggestion." : "None was suggested; you can add your own."} Separate cells with spaces, wrap the highlighted one in *stars*, add :2 to make a cell two wide.</p>
      ${cells.length ? `<div class="mini-strip" style="--cols:${cells.reduce((n, x) => n + ((x && x.span) || 1), 0)}">${cells.map(x => typeof x === "object" ? `<span class="${x.highlight ? "hl" : ""}" style="grid-column: span ${x.span || 1}">${esc(x.label)}</span>` : `<span>${esc(x)}</span>`).join("")}</div>` : ""}
      ${field("design.strip.cells", "Cells", { placeholder: "1 2 3 4 5 6 *BREAK:2* 7 8 9 10 11 12" })}
      <div class="grid2">${field("design.strip.left", "Caption, left")}${field("design.strip.right", "Caption, right")}</div>
      ${field("design.strip.label", "Describe it for screen readers")}</div>`;
  };
  return `<div class="card"><h2>Who's writing, and to whom</h2><p class="hint">Worked out from your material. It shapes every letter.</p>
      <div class="grid2">${["person|One writer is a…|student", "people|Several are…|students", "writer|A writer describes themselves as…|a student at Northbridge", "decider|The letters ask…|the University", "org|The organisation's short name|Northbridge"].map(x => { const [k, l, ph] = x.split("|"); return `<label class="f">${l}<input type="text" data-bind="plan.context.${k}" value="${esc(c[k] || "")}" placeholder="${ph}"></label>`; }).join("")}</div>
      <p class="sample">"I am ${esc(c.writer || "…")}." · "I ask ${esc(c.decider || "…")} to:"</p></div>
    <div class="card"><h2>The one-line intro</h2>${field("brief.intro", "Shown under the headline", { area: true })}</div>
    <div class="card"><h2>Facts the letters may use</h2><p class="hint">Only ticked facts can appear in letters. Each came from your material; untick anything you can't stand behind.</p>${facts || "<p class='hint'>None proposed.</p>"}
      <div class="row"><button class="btn quiet sm" data-act="addFact">Add a fact</button></div></div>
    <div class="card"><h2>The question writers answer</h2>${field("plan.question", "Question")}
      <p class="hint">Each answer is a tick box on the page. The first one a writer ticks leads their letter with its point.</p>
      <div class="picks">${P.options.map((o, i) => item(`plan.options.${i}`, o)).join("")}</div><div class="row"><button class="btn quiet sm" data-add="plan.options">Add an answer</button></div>
      ${field("plan.plans.label", "Extra tick box under the question (optional)", { placeholder: "I've already made plans for the April break" })}</div>
    <div class="card"><h2>"Any of these apply?"</h2><p class="hint">Optional boxes about who the writer is. Each adds a short personal paragraph.</p>
      <div class="picks">${P.identities.map((o, i) => item(`plan.identities.${i}`, o)).join("") || "<p class='hint'>None suggested.</p>"}</div><div class="row"><button class="btn quiet sm" data-add="plan.identities">Add a box</button></div></div>
    <div class="card"><h2>"Make it more personal" fields</h2><p class="hint">Optional fields writers can fill in, suggested for this campaign. They change how writers describe themselves in the letter and sign-off.</p>
      <div class="picks">${(P.fields || []).map(fieldPane).join("") || "<p class='hint'>None suggested.</p>"}</div></div>
    ${stripPane()}
    <div class="card"><h2>Points every letter makes</h2><div class="picks">${P.extra.map((o, i) => item(`plan.extra.${i}`, o, { every: true })).join("")}</div><div class="row"><button class="btn quiet sm" data-add="plan.extra">Add a point</button></div></div>
    <div class="card"><h2>What the letters ask for</h2><p class="hint">The first one is in every letter; the others appear in some.</p>
      <div class="picks">${P.asks.map((a, i) => `<div class="pick col">${keepBox(`plan.asks.${i}`, a)}<input type="text" data-bind="plan.asks.${i}.text" value="${esc(a.text)}"></div>`).join("")}</div>
      <div class="row"><button class="btn quiet sm" data-add="plan.asks">Add an ask</button></div>
      ${field("brief.keyword", "Subject keyword", { hint: "Every email subject will contain this, so one inbox rule can count letters." })}</div>
    <div class="card inset">${P.approved ? status("ok", "Approved. If you change something here later, rewrite the letters in step 5.") : `<p>Happy with this? Nothing is written until you approve it.</p><div class="row"><button class="btn" data-act="approvePlan">Approve the set-up</button></div>`}</div>`;
}

function acceptPlan(v) {
  S.plan = { question: v.question, options: v.options, identities: v.identities, plans: v.plans, extra: v.extra, asks: v.asks,
    context: v.context, fields: v.fields, stripSuggested: !!v.strip, approved: false };
  S.facts = v.facts;
  S.brief.intro = v.intro || S.brief.intro;
  if (!S.brief.keyword) S.brief.keyword = v.keyword;
  if (v.strip && !S.design.strip.cells) S.design.strip = v.strip;
  S.gen = { frame: null, args: {}, phrasing: null };
}

function takeFindings(d) {
  S.review.findings = (d.findings || []).filter(x => x && x.quote && x.quote !== x.replacement).map(x => ({ quote: String(x.quote), problem: String(x.problem || ""), replacement: String(x.replacement == null ? "" : x.replacement), state: "open" }));
  S.review.pasted = true;
}

function checksCard(res) {
  return `<div class="card"><h2>Automatic checks</h2>${res.sections.map(s => status(s.ok ? "ok" : "bad", `${s.name}: ${s.detail}`, s.problems.slice(0, 8))).join("")}
    ${(res.warnings || []).filter(w => !/subject_keyword/.test(w)).map(w => status("warn", w.split("\n")[0], w.split("\n").slice(1).map(x => x.trim()).filter(Boolean))).join("")}</div>`;
}

function acctStatus() {
  const a = S.brief.account;
  if (!a) return "";
  if (!ACCOUNT_RE.test(a)) return status("bad", "GitHub names can only use letters, numbers and single hyphens, up to 39 characters, with no spaces.");
  return `<p class="hint">Your page will be at <b>${esc(pagesUrl(a).replace(/\/$/, ""))}</b></p>`;
}

/* ===================== After-render hooks ===================== */
const AFTER = {
  look() { refreshDesign(); },
  async check() {
    // Some browsers ship a small built-in AI model. Where there is one, offer the second opinion here.
    const box = $("#builtin-ai");
    if (!box || typeof window.LanguageModel === "undefined") return;
    try {
      const a = await window.LanguageModel.availability();
      if (a === "unavailable") return;
      box.innerHTML = `<div class="card inset"><h3>Or check it right here</h3><p class="hint">This browser has a built-in AI model. It's smaller than Claude or ChatGPT, so treat its suggestions with care.${a !== "available" ? " The first run downloads the model, which can take a few minutes." : ""}</p><div class="row"><button class="btn sm" data-act="builtinReview">Check with this browser's AI</button></div><div id="builtin-log"></div></div>`;
    } catch (_) {}
  },
  async publish() {
    const token = sessionStorage.getItem("gh_token");
    if (!token) {
      try { const c = await (await fetch("/api/config")).json(); if (!c.githubSignIn) $("#gh-area").innerHTML = status("warn", "GitHub sign-in isn't switched on for this builder yet. Use Download instead."); } catch (_) {}
      return;
    }
    try {
      const login = await whoAmI(token);
      const match = login.toLowerCase() === S.brief.account.toLowerCase();
      $("#gh-area").innerHTML = (match ? status("ok", `Signed in as ${login}.`) : status("warn", `You're signed in as ${login}, not ${S.brief.account}.`, [], `<p>Publishing now would put the page at ${esc(pagesUrl(login))}. Sign out of GitHub in this browser, then sign in again as ${esc(S.brief.account)}.</p>`))
        + `<div class="row"><button class="btn" data-act="publish"${match ? "" : " disabled"}>Publish to ${esc(pagesUrl(login))}</button><a class="btn quiet sm" href="/api/auth/start">Use a different account</a></div>`;
    } catch (e) { sessionStorage.removeItem("gh_token"); $("#gh-area").innerHTML = status("warn", e.message) + `<a class="btn" href="/api/auth/start">Sign in with GitHub</a>`; }
  },
};

/* ===================== Events ===================== */
function onBind(el) {
  const p = el.dataset.bind;
  let v = el.type === "checkbox" ? el.checked : el.dataset.lines !== undefined ? lines(el.value) : el.value;
  if (el.type === "radio") { if (!el.checked) return; v = el.value; }
  if (p === "brief.account") { v = v.trim(); S.brief.accountMade = false; }
  setPath(S, p, v);
  // Keep ids in step with labels until the wording has been written
  const m = p.match(/^plan\.(options|identities|extra)\.(\d+)\.label$/);
  if (m && !S.gen.frame && !Object.keys(S.gen.args).length) {
    const list = S.plan[m[1]], it = list[Number(m[2])], all = [...S.plan.options, ...S.plan.identities, ...S.plan.extra];
    let base = slugId(v).split("-").filter(w => !/^(a|an|the|to|or|and|i|my|when|for|of|in|on|at|is|it|s|t)$/.test(w)).slice(0, 3).join("-") || "item", k = base, n = 2;
    while (all.some(x => x !== it && x.id === k)) k = base + "-" + n++;
    it.id = k;
  }
  if (p === "brief.account") { $("#acct-status").innerHTML = acctStatus(); const b = document.querySelector('[data-act="checkAccount"]'); if (b) b.disabled = !ACCOUNT_RE.test(v); $("#acct-check").innerHTML = ""; }
  if (S.step === stepOf("people") && /^(recipients|brief\.inbox)/.test(p)) refreshPreview();
  if (S.step === stepOf("plan") && /^plan\.context\./.test(p)) { const smp = $(".sample"); if (smp) smp.textContent = `"I am ${S.plan.context.writer || "…"}." · "I ask ${S.plan.context.decider || "…"} to:"`; }
  if (S.step === stepOf("plan") && /^design\.strip\.cells$/.test(p)) { clearTimeout(onBind.t); onBind.t = setTimeout(() => { const y = scrollY; render(); scrollTo(0, y); }, 600); }
  if (p === "design.palette") S.design.custom = "";
  if (S.step === stepOf("look") && /^design\./.test(p)) { if (p === "design.custom" || p === "design.palette" || p === "design.font") { const y = scrollY; render(); scrollTo(0, y); } else refreshDesign(); }
  if (/^review\.readThrough$/.test(p)) render();
  save();
  refreshNext();
}
// Re-draw the design preview without rebuilding the controls
function refreshDesign() {
  clearTimeout(refreshDesign.t);
  refreshDesign.t = setTimeout(() => {
    const { raw } = assemble(S);
    const res = runChecks(raw, null, { seeds: 1 });
    if ($("#pv") && res.html) { const y = $("#pv").contentWindow ? 0 : 0; $("#pv").srcdoc = res.html; void y; }
    drawPreview(raw).then(b => { if (b && $("#og")) { const old = $("#og").src; $("#og").src = URL.createObjectURL(b); if (old.startsWith("blob:")) URL.revokeObjectURL(old); } });
  }, 120);
}
// Re-draw just the recipients preview, keeping focus in the field being typed in
function refreshPreview() {
  clearTimeout(refreshPreview.t);
  refreshPreview.t = setTimeout(() => {
    const tmp = document.createElement("div"); tmp.innerHTML = VIEWS.people();
    const next = tmp.querySelector(".preview-side"), cur = $(".preview-side");
    if (next && cur) cur.replaceWith(next);
  }, 150);
}
function refreshNext() {
  const btn = document.querySelector(`.nav [data-go="${S.step + 1}"]`);
  if (btn) { const ok = STEPS[S.step].done(); btn.disabled = !ok; const why = btn.previousElementSibling; if (why && why.classList.contains("hint")) why.hidden = ok; }
  renderNav();
}

let pasteTimer;
function onPaste(el) {
  const key = el.dataset.paste;
  S.pastes[key] = el.value; save();
  clearTimeout(pasteTimer);
  pasteTimer = setTimeout(() => {
    const out = $(`[data-result="${key}"]`);
    if (!el.value.trim()) { out.innerHTML = ""; return; }
    const r = readReply(el.value);
    if (r.error) { out.innerHTML = status("bad", r.error, [], `<div class="row" style="margin-top:8px"><button class="btn sm" data-copy-fix="${key}" data-problems="${esc(JSON.stringify([r.error + (r.detail ? " (" + r.detail + ")" : "")]))}">Copy a fix-up message</button><span class="hint">Paste it into the same chat, then paste the new reply here.</span></div>`); return; }
    const res = HANDLERS[key](r.data);
    if (res.problems.length) { out.innerHTML = status("bad", "Nearly. The reply has some gaps:", res.problems.slice(0, 10), `<div class="row" style="margin-top:8px"><button class="btn sm" data-copy-fix="${key}" data-problems="${esc(JSON.stringify(res.problems))}">Copy a fix-up message</button><span class="hint">Paste it into the same chat, then paste the new reply here.</span></div>`); return; }
    if (key === "write") {
      // Each reply (or continuation) is merged in; clear the box ready for the next one
      S.pastes.write = ""; save(); render();
      const missing = res.missing || [];
      toast(missing.length ? "Got part of it. Copy the continue message for the rest." : "All written");
      if (missing.length) setTimeout(() => $('[data-round="write"]').scrollIntoView({ behavior: "smooth" }), 60);
      return;
    }
    save(); render();
    if (key === "plan") { setTimeout(() => { const c = document.querySelectorAll(".card")[0]; c && c.scrollIntoView({ behavior: "smooth" }); }, 60); toast("Proposal in. Have a look."); }
    else toast("Got it");
  }, 350);
}

async function addMaterial(name, text) {
  const m = S.material;
  m.sources.push({ name, chars: text.length });
  m.text = (m.text + "\n\n" + text + "\n").slice(-400000);
  const d = digest(m.text);
  const old = new Map(m.points.map(p => [p.text, p]));
  const own = m.points.filter(p => p.own);
  m.points = [...d.points.map(x => old.get(x.text) || x), ...own];
  m.phrases = d.phrases; m.dates = d.dates; m.emails = d.emails;
  render();
  toast(`Read ${name}`);
}

const ACTIONS = {
  async checkAccount() {
    const a = S.brief.account.trim(), out = $("#acct-check");
    out.innerHTML = `<p class="hint">Checking GitHub…</p>`;
    try {
      const r = await fetch("https://api.github.com/users/" + encodeURIComponent(a), { headers: { accept: "application/vnd.github+json" } });
      if (r.status === 404) { S.brief.accountMade = false; out.innerHTML = status("bad", `GitHub has no account called ${esc(a)} yet.`, [], "<p>Finish creating it (the guide shows how), check the spelling, then try again. New accounts can take a minute to appear.</p>"); }
      else if (r.ok) { const u = await r.json(); S.brief.accountMade = true; S.brief.accountChecked = u.login.toLowerCase(); S.brief.account = u.login; out.innerHTML = status("ok", `Found ${esc(u.login)} on GitHub.`); }
      else if (r.status === 403 || r.status === 429) { out.innerHTML = status("warn", "GitHub is limiting checks from this network right now. Wait a few minutes and try again."); return; }
      else throw new Error(String(r.status));
    } catch (_) { out.innerHTML = status("warn", "Couldn't reach GitHub to check. Are you online?"); return; }
    save(); refreshNext();
  },
  async addText() { const t = $("#pasteText").value.trim(); if (t) await addMaterial("pasted text", t); },
  addPoint() { const t = $("#ownPoint").value.trim(); if (t) { S.material.points.push({ text: t, keep: true, own: true }); render(); } },
  emailsToPeople() {
    const have = new Set(S.recipients.people.flatMap(p => [p.to, p.cc]));
    S.material.emails.filter(e => !have.has(e)).forEach(e => S.recipients.people.push(newPerson({ to: e, to_status: "guessed", groups: [S.recipients.groups[0].id] })));
    render(); toast("Added. Fill in their names and roles.");
  },
  addGroup() { const g = S.recipients.groups; let n = g.length + 1; while (g.some(x => x.id === "g" + n)) n++; g.push({ id: "g" + n, label: "" }); render(); },
  removeGroup(el) {
    const g = S.recipients.groups, [gone] = g.splice(Number(el.dataset.i), 1);
    S.recipients.people.forEach(p => { if (p.groups[0] === gone.id) p.groups = [g[0].id]; });
    (S.recipients.choices || []).forEach(c => { c.groups = c.groups.filter(x => x !== gone.id); });
    render();
  },
  customChoices() { S.recipients.choices = recipientChoices(S.recipients).map(c => ({ label: c.label, groups: [...c.groups] })); render(); },
  addChoice() { S.recipients.choices.push({ label: "", groups: S.recipients.groups.map(g => g.id) }); render(); },
  removeChoice(el) { S.recipients.choices.splice(Number(el.dataset.i), 1); render(); },
  resetChoices() { S.recipients.choices = []; render(); },
  addPerson(el) { S.recipients.people.push(newPerson({ groups: [el.dataset.g] })); render(); const ins = document.querySelectorAll('.person input[aria-label="Name"]'); const last = [...ins].filter(x => x.closest(".list").querySelector(`[data-g="${el.dataset.g}"]`)).pop(); last && last.focus(); },
  showImport(el) { const box = $(`[data-import="${el.dataset.g}"]`); box.hidden = !box.hidden; if (!box.hidden) box.querySelector("textarea").focus(); },
  importPeople(el) {
    const g = el.dataset.g, ta = $(`[data-import="${g}"] textarea`);
    const groups = S.recipients.groups.map(x => x.id === g ? x : { ...x, id: "__" + x.id });   // anything unlisted goes in this list
    const add = parseRecipients(ta.value, [S.recipients.groups.find(x => x.id === g), ...S.recipients.groups.filter(x => x.id !== g)]);
    if (!add.length) { toast("No email addresses found in that"); return; }
    S.recipients.people.push(...add); render(); toast(`Added ${add.length} ${add.length === 1 ? "person" : "people"}`);
  },
  addFact() { S.facts.push({ claim: "", source: "", include: true }); render(); },
  approvePlan() {
    const pl = activePlan(S.plan), c = ctxOf(S), problems = [];
    if (!S.plan.context || !S.plan.context.people || !S.plan.context.decider) problems.push("Fill in who's writing and who the letters ask.");
    if (!pl.question) problems.push("Add the question.");
    if (pl.options.length < 2) problems.push("Keep at least two answers.");
    if (!pl.extra.some(x => x.every)) problems.push("Keep at least one point that every letter makes.");
    if (!pl.asks.length) problems.push("Keep at least one ask.");
    if (problems.length) { toast(problems[0]); return; }
    S.plan.approved = true; render(); toast("Approved"); void c;
  },
  phone() { $("#pf").classList.add("phone"); },
  desktop() { $("#pf").classList.remove("phone"); },
  async builtinReview() {
    const log = $("#builtin-log"); log.innerHTML = `<p class="hint">Starting the browser's AI…</p>`;
    try {
      const { raw } = assemble(S);
      const all = contentForReview(raw).split("\n"), batches = [];
      for (let i = 0; i < all.length; i += 35) batches.push(all.slice(i, i + 35).join("\n"));
      const session = await window.LanguageModel.create({ monitor(m) { m.addEventListener("downloadprogress", e => { log.innerHTML = `<p class="hint">Downloading the model: ${Math.round(e.loaded * 100)}%</p>`; }); } });
      const found = [];
      for (let i = 0; i < batches.length; i++) {
        log.innerHTML = `<p class="hint">Checking part ${i + 1} of ${batches.length}…</p>`;
        const out = await (await session.clone()).prompt(reviewPrompt(S, batches[i]));
        const r = readReply(out);
        if (!r.error && Array.isArray(r.data.findings)) found.push(...r.data.findings);
      }
      takeFindings({ findings: found }); render(); toast(found.length ? `${found.length} suggestion${found.length === 1 ? "" : "s"}` : "No problems found");
    } catch (e) { log.innerHTML = status("warn", "The browser's AI couldn't run this check. Use the copy-and-paste version instead."); }
  },
  async download() {
    const { raw, ledger } = assemble(S);
    const res = runChecks(raw, ledger);
    if (!res.ok) { toast("Fix the problems first"); return; }
    const img = await drawPreview(raw);
    const z = await zip([{ name: "index.html", data: res.html }, { name: "og-image.png", data: img }, { name: "campaign.yaml", data: toYaml(raw) }, { name: "ledger.yaml", data: toYaml(ledger) }]);
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(z), download: `${raw.slug}.zip` }); a.click();
  },
  async publish() {
    const token = sessionStorage.getItem("gh_token");
    const { raw, ledger } = assemble(S);
    const res = runChecks(raw, ledger);
    if (!res.ok) { toast("Fix the problems first"); return; }
    const log = $("#pub-log"); log.innerHTML = "";
    const say = (t) => { log.insertAdjacentHTML("beforeend", `<p class="hint">${esc(t)}</p>`); };
    try {
      const img = await drawPreview(raw);
      const out = await publishToGitHub(token, { html: res.html, image: img, title: raw.title }, say);
      say("GitHub is building the page. This usually takes a minute or two…");
      const live = await waitUntilLive(token, out.login, out.repo, () => {});
      S.published = { url: out.url, at: new Date().toISOString() }; save(); renderNav();
      log.insertAdjacentHTML("beforeend", status(live ? "ok" : "warn", live ? "It's live." : "Uploaded. GitHub is still building it; try the link in a few minutes.", [], `<p><a href="${esc(out.url)}" target="_blank" rel="noopener">${esc(out.url)}</a></p>`));
    } catch (e) { log.insertAdjacentHTML("beforeend", status("bad", e.message)); }
  },
  backup() {
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([JSON.stringify(S, null, 1)], { type: "application/json" })), download: `${(S.brief.account || "campaign").toLowerCase()}-backup.json` }); a.click();
  },
  restore() {
    const inp = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
    inp.onchange = async () => { try { S = Object.assign(fresh(), JSON.parse(await inp.files[0].text())); render(); toast("Backup opened"); } catch (_) { toast("That isn't a backup file from this builder"); } };
    inp.click();
  },
  reset() { if (confirm("Start again? This clears this campaign from this browser. Download a backup first if you might want it.")) { const profile = S.profile; S = fresh(); S.profile = profile; render(); } },
};

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.bind !== undefined && t.type !== "radio" && t.type !== "checkbox") onBind(t);
  else if (t.dataset.paste) onPaste(t);
  else if (t.dataset.fieldopts !== undefined) {
    const f = S.plan.fields[Number(t.dataset.fieldopts)];
    f.options = lines(t.value).map(l => { const [label, phrase] = l.split("|").map(x => x.trim()); return { label, phrase: (phrase || label).toLowerCase() }; });
    save();
  }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.bind !== undefined && (t.type === "radio" || t.type === "checkbox" || t.tagName === "SELECT")) onBind(t);
  if (t.dataset.group) { S.recipients.people[Number(t.dataset.group)].groups = [t.value]; save(); render(); }
  if (t.dataset.choice !== undefined) { const c = S.recipients.choices[Number(t.dataset.choice)]; c.groups = t.checked ? [...new Set([...c.groups, t.value])] : c.groups.filter(x => x !== t.value); save(); refreshPreview(); }
  if (t.dataset.pv !== undefined) { S._previewChoice = Number(t.dataset.pv); refreshPreview(); }
  if (t.id === "files") [...t.files].reduce((p, f) => p.then(() => fileToText(f).then(txt => addMaterial(f.name, txt)).catch(err => { $("#mat-status").innerHTML = status("bad", err.message); })), Promise.resolve());
  if (t.dataset.csv && t.files[0]) t.files[0].text().then(txt => { const box = $(`[data-import="${t.dataset.csv}"]`); box.querySelector("textarea").value = txt; ACTIONS.importPeople({ dataset: { g: t.dataset.csv } }); });
});
document.addEventListener("focusout", (e) => {
  const t = e.target;
  if (t.dataset && t.dataset.edit) { setPath(S, t.dataset.edit, t.textContent.trim()); save(); }
  if (t.dataset && t.dataset.bind && /people\.\d+\.(to|cc)$/.test(t.dataset.bind)) { const y = scrollY; render(); scrollTo(0, y); }
  if (t.dataset && t.dataset.fieldopts !== undefined) render();
});
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-go],[data-act],[data-copy-prompt],[data-copy-fix],[data-remove],[data-add],[data-guide],[data-fix],[data-skip],[data-status]");
  if (!t) return;
  if (t.dataset.go !== undefined) { e.preventDefault(); go(Number(t.dataset.go)); }
  else if (t.dataset.act) ACTIONS[t.dataset.act] && ACTIONS[t.dataset.act](t);
  else if (t.dataset.copyPrompt) copy(PROMPTS[t.dataset.copyPrompt](), "Prompt copied. Paste it into Claude or ChatGPT.");
  else if (t.dataset.copyFix) copy(fixPrompt(JSON.parse(t.dataset.problems)), "Fix-up message copied");
  else if (t.dataset.remove) { const p = t.dataset.remove.split("."); const i = Number(p.pop()); getPath(S, p.join(".")).splice(i, 1); const y = scrollY; render(); scrollTo(0, y); }
  else if (t.dataset.add) { getPath(S, t.dataset.add).push(t.dataset.add === "plan.asks" ? { text: "", keep: true } : { id: "new-" + Date.now().toString(36), label: "", point: "", keep: true, every: t.dataset.add === "plan.extra" }); render(); }
  else if (t.dataset.guide) openGuide(t.dataset.guide);
  else if (t.dataset.status) { const [i, k] = t.dataset.status.split("."); S.recipients.people[Number(i)][k + "_status"] = t.dataset.v; save(); const y = scrollY; render(); scrollTo(0, y); }
  else if (t.dataset.fix !== undefined) { const f = S.review.findings[Number(t.dataset.fix)]; const n = applyFix(S, f.quote, f.replacement); f.state = n ? "applied" : "missing"; render(); toast(n ? `Fixed in ${n} place${n === 1 ? "" : "s"}` : "Couldn't find that text; edit it by hand"); }
  else if (t.dataset.skip !== undefined) { S.review.findings[Number(t.dataset.skip)].state = "kept"; render(); }
});

// Material drag and drop
document.addEventListener("dragover", (e) => { const d = e.target.closest && e.target.closest("#drop"); if (d) { e.preventDefault(); d.classList.add("over"); } });
document.addEventListener("dragleave", (e) => { const d = e.target.closest && e.target.closest("#drop"); if (d) d.classList.remove("over"); });
document.addEventListener("drop", (e) => {
  const d = e.target.closest && e.target.closest("#drop"); if (!d) return;
  e.preventDefault(); d.classList.remove("over");
  [...e.dataTransfer.files].reduce((p, f) => p.then(() => fileToText(f).then(txt => addMaterial(f.name, txt)).catch(err => { $("#mat-status").innerHTML = status("bad", err.message); })), Promise.resolve());
});

/* ===================== Guide pop-up ===================== */
function openGuide(name) {
  const g = GUIDES[name]; let i = 0;
  const dlg = $("#guide");
  const acct = S.brief.account || "YourCampaign";
  const fill = (t) => t.replace(/\{account\}/g, esc(acct.toLowerCase())).replace(/\{Account\}/g, esc(acct));
  const draw = () => {
    const st = g.steps[i];
    dlg.innerHTML = `<div class="guide-in"><div class="guide-head"><h2>${g.title}</h2><button class="btn quiet sm" data-close>Close</button></div>
      <div class="guide-body"><span class="eyebrow">Step ${i + 1} of ${g.steps.length}</span><h3>${st.title}</h3><p class="guide-text">${fill(st.text)}</p>
        ${st.img ? `<div class="guide-shot"><img src="${st.img}" alt="${esc(st.title)}" onerror="this.parentNode.hidden=true"></div>` : ""}</div>
      <div class="guide-foot"><button class="btn quiet" data-prev${i ? "" : " disabled"}>Back</button><div class="dots">${g.steps.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("")}</div>
        ${i < g.steps.length - 1 ? `<button class="btn" data-next>Next</button>` : `<button class="btn" data-close>Done</button>`}</div></div>`;
  };
  dlg.onclick = (e) => {
    if (e.target === dlg || e.target.closest("[data-close]")) dlg.close();
    else if (e.target.closest("[data-next]")) { i++; draw(); }
    else if (e.target.closest("[data-prev]")) { i--; draw(); }
  };
  draw(); dlg.showModal();
}

/* ===================== Start ===================== */
(function init() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("gh_token")) { sessionStorage.setItem("gh_token", h.get("gh_token")); S.step = stepOf("publish"); }
  if (h.get("auth_error")) { S.step = stepOf("publish"); setTimeout(() => toast(h.get("auth_error")), 300); }
  if (h.has("gh_token") || h.has("auth_error")) history.replaceState(null, "", location.pathname);
  render();
  if (localStorage.getItem(KEY)) { savedAt = Date.now(); showSaved(); }
})();
