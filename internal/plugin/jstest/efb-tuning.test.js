// Unit tests of a tap on a frequency of the EFB app's page: into COM1's
// standby, an ATIS's into COM2's, a VOR's into NAV1's, read back and said,
// never an active one, and left by the cockpit set-up. See load.js and
// efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, cockpitKeys, sdcAlert, sdcFreq, settle } = require("./load.js");
const { app, ROUTE, poll, routeDetails, viewed } = require("./efb-helpers.js");
const {
  NAV_ROUTE,
  navSavedAgain,
  FAR_OLD_ROUTE,
  cockpitSender,
  stable,
} = require("./efb-cockpit-helpers.js");

const RADIOS = {
  "COM AVAILABLE:1": 1,
  "COM AVAILABLE:2": 1,
  "NAV AVAILABLE:1": 1,
  "COM ACTIVE FREQUENCY:1": 121.9,
  "COM STANDBY FREQUENCY:1": 121.5,
  "COM ACTIVE FREQUENCY:2": 123.13,
  "COM STANDBY FREQUENCY:2": 121.5,
  "NAV ACTIVE FREQUENCY:1": 110,
  "NAV STANDBY FREQUENCY:1": 111,
};

/**
 * A Tuner in an aircraft of RADIOS and more, which ignores the key events
 * ignores: { tuner, values, all, kept, logged, said, after }, all the events
 * it got, kept what it had the set-up leave or give back, logged what it
 * logged of a tap, by the console's log or error, said what it says now,
 * and after runs what waits ms.
 */
function tuning(more, ignores) {
  const values = Object.assign({}, RADIOS, more);
  const { all } = cockpitKeys(values, ignores);
  const timers = [];
  const logged = [];
  const log = (how) => (text) => {
    const [, tapped] = /tapped: (.*)$/.exec(text) || [];
    if (tapped) {
      logged.push([how, tapped]);
    }
  };
  const { Tuner } = app(values, {
    setTimeout: (fn, ms) => timers.push([fn, ms]),
    console: { log: log("log"), error: log("error") },
  });
  const kept = [];
  const tuner = new Tuner({
    takeOwn: (key, mhz) => {
      kept.push([key, mhz]);
      return () => kept.push([key, "given back"]);
    },
  });
  const after = async (ms) => {
    await settle();
    for (const t of timers.filter((t) => t[1] === ms && !t[2])) {
      t[2] = true;
      t[0]();
    }
    await settle();
  };
  return {
    tuner,
    values,
    all,
    kept,
    logged,
    after,
    said: () => {
      const t = tuner.tuned.get();
      return t && [t.text, t.warn];
    },
  };
}

test("a frequency tapped goes on COM1's standby, an ATIS's on COM2's, a VOR's on NAV1's, read back and said, the actives left", async () => {
  for (const [of, event, hz, key, text] of [
    [
      "com 118.755",
      "K:COM_STBY_RADIO_SET_HZ",
      118755000,
      "COM STANDBY FREQUENCY:1",
      "COM1 standby 118.755",
    ],
    [
      "atis 126.105",
      "K:COM2_STBY_RADIO_SET_HZ",
      126105000,
      "COM STANDBY FREQUENCY:2",
      "COM2 standby 126.105",
    ],
    // Also what COM2 has active, as the set-up leaves it.
    [
      "atis 123.130",
      "K:COM2_STBY_RADIO_SET_HZ",
      123130000,
      "COM STANDBY FREQUENCY:2",
      "COM2 standby 123.130",
    ],
    [
      "nav 115.95",
      "K:NAV1_STBY_SET_HZ",
      115950000,
      "NAV STANDBY FREQUENCY:1",
      "NAV1 standby 115.95",
    ],
  ]) {
    const t = tuning();
    t.tuner.tune(of);
    assert.deepEqual(plain(t.said()), [text + "…", false]);
    await t.after(2000);
    assert.deepEqual(plain(t.all), [[event, hz]]);
    assert.equal(t.values[key], hz / 1e6);
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.9);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
    assert.equal(t.values["NAV ACTIVE FREQUENCY:1"], 110);
    assert.deepEqual(plain(t.said()), [text, false]);
    assert.equal(t.tuner.tuned.get().of, of);
    // Not for good.
    await t.after(10000);
    assert.equal(t.said(), null);
  }
});

