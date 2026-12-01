// Panels (decision 0065): a board page's form shown on the page the owner is on. A data-panel link opens one after its
// line; a live form answered with a question or a refusal has it in its own place. Only a fetched page is parsed, never
// text read from this one. Also an opened row's forms and the discard question. With scripts off these are plain links
// and pages.
(() => {
  const board = window.board;
  if (!board) return;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const take = (n) => document.importNode(n, true);
  const page = (text) => new DOMParser().parseFromString(text, "text/html");
  const busy = new WeakSet();
  // The one open panel: its element, the id of the link it came from, or the form it stands in for.
  let panel = null;
  let asked = 0;

  const make = () => {
    const el = document.createElement("section");
    el.className = "inline-panel";
    el.setAttribute("aria-labelledby", "panel-heading");
    return el;
  };

  // The page's heading as an h2, its one line of introduction, and its form. False when the page has no form to show.
  const fill = (el, doc) => {
    const body = $("[data-panel-body]", doc);
    const h1 = $("h1", doc);
    if (!body || !h1) return false;
    const h2 = document.createElement("h2");
    h2.id = "panel-heading";
    h2.tabIndex = -1;
    h2.append(...Array.from(h1.childNodes, take));
    const lede = $("main .lede", doc);
    el.replaceChildren(h2, ...(lede && !body.contains(lede) ? [take(lede)] : []), take(body));
    for (const f of $$("form[method=post]", el)) f.setAttribute("data-live", "");
    return true;
  };

  const focus = () => ($(".error-summary", panel.el) || $("#panel-heading", panel.el)).focus();

  const close = (back) => {
    if (!panel) return;
    const { el, id, form } = panel;
    panel = null;
    if (form) el.replaceWith(form);
    else el.remove();
    if (back) ((form ? $("select, button", form) : id && document.getElementById(id)) || $("main")).focus();
  };

  // After the link's line; with no link, after the page's head.
  const place = (el, link) => {
    let spot = link && link.closest("[data-panel-spot], p");
    if (!spot) {
      const main = $("main");
      spot = $("h1", main) || main.firstElementChild;
      while (spot.parentElement !== main) spot = spot.parentElement;
    }
    spot.after(el);
  };

  board.open = async (path, link) => {
    const turn = ++asked;
    const to = new URL(path, location.href);
    if (to.origin !== location.origin) return;
    const text = await board.read(to).catch(() => null);
    if (turn !== asked) return;
    const el = make();
    if (text === null || !fill(el, page(text))) {
      if (link) location.assign(to);
      return;
    }
    close();
    const from = link || $$("a[data-panel]").find((a) => a.pathname === to.pathname);
    place(el, from);
    panel = { el, id: from ? from.id : "" };
    focus();
  };

  // A question or a refusal, where the form was (after the page's head for the corner's Undo). True when it is shown.
  board.show = (form, text) => {
    const doc = page(text);
    if (panel && panel.el.contains(form)) {
      if (!fill(panel.el, doc)) return false;
      panel.dirty = false;
      focus();
      return true;
    }
    const el = make();
    if (!fill(el, doc)) return false;
    close();
    if (form.closest(".corner")) {
      place(el);
      panel = { el, id: "" };
    } else {
      form.replaceWith(el);
      panel = { el, form };
    }
    for (let d = el.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
    focus();
    return true;
  };

  // Before a swap: a panel that was sent, or that stands in for a form the swap may redraw, is done.
  board.leave = (form) => {
    if (panel && (panel.form || panel.el.contains(form))) close();
  };

  // After it: a panel still being filled in goes back to its link, unless the page no longer has that link.
  board.rejoin = () => {
    if (!panel || panel.el.isConnected) return;
    const link = panel.id && document.getElementById(panel.id);
    if (panel.id && !link) panel = null;
    else place(panel.el, link);
  };

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest("a");
    if (!a) return;
    if (panel && panel.el.contains(a)) {
      if (!a.matches(".form-cancel, .confirm-cancel, .back-link a")) return;
      e.preventDefault();
      return close(true);
    }
    if (!a.hasAttribute("data-panel")) return;
    e.preventDefault();
    if (panel && panel.id === a.id) focus();
    else board.open(a.href, a);
  });

  document.addEventListener("input", (e) => {
    if (panel && panel.el.contains(e.target)) panel.dirty = true;
  });

  // Escape closes a panel nothing was typed in.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel && !panel.dirty && panel.el.contains(e.target)) close(true);
  });

  // A GET form in a panel (Show tasks) fills the panel again.
  document.addEventListener("submit", async (e) => {
    const form = e.target;
    if (form.method !== "get" || !panel || !panel.el.contains(form)) return;
    e.preventDefault();
    const url = new URL(form.action);
    if (url.origin !== location.origin) return;
    url.search = new URLSearchParams(new FormData(form));
    const { el } = panel;
    const text = await board.read(url).catch(() => null);
    if (!panel || panel.el !== el) return;
    if (text === null || !fill(el, page(text))) return location.assign(url);
    focus();
  });

  const hm = (ms) => {
    const m = Math.max(0, Math.floor(ms / 60000));
    return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  };

  // Past five minutes, discarding a timer asks first, in the corner (no pop-up).
  board.ask = (form, who) => {
    if ($("#discard-ask", form)) return;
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
      (who && who.isConnected ? who : $("button", form) || $("main")).focus();
    };
    no.addEventListener("click", keep);
    box.addEventListener("keydown", (e) => e.key === "Escape" && keep());
    box.append(p, yes, no);
    form.append(box);
    yes.focus();
  };

  // An opened row's forms (task-row.ts): a row swapped in by a post holds them in its <noscript> already; else they
  // come from the server. The <noscript>'s text is never read.
  document.addEventListener(
    "toggle",
    async ({ target: d }) => {
      const b = d.open && $(":scope > [data-actions]", d);
      const n = b && $(":scope > noscript", b);
      if (!n || busy.has(n)) return;
      if (n.firstElementChild) return n.replaceWith(...n.childNodes);
      busy.add(n);
      let r = null;
      try {
        const url = new URL(b.dataset.actions + "&back=" + encodeURIComponent(location.pathname + location.search), location.href);
        const text = url.origin === location.origin && (await board.read(url));
        r = text && $('[data-region^="actions-"]', page(text));
      } catch {
        r = null;
      }
      busy.delete(n);
      if (r) n.replaceWith(...Array.from(r.childNodes, take));
      else board.note("Couldn't load. Check your connection and try again.");
    },
    true,
  );
})();
