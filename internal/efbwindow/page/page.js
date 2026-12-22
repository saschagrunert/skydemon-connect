/**
 * The EFB app's page in a window of the PC's browser, for looking: see
 * internal/efbwindow, which serves it.
 *
 * The page is the EFB app's own, drawn by its script, SkyDemonConnect.js,
 * which is loaded after this one, of what the app in the sim hands over,
 * see SkyDemonConnect.inWindow in it. This stands in for what that script
 * takes of the EFB, asks SkyDemonConnect again and again for what to
 * show, and says so where there is nothing. It uses nothing of the web's.
 */
"use strict";

(function () {
  // How often SkyDemonConnect is asked: the EFB app hands its page over
  // each second. One that doesn't answer in ANSWER_MS, ASKS_DOWN times in a
  // row, doesn't run, or hangs: told within 10 seconds, as other news.
  const ASK_MS = 500;
  const ANSWER_MS = 2500;
  const ASKS_DOWN = 3;
  // The browser keeps whether the page is dimmed under this name.
  const DIM_KEY = "dim";

  // What is told in the page's place, by the news, see efbwindow's news:
  // "page" has none.
  const NEWS = {
    waiting: "Waiting for the EFB app in MSFS…",
    none:
      "Nothing from the EFB app in MSFS yet. With a flight loaded, the page " +
      "comes by itself within half a minute. If it doesn't, open the EFB " +
      "tablet in the cockpit once, as the app may start only then.",
    other:
      "The EFB app in MSFS is of another version of SkyDemonConnect: " +
      "restart MSFS.",
    down:
      "SkyDemonConnect isn't answering. Start it: the page then goes on by " +
      "itself.",
    broken: "This page can't be shown. Load it again with F5.",
  };

  const $ = (id) => document.getElementById(id);

  /** Appends child to el: an element, text, or a list of them. */
  function append(el, child) {
    if (Array.isArray(child)) {
      child.forEach((c) => append(el, c));
    } else if (child !== null && child !== undefined) {
      el.append(child);
    }
  }

  /** What the EFB app's script asks the sim: nothing, in a window. */
  function noSim() {
    throw new Error("a window's page doesn't read the sim");
  }

  window.msfssdk = {
    DisplayComponent: class {
      constructor(props) {
        this.props = props;
      }
      onAfterRender() {}
    },
    FSComponent: {
      createRef: () => ({ instance: null }),
      /** An element of tag, with its ref, class and children. */
      buildComponent(tag, props, ...children) {
        if (tag === "style") {
          // As a sheet of the document's: the server lets no element
          // bring a style.
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(children.join(""));
          document.adoptedStyleSheets = [sheet];
          return null;
        }
        const el = document.createElement(tag);
        for (const [name, value] of Object.entries(props || {})) {
          if (name === "ref") {
            value.instance = el;
          } else {
            el.setAttribute(name, value);
          }
        }
        append(el, children);
        return el;
      },
    },
    MagVar: { get: noSim },
  };
  window.SimVar = { GetSimVarValue: noSim, SetSimVarValue: noSim };

  // The EFB app, once its script is loaded, see EFB_API below, and its
  // page once there is one to show, see show.
  let App = null;
  let page = null;
  // The number of the page shown, "" for none, the build of this page's
  // files, "" before the first answer, and how many asks in a row weren't
  // answered.
  let number = "";
  let build = "";
  let failed = 0;

  /** Tells the news of that name, with the page before, if any, as old. */
  function tell(news) {
    const text = NEWS[news] || "";
    if ($("news").textContent !== text) {
      $("news").textContent = text;
    }
    $("page").classList.toggle("old", text !== "");
    if (text !== "") {
      number = "";
    }
  }

  /**
   * Shows state, what the EFB app handed over: its page, but for the cards
   * that have nothing but buttons to show.
   */
  function show(state) {
    if (page) {
      page.show(state);
    } else {
      const made = App.inWindow(state);
      const root = made.view.render();
      for (const [name, ref] of Object.entries(made.view.refs)) {
        ref.instance.id = "efb-" + name;
      }
      $("page").replaceChildren(root);
      made.view.onAfterRender(root);
      made.view.onOpen();
      page = made;
    }
    const s = page.view.props.sender;
    $("efb-importCard").hidden = !s.importStatus.get();
    // With Load alone to offer, "", it has no text: see view.js's showFuel.
    $("efb-needCard").hidden =
      !s.page.get().load && !s.loadStatus.get() && !s.taxiStatus.get();
    $("efb-createCard").hidden = !s.createStatus.get() && !s.created.get();
  }

  /** Asks SkyDemonConnect once what to show, and shows it. */
  async function ask() {
    let answer;
    let state;
    try {
      answer = await fetch("state?after=" + number, {
        headers: { "Skydemonconnect-Window": "1" },
        cache: "no-store",
        // Of the whole answer.
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      state = await answer.text();
    } catch {
      answer = null;
    }
    if (!answer || !answer.ok) {
      failed++;
      if (failed >= ASKS_DOWN) {
        tell("down");
      }
      return;
    }
    failed = 0;
    // SkyDemonConnect was updated: so is the page.
    const now = answer.headers.get("Skydemonconnect-Build");
    if (build !== "" && now !== build) {
      location.reload();
      return;
    }
    build = now;
    const news = answer.headers.get("Skydemonconnect-News");
    if (state !== "") {
      try {
        show(state);
      } catch (e) {
        console.error(e);
        tell("broken");
        return;
      }
      number = answer.headers.get("Skydemonconnect-Page");
    }
    tell(news);
  }

  /** Asks again and again. */
  async function go() {
    await ask();
    setTimeout(go, ASK_MS);
  }

  /** Dims the page, or no longer, and keeps that in the browser. */
  function dim(on) {
    document.documentElement.classList.toggle("dim", on);
    $("dim").setAttribute("aria-pressed", String(on));
    try {
      localStorage.setItem(DIM_KEY, on ? "1" : "");
    } catch {
      // A browser that keeps nothing: until the page is loaded again.
    }
  }

  let dimmed = false;
  try {
    dimmed = localStorage.getItem(DIM_KEY) === "1";
  } catch {
    // As above.
  }
  if (dimmed) {
    dim(true);
  }
  $("dim").addEventListener("click", () => {
    dim(!document.documentElement.classList.contains("dim"));
  });

  window.EFB_API = {
    use(app) {
      App = app;
      go();
    },
  };
})();