test("a frequency tapped that the aircraft doesn't take, takes in its own steps, or that the pilot flipped, is said so", async () => {
  const com = "K:COM_STBY_RADIO_SET_HZ";
  const run = async (more, ignores, then, of) => {
    const t = tuning(more, ignores);
    t.tuner.tune(of || "com 121.855");
    await settle();
    if (then) {
      Object.assign(t.values, then);
    }
    await t.after(2000);
    return t;
  };
  const not = await run({}, [com]);
  assert.deepEqual(plain(not.said()), [
    "COM1 standby 121.855 not taken: tune it on the radio",
    true,
  ]);
  assert.deepEqual(plain(not.kept), [
    ["com1s", 121.855],
    ["com1s", "given back"],
  ]);
  const taken = await run({}, [], { "COM STANDBY FREQUENCY:1": 121.85 });
  assert.deepEqual(plain(taken.said()), [
    "COM1 standby 121.855 (taken as 121.850)",
    false,
  ]);
  assert.deepEqual(plain(taken.kept), [["com1s", 121.855]]);
  // Flip-flopped before it was read back.
  const flipped = await run({}, [], {
    "COM ACTIVE FREQUENCY:1": 121.855,
    "COM STANDBY FREQUENCY:1": 121.9,
  });
  assert.deepEqual(plain(flipped.said()), [
    "COM1 121.855, flipped by you",
    false,
  ]);
  // Not flipped: on the active before.
  const active = await run({ "COM ACTIVE FREQUENCY:1": 121.855 }, [com]);
  assert.match(active.said()[0], /not taken/);
  for (const [of, radio] of [
    ["com 118.755", "COM1"],
    ["nav 115.95", "NAV1"],
  ]) {
    const none = await run(
      { [radio.slice(0, 3) + " AVAILABLE:1"]: 0 },
      [],
      null,
      of,
    );
    assert.deepEqual(plain(none.said()), [
      "This aircraft has no " + radio,
      true,
    ]);
    assert.deepEqual(plain(none.all), []);
  }
});

test("an ATIS tapped goes on COM1's standby without a COM2, and leaves one tapped into the other COM", async () => {
  const one = tuning({ "COM AVAILABLE:2": 0 });
  one.tuner.tune("atis 126.105");
  await one.after(2000);
  assert.deepEqual(plain(one.all), [["K:COM_STBY_RADIO_SET_HZ", 126105000]]);
  assert.deepEqual(plain(one.said()), ["COM1 standby 126.105", false]);
  assert.deepEqual(plain(one.kept), [["com1s", 126.105]]);
  assert.equal(one.tuner.tuned.get().of, "atis 126.105");

  const t = tuning({}, ["K:COM2_STBY_RADIO_SET_HZ"]);
  t.tuner.tune("com 118.755");
  t.tuner.tune("atis 126.105");
  await t.after(2000);
  assert.deepEqual(plain(t.logged), [
    ["log", "COM1 standby 118.755"],
    ["error", "COM2 standby 126.105 not taken: tune it on the radio"],
  ]);
  assert.deepEqual(plain(t.kept), [
    ["com1s", 118.755],
    ["com2s", 126.105],
    ["com2s", "given back"],
  ]);
  assert.equal(t.values["COM STANDBY FREQUENCY:1"], 118.755);
});

test("of two taps, the newest is said, and the log blames the radio for neither; none tunes what isn't a frequency of its radio", async () => {
  // The second is what the standby held before the first.
  const t = tuning({ "COM STANDBY FREQUENCY:1": 123.78 });
  t.tuner.tune("com 118.755");
  t.tuner.tune("nav 115.95");
  t.tuner.tune("com 123.780");
  await t.after(2000);
  assert.deepEqual(plain(t.logged), [
    ["log", "COM1 standby 118.755, replaced by the next tap"],
    ["log", "NAV1 standby 115.95"],
    ["log", "COM1 standby 123.780"],
  ]);
  assert.deepEqual(plain(t.kept).slice(-1), [["com1s", "given back"]]);
  assert.deepEqual(plain(t.said()), ["COM1 standby 123.780", false]);
  assert.equal(t.values["COM STANDBY FREQUENCY:1"], 123.78);
  // The end of one tap's text doesn't clear the next's.
  t.tuner.tune("com 118.755");
  await t.after(10000);
  assert.deepEqual(plain(t.said()), ["COM1 standby 118.755…", false]);
  const n = t.all.length;
  for (const of of [
    "",
    "com",
    "com 115.950",
    "com 137.000",
    "atis 115.950",
    "nav 118.00",
    "adf 345",
    "nav x",
  ]) {
    await t.tuner.tune(of);
  }
  assert.equal(t.all.length, n);
});

