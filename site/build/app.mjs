// The campaign builder. Everything is saved in this browser (localStorage) on every change, so
// people can close the tab and pick up where they left off. Nothing leaves the browser until they
// copy a prompt into their own AI, or publish to their own GitHub account.
import { recipientChoices, readReply, noProto, takePlan, takeWriting, writingMissing, parseRecipients, newPerson, planArgs, activePlan, ctxOf,
  assemble, contentForReview, applyFix, PALETTES, pagesUrl, slugId, toYaml, parseStrip, greetingsFor } from "./assemble.mjs";
import { planPrompt, writePrompt, continuePrompt, reviewPrompt, fixPrompt, designPrompt, PROMPT_LIMIT } from "./prompts.mjs";
import { takeVisual } from "./visual.mjs";
import { fileToText, digest } from "./extract.mjs";
import { runChecks } from "./checks.mjs";
import { FONTS, themeOf, runtimeData } from "../engine/core.mjs";
import { countVersions, bigNumber } from "../engine/compose.mjs";
import { drawPreview, zip, publishToGitHub, waitUntilLive, whoAmI } from "./publish.mjs";
import { GUIDES } from "./guide.mjs";

/* ===================== State, saved on every change ===================== */
const KEY = "campaign-builder-v1";
const fresh = () => ({
  v: 3, step: 0,
  profile: { groupName: "" },
  brief: { title: "", account: "", accountMade: false, accountChecked: "", notes: "", tone: "Firm, reasonable and personal.", doNotMention: [], inbox: "", intro: "" },
  material: { sources: [], text: "", points: [], phrases: [], dates: [], emails: [] },
  facts: [],
  recipients: { groups: [{ id: "g1", label: "Key decision-makers" }], choices: [], people: [] },
  plan: null,
  gen: { frame: null, args: {}, phrasing: null },
  pastes: {},
  review: { findings: [], pasted: false, readThrough: false },
  design: { palette: "Cobalt", custom: "", font: "poster", uppercase: "as", band: "solid", corners: "square", hideStrip: false, strip: { cells: "", left: "", right: "", label: "" }, visual: null, visualIdea: "", visualChange: "", hideVisual: false },
  published: null,
});
let S;
// The example's replies are pasted in parts; while that runs, half-read results aren't shown
let exampleBusy = false, exampleLoading = false;
// Every way of loading saved work (this browser, or a backup file) goes through here
function hydrate(obj) {
  if (obj != null && (typeof obj !== "object" || Array.isArray(obj))) throw new Error("not a builder file");
  obj = noProto(obj);
  const base = fresh(), st = Object.assign(base, obj || {});
  // Each part gets any settings added since it was saved
  for (const k of ["profile", "brief", "material", "recipients", "review", "design"]) st[k] = Object.assign(fresh()[k], obj && typeof obj[k] === "object" && !Array.isArray(obj[k]) ? obj[k] : {});
  st.design.strip = Object.assign(fresh().design.strip, st.design.strip || {});
  if (!Array.isArray(st.recipients.choices)) st.recipients.choices = [];
  if (!Array.isArray(st.recipients.people)) st.recipients.people = [];
  if (!Array.isArray(st.recipients.groups) || !st.recipients.groups.length) st.recipients.groups = fresh().recipients.groups;
  // List ids go into the page's markup: anything but g1, g2… is renamed, and people and choices follow
  const rename = new Map();
  st.recipients.groups = st.recipients.groups.filter(g => g && typeof g === "object").map((g, i) => {
    const id = /^g\d{1,4}$/.test(g.id) ? g.id : "g" + (100 + i);
    rename.set(g.id, id); return { id, label: typeof g.label === "string" ? g.label : "" };
  });
  if (!st.recipients.groups.length) st.recipients.groups = fresh().recipients.groups;
  const ids = new Set(st.recipients.groups.map(g => g.id)), fix = (l) => (Array.isArray(l) ? l : []).map(id => rename.get(id) || id).filter(id => ids.has(id));
  st.recipients.people = st.recipients.people.filter(p => p && typeof p === "object").map(p => { const g = fix(p.groups); return { ...p, groups: g.length ? g : [st.recipients.groups[0].id] }; });
  st.recipients.choices = st.recipients.choices.filter(c => c && typeof c === "object").map(c => ({ label: typeof c.label === "string" ? c.label : "", groups: fix(c.groups) })).filter(c => c.groups.length);
  if (st.design.visual && typeof st.design.visual === "object") st.design.visual.removed = Math.max(0, Number(st.design.visual.removed) || 0);
  if (!Array.isArray(st.facts)) st.facts = [];
  if (!st.gen || typeof st.gen !== "object") st.gen = fresh().gen;
  for (const k of ["brief", "profile"]) for (const [f, v] of Object.entries(st[k])) if (v != null && typeof v === "object" && !Array.isArray(v)) st[k][f] = "";
  // Moments of this visit (a pending reply, a preview toggle) aren't part of the campaign
  for (const k of Object.keys(st)) if (k.startsWith("_")) delete st[k];
  migrateForm(st);
  // Saved under the old 8-step layout: move to the matching step of the 6-step one
  if ((st.v || 1) < 3) { st.step = { 0: 0, 1: 1, 2: 2, 3: 4, 4: 3, 5: 3, 6: 5, 7: 5 }[st.step] ?? 0; st.v = 3; }
  if (st.plan && !st.plan.ok) st.plan.ok = st.plan.approved ? { who: true, facts: true, form: true, strip: true, points: true, asks: true } : {};
  st.step = Math.max(0, Math.min(5, Number.isInteger(st.step) ? st.step : 0));
  // The account name goes into links and messages: only GitHub-valid names are kept
  if (st.brief.account && !/^[a-z\d-]{1,39}$/i.test(st.brief.account)) { st.brief.account = ""; st.brief.accountMade = false; }
  return st;
}
try { S = hydrate(JSON.parse(localStorage.getItem(KEY) || "null")); } catch (_) { S = fresh(); }
// Campaigns saved before the AI designed the form had fixed tick boxes and "about you" fields.
// Convert them to designed fields, keeping any wording already written.
function migrateForm(st) {
  const P = st.plan, G = st.gen || (st.gen = {});
  if (!P || P.formV === 2) return;
  const fields = [], fr = G.frame || {};
  G.fields = G.fields || {};
  if ((P.identities || []).length) {
    fields.push({ id: "any-of-these", label: "Any of these apply?", kind: "checks", effect: "paragraph", who: "", place: "more", prefix: "", placeholder: "", example: "", keep: true,
      options: P.identities.map(i => ({ id: i.id, label: i.label, point: i.point || "", phrase: "", keep: i.keep })).filter(o => o.keep !== false) });
    G.fields["any-of-these"] = Object.assign({}, fr.identities || {});
  }
  if (P.plans && P.plans.label) {
    fields.push({ id: "plans", label: P.plans.label, kind: "checks", effect: "paragraph", who: "", place: "main", prefix: "", placeholder: "", example: "", keep: true,
      options: [{ id: "yes", label: "Yes", point: P.plans.label, phrase: "" }] });
    if ((fr.plans_lines || []).length) G.fields.plans = { yes: fr.plans_lines };
  }
  (P.fields || []).forEach((f, i) => {
    if (f.effect) { fields.push(f); return; }
    const base = { id: (f.label || "field").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "field-" + i, label: f.label, place: "more", prefix: f.prefix || "", placeholder: f.placeholder || "", example: "", keep: f.keep };
    const opts = (f.options || []).map(o => ({ id: String(o.label).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30), label: o.label, phrase: o.phrase || String(o.label).toLowerCase(), point: "" }));
    if (f.kind === "describe") fields.push({ ...base, kind: "choice", effect: "who", who: "describe", options: opts });
    else if (f.kind === "unit") fields.push({ ...base, kind: "choice", effect: "who", who: "unit", options: opts });
    else if (f.kind === "id") fields.push({ ...base, kind: "text", effect: "signature", who: "", options: [] });
  });
  P.fields = fields; delete P.identities; delete P.plans; P.formV = 2;
}
let saveTimer, savedAt = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(S, (k, v) => k.startsWith("_") ? undefined : v)); savedAt = Date.now(); showSaved(); }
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
// The same rule the finished page uses, so an address that looks fine here can't fail at publish
const EMAIL_RE = /^[A-Za-z0-9._+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
// Titles may carry names and file names: angle brackets are always escaped ("extra" is trusted markup)
const status = (kind, title, items = [], extra = "") => `<div class="status ${kind}"><b>${String(title).replace(/</g, "&lt;").replace(/>/g, "&gt;")}</b>${items.length ? `<ul>${items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}${extra}</div>`;
// A red asterisk marks what's needed to continue; screen readers hear "required" instead
const REQ = `<span class="req" aria-hidden="true">*</span>`;
const field = (path, label, { hint = "", type = "text", placeholder = "", area = false, linesMode = false, required = false } = {}) => {
  const v = getPath(S, path);
  const val = linesMode ? (v || []).join("\n") : (v == null ? "" : v);
  const rq = required ? ' aria-required="true"' : "";
  return `<label class="f"><span>${label}${required ? REQ : ""}</span>${hint ? `<span class="hint">${hint}</span>` : ""}${area || linesMode
    ? `<textarea data-bind="${path}"${linesMode ? " data-lines" : ""}${rq} placeholder="${esc(placeholder)}">${esc(val)}</textarea>`
    : `<input type="${type}" data-bind="${path}" value="${esc(val)}"${rq} placeholder="${esc(placeholder)}">`}</label>`;
};

function contrastRatio(a, b) {
  const lum = (h) => { const n = parseInt(h.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05);
}

/* ===================== Steps ===================== */
// Sections of "Shape the letter", approved one at a time
const SECTIONS = [
  { key: "who", title: "Who's writing, and to whom" },
  { key: "facts", title: "Facts the letters may use" },
  { key: "form", title: "The form" },
  { key: "points", title: "Points the letters make" },
  { key: "asks", title: "What the letters ask for" },
];
const sectionsLeft = () => S.plan ? SECTIONS.filter(x => !(S.plan.ok || {})[x.key]) : SECTIONS;
const planReady = () => !!(S.plan && S.plan.approved);
const writingDone = () => planReady() && !writingMissing(S).length;
// People whose addresses can't work: a malformed To or Cc, or a Cc with no To
const badPeople = () => S.recipients.people.map((p, i) => ({ p, i })).filter(({ p }) => !p.exclude && ((p.to && !EMAIL_RE.test(p.to.trim())) || (p.cc && !EMAIL_RE.test(p.cc.trim())) || (!p.to && p.cc)));
let lastCheck = null, lastPublishOk = null;
// The letters' checks, run on the Write step and again after a reload (they aren't saved)
function writeCheck() {
  const { raw, ledger } = assemble(S);
  // Recipients come later, so check the letters with a stand-in recipient; send buttons are checked at publish
  const forLetters = { ...raw, recipients: { options: [{ id: "c1", label: "Key decision-makers", groups: ["g1"], greetings: ["Dear decision-makers,"] }],
    people: [{ name: "", role: "", groups: ["g1"], to: "decision-makers@example.org", to_status: "confirmed" }] } };
  lastCheck = runChecks(forLetters, ledger);
  lastCheck.sections = lastCheck.sections.filter(x => x.name !== "Send buttons");
  lastCheck.warnings = (lastCheck.warnings || []).filter(w => !/recipient address/.test(w));
  return { raw, ledger };
}
const checkOk = () => { if (!lastCheck && writingDone()) { try { writeCheck(); } catch (_) { return false; } } return !!lastCheck && lastCheck.ok; };

const STEPS = [
  { key: "start", title: "Start", stage: "Add what you have", done: () => !!(S.brief.title && S.profile.groupName && EMAIL_RE.test(S.brief.inbox)) },
  { key: "material", title: "Your material", stage: "Add what you have", done: () => S.material.points.some(p => p.keep !== false) },
  { key: "plan", title: "Shape the letter", stage: "Shape it", done: planReady },
  { key: "write", title: "Write and check", stage: "Shape it", done: () => writingDone() && S.review.readThrough && checkOk() },
  { key: "people", title: "Recipients", stage: "Send to", done: () => S.recipients.people.some(p => p.to && !p.exclude && EMAIL_RE.test(p.to)) && !badPeople().length },
  { key: "publish", title: "Design and publish", stage: "Publish", done: () => !!S.published },
];

function renderNav() {
  let stage = "";
  const sc = $("#step-count");
  if (sc) sc.innerHTML = `<span>Step ${S.step + 1} of ${STEPS.length}</span><span class="bar-track"><span style="width:${Math.round((S.step + 1) / STEPS.length * 100)}%"></span></span>`;
  $("#steps").innerHTML = STEPS.map((st, i) => {
    const head = st.stage !== stage ? `<li class="stage">${(stage = st.stage)}</li>` : "";
    return `${head}<li><a href="#" data-go="${i}" style="--step:var(--c${i + 1})" class="${st.done() ? "done" : ""}"${i === S.step ? ' aria-current="step"' : ""}>${st.title}</a></li>`;
  }).join("")
    + (liveChanged() ? `<li class="side"><button class="linkbtn live-note" data-go="${STEPS.length - 1}">Your live page is out of date. Update it</button></li>` : "")
    + `<li class="side"><span class="hint">Your work saves in this browser as you go.</span><button class="linkbtn" data-act="backup">Download a backup file</button><button class="linkbtn quiet-link" data-act="restore">Open a backup file</button><button class="linkbtn quiet-link" data-act="reset">Start again</button></li>`;
}
// Text boxes grow to show everything in them (paste boxes keep their own scroll)
function fitBox(ta) { if (ta.classList.contains("paste") || !ta.value || !ta.offsetParent) return; ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, 640) + "px"; }
function fitAll() { document.querySelectorAll("#panel textarea").forEach(fitBox); }
document.addEventListener("toggle", (e) => { if (e.target.open) e.target.querySelectorAll("textarea").forEach(fitBox); }, true);
let fitT; addEventListener("resize", () => { clearTimeout(fitT); fitT = setTimeout(fitAll, 150); });
function render() {
  renderNav();
  const st = STEPS[S.step];
  document.documentElement.style.setProperty("--step", `var(--c${S.step + 1})`);
  $("#panel").innerHTML = (S.example ? `<div class="example-bar"><span>You're trying the example campaign. Some steps are already filled in.</span><button class="linkbtn" data-act="leaveExample">Start your own</button></div>` : "")
    + (exampleBusy ? `<div class="card example-loading" role="status"><p>Reading the example reply…</p></div>` : "") + VIEWS[st.key]()
    + `<div class="mob-tools"><span class="hint">Your work saves in this browser as you go.</span><button class="linkbtn" data-act="backup">Download a backup file</button><button class="linkbtn quiet-link" data-act="restore">Open a backup file</button><button class="linkbtn quiet-link" data-act="reset">Start again</button></div>`;
  $("#panel").classList.toggle("example-busy", exampleBusy);
  AFTER[st.key] && AFTER[st.key]();
  fitAll();
  const cur = document.querySelector('.steps [aria-current="step"]');
  if (cur && window.innerWidth < 860) cur.scrollIntoView({ inline: "center", block: "nearest" });
  save();
}
function go(i) {
  // Only let people move forward once the steps before are done
  const firstOpen = STEPS.findIndex(st => !st.done());
  let blocked = false;
  if (i > S.step && firstOpen !== -1 && i > firstOpen) { i = firstOpen; blocked = true; }
  const from = S.step;
  S.step = Math.max(0, Math.min(STEPS.length - 1, i)); render();
  if (S.step !== from && !go.fromHistory) history.pushState({ step: S.step }, "", "#" + STEPS[S.step].key);
  if (blocked) showMissing(); else window.scrollTo({ top: 0, behavior: "smooth" });
}
window.addEventListener("hashchange", () => { const k = STEPS.findIndex(x => "#" + x.key === location.hash); if (k >= 0 && k !== S.step) { go.fromHistory = true; try { go(k); } finally { go.fromHistory = false; } } });
window.addEventListener("popstate", (e) => { const st = e.state && Number.isInteger(e.state.step) ? e.state.step : 0; go.fromHistory = true; try { go(st); } finally { go.fromHistory = false; } });
// What still needs doing on the current step: [message, selectors to try in order]
// The GitHub account only has to exist by the time the page is published
const acctMade = () => !!(S.brief.accountMade && S.brief.accountChecked === S.brief.account.toLowerCase());
const acctCheckHtml = () => `<div class="row"><button class="btn${STEPS[S.step].key === "start" ? " quiet" : ""}" data-guide="github">Show me how to make it (5 min)</button>
  <button class="btn quiet" data-act="checkAccount"${ACCOUNT_RE.test(S.brief.account) ? "" : " disabled"}>I've made it: check on GitHub</button></div>
  <div id="acct-check" aria-live="polite">${acctMade() ? status("ok", `Found ${esc(S.brief.account)} on GitHub.`) : ""}</div>`;
