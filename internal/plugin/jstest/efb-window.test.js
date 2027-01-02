// The EFB app's page in a window of the PC's browser: what the app hands
// over of it, to SkyDemonConnect alone and only while a window is open,
// and the page's stand-in for the Sender there. That it shows all the
// page has, screenshots/render.js checks, of each screenshot.
"use strict";

const assert = require("node:assert/strict");
const { createHash, createHmac } = require("node:crypto");
const { test } = require("node:test");
const { URL } = require("node:url");
const {
  load,
  quietConsole,
  settle,
  response,
  TOKEN,
  provenBy,
} = require("./load.js");
const {
  Subject,
  C172,
  ROUTE,
  viewed,
  routeDetails,
} = require("./efb-helpers.js");

const NAMES = ["Sender", "WindowSender", "windowJson", "windowState"];

/**
 * A Sender installed with token, "" for none, whose requests answer(url,
 * init) answers, kept in asked, and what it logged; rested() lets the rest
 * after a hand-over pass, see WindowFeed.rest, and sim.state is MSFS's
 * game state, 0 in its menu.
 */
function feeding(token, answer) {
  const asked = [];
  const sim = { state: 3 };
  let rests = [];
  const { console, logged } = quietConsole();
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console,
      SimVar: { GetSimVarValue: (name) => C172[name] || 0 },
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
        GameStateProvider: { get: () => ({ get: () => sim.state }) },
      },
      GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
      EFB_API: { use: () => {} },
      setTimeout: (fn, ms) => {
        if (ms === 300) {
          rests.push(fn);
        }
      },
      fetch: (url, init) => {
        asked.push({ url, init });
        return answer(url, init);
      },
    },
    NAMES,
    token || undefined,
  );
  const rested = () => {
    const due = rests;
    rests = [];
    due.forEach((fn) => fn());
  };
  const s = new scope.Sender({}, null);
  return { s, scope, asked, logged, rested, sim };
}

test("window: without one open, nothing is handed over", async () => {
  const { s, asked } = feeding(TOKEN, () => Promise.reject(new Error("no")));
  await s.window.tick();
  s.window.told("");
  await s.window.tick();
  assert.equal(asked.length, 0);
});

test("window: the page goes to SkyDemonConnect, proven, while one is open", async () => {
  let release;
  const { s, scope, asked, rested } = feeding(TOKEN, async (url, init) => {
    await new Promise((resolve) => (release = resolve));
    return provenBy(TOKEN, response(204, ""))(url, init);
  });
  s.status.set("Route <b>loaded</b>");
  // Beyond ASCII: what is proven is what is sent, in UTF-8.
  s.noRoute.set("Köln 🛩");
  s.window.told("c1");
  const first = s.window.tick();
  // One at a time.
  await s.window.tick();
  assert.equal(asked.length, 1);
  release();
  await first;
  // Not again at once: SkyDemonConnect would refuse it.
  await s.window.tick();
  assert.equal(asked.length, 1);
  rested();
  await settle();
  assert.equal(asked.length, 1);
  const second = s.window.tick();
  await settle();
  release();
  await second;
  assert.equal(asked.length, 2);

  asked.forEach(({ url, init }, i) => {
    const { origin, pathname, searchParams: q } = new URL(url);
    assert.equal(origin + pathname, "http://127.0.0.1:49080/efb-page");
    assert.equal(init.method, "POST");
    assert.equal(init.headers["Skydemonconnect-File"], "1");
    const of = [
      "/efb-page",
      "c1",
      q.get("id"),
      String(i + 1),
      createHash("sha256").update(init.body).digest("hex"),
    ];
    assert.equal(q.get("n"), of[3]);
    assert.equal(q.get("body"), of[4]);
    // As efbwindow.Proof.
    assert.equal(
      q.get("by"),
      createHmac("sha256", TOKEN).update(of.join("\n")).digest("hex"),
    );
    // Neither the token nor markup: the texts as they are, to be escaped
    // by the page as here.
    assert.ok(!(url + init.body).includes(TOKEN));
    const page = JSON.parse(init.body);
    assert.equal(page.values.status, "Route <b>loaded</b>");
    assert.ok(!("sender" in page.values) && !("window" in page.values));
  });
  assert.notEqual(new URL(asked[0].url).searchParams.get("id"), "");
  // The second time without the earlier flights, see below.
  assert.equal(
    scope.windowJson(Object.assign(scope.windowState(s), { earlier: null })),
    asked[1].init.body.toString(),
  );
});

