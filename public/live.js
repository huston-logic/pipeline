// In place (decisions 0062, 0065): a data-live form posts with fetch and swaps in the [data-region]s of the page it
// names; anything else falls back to the plain post. Also filters. The clock and the discard question are clock.js, panels
// and a row's forms panel.js; they share `board`.
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const busy = new WeakSet();
  // Page reads are numbered as they start: an answer older than the one on screen is dropped.
  let started = 0;
  let shown = 0;
  // clock.js restarts the clock and measures the corner again.
  const changed = () => document.dispatchEvent(new Event("board:changed"));

  const init = () => {
    for (const h of $$("[data-autosubmit-hide]")) h.hidden = true;
    changed();
  };

  const note = (text) => {
    const n = $(".corner-notice");
    if (!n) return;
    const p = document.createElement("p");
    p.className = "corner-text";
    p.textContent = text;
    n.replaceChildren(p);
    changed();
    return n;
  };

  const key = (u) => {
    const q = new URLSearchParams(u.search);
    q.delete("change");
    return `${u.pathname}?${q}`;
  };

  const adopt = (cur, n) => cur.replaceWith(document.importNode(n, true));

  // The corner's live region keeps its element, so the new text is announced.
  const swapCorner = (cur, n) => {
    const oc = $(".corner-chip", cur);
    const nc = $(".corner-chip", n);
    if (oc && nc) {
      if ($("time", oc).dataset.since !== $("time", nc).dataset.since) adopt(oc, nc);
    } else if (oc) oc.remove();
    else if (nc) cur.prepend(document.importNode(nc, true));
    const on = $(".corner-notice", cur);
    on.replaceChildren(...Array.from($(".corner-notice", n).childNodes, (c) => document.importNode(c, true)));
  };

  const read = async (url) => {
    const page = await fetch(url, { credentials: "same-origin" });
    return page.ok && !page.redirected ? page.text() : null;
  };
  const board = (window.board = { read, note });

  const swap = (doc, form, who) => {
    // The disclosure a form (not a filter) sat in closes; the others stay as they were.
    const auto = form.matches("[data-autosubmit]");
    const open = $$("details[id][open]").filter((d) => auto || !d.contains(form)).map((d) => d.id);
    const { scrollX, scrollY } = window;
    const lanes = () => $$("[role=region][tabindex]");
    const left = lanes().map((l) => l.scrollLeft);
    const was = (who && who.id) || form.id;
    const next = $$("[data-region]", doc);
    // A kept region (a form the owner may be typing in) changes only for its own form.
    const pairs = $$("[data-region]")
      .filter((cur) => !cur.hasAttribute("data-keep") || (!auto && cur.contains(form)))
      .map((cur) => [cur, next.find((x) => x.dataset.region === cur.dataset.region)]);
    if (board.leave) board.leave(form);
    document.title = doc.title;
    for (const [cur, n] of pairs) {
      if (!n) continue;
      if (cur.dataset.region === "corner") swapCorner(cur, n);
      else adopt(cur, n);
    }
    for (const id of open) {
      const d = document.getElementById(id);
      if (d && d.tagName === "DETAILS") d.open = true;
    }
    if (board.rejoin) board.rejoin();
    lanes().forEach((l, i) => (l.scrollLeft = left[i] || 0));
    scrollTo(scrollX, scrollY);
    // Never the timer chip: Enter there stops the timer.
    const n = $(".corner-notice");
    (document.getElementById(form.dataset.after || "") || (was && document.getElementById(was)) || (n && n.textContent.trim() && n) || $("main")).focus();
    init();
  };

  const plain = (form, who) => {
    // A form a later swap took off the page can't be sent from there.
    if (!form.isConnected) {
      form.hidden = true;
      document.body.append(form);
    }
    if (who && who.name) {
      const h = document.createElement("input");
      h.type = "hidden";
      h.name = who.name;
      h.value = who.value;
      form.append(h);
    }
    form.submit();
  };

  const send = async (form, who) => {
    busy.add(form);
    form.setAttribute("aria-busy", "true");
    try {
      let text;
      let panel = null;
      const sent = await fetch(form.action, {
        method: "POST",
        headers: { "X-Live": "1" },
        body: new URLSearchParams(new FormData(form, who)),
        credentials: "same-origin",
      }).catch(() => null);
      // No answer, or a server error, which may have come after the write: never sent again by itself.
      if (!sent || sent.status >= 500) return note("Couldn't save. Check your connection and try again.");
      if (sent.redirected) return location.reload();
      // Not 204: nothing was written (a refusal, a question): panel.js shows it here, else the plain post does.
      if (sent.status !== 204) {
        text = await sent.text().catch(() => "");
        return (board.show && board.show(form, text)) || plain(form, who);
      }
      // 204: written, so a missing or foreign address reloads this page, never posts again.
      let to = new URL(sent.headers.get("X-Location") || location.href, location.href);
      const stay = new URL(sent.headers.get("X-Stay") || to, location.href);
      if (stay.origin === location.origin && key(stay) === key(location)) {
        to = stay;
        panel = sent.headers.get("X-Panel");
      }
      if (to.origin !== location.origin) return location.reload();
      if (key(to) !== key(location)) return location.assign(to);
      const n = ++started;
      text = await read(to).catch(() => null);
      if (text === null) return location.assign(to);
      const row = form.classList.contains("task-done") && form.closest("[data-task-row], li.card");
      if (row && !calm()) {
        row.classList.add("is-leaving");
        await new Promise((r) => setTimeout(r, 160));
      }
      // A newer page is on screen already; what was typed here is saved, so it goes.
      if (n < shown) {
        if (board.leave) board.leave(form);
        return form.reset();
      }
      shown = n;
      swap(new DOMParser().parseFromString(text, "text/html"), form, who);
      if (panel && board.open) board.open(panel);
    } finally {
      busy.delete(form);
      form.removeAttribute("aria-busy");
    }
  };

  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (!form.matches("form[data-live]")) return;
    // An Undo of something this page shows no part of: a plain post, so nothing stale is left on screen.
    if (form.hasAttribute("data-fresh") && !$("[data-region]:not([data-region=corner])")) return;
    e.preventDefault();
    if (busy.has(form)) return;
    const who = e.submitter;
    const old = form.dataset.started && Date.now() - Date.parse(form.dataset.started) > 300000;
    // Past five minutes, discarding a timer asks first (panel.js).
    if (old && board.ask && !(who && who.name === "confirm")) return board.ask(form, who);
    send(form, who);
  });

  // A filter select changes the list and the address in place (not a page per arrow key).
  document.addEventListener("change", async (e) => {
    const form = e.target.closest("form[data-autosubmit]");
    if (!form || e.target.tagName !== "SELECT") return;
    const url = new URL(form.action);
    url.search = new URLSearchParams(new FormData(form));
    const n = ++started;
    let text = null;
    try {
      if (url.origin === location.origin) text = await read(url);
    } catch {
      text = null;
    }
    if (n < shown) return;
    if (text === null) return form.submit();
    shown = n;
    history.replaceState(null, "", url);
    swap(new DOMParser().parseFromString(text, "text/html"), form, e.target);
    const c = $("[data-count-text]");
    if (c) note(`Showing ${c.dataset.countText}.`);
  });

  init();
})();
