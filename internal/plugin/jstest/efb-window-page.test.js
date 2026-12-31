// What the page of the EFB app's window in the PC's browser says of
// SkyDemonConnect's answers, or without one, and of the taps on it, by its
// page.js, with stand-ins for the browser's and the EFB app's: what it
// shows of an answer, screenshots/render.js checks, in Chromium.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { settle } = require("./load.js");

const FILES = path.join(__dirname, "../../efbwindow/page");
const PAGE = path.join(FILES, "page.js");
const HTML = fs.readFileSync(path.join(FILES, "index.html"), "utf8");
// What the pin is called there, also in what is said of a click on it.
const PIN = "Keep this window on top";

/**
 * An element, as page.js uses those of index.html: fire(name, e) calls its
 * listener of that name.
 */
function element() {
  const classes = new Set();
  const listeners = {};
  const attributes = {};
  return {
    textContent: "",
    classes,
    getAttribute: (name) => attributes[name],
    setAttribute: (name, value) => (attributes[name] = value),
    classList: {
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name),
    },
    replaceChildren() {},
    replaceWith() {},
    addEventListener: (name, then) => (listeners[name] = then),
    fire: (name, e) => listeners[name](e),
  };
}

/**
 * A button of text or, with a hint, a switch named so; with a radio, a
 * frequency's, with that after its text as the radio that has it.
 */
function control(text, hint, radio) {
  const name = hint && { textContent: text };
  const badge = radio && { textContent: radio };
  return {
    ...element(),
    textContent: text + (hint || "") + (radio || ""),
    querySelector: (of) =>
      (of === ".sdc-name" && name) || (of === ".sdc-radio" && badge) || null,
  };
}

/**
 * page.js run, at the address whose query is search, whose requests
 * answer(init, url) answers: { says, old, pass, reloads, closes, saysTap,
 * bad, button, click, press, shown }. says is the news it tells, old whether
 * what it shows is grey, pass(ms) lets that time pass, in which its timers
 * fire, also those that end a request, and reloads is how often it loaded
 * itself again, which ends it: no timer fires after; closes how often it
 * closed its window. saysTap is what it tells of the taps, bad whether that
 * is something gone wrong; click(tap, on) a click on on, its button without,
 * which sends tap, press(name) that of the mouse's button, and shown the
 * states shown. pin() clicks the pin, pinned is whether that is on, and
 * there whether it is to be seen; pressPin() is a press of a mouse button on
 * it, no click yet, tabToPin() has it get the keyboard by a key, and hasKeys
 * is whether it has that; displays(mode) has the window in that display-mode,
 * at first the mode given. breaks(times) has the EFB app's page fail that
 * often as it is drawn, half way, and errors are those told in the console.
 */