function missingHere() {
  const b = S.brief, key = STEPS[S.step].key;
  if (key === "start") {
    if (!b.title) return ["Give the campaign a name", ['[data-bind="brief.title"]']];
    if (!S.profile.groupName) return ["Add your group's name", ['[data-bind="profile.groupName"]']];
    if (!EMAIL_RE.test(b.inbox)) return ["Add an email inbox for the copies", ['[data-bind="brief.inbox"]']];
    return ["", []];
  }
  if (key === "material") return ["Drop in a file or paste some text", ["#drop"]];
  if (key === "plan") {
    if (!S.plan) return ["Copy the prompt and paste the reply here", ['[data-round="plan"]']];
    const left = sectionsLeft();
    return [left.length ? `Approve "${left[0].title}"` : "Approve each section", left.length ? ["#sec-" + left[0].key] : [".plan-sec"]];
  }
  if (key === "write") {
    if (!writingDone()) return ["Copy the prompt and paste the reply here", ['[data-round="write"]']];
    if (lastCheck && !lastCheck.ok) return ["Fix the failed checks", [".status.bad", ".fix-row"]];
    return ["Tick that you've read the letters", ['[data-bind="review.readThrough"]']];
  }
  if (key === "people") {
    const bad = badPeople()[0];
    if (bad) { const which = bad.p.to && !EMAIL_RE.test(bad.p.to.trim()) || !bad.p.to ? "to" : "cc"; return [`Fix the ${which === "to" ? "To" : "Cc"} address for ${bad.p.name || "this person"}${!bad.p.to ? " (a Cc needs a To)" : ""}`, [`[data-bind="recipients.people.${bad.i}.${which}"]`]]; }
    return ["Add at least one person with an email address", ['.person input[aria-label="To address"]', '[data-act="addPerson"]']];
  }
  return null;
}
function showMissing() {
  const m = missingHere();
  if (!m) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  toast(m[0]);
  const el = m[1].map(q => document.querySelector(q)).find(Boolean);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  const box = el.closest(".card, .drop, .round, label.f, label.pick, .person") || el;
  box.classList.remove("needs"); void box.offsetWidth; box.classList.add("needs");
  setTimeout(() => box.classList.remove("needs"), 2400);
  if (el.matches("input, textarea")) el.focus({ preventScroll: true });
}
const head = (_, title, intro) => `<div class="poster"><h1>${title}</h1>${intro ? `<p>${intro}</p>` : ""}</div>`;
const nav = (nextLabel = "Next", nextOk = true, why = "", nextAct = "") => `<div class="nav${S.step < STEPS.length - 1 ? "" : " back-only"}">${S.step ? `<button class="btn quiet" data-go="${S.step - 1}">Back</button>` : "<span></span>"}${S.step < STEPS.length - 1 ? `<span class="row">${!nextOk && why ? `<span class="hint">${why}</span>` : ""}<button class="btn" ${nextAct ? `data-act="${nextAct}"` : `data-go="${S.step + 1}"`}${nextOk || nextAct ? "" : ' aria-disabled="true"'}>${nextLabel}</button></span>` : ""}</div>`;
const stepOf = (key) => STEPS.findIndex(s => s.key === key);