test("window: the earlier flights go once, and again as they change, for another window and after one not taken", async () => {
  let taken = true;
  const { s, scope, asked, rested } = feeding(TOKEN, (url, init) =>
    provenBy(TOKEN, taken ? response(204, "") : response(422, "not known"))(
      url,
      init,
    ),
  );
  const earlier = async (challenge) => {
    s.window.told(challenge);
    await s.window.tick();
    rested();
    const body = asked.at(-1).init.body.toString();
    const page = JSON.parse(body);
    assert.deepEqual(page.values.flightsShown.earlier, []);
    // efbwindow puts them in by this end, see its sameEarlier.
    assert.equal(body.endsWith(',"earlier":null}'), page.earlier === null);
    return page.earlier && page.earlier.map((f) => f.name);
  };
  const flew = (...names) =>
    s.flightsShown.set(
      Object.assign({}, s.flightsShown.get(), {
        earlier: names.map((name) => ({ name })),
      }),
    );
  assert.deepEqual(await earlier("c1"), []);
  assert.equal(await earlier("c1"), null);
  flew("A-B");
  assert.deepEqual(await earlier("c1"), ["A-B"]);
  // What else is shown of the flights doesn't send them.
  s.flightsShown.set(
    Object.assign({}, s.flightsShown.get(), { name: 'Köln "B-C"' }),
  );
  assert.equal(await earlier("c1"), null);
  assert.equal(await earlier("c1"), null);
  assert.deepEqual(await earlier("c2"), ["A-B"]);
  taken = false;
  assert.equal(await earlier("c2"), null);
  taken = true;
  assert.deepEqual(await earlier("c2"), ["A-B"]);
  assert.equal(await earlier("c2"), null);

  // There they are the page's flights again.
  const there = new scope.WindowSender(scope.windowJson(scope.windowState(s)));
  assert.deepEqual(
    JSON.parse(JSON.stringify(there.flightsShown.get())),
    JSON.parse(JSON.stringify(s.flightsShown.get())),
  );
});

test("window: one not taken ends it until an answer tells again", async () => {
  const { s, asked, logged, rested } = feeding(
    TOKEN,
    provenBy(TOKEN, response(410, "no window is open for it")),
  );
  for (let i = 0; i < 2; i++) {
    s.window.told("c1");
    await s.window.tick();
    rested();
    await s.window.tick();
    assert.equal(asked.length, i + 1);
  }
  assert.equal(
    logged.log.filter((l) => l.includes("page for the PC's browser")).length,
    1,
  );
});

test("window: without a token, nothing is handed over", async () => {
  const { s, asked } = feeding("", () => Promise.reject(new Error("no")));
  s.window.told("c1");
  await s.window.tick();
  assert.equal(asked.length, 0);
});

test("window: the page there has the app's values, also those JSON has none for", async () => {
  const { scope } = feeding(TOKEN, () => Promise.reject(new Error("no")));
  const s = new scope.Sender({}, null);
  s.status.set("a");
  s.times.set({ takeoff: NaN, most: Infinity, off: null });
  const there = new scope.WindowSender(scope.windowJson(scope.windowState(s)));
  assert.equal(there.status.get(), "a");
  assert.ok(Number.isNaN(there.times.get().takeoff));
  assert.equal(there.times.get().most, Infinity);
  assert.equal(there.times.get().off, null);

  // The next state takes its place.
  s.status.set("b");
  there.show(scope.windowJson(scope.windowState(s)));
  assert.equal(there.status.get(), "b");
});

