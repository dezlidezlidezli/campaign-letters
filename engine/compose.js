/* Letter composer: a pure function of (campaign data, seed, form inputs).
   Used by the campaign page itself, by the builder's in-browser checks, and by the tests.
   No DOM access here. */
function composeLetter(C, seed, v) {
  const SHAPES = ["standard", "personal", "short", "askfirst"];
  const CONTRACT = [[/\bI am\b/g, "I'm"], [/\bdo not\b/g, "don't"], [/\bDo not\b/g, "Don't"], [/\bcannot\b/g, "can't"], [/\bwould not\b/g, "wouldn't"], [/\bis not\b/g, "isn't"], [/\bhave not\b/g, "haven't"], [/\bIt is\b/g, "It's"], [/\bit is\b/g, "it's"], [/\bI have\b/g, "I've"], [/\bI would\b/g, "I'd"], [/\bdoes not\b/g, "doesn't"], [/\bare not\b/g, "aren't"], [/\bwill not\b/g, "won't"], [/\bwere not\b/g, "weren't"]];
  const EXPAND = [[/\bI'm\b/g, "I am"], [/\bdon't\b/g, "do not"], [/\bDon't\b/g, "Do not"], [/\bcan't\b/g, "cannot"], [/\bI'd\b/g, "I would"], [/\bI've\b/g, "I have"], [/\bIt's\b/g, "It is"], [/\bisn't\b/g, "is not"], [/\bweren't\b/g, "were not"]];
  const NAME_SLOT = "[Your first name]";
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
  const fill = (t, vars) => t.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

  const name = (v.name || "").trim(), uid = (v.uid || "").trim(), stage = v.stage || "", college = v.college || "", own = (v.own || "").trim();
  const uses = v.uses || [], idents = v.idents || [], plans = !!v.plans;
  const opt = C.recipients.find(o => o.id === v.option) || C.recipients[0];
  const toList = opt.to, ccList = opt.cc;

  // The lead answers decide the argument: one leads, up to max_supporting more become
  // supporting points, and the "always" arguments are always made.
  const useArgs = shuffled(LEAD.filter(u => uses.includes(u.id)), "lead").map(u => u.argument);
  const primaryId = useArgs[0] || C.fallback_primary;
  const secIds = useArgs.slice(1, 1 + C.lead.max_supporting);
  C.always.forEach(a => { if (a !== primaryId) secIds.push(a); });
  C.sometimes.forEach(s => { if (chance("gen-" + s.argument, s.chance)) secIds.push(s.argument); });

  const shape = pick("shape", SHAPES);
  const plain = chance("plain", 0.5);
  const tone = (t) => (plain ? CONTRACT : EXPAND).reduce((s, [re, r]) => s.replace(re, r), t);
  const lc = (t) => /^I\b/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);

  // Greeting: names for three or fewer recipients, otherwise a group greeting
  const hello = chance("hello", 0.25) ? "Hello" : "Dear";
  const greet = opt.greetNames.length <= 3 ? hello + " " + listJoin(opt.greetNames) + "," : pick("greet", opt.greetings);

  // Opening: who I am + why I'm writing, in one of several forms
  const nm = name || NAME_SLOT;
  let who = W.default;
  if (stage || college) {
    const desc = stage || W.noun;
    who = [`${/^[aeiou]/i.test(desc) ? "an" : "a"} ${desc}${college ? " " + W.group_prefix + " " + college : ""}`, W.suffix].filter(Boolean).join(" ");
  }
  const opener = pick("opener", P.openers.map(t => fill(t, { name: nm, who })));
  const topic = shape === "askfirst" ? pick("askfirst", P.ask_first) : pick("topic", P.topics);
  const openP = [opener, topic].filter(Boolean).join(" ");

  // Building blocks
  const A = ARGS.find(i => i.id === primaryId);
  const extraP = shape === "short" ? 0 : shape === "standard" ? 0.65 : 0.4;
  const primaryP = A ? pick("p-" + A.id, A.primary) + (A.extra.length && chance("x-" + A.id, extraP) ? " " + pick("x-" + A.id, A.extra) : "") : "";

  const useTexts = shuffled(LEAD.filter(u => uses.includes(u.id)), "uses").map(u => u.text);
  const plansLines = C.lead.plans ? C.lead.plans.lines : [];
  let useP = "";
  if (useTexts.length) {
    useP = `${pick("uselead", C.lead.leads)} ${listJoinOx(useTexts)}.`;
    if (plans && plansLines.length) useP += " " + pick("plansline", plansLines);
    const tail = pick("usetail", C.lead.tails);
    if (tail) useP += " " + tail;
  } else if (plans && plansLines.length) useP = pick("plansline", plansLines);
  const identPs = shuffled(IDENT.filter(i => idents.includes(i.id)), "ident").map(i => pick("id-" + i.id, i.lines));

  const secs = shuffled(ARGS.filter(i => i.id !== primaryId && secIds.includes(i.id)), "sec");
  let secP = "";
  if (secs.length) {
    const lead = shape === "short" ? "" : pick("seclead", P.supporting_leads);
    if (lead.endsWith(":")) {
      const lines = secs.map(i => "- " + lc(pick("s-" + i.id, i.secondary)).replace(/\.$/, ";"));
      lines[lines.length - 1] = lines[lines.length - 1].replace(/;$/, ".");
      secP = lead + "\n" + lines.join("\n");
    } else {
      secP = [lead, ...secs.map(i => pick("s-" + i.id, i.secondary))].filter(Boolean).join(" ");
    }
  }

  // Asks: the required one always; others included by chance; list or prose
  const asks = [REQUIRED_ASK, ...shuffled(OPTIONAL_ASKS.map((a, i) => ({ ...a, id: "a" + i })), "asks").filter((a) => chance("ask-" + a.id, 0.6))];
  for (let i = 0; asks.length < C.min_asks && i < OPTIONAL_ASKS.length; i++) if (!asks.some(a => a.list === OPTIONAL_ASKS[i].list)) asks.push(OPTIONAL_ASKS[i]);
  let askP = "";
  if (shape === "askfirst" && chance("askfirst-noask", 0.5)) askP = "";
  else {
    const fmt = shape === "short" ? "prose" : pick("askfmt", ["numbered", "bullets", "prose", "prose"]);
    if (fmt === "prose") {
      askP = `${pick("askprose", P.ask_prose)} ${listJoin(asks.map((a, i) => pick("ap" + i, a.prose)))}.`;
    } else {
      askP = pick("asklead", P.ask_leads) + "\n" + asks.map((a, i) => (fmt === "numbered" ? `${i + 1}. ` : "- ") + pick("al" + i, a.list)).join("\n");
    }
  }

  // Arrange by shape
  const personal = [useP, ...identPs].filter(Boolean);
  let gen;
  if (shape === "personal") gen = [openP, ...personal, "\u0000OWN", primaryP, secP, askP];
  else if (shape === "short") gen = [openP, primaryP, personal.join(" "), secP, "\u0000OWN", askP];
  else gen = [openP, primaryP, ...personal, secP, "\u0000OWN", askP];
  gen.push(shape === "short" ? pick("closeS", P.closings.short) : pick("close", CLOSES));

  const paras = gen.filter(Boolean).map(t => t === "\u0000OWN" ? own : tone(t)).filter(Boolean);

  const sig = [pick("signoff", P.signoffs), nm];
  if (uid) sig.push(uid);
  if (chance("meta", 0.6)) {
    const meta = [stage ? stage.replace(new RegExp(" " + W.noun + "$"), "").replace(/^./, c => c.toUpperCase()) : "", college].filter(Boolean).join(", ");
    if (meta) sig.push(meta);
  }

  const body = [greet, ...paras, sig.join("\n")].join("\n\n");
  const subject = pick("subject", P.subjects);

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
  const mailto = `mailto:${toList.join(",")}?${ccList.length ? "cc=" + addrs(ccList) + "&" : ""}bcc=${e(C.campaign_inbox)}&subject=${e(subject)}&body=${e(body)}`;

  return { subject, body, toList, ccList, bcc: C.campaign_inbox, ok, status, mailto, outlook, nameSlot: NAME_SLOT };
}
if (typeof module !== "undefined" && module.exports) module.exports = { composeLetter };