function opened(answer, search = "", mode = "standalone") {
  const elements = {};
  const $ = (id) => (elements[id] = elements[id] || element());
  let now = 0;
  let timers = [];
  let reloads = 0;
  let closes = 0;
  const button = control("Send to avionics");
  const shown = [];
  const sender = { tapped: [] };
  // The EFB app's class, by its inWindow: of a state, how the taps went.
  const show = (state) => {
    shown.push(state);
    sender.tapped = JSON.parse(state);
  };
  let view = null;
  const app = {
    inWindow(state) {
      show(state);
      view = {
        refs: { statusBar: { instance: element() } },
        props: { sender },
        render() {},
        onAfterRender() {
          if (breaks-- > 0) {
            throw new Error("half way");
          }
        },
        onOpen() {},
      };
      return { view, show };
    },
  };
  const around = element();
  const modes = [];
  const errors = [];
  const gone = new Set();
  let breaks = 0;
  let keys = false;
  let ids = 0;
  const setTimer = (then, ms) => timers.push({ then, at: now + ms });
  const context = vm.createContext({
    document: { getElementById: (id) => (gone.has(id) ? null : $(id)) },
    CSSStyleSheet: class {
      replaceSync(css) {
        this.css = css;
      }
    },
    location: { search, reload: () => reloads++ },
    close: () => closes++,
    console: { error: (e) => errors.push(e.message) },
    Date: { now: () => now + 1 },
    addEventListener: around.addEventListener,
    matchMedia: (query) => ({
      get matches() {
        return query === "(display-mode: " + mode + ")";
      },
      addEventListener: (name, then) => modes.push({ query, then }),
    }),
    crypto: { randomUUID: () => "id" + ++ids },
    setTimeout: setTimer,
    AbortSignal: {
      timeout(ms) {
        const aborted = [];
        setTimer(() => aborted.forEach((then) => then()), ms);
        return { addEventListener: (name, then) => aborted.push(then) };
      },
    },
    fetch: (url, init) => answer(init, url),
  });
  context.window = context;
  // What page.js moved into the page is gone with it.
  $("page").replaceChildren = () =>
    shown.length > 1 && ["line", "pin"].forEach((id) => gone.add(id));
  $("line").replaceChildren = () => gone.clear();
  $("pin").title = PIN;
  $("pin").hidden = /<button[^>]* hidden/.test(HTML.replace(/\s+/g, " "));
  $("pin").blur = () => (keys = false);
  vm.runInContext(fs.readFileSync(PAGE, "utf8"), context, { filename: PAGE });
  context.EFB_API.use(app);
  return {
    shown,
    // The EFB app's page, the scale it is told as it is made, and its
    // style, css, as this page has it.
    scale: () => view.scale,
    styled(css) {
      context.msfssdk.FSComponent.buildComponent("style", null, css);
      return context.document.adoptedStyleSheets[0].css;
    },
    button,
    saysTap: () => $("tap").textContent,
    bad: () => $("tap").classes.has("bad"),
    click(tap, on = button) {
      $("page").fire("click", { target: { closest: () => on } });
      sender.send(tap);
    },
    press: (name) => (name === "pointerdown" ? $("page") : around).fire(name),
    pin: () => $("pin").fire("click"),
    pressPin() {
      let takes = true;
      $("pin").fire("mousedown", { preventDefault: () => (takes = false) });
      keys = keys || takes;
    },
    tabToPin: () => (keys = true),
    hasKeys: () => keys,
    pinned: () => $("pin").getAttribute("aria-pressed") === "true",
    there: () => !$("pin").hidden,
    errors,
    breaks: (times) => (breaks = times),
    displays(now) {
      const changed = [mode, now].map((of) => "(display-mode: " + of + ")");
      mode = now;
      modes
        .filter(({ query }) => changed.includes(query))
        .forEach(({ then }) => then());
    },
    says: () => $("news").textContent,
    old: () => $("page").classes.has("old"),
    reloads: () => reloads,
    closes: () => closes,
    async pass(ms) {
      for (const end = now + ms; now < end; now += 100) {
        await settle();
        const due = timers.filter((t) => t.at <= now && !reloads);
        timers = timers.filter((t) => t.at > now);
        due.forEach((t) => t.then());
      }
      await settle();
    },
  };
}

/**
 * SkyDemonConnect's answer of news, with state to show, "" for nothing new,
 * of a page whose files are of that build, with the headers more.
 */
function told(news, build = "b", state = "", more = {}) {
  const headers = {
    ...more,
    "Skydemonconnect-News": news,
    "Skydemonconnect-Build": build,
  };
  return {
    ok: true,
    headers: { get: (name) => headers[name] },
    text: () => Promise.resolve(state),
  };
}