test("window: what a set-up will set goes as text, and is escaped in the page", () => {
  const { scope, sender, r } = viewed();
  sender.route = ROUTE;
  sender.setupState.set(
    "Cockpit set-up waits for the avionics' power, to set again what the route changed\n" +
      "COM1 <b> 121.900: EDAA's, of the sim's airport data",
  );
  const steps = new scope.SetupSteps();
  steps.lookPower();
  sender.steps.set(
    steps.look({
      state: sender.setupState.get(),
      route: true,
      from: "AD01",
      atStart: true,
      moving: false,
      noLoads: "",
    }),
  );
  const [com1] = scope.windowState(sender).coming.figures;
  assert.equal(com1.note, "EDAA <b>");
  const { view } = scope.SkyDemonConnect.inWindow(
    scope.windowJson(scope.windowState(sender)),
  );
  view.onAfterRender(view.render());
  for (const refs of [r, view.refs]) {
    assert.match(refs.setupValues.instance.innerHTML, /EDAA &lt;b&gt;</);
  }
});

/** What a page shows of the takeoff at a field of a runway, 11-29. */
function fieldsShown() {
  const end = (name) => ({
    name,
    about: "asphalt",
    surface: "asphalt",
    lengthM: 800,
    availableM: 800,
    headKt: null,
    crossKt: null,
    verdict: "none",
    reason: "",
  });
  const sums = { why: "", by: "", source: "", reason: "" };
  const ends = [end("29"), end("11")];
  const row = { name: "EDAA", op: "takeoff", state: "dry", why: "", note: "" };
  const none = { takeoffM: 0, landingM: 0 };
  return {
    route: "r",
    rows: [Object.assign(row, { sums: Object.assign(sums, { ends }) })],
    now: [0],
    known: { by: "", maxKg: 0, book: none, own: none },
    own: null,
    named: true,
    said: "",
  };
}

/**
 * The app's page and its window's, of a flight that offers each tap there
 * is: { sender, there, sent, did, tap, act }. sent are the taps the window
 * sent, did what the app's own functions were called with, instead of
 * doing it; tap(refs, ref, attribute, value) clicks the element ref of a
 * page, or what it has with that value of an attribute, and act(t) has
 * the app do a tap of the window's.
 */
function tapping() {
  const { scope, sender, r } = viewed();
  const route = Object.assign({}, ROUTE, {
    routeNumber: 1,
    routeCount: 2,
    formRevision: "f1",
    formRoutes: [
      { number: 1, name: "A-B" },
      { number: 2, name: "B-A" },
    ],
  });
  sender.route = route;
  sender.files.takeIn(route);
  const d = routeDetails(scope, route);
  d.legs.fromInfo = "TWR 118.755 · ATIS 123.780 · 189 ft";
  d.legs.fromPos = "";
  sender.details.set(d);
  sender.live.set({ fis: { mhz: 126.95, name: "Info" } });
  sender.called.set({ of: "alternate", name: "AD03", info: "TWR 119.355" });
  sender.approach.set(
    Object.assign(
      scope.approachOf(
        "na_50.0000_8.0000_ILS_110.30_IFSW_257_3.0____AD02_26_ILS 26",
      ),
      { minimum: null, cdi: "", warn: false },
    ),
  );
  sender.taxiIn.set("GND 121.755 \u00b7 384 ft");
  sender.canSend.set(true);
  sender.canSetUp.set(true);
  sender.canLoad.set(true);
  sender.importQuestion.set("q1");
  sender.canOpen.set(true);
  sender.fields.set(fieldsShown());

  const did = [];
  const { view } = scope.SkyDemonConnect.inWindow(
    scope.windowJson(scope.windowState(sender)),
  );
  view.onAfterRender(view.render());
  const sent = [];
  const there = view.props.sender;
  there.send = (t) => sent.push(t);
  for (const [of, names] of [
    [sender, Object.keys(TAPS).filter((name) => name !== "tune")],
    [sender.tuner, ["tune"]],
  ]) {
    for (const name of names) {
      of[name] = (...args) => did.push([name, ...args]);
    }
  }
  return {
    scope,
    sender,
    there,
    sent,
    did,
    show: () => there.show(scope.windowJson(scope.windowState(sender))),
    pages: [r, view.refs],
    tap(refs, ref, attribute, value) {
      const getAttribute = (n) => (n === attribute ? value : null);
      refs[ref].instance.listeners.click({ target: { getAttribute } });
    },
    act: (t) => sender.window.act(t),
  };
}

