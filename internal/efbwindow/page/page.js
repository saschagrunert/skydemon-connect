/**
 * The EFB app's page in a window of the PC's browser: see
 * internal/efbwindow, which serves it.
 *
 * The page is the EFB app's own, drawn by its script, SkyDemonConnect.js,
 * which is loaded after this one, of what the app in the sim hands over,
 * see SkyDemonConnect.inWindow in it. This stands in for what that script
 * takes of the EFB, asks SkyDemonConnect again and again for what to
 * show, and says so where there is nothing. A tap that acts it sends to
 * SkyDemonConnect, for the app in the sim, and says how that went. The pin
 * beside the status line, or the news before there is a page, is its own:
 * SkyDemonConnect keeps the window on top. It uses nothing of the web's.
 */
"use strict";

(function () {
  // How often SkyDemonConnect is asked: the EFB app hands its page over
  // each second. One that doesn't answer in ANSWER_MS, ASKS_DOWN times in a
  // row, doesn't run, or hangs: told within 10 seconds, as other news.
  const ASK_MS = 500;
  const ANSWER_MS = 2500;
  const ASKS_DOWN = 3;
  // While a tap is on its way, it is asked this often: what the tap does
  // then shows soon.
  const ASK_SOON_MS = 200;
  // SkyDemonConnect tells within 5 seconds whether the app in the sim got a
  // tap: one that hasn't after this hangs.
  const FETCHED_MS = 8000;
  // The app in the sim tells within a second how a tap it got went: once
  // this long passed, no longer.
  const TOLD_MS = 6000;
  // A tap that steps a figure up or down, of the EFB app's FIELD_TAP: which
  // one, and by how many metres or knots, STEP_MAX at most in one tap.
  const STEP = /^(\d less|own takeoff|own landing|own cross) (-?\d+)$/;
  const STEP_MAX = 1000;
  // How long the page says that a tap went wrong, unless another follows.
  const SAID_MS = 20000;
  // What is shown changes under no mouse button that is down, for this long
  // at most, should its end not be told: a click does what was seen.
  const PRESS_MS = 3000;
  // How large the page is here, of its size on the EFB's tablet, which is
  // touched and read from the pilot's seat; its text at least TEXT_MIN_PX.
  const SCALE = 0.5;
  const TEXT_MIN_PX = 10;
  // SkyDemonConnect opened this window by itself as MSFS started: it closes
  // with MSFS, see efbwindow.MSFSURL.
  const WITH_MSFS = location.search === "?with=msfs" ? "&with=msfs" : "";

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
    restart:
      "Restart MSFS once: it loads SkyDemonConnect's EFB app only as it " +
      "starts.",
    tray:
      "The EFB app in MSFS can't hand its page over: SkyDemonConnect's tray " +
      "menu says why.",
    off:
      "The EFB app in MSFS is of another version of SkyDemonConnect, and " +
      "isn't updated while SkyDemon routes are off: tick them in " +
      "SkyDemonConnect's Settings, restart it, then MSFS.",
    broken: "This page can't be shown. Load it again with F5.",
  };

  // What is told of the taps, by why they went wrong, of the names of their
  // buttons: SkyDemonConnect or the app in the sim didn't get one, the app
  // didn't do it, or nobody told whether it did.
  const SENT = "On its way to MSFS…";
  const TAP = {
    old: (of) =>
      "Not done: " +
      of +
      ". The page is an old one, as its top says. Tap again once it is back.",
    lost: (of) =>
      "Not done: " +
      of +
      ". The EFB app in MSFS didn't take your tap, e.g. as the sim is " +
      "paused, loading or closed. Tap again.",
    changed: (of) =>
      "Not done: " +
      of +
      ". The page changed as you tapped. Look at it again, then tap.",
    unknown: (of) =>
      "Nobody told whether it was done: " +
      of +
      ". Check it before you tap again.",
    // The pin's, see clickPin.
    pin: (of) =>
      "Not done: " +
      of +
      ". SkyDemonConnect couldn't change this window: see Open log in its " +
      "tray menu.",
  };

  const $ = (id) => document.getElementById(id);
  // The pin and the row it is in, which moves into the page, see show.
  const pin = $("pin");
  const row = $("line");
  // Whether this window has no tabs: SkyDemonConnect finds it by its title.
  const alone = window.matchMedia("(display-mode: standalone)");

  /** Appends child to el: an element, text, or a list of them. */
  function append(el, child) {
    if (Array.isArray(child)) {
      child.forEach((c) => append(el, c));
    } else if (child !== null && child !== undefined) {
      el.append(child);
    }
  }

  /**
   * css, the EFB app's style, for a page of SCALE: its lengths in px, but
   * for the thinnest lines, and no text smaller than TEXT_MIN_PX. What is
   * in em follows the page's text, see show. Not by CSS's zoom, whose
   * widths browsers tell differently, and which knows no smallest text.
   */
  function scaled(css) {
    return css
      .replace(/([\d.]+)px/g, (px, n) => (n > 1 ? n * SCALE + "px" : px))
      .replace(
        /font-size: ([\d.]+em)/g,
        `font-size: max(${TEXT_MIN_PX}px, $1)`,
      );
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
          sheet.replaceSync(scaled(children.join("")));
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
  // The taps on their way, by their IDs: what was tapped, as text, its
  // element and that one's name, and by when the app in the sim is to tell
  // how it went, 0 while it hasn't got it. steps are those of a figure that
  // wait for the one before, by what they step, see send. wrong holds the names of those
  // gone wrong since the last click, by why, see TAP, until wrongUntil.
  const taps = new Map();
  const steps = new Map();
  const wrong = new Map();
  let wrongUntil = 0;
  // When a mouse button went down on the page, long ago while none is, and
  // the element last clicked there.
  let pressedAt = -Infinity;
  let clicked = null;
  // Whether a click on the pin is on its way, and how many were answered:
  // what SkyDemonConnect told before that of the pin is no longer so.
  let pinning = false;
  let pins = 0;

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

  /** Shows state, what the EFB app handed over. */
  function show(state) {
    if (page) {
      page.show(state);
      return;
    }
    const made = App.inWindow(state);
    made.view.scale = SCALE;
    const root = made.view.render();
    for (const [name, ref] of Object.entries(made.view.refs)) {
      ref.instance.id = "efb-" + name;
    }
    $("page").replaceChildren(root);
    const line = made.view.refs.statusBar.instance;
    line.replaceWith(row);
    row.replaceChildren(line, pin);
    made.view.onAfterRender(root);
    made.view.onOpen();
    made.view.props.sender.send = send;
    page = made;
  }

  /** Says how the taps go, those gone wrong and those on their way. */
  function sayTaps() {
    if (Date.now() >= wrongUntil) {
      wrong.clear();
    }
    const text = [...wrong]
      .map(([why, names]) => TAP[why]([...names].join(", ")))
      .concat(taps.size > 0 ? SENT : [])
      .join("\n");
    if ($("tap").textContent !== text) {
      $("tap").textContent = text;
    }
    $("tap").classList.toggle("bad", wrong.size > 0);
  }

  /** Notes that what is named so went wrong, why as TAP names it. */
  function wentWrong(why, name) {
    wrong.set(why, (wrong.get(why) || new Set()).add(name));
    wrongUntil = Date.now() + SAID_MS;
  }

  /**
   * Ends the tap of id, gone wrong as TAP names it, "" for done. The steps
   * that waited for it follow, or went wrong with it.
   */
  function ended(id, why) {
    const { of, el, name } = taps.get(id);
    const next = steps.get(of);
    steps.delete(of);
    taps.delete(id);
    if (![...taps.values()].some((t) => t.el === el)) {
      el.classList.toggle("sent", false);
    }
    if (why) {
      wentWrong(why, name);
      if (next) {
        wentWrong(why, next.name);
      }
    } else if (next && next.by !== 0) {
      post({ ...next.tap, of: next.of + " " + next.by }, of, next);
    }
    sayTaps();
  }

  /** What fetch POSTs of what, as SkyDemonConnect takes it from this page. */
  function posted(what) {
    return {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Skydemonconnect-Window": "1",
      },
      body: JSON.stringify(what),
      signal: AbortSignal.timeout(FETCHED_MS),
    };
  }

  /**
   * Sends tap, one on the page as WindowSender has it, to the app in the
   * sim: SkyDemonConnect answers once that got it, or that it didn't
   * within a few seconds. The same one again while it is on its way, as by
   * a double click, counts once, but each step of a figure counts: those
   * tapped meanwhile are summed up, up and down, and follow it as one.
   */
  function send(tap) {
    const step = tap.do === "pickField" ? STEP.exec(tap.of) : null;
    const of = JSON.stringify(step ? { ...tap, of: step[1] } : tap);
    // A switch and a route have a name in their button's text, which may be
    // another once this is told; a frequency's is that before the radio that
    // has it.
    const named = clicked.querySelector(".sdc-name");
    const radio = named ? null : clicked.querySelector(".sdc-radio");
    const text = (named || clicked).textContent;
    const name =
      radio && text.endsWith(radio.textContent)
        ? text.slice(0, -radio.textContent.length)
        : text;
    const button = { el: clicked, name };
    if ([...taps.values()].some((t) => t.of === of)) {
      if (step) {
        const by = (steps.get(of) || { by: 0 }).by + Number(step[2]);
        steps.set(of, {
          ...button,
          tap,
          of: step[1],
          by: Math.max(-STEP_MAX, Math.min(by, STEP_MAX)),
        });
      }
      return;
    }
    wrong.clear();
    post(tap, of, button);
  }

  /** Sends tap, of as send has it, of the button el named name. */
  async function post(tap, of, { el, name }) {
    const id = crypto.randomUUID();
    taps.set(id, { of, el, name, by: 0 });
    el.classList.toggle("sent", true);
    if ($("page").classList.contains("old")) {
      ended(id, "old");
      return;
    }
    sayTaps();
    let answer;
    try {
      answer = await fetch("tap", posted({ id, ...tap }));
    } catch {
      ended(id, "unknown");
      return;
    }
    if (!answer.ok) {
      ended(id, "lost");
      return;
    }
    // The state that tells how it went may have been first.
    if (taps.has(id)) {
      taps.get(id).by = Date.now() + TOLD_MS;
    }
  }

  /** Ends the taps the app in the sim told of, or no longer will. */
  function hearTaps() {
    const heard = page ? page.view.props.sender.tapped : [];
    for (const { id, done } of heard) {
      if (taps.has(id)) {
        ended(id, done ? "" : "changed");
      }
    }
    for (const [id, { by }] of [...taps]) {
      if (by > 0 && Date.now() > by) {
        ended(id, "unknown");
      }
    }
    sayTaps();
  }

  /**
   * Has the pin in a window without tabs alone. In full screen (F11) a tab
   * is as one: that window is what it was before.
   */
  function showAlone() {
    if (!window.matchMedia("(display-mode: fullscreen)").matches) {
      pin.hidden = !alone.matches;
    }
  }

  /** Shows whether this window is kept on top. */
  function showPin(on) {
    pin.setAttribute("aria-pressed", String(on));
  }

  /**
   * Has SkyDemonConnect keep this window on top, or no longer where it is:
   * the pin changes once it did, and what went wrong is said as of a tap.
   */
  async function clickPin() {
    if (pinning) {
      return;
    }
    pinning = true;
    wrong.clear();
    const on = pin.getAttribute("aria-pressed") !== "true";
    let why = "unknown";
    try {
      const answer = await fetch("pin", posted({ on }));
      why = answer.ok ? "" : "pin";
    } catch {
      // Told as such, and the next answer shows what the window is.
    }
    pinning = false;
    pins++;
    if (why) {
      wentWrong(why, on ? pin.title : "No longer keep this window on top");
    } else {
      showPin(on);
    }
    sayTaps();
  }

  /** Asks SkyDemonConnect once what to show, and shows it. */
  async function ask() {
    const before = pins;
    let answer;
    let state;
    try {
      answer = await fetch("state?after=" + number + WITH_MSFS, {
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
    if (answer.headers.get("Skydemonconnect-Close")) {
      // Where the browser doesn't, the news tells that nothing comes.
      window.close();
    }
    // SkyDemonConnect was updated: so is the page.
    const now = answer.headers.get("Skydemonconnect-Build");
    if (build !== "" && now !== build) {
      location.reload();
      return;
    }
    build = now;
    if (!pinning && pins === before) {
      showPin(answer.headers.get("Skydemonconnect-Pinned") === "1");
    }
    const news = answer.headers.get("Skydemonconnect-News");
    if (state !== "" && Date.now() - pressedAt < PRESS_MS) {
      // The next answer brings it.
      return;
    }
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

  /**
   * Asks again and again. The next timer is set only once the answer came:
   * a browser has a hidden page whose timers set each other ask once a
   * minute only, so its window would close late with MSFS.
   */
  async function go() {
    await ask();
    hearTaps();
    setTimeout(go, taps.size > 0 ? ASK_SOON_MS : ASK_MS);
  }

  $("page").addEventListener("pointerdown", () => {
    pressedAt = Date.now();
  });
  for (const end of ["pointerup", "pointercancel"]) {
    window.addEventListener(end, () => {
      pressedAt = -Infinity;
    });
  }
  // Before the EFB app's own listeners, which send the tap.
  $("page").addEventListener(
    "click",
    (e) => {
      clicked = e.target.closest(".sdc-button, .sdc-switch");
    },
    true,
  );

  // The mouse leaves the pin no keyboard, also without a click, e.g. dragged
  // off it: the next key, e.g. one meant for the sim, is no click.
  pin.addEventListener("mousedown", (e) => {
    e.preventDefault();
    pin.blur();
  });
  pin.addEventListener("click", clickPin);
  alone.addEventListener("change", showAlone);
  showAlone();

  window.EFB_API = {
    use(app) {
      App = app;
      go();
    },
  };
})();