/* ---------- The copy → paste card used by both prompts ---------- */
function round({ key, title, intro, prompt, freshChat = false, resultHtml = "" }) {
  const size = prompt.length;
  return `<div class="round" data-round="${key}">
    <section><h2 class="sub">${title}</h2>
      ${intro ? `<p class="hint">${intro}</p>` : ""}
      <ol class="how"><li>Copy the prompt.</li><li>Paste it into ${freshChat ? "a new chat in " : ""}Claude or ChatGPT. Free plans work.</li><li>Paste the whole reply below.</li></ol>
      <div class="row"><button class="btn${S.example && EXAMPLE_REPLIES[key] ? " quiet" : ""}" data-copy-prompt="${key}">Copy prompt</button>
        <a class="btn quiet sm" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a>
        <a class="btn quiet sm" href="https://chatgpt.com/" target="_blank" rel="noopener">Open ChatGPT</a>
        ${size > PROMPT_LIMIT ? `<span class="meter">This is a long prompt. If the chat says it's too long, ${key === "review" ? "try it in Claude, which takes longer messages" : "untick a few key points on the Your material step and copy it again"}.</span>` : ""}</div>
    </section>
    <section><label class="f">Reply
      <textarea class="paste" data-paste="${key}" placeholder="Paste the whole reply here.">${esc(S.pastes[key] || "")}</textarea></label>
      ${S.example && EXAMPLE_REPLIES[key] ? `<div class="row"><button class="btn" data-act="exampleReply" data-key="${key}">Use the example reply</button><span class="hint">${key === "write" ? "This pastes three parts one after another, the way a long reply often arrives. " : ""}In your own campaign, this comes from your chat.</span></div>` : ""}
      <div data-result="${key}">${resultHtml}</div>
    </section></div>`;
}
const PROMPTS = {}, HANDLERS = {};
// Trying the example: its replies, in the order a chat would give them (the writing comes in parts)
const EXAMPLE = "/examples/try/";
const EXAMPLE_REPLIES = { plan: ["reply-1.md"], write: ["reply-2.md", "reply-2b.md", "reply-2c.md"], review: ["reply-review.md"], element: ["reply-element-2.md"] };

/* ===================== Views ===================== */
const VIEWS = {
  start() {
    const acct = S.brief.account, ok = ACCOUNT_RE.test(acct);
    return head("", "Start a campaign", "You'll need about 15–25 minutes, an email address you can check, and a free Claude or ChatGPT chat.")
      + (!S.brief.title && !S.material.points.length ? `<div class="card try"><div><h2>Just looking?</h2><p class="hint">Walk through a made-up campaign for a community garden, with the chat replies already filled in. It takes about five minutes and nothing is published.</p></div><button class="btn quiet" data-act="tryExample">Try the example</button></div>` : "")
      + `<div class="card"><div class="grid2">
          ${field("brief.title", "Campaign name", { placeholder: "e.g. Save the Library", required: true, hint: "It's the page's headline: a few words reads best." })}
          ${field("profile.groupName", "Your group", { placeholder: "e.g. Residents' Association", required: true, hint: "Who's running the campaign." })}
        </div>
        ${field("brief.inbox", "Campaign inbox", { type: "email", hint: "A copy of each letter (Bcc) comes here so you can count them. The page tells writers this.", placeholder: "name@example.org", required: true })}
        <p class="hint req-note">${REQ} Needed to continue</p></div>
        <div class="card"><h2>GitHub account</h2>
          <p>The page will live on a free GitHub account named after the campaign, so it isn't tied to anyone's personal account and the group keeps it when people move on. Its name is the web address.</p>
          <label class="f"><span>Account name</span><span class="prefix"><input type="text" data-bind="brief.account" value="${esc(acct)}" placeholder="e.g. SaveTheLibrary" autocapitalize="off" spellcheck="false" aria-label="GitHub account name"><span>.github.io</span></span></label>
          <div id="acct-status" aria-live="polite">${acctStatus()}</div>
          <p class="hint">You can choose the name and make the account now, or leave it until you publish.</p>
          ${acctCheckHtml()}
        </div>`
      + nav("Next: your material", STEPS[0].done(), "Fill in the name, group and inbox.");
  },
  material() {
    const m = S.material, kept = m.points.filter(p => p.keep !== false).length;
    const adders = `<div class="${m.points.length ? "stack" : "card"}"><label class="f">Or paste text<textarea id="pasteText" placeholder="Paste an email, a statement, meeting notes…"></textarea></label>
          <div class="row"><button class="btn quiet sm" data-act="addText">Add this text</button></div></div>`;
    const dropBody = `<p class="hint">PDF, Word (.docx), text or web pages.</p>
          <label class="btn quiet sm">Choose files<input type="file" id="files" multiple accept=".pdf,.docx,.txt,.md,.html,.htm,.eml,.csv,text/*" hidden></label>`;
    const read = m.sources.length ? `Read: ${m.sources.map(s => esc(s.name)).join(", ")}` : "";
    const points = m.points.length ? `<div class="card"><h2>${m.points.length} key points found</h2>
          <p class="hint">The builder made a first pass and ticked ${kept} to send to your AI. It can't tell what matters most to your group: untick anything wrong, private or just hearsay, and tick anything important it missed. Click a point to edit it.</p>
          <div class="picks">${m.points.map((p, i) => `<label class="pick"><input type="checkbox" data-bind="material.points.${i}.keep" ${p.keep !== false ? "checked" : ""}><span contenteditable="true" data-edit="material.points.${i}.text">${esc(p.text)}</span></label>`).join("")}</div>
          <div class="row"><input type="text" id="ownPoint" aria-label="A point of your own" placeholder="Add a point of your own" style="flex:1;min-width:220px"><button class="btn quiet sm" data-act="addPoint">Add</button></div></div>` : "";
    return head("", "Add your material", "Your files stay in this browser. You choose what goes to your AI.")
      + `<div id="mat-status" aria-live="polite"></div>`
      + (m.points.length
        ? points + `<details class="card" id="drop"><summary><h2>Add more material</h2><span class="hint">${read || "Drop files here or paste text"}</span></summary>
          <div class="stack" style="margin-top:12px">${dropBody}${adders}</div></details>`
        : `<div class="drop" id="drop"><h2 class="sub">Drop files here</h2>${dropBody}${read ? `<p class="hint">${read}</p>` : ""}</div>${adders}`)
      + `
        <details class="card"><summary><h2>Anything to add or avoid?</h2><span class="hint">Optional</span></summary>
          <div class="stack" style="margin-top:12px">${field("brief.notes", "Anything else worth knowing", { area: true, placeholder: "e.g. The decision is made at a meeting next month. We want it paused until people are asked." })}
          ${field("brief.doNotMention", "Names or groups the letters should never mention", { linesMode: true, hint: "One per line, for example a staff member you don't want blamed." })}</div></details>`
      + nav("Next: shape the letter", STEPS[1].done(), "Add some material first.");
  },
  plan() {
    PROMPTS.plan = () => planPrompt(S);
    HANDLERS.plan = (d) => {
      const r = takePlan(d, S.material.points);
      if (r.problems.length) return r;
      const started = S.plan && (S.plan.approved || S.gen.frame || Object.keys(S.gen.args || {}).length);
      if (started) { S._pendingPlan = r.value; return { problems: [], confirm: true }; }
      acceptPlan(r.value); return r;
    };
    const left = sectionsLeft().length;
    return head("", "Shape the letter", "Get a suggestion, then go through it section by section. You can change anything before you approve it.")
      + round({ key: "plan", title: S.plan ? "Your AI's suggestion" : "Get a suggestion", prompt: planPrompt(S), resultHtml: S.plan ? status("ok", "Go through each section below. Approve it when it looks right.") : "" })
      + (S.plan ? planEditor(S.plan) : "")
      + (S.plan && left ? nav(`Next to approve (${left} left)`, true, "", "nextSection") : nav("Next: write every version", planReady(), "Get a suggestion and approve it to continue."));
  },
  write() {
    if (!planReady()) return head("", "Write and check", "Your AI writes every version of the letter. You read a few before going on.") + status("warn", "Approve the letter's shape first.") + nav();
    PROMPTS.write = () => (S.gen.frame || Object.keys(S.gen.args).length) && writingMissing(S).length ? continuePrompt(writingMissing(S), S._avoidWord) : writePrompt(S);
    HANDLERS.write = (d) => { const r = takeWriting(d, S); return { problems: [], missing: r.missing }; };
    const missing = writingMissing(S), started = !!(S.gen.frame || Object.keys(S.gen.args).length);
    const parts = writingParts();
    let checks = "";
    if (writingDone()) {
      const { raw } = writeCheck();
      PROMPTS.review = () => reviewPrompt(S, contentForReview(raw), (lastCheck.samples || []).slice(0, 3));
      HANDLERS.review = (d) => { takeFindings(d); return { problems: [] }; };
      const open = S.review.findings.filter(f => f.state === "open");
      checks = checksCard(lastCheck)
        + `<div class="card"><h2>Read it like a recipient</h2><p class="hint">Four of the letters people could send. Read them all, as the person receiving them would.</p>${(lastCheck.samples || []).length ? `<div class="letters">${lastCheck.samples.map(L => `<div class="letter"><b>${esc(L.subject)}</b>${esc(L.body)}</div>`).join("")}</div>` : ""}</div>
          <details class="card"${S.review.pasted ? " open" : ""}><summary><h2>Get a second opinion</h2><span class="hint">Recommended: another chat checks the letters</span></summary>
            <div class="stack" style="margin-top:14px">
              <p class="hint">A fresh AI that hasn't seen the drafting checks every sentence against your facts and suggests fixes you can accept or ignore.</p>
              <div id="builtin-ai"></div>
              ${round({ key: "review", title: "Ask a fresh chat", freshChat: true, prompt: PROMPTS.review(),
                resultHtml: S.review.pasted ? (S.review.findings.length ? status(open.length ? "warn" : "ok", open.length ? `${open.length} suggestion${open.length === 1 ? "" : "s"} to look at` : "All suggestions dealt with.") : status("ok", "No problems found.")) : "" })}
              ${open.length ? `<div class="row"><button class="btn" data-act="acceptAll">Accept all ${open.length} suggestions</button><span class="hint">Or go through them one by one below.</span></div>` : ""}
              ${S.review.findings.length ? `<div>${S.review.findings.map((f, i) => `<div class="finding">
                <span class="hint">${esc(f.problem)}</span><div><del>${esc(f.quote)}</del>${f.replacement ? ` → <ins>${esc(f.replacement)}</ins>` : " → <i>remove</i>"}</div>
                <div class="row">${f.state === "open" ? `<button class="btn sm" data-fix="${i}">Accept</button><button class="btn quiet sm" data-skip="${i}">Keep mine</button>` : `<span class="chip ${f.state === "applied" ? "ok" : ""}">${f.state === "applied" ? "Fixed" : f.state === "missing" ? "Text not found" : "Kept"}</span>`}</div></div>`).join("")}</div>` : ""}
            </div></details>
          <div class="card"><h2>Your sign-off</h2>
            ${open.length ? status("warn", `${open.length} suggestion${open.length === 1 ? "" : "s"} from the second opinion ${open.length === 1 ? "hasn't" : "haven't"} been looked at yet. Accept or keep each one above before you sign off.`) : ""}
            <label class="pick"><input type="checkbox" data-bind="review.readThrough" ${S.review.readThrough ? "checked" : ""}> I've read these letters and I'm happy to put my group's name behind them</label></div>`;
    }
    return head("", "Write and check", "Your AI writes every version of the letter. You read a few before going on.")
      + (writingDone() ? `<details class="card"><summary><h2>Everything's written</h2><span class="hint">Open to write again</span></summary><div style="margin-top:14px">${writeRound(started, missing)}</div></details>`
        : writeRound(started, missing) + `<div class="card"><h2>What's written so far</h2><ul class="parts">${parts.map(p => `<li class="${p.ok ? "ok" : ""}"><span>${p.ok ? "✓" : "○"}</span>${esc(p.label)}</li>`).join("")}</ul></div>`)
      + checks
      + nav("Next: recipients", STEPS[3].done(), writingDone() ? "Fix any failed checks, then tick the sign-off box at the end." : "Finish writing to continue.");
  },
  people() {
    const R = S.recipients, c = ctxOf(S), choices = recipientChoices(R), custom = (R.choices || []).length > 0;
    const sel = Math.min(S._previewChoice || 0, Math.max(0, choices.length - 1));
    const lists = R.groups.map((g, gi) => {
      const ppl = R.people.map((p, i) => ({ p, i })).filter(x => x.p.groups[0] === g.id);
      return `<section class="list">
        <div class="list-head"><input type="text" class="list-name" data-bind="recipients.groups.${gi}.label" value="${esc(g.label)}" placeholder="${gi ? "e.g. Committee members" : "Key decision-makers"}" aria-label="List name">
          ${gi ? `<button class="linkbtn" data-act="removeGroup" data-i="${gi}">Remove list</button>` : ""}</div>
        ${ppl.length ? `<div class="person-cols" aria-hidden="true"><span>Title</span><span>Name</span><span>Role</span></div>` : ""}
        ${ppl.map(({ p, i }) => personCard(p, i, gi)).join("") || `<p class="hint empty">Nobody in this list yet.</p>`}
        <div class="row"><button class="btn quiet sm" data-act="addPerson" data-g="${esc(g.id)}">Add a person</button><button class="btn quiet sm" data-act="showImport" data-g="${esc(g.id)}">Paste a list</button></div>
        <div class="import" data-import="${esc(g.id)}" hidden><textarea aria-label="People to add, one per line" placeholder="One per line, or paste from a spreadsheet:&#10;Dr Sam Lee, Chair, chair@example.org, sam.lee@example.org"></textarea>
          <div class="row"><button class="btn sm" data-act="importPeople" data-g="${esc(g.id)}">Add these</button><label class="btn quiet sm">Upload CSV<input type="file" data-csv="${esc(g.id)}" accept=".csv,.tsv,.txt" hidden></label></div></div>
      </section>`;
    }).join("");
    const found = (S.material.emails || []).filter(e => !R.people.some(p => p.to === e || p.cc === e));
    const ch = choices[sel], inChoice = ch ? R.people.filter(p => p.to && !p.exclude && ch.groups.includes(p.groups[0])) : [];
    const greet = ch ? greetingsFor(R.groups.filter(g => ch.groups.includes(g.id)), c.org, c.decider)[0] : "";
    const unchecked = R.people.filter(p => (p.to && p.to_status !== "confirmed") || (p.cc && p.cc_status !== "confirmed")).length;
    return head("", "Recipients", "Where someone has an office or shared address, put that in To and their own address in Cc, so letters are read even when they're away. Mark an address as checked once you've seen it on an official page.")
      + `<div class="split">
          <div class="stack">
            ${lists}
            ${R.groups.length < 6 ? `<button class="btn quiet" data-act="addGroup">Add another list</button>` : ""}
            ${found.length ? `<div class="card inset"><h3>Found in your material</h3><p class="hint">${found.map(esc).join(", ")}</p><div class="row"><button class="btn quiet sm" data-act="emailsToPeople">Add to ${esc(R.groups[0].label || "the first list")}</button></div></div>` : ""}
            <div class="card"><h2>What writers can choose</h2>
              <p class="hint">${custom ? "Each choice sends to the lists ticked under it." : "Each list adds to the one before. Set your own choices to mix lists differently."} The first choice is picked when the page opens.</p>
              ${custom ? R.choices.map((cc, i) => `<div class="choice-edit"><div class="row"><input type="text" data-bind="recipients.choices.${i}.label" value="${esc(cc.label)}" placeholder="What writers see" style="flex:1;min-width:200px"><button class="linkbtn" data-act="removeChoice" data-i="${i}">Remove</button></div>
                <div class="row">${R.groups.map(g => `<label class="hint tick"><input type="checkbox" data-choice="${i}" value="${esc(g.id)}" ${cc.groups.includes(g.id) ? "checked" : ""}> ${esc(g.label || "(unnamed list)")}</label>`).join("")}</div></div>`).join("") : ""}
              <div class="row">${custom ? ((R.choices.length < 4) ? `<button class="btn quiet sm" data-act="addChoice">Add a choice</button>` : "") + `<button class="btn quiet sm" data-act="resetChoices">Back to automatic</button>` : `<button class="btn quiet sm" data-act="customChoices">Set my own choices</button>`}</div></div>
          </div>
          <aside class="preview-side" aria-label="Live preview">
            <div class="card"><h3 class="mini-h">What supporters see</h3>
              <fieldset class="mock-radios"><legend>Send it to</legend>${choices.map((x, i) => {
                const n = new Set(R.people.filter(p => p.to && !p.exclude && x.groups.includes(p.groups[0])).map(p => p.to)).size;
                return `<label><input type="radio" name="pv" data-pv="${i}" ${i === sel ? "checked" : ""}> ${esc(x.label || "(unnamed)")} (${n})</label>`;
              }).join("")}</fieldset></div>
            <div class="card mail"><h3 class="mini-h">How each letter is addressed</h3>
              <div class="mail-row"><b>To</b><span>${inChoice.length ? inChoice.map(p => esc(p.to)).join(", ") : "<i>nobody yet</i>"}</span></div>
              <div class="mail-row"><b>Cc</b><span>${inChoice.filter(p => p.cc).map(p => esc(p.cc)).join(", ") || "<i>none</i>"}</span></div>
              <div class="mail-row"><b>Bcc</b><span>${esc(S.brief.inbox) || "<i>your campaign inbox</i>"} <em>(for counting)</em></span></div>
              <div class="mail-body">${esc(greet)}<br><br><i>…the writer's letter…</i></div></div>
            ${unchecked ? status("warn", `${unchecked} address${unchecked === 1 ? " hasn't" : "es haven't"} been checked yet.`, [], "<p>Check them on an official page (a staff directory or committee page) before you publish, then mark them Checked.</p>") : ""}
          </aside>
        </div>`
      + nav("Next: design and publish", STEPS[4].done(), badPeople().length ? "Fix the addresses marked in red." : "Add at least one person.");
  },
  publish() {
    const D = S.design, { raw, ledger } = assemble(S), T = themeOf(raw), band = raw.colors.band;
    const res = runChecks(raw, ledger, { seeds: 60 });
    lastPublishOk = res.ok;
    const contrast = contrastRatio(band, "#ffffff");
    const token = sessionStorage.getItem("gh_token");
    const url = pagesUrl(S.brief.account);
    const opt = (name, value, label) => `<label class="opt"><input type="radio" name="${name}" data-bind="design.${name}" value="${value}" ${String(D[name] ?? "") === String(value) ? "checked" : ""}><span>${label}</span></label>`;
    return head("", "Design and publish", `Pick a look, check the preview, then publish${!S.example && ACCOUNT_RE.test(S.brief.account) ? ` to ${esc(url.replace(/^https:\/\//, "").replace(/\/$/, ""))}` : ""}.`)
      + `<div class="designer">
        <div class="stack">
          <div class="card"><h2>Start from a look</h2><p class="hint">Sets colour, type, band and corners in one go. Adjust anything below.</p>
            <div class="looks">${LOOKS.map((L, i) => { const p = PALETTES.find(x => x.name === L.palette), f = FONTS[L.font], on = !D.custom && D.palette === L.palette && T.key === L.font && D.band === L.band && D.corners === L.corners;
              return `<button class="look${on ? " on" : ""}" data-act="look" data-i="${i}" aria-pressed="${on}"><span class="look-band${L.band === "paper" ? " paper" : ""}" style="--b:${p.band};border-radius:${L.corners === "round" ? "10px" : "2px"}"><span style="font-family:${esc(f.stack)};font-stretch:${f.stretch};font-weight:${f.weight};text-transform:${f.upper ? "uppercase" : "none"};font-size:${fitSize(20, 210)}px">${esc(sampleTitle())}</span></span><span class="look-name">${L.name}</span></button>`; }).join("")}</div></div>
          <div class="card"><h2>Colour</h2>
            <div class="swatches">${PALETTES.map(p => `<label class="swatch"><input type="radio" name="palette" data-bind="design.palette" value="${p.name}" ${D.palette === p.name && !D.custom ? "checked" : ""}><i style="background:${p.band}"></i>${p.name}</label>`).join("")}
              <label class="swatch own${D.custom ? " picked" : ""}"><i style="background:${D.custom ? esc(D.custom) : "conic-gradient(#b3261e, #d9a400, #1d6b3a, #0e6470, #2140c4, #6b2266, #b3261e)"}"></i><input type="color" data-bind="design.custom" value="${esc(D.custom || band)}" aria-label="Pick any colour"> Your own</label></div>
            ${D.custom && contrast < 4.5 ? status("warn", "That colour is too light to read text on.", [], "<p>Pick a darker shade. The page can't be published with this colour, on either band style.</p>") : ""}
          </div>
          <div class="card"><h2>Headline type</h2>
            <div class="fonts">${Object.entries(FONTS).map(([k, f]) => `<label class="font-card"><input type="radio" name="font" data-bind="design.font" value="${k}" ${T.key === k ? "checked" : ""}>
              <span class="font-sample" style="font-family:${esc(f.stack)};font-stretch:${f.stretch};font-weight:${f.weight};text-transform:${f.upper ? "uppercase" : "none"};font-size:${fitSize(30, 250)}px">${esc(sampleTitle())}</span><span class="hint">${f.name}</span></label>`).join("")}</div>
            <div class="row">${opt("uppercase", "auto", "Style's default")}${opt("uppercase", "upper", "All capitals")}${opt("uppercase", "as", "As written")}</div></div>
          <div class="card"><h2>Band and corners</h2>
            <div class="row">${opt("band", "solid", "Solid colour band")}${opt("band", "paper", "Colour on paper")}</div>
            <div class="row">${opt("corners", "square", "Square corners")}${opt("corners", "round", "Rounded corners")}</div></div>
          ${visualCard()}
          ${customiseCard()}
          <div class="card"><h2>Link preview</h2><p class="hint">What people see when the link is shared in a group chat.</p><img class="og" id="og" alt="Link preview image"></div>
        </div>
        <div class="preview-frame phone" id="pf"><div class="chrome"><i></i><i></i><i></i><span>${esc(raw.site_url.replace(/^https:\/\//, ""))}</span><span style="margin-left:auto" class="row"><button class="btn quiet sm" data-act="darkPreview" aria-pressed="${!!S._pvDark}">${S._pvDark ? "Light" : "Dark"}</button><button class="btn quiet sm pv-size" data-act="phone">Phone</button><button class="btn quiet sm pv-size" data-act="desktop">Desktop</button></span></div>
          <iframe id="pv" title="Preview of the campaign page" sandbox="allow-scripts"></iframe></div>
      </div>`
      + (res.ok ? "" : status("bad", "Fix these before publishing:", res.sections.filter(s => !s.ok).flatMap(s => s.problems).map(p => typeof p === "string" ? p : p.text).slice(0, 8)))
      + liveCard()
      + readyCard(res, raw)
      + `<div class="card"><h2>Publish with GitHub</h2>
          ${!S.example && ACCOUNT_RE.test(S.brief.account) ? `<p>Sign in as <b>${esc(S.brief.account)}</b>, the campaign's account, not a personal one.</p>` : ""}
          <div id="gh-area">${token ? `<p class="hint">Checking who's signed in…</p>` : `<a class="btn" href="/api/auth/start">Sign in with GitHub</a>`}</div>
          <div id="pub-log" aria-live="polite" class="stack">${(ACTIONS._publishLog || []).join("")}</div>
          <p class="hint">Or <button class="linkbtn" data-act="download"${res.ok ? "" : " disabled"}>download the page</button> and upload it yourself (<button class="linkbtn" data-guide="upload">how</button>).${S._downloaded && !S.published ? ` Once it's up, <button class="linkbtn" data-act="markLive">mark it as live</button> so the builder can tell you when it's out of date.` : ""}</p></div>
        <details class="card" open><summary><h2>Before you share the link</h2></summary><ol class="stack" style="padding-left:20px;margin:12px 0 0;gap:10px">
          <li>Open the page on your phone and send a test letter to yourself.</li>
          <li>Check the Bcc copy arrived at <b>${esc(S.brief.inbox || "your campaign inbox")}</b>.</li>
          <li>File the Bcc copies so you can count letters. In Gmail, make a filter with <b>deliveredto:${esc(S.brief.inbox || "your campaign inbox")}</b> in the "Has the words" box. In Outlook, make a rule for messages where the campaign inbox is not in the To or Cc box. (Subject lines vary from letter to letter, just as they would if each person wrote their own, so filing by subject won't catch them.)</li></ol></details>`
      + nav();
  },
};

// "About 63 billion different letters for the same answers", once the wording is in
function versionsLine() {
  if (!writingDone()) return "Several versions of every paragraph, so no two letters read the same.";
  try { return `Several versions of every paragraph: two people who give the same answers can get any of about <b>${bigNumber(countVersions(runtimeData(assemble(S).raw)))}</b> different letters.`; }
  catch (_) { return "Several versions of every paragraph, so no two letters read the same."; }
}
function writeRound(started, missing) {
  return round({ key: "write", title: started && missing.length ? "Ask for the rest" : "Write every version",
    intro: started && missing.length ? `The reply stopped early. This asks for only what's missing; use the same chat. Lost that chat? <button class="linkbtn" data-act="newChat">Copy the full prompt for a new chat</button>` : versionsLine(),
    prompt: PROMPTS.write(), resultHtml: "" });
}

// Page wording, footer and link-preview text the group can change. Empty means the default.
function customiseCard() {
  const P = S.page || (S.page = {});
  const f = (k, label, ph) => `<label class="f">${label}<input type="text" data-bind="page.${k}" value="${esc(P[k] || "")}" placeholder="${esc(ph)}"></label>`;
  return `<details class="card"><summary><h2>Wording and footer</h2><span class="hint">Optional</span></summary>
    <div class="stack" style="margin-top:12px">
      <div class="grid2">${f("name_label", "Name field", "Your first name")}${f("send_label", "Recipient choice", "Send it to")}${f("more_label", "Extra fields", "Make it more personal")}${f("letter_label", "Letter heading", "Your letter")}</div>
      ${f("authorised", "Authorised by (footer)", "e.g. Authorised by J. Citizen, Westside Residents' Association")}
      <div class="grid2">${f("contact", "Contact email or website (footer)", "e.g. hello@westside.example")}${f("logo", "Logo image link (optional)", "https://…/logo.png")}</div>
      ${f("og_title", "Link preview title", S.brief.title || "Campaign name")}
      <label class="f">Link preview text<textarea data-bind="page.og_description" placeholder="${esc(((S.gen || {}).frame || {}).description || "")}">${esc(P.og_description || "")}</textarea></label>
    </div></details>`;
}

function personCard(p, i, gi) {
  // One clear toggle: "Mark as checked" until someone has checked the address on an official page
  const stat = (k) => { const ok = p[k + "_status"] === "confirmed"; return `<button type="button" class="addr-check${ok ? " on" : ""}" data-status="${i}.${k}" data-v="${ok ? "guessed" : "confirmed"}" aria-pressed="${ok}">${ok ? "✓ Checked" : "Mark as checked"}</button>`; };
  const R = S.recipients;
  return `<div class="person">
    <div class="person-who"><label class="pw t"><span>Title</span><input type="text" data-bind="recipients.people.${i}.title" value="${esc(p.title)}" placeholder="Title"></label>
      <label class="pw"><span>Name</span><input type="text" data-bind="recipients.people.${i}.name" value="${esc(p.name)}" placeholder="Full name"></label>
      <label class="pw"><span>Role</span><input type="text" data-bind="recipients.people.${i}.role" value="${esc(p.role)}" placeholder="Role"></label></div>
    <div class="person-addr"><b>To${REQ}</b><input type="email" aria-required="true" data-bind="recipients.people.${i}.to" value="${esc(p.to)}"${(p.to && !EMAIL_RE.test(p.to.trim())) || (!p.to && p.cc) ? ' aria-invalid="true"' : ""} placeholder="name@example.org" aria-label="To address">${p.to ? stat("to") : ""}</div>
    <div class="person-addr"><b>Cc</b><input type="email" data-bind="recipients.people.${i}.cc" value="${esc(p.cc)}"${p.cc && !EMAIL_RE.test(p.cc.trim()) ? ' aria-invalid="true"' : ""} placeholder="their own email (optional)" aria-label="Cc address">${p.cc ? stat("cc") : ""}</div>
    <div class="row person-tools">${R.groups.length > 1 ? `<label class="hint">Move to <select data-group="${i}">${R.groups.map(g => `<option value="${esc(g.id)}"${p.groups[0] === g.id ? " selected" : ""}>${esc(g.label || "(unnamed list)")}</option>`).join("")}</select></label>` : ""}
      <button class="linkbtn" data-remove="recipients.people.${i}">Remove</button></div></div>`;
}

function writingParts() {
  const pl = activePlan(S.plan), g = S.gen, fr = g.frame || {}, ph = g.phrasing || {};
  return [
    { label: "Page text and link preview", ok: !!fr.description },
    { label: `Answers to "${pl.question}"`, ok: pl.options.every(o => (fr.answers || {})[o.id]) && (fr.leads || []).length > 0 },
    ...pl.fields.filter(f => f.effect === "paragraph").map(f => ({ label: `Field: ${f.label}`, ok: f.options.every(o => ((g.fields || {})[f.id] || {})[o.id]) })),
    ...pl.fields.filter(f => f.effect === "sentence").map(f => ({ label: `Field: ${f.label}`, ok: !!(g.templates || {})[f.id] })),
    { label: "The asks", ok: pl.asks.every((_, i) => (fr.asks || {})["ask" + (i + 1)]) },
    ...planArgs(S.plan).map(a => ({ label: `Point: ${a.label}`, ok: !!((g.args || {})[a.id] && g.args[a.id].primary.length >= 2) })),
    { label: `Subject lines (${(ph.subjects || []).length} of 30)`, ok: (ph.subjects || []).length >= 30 },
    { label: "Opening sentences", ok: (ph.topics || []).length > 0 && (ph.ask_first || []).length > 0 },
  ];
}

/* ---------- Shape the letter: the AI's suggestion in sections, each approved on its own ---------- */
function planEditor(P) {
  P.ok = P.ok || {};
  const c = P.context || {};
  const section = (key, body, summary) => {
    const meta = SECTIONS.find(x => x.key === key), ok = P.ok[key];
    return `<section class="card plan-sec${ok ? " done" : ""}" id="sec-${key}"><div class="sec-head"><h2>${meta.title}</h2>
        ${ok ? `<span class="chip ok">Approved</span><button class="linkbtn" data-unok="${key}">Edit</button>` : ""}</div>
      ${ok ? `<p class="sec-sum">${summary}</p>` : body + `<div class="row sec-foot"><button class="btn" data-ok="${key}">Approve this section</button></div>`}</section>`;
  };
  const keepBox = (path, x, label = "Use") => `<label class="hint tick keep"><input type="checkbox" data-bind="${path}.keep" ${x.keep !== false ? "checked" : ""}> ${label}</label>`;
  const item = (path, x, { every = false } = {}) => `<div class="pick col">${keepBox(path, x)}
      <div class="stack" style="gap:6px"><input type="text" data-bind="${path}.label" value="${esc(x.label)}" aria-label="Label">
        <textarea data-bind="${path}.point" style="min-height:60px" aria-label="Point">${esc(x.point)}</textarea>
        ${every ? `<label class="hint tick"><input type="checkbox" data-bind="${path}.every" ${x.every ? "checked" : ""}> Put in every letter (otherwise about half get it)</label>` : ""}</div></div>`;
  const kept = (a) => (a || []).filter(x => x.keep !== false && (x.label || x.text));

  const who = `<div class="grid2">${["person|What do you call one of your writers?|e.g. member", "people|And several of them?|e.g. members", "writer|How does a writer describe themselves in a letter?|e.g. a member of the community", "decider|Who are the letters asking?|e.g. the board", "org|What do the letters call the organisation?|e.g. the Council"].map(x => { const [k, l, ph] = x.split("|"); const need = k === "people" || k === "decider"; return `<label class="f"><span>${l}${need ? REQ : ""}</span>${k === "writer" ? `<textarea data-bind="plan.context.${k}" data-oneline rows="2" style="min-height:0" placeholder="${ph}">${esc(c[k] || "")}</textarea>` : `<input type="text" data-bind="plan.context.${k}" value="${esc(c[k] || "")}"${need ? ' aria-required="true"' : ""} placeholder="${ph}">`}</label>`; }).join("")}</div>
      <label class="pick" style="padding:10px 12px"><input type="checkbox" data-bind="plan.context.decided" ${c.decided ? "checked" : ""}> The decision has already been made (letters ask for it to be reversed)</label>
      <p class="sample">"I am ${esc(c.writer || "…")}." · "I ask ${esc(c.decider || "…")} to:"</p>
      ${field("brief.intro", "One-line intro under the headline", { area: true })}`;

  const facts = `<p class="hint">Only ticked facts can appear in letters. Untick anything you can't stand behind.</p>${S.facts.map((f, i) => `<div class="pick col"><input type="checkbox" data-bind="facts.${i}.include" ${f.include !== false ? "checked" : ""} aria-label="Use this fact">
      <div class="stack" style="gap:6px"><textarea data-bind="facts.${i}.claim" style="min-height:56px">${esc(f.claim)}</textarea>
      <input type="text" data-bind="facts.${i}.source" value="${esc(f.source)}" placeholder="Link to where this is written down (optional, makes it checkable)"></div></div>`).join("") || "<p class='hint'>None suggested.</p>"}
      <div class="row"><button class="btn quiet sm" data-act="addFact">Add a fact</button></div>`;

  // The form: a clickable preview on one side, the editor for what's selected on the other
  const sel = S._sel || "q";
  const fieldMock = (f, i) => {
    const opts = f.kind === "text" ? `<span class="mock-input">${esc((f.placeholder || "").replace(/^e\.g\.\s*/i, "") || "…")}</span>`
      : `<span class="mock-chips">${f.options.slice(0, 6).map(o => `<span>${esc(o.label)}</span>`).join("")}</span>`;
    return `<button type="button" class="mock-block${sel === "f" + i ? " sel" : ""}${f.keep === false ? " off" : ""}" data-sel="f${i}"><span class="mock-legend">${esc(f.label || "New field")}${f.keep === false ? " <i>(not used)</i>" : ""}</span>${opts}</button>`;
  };
  const fields = P.fields || [];
  const preview = `<div class="form-mock" aria-label="Preview of the form">
      <button type="button" class="mock-block${sel === "q" ? " sel" : ""}" data-sel="q"><span class="mock-legend">${esc(P.question || "Your question")}</span><span class="mock-chips">${kept(P.options).map(o => `<span>${esc(o.label)}</span>`).join("")}</span></button>
      ${fields.map((f, i) => f.place === "main" ? fieldMock(f, i) : "").join("")}
      <div class="mock-static"><span class="mock-legend">Your first name</span><span class="mock-input">e.g. Alex</span></div>
      <div class="mock-static"><span class="mock-legend">Send it to</span><span class="hint">Set on the Recipients step</span></div>
      <div class="mock-more"><span class="mock-legend">Make it more personal</span>
        ${fields.map((f, i) => f.place !== "main" ? fieldMock(f, i) : "").join("")}
        <div class="mock-static"><span class="hint">In your own words</span></div></div>
      <button type="button" class="mock-add" data-act="addField">+ Add a field</button>
    </div>`;
  let editor;
  if (sel === "q" || !fields[Number(sel.slice(1))]) {
    editor = `<h3>The main question</h3>${field("plan.question", "Question", { required: true })}
      <p class="hint">Each answer is a tick box. The first one a writer ticks leads their letter.</p>
      <div class="picks">${P.options.map((o, i) => item(`plan.options.${i}`, o)).join("")}</div>
      <div class="row"><button class="btn quiet sm" data-add="plan.options">Add an answer</button></div>`;
  } else {
    const i = Number(sel.slice(1)), f = fields[i];
    const radio = (name, path, value, label, cur) => `<label class="opt"><input type="radio" name="${name}" ${path ? `data-bind="${path}"` : `data-fx="${i}"`} value="${value}" ${value === cur ? "checked" : ""}><span>${label}</span></label>`;
    const fxNow = f.effect === "who" ? "who:" + (f.who || "describe") : f.effect;
    const fx = { checks: [["paragraph", "Adds a short paragraph for each tick"]],
      choice: [["paragraph", "Adds a paragraph for their choice"], ["who:describe", "Says who they are (“a renter”)"], ["who:unit", "Says where they belong (“in Ward 4A”)"]],
      text: [["sentence", "Goes into a sentence"], ["signature", "Goes under their name"]] }[f.kind];
    const optHint = f.effect === "paragraph" ? "One per line. After a |, say what that option's paragraph should make clear." : f.who === "describe" ? "One per line. After a |, the words for the letter, like renter." : "One per line.";
    const optText = f.options.map(o => f.effect === "paragraph" ? `${o.label}${o.point ? " | " + o.point : ""}` : f.who === "describe" && o.phrase && o.phrase !== o.label.toLowerCase() ? `${o.label} | ${o.phrase}` : o.label).join("\n");
    editor = `<div class="row field-top"><h3 style="flex:1">This field</h3><label class="hint tick">${keepBox(`plan.fields.${i}`, f, "Use this field")} Use it</label><button class="linkbtn" data-remove="plan.fields.${i}">Remove</button></div>
      ${field(`plan.fields.${i}.label`, "What it asks")}
      <div class="stack" style="gap:8px"><span class="lbl">People can</span><div class="row">${radio("kind" + i, `plan.fields.${i}.kind`, "checks", "Tick any", f.kind)}${radio("kind" + i, `plan.fields.${i}.kind`, "choice", "Pick one", f.kind)}${radio("kind" + i, `plan.fields.${i}.kind`, "text", "Type a short answer", f.kind)}</div></div>
      <div class="stack" style="gap:8px"><span class="lbl">In the letter, it</span><div class="row">${fx.map(([v, l]) => radio("fx" + i, "", v, l, fxNow)).join("")}</div></div>
      <div class="stack" style="gap:8px"><span class="lbl">Show it</span><div class="row">${radio("place" + i, `plan.fields.${i}.place`, "main", "With the main question", f.place)}${radio("place" + i, `plan.fields.${i}.place`, "more", "Under “Make it more personal”", f.place)}</div></div>
      ${f.kind === "text"
        ? `<div class="grid2">${field(`plan.fields.${i}.placeholder`, "Example answer", { placeholder: "e.g. a typical answer" })}${f.effect === "sentence" ? field(`plan.fields.${i}.example`, "How it reads in the letter", { placeholder: "e.g. My answer is {value}." }) : ""}</div>`
        : `<label class="f">Options<span class="hint">${optHint}</span><textarea data-fieldopts="${i}" style="min-height:110px">${esc(optText)}</textarea></label>
           ${f.who === "unit" ? `<label class="hint tick">Reads: "${esc(c.writer || "a " + (c.person || "person"))} <input type="text" data-bind="plan.fields.${i}.prefix" value="${esc(f.prefix)}" style="width:70px;padding:4px 8px"> ${esc((f.options[0] || {}).label || "…")}"</label>` : ""}`}`;
  }
  const form = `<p class="hint">This is the form writers fill in. Click any part to change it.</p><div class="form-designer">${preview}<div class="form-editor">${editor}</div></div>`;

  const points = `<div class="picks">${P.extra.map((o, i) => item(`plan.extra.${i}`, o, { every: true })).join("")}</div><div class="row"><button class="btn quiet sm" data-add="plan.extra">Add a point</button></div>`;
  const asks = `<p class="hint">The first one is in every letter; the others appear in some.</p>
      <div class="picks">${P.asks.map((a, i) => `<div class="pick col">${keepBox(`plan.asks.${i}`, a)}<textarea data-bind="plan.asks.${i}.text" data-oneline rows="2" style="min-height:0" aria-label="Ask ${i + 1}">${esc(a.text)}</textarea></div>`).join("")}</div>
      <div class="row"><button class="btn quiet sm" data-add="plan.asks">Add an ask</button></div>`;

  const nf = S.facts.filter(f => f.include !== false && f.claim).length, kf = fields.filter(f => f.keep !== false);
  return section("who", who, `${esc(c.people || "People")} writing to ${esc(c.decider || "…")}. ${esc(S.brief.intro || "")}`)
    + section("facts", facts, `${nf} fact${nf === 1 ? "" : "s"}.`)
    + section("form", form, `"${esc(P.question)}" with ${kept(P.options).length} answers.${kf.length ? ` Then: ${kf.map(f => esc(f.label.replace(/[?.!]+$/, ""))).join(", ")}.` : ""}`)
    + section("points", points, kept(P.extra).map(x => esc(x.label)).join(", ") || "None.")
    + section("asks", asks, kept(P.asks).map(a => esc(a.text)).join(" · "));
}

// Approve one section of "Shape the letter", checking it has what it needs
function approveSection(key) {
  const P = S.plan, pl = activePlan(P), c = P.context || {};
  const need = {
    who: !c.people || !c.decider ? "Fill in who's writing and who the letters ask." : "",
    facts: "",
    form: !pl.question ? "Add the main question." : pl.options.length < 2 ? "Keep at least two answers." : "",
    strip: "",
    points: !pl.extra.some(x => x.every) ? "Keep at least one point that every letter makes." : "",
    asks: !pl.asks.length ? "Keep at least one ask." : "",
  }[key];
  if (need) { toast(need); return; }
  P.ok[key] = true;
  P.approved = SECTIONS.every(x => P.ok[x.key]);
  render();
  const left = sectionsLeft();
  if (left.length) setTimeout(() => { const el = document.getElementById("sec-" + left[0].key); el && el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
  else { toast("All approved"); setTimeout(() => { const n = document.querySelector(".nav"); n && n.scrollIntoView({ behavior: "smooth" }); }, 60); }
}

function acceptPlan(v) {
  S.plan = { formV: 2, question: v.question, options: v.options, extra: v.extra, asks: v.asks,
    context: v.context, fields: v.fields, approved: false, ok: {} };
  S.facts = v.facts;
  S.brief.intro = v.intro || S.brief.intro;
  if (v.visualIdea && !S.design.visualIdea && !(S.design.visual && S.design.visual.html)) S.design.visualIdea = v.visualIdea;
  S.gen = { frame: null, args: {}, phrasing: null };
}

function takeFindings(d) {
  S.review.findings = (d.findings || []).filter(x => x && x.quote && x.quote !== x.replacement).map(x => ({ quote: String(x.quote), problem: String(x.problem || ""), replacement: String(x.replacement == null ? "" : x.replacement), state: "open" }));
  S.review.pasted = true;
}

// Every problem comes with a way to fix it: tidy automatically, ask the AI, or go to the right step
function checksCard(res) {
  const fixRow = (btns) => `<div class="row fix-row">${btns.join("")}</div>`;
  const goBtn = (key, label) => `<button class="btn quiet sm" data-go="${stepOf(key)}">${label}</button>`;
  const aiBtn = (problems) => `<button class="btn sm" data-copy-fix="write" data-problems="${esc(JSON.stringify(problems))}">Copy a message for your AI</button>${goBtn("write", "Paste the reply on Write it")}`;
  const where = (w) => w ? `<p class="where">"…${esc(w)}…"</p>` : "";
  const sections = res.sections.map(sec => {
    if (sec.ok) return status("ok", `${sec.name}: ${esc(sec.detail)}`);
    if (sec.name === "Letters") {
      const tidy = sec.problems.filter(p => p.kind === "tidy"), other = sec.problems.filter(p => p.kind !== "tidy");
      return `<div class="status bad"><b>${sec.name}: ${esc(sec.detail)}</b><div class="fixes">
        ${tidy.length ? `<div class="fix"><p>${tidy.map(p => esc(p.text)).join(". ")}.</p>${where(tidy[0].where)}${fixRow([`<button class="btn sm" data-act="tidyAll">Tidy automatically</button>`])}</div>` : ""}
        ${other.map(p => `<div class="fix"><p>${esc(p.text)}.</p>${where(p.where)}${fixRow(p.kind === "banned" || p.kind === "dup" ? [`<button class="btn sm" data-act="findText" data-q="${esc(p.where.slice(0, 60))}">Find it in the wording</button>`] : [aiBtn([`Some letters have ${p.text}: "${p.where}". Please rewrite the pieces that cause this.`])])}</div>`).join("")}
      </div></div>`;
    }
    const groups = { recipients: [], design: [], ai: [], other: [] };
    sec.problems.forEach(p => {
      const t = typeof p === "string" ? p : p.text;
      if (/recipient|people\[|"to"|"cc"|campaign_inbox|to_status|cc_status|nobody to send/i.test(t)) groups.recipients.push(t);
      else if (/colors|theme|visual|strip/i.test(t)) groups.design.push(t);
      else if (/arguments\.|pools\.|lead\.|asks|first-person|inputs\[|subjects|primary|secondary|variants|leads|tails/i.test(t)) groups.ai.push(t);
      else groups.other.push(t);
    });
    return `<div class="status bad"><b>${esc(sec.name)}: ${esc(sec.detail)}</b><div class="fixes">
      ${groups.ai.length ? `<div class="fix"><p>Some wording is missing or incomplete:</p><ul>${groups.ai.slice(0, 6).map(t => `<li>${esc(friendly(t))}</li>`).join("")}</ul>${fixRow([aiBtn(groups.ai.map(friendly))])}</div>` : ""}
      ${groups.recipients.length ? `<div class="fix"><ul>${groups.recipients.slice(0, 6).map(t => `<li>${esc(friendly(t))}</li>`).join("")}</ul>${fixRow([goBtn("people", "Go to Recipients")])}</div>` : ""}
      ${groups.design.length ? `<div class="fix"><ul>${groups.design.map(t => `<li>${esc(t)}</li>`).join("")}</ul>${fixRow([goBtn("publish", "Go to Design")])}</div>` : ""}
      ${groups.other.length ? `<div class="fix"><ul>${groups.other.slice(0, 6).map(t => `<li>${esc(friendly(t))}</li>`).join("")}</ul>${fixRow([goBtn("plan", "Go to Set it up")])}</div>` : ""}
    </div></div>`;
  }).join("");
  const warns = (res.warnings || []).map(w => {
    const first = w.split("\n")[0], rest = w.split("\n").slice(1).map(x => x.trim()).filter(Boolean);
    const m = first.match(/^"([^"]+)" is in \d+% of subject lines/);
    if (m) return status("warn", first, [], fixRow([`<button class="btn sm" data-act="rewriteSubjects" data-word="${esc(m[1])}">Rewrite the subject lines</button>`]));
    if (/not confirmed/.test(first)) return status("warn", first, rest.slice(0, 6), fixRow([goBtn("people", "Check them on Recipients")]));
    return status("warn", first, rest);
  }).join("");
  return `<div class="card"><h2>Automatic checks</h2>${sections}${warns}</div>`;
}
// Validator messages talk about the content file; say them in plain words
function friendly(t) {
  const P = S.plan ? planArgs(S.plan) : [], label = (id) => (P.find(a => a.id === id) || {}).label || id;
  return String(t)
    .replace(/^arguments\.([\w-]+): needs a first-person \("I…"\) (primary|secondary) variant$/, (_, a, k) => `"${label(a)}" needs a version written as "I…" (${k === "primary" ? "paragraph" : "one-liner"})`)
    .replace(/^arguments\.([\w-]+): needs at least 2 (primary|secondary) variants$/, (_, a, k) => `"${label(a)}" needs more ${k === "primary" ? "paragraph" : "one-line"} versions`)
    .replace(/^pools\.subjects has (\d+); at least 30 are required$/, "Only $1 subject lines; 30 are needed")
    .replace(/^pools\.(\w+) is empty$/, (_, k) => ({ topics: "No opening sentences", ask_first: "No ask-first openings", subjects: "No subject lines" }[k] || `Nothing for ${k}`));
}
function acctStatus() {
  const a = S.brief.account;
  if (!a) return "";
  if (!ACCOUNT_RE.test(a)) return status("bad", "GitHub names can only use letters, numbers and single hyphens, up to 39 characters, with no spaces.");
  return `<p class="hint">Your page will be at <b>${esc(pagesUrl(a).replace(/\/$/, ""))}</b></p>`;
}

/* ===================== After-render hooks ===================== */
const AFTER = {
  async write() {
    // Some browsers ship a small built-in AI model. Where there is one, offer the second opinion here.
    const box = $("#builtin-ai");
    if (!box || typeof window.LanguageModel === "undefined") return;
    try {
      const a = await window.LanguageModel.availability();
      if (a === "unavailable") return;
      box.innerHTML = `<div class="card inset"><h3>Or check it right here</h3><p class="hint">This browser has a built-in AI model. It's smaller than Claude or ChatGPT, so treat its suggestions with care.${a !== "available" ? " The first run downloads the model, which can take a few minutes." : ""}</p><div class="row"><button class="btn sm" data-act="builtinReview">Check with this browser's AI</button></div><div id="builtin-log" aria-live="polite"></div></div>`;
    } catch (_) {}
  },
  async publish() {
    refreshDesign();
    // Shrink sample headlines until no word is cut, once the fonts have loaded
    const fit = () => document.querySelectorAll(".look-band span, .font-sample").forEach(el => {
      el.style.overflowWrap = "normal"; el.style.fontSize = el.dataset.size || (el.dataset.size = el.style.fontSize, el.style.fontSize);
      let size = parseFloat(getComputedStyle(el).fontSize);
      const card = el.closest(".look, .font-card") || el;
      while ((card.scrollWidth > card.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1) && size > 10) { size -= 1; el.style.fontSize = size + "px"; }
    });
    fit(); document.fonts && document.fonts.ready.then(fit);
    if (S.example) { const a = $("#gh-area"); if (a) a.innerHTML = `<p>This is the example, so publishing is switched off. The download link below still works, so you can look at the finished page.</p><div class="row"><button class="btn" data-act="leaveExample">Start your own campaign</button></div>`; return; }
    if (!acctMade()) {
      const a = $("#gh-area");
      if (a) a.innerHTML = (ACCOUNT_RE.test(S.brief.account) ? `<p>Before publishing, make the campaign's GitHub account, <b>${esc(S.brief.account)}</b>, and check it here.</p>`
          : `<p>The page lives on a free GitHub account named after the campaign, so the group keeps it when people move on. Its name is the web address.</p>`)
        + `<label class="f"><span>Account name</span><span class="prefix"><input type="text" data-bind="brief.account" value="${esc(S.brief.account)}" placeholder="e.g. SaveTheLibrary" autocapitalize="off" spellcheck="false" aria-label="GitHub account name"><span>.github.io</span></span></label><div id="acct-status" aria-live="polite">${acctStatus()}</div>`
        + acctCheckHtml();
      return;
    }
    const token = sessionStorage.getItem("gh_token");
    if (!token) {
      try { const c = await (await fetch("/api/config")).json(); if (!c.githubSignIn && !S._ghOff) { S._ghOff = true; if (S.published) { const y = scrollY; render(); scrollTo(0, y); return; } }
      if (!c.githubSignIn) $("#gh-area").innerHTML = `<div class="row"><button class="btn" data-act="download"${(lastPublishOk === false) ? " disabled" : ""}>Download the page</button><button class="btn quiet sm" data-guide="upload">How to upload it</button></div><p class="hint">Upload the files to the campaign's GitHub account and the page goes live at its address.</p>`; } catch (_) {}
      return;
    }
    try {
      const login = await whoAmI(token);
      const match = login.toLowerCase() === S.brief.account.toLowerCase();
      if (!match) {
        // A sign-in for the wrong account (often someone's personal one) is no use here: cancel it straight away
        await signOutGitHub();
        $("#gh-area").innerHTML = status("warn", `That was ${esc(login)}, not ${esc(S.brief.account)}.`, [], `<p>The builder didn't keep that sign-in. Sign in again and pick ${esc(S.brief.account)}. If GitHub doesn't offer it, sign out on github.com first.</p>`)
          + `<a class="btn" href="/api/auth/start">Sign in as ${esc(S.brief.account)}</a>`;
        return;
      }
      $("#gh-area").innerHTML = status("ok", `Signed in as ${esc(login)}.`)
        + `<div class="row"><button class="btn" data-act="publish">${S.published ? "Publish the changes to" : "Publish to"} ${esc(pagesUrl(login))}</button><button class="btn quiet sm" data-act="signOut">Sign out</button></div>`;
    } catch (e) {
      if (e.expired) sessionStorage.removeItem("gh_token");
      const area = $("#gh-area");
      if (area) area.innerHTML = status("warn", e.message) + (e.expired ? `<a class="btn" href="/api/auth/start">Sign in with GitHub</a>` : `<button class="btn quiet sm" data-act="retryGitHub">Try again</button>`);
    }
  },
};

// A fingerprint of what the page would contain, to tell whether the live page is out of date
function pageHash() {
  try { const t = JSON.stringify(assemble(S).raw); let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  catch (_) { return ""; }
}
const liveChanged = () => !!(S.published && S.published.hash && S.published.hash !== pageHash());
function liveCard() {
  const P = S.published;
  if (!P) return "";
  const when = new Date(P.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const changed = liveChanged();
  const how = P.via === "download"
    ? `<div class="row"><button class="btn" data-act="download">Download the updated page</button><button class="btn quiet sm" data-act="markLive">I've uploaded it</button></div><p class="hint">Upload it the same way as before; it replaces the old page.</p>`
    : S._ghOff ? `<div class="row"><button class="btn" data-act="download">Download the updated page</button></div><p class="hint">Upload it to the campaign's GitHub account the same way as before; it replaces the old page.</p>`
    : `<p class="hint">Use "Publish the changes" below. The address stays the same, and anyone who has the link sees the new version.</p>`;
  return `<div class="card live"><h2>Your live page</h2>
    <p><a href="${/^https:\/\//.test(P.url) ? esc(P.url) : "#"}" target="_blank" rel="noopener">${esc(P.url)}</a> · published ${esc(when)}</p>
    ${changed ? status("warn", "You've made changes since. The live page doesn't show them yet.", [], how) : status("ok", "The live page is up to date.", [], `<p class="hint">Change anything in any step and come back here to update it.</p>`)}</div>`;
}

// What's going live, at a glance, with a way to fix each part
function readyCard(res, raw) {
  const people = S.recipients.people.filter(p => p.to && !p.exclude);
  const letters = res.sections.find(x => x.name === "Letters"), sends = res.sections.find(x => x.name === "Send buttons");
  const guessed = people.filter(p => /guess/i.test(p.to_status || p.status || "")).length;
  const longLink = sends && sends.longest > 2000;
  const openSugg = S.review.findings.filter(f => f.state === "open").length;
  const row = (ok, text, key, fix) => `<li class="${ok ? "r-ok" : "r-todo"}"><span class="tick" aria-hidden="true">${ok ? "✓" : "!"}</span><span>${text}</span>${key ? `<button class="linkbtn" data-go="${stepOf(key)}">${fix}</button>` : ""}</li>`;
  const rows = [
    row(letters && letters.ok, letters && letters.ok ? "Automatic checks passed on every test letter." : "Some test letters have problems.", "write", letters && letters.ok ? "Read them again" : "Fix them"),
    ...(openSugg ? [row(false, `${openSugg} suggestion${openSugg === 1 ? "" : "s"} from the second opinion not looked at yet.`, "write", "Look at them")] : []),
    row(people.length > 0 && !guessed && (!sends || sends.ok), `${people.length} recipient${people.length === 1 ? "" : "s"} across ${raw.recipients.options.length} choice${raw.recipients.options.length === 1 ? "" : "s"}${guessed ? `, ${guessed} address${guessed === 1 ? "" : "es"} still to confirm` : ""}.`, "people", guessed ? "Confirm them" : "Edit recipients"),
    ...(longLink ? [row(false, "Some letters will be long email links (lots of recipients, or a long personal note). A few email apps don't open links that long, so supporters may need the Copy buttons. Fewer people in To and Cc helps.", "people", "Edit recipients")] : []),
    row(EMAIL_RE.test(S.brief.inbox), `A copy of every letter goes to <b>${esc(S.brief.inbox || "…")}</b>.`, "start", "Change"),
    ACCOUNT_RE.test(S.brief.account) ? row(true, `The page will be at <b>${esc(pagesUrl(S.brief.account))}</b>.`, "", "") : row(false, "Choose the campaign's GitHub account name under Publish.", "", ""),
  ];
  const all = rows.every(r => r.includes('"r-ok"'));
  return `<div class="card ready"><h2>${all ? "Ready to publish" : "Almost ready"}</h2><ul class="ready-list">${rows.join("")}</ul></div>`;
}

// Sample headlines on the design cards: shrink so the longest word fits on one line
const sampleTitle = () => (S.brief.title || "Save the library").split(" ").slice(0, 3).join(" ");
const fitSize = (max, room) => Math.max(11, Math.min(max, Math.floor(room / Math.max(...sampleTitle().split(" ").map(w => w.length), 1))));

// One-click starting points for the design step
const LOOKS = [
  { name: "Protest poster", palette: "Signal red", font: "poster", band: "solid", corners: "square", upper: true },
  { name: "Formal submission", palette: "Ink", font: "editorial", band: "paper", corners: "square" },
  { name: "Friendly neighbours", palette: "Teal", font: "friendly", band: "solid", corners: "round" },
  { name: "Loud and clear", palette: "Cobalt", font: "heavy", band: "solid", corners: "square" },
];

/* ---------- Your own element under the headline: describe it, an AI builds it, preview it here ---------- */
function visualCard() {
  const D = S.design, V = D.visual && D.visual.html ? D.visual : null;
  const ideas = [D.visualIdea && !V ? D.visualIdea : "", "A row of boxes, one for each week, with the affected ones highlighted", "One big number in large type, with a short line under it", "A simple before-and-after: two columns side by side"]
    .filter((x, i, a) => x && a.indexOf(x) === i).slice(0, 3);
  const how = (what) => `<ol class="how"><li>Copy the prompt.</li><li>Paste it into Claude or ChatGPT. Free plans work.</li><li>Paste the reply below${what}.</li></ol>`;
  if (!V) return `<details class="card" id="visual-card"><summary><h2>Add your own element</h2><span class="hint">Optional: the page works without one</span></summary>
      <div class="stack" style="margin-top:12px"><p class="hint">Describe something to sit under the headline, like a row of weeks, a big number or a timeline. Your AI builds it to match this page.</p>
      ${field("design.visualIdea", "Describe it", { area: true, placeholder: "e.g. a row of boxes, one for each week, with the affected ones highlighted" })}
      <div class="row idea-chips">${ideas.map(t => `<button class="chip-btn" data-act="visualIdea" data-text="${esc(t)}">${esc(t)}</button>`).join("")}</div>
      ${how(" and it appears in the preview")}
      <div class="row"><button class="btn" data-act="copyVisual">Copy prompt</button>${S.example ? `<button class="btn quiet sm" data-act="exampleReply" data-key="element">Use the example reply</button>` : ""}</div>
      <label class="f">Reply<textarea id="visualReply" class="paste" placeholder="Paste the whole reply here."></textarea></label>
      <div id="visual-msg" aria-live="polite"></div></div></details>`;
  return `<div class="card" id="visual-card"><h2>Your own element</h2>
      ${status("ok", "It's in the preview.", [], D.visual.removed ? `<p class="hint">${D.visual.removed} unsupported part${D.visual.removed === 1 ? " was" : "s were"} left out (scripts, images or links).</p>` : "")}
      ${field("design.visualChange", "Want it different?", { area: true, placeholder: "e.g. make the text bigger, and add a caption underneath" })}
      ${how(" to replace it")}
      <div class="row"><button class="btn" data-act="copyVisual">Copy prompt</button><button class="btn quiet sm" data-act="removeVisual">Remove it</button></div>
      <label class="f">Reply<textarea id="visualReply" class="paste" placeholder="Paste the whole reply here."></textarea></label>
      <div id="visual-msg" aria-live="polite"></div></div>`;
}
function useVisualReply(text) {
  const r = takeVisual(text, document);
  if (r.error) { $("#visual-msg").innerHTML = status("warn", r.error); return; }
  const src = (() => { const m = String(text).match(/```\s*html\b[^\n]*\n([\s\S]*?)```/i); const c = String(text).match(/```\s*css\b[^\n]*\n([\s\S]*?)(```|$)/i); return { html: m ? m[1].trim() : r.html, css: c ? c[1].trim() : "" }; })();
  S.design.visual = { html: r.html, css: r.css, removed: r.removed, src };
  S.design.visualChange = ""; S.design.hideVisual = false;
  save(); const y = scrollY; render(); scrollTo(0, y);
  toast("Added to the preview");
}

// Reads dropped or chosen files one by one; messages are shown together once all are done
async function readFiles(files) {
  const notes = [];
  for (const f of files) {
    if (f.size > 25e6) { notes.push(`${f.name} is too big to read here (over 25 MB). Paste the important parts instead.`); continue; }
    try { addMaterial(f.name, await fileToText(f)); }
    catch (err) { if (err.partial) addMaterial(f.name, err.partial); notes.push(err.message); }
  }
  const box = $("#mat-status");
  if (box && notes.length) box.innerHTML = status("warn", notes.length === 1 ? notes[0] : "Some files need a look:", notes.length > 1 ? notes : []);
}

/* ===================== Events ===================== */
function onBind(el) {
  const p = el.dataset.bind;
  let v = el.type === "checkbox" ? el.checked : el.dataset.lines !== undefined ? lines(el.value) : el.value;
  if (el.type === "radio") { if (!el.checked) return; v = el.value; }
  if (p === "brief.account") { v = v.trim(); S.brief.accountMade = false; }
  setPath(S, p, v);
  if (/^(plan|facts|gen|design\.visual)/.test(p)) lastCheck = null;
  const addr = p.match(/^recipients\.people\.(\d+)\.(to|cc)$/);
  if (addr) { const person = S.recipients.people[Number(addr[1])]; if (person[addr[2] + "_status"] === "confirmed") { person[addr[2] + "_status"] = "guessed"; const b = document.querySelector(`[data-status="${addr[1]}.${addr[2]}"]`); if (b) { b.classList.remove("on"); b.dataset.v = "confirmed"; b.setAttribute("aria-pressed", "false"); b.textContent = "Mark as checked"; } } }
  // Keep ids in step with labels until the wording has been written
  const m = p.match(/^plan\.(options|extra)\.(\d+)\.label$/);
  if (m && !S.gen.frame && !Object.keys(S.gen.args).length) {
    const list = S.plan[m[1]], it = list[Number(m[2])], all = [...S.plan.options, ...S.plan.extra];
    let base = slugId(v).split("-").filter(w => !/^(a|an|the|to|or|and|i|my|when|for|of|in|on|at|is|it|s|t)$/.test(w)).slice(0, 3).join("-") || "item", k = base, n = 2;
    while (all.some(x => x !== it && x.id === k)) k = base + "-" + n++;
    it.id = k;
  }
  if (p === "brief.account") { const as = $("#acct-status"); if (as) as.innerHTML = acctStatus(); const b = document.querySelector('[data-act="checkAccount"]'); if (b) b.disabled = !ACCOUNT_RE.test(v); const ac = $("#acct-check"); if (ac) ac.innerHTML = ""; }
  if (S.step === stepOf("people") && /^(recipients|brief\.inbox)/.test(p)) refreshPreview();
  if (S.step === stepOf("plan") && /^plan\.context\./.test(p)) { const smp = $(".sample"); if (smp) smp.textContent = `"I am ${S.plan.context.writer || "…"}." · "I ask ${S.plan.context.decider || "…"} to:"`; }
  if (S.step === stepOf("plan") && /^design\.strip\.cells$/.test(p)) { clearTimeout(onBind.t); onBind.t = setTimeout(() => { const y = scrollY; render(); scrollTo(0, y); }, 600); }
  if (p === "design.palette") S.design.custom = "";
  if (S.step === stepOf("publish") && /^page\./.test(p)) refreshDesign();
  if (S.step === stepOf("publish") && /^design\./.test(p)) { if (p === "design.custom" || p === "design.palette" || p === "design.font") { const y = scrollY; render(); scrollTo(0, y); } else refreshDesign(); }
  if (/^review\.readThrough$/.test(p)) render();
  const fm = p.match(/^plan\.fields\.(\d+)\.(kind|effect|who|place)$/);
  if (fm) {
    const f = S.plan.fields[Number(fm[1])];
    const allowed = { checks: ["paragraph"], choice: ["paragraph", "who"], text: ["sentence", "signature"] }[f.kind];
    if (!allowed.includes(f.effect)) f.effect = allowed[0];
    if (f.effect === "who" && !f.who) f.who = "describe";
    if (f.kind === "text") f.options = [];
    const y = scrollY; render(); scrollTo(0, y);
  }
  save();
  refreshNext();
}
// Re-draw the design preview without rebuilding the controls
function refreshDesign() {
  clearTimeout(refreshDesign.t);
  refreshDesign.t = setTimeout(() => {
    let raw, res;
    try { raw = assemble(S).raw; res = runChecks(raw, null, { seeds: 1 }); } catch (_) { return; }   // half-typed settings: keep the last preview
    if ($("#pv") && res.html) $("#pv").srcdoc = S._pvDark ? res.html.replace(/<html\b/, '<html data-theme="dark"') : res.html;
    // Only the newest link-preview image is shown, even if an older one finishes drawing later
    const n = refreshDesign.n = (refreshDesign.n || 0) + 1;
    drawPreview(raw).then(b => { if (b && n === refreshDesign.n && $("#og")) { const old = $("#og").src; $("#og").src = URL.createObjectURL(b); if (old.startsWith("blob:")) URL.revokeObjectURL(old); } }).catch(() => {});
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
  if (btn) { const ok = STEPS[S.step].done(); ok ? btn.removeAttribute("aria-disabled") : btn.setAttribute("aria-disabled", "true"); btn.disabled = false; const why = btn.previousElementSibling; if (why && why.classList.contains("hint")) why.hidden = ok; }
  renderNav();
}

const pasteTimers = {};   // one per paste box, so pasting into a second box doesn't cancel the first
function onPaste(el) {
  const key = el.dataset.paste;
  // A huge paste is still read (and refused with a message), but not saved: it would fill the browser's storage
  S.pastes[key] = el.value.length > 300000 ? "" : el.value; save();
  clearTimeout(pasteTimers[key]);
  pasteTimers[key] = setTimeout(() => {
    const out = $(`[data-result="${key}"]`);
    if (!out || !el.isConnected) return;
    if (!el.value.trim()) { out.innerHTML = ""; return; }
    const r = readReply(el.value);
    if (r.error) { out.innerHTML = status("bad", r.error, [], `<div class="row" style="margin-top:8px"><button class="btn sm" data-copy-fix="${key}" data-problems="${esc(JSON.stringify([r.error + (r.detail ? " (" + r.detail + ")" : "")]))}">Copy a fix-up message</button><span class="hint">Paste it into the same chat, then paste the new reply here.</span></div>`); return; }
    const d = r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data : {};
    const looks = d.findings ? "review" : (d.question || d.every_letter || d.context) ? "plan" : (d.points || d.subjects || d.topics || d.leads || d.ask_first) ? "write" : (/```\s*html/i.test(el.value) ? "element" : "");
    const NAMES = { plan: "the first prompt (setting it up)", write: "the second prompt (writing every version)", review: "the second-opinion prompt", element: "the element prompt on Design and publish" };
    if (looks !== key) {
      out.innerHTML = status("bad", looks ? `This looks like the reply to ${NAMES[looks]}, not this one.` : "That doesn't look like a reply to this prompt.", [], `<p>Nothing was changed. Copy this step's prompt into ${key === "review" ? "a new" : "the same"} chat, then paste the whole reply here.</p>`);
      return;
    }
    let res;
    try { res = HANDLERS[key](r.data); }
    catch (_) { out.innerHTML = status("bad", "Part of that reply is in an unexpected shape, so it couldn't be read.", [], `<p>Nothing was changed. Copy the prompt into the same chat again and paste the whole new reply here.</p>`); return; }
    if (res.problems.length) { out.innerHTML = status("bad", "Nearly. The reply has some gaps:", res.problems.slice(0, 10), `<div class="row" style="margin-top:8px"><button class="btn sm" data-copy-fix="${key}" data-problems="${esc(JSON.stringify(res.problems))}">Copy a fix-up message</button><span class="hint">Paste it into the same chat, then paste the new reply here.</span></div>`); return; }
    if (res.confirm) { out.innerHTML = status("warn", "Use this new suggestion?", [], `<p>It replaces your approved set-up and any letters already written.</p><div class="row"><button class="btn sm" data-act="replacePlan">Replace it</button><button class="btn quiet sm" data-act="keepPlan">Keep what I have</button></div>`); return; }
    if (key === "write") {
      // Each reply (or continuation) is merged in; clear the box ready for the next one
      S.pastes.write = ""; save(); render();
      const missing = res.missing || [];
      if (missing.length) { if (!S.example) openContinue(); } else toast("All written");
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
  // Ranking key points slows down a lot on very long text: past this size, only the newest part is ranked
  const LIMIT = 120000, long = m.text.length > LIMIT;
  const d = digest(long ? m.text.slice(-LIMIT) : m.text);
  if (long) setTimeout(() => toast("That's a lot of material: key points come from the most recent part. Paste anything important from earlier."), 2200);
  const old = new Map(m.points.map(p => [p.orig || p.text, p]));
  const own = m.points.filter(p => p.own);
  m.points = [...d.points.map(x => old.get(x.text) || x), ...own];
  m.phrases = d.phrases; m.dates = d.dates; m.emails = d.emails;
  render();
  toast(`Read ${name}`);
}

// Forget the GitHub sign-in in this tab and ask GitHub to cancel it
async function signOutGitHub() {
  const token = sessionStorage.getItem("gh_token");
  sessionStorage.removeItem("gh_token");
  if (token) try { await fetch("/api/auth/signout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }); } catch (_) {}
}
// Clearing the campaign returns to Start, with the address bar to match
function restart(profile) { S = fresh(); S.profile = profile; render(); history.replaceState({ step: 0 }, "", location.pathname + "#" + STEPS[0].key); window.scrollTo({ top: 0 }); }
const ACTIONS = {
  _publishLog: [],
  async checkAccount() {
    const a = S.brief.account.trim(), out = $("#acct-check");
    if (S.example) { out.innerHTML = status("ok", "In the example, the account is pretend, so there's nothing to check."); return; }
    out.innerHTML = `<p class="hint">Checking GitHub…</p>`;
    try {
      const r = await fetch("https://api.github.com/users/" + encodeURIComponent(a), { headers: { accept: "application/vnd.github+json" } });
      if (r.status === 404) { S.brief.accountMade = false; out.innerHTML = status("bad", `GitHub has no account called ${esc(a)} yet.`, [], "<p>Finish creating it (the guide shows how), check the spelling, then try again. New accounts can take a minute to appear.</p>"); }
      else if (r.ok) { const u = await r.json(); if (S.brief.account.trim().toLowerCase() !== a.toLowerCase()) return;   // the name changed while checking
        S.brief.accountMade = true; S.brief.accountChecked = u.login.toLowerCase(); S.brief.account = u.login; out.innerHTML = status("ok", `Found ${esc(u.login)} on GitHub.`); save(); if (STEPS[S.step].key === "publish") { const y = scrollY; render(); scrollTo(0, y); } else renderNav(); }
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
    S.recipients.choices = (S.recipients.choices || []).map(c => ({ ...c, groups: c.groups.filter(id => id !== gone.id) })).filter(c => c.groups.length);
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
  copyContinue(el) { copy(PROMPTS.write(), "Copied. Paste it into the same chat."); el.textContent = "Copied ✓"; },
  tidyAll() {
    let n = 0;
    const SENT = /(^|\.)(primary|extra|secondary|tails|topics|ask_first|leads|list|templates)(\.|$)|^fields\./;
    const fix = (t, path) => {
      let u = t.replace(/[ \t]{2,}/g, " ").replace(/\.{2}(?!\.)/g, ".").replace(/,\.|\.,/g, ".").replace(/;;/g, ";").replace(/(^|[\s(])i(?=[\s,.;:!?')]|$)/g, "$1I").trim();
      if (SENT.test(path) && !/answers|prose/.test(path)) u = u.charAt(0).toUpperCase() + u.slice(1);
      if (u !== t) n++;
      return u;
    };
    const walk = (o, path) => {
      if (Array.isArray(o)) o.forEach((v, i) => { if (typeof v === "string") o[i] = fix(v, path); else walk(v, path); });
      else if (o && typeof o === "object") Object.keys(o).forEach(k => { const p = path ? path + "." + k : k; if (typeof o[k] === "string") o[k] = fix(o[k], p); else walk(o[k], p); });
    };
    walk(S.gen, "");
    render(); toast(n ? `Tidied ${n} piece${n === 1 ? "" : "s"} of wording` : "Nothing needed tidying");
  },
  rewriteSubjects(el) {
    if (S.gen.phrasing) S.gen.phrasing.subjects = [];
    S._avoidWord = el.dataset.word || "";
    go(stepOf("write")); toast("Copy the message on this step to get new subject lines");
  },
  findText(el) {
    const q = el.dataset.q.replace(/^…|…$/g, "").trim();
    copy(q, "Copied. Edit it on Set it up or ask your AI to rewrite it.");
  },
  acceptAll() {
    let n = 0, miss = 0;
    S.review.findings.filter(f => f.state === "open").forEach(f => { const k = applyFix(S, f.quote, f.replacement); f.state = k ? "applied" : "missing"; k ? n++ : miss++; });
    render(); toast(`Accepted ${n} fix${n === 1 ? "" : "es"}${miss ? `; ${miss} couldn't be found` : ""}`);
  },
  nextSection() { const left = sectionsLeft(); if (left.length) { const el = document.getElementById("sec-" + left[0].key); el && el.scrollIntoView({ behavior: "smooth", block: "start" }); } },
  replacePlan() { if (S._pendingPlan) { acceptPlan(S._pendingPlan); S._pendingPlan = null; render(); toast("New set-up in. Have a look."); } },
  keepPlan() { S._pendingPlan = null; S.pastes.plan = ""; render(); },
  newChat() { copy(writePrompt(S), "Full prompt copied. Paste it into a new chat."); },
  addField() {
    S.plan.fields = S.plan.fields || [];
    let k = "field", n = 2; while (S.plan.fields.some(f => f.id === k)) k = "field-" + n++;
    S.plan.fields.push({ id: k, label: "", kind: "checks", effect: "paragraph", who: "", place: "more", prefix: "", placeholder: "", example: "", options: [], keep: true });
    render();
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
  darkPreview(el) { S._pvDark = !S._pvDark; el.textContent = S._pvDark ? "Light" : "Dark"; el.setAttribute("aria-pressed", S._pvDark); refreshDesign(); },
  look(el) { const L = LOOKS[Number(el.dataset.i)]; Object.assign(S.design, { palette: L.palette, custom: "", font: L.font, band: L.band, corners: L.corners, uppercase: L.upper ? "upper" : "as" }); save(); const y = scrollY; render(); scrollTo(0, y); },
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
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(z), download: `${raw.slug}.zip` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    if (!S.published || S.published.via === "download") { S._downloaded = true; const y = scrollY; render(); scrollTo(0, y); }
  },
  markLive() { S.published = { url: pagesUrl(S.brief.account), at: new Date().toISOString(), hash: pageHash(), via: "download" }; S._downloaded = false; save(); const y = scrollY; render(); scrollTo(0, y); toast("Marked as live"); },
  async publish(el) {
    if (ACTIONS.publish.busy) return;
    ACTIONS.publish.busy = true; if (el) el.disabled = true;
    try { await ACTIONS._publishNow(); } finally { ACTIONS.publish.busy = false; if (el && el.isConnected) el.disabled = false; }
  },
  async _publishNow() {
    const mine = S;   // if the group starts again mid-publish, don't write onto the new campaign
    const token = sessionStorage.getItem("gh_token");
    const { raw, ledger } = assemble(S);
    const res = runChecks(raw, ledger);
    if (!res.ok) { toast("Fix the problems first"); return; }
    // The progress log is kept outside the page re-renders, so it survives them
    const lines = []; const log = { insertAdjacentHTML: (_, h) => { lines.push(h); const el = $("#pub-log"); if (el) el.innerHTML = lines.join(""); } };
    ACTIONS._publishLog = lines;
    const say = (t) => { log.insertAdjacentHTML("beforeend", `<p class="hint">${esc(t)}</p>`); };
    const hashAtUpload = pageHash();   // what's going up now, before any edits made while GitHub builds
    try {
      const img = await drawPreview(raw);
      const out = await publishToGitHub(token, { html: res.html, image: img, title: raw.title }, say, ({ hasPage, theirs, url }) =>
        (S.published && S.published.url === url && !theirs.length) || confirm(theirs.length ? `This account's site already has other files (${theirs.slice(0, 4).join(", ")}${theirs.length > 4 ? "…" : ""}). Publishing puts this campaign's page in its place, and may stop the old site working. Go ahead?` : "There's already a page on this account. Replace it with this campaign?"));
      say("GitHub is building the page. This usually takes a minute or two…");
      const live = await waitUntilLive(token, out.login, out.repo, () => {}, out.at);
      if (S === mine) { S.published = { url: out.url, at: new Date().toISOString(), hash: hashAtUpload, via: "github" }; save(); renderNav(); }
      log.insertAdjacentHTML("beforeend", status(live ? "ok" : "warn", live ? "It's live." : "Uploaded. GitHub is still building it; try the link in a few minutes.", [], `<p><a href="${esc(out.url)}" target="_blank" rel="noopener">${esc(out.url)}</a></p>`));
    } catch (e) { log.insertAdjacentHTML("beforeend", status("bad", e.message)); }
  },
  backup() {
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([JSON.stringify(S, (k, v) => k.startsWith("_") ? undefined : v, 1)], { type: "application/json" })), download: `${(S.brief.account || "campaign").toLowerCase()}-backup.json` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  },
  restore() {
    const inp = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
    inp.onchange = async () => {
      const before = S;
      try {
        const raw = JSON.parse(await inp.files[0].text());
        if (!raw || typeof raw !== "object" || Array.isArray(raw) || !raw.brief || typeof raw.brief !== "object") throw new Error();
        if ((S.brief.title || S.material.points.length) && !confirm(`Replace "${S.brief.title || "this campaign"}" in this browser with the backup${raw.brief.title ? ` of "${raw.brief.title}"` : ""}?`)) return;
        S = hydrate(raw); render(); toast("Backup opened");
      }
      catch (_) { S = before; render(); toast("That isn't a backup file from this builder"); }
    };
    inp.click();
  },
  visualIdea(el) { S.design.visualIdea = el.dataset.text; save(); const t = document.querySelector('[data-bind="design.visualIdea"]'); if (t) { t.value = el.dataset.text; t.focus(); } },
  copyVisual() {
    const D = S.design, V = D.visual && D.visual.html ? D.visual : null;
    if (V ? !D.visualChange : !D.visualIdea) { toast(V ? "Say what to change first" : "Describe it first"); const t = document.querySelector(`[data-bind="design.${V ? "visualChange" : "visualIdea"}"]`); t && t.focus(); return; }
    copy(V ? designPrompt(S, D.visualIdea, V.src || V, D.visualChange) : designPrompt(S, D.visualIdea), "Prompt copied");
  },
  retryGitHub() { AFTER.publish(); },
  async signOut() { await signOutGitHub(); const y = scrollY; render(); scrollTo(0, y); toast("Signed out of GitHub"); },
  removeVisual() { S.design.visual = null; save(); const y = scrollY; render(); scrollTo(0, y); },
  async tryExample() {
    if (exampleLoading) return;
    if ((S.brief.title || S.material.points.length) && !confirm("Replace what's in this browser with the example campaign? Download a backup first if you want to keep it.")) return;
    // Built on a fresh state; the group's own campaign comes back if anything fails to load
    const before = S, profile = S.profile;
    S = fresh(); S.profile = { ...profile, groupName: "Ashgrove Community Garden" };
    S.example = true;
    Object.assign(S.brief, { title: "Keep Ashgrove Growing", inbox: "garden@example.org", account: "KeepAshgroveGrowing", accountMade: false, accountChecked: "" });
    toast("Loading the example…");
    exampleLoading = true;
    try {
      const get = async (f) => { const r = await fetch(EXAMPLE + f); if (!r.ok) throw new Error(f); return r.text(); };
      const texts = await Promise.all(["letter-from-association.txt", "members-meeting.md", "recipients.csv"].map(get));
      await addMaterial("letter-from-association.txt", await fileToText(new File([texts[0]], "letter-from-association.txt", { type: "text/plain" })));
      await addMaterial("members-meeting.md", await fileToText(new File([texts[1]], "members-meeting.md", { type: "text/plain" })));
      S.recipients.people.push(...parseRecipients(texts[2], S.recipients.groups));
    } catch (_) { S = before; save(); render(); toast("The example couldn't be loaded. Check your connection and try again."); return; }
    finally { exampleLoading = false; }
    go(1);
  },
  leaveExample() {
    if (!confirm("Leave the example and start your own campaign? The example is cleared from this browser.")) return;
    restart({ ...S.profile, groupName: "" });
  },
  async exampleReply(el) {
    if (exampleBusy) return;
    const key = el.dataset.key;
    exampleBusy = key !== "element"; el.disabled = true;
    if (exampleBusy) { const y = scrollY; render(); scrollTo(0, y); }
    try {
      for (const f of EXAMPLE_REPLIES[key]) {
        const r = await fetch(EXAMPLE + f); if (!r.ok) throw new Error(f);
        const text = await r.text();
        const area = key === "element" ? $("#visualReply") : document.querySelector(`[data-paste="${key}"]`);
        if (!area) break;
        area.value = text; area.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise(r => setTimeout(r, 900));
      }
    } catch (_) { toast("The example reply couldn't be loaded. Check your connection and try again."); }
    finally { const was = exampleBusy; exampleBusy = false; if (was) render(); document.querySelectorAll('[data-act="exampleReply"]').forEach(b => { b.disabled = false; }); }
  },
  reset() { if (confirm("Start again? This clears this campaign from this browser (your group's name is kept). Download a backup first if you might want it.")) restart(S.profile); },
};

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.tagName === "TEXTAREA") fitBox(t);
  if (t.dataset.oneline !== undefined && /\n/.test(t.value)) t.value = t.value.replace(/\s*\n\s*/g, " ");
  if (t.dataset.bind !== undefined && t.type !== "radio" && t.type !== "checkbox") onBind(t);
  else if (t.dataset.paste) onPaste(t);
  else if (t.id === "visualReply") { clearTimeout(t._t); t._t = setTimeout(() => t.value.trim() && useVisualReply(t.value), 400); }
  else if (t.dataset.fieldopts !== undefined) {
    const f = S.plan.fields[Number(t.dataset.fieldopts)], old = new Map(f.options.map(o => [o.label, o])), used = new Set(), prev = f.options.slice();
    const written = !!((S.gen.fields || {})[f.id]);
    f.options = lines(t.value).map((l, idx) => {
      const [label, after = ""] = l.split("|").map(x => x.trim());
      let k = (old.get(label) || {}).id || (written && prev[idx] && !used.has(prev[idx].id) ? prev[idx].id : "") || slugId(label).split("-").slice(0, 3).join("-") || "option", n = 2, b = k; while (used.has(k)) k = b + "-" + n++; used.add(k);
      return { id: k, label, point: f.effect === "paragraph" ? after : "", phrase: (f.effect === "who" && after ? after : label).toLowerCase() };
    });
    save();
  }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.bind !== undefined && (t.type === "radio" || t.type === "checkbox" || t.tagName === "SELECT")) onBind(t);
  if (t.dataset.group) { S.recipients.people[Number(t.dataset.group)].groups = [t.value]; save(); render(); }
  if (t.dataset.choice !== undefined) { const c = S.recipients.choices[Number(t.dataset.choice)]; c.groups = t.checked ? [...new Set([...c.groups, t.value])] : c.groups.filter(x => x !== t.value); save(); refreshPreview(); }
  if (t.dataset.fx !== undefined) {
    const f = S.plan.fields[Number(t.dataset.fx)], [eff, w] = t.value.split(":");
    f.effect = eff; f.who = w || ""; if (w === "unit" && !f.prefix) f.prefix = "in";
    save(); const y = scrollY; render(); scrollTo(0, y);
  }
  if (t.dataset.pv !== undefined) { S._previewChoice = Number(t.dataset.pv); refreshPreview(); }
  if (t.id === "files") readFiles([...t.files]);
  if (t.dataset.csv && t.files[0]) t.files[0].text().then(txt => { const box = $(`[data-import="${t.dataset.csv}"]`); box.querySelector("textarea").value = txt; ACTIONS.importPeople({ dataset: { g: t.dataset.csv } }); });
});
document.addEventListener("focusout", (e) => {
  const t = e.target;
  if (t.dataset && t.dataset.edit) { const pt = getPath(S, t.dataset.edit.replace(/\.text$/, "")); if (pt && !pt.orig) pt.orig = pt.text; setPath(S, t.dataset.edit, t.textContent.trim()); save(); }
  if (t.dataset && t.dataset.bind && /people\.\d+\.(to|cc)$/.test(t.dataset.bind)) {
    const [, i, k] = t.dataset.bind.match(/people\.(\d+)\.(to|cc)$/), p = S.recipients.people[Number(i)];
    const bad = k === "to" ? (p.to && !EMAIL_RE.test(p.to.trim())) || (!p.to && p.cc) : p.cc && !EMAIL_RE.test(p.cc.trim());
    bad ? t.setAttribute("aria-invalid", "true") : t.removeAttribute("aria-invalid");
    refreshNext();
  }
  if (t.dataset && t.dataset.fieldopts !== undefined) render();
});
document.addEventListener("click", (e) => {
  if (e.target.closest('a[href="/api/auth/start"]')) sessionStorage.setItem("auth_pending", "1");
  const ok = e.target.closest("[data-ok]"), unok = e.target.closest("[data-unok]"), selb = e.target.closest("[data-sel]");
  if (ok) { approveSection(ok.dataset.ok); return; }
  if (unok) { S.plan.ok[unok.dataset.unok] = false; S.plan.approved = false; const y = scrollY; render(); scrollTo(0, y); return; }
  if (selb) { S._sel = selb.dataset.sel; const y = scrollY; render(); scrollTo(0, y); return; }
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
  readFiles([...e.dataTransfer.files]);
});

/* ===================== "Your AI stopped partway" pop-up ===================== */
function openContinue() {
  const dlg = $("#guide");
  const todo = writingParts().filter(p => !p.ok).map(p => p.label);
  const done = writingParts().filter(p => p.ok).length;
  dlg.innerHTML = `<div class="guide-in"><div class="guide-head"><h2>Your AI stopped partway</h2><button class="btn quiet sm" data-close>Close</button></div>
    <div class="guide-body">
      <p class="guide-text">Free plans often cut long replies short. Your ${done} finished part${done === 1 ? " is" : "s are"} saved. To get the rest:</p>
      <div class="cont-steps">
        <div><span class="howto-n">1</span><b>Copy a short message</b><button class="btn" data-act="copyContinue">Copy the message</button></div>
        <div><span class="howto-n">2</span><b>Send it in the same chat</b>
          <div class="mini-chat" aria-hidden="true"><div class="bubble ai">…here are the points for the first answers.</div><div class="bubble you">Thanks. Your reply stopped before the end. Please carry on with just the missing parts…</div><div class="mini-input">Send ↵</div></div></div>
        <div><span class="howto-n">3</span><b>Paste the new reply here</b><div class="mini-paste" aria-hidden="true">Paste the whole reply here.</div></div>
      </div>
      <details><summary class="hint">What's still missing (${todo.length})</summary><ul class="todo">${todo.map(t => `<li>${esc(t)}</li>`).join("")}</ul></details>
    </div>
    <div class="guide-foot"><span class="hint">Use the same chat, so it remembers the rest.</span><button class="btn" data-close>Got it</button></div></div>`;
  dlg.onclick = (e) => { if (e.target === dlg || e.target.closest("[data-close]")) { dlg.close(); const r = $('[data-round="write"]'); r && r.scrollIntoView({ behavior: "smooth" }); } };
  dlg.showModal();
}

/* ===================== Guide pop-up ===================== */
function openGuide(name) {
  const g = GUIDES[name]; let i = 0;
  const dlg = $("#guide");
  const acct = S.brief.account || "YourCampaign";
  const fill = (t) => t.replace(/\{account\}/g, esc(acct.toLowerCase())).replace(/\{Account\}/g, esc(acct));
  const draw = () => {
    const st = g.steps[i];
    dlg.innerHTML = `<div class="guide-in"><div class="guide-head"><h2>${g.title}</h2><button class="btn quiet sm" data-close>Close</button></div>
      <div class="guide-body"><h3>${st.title}</h3><p class="guide-text">${fill(st.text)}</p>
        ${st.img ? `<div class="guide-shot"><img src="${st.img}" alt="${esc(st.title)}" onerror="this.parentNode.hidden=true"></div>` : ""}</div>
      <div class="guide-foot"><button class="btn quiet" data-prev${i ? "" : " disabled"}>Back</button><div class="dots" role="img" aria-label="Step ${i + 1} of ${g.steps.length}">${g.steps.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("")}<span class="dots-n" aria-hidden="true">${i + 1} of ${g.steps.length}</span></div>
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
  // Back from signing in: the sign-in page left the token in this tab and asked to land on publishing
  if (sessionStorage.getItem("gh_fresh")) { sessionStorage.removeItem("gh_fresh"); if (STEPS.slice(0, stepOf("publish")).every(st => st.done())) S.step = stepOf("publish"); }
  sessionStorage.removeItem("auth_pending");
  // Sign-in errors arrive as codes, so a crafted link can't put its own words on screen
  const AUTH_ERRORS = { setup: "GitHub sign-in isn't set up on this builder yet. Use Download instead.", cancelled: "GitHub sign-in was cancelled.", expired: "Sign-in expired. Please try again.", unreachable: "Couldn't reach GitHub. Please try again.", rejected: "GitHub didn't accept the sign-in. Please try again." };
  if (h.get("auth_error")) {
    if (STEPS.slice(0, stepOf("publish")).every(st => st.done())) S.step = stepOf("publish");
    const msg = Object.prototype.hasOwnProperty.call(AUTH_ERRORS, h.get("auth_error")) ? AUTH_ERRORS[h.get("auth_error")] : "Sign-in didn't work. Please try again.";
    setTimeout(() => toast(msg), 300);
  }
  if (h.has("auth_error")) history.replaceState(null, "", location.pathname);
  const wantsExample = new URLSearchParams(location.search).has("try");
  history.replaceState({ step: S.step }, "", location.pathname + "#" + STEPS[S.step].key);
  render();
  // "Try the example" links from the landing page open straight into it
  if (wantsExample && !S.example) ACTIONS.tryExample();
  // Another tab changed the campaign: take its version rather than overwrite it later
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try { const step = S.step; S = hydrate(JSON.parse(e.newValue)); S.step = step; render(); toast("Updated from another tab"); } catch (_) {}
  });
  if (localStorage.getItem(KEY)) { savedAt = Date.now(); showSaved(); }
})();