// Each tap by its name, with what of the page to click for it, and what
// else of it changed than the flight or the route does that it isn't done
// as it was seen. All that efbwindow's tapNames names.
const TAPS = {
  answerSimBrief: {
    clicks: [["replace"], ["keep"]],
    changes: [
      (s) => s.importQuestion.set("q2"),
      (s) => s.importQuestion.set(""),
    ],
  },
  createAircraft: { clicks: [["create"]], changes: [] },
  fileOnVatsim: {
    clicks: [["file"]],
    changes: [
      (s) => s.files.pick(2),
      (s) => s.files.takeIn(Object.assign({}, s.route, { formRevision: "f2" })),
      (s) => s.files.takeIn(null),
    ],
  },
  importSimBrief: {
    clicks: [["import"]],
    changes: [(s) => s.importQuestion.set("q2")],
  },
  loadNewest: {
    clicks: [["load"], ["loadHere"], ["reload"]],
    changes: [(s) => s.canLoad.set(false)],
  },
  openInSkyDemon: {
    clicks: [["open"]],
    changes: [(s) => s.canOpen.set(false)],
  },
  pickField: {
    clicks: [
      ["fieldsCard", "data-field", "0 rwy 11"],
      ["fieldsCard", "data-field", "0 less 50"],
      ["fieldNow", "data-field", "0 is wet"],
      ["fieldsCard", "data-field", "own takeoff 10"],
    ],
    changes: [
      (s) => (s.fieldLooks.picks[0].pick = "11"),
      (s) => (s.fieldLooks.picks[0].state = "wet"),
    ],
  },
  pickFileRoute: {
    clicks: [["fileRoutes", "data-route", "2"]],
    changes: [
      (s) => s.files.pick(2),
      (s) => s.files.takeIn(Object.assign({}, s.route, { formRevision: "f2" })),
    ],
  },
  openInCharts: { clicks: [["charts"]], changes: [(s) => s.files.pick(2)] },
  planInSimBrief: { clicks: [["plan"]], changes: [(s) => s.files.pick(2)] },
  sendNewest: {
    clicks: [["send"], ["sendHere"], ["sendAgain"]],
    changes: [
      (s) => s.canSend.set(false),
      (s) => s.sent.set(true),
      (s) => {
        s.avionics = "G1000";
      },
    ],
  },
  setUpNow: {
    clicks: [["setUp"]],
    changes: [
      (s) => s.canSetUp.set(false),
      (s) => s.loadsSwitch.on.set(false),
      (s) => {
        s.avionics = "G1000";
      },
    ],
  },
  toggleBug: {
    clicks: [["bugSwitch"]],
    changes: [(s) => s.bugSwitch.on.set(false)],
  },
  toggleLoads: {
    clicks: [["loadsSwitch"]],
    changes: [(s) => s.loadsSwitch.on.set(false)],
  },
  toggleNext: {
    clicks: [["nextSwitch"]],
    changes: [(s) => s.nextSwitch.on.set(false)],
  },
  toggleRefuel: {
    clicks: [["refuelSwitch"]],
    changes: [(s) => s.refuelSwitch.on.set(false)],
  },
  toggleSetup: {
    clicks: [["setupSwitch"]],
    changes: [(s) => s.setupSwitch.on.set(false)],
  },
  tune: {
    clicks: [
      ["root", "data-tune", "com 118.755"],
      ["root", "data-tune", "atis 123.780"],
      ["root", "data-tune", "com 126.950"],
      ["root", "data-tune", "com 119.355"],
      ["root", "data-tune", "nav 110.30"],
      ["root", "data-tune", "com 121.755"],
    ],
    changes: [
      // The one left has another frequency, and the route no longer
      // counts, nor its alternate, nor is the approach near.
      (s) => {
        s.approach.set(null);
        s.called.set(null);
        s.taxiIn.set("");
        s.live.set({ fis: { mhz: 127.5, name: "Info" } });
        s.shows = () => false;
      },
    ],
  },
  useFileRoute: { clicks: [["use"]], changes: [(s) => s.files.pick(2)] },
};