test("pointMoreHtml: each frequency a COM radio or NAV1 tunes to tap, an ATIS as one, no other, with what the last tap did below them", () => {
  const { pointMoreHtml } = app();
  const more = (info, tuned) =>
    pointMoreHtml(
      { legs: { fromPos: "", fromInfo: info, legs: [] } },
      0,
      tuned,
    );
  const buttons = (html) =>
    Array.from(html.matchAll(/data-tune="([^"]*)">(.*?)<\/div>/g)).map((m) => [
      m[1],
      m[2].replace(/<[^>]*>/g, ""),
    ]);
  for (const [info, want] of [
    [
      "AFIS 122.600 · ATIS 126.105 · 1,234 ft",
      [
        ["com 122.600", "AFIS 122.600"],
        ["atis 126.105", "ATIS 126.105"],
      ],
    ],
    ["AWOS 118.325", [["atis 118.325", "AWOS 118.325"]]],
    ["ASOS 119.275", [["atis 119.275", "ASOS 119.275"]]],
    ["115.95", [["nav 115.95", "115.95"]]],
    // An NDB's, an ATIS on a VOR, a military one, none.
    ["345 kHz", []],
    ["ATIS 115.950", []],
    ["TWR 257.800", []],
    ["189 ft", []],
  ]) {
    const html = more(info);
    assert.deepEqual(buttons(html), want, info);
    // What isn't to tap still shows.
    for (const part of info.split(" · ")) {
      assert.ok(html.replace(/<[^>]*>/g, "").includes(part), html);
    }
  }
  const html = (of, text, warn) =>
    more("TWR 118.755 · ATIS 123.780", { of, text, warn });
  const row = (standby = 0) =>
    sdcFreq("com 118.755", "TWR 118.755", "", standby) +
    sdcFreq("atis 123.780", "ATIS 123.780") +
    "</div>";
  // One it took says so on its button alone.
  assert.ok(
    html("com 118.755", "COM1 standby 118.755", false).endsWith(row(1)),
  );
  assert.ok(
    html("atis 123.780", "<not> taken", true).endsWith(
      row() + sdcAlert("&lt;not&gt; taken"),
    ),
  );
  // But for what it took otherwise.
  const otherwise = "COM1 standby 118.755 (taken as 118.750)";
  assert.ok(
    html("com 118.755", otherwise, false).endsWith(
      row(1) + "<div>" + otherwise + "</div>",
    ),
  );
  // Of another point's frequency, also the same as another kind.
  assert.ok(html("com 121.900", "COM1", false).endsWith(row()));
  assert.ok(html("com 123.780", "COM1", false).endsWith(row()));
});

test("view: a tap on a frequency tunes it, also on its text, not opening nor closing a point, and the pilot log says so; nothing is made anew under the finger", () => {
  const { scope, sender, view, r, timers } = viewed({
    "COM AVAILABLE:1": 1,
  });
  const d = routeDetails(scope, ROUTE);
  Object.assign(d.legs, { fromPos: "", fromInfo: "TWR 118.755" });
  sender.details.set(d);
  const log = () => r.log.instance.innerHTML;
  const tapped = [];
  sender.tuner.tune = (of) => tapped.push(of);
  const root = r.root.instance;
  /** An element of attributes, in parent. */
  const el = (attributes, parentNode) => ({
    getAttribute: (n) => (n in attributes ? attributes[n] : null),
    parentNode,
  });
  // A click, of the pilot log and then of the page around it.
  const tap = (target) => {
    r.log.instance.listeners.click({ target });
    root.listeners.click({ target });
  };
  tap(el({ "data-point": "0" }));
  assert.match(log(), /data-tune="com 118\.755"/);
  assert.deepEqual(tapped, []);
  // The row below the point's isn't the point's own.
  const more = el({ class: "sdc-more" }, el({}));
  const button = el({ "data-tune": "com 118.755" }, more);
  tap(button);
  tap({ parentNode: button });
  // Beside it: nothing.
  tap(more);
  root.listeners.click({});
  assert.deepEqual(tapped, ["com 118.755", "com 118.755"]);
  assert.match(log(), /data-tune="com 118\.755"/);
  // What it did, in the log at once, and gone.
  sender.tuned.set({ of: "com 118.755", text: "COM1 standby", warn: false });
  assert.match(
    log(),
    />TWR<.*>118\.755<\/span><span class="sdc-radio">STBY\s1</,
  );
  sender.tuned.set(null);
  assert.doesNotMatch(log(), /STBY/);

  // While the finger is down, the log stays, and shows once it is up,
  // after the click, or by one timer.
  const shown = log();
  root.listeners.mousedown();
  sender.tuned.set({ of: "com 118.755", text: "COM1 standby", warn: false });
  sender.details.set(Object.assign({}, d));
  assert.equal(log(), shown);
  assert.equal(timers.length, 1);
  view.pressedAt -= 10000;
  timers[0][0]();
  assert.equal(timers[1][1], 0);
  timers[1][0]();
  assert.match(
    log(),
    />TWR<.*>118\.755<\/span><span class="sdc-radio">STBY\s1</,
  );
  root.listeners.mousedown();
  sender.tuned.set(null);
  root.listeners.mouseup();
  timers.at(-1)[0]();
  assert.doesNotMatch(log(), /STBY/);
});

