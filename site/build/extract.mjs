// Pulls key points out of a group's existing material (PDF, Word, text) entirely in the browser,
// so a short digest can go into the prompts. No AI model: sentences are ranked with TextRank
// (sentences that share words with many others matter more), phrases with RAKE-style scoring,
// and dates, numbers and email addresses are picked out with patterns.

const STOP = new Set("a about above after again against all am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves also may might must shall us its it's i'm we're they're don't can't won't".split(" "));

const PDFJS = "/vendor/pdf.min.mjs";
const PDFJS_WORKER = "/vendor/pdf.worker.min.mjs";
const MAMMOTH = "/vendor/mammoth.browser.min.js";

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Couldn't load " + src)); document.head.append(s); });
}

export async function fileToText(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) {
    const pdfjs = await import(PDFJS);
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      const lines = c.items.map(it => it.str + (it.hasEOL ? "\n" : " ")).join("").split("\n");
      // Re-join lines the PDF wrapped: a long line without closing punctuation continues on the next
      const max = Math.max(...lines.map(l => l.trim().length), 1), out = [];
      lines.forEach(l => { const prev = out[out.length - 1]; if (prev != null && prev.trim().length > 0.6 * max && !/[.!?:;]\s*$/.test(prev) && l.trim()) out[out.length - 1] = prev.trimEnd() + " " + l.trim(); else out.push(l); });
      pages.push(out.join("\n"));
    }
    const total = doc.numPages;
    await doc.destroy();
    const text = fixLigatures(pages.join("\n\n"));   // PDFs often split ligatures ("re fl ects")
    if (!text.replace(/\s+/g, "").length) throw new Error(`${file.name} has no text to read. It may be a scan or photo: copy the words from it and paste them in instead.`);
    if (total > 60) throw Object.assign(new Error(`Read the first 60 of ${total} pages of ${file.name}. Paste anything important from later pages.`), { partial: text });
    return text;
  }
  if (name.endsWith(".docx")) {
    if (!window.mammoth) await loadScript(MAMMOTH);
    return (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  }
  if (/\.(txt|md|csv|tsv|html?|eml)$/.test(name) || file.type.startsWith("text/")) {
    const t = await file.text();
    if (/\.html?$/.test(name)) return htmlToText(t);
    if (/\.(csv|tsv)$/.test(name)) return tableToText(t, name.endsWith(".tsv") ? "\t" : ",");
    return t;
  }
  throw new Error(`Can't read ${file.name}. Try PDF, Word (.docx) or text.`);
}