// Of every tap: the flight, the newest route, also only its loads, and the
// route the page shows.
const CHANGES = [
  (s) => s.flight++,
  (s) => {
    s.route = Object.assign({}, s.route, { id: "r2" });
  },
  (s) => {
    s.route = Object.assign({}, s.route, {
      loads: [{ name: "Pilot", fuel: false, amount: 90 }],
    });
  },
  (s) => s.details.set(null),
];

test("window: each tap there does what the same on the app's page does", () => {
  for (const [name, { clicks }] of Object.entries(TAPS)) {
    for (const click of clicks) {
      const { pages, tap, sent, did, act } = tapping();
      const [here, there] = pages;
      tap(here, ...click);
      const [want] = did.splice(0);
      assert.equal(want[0], name);
      tap(there, ...click);
      assert.equal(sent.length, 1, name);
      assert.deepEqual(did, []);
      assert.equal(act(JSON.parse(JSON.stringify(sent[0]))), true, name);
      assert.deepEqual(did, [want]);
    }
  }
});

test("window: a tap does nothing once what it was drawn for changed", () => {
  for (const [name, { clicks, changes }] of Object.entries(TAPS)) {
    for (const click of clicks) {
      [...CHANGES, ...changes].forEach((change, i) => {
        const { sender, pages, tap, sent, did, act, show } = tapping();
        tap(pages[1], ...click);
        change(sender);
        assert.equal(act(sent[0]), false, name + ", change " + i);
        // Nor once the window has the newer one, which is another tap's.
        show();
        assert.equal(act(sent[0]), false, name + ", change " + i);
        assert.deepEqual(did, [], name + ", change " + i);
      });
    }
  }
});

test("window: the pilot log of the route flown while the newest route is the next one, its frequencies to tap", () => {
  const { scope, sender, pages, did, act } = tapping();
  const route = Object.assign({}, ROUTE, { id: "flown" });
  const flown = routeDetails(scope, route);
  flown.legs = scope.legsOf(route, [null, null, null], ["Z", "Y", "AD01"]);
  flown.legs.fromInfo = "TWR 119.005";
  sender.routeFlown = () => flown;
  sender.live.set({ fis: { mhz: 126.95, name: "Info" }, gs: 90 });
  const { view } = scope.SkyDemonConnect.inWindow(
    scope.windowJson(scope.windowState(sender)),
  );
  view.onAfterRender(view.render());
  const [here, there] = [pages[0], view.refs].map(
    (refs) => refs.log.instance.innerHTML + refs.calls.instance.innerHTML,
  );
  assert.match(there, />Z<.*>Y<.*>AD01<.*data-tune="com 126\.950"/);
  assert.equal(there, here);
  const seen = view.props.sender.seen.tune;
  assert.equal(act({ do: "tune", of: "com 119.005", seen }), true);
  assert.deepEqual(did, [["tune", "com 119.005"]]);
  assert.equal(act({ do: "tune", of: "com 118.755", seen }), false);
});

test("window: what is open by itself in the pilot log is so there too, and closed there alone", () => {
  const { scope, sender, pages } = tapping();
  const { view } = scope.SkyDemonConnect.inWindow(
    scope.windowJson(scope.windowState(sender)),
  );
  view.onAfterRender(view.render());
  const [here, log] = [pages[0], view.refs].map((refs) => refs.log.instance);
  const calls = view.refs.calls.instance;
  const other = view.props.sender;
  const say = (called) => {
    sender.called.set(called);
    other.show(scope.windowJson(scope.windowState(sender)));
    view.showAll();
  };
  const start = { of: "start", name: "", info: "" };
  assert.match(calls.innerHTML, /AD03<.*>TWR<.*>119\.355</);
  say(start);
  assert.match(log.innerHTML, />TWR<.*>118\.755</);
  assert.doesNotMatch(log.innerHTML, /AD03/);
  const getAttribute = (n) => (n === "data-point" ? "0" : null);
  log.listeners.click({ target: { getAttribute } });
  assert.doesNotMatch(log.innerHTML, />TWR<.*>118\.755</);
  say(start);
  assert.doesNotMatch(log.innerHTML, />TWR<.*>118\.755</);
  assert.match(here.innerHTML, />TWR<.*>118\.755</);
});

