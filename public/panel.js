// Panels (decision 0065): a board page's form shown on the page the owner is on. A data-panel link opens one after its
// line; a live form answered with a question or a refusal has it in its own place. Only a fetched page is parsed, never
// text read from this one. Also an opened row's forms. With scripts off these are plain links and pages.
(() => {
  const board = window.board;
  if (!board) return;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const byId = (id) => (id ? document.getElementById(id) : null);
  const take = (n) => document.importNode(n, true);
  const page = (text) => new DOMParser().parseFromString(text, "text/html");
  const busy = new WeakSet();
  // The one panel a link opened, with the link's id; and each question's element with the form it stands in for.
  let opened = null;
  const asking = new Map();
  let turns = 0;
  let made = 0;

  const make = () => {
    const el = document.createElement("section");
    el.className = "inline-panel";
    el.setAttribute("aria-labelledby", `panel-${++made}`);
    return el;
  };

  // The page's heading as an h2, its one line of introduction, and its form. False when the page has no form to show.
  const fill = (el, doc) => {
    const body = $("[data-panel-body]", doc);
    const h1 = $("h1", doc);
    if (!body || !h1) return false;
    const h2 = document.createElement("h2");
    h2.id = el.getAttribute("aria-labelledby");
    h2.tabIndex = -1;
    h2.append(...Array.from(h1.childNodes, take));
    const lede = $("main .lede", doc);
    el.replaceChildren(h2, ...(lede && !body.contains(lede) ? [take(lede)] : []), take(body));
    for (const f of $$("form[method=post]", el)) {
      if (new URL(f.action).origin === location.origin) f.setAttribute("data-live", "");
    }
    return true;
  };

  const focus = (el) => $(".error-summary, h2", el).focus();
  const isOpen = () => opened && opened.el.isConnected;

  const close = (el, back) => {
    const form = asking.get(el);
    let to = null;
    if (asking.delete(el)) {
      if (form) el.replaceWith(form);
      else el.remove();
      to = form && $("select, button", form);
    } else if (opened && opened.el === el) {
      el.remove();
      to = byId(opened.id);
      opened = null;
    }
    if (back) (to || $("main")).focus();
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

  // A panel something was typed in is never replaced: the focus goes to it instead.
  const keeps = () => isOpen() && opened.dirty && (focus(opened.el), true);

  board.open = async (path, link) => {
    const turn = ++turns;
    const to = new URL(path, location.href);
    if (to.origin !== location.origin || keeps()) return;
    const text = await board.read(to).catch(() => null);
    if (turn !== turns || keeps()) return;
    const el = make();
    if (text === null || !fill(el, page(text))) {
      if (link) location.assign(to);
      return;
    }
    if (opened) close(opened.el);
    const same = (a) => a.id && a.pathname === to.pathname && a.search === to.search;
    const from = (link && byId(link.id)) || $$("a[data-panel]").find(same);
    place(el, from);
    opened = { el, id: from ? from.id : "" };
    focus(el);
  };

  // A question or a refusal, where the form was; after the page's head for the corner's Undo, or when the form has gone.
  board.show = (form, text) => {
    const doc = page(text);
    const held = form.closest(".inline-panel");
    if (held && held.isConnected) return fill(held, doc) && (focus(held), true);
    const el = make();
    if (!fill(el, doc)) return false;
    if (form.isConnected && !form.closest(".corner")) {
      form.replaceWith(el);
      asking.set(el, form);
    } else {
      place(el);
      asking.set(el, null);
    }
    for (let d = el.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
    focus(el);
    return true;
  };

  // The form was sent and written: its panel is done.
  board.leave = (form) => {
    const el = form.closest(".inline-panel");
    if (el) close(el);
  };

  // After a swap: a panel still being filled in goes back to its link, unless the page no longer has that link.
  board.rejoin = () => {
    for (const el of asking.keys()) if (!el.isConnected) asking.delete(el);
    if (!opened || opened.el.isConnected) return;
    const link = byId(opened.id);
    if (opened.id && !link) opened = null;
    else place(opened.el, link);
  };

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest("a");
    if (!a) return;
    const el = a.closest(".inline-panel");
    if (el) {
      if (!a.matches(".form-cancel, .confirm-cancel, .back-link a")) return;
      e.preventDefault();
      return close(el, true);
    }
    if (!a.id || !a.hasAttribute("data-panel")) return;
    e.preventDefault();
    if (isOpen() && opened.id === a.id) focus(opened.el);
    else board.open(a.href, a);
  });

  document.addEventListener("input", (e) => {
    const el = e.target.closest(".inline-panel");
    if (el) el.dataset.dirty = "";
    if (opened && opened.el === el) opened.dirty = true;
  });

  // Escape closes a panel nothing was typed in (in a select it only closes the select's own list).
  document.addEventListener("keydown", (e) => {
    const el = e.key === "Escape" && !e.defaultPrevented && e.target.tagName !== "SELECT" && e.target.closest(".inline-panel");
    if (el && !("dirty" in el.dataset)) close(el, true);
  });

  // A GET form in a panel (Show tasks) fills the panel again.
  document.addEventListener("submit", async (e) => {
    const form = e.target;
    const el = form.method === "get" && form.closest(".inline-panel");
    const url = new URL(form.action);
    if (!el || url.origin !== location.origin) return;
    e.preventDefault();
    url.search = new URLSearchParams(new FormData(form));
    const text = await board.read(url).catch(() => null);
    if (!el.isConnected) return;
    if (text === null || !fill(el, page(text))) return location.assign(url);
    focus(el);
  });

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
