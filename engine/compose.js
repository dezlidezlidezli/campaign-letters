/* Letter composer: a pure function of (campaign data, seed, form inputs).
   Used by the campaign page itself, by the builder's in-browser checks, and by the tests.
   No DOM access here. */
function composeLetter(C, seed, v) {
  const SHAPES = ["standard", "personal", "short", "askfirst"];
  const CONTRACT = [[/\bI am\b/g, "I'm"], [/\bdo not\b/g, "don't"], [/\bDo not\b/g, "Don't"], [/\bcannot\b/g, "can't"], [/\bwould not\b/g, "wouldn't"], [/\bis not\b/g, "isn't"], [/\bhave not\b/g, "haven't"], [/\bIt is\b/g, "It's"], [/\bit is\b/g, "it's"], [/\bI have\b/g, "I've"], [/\bI would\b/g, "I'd"], [/\bdoes not\b/g, "doesn't"], [/\bare not\b/g, "aren't"], [/\bwill not\b/g, "won't"], [/\bwere not\b/g, "weren't"]];
  const EXPAND = [[/\bI'm\b/g, "I am"], [/\bdon't\b/g, "do not"], [/\bDon't\b/g, "Do not"], [/\bcan't\b/g, "cannot"], [/\bI'd\b/g, "I would"], [/\bI've\b/g, "I have"], [/\bIt's\b/g, "It is"], [/\bisn't\b/g, "is not"], [/\bweren't\b/g, "were not"]];
  const NAME_SLOT = "[Your first name]";
  // "more" variety (builder campaigns): see the notes further down
  const MORE = C.variety === "more";
  const P = C.pools, ARGS = C.arguments, LEAD = C.lead.options, IDENT = C.identities, W = C.writer;
  const CLOSES = P.closings.long.concat(P.closings.short);
  const REQUIRED_ASK = C.asks.find(a => a.required);
  const OPTIONAL_ASKS = C.asks.filter(a => !a.required);

  // FNV-1a 32-bit hash: same seed + key always gives the same number
  const hash = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
  const pick = (key, arr) => arr[hash(seed + ":" + key) % arr.length];
  const chance = (key, p) => hash(seed + "?" + key) / 4294967296 < p;
  const shuffled = (arr, key) => arr.slice().sort((a, b) => hash(seed + key + a.id) - hash(seed + key + b.id));
  // Oxford comma when items themselves contain "and", so "rest and recover, and visit family" stays readable
  const listJoinOx = (a) => a.length < 2 ? (a[0] || "") : a.slice(0, -1).join(", ") + (a.length > 2 || a.some(x => / and /.test(x)) ? ", and " : " and ") + a[a.length - 1];
  const listJoin = (a) => a.length <= 1 ? (a[0] || "") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
  const fill = (t, vars) => t.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m));

  const name = (v.name || "").trim(), uid = (v.uid || "").trim(), stage = v.stage || "", college = v.college || "", own = (v.own || "").trim();
  // Answers labelled for one kind of writer ("Staff: I work weekend shifts") only count for that kind
  const uses = (v.uses || []).filter(id => { const o = (C.lead.options || []).find(x => x.id === id); return !o || !o.for || o.for === v.stage; }), idents = v.idents || [], plans = !!v.plans;
  const opt = C.recipients.find(o => o.id === v.option) || C.recipients[0];
  const toList = opt.to, ccList = opt.cc;

  // The lead answers decide the argument: one leads, up to max_supporting more become
  // supporting points, and the "always" arguments are always made.
  const useArgs = shuffled(LEAD.filter(u => uses.includes(u.id)), "lead").map(u => u.argument);
  const primaryId = useArgs[0] || C.fallback_primary;
  // Someone writing for another person has no "I use it to…" paragraph, so their other ticks become supporting points
  const forOtherEarly = MORE && v.stage && (C.third_party || []).includes(v.stage);
  const secIds = MORE ? (forOtherEarly ? useArgs.slice(1, 1 + C.lead.max_supporting) : []) : useArgs.slice(1, 1 + C.lead.max_supporting);
  C.always.forEach(a => { if (a !== primaryId) secIds.push(a); });
  C.sometimes.forEach(s => { if (chance("gen-" + s.argument, s.chance)) secIds.push(s.argument); });

  // "more" variety (builder campaigns): extra letter shapes, merged paragraphs, varying numbers of
  // supporting points, mixed contractions and reordered asks, so letters read like different people.
  // Parents, family or carers writing about someone else: keep to the versions about people in general
  const forOther = MORE && stage && (C.third_party || []).includes(stage);
  // Builder campaigns: only answers the writer ticked may be told as "I…"; points from answers they didn't tick
  // use the versions about people in general (a staff member never says "I fit my study around my job")
  const ANSWER_ARGS = new Set(LEAD.map(u => u.argument));
  const FP = /\b(I|I'm|I've|I'd|me|Me|my|My|myself|mine)\b/;
  // Points every letter makes aren't the writer's own story either: they use the general versions too
  // A supporting sentence is read on its own: versions starting "Those…", "It…" lean on something that may not be there
  const standalone = (arr) => { if (!MORE) return arr; const g = (arr || []).filter(t => !/^(Those|These|This|That|It|They|Such|There)\b/.test(t)); return g.length ? g : arr; };
  const notMeFor = (arr, id) => { if (MORE && !useArgs.includes(id)) { const g = (arr || []).filter(t => !FP.test(t)); if (g.length) return g; } return notMe(arr); };
  const notMe = (arr) => forOther && arr.length > 1 ? arr.filter(t => !/\b(I|I'm|I've|I'd|me|Me|my|My|myself|mine)\b/.test(t)).concat([]).filter(Boolean) : arr;
  const shape = pick("shape", MORE ? SHAPES.concat(["story", "brief"]) : SHAPES);
  const plain = chance("plain", MORE ? 0.3 : 0.5);
  // "than it is today" can't become "than it's today": in builder campaigns, "it is" ending a clause stays whole
  // "I have to" can't become "I've to"; "I have." can't become "I've."
  const CONTRACT_M = MORE ? CONTRACT.map(([re, r]) => /it is/i.test(re.source) ? [new RegExp(re.source + "(?!\\s*(today|now|here|there|at the moment)?\\s*([.,;:!?]|$))", "g"), r]
    : /I have/.test(re.source) ? [new RegExp(re.source + "(?!\\s+(to|a|an|no|some|any|my|one|two|three|been to)\\b|\\s*[.,;:!?])", "g"), r] : [re, r]) : CONTRACT;
  const toneWith = (t, pl) => (pl ? CONTRACT_M : EXPAND).reduce((s, [re, r]) => s.replace(re, r), t);
  // Real people aren't consistent: in "more" mode one paragraph in five flips the letter's habit
  const tone = (t, i) => toneWith(t, MORE && chance("plain-" + i, 0.2) ? !plain : plain);
  const lc = (t) => /^I\b/.test(t) || (MORE && /^[A-Z][\w'’-]*\s+[A-Z0-9]|^[A-Z]{2,}/.test(t)) ? t : t.charAt(0).toLowerCase() + t.slice(1);

  // Greeting: names for three or fewer recipients, otherwise a group greeting
  const hello = !MORE && chance("hello", 0.25) ? "Hello" : "Dear";
  // Names only when every recipient has one; otherwise a group greeting
  // Names only when every recipient has one, and they're not the same name twice ("Dear Sam, Sam and Sam")
  const named = opt.greetNames.every(Boolean) && (!MORE || new Set(opt.greetNames).size === opt.greetNames.length);
  const greet = opt.greetNames.length <= (MORE ? 4 : 3) && named ? hello + " " + listJoin(opt.greetNames) + ","
    : MORE && opt.greetNames.some(Boolean) && opt.greetNames.length > 1 && chance("greet-first", 0.6) ? `Dear ${opt.greetNames.find(Boolean)} and colleagues,`
    : pick("greet", opt.greetings);

  // Opening: who I am + why I'm writing, in one of several forms
  const nm = name || NAME_SLOT;
  let who = W.default;
  if (stage || college) {
    const desc = stage || W.noun;
    const art = MORE && /^(a|an|the|my|our|one|someone|somebody|part)\b/i.test(desc) ? "" : /^[aeiou]/i.test(desc) ? "an " : "a ";
    // A description that already says where ("a tenant of the Association") doesn't get another place added
    const placed = MORE && stage && /\b(at|of|in|from|on)\b/.test(stage);
    const suffix = placed ? "" : MORE && college && W.suffix && W.suffix.split(" ")[0] === String(W.group_prefix).split(" ")[0] ? W.suffix.replace(/^\S+\s+/, "") : W.suffix;
    who = [`${art}${desc}${college ? " " + W.group_prefix + " " + college : ""}`, suffix].filter(Boolean).join(suffix !== W.suffix ? ", " : " ");
  }
  let opener = pick("opener", P.openers.map(t => fill(t, { name: nm, who })));
  let topic = shape === "askfirst" ? pick("askfirst", P.ask_first) : pick("topic", P.topics);
  // In "more" mode the first lines vary most, since that's what a reader compares first:
  // the reason for writing is put several ways, and who-then-why can become why-then-who or one sentence
  let order = "who";
  if (MORE) {
    const WAYS = {
      to: ["I am writing to", "I want to", "I would like to", "I am getting in touch to", "I am contacting you to", "I am writing today to"],
      about: ["I am writing about", "I am getting in touch about", "I wanted to write about", "This letter is about", "I want to raise"],
      because: ["I am writing because", "I am getting in touch because", "I wanted to write because", "I am contacting you because"],
    };
    const m = topic.match(/^I am writing (to(?! (the|a|an|you|your|them|him|her|our|my)\b)|about|because)\b/);
    if (m) {
      let ways = WAYS[m[1]];
      if (/\bwrit/i.test(opener)) ways = ways.filter(w => !/writ/.test(w));   // never "writing" twice in a row
      topic = pick("topic-way", ways) + topic.slice(m[0].length);
    }
    // Who first, why first, "As a …, I …", or the writer's own experience first ("mine", used below if they ticked something)
    if (/\bwrit/i.test(topic) && /\bwrit/i.test(opener)) opener = opener.replace(/^I am writing as /, "I am ").replace(/^I wanted to write to you myself as /, "I am ").replace(/^I write to you as /, "I am ").replace(/^I am (\S+), writing as /, "I am $1, ");
    if (shape === "askfirst") order = "who"; else order = pick("open-order", opener ? ["who", "who", "who", "why", "why", "as", "as", "mine"] : ["who"]);
    if (order === "as" && !/^I (am|want|would|wanted)\b/.test(topic)) order = "who";
    const askLike = /\b(ask|asking|urge|urging|request|calling on)\b[^.]*\bto\b/i.test(topic) || /^Please (?!consider|read|accept|take)/.test(topic);
    if (order === "why" && (askLike || !/^(I|I'm|I've|I'd|My|Since|After|When|Having|Before)\b/.test(topic))) order = "who";
  }
  // Puts the opening together; a typed sentence ("I live in Westside") goes with who the writer is
  const openWith = (extra) => {
    if (order === "why") {
      // The reason already says "writing": the introduction doesn't say it again
      const op = /\bwrit/i.test(topic) ? opener.replace(/^I am writing as /, "I am ").replace(/^I wanted to write to you myself as /, "I am ").replace(/^I write to you as /, "I am ").replace(/^I am (\S+), writing as /, "I am $1, ") : opener;
      return [topic, op, ...extra].filter(Boolean).join(" ");
    }
    if (order === "as" && who) return [`As ${who}, ${lc(topic)}`, ...extra].join(" ");
    if (!opener && extra.length) return [topic, ...extra].filter(Boolean).join(" ");
    return [opener, ...extra, topic].filter(Boolean).join(" ");
  };
  let openP = openWith([]);

  // Building blocks
  const A = ARGS.find(i => i.id === primaryId);
  const extraP = shape === "short" ? 0 : shape === "standard" ? 0.65 : 0.4;
  const primaryList = A ? (notMeFor(A.primary, A.id).length ? notMeFor(A.primary, A.id) : A.primary) : [];
  let primaryChosen = A ? pick("p-" + A.id, primaryList) : "";
  // Builder campaigns: sometimes the paragraph starts like one version and carries on like another, so a pile of
  // letters doesn't repeat whole paragraphs. Only when the borrowed sentences stand on their own and don't repeat.
  if (MORE && A && primaryList.length > 1 && chance("p-mix-" + A.id, 0.5)) {
    const sents = (t) => t.replace(/([.!?])\s+/g, "$1\u0001").split("\u0001").filter(Boolean);
    const first = sents(primaryChosen)[0];
    const other = pick("p-mix-from-" + A.id, primaryList.filter(t => t !== primaryChosen));
    const rest = sents(other).slice(1);
    const leans = (t) => /^(It|This|That|These|Those|They|Them|There|Such|He|She|Its|Their|So|But|And|Also|That's|It's)\b/.test(t);
    const fw = new Set(first.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 2));
    const echo = (t) => { const w = t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(x => x.length > 2); return w.length && w.filter(x => fw.has(x)).length / w.length >= 0.5; };
    const firstPerson = /\b(I|my|me)\b/i.test(first), restPerson = rest.some(t => /\b(I|my|me)\b/.test(t));
    // Same voice throughout ("I …" with "I …", "residents …" with "residents …"), and nothing pointing back at "them"
    const otherPeople = rest.some(t => /\b(they|them|their|theirs)\b/i.test(t));
    if (first && rest.length && !rest.some(leans) && !rest.some(echo) && firstPerson === restPerson && !otherPeople) primaryChosen = [first, ...rest].join(" ");
  }
  // An extra sentence that mostly repeats the main one is left out
  const wset = (t) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 2));
  const echoes = (a, b) => { const x = wset(a), y = wset(b); return [...x].filter(w => y.has(w)).length / Math.max(1, Math.min(x.size, y.size)) >= 0.5; };
  const extraPick = A && A.extra.length && chance("x-" + A.id, extraP) ? pick("x-" + A.id, A.extra) : "";
  const extraOk = !extraPick || !(MORE && !useArgs.includes(A.id) && FP.test(extraPick));
  const primaryP = A ? primaryChosen + (extraPick && extraOk && !(MORE && echoes(extraPick, primaryChosen)) ? " " + extraPick : "") : "";

  let useTexts = shuffled(LEAD.filter(u => uses.includes(u.id)), "uses").map(u => u.text);
  let useExtra = "";
  if (forOther) useTexts = [];   // "I use it to…" doesn't fit someone writing for their child or relative
  if (MORE && /^(I|My)\b/.test(primaryChosen)) {
    const leadOpt = LEAD.find(u => u.argument === primaryId && uses.includes(u.id));
    if (leadOpt) useTexts = useTexts.filter(t => t !== leadOpt.text);
  }
  if (MORE && useTexts.length) {
    // An answer the opening or the main paragraph already says isn't said again
    const already = wset(topic + " " + primaryChosen);
    useTexts = useTexts.filter(t => { const w = [...wset(t)]; return !w.length || w.filter(x => already.has(x)).length / w.length < 0.75; });
  }
  if (MORE) {
    // The first tick already leads the letter with its own paragraph, so don't list it again
    // Phrases with their own clauses don't join well with "and": keep one, say the rest separately
    const complex = (t) => /,|\bbecause\b|\bwhich\b|\bso that\b/.test(t);
    if (useTexts.length > 1 && useTexts.some(complex)) {
      useExtra = useTexts.slice(1).map(t => `I also ${t.replace(/[.]$/, "")}.`).join(" ");
      useTexts = useTexts.slice(0, 1);
    } else if (useTexts.length > 1) {
      // "get to work and get to school" -> "get to work and school"
      const first = useTexts[0].split(" ");
      useTexts = useTexts.map((t, i) => {
        if (!i) return t;
        const w = t.split(" "); let k = 0;
        while (k < 2 && k < w.length - 1 && w[k] === first[k]) k++;
        return k === 2 ? w.slice(k).join(" ") : t;
      });
    }
  }
  const plansLines = C.lead.plans ? C.lead.plans.lines : [];
  let useP = "";
  if (MORE && !forOther) {
    // Builder campaigns: each of the writer's other ticks is told in a whole "I…" sentence the AI wrote for it,
    // rather than short phrases joined after a lead-in ("Most weeks I have to … and …")
    const already = (topic + " " + primaryChosen).replace(/([.!?])\s+/g, "$1\u0001").split("\u0001");
    const close = (a, b) => { const x = wset(a), y = wset(b); return x.size >= 3 && [...x].filter(w => y.has(w)).length / x.size >= 0.6; };
    const mine = shuffled(useArgs.filter(id => id !== primaryId).map(id => ARGS.find(x => x.id === id)).filter(Boolean), "own-order")
      .map(a => { const fp = (a.secondary || []).filter(t => FP.test(t) && !already.some(b => close(t, b))); return fp.length ? pick("own-" + a.id, fp) : ""; }).filter(Boolean);
    if (mine.length) {
      useP = mine.join(" ");
      const tail = mine.length >= 2 && chance("usetail-on", 0.4) ? pick("usetail", C.lead.tails) : "";
      if (tail) useP += " " + tail;
    }
  } else if (useTexts.length) {
    useP = `${pick("uselead", C.lead.leads)} ${listJoinOx(useTexts)}.${useExtra ? " " + useExtra : ""}`;
    if (plans && plansLines.length) useP += " " + pick("plansline", plansLines);
    const tail = MORE && (useTexts.length < 2 || !chance("usetail-on", 0.5)) ? "" : pick("usetail", C.lead.tails);
    if (tail) useP += " " + tail;
  } else if (plans && plansLines.length) useP = pick("plansline", plansLines);
  const identPs = forOther ? [] : shuffled(IDENT.filter(i => idents.includes(i.id)), "ident").map(i => pick("id-" + i.id, i.lines));

  // Campaign-designed fields. "paragraph" options add a personal paragraph; "sentence" fields wrap
  // what the writer typed in a sentence; "signature" fields go under their name.
  const inPs = [], inSent = [], sigExtra = [], IV = v.inputs || {};
  (C.inputs || []).forEach(inp => {
    const val = IV[inp.id];
    if (val == null || val === "" || (Array.isArray(val) && !val.length)) return;
    if (inp.effect === "paragraph") {
      const chosen = (inp.options || []).filter(o => (Array.isArray(val) ? val.includes(o.id) : val === o.id) && (!o.for || o.for === stage));
      // Someone writing for another person doesn't get "I use a wheelchair…": only versions that aren't about the writer
      // Form options are things the writer chose about themselves, so their "I…" paragraphs stay (options meant
      // for one kind of writer are already limited to that kind above)
      shuffled(chosen, "in-" + inp.id).forEach(o => { if ((o.lines || []).length) inPs.push(pick("in-" + inp.id + "-" + o.id, o.lines)); });
    } else {
      const t = String(val).replace(/\s+/g, " ").trim().slice(0, 80);
      if (!t) return;
      // "I live in Mallee Creek" adds nothing after "I am someone who lives in Mallee Creek"
      const tv = String(t).trim().replace(/[.!?]+$/, "");
      const said = MORE && tv.length >= 4 && new RegExp("\\b" + tv.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(who + " " + opener);
      if (inp.effect === "sentence" && (inp.templates || []).length && !said) (MORE ? inSent : inPs).push(fill(pick("in-" + inp.id, inp.templates), { value: t }));
      else if (inp.effect === "signature") sigExtra.push(t);
    }
  });

  let secs = shuffled(ARGS.filter(i => i.id !== primaryId && secIds.includes(i.id)), "sec");
  if (MORE && secs.length > 1) {
    // "Every letter" and "some letters" points stay; only the writer's other ticks are trimmed
    const fixed = C.sometimes.map(x => x.argument);
    // …except for someone writing on another's behalf, whose ticks only appear here: those all stay
    const must = secs.filter(i => C.always.includes(i.id) || fixed.includes(i.id) || (forOtherEarly && useArgs.includes(i.id))), rest = secs.filter(i => !must.includes(i));
    const keep = rest.slice(0, hash(seed + "#nsec") % (rest.length + 1));
    secs = shuffled(must.concat(keep), "sec2");
    if (shape === "brief") secs = secs.filter(i => C.always.includes(i.id) || (forOtherEarly && useArgs.includes(i.id)));
  }
  if (MORE) {
    // A supporting point that most of its wordings repeat a sentence already in this letter is left out
    const said = [topic, primaryP, useP, ...inPs, ...identPs].join(" ").replace(/([.!?])\s+/g, "$1\u0001").split("\u0001").filter(t => wset(t).size >= 3);
    const strong = (a, b) => { const x = wset(a), y = wset(b); return [...x].filter(w => y.has(w)).length / Math.max(1, Math.min(x.size, y.size)) >= 0.6; };
    secs = secs.filter(i => C.always.includes(i.id) || (forOtherEarly && useArgs.includes(i.id)) || !(i.secondary || []).some(v => said.some(t => strong(v, t))));
  }
  let secP = "";
  if (secs.length) {
    let lead = shape === "short" ? "" : pick("seclead", P.supporting_leads);
    if (MORE && secs.length === 1 && lead.endsWith(":")) lead = "";
    if (lead.endsWith(":")) {
      const raw = secs.map(i => pick("s-" + i.id, standalone(notMeFor(i.secondary, i.id).length ? notMeFor(i.secondary, i.id) : i.secondary)));
      // One style per list: lowercase items ending ";" only if every item can be lowercased, otherwise full sentences
      const lower = !MORE;   // builder campaigns: full sentences, like the list of asks

      const lines = raw.map((t, k) => "- " + (lower ? lc(t).replace(/\.$/, k === raw.length - 1 ? "." : ";") : t.replace(/[;,]$/, ".")));
      secP = lead + "\n" + lines.join("\n");
    } else {
      secP = [lead, ...secs.map(i => pick("s-" + i.id, standalone(notMeFor(i.secondary, i.id).length ? notMeFor(i.secondary, i.id) : i.secondary)))].filter(Boolean).join(" ");
    }
  }

  // Asks: the required one always; others included by chance; list or prose
  let asks = [REQUIRED_ASK, ...shuffled(OPTIONAL_ASKS.map((a, i) => ({ ...a, id: "a" + i })), "asks").filter((a) => chance("ask-" + a.id, 0.6))];
  for (let i = 0; asks.length < C.min_asks && i < OPTIONAL_ASKS.length; i++) if (!asks.some(a => a.list === OPTIONAL_ASKS[i].list)) asks.push(OPTIONAL_ASKS[i]);
  // The main ask stays first; the others may come in any order
  if (MORE && chance("askorder", 0.35) && asks.length > 2) asks = [asks[0], ...shuffled(asks.slice(1).map((a, i) => ({ ...a, id: a.id || "r" + i })), "askorder")];
  // The opening already makes the main ask ("I'm writing to ask the Council to keep…"): the closing asks don't repeat it
  const key = (t) => String(t).toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter(w => w.length > 3);
  const openAsks = MORE && (/\b(ask|asking|urge|urging|request|calling on)\b[^.]*\bto\b/i.test(topic) || /^Please (?!consider|read|accept|take)/.test(topic) || [...(REQUIRED_ASK.prose || []), ...(REQUIRED_ASK.list || [])].some(a => { const w = key(a).slice(0, 4); const t = key(topic); return w.length >= 3 && w.every(x => t.includes(x)); }));
  if (MORE && (shape === "askfirst" || openAsks) && asks.length > 1) asks = asks.filter(a => a.list !== REQUIRED_ASK.list);
  let askP = "";
  if (shape === "askfirst" && (chance("askfirst-noask", 0.5) || !asks.length)) askP = "";
  else {
    let fmt = shape === "short" || shape === "brief" || (MORE && asks.length < 2) ? "prose" : pick("askfmt", ["numbered", "bullets", "prose", "prose"]);
    if (MORE && fmt === "numbered" && /\n- /.test(secP)) fmt = "bullets";   // one list style per letter
    if (fmt === "prose") {
      const prose = asks.map((a, i) => pick("ap" + i, a.prose));
      askP = `${pick("askprose", P.ask_prose)} ${MORE ? listJoinOx(prose.slice(0, 2)) : listJoin(prose)}.`;
    } else {
      const negative = MORE && asks.some(a => /^(Don't|Do not|Never|Stop|Please)\b/.test(a.list[0] || ""));
      const leadsOk = negative ? P.ask_leads.filter(l => !/\bto:$/.test(l)) : P.ask_leads;
      askP = pick("asklead", leadsOk.length ? leadsOk : ["My requests:"]) + "\n" + asks.map((a, i) => (fmt === "numbered" ? `${i + 1}. ` : "- ") + pick("al" + i, a.list)).join("\n");
    }
  }

  // Arrange by shape
  const personal = [useP, ...identPs, ...inPs].filter(Boolean);
  const OWN = "\u0000OWN";
  let gen;
  if (shape === "personal") gen = [openP, ...personal, OWN, primaryP, secP, askP];
  else if (shape === "short") gen = [openP, primaryP, personal.join(" "), secP, OWN, askP];
  else if (shape === "story" && personal.length) gen = [openP, ...personal, OWN, primaryP, secP, askP];
  else if (shape === "brief") gen = [openP, [primaryP, ...personal].filter(Boolean).join(" "), secP, OWN, askP];
  else gen = [openP, primaryP, ...personal, secP, OWN, askP];
  if (MORE && inSent.length) {
    // "I live in Westside, so…" belongs with who the writer is, before why they're writing
    const k = gen.indexOf(openP);
    const withIt = openWith(inSent);
    if (k >= 0) { gen[k] = withIt; openP = withIt; } else gen.unshift(inSent.join(" "));
  }
  if (MORE && order === "mine") {
    // Open with the writer's own experience: "Most weeks I rely on the 412 to get to work. I am a resident of…"
    const k = gen.indexOf(openP), u = gen.indexOf(useP);
    // Who they are first, then their own experience, then why they're writing
    if (useP && k >= 0 && u > k && useP.length < 260) { gen.splice(u, 1); gen[k] = [opener, ...inSent, useP, topic].filter(Boolean).join(" "); }
  }
  if (MORE) {
    // Sometimes the main point and the first personal paragraph run together
    const pi = gen.indexOf(primaryP);
    if (pi >= 0 && primaryP && personal.length && gen[pi + 1] === personal[0] && chance("merge", 0.3)) gen.splice(pi, 2, primaryP + " " + personal[0]);
    // A one-line answer ("Often I study on weekends.") doesn't stand as a paragraph: it joins the one before it
    const ui = gen.indexOf(useP);
    if (useP && ui > 0 && useP.length < 110 && !/[.!?]\s+\S/.test(useP) && gen[ui - 1] && gen[ui - 1] !== OWN && !gen[ui - 1].includes("\n")) gen.splice(ui - 1, 2, gen[ui - 1] + " " + useP);
    // Sometimes their own words come straight after the opening
    if (own && chance("ownfirst", 0.25)) { gen = gen.filter(t => t !== OWN); gen.splice(1, 0, OWN); }
  }
  {
    let pool = shape === "short" || shape === "brief" ? P.closings.short : CLOSES;
    if (MORE) {
      const said = gen.filter(Boolean).join(" ");
      const firstWords = (t) => String(t).split(/\s+/).slice(0, 3).join(" ").toLowerCase();
      const starts = new Set(said.replace(/([.!?])\s+/g, "$1\u0001").split("\u0001").map(firstWords));
      const ok = pool.filter(c => !(/\breply\b/i.test(said) && /\breply\b/i.test(c)) && !c.replace(/([.!?])\s+/g, "$1\u0001").split("\u0001").some(x => starts.has(firstWords(x))) && !(/\bI hope\b/.test(said) && /\bI hope\b/.test(c)));
      if (ok.length) pool = ok;
    }
    gen.push(pick(shape === "short" || shape === "brief" ? "closeS" : "close", pool));
  }

  // Never say the same sentence twice, even if two pieces of wording overlap
  const seen = new Set();
  const norm = (x) => toneWith(x, false).toLowerCase().replace(/^[-\d.\s]+/, "").replace(/[^a-z0-9 ]+/g, "").trim();
  const figures = new Set(), saidSets = [];
  // Figures worth not repeating: money, percentages, numbers like 9,400, and counts of things ("140 nurses").
  // Names that contain numbers ("Route 412", "Ward 4A", "2027") are not figures.
  const FIG = /\$\s?\d[\d,.]*(\s?(million|billion|k)\b)?|\b\d[\d,.]*\s?%|\b\d{1,3}(,\d{3})+\b|\b\d[\d.]*\s?(million|billion)\b|\b\d{1,3}(\.\d+)?\s+(?!years?\b|am\b|pm\b)[a-z]{3,}s\b|\b\d+(\.\d+)?[\s-]?(seconds?|minutes?|mins?|hours?|days?|weeks?|months?|kilometres?|kilometers?|km|metres?|meters?|miles?|hectares?|kg)\b|\b\d{1,2}(:\d\d)?\s?(am|pm)\s?(-|–|to)\s?\d{1,2}(:\d\d)?\s?(am|pm)\b|\b\d{1,2}\s+(January|February|March|April|May|June|July|August|September|October|November|December)(\s+\d{4})?\b/gi;
  // "60 minutes" and "60-minute" are the same figure
  const figs = (x) => (x.match(FIG) || []).map(f => f.toLowerCase().replace(/[\s-]+/g, "").replace(/s$/, ""));
  const dedupe = (para, isAsk = false) => para.split("\n").map(line => {
    const kept = line.replace(/([.!?;])\s+/g, "$1\u0001").split("\u0001").filter(x => {
      const k = norm(x); if (k.length < 25) return true; if (seen.has(k)) return false;
      if (MORE) {
        const f = figs(x); if (!isAsk && f.length && f.every(n => figures.has(n))) return false;
        // A sentence that mostly repeats one already in the letter ("Eleven positions are cut…" twice) goes;
        // the asks are left alone, since asking for something already described is the point
        const w = wset(x);
        if (!isAsk && w.size >= 4 && saidSets.some(y => [...w].filter(t => y.has(t)).length / w.size >= 0.7)) return false;
        saidSets.push(w); f.forEach(n => figures.add(n));
      }
      seen.add(k);
      return true;
    });
    return kept.join(" ");
  }).filter(l => l.trim() && !/^[-\d.]+\s*$/.test(l.trim())).join("\n");
  const tidyPara = (orig, out) => {
    if (!MORE) return out;
    // A paragraph that lost its first sentence can start with "It…" or "This…" pointing at nothing
    if (out !== orig && /^(It|This|That|These|They|There|Without it|Those)\b/.test(out.trim())) return "";
    const lines = out.split("\n");
    if (lines.length > 1 && /:$/.test(lines[0])) {
      const items = lines.slice(1).filter(l => /^(- |\d+\. )/.test(l));
      if (items.length === 1) {
        const t = items[0].replace(/^(- |\d+\. )/, "").replace(/;$/, ".");
        // A single ask keeps its lead-in, so it doesn't read as an order: "I ask the Board to withdraw the plan."
        const low = /^I\b|^[A-Z][\w'’-]*\s+[A-Z0-9]|^[A-Z]{2,}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
        if (MORE && /\bto:$/.test(lines[0])) return lines[0].replace(/:$/, "") + " " + low;
        if (MORE && /(would|'d|’d) like to see:$/.test(lines[0])) { const to = P.ask_leads.find(l => /\bto:$/.test(l)); return to ? to.replace(/:$/, "") + " " + low : "Please " + low; }
        return t.charAt(0).toUpperCase() + t.slice(1);
      }
      let k = 0; return lines.map(l => /^\d+\. /.test(l) ? `${++k}. ` + l.replace(/^\d+\. /, "") : l).join("\n");
    }
    return out;
  };
  const undouble = (t) => { if (!MORE) return t; let prev; do { prev = t; t = t.replace(/\b((?:[\w'’-]+\s+){1,4}[\w'’-]+)\s+\1\b/g, "$1"); } while (t !== prev); return t; };
  const paras = gen.filter(Boolean).map(undouble).map((t, i) => { if (t === OWN) return own; const toned = tone(t, i); return tidyPara(toned, dedupe(toned, t === askP || (!!useP && t.includes(useP)))); }).filter(x => x && x.trim());

  const sig = [pick("signoff", P.signoffs), nm];
  if (uid) sig.push(uid);
  sigExtra.forEach(t => sig.push(t));
  // Builder campaigns: the opening already says who the writer is, so it isn't repeated under the name
  if (chance("meta", MORE ? (!opener && order === "who" ? 0.4 : 0) : 0.6)) {
    const stageLabel = MORE && C.stage_labels && C.stage_labels[stage] ? C.stage_labels[stage] : (stage ? stage.replace(new RegExp(" " + W.noun + "$"), "").replace(/^./, c => c.toUpperCase()) : "");
    // A label written as a sentence ("I'm writing for someone who rides it") doesn't belong under a name
    const shortLabel = !MORE || (stageLabel && !/^(I|I'm|My)\b/.test(stageLabel) && stageLabel.split(/\s+/).length <= 4) ? stageLabel : "";
    const meta = [shortLabel, college].filter(Boolean).join(", ");
    if (meta) sig.push(meta);
  }

  const body = [greet, ...paras, sig.join("\n")].join("\n\n");
  // The AI writes about 30 subjects. People also say who they are, or don't bother with a capital,
  // so some letters get one of those touches: no single line repeats as often, and none is a fixed keyword.
  function varySubject(s) {
    const who = (() => {
      // Only what the writer picked about themselves, kept short, and not when the subject already says it
      const short = (x) => x && !/^(I|I'm|My)\b/.test(x) && x.split(/\s+/).length <= 3;
      const label = (C.stage_labels || {})[stage] || "";
      const st = short(stage) ? stage : short(label) && !/\bof\b/.test(label) ? label : "";
      const bare = st.replace(/^(a|an)\s+/i, "").trim();
      const root = (bare.split(/\s+/).pop() || "").toLowerCase().replace(/s$/, "");
      if (!bare || /^[A-Z]{2,}/.test(bare) || (root && s.toLowerCase().includes(root))) return "";
      return (/^[aeiou]/i.test(bare) ? "an " : "a ") + bare.charAt(0).toLowerCase() + bare.slice(1);
    })();
    const roll = hash(seed + "?subject-form") % 100;
    if (who && !/:/.test(s) && roll < 8 && s.length + who.length < 64) return `From ${who}: ${s}`;
    if (who && roll >= 8 && roll < 20 && s.length + who.length < 62) return `${s.replace(/[.!]$/, "")} (from ${who})`;
    if (roll >= 22 && roll < 32 && /^(Please|Request|Requesting|Asking|A|About|Why|Keep|Hold|Concern|Concerned|Question|Before|Thoughts|Quick|Letter|Feedback|Objection|Worried|Reconsider|Reconsidering|Think|Let|Listen|Consult|Give|Speak|Hoping|Respectfully|Writing|Looking|Going|Notes|Changes|Access|Late-night|Overnight|Fewer|Heavier|Studying|Working|Nowhere|Do|Don't)\b/.test(s)) return s.charAt(0).toLowerCase() + s.slice(1);
    return s;
  }
  // One line only: a line break in a subject must never reach the email link as a header
  const subject = (MORE ? varySubject(pick("subject", P.subjects)) : pick("subject", P.subjects)).replace(/[\r\n\t]+/g, " ");

  const missing = [];
  if (!name) missing.push("your first name");
  if (!toList.length) missing.push("at least one recipient");
  const ok = missing.length === 0;
  const status = ok ? `Ready to send to ${toList.length} ${toList.length === 1 ? "recipient" : "recipients"}.` : "Add " + listJoin(missing) + ".";

  const e = encodeURIComponent;
  // Encode each address but keep the commas literal: Outlook splits on them
  const addrs = (list) => list.map(e).join(",");
  const ccQ = ccList.length ? `&cc=${addrs(ccList)}` : "";
  // Outlook mobile app's own link scheme
  const outlook = `ms-outlook://compose?to=${addrs(toList)}${ccQ}&bcc=${e(C.campaign_inbox)}&subject=${e(subject)}&body=${e(body)}`;
  // Whatever email app the device uses by default. To addresses go in the mailto path as-is;
  // the validator checks they are plain addresses.
  const mailto = `mailto:${toList.join(",")}?${ccList.length ? "cc=" + addrs(ccList) + "&" : ""}bcc=${e(C.campaign_inbox)}&subject=${e(subject)}&body=${e(MORE ? body.replace(/\n/g, "\r\n") : body)}`;

  return { subject, body, toList, ccList, bcc: C.campaign_inbox, ok, status, mailto, outlook, nameSlot: NAME_SLOT };
}

// How many different letters two people who give exactly the same answers could still get.
// A conservative count: it multiplies only the independent choices one letter makes (shape, subject, greeting,
// opening, reason for writing, main paragraph and its extra line, two supporting points, the asks and how they're
// set out, closing, sign-off, contractions), and ignores word-level touches, so the real number is higher.
function countVersions(C) {
  const n = (a) => Math.max(1, (a || []).filter(x => x !== "").length);
  const P = C.pools || {}, R = (C.recipients || [])[0] || {}, MORE = C.variety === "more";
  const args = C.arguments || [];
  const A = args.find(a => a.id === ((C.lead.options || [])[0] || {}).argument) || args[0] || {};
  const others = args.filter(a => a !== A).map(a => n(a.secondary)).sort((x, y) => y - x).slice(0, 2);
  let total = (MORE ? 6 : 4)                                   // letter shapes
    * n(P.subjects) * Math.max(n(R.greetings), 1)
    * n(P.openers) * (n(P.topics) + n(P.ask_first)) / 2
    * (MORE ? 3 : 1)                                           // order of who and why
    * n(C.lead.leads) * n(A.primary) * (n(A.extra) + 1)
    * others.reduce((x, y) => x * y, 1)
    * (C.asks || []).reduce((x, a) => x * n(a.list), 1) * 4    // ask wording, and list/bullets/prose
    * (n((P.closings || {}).long) + n((P.closings || {}).short)) * n(P.signoffs)
    * 2;                                                       // with or without contractions
  return Math.round(total);
}
// "2.4 trillion", "380 million", "52,000"
function bigNumber(x) {
  const units = [[1e18, "quintillion"], [1e15, "quadrillion"], [1e12, "trillion"], [1e9, "billion"], [1e6, "million"]];
  for (const [v, w] of units) if (x >= v) { const k = x / v; return `${k >= 100 ? Math.round(k) : k >= 10 ? Math.round(k) : Math.round(k * 10) / 10} ${w}`; }
  return Math.round(x).toLocaleString("en");
}
if (typeof module !== "undefined" && module.exports) module.exports = { composeLetter, countVersions, bigNumber };