test("window: a tap the page doesn't have does nothing", () => {
  const { there, act, did } = tapping();
  for (const [name, of] of [
    ["tune", "com 118.700"],
    // The ATIS's, as a voice frequency.
    ["tune", "com 123.780"],
    ["tune", ""],
    ["tune", "K:TOGGLE"],
    ["pickField", "0 rwy 07"],
    ["pickField", "1 is wet"],
    ["pickField", "0 less 5000"],
    ["pickFileRoute", "3"],
    ["answerSimBrief", "1"],
  ]) {
    assert.equal(act({ do: name, of, seen: there.seen[name] }), false, of);
  }
  for (const name of ["leaveFlight", "constructor", ""]) {
    assert.equal(act({ do: name, of: "", seen: undefined }), false, name);
  }
  // Another tablet's app: what it hands over is drawn for it alone.
  const other = tapping();
  assert.equal(
    act({ do: "toggleSetup", of: "", seen: other.there.seen.toggleSetup }),
    false,
  );
  assert.deepEqual(did.concat(other.did), []);
});

test("window: the app gets the taps in the answer to a hand-over, does each, tells how it went, and hands over quickly for a while", async () => {
  let taps = [];
  const { s, asked, rested, logged } = feeding(TOKEN, (url, init) =>
    provenBy(
      TOKEN,
      taps.length > 0
        ? response(200, JSON.stringify({ taps }))
        : response(204, ""),
    )(url, init),
  );
  let toggled = 0;
  s.toggleSetup = () => toggled++;
  s.toggleLoads = () => {
    throw new Error("a fault");
  };
  s.window.told("c1");
  const { seen } = JSON.parse(JSON.stringify({ seen: s.window.seen() }));
  taps = [
    { id: "t1", do: "toggleSetup", of: "", seen: seen.toggleSetup },
    { id: "t2", do: "toggleSetup", of: "", seen: "" },
    { id: "t3", do: "toggleLoads", of: "", seen: seen.toggleLoads },
  ];
  await s.window.tick();
  taps = [];
  assert.equal(toggled, 1);
  assert.equal(logged.error.length, 1);

  // Not only a second later.
  rested();
  await settle();
  assert.equal(asked.length, 2);
  assert.deepEqual(JSON.parse(asked[1].init.body).tapped, [
    { id: "t1", done: true },
    { id: "t2", done: false },
    { id: "t3", done: false },
  ]);

  // Until a while after the last tap.
  s.window.quickUntil = 0;
  rested();
  await settle();
  assert.equal(asked.length, 2);
});

test("window: a tap of an answer that isn't proven, or came late, as the sim stood still, or in MSFS's menu, does nothing", async () => {
  for (const [why, told] of [
    ["unproven", 0],
    ["late", 1],
    ["menu", 1],
  ]) {
    const now = Date.now;
    let toggled = 0;
    const { s, sim } = feeding(TOKEN, async (url, init) => {
      const taps = [
        {
          id: "t1",
          do: "toggleSetup",
          of: "",
          seen: s.window.seen().toggleSetup,
        },
      ];
      const text = JSON.stringify({ taps });
      if (why === "unproven") {
        // Another program's, on SkyDemonConnect's port.
        return provenBy("another", response(200, text))(url, init);
      }
      const answer = await provenBy(TOKEN, response(200, text))(url, init);
      if (why === "late") {
        Date.now = () => now() + 6000;
      } else {
        sim.state = 0;
      }
      return answer;
    });
    s.toggleSetup = () => toggled++;
    s.window.told("c1");
    try {
      await s.window.tick();
    } finally {
      Date.now = now;
    }
    assert.equal(toggled, 0, why);
    assert.equal(s.window.tapped.length, told, why);
  }
});