test("Sender: what the pilot tapped stays, by the set-up's reads again and with the route saved again, unless the aircraft didn't take it", async () => {
  const stby = "COM STANDBY FREQUENCY:1";
  const nav = "NAV STANDBY FREQUENCY:1";
  const run = async (taps, then) => {
    const box = { route: NAV_ROUTE, urls: [], caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(box);
    await poll(t.s);
    assert.equal(t.values[stby], 121.9);
    assert.equal(t.values[nav], 112.3);
    // Before the tap's own timer of as long.
    const readAgain = box.caught[10000];
    for (const of of taps) {
      t.s.tuner.tune(of);
      await settle();
    }
    if (then) {
      then(t, box);
    }
    readAgain();
    await settle();
    return Object.assign(t, { box });
  };
  const own = await run(["com 118.755", "atis 126.105", "nav 115.95"]);
  assert.equal(own.values[stby], 118.755);
  assert.equal(own.values["COM STANDBY FREQUENCY:2"], 126.105);
  assert.equal(
    own.values["L:SKYDEMONCONNECT_TAPPED_COM2"],
    126.105,
    "told to a route plugin",
  );
  assert.equal(own.values[nav], 115.95);
  // Another second VOR by a save: the pilot's stays.
  const points = NAV_ROUTE.points.filter((p, i) => i !== 3);
  own.box.route = Object.assign(navSavedAgain(1, 25), { points });
  await poll(own.s);
  assert.equal(own.values[nav], 115.95);
  // The set-up's own again: read again as before.
  const same = await run(["com 121.900"], (t) => {
    t.values[stby] = 118;
  });
  assert.equal(same.values[stby], 121.9);
});

test("Sender: a frequency tapped and flip-flopped to the active stays there, by the set-up's reads again, on a radio of any channels", async () => {
  const sides = (name) => [
    name + " ACTIVE FREQUENCY:1",
    name + " STANDBY FREQUENCY:1",
  ];
  const [com, comStby] = sides("COM");
  const [nav, navStby] = sides("NAV");
  const run = async (of, then) => {
    const box = { route: NAV_ROUTE, urls: [], caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(box);
    await poll(t.s);
    const readAgain = box.caught[10000];
    const flip = (a, b) => {
      [t.values[a], t.values[b]] = [t.values[b], t.values[a]];
    };
    const tap = async (what) => {
      t.s.tuner.tune(what);
      await settle();
    };
    if (of) {
      await tap(of);
    }
    await then({ values: t.values, flip, tap });
    const events = t.all.length;
    readAgain();
    await settle();
    return Object.assign(t, { box, again: t.all.length - events });
  };
  const flipped = await run("com 118.755", (t) => t.flip(com, comStby));
  assert.equal(flipped.values[com], 118.755);
  assert.equal(flipped.values[comStby], 121.855);
  assert.equal(flipped.again, 0);
  const vor = await run("nav 115.95", (t) => t.flip(nav, navStby));
  assert.equal(vor.values[nav], 115.95);
  assert.equal(vor.values[navStby], 115);
  // Rounded to 25 kHz channels, the one the set-up set itself, and one
  // tapped before the last.
  const rounded = await run("com 118.755", (t) => {
    t.values[comStby] = 118.75;
    t.flip(com, comStby);
  });
  assert.equal(rounded.values[com], 118.75);
  const same = await run("com 121.900", (t) => t.flip(com, comStby));
  assert.equal(same.values[com], 121.9);
  assert.equal(same.values[comStby], 121.855);
  const two = await run("com 118.755", async (t) => {
    t.flip(com, comStby);
    await t.tap("com 123.780");
  });
  assert.equal(two.values[com], 118.755);
  assert.equal(two.values[comStby], 123.78);
  // Both told to a route plugin, whose set-up reads its radios again.
  const told = ["", "_ACTIVE"].map(
    (side) => "L:SKYDEMONCONNECT_TAPPED_COM1" + side,
  );
  assert.deepEqual(
    told.map((name) => two.values[name]),
    [123.78, 118.755],
  );
  two.s.setup.forgetTaps();
  await settle();
  assert.deepEqual(
    told.map((name) => two.values[name]),
    [0, 0],
  );
  // Another frequency on the active is set again as before, and one
  // flipped only then stays, with no word of it.
  for (const flip of [false, true]) {
    const other = await run("com 118.755", (t) => {
      t.values[com] = 124.5;
    });
    assert.equal(other.values[com], 121.855);
    if (flip) {
      other.values[com] = 118.755;
    }
    const wasSaid = other.s.setup.state;
    other.box.caught[10000]();
    await settle();
    assert.equal(other.values[com], flip ? 118.755 : 121.855);
    assert.equal(other.s.setup.state === wasSaid, flip);
    assert.doesNotMatch(other.s.setup.state, /keeps its own/);
  }
  // Tapped as the set-up still reads back what it set.
  const box = { route: NAV_ROUTE, urls: [], caught: {}, timers: [15000, 1000] };
  const early = cockpitSender(box);
  await poll(early.s);
  const readBack = box.caught[2000];
  early.s.tuner.tune("com 118.755");
  await settle();
  readBack();
  await settle();
  assert.match(early.s.setup.state, /changed to 118\.755 meanwhile/);
  box.caught[10000]();
  await settle();
  assert.equal(early.values[comStby], 118.755);
  // One the set-up set again as it hadn't been taken at first.
  const late = { route: NAV_ROUTE, urls: [], caught: {} };
  late.timers = [15000, 1000];
  const missed = cockpitSender(late);
  await poll(missed.s);
  missed.values[com] = 124.5;
  late.caught[2000]();
  await settle();
  late.caught[10000]();
  await settle();
  assert.equal(missed.values[com], 121.855);
  const readLast = late.caught[10000];
  missed.s.tuner.tune("com 118.755");
  await settle();
  missed.values[com] = 118.755;
  readLast();
  await settle();
  assert.doesNotMatch(missed.s.setup.state, /not taken: [^\n]*COM1/);
  // Without a tap, as before.
  const untapped = await run("", (t) => t.flip(com, comStby));
  assert.equal(untapped.values[com], 121.855);
});

test("Sender: a VOR tapped stays where the route brings its radio another: after the airport's own set-up, and with another route from the same start", async () => {
  const nav = "NAV STANDBY FREQUENCY:1";
  const stays = /^NAV1 STBY 110\.50 stays, not set to 112\.30: /;
  // Set up without a VOR for that side, which held what is tapped.
  const oneVor = Object.assign({}, NAV_ROUTE, {
    points: NAV_ROUTE.points.filter((p, i) => i !== 3),
  });
  for (const first of [FAR_OLD_ROUTE, oneVor]) {
    for (const tap of [true, false]) {
      const box = { route: first };
      const { s, values } = cockpitSender(box, { [nav]: 110.5 });
      await poll(s);
      assert.equal(s.setup.applied.alone, first === FAR_OLD_ROUTE);
      assert.equal(values[nav], 110.5);
      if (tap) {
        s.tuner.tune("nav 110.50");
        await settle();
      }
      box.route = navSavedAgain(1, 25);
      await poll(s);
      await settle();
      assert.equal(values[nav], tap ? 110.5 : 112.3);
      assert.equal(
        s.setupLines.get().some((l) => stays.test(l)),
        tap,
      );
      // Still known as tapped, for the reads again.
      assert.equal(s.setup.holdsTap("nav1s", values[nav]), tap);
      assert.equal(s.setup.tapped.size, tap ? 1 : 0);
    }
  }
});

test("Sender: a frequency tapped before the set-up, or that the aircraft didn't take, isn't the pilot's to its reads again", async () => {
  const box = { route: NAV_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, values } = cockpitSender(box);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.setup.takeOwn("com1s", 118.755);
  assert.equal(s.setup.applied, null);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.ok(s.setup.applied);
  assert.equal(s.setup.tapped.size, 0);
  s.setup.takeOwn("com1s", 118.755)();
  assert.deepEqual(plain(s.setup.tapped.get("com1s")), []);
});

test("Sender: a tap the aircraft didn't take leaves the set-up's record as it was", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  await poll(s);
  const step = () => s.setup.applied.steps.get("com1s");
  const was = step();
  assert.equal(was.result, "set");
  const back = s.setup.takeOwn("com1s", 118.755);
  assert.equal(step().result, "kept");
  back();
  assert.equal(step(), was);
  // Nor one before any set-up.
  s.setup.applied = null;
  s.setup.takeOwn("com1s", 118.755)();
  assert.equal(values["COM STANDBY FREQUENCY:1"], 121.9);
});

test("radiosNow, radioWith and radioTuned: which radio has a frequency, active or on standby, on a button's edge", () => {
  const values = {
    "COM AVAILABLE:1": 1,
    "COM AVAILABLE:2": 1,
    "NAV AVAILABLE:1": 1,
    "COM ACTIVE FREQUENCY:1": 121.9,
    "COM STANDBY FREQUENCY:1": 118.755,
    "COM ACTIVE FREQUENCY:2": 126.105,
    "COM STANDBY FREQUENCY:2": 121.9,
    "NAV ACTIVE FREQUENCY:1": 115.95,
    "NAV STANDBY FREQUENCY:1": 0,
    // Not there, whatever is read of it.
    "NAV ACTIVE FREQUENCY:2": 113.1,
  };
  const { radiosNow, radioWith, radioTuned, fisHtml } = app(values);
  const on = radiosNow();
  assert.deepEqual(plain(on), {
    com: [
      ["121.900", "118.755"],
      ["126.105", "121.900"],
    ],
    nav: [
      ["115.95", ""],
      ["", ""],
    ],
  });
  for (const [of, want] of [
    ["com 118.755", { radio: 1, active: false }],
    ["atis 126.105", { radio: 2, active: true }],
    // Active before on standby.
    ["com 121.900", { radio: 1, active: true }],
    ["nav 115.95", { radio: 1, active: true }],
    ["nav 113.10", null],
    ["com 119.000", null],
  ]) {
    assert.deepEqual(plain(radioWith(of, on)), want, of);
    assert.equal(radioWith(of, null), null);
  }
  const tuned = { of: "nav 113.10", text: "NAV1 standby 113.10", warn: false };
  assert.deepEqual(plain(radioTuned("nav 113.10", tuned)), {
    radio: 1,
    active: false,
  });
  assert.equal(radioTuned("nav 115.95", tuned), null);
  assert.equal(radioTuned("nav 113.10", { ...tuned, warn: true }), null);
  assert.equal(radioTuned("nav 113.10", null), null);
  // A COM radio has a channel where it tunes the same: one of 25 kHz steps
  // reads 121.850 for 121.855, another 135.158 for 135.160.
  const coarse = {
    com: [
      ["121.850", "135.158"],
      ["126.100", ""],
    ],
    nav: [
      ["115.95", ""],
      ["", ""],
    ],
  };
  for (const [of, want] of [
    ["com 121.855", { radio: 1, active: true }],
    ["com 135.160", { radio: 1, active: false }],
    ["atis 126.105", { radio: 2, active: true }],
    ["com 121.860", null],
    ["com 121.875", null],
    // A NAV radio's by its text alone.
    ["nav 115.90", null],
    ["nav 115.955", null],
  ]) {
    assert.deepEqual(plain(radioWith(of, coarse)), want, of);
  }
  // By what the radios have, without a tap; that wins over the tap's own.
  const fis = { mhz: 121.9, name: "" };
  const badge = (t) =>
    /<div class="([^"]*)" data-tune.*?sdc-radio">([^<]*)</
      .exec(fisHtml(fis, t))
      ?.slice(1)
      .map((v) => v.replace(/\s/g, " "));
  assert.deepEqual(badge({ of: "", text: "", warn: false, on }), [
    "sdc-button sdc-active-on",
    "ACT 1",
  ]);
  const tap = { of: "com 121.900", text: "COM1 standby 121.900", warn: false };
  assert.deepEqual(badge(tap), ["sdc-button sdc-standby-on", "STBY 1"]);
  assert.deepEqual(badge({ ...tap, on }), [
    "sdc-button sdc-active-on",
    "ACT 1",
  ]);
  assert.equal(badge(null), undefined);
});