test("window page: a SkyDemonConnect that hangs is told within ten seconds, as one that quit, until it answers again", async () => {
  let answer = () => Promise.resolve(told("page"));
  const page = opened((init) => answer(init));
  await page.pass(1000);
  assert.equal(page.says(), "");
  assert.ok(!page.old());

  // Neither an answer nor a body comes.
  const never = (signal) =>
    new Promise((resolve, reject) =>
      signal.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  for (const hang of [
    ({ signal }) => never(signal),
    ({ signal }) =>
      Promise.resolve(
        Object.assign(told("page"), { text: () => never(signal) }),
      ),
  ]) {
    answer = hang;
    await page.pass(5000);
    assert.equal(page.says(), "");
    await page.pass(5000);
    assert.match(page.says(), /^SkyDemonConnect isn't answering\. Start it: /);
    assert.ok(page.old());

    answer = () => Promise.resolve(told("page"));
    await page.pass(3000);
    assert.equal(page.says(), "");
    assert.ok(!page.old());
  }

  answer = () => Promise.reject(new Error("refused"));
  await page.pass(2000);
  assert.match(page.says(), /^SkyDemonConnect isn't answering/);
});

test("window page: each news but the page is told, with what is shown as old", async () => {
  let news = "waiting";
  const page = opened(() => Promise.resolve(told(news)));
  for (const [name, text] of [
    ["waiting", /^Waiting for the EFB app/],
    ["none", /^Nothing from the EFB app in MSFS yet\. With a flight loaded, /],
    ["other", /^The EFB app in MSFS is of another version .*: restart MSFS\.$/],
    ["restart", /^Restart MSFS once: it loads SkyDemonConnect's EFB app only /],
    [
      "tray",
      /^The EFB app in MSFS can't hand its page over: .* tray menu says /,
    ],
    [
      "off",
      /^The EFB app in MSFS .* while SkyDemon routes are off: tick them /,
    ],
  ]) {
    news = name;
    await page.pass(1000);
    assert.match(page.says(), text);
    assert.ok(page.old());
  }
});

test("window page: it asks again only half a second after the last answer, as a browser slows a hidden page whose timers set each other", async () => {
  let asks = 0;
  let answer = null;
  const page = opened(() => {
    asks++;
    return new Promise((resolve) => (answer = resolve));
  });
  await page.pass(1500);
  assert.equal(asks, 1);
  answer(told("waiting"));
  await page.pass(400);
  assert.equal(asks, 1);
  await page.pass(200);
  assert.equal(asks, 2);
});

test("window page: the EFB app's page half as large, its text 10 px at least", async () => {
  const { page } = await tappable(() => Promise.resolve({ ok: true }));
  assert.equal(page.scale(), 0.5);
  assert.equal(
    page.styled(
      ".a { padding: 13px 0 -4px 1em; border: 1px solid; font-size: 24px; }" +
        " .b { font-size: 0.8em; }",
    ),
    ".a { padding: 6.5px 0 -2px 1em; border: 1px solid; font-size: 12px; }" +
      " .b { font-size: max(10px, 0.8em); }",
  );
});

test("window page: nothing of its own but the news, above the EFB app's page, the taps and the pin", () => {
  const body = HTML.slice(HTML.indexOf("<body>"), HTML.indexOf("</body>"));
  assert.deepEqual(body.match(/<(?!script)\w+(?: id="\w+")?/g), [
    "<body",
    '<div id="top"',
    '<div id="news"',
    '<div id="line"',
    "<button",
    "<svg",
    "<path",
    "<path",
    '<main id="page"',
    '<div id="tap"',
  ]);
});

test("window page: a dark one, so that the browser's scroll bar is dark too", () => {
  // As window-640.png shows it.
  assert.match(HTML, /<meta name="color-scheme" content="dark" \/>/);
});

test("window page: it loads itself again once SkyDemonConnect was updated", async () => {
  let build = "b";
  const page = opened(() => Promise.resolve(told("page", build)));
  await page.pass(3000);
  assert.equal(page.reloads(), 0);

  build = "c";
  await page.pass(1000);
  assert.equal(page.reloads(), 1);
});

test("window page: only one opened as MSFS started says so, and closes its window once told", async () => {
  for (const [search, asks] of [
    ["?with=msfs", "state?after=&with=msfs"],
    ["", "state?after="],
  ]) {
    let answer = told("waiting");
    const urls = [];
    const page = opened((init, url) => {
      urls.push(url);
      return Promise.resolve(answer);
    }, search);
    await page.pass(1000);
    assert.equal(page.closes(), 0);
    assert.equal(urls[0], asks);

    answer = told("none", "b", "", { "Skydemonconnect-Close": "1" });
    await page.pass(300);
    assert.equal(page.closes(), 1);
    // A browser that leaves it open.
    assert.match(page.says(), /^Nothing from the EFB app in MSFS yet/);
  }
});

/**
 * A page that shows the EFB app's, whose taps are answered as passed(tap)
 * promises: { page, tapped, taps }, tapped what the app told last of how
 * the taps went, and taps those sent.
 */
async function tappable(passed) {
  const it = { news: "page", tapped: [], taps: [] };
  it.page = opened((init, url) => {
    if (url !== "tap") {
      return Promise.resolve(told(it.news, "b", JSON.stringify(it.tapped)));
    }
    const tap = JSON.parse(init.body);
    it.taps.push({ init, tap });
    return passed(tap, init);
  });
  await it.page.pass(600);
  return it;
}

const TAP = { do: "sendNewest", of: "", seen: "s1" };

test("window page: a tap is said to be on its way until the app tells it did it", async () => {
  let fetched;
  const it = await tappable(
    () => new Promise((resolve) => (fetched = resolve)),
  );
  const { page, taps } = it;
  assert.equal(page.saysTap(), "");
  page.click(TAP);
  // At once.
  assert.equal(page.saysTap(), "On its way to MSFS…");
  assert.ok(!page.bad() && page.button.classes.has("sent"));
  // A double click counts once; another tap is one of its own.
  page.click(TAP);
  page.click({ do: "tune", of: "com 118.755", seen: "s1" });
  await page.pass(100);
  assert.deepEqual(
    taps.map(({ tap }) => tap),
    [
      { id: "id1", ...TAP },
      { id: "id2", do: "tune", of: "com 118.755", seen: "s1" },
    ],
  );
  const { method, headers } = taps[0].init;
  assert.equal(method, "POST");
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers["Skydemonconnect-Window"], "1");

  it.tapped = [{ id: "id2", done: true }];
  await page.pass(500);
  assert.equal(page.saysTap(), "On its way to MSFS…");
  it.tapped = [
    { id: "id2", done: true },
    { id: "id1", done: true },
  ];
  await page.pass(500);
  assert.equal(page.saysTap(), "");
  assert.ok(!page.button.classes.has("sent"));
  // Its request's answer comes after what the app told, and changes nothing.
  fetched({ ok: true });
  await page.pass(10000);
  assert.equal(page.saysTap(), "");

  // Tapped again, it is sent again.
  page.click(TAP);
  assert.equal(taps.length, 3);
});

test("window page: each step of a figure counts, those tapped while one is on its way in one tap after it", async () => {
  const step = (of, seen = "s1") => ({ do: "pickField", of, seen });
  let ok = true;
  const it = await tappable(() => Promise.resolve({ ok }));
  const { page, taps } = it;
  const less = control("−50 m");
  const more = control("+50 m");
  const sent = () => taps.map(({ tap }) => tap.of);
  const done = async (id, how = true) => {
    it.tapped = [{ id, done: how }];
    await page.pass(500);
  };

  page.click(step("0 less 50"), less);
  page.click(step("0 less 50"), less);
  page.click(step("0 less 50"), less);
  page.click(step("0 less 50"), less);
  page.click(step("0 less -50"), more);
  // Another figure's is no step of this one.
  page.click(step("own takeoff 10"));
  await page.pass(100);
  assert.deepEqual(sent(), ["0 less 50", "own takeoff 10"]);
  await done("id1");
  assert.deepEqual(sent().slice(2), ["0 less 100"]);
  assert.equal(page.saysTap(), "On its way to MSFS…");
  await done("id2");
  await done("id3");
  assert.equal(page.saysTap(), "");
  assert.equal(taps.length, 3);

  // Up and down again is nothing, and many are as many as one tap takes.
  page.click(step("0 less 50"), less);
  page.click(step("0 less 50"), less);
  page.click(step("0 less -50"), more);
  await done("id4");
  assert.equal(taps.length, 4);
  page.click(step("own landing -10"));
  for (let i = 0; i < 101; i++) {
    page.click(step("own landing -10"));
  }
  await done("id5");
  assert.deepEqual(sent().slice(4), ["own landing -10", "own landing -1000"]);
  await done("id6");

  // Those that wait for one that wasn't done aren't either, and are named.
  page.click(step("0 less 50"), less);
  page.click(step("0 less -50"), more);
  await done("id7", false);
  assert.equal(taps.length, 7);
  assert.match(page.saysTap(), /^Not done: −50 m, \+50 m\. The page changed /);
  // A runway picked twice, by a double click, is picked once.
  page.click(step("0 rwy 11"));
  page.click(step("0 rwy 11"));
  await done("id8");
  assert.equal(taps.length, 8);
  ok = false;
  page.click(step("0 less 50"), less);
  page.click(step("0 less 50"), less);
  await page.pass(500);
  assert.equal(taps.length, 9);
  assert.match(page.saysTap(), /^Not done: −50 m\. The EFB app .*$/);
});

test("window page: a tap that didn't arrive, wasn't done, or of which nobody told, is said, for a while", async () => {
  const never = (tap, { signal }) =>
    new Promise((resolve, reject) =>
      signal.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  const got = () => Promise.resolve({ ok: true });
  for (const [name, passed, tapped, after, text] of [
    [
      "not fetched",
      () => Promise.resolve({ ok: false, status: 504 }),
      [],
      800,
      /^Not done: Send to avionics\. The EFB app in MSFS didn't take your tap, .* Tap again\.$/,
    ],
    [
      "changed",
      got,
      [{ id: "id1", done: false }],
      800,
      /^Not done: Send to avionics\. The page changed as you tapped\. /,
    ],
    [
      "nobody told",
      got,
      [],
      6500,
      /^Nobody told whether it was done: Send to avionics\. /,
    ],
    [
      "SkyDemonConnect quit",
      () => Promise.reject(new Error("refused")),
      [],
      800,
      /^Nobody told whether it was done: Send to avionics\. /,
    ],
    [
      "it hangs",
      never,
      [],
      8500,
      /^Nobody told whether it was done: Send to avionics\. /,
    ],
  ]) {
    const it = await tappable(passed);
    const { page } = it;
    page.click(TAP);
    it.tapped = tapped;
    await page.pass(after - 800);
    if (after > 1000) {
      assert.equal(page.saysTap(), "On its way to MSFS…", name);
    }
    await page.pass(after);
    assert.match(page.saysTap(), text, name);
    assert.ok(page.bad() && !page.button.classes.has("sent"), name);
    await page.pass(21000);
    assert.equal(page.saysTap(), "", name);
    assert.ok(!page.bad(), name);
  }
});

test("window page: a frequency's tap gone wrong is named without the radio that has it", async () => {
  const it = await tappable(() => Promise.resolve({ ok: false, status: 504 }));
  const { page } = it;
  const tap = { do: "tune", of: "atis 126.105", seen: "s1" };
  for (const [button, name] of [
    [control("ATIS 126.105", "", "STBY 2"), "ATIS 126.105"],
    [control("ATIS 126.105"), "ATIS 126.105"],
    // A name that ends as a radio's does stays whole.
    [
      control("With fuel STBY 2", "SkyDemon's, ...", "STBY 2"),
      "With fuel STBY 2",
    ],
  ]) {
    page.click(tap, button);
    await page.pass(100);
    assert.ok(
      page.saysTap().startsWith("Not done: " + name + ". The EFB app "),
      page.saysTap(),
    );
  }
});

test("window page: of several taps, each gone wrong is named, and one still on its way is said too", async () => {
  const answers = [];
  const it = await tappable(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  const { page } = it;
  const loads = control("With fuel and payload", "SkyDemon's, ...");
  const setup = control("Cockpit set-up", "Radios, ...");
  const lost = " The EFB app in MSFS didn't take your tap,";
  const tapBoth = () => {
    page.click({ do: "toggleLoads", of: "", seen: "s1" }, loads);
    // It may tell something else by then.
    loads.textContent = "Another";
    page.click({ do: "toggleSetup", of: "", seen: "s1" }, setup);
  };

  // The second is done after the first was lost.
  tapBoth();
  answers[0]({ ok: false, status: 504 });
  await page.pass(100);
  let [first, second] = page.saysTap().split("\n");
  assert.ok(first.startsWith("Not done: With fuel and payload." + lost), first);
  assert.equal(second, "On its way to MSFS…");
  it.tapped = [{ id: "id2", done: true }];
  await page.pass(500);
  assert.equal(page.saysTap(), first);

  // Both are lost; then another way each.
  tapBoth();
  assert.equal(page.saysTap(), second);
  answers.slice(2).forEach((then) => then({ ok: false, status: 504 }));
  await page.pass(100);
  assert.match(
    page.saysTap(),
    /^Not done: With fuel and payload, Cockpit set-up\. The EFB app .*$/,
  );
  tapBoth();
  answers[4]({ ok: false, status: 504 });
  it.tapped = [{ id: "id6", done: false }];
  await page.pass(500);
  [first, second] = page.saysTap().split("\n");
  assert.ok(first.startsWith("Not done: With fuel and payload." + lost), first);
  assert.match(second, /^Not done: Cockpit set-up\. The page changed /);
});

test("window page: a page that is an old one sends no tap", async () => {
  const it = await tappable(() => Promise.resolve({ ok: true }));
  it.news = "none";
  await it.page.pass(1000);
  assert.ok(it.page.old());
  it.page.click(TAP);
  assert.match(
    it.page.saysTap(),
    /^Not done: Send to avionics\. The page is an old one, /,
  );
  assert.equal(it.taps.length, 0);
  assert.ok(!it.page.button.classes.has("sent"));
});

test("window page: what is shown waits while a mouse button is down, a few seconds at most", async () => {
  const { page } = await tappable(() => Promise.resolve({ ok: true }));
  for (const [end, ms, waits] of [
    ["pointerup", 1000, true],
    ["pointercancel", 1000, true],
    ["", 4000, false],
  ]) {
    page.press("pointerdown");
    const before = page.shown.length;
    await page.pass(ms);
    assert.equal(page.shown.length === before, waits, end);
    if (end) {
      page.press(end);
      await page.pass(1000);
      assert.ok(page.shown.length > before);
    }
  }
});

/**
 * A page whose window SkyDemonConnect tells is kept on top, onTop, and
 * whose clicks on the pin are answered as passed() promises: { page, onTop,
 * clicks }, clicks the requests they sent.
 */
async function pinnable(passed) {
  const it = { onTop: false, clicks: [] };
  it.page = opened((init, url) => {
    if (url !== "pin") {
      const more = it.onTop ? { "Skydemonconnect-Pinned": "1" } : {};
      return Promise.resolve(told("page", "b", "[]", more));
    }
    it.clicks.push(init);
    return passed();
  });
  await it.page.pass(600);
  return it;
}

test("window page: a page that fails half way as it is drawn is drawn anew, with the pin", async () => {
  const page = opened(() =>
    Promise.resolve(told("page", "b", "[]", { "Skydemonconnect-Pinned": "1" })),
  );
  page.breaks(3);
  await page.pass(1200);
  assert.match(page.says(), /^This page can't be shown\. /);
  await page.pass(1500);
  assert.equal(page.says(), "");
  assert.deepEqual(page.errors, Array(3).fill("half way"));
  assert.ok(page.pinned());
});

test("window page: the pin has a name, for the mouse and for a screen reader", () => {
  const [pin] = /<button[^>]*>/.exec(HTML);
  for (const attribute of ["title", "aria-label"]) {
    assert.ok(pin.includes(` ${attribute}="${PIN}"`), attribute);
  }
});

test("window page: a window without tabs alone has the pin, one in full screen as before that", () => {
  const answer = () => Promise.resolve(told("none"));
  for (const [first, there] of [
    ["standalone", true],
    ["browser", false],
    // By F5 there: nothing tells what it is.
    ["fullscreen", false],
  ]) {
    const page = opened(answer, "", first);
    assert.equal(page.there(), there, first);
    page.displays("fullscreen");
    assert.equal(page.there(), there, first + ", in full screen");
  }
  const page = opened(answer);
  for (const [mode, there] of [
    ["fullscreen", true],
    ["standalone", true],
    // Its page opened in a tab, by the browser's menu.
    ["browser", false],
    ["fullscreen", false],
    ["standalone", true],
  ]) {
    page.displays(mode);
    assert.equal(page.there(), there, mode);
  }
});

test("window page: a mouse button pressed on the pin, clicked or not, leaves no key to click it, a click by a key does", async () => {
  const { page } = await pinnable(() => Promise.resolve({ ok: true }));
  // Dragged off it, or the right one: no click follows.
  page.pressPin();
  assert.ok(!page.hasKeys());
  page.tabToPin();
  page.pin();
  await page.pass(100);
  assert.ok(page.hasKeys());
  page.pressPin();
  assert.ok(!page.hasKeys());
});

test("window page: the pin shows what SkyDemonConnect tells of the window, from the first answer on", async () => {
  const it = await pinnable();
  assert.ok(!it.page.pinned());
  for (const onTop of [true, false]) {
    it.onTop = onTop;
    await it.page.pass(600);
    assert.equal(it.page.pinned(), onTop);
  }
});

test("window page: a click on the pin changes it once SkyDemonConnect did it, and one meanwhile counts for nothing", async () => {
  let answer;
  const it = await pinnable(() => new Promise((resolve) => (answer = resolve)));
  const { page, clicks } = it;
  for (const on of [true, false]) {
    page.pin();
    page.pin();
    // What was told before it did.
    await page.pass(1000);
    assert.equal(page.pinned(), !on);
    it.onTop = on;
    await page.pass(1000);
    assert.equal(page.pinned(), !on);
    answer({ ok: true });
    await page.pass(100);
    assert.equal(page.pinned(), on);
    await page.pass(1000);
    assert.equal(page.pinned(), on);
    assert.equal(page.saysTap(), "");
  }
  assert.deepEqual(
    clicks.map(({ body }) => JSON.parse(body)),
    [{ on: true }, { on: false }],
  );
  const { method, headers } = clicks[0];
  assert.equal(method, "POST");
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers["Skydemonconnect-Window"], "1");
});

test("window page: what was asked before the pin was clicked, answered after, doesn't change it back", async () => {
  const asked = [];
  const page = opened((init, url) =>
    url === "pin"
      ? Promise.resolve({ ok: true })
      : new Promise((resolve) => asked.push(resolve)),
  );
  await page.pass(100);
  page.pin();
  await page.pass(100);
  assert.ok(page.pinned());
  asked[0](told("page"));
  await page.pass(100);
  assert.ok(page.pinned());
  // The next one tells what is so by then.
  await page.pass(500);
  asked[1](told("page"));
  await page.pass(100);
  assert.ok(!page.pinned());
});

test("window page: a pin that did nothing stays as it was, and what it was to do is said, until the next click", async () => {
  const refused = () => Promise.resolve({ ok: false, status: 409 });
  const quit = () => Promise.reject(new Error("refused"));
  for (const [passed, onTop, text] of [
    [
      refused,
      false,
      /^Not done: Keep this window on top\. SkyDemonConnect couldn't change this window: see Open log in its tray menu\.$/,
    ],
    [refused, true, /^Not done: No longer keep this window on top\. SkyDemon/],
    [
      quit,
      false,
      /^Nobody told whether it was done: Keep this window on top\. /,
    ],
    [
      quit,
      true,
      /^Nobody told whether it was done: No longer keep this window on top\. /,
    ],
  ]) {
    let fails = true;
    const it = await pinnable(() =>
      fails ? passed() : Promise.resolve({ ok: true }),
    );
    const { page } = it;
    it.onTop = onTop;
    await page.pass(600);
    page.pin();
    // At once, and as the next answer tells.
    for (const ms of [100, 600]) {
      await page.pass(ms);
      assert.ok(page.pinned() === onTop && page.bad());
      assert.match(page.saysTap(), text);
    }

    fails = false;
    page.pin();
    await page.pass(100);
    assert.ok(page.pinned() !== onTop && !page.bad());
    assert.equal(page.saysTap(), "");
  }
});