test("window: a point opened there alone closes two points on, by what it is handed, and the fuel warning shows as long as the app tells it", () => {
  const { scope, sender, r } = viewed();
  const route = Object.assign({}, ROUTE, {
    points: [0, 1, 2, 3].map((lon) => ({ lat: 50, lon })),
  });
  sender.details.set(
    Object.assign(routeDetails(scope, route), {
      legs: scope.legsOf(route, Array(4).fill(null)),
    }),
  );
  const state = () => scope.windowJson(scope.windowState(sender));
  const to = (legIndex, low) =>
    sender.live.set({
      routeId: ROUTE.id,
      legIndex,
      at: [0, 1, 2, 3].map((i) =>
        i < legIndex ? null : { nm: 9, ete: 300, eta: 5400, fuel: 10 },
      ),
      passed: [0, 1, 2, 3].map((i) => (i < legIndex ? 3600 : null)),
      gs: 90,
      fob: 20,
      lbsPerGallon: 6,
      flow: 0,
      low,
    });
  to(1, "");
  const { view, show } = scope.SkyDemonConnect.inWindow(state());
  view.onAfterRender(view.render());
  const there = view.refs;
  const next = (legIndex, low) => {
    to(legIndex, low);
    show(state());
  };
  // The points that show, the one open with a "+".
  const rows = (refs) =>
    [
      ...refs.log.instance.innerHTML.matchAll(
        / data-point="(\d)"[^]*?<\/tr>(<tr class="sdc-more)?/g,
      ),
    ]
      .map((m) => m[1] + (m[2] ? "+" : ""))
      .join();
  // Whether the status line warns, which is the tablet's.
  const warned = () => {
    const line = there.statusBar.instance.innerHTML;
    assert.equal(line, r.statusBar.instance.innerHTML);
    assert.equal(
      there.nextEnd.instance.innerHTML,
      r.nextEnd.instance.innerHTML,
    );
    return /Less than 30\smin of usable\s/.test(line);
  };
  there.log.instance.listeners.click({
    target: { getAttribute: (n) => (n === "data-point" ? "0" : null) },
  });
  next(1, "");
  assert.equal(rows(there), "0+,1,2,3");
  assert.equal(rows(r), "0,1,2,3");
  assert.ok(!warned());
  // Not while the mouse is down there.
  there.root.instance.listeners.mousedown();
  next(2, "sdc-warn");
  assert.equal(rows(there), "0+,1,2,3");
  assert.equal(rows(r), "2,3");
  assert.ok(warned());
  there.root.instance.listeners.mouseup();
  next(2, "sdc-warn");
  assert.equal(rows(there), "2,3");
  assert.ok(warned());
  next(2, "");
  assert.ok(!warned());
});

test("window: that the aircraft didn't take all goes there by itself too, five minutes after the window first said so", () => {
  const clock = { now: 1e12 };
  const { scope, sender } = viewed(
    {},
    {
      Date: class extends Date {
        static now() {
          return clock.now;
        }
      },
    },
  );
  sender.route = ROUTE;
  sender.sent.set(true);
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.showSetup(
    "Cockpit set 01:00Z: HDG 090; not taken: ADF",
    ["ADF standby 340 AA (AAMAR) not taken by this aircraft"],
    ROUTE.id,
    true,
  );
  // As the page around it opens it, see page.js.
  const opened = () => {
    const { view, show } = scope.SkyDemonConnect.inWindow(state());
    view.onAfterRender(view.render());
    view.onOpen();
    return () => {
      show(state());
      return view.refs.statusBar.instance.innerHTML.replace(/<[^>]*>/g, "");
    };
  };
  const state = () => scope.windowJson(scope.windowState(sender));
  const first = opened();
  assert.match(first(), /^This aircraft didn.*t take all/);
  clock.now += 299999;
  assert.match(first(), /^This aircraft didn.*t take all/);
  clock.now += 1;
  assert.equal(first(), "Route loaded, cockpit set 01:00Z");
  assert.equal(first(), "Route loaded, cockpit set 01:00Z");
  // Another window has its own time.
  assert.match(opened()(), /^This aircraft didn.*t take all/);
});
