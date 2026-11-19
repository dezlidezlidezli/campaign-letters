// Pulls key points out of a group's existing material (PDF, Word, text) entirely in the browser,
// so a short digest can go into the prompts. No AI model: sentences are ranked with TextRank
// (sentences that share words with many others matter more), phrases with RAKE-style scoring,
// and dates, numbers and email addresses are picked out with patterns.

const STOP = new Set("a about above after again against all am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves also may might must shall us its it's i'm we're they're don't can't won't".split(" "));

const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";
const PDFJS_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
const MAMMOTH = "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js";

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
      pages.push(c.items.map(it => it.str + (it.hasEOL ? "\n" : " ")).join(""));
    }
    return pages.join("\n\n");
  }
  if (name.endsWith(".docx")) {
    if (!window.mammoth) await loadScript(MAMMOTH);
    return (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  }
  if (/\.(txt|md|csv|html?|eml)$/.test(name) || file.type.startsWith("text/")) {
    const t = await file.text();
    return /\.html?$/.test(name) ? new DOMParser().parseFromString(t, "text/html").body.innerText : t;
  }
  throw new Error(`Can't read ${file.name}. Try PDF, Word (.docx) or text.`);
}

const words = (s) => (s.toLowerCase().match(/[a-z][a-z'-]+/g) || []).filter(w => !STOP.has(w) && w.length > 2);
const stem = (w) => w.replace(/(ing|edly|ed|ly|es|s)$/, "");

// Split into sentences, respecting line breaks; drop email headers, greetings and sign-offs.
export function splitSentences(text) {
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n/)
    .map(l => l.trim())
    .filter(l => l && !/^(from|to|cc|bcc|sent|date|subject|re|fw|fwd)\s*:/i.test(l) && !/^(dear|hi|hello|regards|kind regards|best|thanks|thank you|cheers|sincerely|yours)\b[^.]{0,60}[,.!]?$/i.test(l));
  // Re-join lines that were wrapped mid-sentence (a line not ending in punctuation followed by a lowercase start)
  const joined = [];
  for (const l of blocks) {
    if (joined.length && !/[.!?:;)"”]$/.test(joined[joined.length - 1]) && /^[a-z(]/.test(l)) joined[joined.length - 1] += " " + l;
    else joined.push(l);
  }
  return joined.flatMap(b => b.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z0-9"“($])/))
    .map(s => s.trim()).filter(s => s.length >= 30 && s.length <= 400 && /[a-z]/.test(s));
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
  const fact = (s) => /[$%€£]|\d{2,}/.test(s) ? 1.6 : /\d/.test(s) ? 1.25 : 1;
  const ranked = sentences.map((s, i) => ({ s, i, score: score[i] * fact(s) })).sort((a, b) => b.score - a.score);
  const picked = [];
  for (const r of ranked) {
    if (picked.length >= max) break;
    const tk = toks[r.i];
    // skip near-duplicates of something already picked
    if (picked.some(p => { let sh = 0; tk.forEach(w => { if (toks[p.i].has(w)) sh++; }); return sh / Math.max(1, Math.min(tk.size, toks[p.i].size)) > 0.7; })) continue;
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
  const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  return { dates: [...new Set(dates)].slice(0, 12), emails: [...new Set(emails.map(e => e.toLowerCase()))].slice(0, 20) };
}

// Short material: every sentence, in order, with the strongest ticked. Long material: the top 40.
export function digest(text) {
  const sentences = splitSentences(text);
  const top = new Set(rankSentences(sentences, 15));
  const shown = sentences.length <= 40 ? sentences : rankSentences(sentences, 40);
  return { points: shown.map(t => ({ text: t, keep: top.has(t) })), phrases: keyPhrases(text), ...specifics(text), sentenceCount: sentences.length };
}
