// Helpers for driving a built page in jsdom (used by check.js and samples.js).
const { JSDOM, VirtualConsole } = require("jsdom");

function open(html, { seed, draft, prefix, mobile = false, share = false } = {}) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => { if (!/navigation/i.test(e.message)) errors.push(e.message); });
  const dom = new JSDOM(html, {
    runScripts: "dangerously", url: "https://example.test/", virtualConsole: vc, pretendToBeVisual: true,
    beforeParse(w) {
      if (seed != null) w.localStorage.setItem(prefix + "_seed", seed);
      if (draft) w.localStorage.setItem(prefix + "-draft-v1", JSON.stringify(draft));
      if (mobile) Object.defineProperty(w.navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
      if (share) w.navigator.share = () => Promise.resolve();
    },
  });
  const w = dom.window, d = w.document;
  const fire = (el, type) => el.dispatchEvent(new w.Event(type, { bubbles: true }));
  return {
    dom, w, d, errors,
    $: (id) => d.getElementById(id),
    set(values) {
      for (const [id, v] of Object.entries(values)) {
        const el = d.getElementById(id);
        if (!el) throw new Error("No element #" + id);
        if (el.type === "checkbox" || el.type === "radio") el.checked = !!v; else el.value = v;
      }
      fire(d.getElementById("f"), "input");
      fire(d.getElementById("name"), "change");
    },
    read() {
      return {
        subject: d.getElementById("oSubj").textContent,
        body: d.getElementById("oBody").textContent,
        mailto: d.getElementById("mailto").getAttribute("href"),
        outlook: d.getElementById("outlookApp").getAttribute("href"),
        status: d.getElementById("status").textContent,
      };
    },
    close() { w.close(); },
  };
}

// Split a mailto: or ms-outlook:// link into its address lists and fields.
function parseLink(href) {
  const isMail = href.startsWith("mailto:");
  const [head, query = ""] = isMail ? href.slice(7).split(/\?(.*)/s) : href.split(/\?(.*)/s);
  const raw = {};
  query.split("&").filter(Boolean).forEach(kv => { const i = kv.indexOf("="); raw[kv.slice(0, i)] = kv.slice(i + 1); });
  if (isMail) raw.to = head;
  const addrs = (s) => (s ? s.split(",").map(decodeURIComponent) : []);
  return {
    raw,
    to: addrs(raw.to), cc: addrs(raw.cc), bcc: addrs(raw.bcc),
    subject: raw.subject != null ? decodeURIComponent(raw.subject) : null,
    body: raw.body != null ? decodeURIComponent(raw.body) : null,
  };
}

module.exports = { open, parseLink };