const KEEP = "\u2063";
const CONSULT = /\b(not|never|weren'?t|wasn'?t|without|nobody|no one)\b.{0,50}\b(consult|ask|told|involv|heard)|no (public )?(consultation|submission)|(consultation|submission)[^.]{0,40}\bnot\b|didn'?t ask/i;   // marks a line that must stay one point (a petition comment)
const fixLigatures = (t) => t.replace(/(\w|\() (ffi|ffl|fi|fl|ff) (?=[a-z])/g, "$1$2");

// Web pages: drop menus, headers, footers and scripts; keep table rows as readable lines
function htmlToText(t) {
  const doc = new DOMParser().parseFromString(t, "text/html");
  doc.querySelectorAll("script, style, nav, header, footer, aside, noscript, form, button").forEach(e => e.remove());
  doc.querySelectorAll("table").forEach(tb => {
    const rows = [...tb.querySelectorAll("tr")].map(tr => [...tr.children].map(c => c.textContent.trim()));
    const head = tb.querySelector("th") ? rows.shift() : null;
    const text = rows.map(r => head && r.length > 1 ? `${r[0]}: ${r.slice(1).map((v, i) => `${head[i + 1] || ""} ${v}`.trim()).join("; ")}.` : r.filter(Boolean).join(" · ")).join("\n");
    const p = doc.createElement("p"); p.textContent = text; tb.replaceWith(p);
  });
  doc.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, div, br").forEach(e => e.append("\n"));
  doc.querySelectorAll("p").forEach(e => { e.textContent = e.textContent.replace(/\n(?!$)/g, "\n"); });
  return (doc.body.textContent || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
}

// Spreadsheets of comments or submissions: each row becomes one line, the longest cell first
function tableToText(t, sep) {
  const rows = t.replace(/\r\n?/g, "\n").split("\n").filter(l => l.trim()).map(l => splitRow(l, sep));
  if (rows.length < 2) return t;
  return rows.slice(1).map(r => {
    const cells = r.map(c => c.trim()).filter(Boolean);
    if (!cells.length) return "";
    const main = cells.reduce((a, b) => (b.length > a.length ? b : a));
    const rest = cells.filter(c => c !== main);
    return KEEP + `${rest.length ? rest.join(", ") + ": " : ""}${main.replace(/\s*$/, "")}${/[.!?"”]$/.test(main) ? "" : "."}`;
  }).join("\n");
}
function splitRow(line, sep) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}

const words = (s) => (s.toLowerCase().match(/[a-z][a-z'-]+/g) || []).filter(w => !STOP.has(w) && w.length > 2);
const stem = (w) => w.replace(/(ing|edly|ed|ly|es|s)$/, "");

// Lines that are never campaign content: headers, greetings, sign-offs, signatures, footers
const NOISE = [
  /^(from|to|cc|bcc|sent|date|subject|re|fw|fwd|reply-to)\s*:/i,
  /^(dear|hi|hello|hey|regards|kind regards|best|best regards|thanks|thank you|cheers|sincerely|yours|warm regards)\b[^.]{0,60}[,.!]?$/i,
  /^[-_=*~]{3,}|-{3,}\s*(forwarded|original) message/i,
  /\b(confidential|legally privileged|intended only for|received (it|this) in error|cricos|abn \d|acknowledges the traditional (custodians|owners))\b/i,
  /^©|copyright \d{4}|all rights reserved/i,
  /^(on .{5,80} wrote:)$/i,
  /^(ph|phone|mob|mobile|tel|fax|m|t|p)\b[.:]?\s*[+(\d]/i,
];
const isNoise = (l) => {
  if (NOISE.some(re => re.test(l)) || (l.match(/\|/g) || []).length >= 2) return true;
  const letters = l.replace(/[^A-Za-z]/g, ""), upper = l.replace(/[^A-Z]/g, "");
  if (letters.length > 12 && upper.length / letters.length > 0.7) return true;          // ALL-CAPS banners
  if (/\s[—–]\s/.test(l) && !/[.!?]$/.test(l) && l.length < 140) return true;          // "Title — subtitle" lines
  if (/:$/.test(l) && l.length < 120) return true;                                      // "They told us how they use it:"
  const words = l.split(/\s+/).filter(w => /^[A-Za-z]/.test(w));
  if (!/[.!?]$/.test(l) && l.length < 80 && !/:\s*[\d$]/.test(l) && words.length >= 3 && words.filter(w => /^[A-Z]/.test(w)).length / words.length >= 0.5) return true;   // Title-style headings
  return false;
};

// Split into sentences, respecting line breaks and dropping noise
export function splitSentences(text) {
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n/)
    .map(l => l.replace(/^(\s*>)+\s?/, "")                         // quoted email replies
      .replace(/^\[\d{1,2}\/\d{1,2}\/\d{2,4},? [^\]]{4,14}\]\s*/, "") // chat export timestamps
      .replace(/^(#{1,6}|[-*•·]|\d+(\.\d+)*[.)]?)\s+/, "")         // markdown headings, bullets, numbering
      .trim())
    .filter(l => l && !isNoise(l));
  // Re-join lines wrapped mid-sentence: no closing punctuation, and the next line continues it
  const joined = [];
  for (const l of blocks) {
    const prev = joined[joined.length - 1];
    if (prev && !/[.!?:;)"”]$/.test(prev) && /^[a-z(]/.test(l)) joined[joined.length - 1] += " " + l;
    else joined.push(l);
  }
  return joined
    // Headings: short, no closing punctuation, no figures
    .filter(b => /[.!?;:"”)]$/.test(b) || /\d/.test(b) || b.length > 90)
    .flatMap(b => b.startsWith(KEEP) ? [b.slice(1)] : b.replace(/\s+/g, " ").replace(/([.!?])\s+(?=[A-Z0-9"“($])/g, "$1\u0001").split("\u0001"))
    .map(s => s.trim()).filter(s => s.length >= 25 && s.length <= 400 && /[a-z]/.test(s));
}

// TextRank over sentences: similarity = shared stemmed words, normalised by length
export function rankSentences(sentences, max = 15) {
  const toks = sentences.map(s => new Set(words(s).map(stem)));
  const n = sentences.length;
  if (!n) return [];
  const W = Array.from({ length: n }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    let shared = 0; toks[i].forEach(w => { if (toks[j].has(w)) shared++; });
    if (!shared) continue;
    const sim = shared / (Math.log(toks[i].size + 1) + Math.log(toks[j].size + 1));
    W[i][j] = W[j][i] = sim;
  }
  const out = W.map(r => r.reduce((a, b) => a + b, 0));
  let score = new Float32Array(n).fill(1);
  for (let it = 0; it < 30; it++) {
    const next = new Float32Array(n).fill(0.15);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (W[j][i] && out[j]) next[i] += 0.85 * score[j] * W[j][i] / out[j];
    score = next;
  }
  // Favour sentences with numbers or dates a little: they're the checkable specifics
  const fact = (s) => {
    let w = /[$%€£]|\d{2,}/.test(s) ? 1.6 : /\d/.test(s) ? 1.25 : 1;
    if (/\b(not|never|weren'?t|wasn'?t|without|nobody|no one)\b.{0,50}\b(consult|ask|told|involv|heard)|no (public )?(consultation|submission)|(consultation|submission)[^.]{0,40}\bnot\b|didn'?t ask/i.test(s)) w *= 2.2;   // people weren't asked
    if (/\b(is committed to|will (deliver|work collaboratively)|sets out the strategic|applies to all|will be reviewed|next review|should be read in conjunction)\b/i.test(s)) w *= 0.4;   // policy boilerplate
    if (/\b(cuts?|cutting|lose|losing|positions|jobs|redundan|ratio|per week|per night|increas|rise|withdrawn|clos)/i.test(s) && /\d/.test(s)) w *= 1.5;  // concrete losses
    if (/^(questions|enquiries|for more information|contact|if you have questions)\b|can be (directed|sent|contacted)/i.test(s)) w *= 0.3;           // contact lines
    if (/\b(elderly|older (people|residents)|children|kids|bab(y|ies)|famil(y|ies)|disab|wheelchair|carers?|vulnerable|patients|pupils|school|class(es)?|community|volunteers?)\b/i.test(s)) w *= 1.6;   // the people affected
    if (/\b(survey|report|study|petition|data|figures)\b/i.test(s)) w *= 1.7;                                                                  // evidence
    if (/^(someone|somebody|people are saying|apparently)\b|\brumou?rs?\b|\b(i|we|someone) heard\b/i.test(s)) w *= 0.25;                     // hearsay
    if (/^(present|apologies|attendees|attendance|chair(ed)?|minutes|agenda|item \d)\b\s*[:\-]/i.test(s)) w *= 0.3;                          // meeting-minutes boilerplate
    if (/^[A-Z][a-z]+: [a-z]/.test(s) || /\b(lol|tmrw|omg)\b|!!|\?\?/i.test(s)) w *= 0.4;                                                         // chat messages
    return w;
  };
  const unchecked = (t) => /check (whether|if) (this|that|it) is (accurate|true|correct)|not (yet )?(verified|confirmed|checked)|unconfirmed|unverified/i.test(t);
  const ranked = sentences.map((s, i) => ({ s, i, score: score[i] * fact(s) * (unchecked(s) || (sentences[i + 1] && unchecked(sentences[i + 1])) ? 0.15 : 1) })).sort((a, b) => b.score - a.score);
  const picked = [];
  for (const r of ranked) {
    if (picked.length >= max) break;
    const tk = toks[r.i];
    // skip near-duplicates of something already picked
    // Near-duplicates are skipped, but sentences with different figures ("Studio: $389…" vs "Shared room: $259…") aren't duplicates
    const nums = (t) => (t.match(/\d[\d,.]*/g) || []).join(" ");
    if (picked.some(p => { if (nums(p.s) !== nums(r.s)) return false; let sh = 0; tk.forEach(w => { if (toks[p.i].has(w)) sh++; }); return sh / Math.max(1, Math.min(tk.size, toks[p.i].size)) > 0.7; })) continue;
    picked.push(r);
  }
  return picked.sort((a, b) => a.i - b.i).map(r => r.s);   // back in reading order
}

// RAKE-style key phrases: runs of non-stopwords, scored by word degree/frequency
export function keyPhrases(text, max = 12) {
  const freq = {}, degree = {}, phrases = {};
  text.toLowerCase().split(/[.,;:!?()\n"“”]+/).forEach(chunk => {
    let cur = [];
    const flush = () => { if (cur.length && cur.length <= 4) { const p = cur.join(" "); phrases[p] = (phrases[p] || 0) + 1; cur.forEach(w => { freq[w] = (freq[w] || 0) + 1; degree[w] = (degree[w] || 0) + cur.length; }); } cur = []; };
    (chunk.match(/[a-z][a-z'-]*|\d[\d,./-]*/g) || []).forEach(w => { if (STOP.has(w) || w.length < 3) flush(); else cur.push(w); });
    flush();
  });
  return Object.entries(phrases)
    .filter(([p]) => p.includes(" ") || phrases[p] > 2)
    .map(([p, n]) => [p, p.split(" ").reduce((a, w) => a + degree[w] / freq[w], 0) * Math.log(1 + n)])
    .sort((a, b) => b[1] - a[1]).slice(0, max).map(([p]) => p);
}

export function specifics(text) {
  const dates = text.match(/\b(\d{1,2}(st|nd|rd|th)?\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(\s+\d{4})?|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}\b(?!\d)(,\s*\d{4})?|(Semester|Trimester|Term)\s+\d,?\s+\d{4}|\b20\d{2}\b)/g) || [];
  const emails = text.match(/[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  return { dates: [...new Set(dates)].slice(0, 12), emails: [...new Set(emails.map(e => e.toLowerCase()))].slice(0, 20) };
}

// Short material: every sentence, in order, with the strongest ticked. Long material: the top 40.
export function digest(text) {
  const sentences = splitSentences(text);
  // Tick a first pass: up to 18, and never more than about 70% of short material
  const top = new Set(rankSentences(sentences, Math.min(18, Math.ceil(sentences.length * (sentences.length <= 12 ? 0.8 : 0.7)))));
  // Anything saying people weren't asked or consulted is always ticked: it's usually the heart of a campaign
  sentences.filter(t => CONSULT.test(t) && !/check (whether|if)/i.test(t)).forEach(t => top.add(t));
  // A sentence that only makes sense after the one before it ("Letters should say so", "This means…") goes with it
  const leansBack = (t) => /^(this|that|it|these|those|so|which|letters should say so)\b/i.test(t) || /\bsay so\b/i.test(t);
  sentences.forEach((t, i) => { if (i && leansBack(t) && (top.has(t) || top.has(sentences[i - 1]))) { top.add(t); top.add(sentences[i - 1]); } });
  const shown = sentences.length <= 40 ? sentences : rankSentences(sentences, 40);
  return { points: shown.map(t => ({ text: t, keep: top.has(t) })), phrases: keyPhrases(text), ...specifics(text), sentenceCount: sentences.length };
}
