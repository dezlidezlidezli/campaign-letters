(() => {
  /* Campaign content is injected here by tools/build.js from campaigns/<slug>/campaign.yaml.
     Nothing below is campaign-specific. */
  const C = /*@@CAMPAIGN@@*/null;

  const OPTIONS = C.recipients;        // [{ id, label, greetings, to, cc, greetNames }]

  /* ===== Seeded wording =====
     Each visitor gets a random seed, saved in localStorage and a one-year cookie, so their
     letter keeps the same wording across edits and reloads. "Reword" draws a new seed. */
  const SEED_KEY = C.storage_prefix + "_seed";
  const newSeed = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  function readSeed() {
    try { const v = localStorage.getItem(SEED_KEY); if (v) return v; } catch (_) {}
    try { const m = document.cookie.match(new RegExp("(?:^|;\\s*)" + SEED_KEY + "=([^;]+)")); if (m) return decodeURIComponent(m[1]); } catch (_) {}
    return null;
  }
  function writeSeed(v) {
    try { localStorage.setItem(SEED_KEY, v); } catch (_) {}
    try { document.cookie = `${SEED_KEY}=${encodeURIComponent(v)}; max-age=31536000; path=/; SameSite=Lax`; } catch (_) {}
  }
  let seed = readSeed();
  if (!seed) { seed = newSeed(); writeSeed(seed); }
  const $ = (id) => document.getElementById(id);
  const option = () => {
    const el = document.querySelector('input[name="mode"]:checked');
    return OPTIONS.find(o => el && o.id === el.value) || OPTIONS[0];
  };
  const checked = (sel) => [...document.querySelectorAll(sel + " input:checked")].map(i => i.value);
  let nudged = false;
  const val = (id) => { const el = $(id); return el && typeof el.value === "string" ? el.value.trim() : ""; };

  /* ===== Short address lists: first two, then "and N more" (tap to show all) ===== */
  const expanded = { oTo: false, oCc: false };
  // Long addresses may wrap after "@" or a dot, never in the middle of a name
  function addrsInto(el, list) {
    list.forEach(function (a, i) {
      if (i) el.append(", ");
      String(a).replace(/([@.])/g, "$1\n").split("\n").forEach(function (part, j) { if (j) el.append(document.createElement("wbr")); el.append(part); });
    });
  }
  function showAddrs(el, list) {
    el.textContent = "";
    if (list.length <= 3 || expanded[el.id]) { addrsInto(el, list); return; }
    addrsInto(el, list.slice(0, 2)); el.append(" and ");
    const more = document.createElement("button");
    more.type = "button";
    more.className = "more-addrs";
    more.textContent = `${list.length - 2} more`;
    more.addEventListener("click", () => { expanded[el.id] = true; el.textContent = ""; addrsInto(el, list); });
    el.append(more);
  }

  // Values of the campaign-designed fields, keyed by field id
  function inputValues() {
    const out = {};
    (C.inputs || []).forEach(inp => {
      if (inp.kind === "checks") out[inp.id] = checked("#in-" + inp.id);
      else if (inp.kind === "choice") { const r = document.querySelector(`input[name="in-${inp.id}"]:checked`); out[inp.id] = r ? r.value : val("in-" + inp.id); }
      else out[inp.id] = val("in-" + inp.id);
    });
    return out;
  }

  /* ===== Compose ===== */
  let current = { to: "", cc: "", bcc: "", subject: "", body: "" };

  function compose() {
    const L = composeLetter(C, seed, {
      name: val("name"), uid: val("uid"), stage: val("stage"), college: val("college"), own: val("own"),
      idents: checked("#ident"), uses: checked("#uses"), plans: !!($("plans") && $("plans").checked), option: option().id,
      inputs: inputValues(),
    });
    current = { to: L.toList.join(", "), cc: L.ccList.join(", "), bcc: L.bcc, subject: L.subject, body: L.body };

    // Render
    showAddrs($("oTo"), L.toList);
    showAddrs($("oCc"), L.ccList);
    $("ccRow").hidden = !L.ccList.length;
    $("oSubj").textContent = L.subject;
    const esc = (s) => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    $("oBody").innerHTML = esc(L.body).split(L.nameSlot).join("<mark>" + L.nameSlot + "</mark>");

    const st = $("status");
    // What's missing shows quietly at first, and in red once they've tried to send without it
    st.textContent = L.status; st.className = L.ok || !nudged ? "status" : "status bad";
    $("outlookApp").href = L.outlook;
    $("mailto").href = L.mailto;
    ["outlookApp", "mailto"].forEach(id => $(id).setAttribute("aria-disabled", L.ok ? "false" : "true"));
    // No copying the letter until it's signed with a first name
    $("copyLetter").setAttribute("aria-disabled", L.ok ? "false" : "true");

    saveDraft();
  }

  /* ===== Copy ===== */
  const toast = (msg) => {
    const t = $("toast"); t.textContent = msg; t.classList.add("on");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("on"), 1600);
  };
  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); try { ta.setSelectionRange(0, ta.value.length); } catch (_) {}
    let ok = false; try { ok = document.execCommand("copy"); } catch (_) {}
    ta.remove(); return ok;
  }
  const LABELS = { to: "Addresses", cc: "CC addresses", bcc: "Bcc address", subject: "Subject", body: "Letter" };
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-copy]");
    if (!b) return;
    if (b.getAttribute("aria-disabled") === "true") { nudged = true; compose(); return; }
    const key = b.dataset.copy, text = current[key] || "";
    const done = () => toast(`${LABELS[key]} copied`);
    const fail = () => { if (fallbackCopy(text)) done(); else toast("Couldn't copy. Select the text and copy it manually."); };
    try { navigator.clipboard.writeText(text).then(done, fail); } catch (_) { fail(); }
  });
  let stopWatching = null;   // repeated taps replace the previous watch rather than piling up
  ["outlookApp", "mailto"].forEach(id => $(id).addEventListener("click", (ev) => {
    if ($(id).getAttribute("aria-disabled") === "true") { ev.preventDefault(); nudged = true; compose(); return; }
    if (stopWatching) stopWatching();
    // App and email links can be blocked by some in-app browsers. If the page is still
    // in front a moment later, nothing opened, so point people to a fallback.
    let left = false;
    let leftAt = 0;
    const away = () => { if (!left) { left = true; leftAt = Date.now(); } };
    const back = () => {
      // Only count it if they were away for over a second, i.e. the email app really opened
      if (left && Date.now() - leftAt > 1000 && document.visibilityState === "visible") {
        $("share").hidden = false;
        document.removeEventListener("visibilitychange", onVis);
        window.removeEventListener("focus", back);
      }
    };
    const onVis = () => (document.visibilityState === "hidden" ? away() : back());
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", away, { once: true });
    window.addEventListener("focus", back);
    stopWatching = () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("blur", away); window.removeEventListener("focus", back); };
    setTimeout(() => {
      if (left || document.visibilityState === "hidden") return;
      const st = $("status");
      st.textContent = "If your email app didn't open, copy the letter and paste it into an email instead.";
      st.className = "status";
    }, 1500);
  }));

  /* ===== Share ===== */
  const pageLink = () => location.href.split("#")[0];
  if (navigator.share) $("shareBtn").hidden = false;
  $("shareBtn").addEventListener("click", () => {
    navigator.share({ title: C.title, text: C.share_text, url: pageLink() }).catch(() => {});
  });
  $("copyLink").addEventListener("click", () => {
    const link = pageLink();
    const ok = () => toast("Link copied");
    try { navigator.clipboard.writeText(link).then(ok, () => { if (fallbackCopy(link)) ok(); }); } catch (_) { if (fallbackCopy(link)) ok(); }
  });

  $("reword").addEventListener("click", () => { seed = newSeed(); writeSeed(seed); compose(); toast("New wording"); });

  /* ===== Draft memory (this browser only) ===== */
  const KEY = C.storage_prefix + "-draft-v1";
  function saveDraft() {
    try {
      const d = {};
      document.querySelectorAll("#f input, #f select, #f textarea").forEach(el => {
        d[el.id] = (el.type === "checkbox" || el.type === "radio") ? el.checked : el.value;
      });
      localStorage.setItem(KEY, JSON.stringify(d));
    } catch (_) {}
  }
  function readDraft() {
    try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) { return null; }
  }
  function applyDraft(d) {
    if (!d) return;
    Object.entries(d).forEach(([id, v]) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === "checkbox" || el.type === "radio") el.checked = !!v; else el.value = v;
    });
  }

  if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) {
    $("outlookApp").hidden = false;
    $("mailto").textContent = "Other email app";
    $("mailto").classList.remove("primary");
  }

  // Option counts show primary (To) recipients only; Cc'd people aren't counted
  OPTIONS.forEach(o => { $("n-" + o.id).textContent = o.to.length; });

  $("f").addEventListener("submit", (e) => e.preventDefault());
  // Options meant for one kind of writer appear once they say they're that kind (and untick if they change it)
  const showForKind = () => {
    const kind = val("stage");
    document.querySelectorAll("[data-for]").forEach(el => { const on = el.dataset.for === kind; el.hidden = !on; if (!on) { const b = el.querySelector("input"); if (b) b.checked = false; } });
  };
  showForKind();
  const onEdit = (e) => {
    if (e.target.name === "mode" && e.type === "input") return;
    if (e.target.id === "stage") showForKind();
    compose();
  };
  $("f").addEventListener("input", onEdit);
  $("f").addEventListener("change", onEdit);

  const draft = readDraft();
  // Always open on the first (smallest) recipient option, even if this browser saved another
  if (draft) OPTIONS.forEach(o => { delete draft["mode-" + o.id]; });
  applyDraft(draft);
  showForKind();   // a restored "Who are you?" answer shows (and keeps) its own options
  $("mode-" + OPTIONS[0].id).checked = true;
  compose();
})();
