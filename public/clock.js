// The timer clock, the Time logged note's expiry, the notice's Close, the discard question and the corner's scroll room
// (decisions 0062, 0063; split from live.js to keep each file under 3 KB gzipped). live.js sends "board:changed" after it
// changes the page.
(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  let ticker = null;

  const hm = (ms) => {
    const m = Math.max(0, Math.floor(ms / 60000));
    return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  };

  // The corner's height, so a control scrolled into view stops below it (WCAG 2.4.11).
  const room = () => {
    const c = $(".corner");
    if (c) document.documentElement.style.setProperty("--corner-h", `${Math.ceil(c.getBoundingClientRect().height + 8)}px`);
  };

  const tick = () => {
    const now = Date.now();
    const clocks = $$("time[data-since]");
    for (const t of clocks) t.textContent = hm(now - Date.parse(t.dataset.since));
    for (const n of $$("[data-expires]")) {
      if (Date.parse(n.dataset.expires) > now) continue;
      if (n.contains(document.activeElement)) $("main").focus();
      n.parentNode.replaceChildren();
    }
    room();
    return clocks.length > 0 || !!$("[data-expires]");
  };

  const watch = () => {
    if (tick() && !ticker) {
      ticker = setInterval(() => {
        if (!tick()) ticker = clearInterval(ticker);
      }, 15000);
    }
  };

  // Close empties the notice but keeps the element: it is the live region.
  const close = () => {
    const n = $(".corner-notice");
    if (!n) return;
    if (n.contains(document.activeElement)) $("main").focus();
    n.replaceChildren();
    const u = new URL(location.href);
    if (u.searchParams.has("change")) {
      u.searchParams.delete("change");
      history.replaceState(null, "", u);
    }
    room();
  };

  // A notice live.js wrote itself has no Close form: give it a button.
  const closable = () => {
    const n = $(".corner-notice");
    if (!n || !n.firstChild || n.querySelector("[data-corner-close],[data-expires]")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "button corner-button";
    // Marked, so a second board:changed does not add another.
    b.dataset.cornerClose = "";
    b.textContent = "Close";
    b.addEventListener("click", close);
    n.append(b);
  };

  // Past five minutes, discarding a timer asks first, in the corner (no pop-up).
  const ask = (form, who) => {
    if (form.querySelector("#discard-ask")) return;
    const box = document.createElement("div");
    const p = document.createElement("p");
    p.id = "discard-ask";
    p.className = "corner-text";
    p.textContent = `Discard the timer? It has run ${hm(Date.now() - Date.parse(form.dataset.started))}.`;
    const yes = document.createElement("button");
    yes.type = "submit";
    yes.name = "confirm";
    yes.value = "yes";
    yes.className = "button corner-button";
    yes.textContent = "Discard timer";
    yes.setAttribute("aria-describedby", p.id);
    const no = document.createElement("button");
    no.type = "button";
    no.className = "button corner-button";
    no.textContent = "Keep it";
    const keep = () => {
      box.remove();
      (who && who.isConnected ? who : form.querySelector("button") || $("main")).focus();
    };
    no.addEventListener("click", keep);
    box.addEventListener("keydown", (e) => e.key === "Escape" && keep());
    box.append(p, yes, no);
    form.append(box);
    yes.focus();
  };
  if (window.board) window.board.ask = ask;

  document.addEventListener("submit", (e) => {
    if (!e.target.matches?.("form[data-corner-close]")) return;
    e.preventDefault();
    close();
  });
  // A turned phone or a zoom changes the corner's height.
  addEventListener("resize", room);
  document.addEventListener("board:changed", closable);
  document.addEventListener("board:changed", watch);
  watch();
})();
