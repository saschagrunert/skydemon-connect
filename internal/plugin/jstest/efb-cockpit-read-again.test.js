// Unit tests of the EFB app's cockpit set-up reading again what it set:
// at its read back, soon after and late, setting again what the aircraft
// put back, e.g. a GTN that still boots, and leaving the pilot's. See
// load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, firstSet, settle } = require("./load.js");
const { app, poll } = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  ARMED,
  NAV_ROUTE,
  navSavedAgain,
  cockpitSender,
} = require("./efb-cockpit-helpers.js");

test("cockpit set-up: one left before its read back says so, and tries again where it set nothing", async () => {
  // Left as it reads back what it set: aborted, said while the flight
  // left lasts, not tried again, so that nothing is set twice.
  const box = { route: LEVEL_ROUTE, urls: [], caught: {} };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.match(s.setup.state, /^Cockpit set-up started: /);
  box.state = 1;
  await poll(s);
  box.caught[2000]();
  await settle();
  const aborted =
    "Cockpit set-up aborted: the flight was left before it read back";
  assert.equal(s.setup.state, aborted + ARMED);
  assert.ok(logged.log.includes("[SkyDemonConnect] " + aborted));
  assert.equal(s.setup.over, true);
  assert.equal(s.setup.waiting, null);

  // Without an autopilot, nothing to set: the sim out of the flight for
  // a moment as it reads back, it tries again with the next poll.
  const none = { route: LEVEL_ROUTE, urls: [], caught: {} };
  const t = autopilotSender(none);
  t.values["AUTOPILOT AVAILABLE"] = 0;
  t.values["PAYLOAD STATION COUNT"] = 0;
  await poll(t.s);
  assert.deepEqual(t.all, []);
  none.state = 1;
  none.caught[2000]();
  await settle();
  none.state = 3;
  assert.equal(
    t.s.setup.state,
    aborted + "; it set nothing, so it tries again" + ARMED,
  );
  assert.equal(t.s.setup.over, false);
  assert.ok(t.s.setup.waiting);
  delete none.caught[2000];
  await poll(t.s);
  none.caught[2000]();
  await settle();
  assert.equal(t.s.setupStatus.get(), "Cockpit set-up 01:00Z: nothing set");
});

test("cockpit set-up: a value changed after its read back is set again, once, whatever it changed to", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, values, logged, all } = cockpitSender(box, {
    "COM ACTIVE FREQUENCY:1": 124.85,
    "COM ACTIVE FREQUENCY:2": 118,
  });
  await poll(s);
  const told = s.setupStatus.get();
  assert.match(
    told,
    /^Cockpit set 01:00Z: ALT 4500, HDG\/CRS 093, QNH 1018, COM DEL\/ATIS, /,
  );
  // As their radios boot, the aircraft puts back its own frequencies: on
  // COM1 the one it held, on COM2 another it stored, as a TDS GTN 650
  // does; the heading bug moves too. Within the set-up's seconds, none
  // is taken for the pilot's.
  values["COM ACTIVE FREQUENCY:1"] = 124.85;
  values["COM ACTIVE FREQUENCY:2"] = 124.325;
  values["AUTOPILOT HEADING LOCK DIR:1"] = 120;
  box.caught[10000]();
  await settle();
  // All set again; nothing said until read once more.
  const count = (event) => all.filter(([e]) => e === event).length;
  assert.equal(count("K:COM_RADIO_SET_HZ"), 2);
  assert.equal(count("K:COM2_RADIO_SET_HZ"), 2);
  assert.equal(count("K:HEADING_BUG_SET"), 2);
  assert.equal(s.setupStatus.get(), told);
  assert.match(
    logged.log.join("\n"),
    /COM2 went back to 124\.325 after it was set: set again/,
  );
  // COM1 and COM2 put back again: given up; the heading bug kept what
  // was set again.
  values["COM ACTIVE FREQUENCY:1"] = 124.85;
  values["COM ACTIVE FREQUENCY:2"] = 124.325;
  box.caught[10000]();
  await settle();
  assert.equal(count("K:COM_RADIO_SET_HZ"), 2);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM2, COM1",
  );
  const back =
    "COM1 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own";
  const back2 =
    "COM2 went back to 124.325 after it was set, also when set again: the aircraft's radio keeps its own";
  const lines = s.setupLines.get();
  assert.ok(lines.includes(back));
  assert.ok(lines.includes(back2));
  assert.ok(
    lines.some(
      (l) =>
        l.startsWith("Heading bug 093°: ") &&
        l.endsWith(" (set again after it changed to 120)"),
    ),
    lines.join("\n"),
  );
  assert.ok(!lines.some((l) => /yours kept/.test(l)));
  assert.ok(!lines.some((l) => l.startsWith("COM1 Delivery")));
  assert.ok(logged.error.includes("[SkyDemonConnect] cockpit set-up: " + back));
  assert.ok(
    logged.error.includes("[SkyDemonConnect] cockpit set-up: " + back2),
  );
  // The MFD's line, shortened, as the route plugin's would be.
  assert.match(s.setup.state, /^Cockpit set: .*; not take/);
  assert.ok(s.setup.state.includes("\n" + back));
  await poll(s);
  assert.ok(
    decodeURIComponent(box.urls[box.urls.length - 1]).includes("\n" + back),
  );

  // Nothing went back: nothing more said.
  const same = { route: NAV_ROUTE, caught: {} };
  same.timers = [15000, 1000, 2000];
  const t = cockpitSender(same);
  await poll(t.s);
  const first = t.s.setupStatus.get();
  const recheck = same.caught[10000];
  delete same.caught[10000];
  recheck();
  await settle();
  assert.equal(t.s.setupStatus.get(), first);
  assert.deepEqual(t.logged.error, []);
  // Nor read a third time.
  assert.equal(same.caught[10000], undefined);

  // The flight left meanwhile: not read again.
  const left = { route: NAV_ROUTE, caught: {} };
  left.timers = [15000, 1000, 2000];
  const u = cockpitSender(left);
  await poll(u.s);
  const shown = u.s.setupLines.get();
  u.values["COM ACTIVE FREQUENCY:1"] = 0;
  left.state = 1;
  left.caught[10000]();
  await settle();
  assert.deepEqual(u.s.setupLines.get(), shown);
  assert.ok(
    u.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: not read again, the flight was left",
    ),
  );
});

// A route plugin's set-up is the shared one, of which the app gets only
// the lines: see pluginSetupWarn, READ_BACK_OFF.
test("pluginSetupWarn, READ_BACK_OFF: know each line the set-up really says of a value not taken, or read back off", async () => {
  const { pluginSetupWarn, READ_BACK_OFF } = app();
  const ALT = "AUTOPILOT ALTITUDE LOCK VAR:1";
  const cases = {
    "nothing taken": {
      ignores: [
        "K:AP_ALT_VAR_SET_ENGLISH",
        "K:HEADING_BUG_SET",
        "K:VOR1_SET",
        "K:KOHLSMAN_SET",
        "K:BAROMETRIC",
        "K:COM_RADIO_SET_HZ",
        "K:NAV1_RADIO_SET_HZ",
        "K:ADF_STBY_SET",
      ],
    },
    "loaded in part": { route: navSavedAgain(0, 50) },
    "gone back, taxiing": {
      first: (values) => {
        values["COM ACTIVE FREQUENCY:1"] = 124.85;
        values["GROUND VELOCITY"] = 8;
      },
    },
    "gone back, one twice": {
      first: (values) => {
        values["COM ACTIVE FREQUENCY:1"] = 124.85;
        values["AUTOPILOT HEADING LOCK DIR:1"] = 120;
      },
      then: (values) => {
        values["COM ACTIVE FREQUENCY:1"] = 124.85;
      },
    },
    "stepped, short of it": {
      first: (values) => {
        values[ALT] = 2000;
        Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
          configurable: true,
          set: () => {
            values[ALT] = Math.min(values[ALT] + 1000, 4000);
          },
        });
      },
    },
  };
  for (const [name, c] of Object.entries(cases)) {
    const box = { route: c.route || NAV_ROUTE, caught: {} };
    box.timers = [15000, 1000, 2000, 500];
    const { s, values, logged } = cockpitSender(box, {}, c.ignores);
    await poll(s);
    const was = s.setupLines.get().slice();
    // The first read again, and that of what it set again, if any.
    for (const change of c.first ? [c.first, c.then] : []) {
      const again = box.caught[10000];
      delete box.caught[10000];
      if (change) {
        change(values);
      }
      if (again) {
        again();
        await settle();
      }
    }
    const lines = plain(s.setupLines.get());
    // Those the set-up logged as errors, as not taken.
    const off = lines.filter((l) =>
      logged.error.some((e) => e.endsWith("cockpit set-up: " + l)),
    );
    assert.ok(off.length > 0, name + ": " + lines.join("\n"));
    assert.deepEqual(
      lines.filter((l) => pluginSetupWarn("Cockpit set: ALT…", [l])),
      off,
      name,
    );
    // A read again changes no line but by one of these.
    for (const l of lines) {
      assert.ok(was.includes(l) || READ_BACK_OFF.test(l), name + ": " + l);
    }
  }
});

test("cockpit set-up: a value put back is set again only as the set-up would set at all, and read again only in its flight", async () => {
  // A sender whose set-up ran, COM1 at 124.850 before it: { box, t }.
  const ran = async () => {
    const box = { route: NAV_ROUTE, caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:1": 124.85 });
    await poll(t.s);
    return { box, t };
  };
  const count = (t) => t.all.filter(([e]) => e === "K:COM_RADIO_SET_HZ").length;

  // Taxiing, or the switch turned off, by then: not set again, not taken.
  for (const [why, change] of [
    ["taxiing", (t) => (t.values["GROUND VELOCITY"] = 8)],
    ["the set-up is off", (t) => (t.s.setup.on = false)],
  ]) {
    const { box, t } = await ran();
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    change(t);
    const recheck = box.caught[10000];
    delete box.caught[10000];
    recheck();
    await settle();
    assert.equal(count(t), 1, why);
    assert.equal(box.caught[10000], undefined, why);
    const line =
      "COM1 went back to 124.850 after it was set, not set again: " + why;
    assert.ok(t.s.setupLines.get().includes(line), why);
    assert.match(t.s.setupStatus.get(), /; not taken: COM1$/, why);
    assert.ok(
      t.logged.error.includes("[SkyDemonConnect] cockpit set-up: " + line),
      why,
    );
  }

  // The flight left between the set again and its read: nothing more.
  {
    const { box, t } = await ran();
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    box.caught[10000]();
    await settle();
    assert.equal(count(t), 2);
    const shown = t.s.setupLines.get();
    box.state = 1;
    box.caught[10000]();
    await settle();
    assert.deepEqual(t.s.setupLines.get(), shown);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: not read again, the flight was left",
      ),
    );
  }

  // Rounded by the aircraft to its own steps by then: still taken.
  {
    const { box, t } = await ran();
    const told = t.s.setupStatus.get();
    t.values["COM ACTIVE FREQUENCY:1"] = 121.85;
    box.caught[10000]();
    await settle();
    assert.equal(count(t), 1);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.logged.error, []);
  }

  // Another route from the same start, which changes nothing it set: still
  // shown, and so what the read again tells.
  {
    const { box, t } = await ran();
    const told = t.s.setupStatus.get();
    const recheck = box.caught[10000];
    box.route = Object.assign({}, NAV_ROUTE, { id: "n8" });
    await poll(t.s);
    assert.equal(t.s.setupStatus.get(), told);
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    recheck();
    await settle();
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    box.caught[10000]();
    await settle();
    assert.match(t.s.setupStatus.get(), /; not taken: COM1$/);
    assert.match(t.s.setupLines.get().join("\n"), /COM1 went back to 124\.850/);
  }

  // A newer route from elsewhere cleared what the page said of it: not
  // shown again.
  {
    const { box, t } = await ran();
    // Kept before the poll's own timers of that delay replace it.
    const recheck = box.caught[10000];
    box.route = Object.assign({}, NAV_ROUTE, {
      id: "n9",
      points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: 51 })),
    });
    await poll(t.s);
    assert.equal(t.s.setupStatus.get(), "");
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    recheck();
    await settle();
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    box.caught[10000]();
    await settle();
    assert.equal(t.s.setupStatus.get(), "");
    assert.deepEqual(plain(t.s.setupLines.get()), []);
    // Its state, for the log, says it all the same.
    assert.match(t.s.setup.state, /\nCOM1 went back to 124\.850/);
  }
});

test("cockpit set-up: a value not taken at the read back, or changed meanwhile, is set again by the recheck, once", async () => {
  // A sender whose set-up ran as the radios of a TDS GTN 750 and 650
  // still booted: COM2 ignored its first set, COM1 put back a frequency
  // it stored over its; ignores, the key events never taken: { box, t }.
  const ran = async (ignores) => {
    const box = { route: NAV_ROUTE, caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(
      box,
      { "COM ACTIVE FREQUENCY:1": 124.85, "COM ACTIVE FREQUENCY:2": 118 },
      ignores,
    );
    firstSet(t.values, "K:COM2_RADIO_SET_HZ", () => {});
    firstSet(t.values, "K:COM_RADIO_SET_HZ", () => {
      t.values["COM ACTIVE FREQUENCY:1"] = 121.725;
    });
    await poll(t.s);
    return { box, t };
  };
  const count = (t, event) => t.all.filter(([e]) => e === event).length;
  // The recheck's next read, kept, and none after it.
  const next = (box) => {
    const fn = box.caught[10000];
    delete box.caught[10000];
    return fn;
  };
  const first =
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM2";
  const com2 = "COM2 ATIS 123.130 not taken by this aircraft";
  const com1 = "COM1 Delivery 121.855: changed to 121.725 meanwhile";

  // Both taken when set again: said so, the summary in full.
  {
    const { box, t } = await ran();
    assert.equal(t.s.setupStatus.get(), first);
    assert.ok(t.s.setupLines.get().includes(com2));
    assert.ok(t.s.setupLines.get().includes(com1));
    assert.ok(
      t.logged.error.includes("[SkyDemonConnect] cockpit set-up: " + com2),
    );
    assert.ok(
      t.logged.log.includes("[SkyDemonConnect] cockpit set-up: " + com1),
    );
    next(box)();
    await settle();
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 2);
    assert.equal(count(t, "K:COM_RADIO_SET_HZ"), 2);
    assert.equal(t.s.setupStatus.get(), first);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: COM2 at 118.000, not taken at first: set again",
      ),
    );
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: COM1 at 121.725, not taken at first: set again",
      ),
    );
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(
      t.s.setupStatus.get(),
      "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM DEL/ATIS, NAV INN/LEG, ADF DR, fuel and payload",
    );
    assert.equal(t.s.setupWarn, false);
    const again = " (set again after the aircraft didn't take it at first)";
    const lines = t.s.setupLines.get();
    for (const line of [
      "COM2 ATIS 123.130: EDAA's, of the sim's airport data" + again,
      "COM1 Delivery 121.855: EDAA's, of the sim's airport data" + again,
    ]) {
      assert.ok(lines.includes(line), lines.join("\n"));
      assert.ok(
        t.logged.log.includes("[SkyDemonConnect] cockpit set-up: " + line),
      );
    }
    assert.ok(!lines.includes(com2));
    assert.ok(!lines.includes(com1));
    assert.doesNotMatch(t.s.setup.state, /not taken/);
  }

  // COM2 never taken: not taken, once, set again only once; COM1 taken.
  {
    const { box, t } = await ran(["K:COM2_RADIO_SET_HZ"]);
    next(box)();
    await settle();
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 2);
    assert.equal(
      t.s.setupStatus.get(),
      "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM DEL, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM2",
    );
    assert.equal(t.s.setupWarn, true);
    const lines = t.s.setupLines.get();
    assert.equal(lines.filter((l) => l.startsWith("COM2 ATIS")).length, 1);
    assert.ok(lines.includes(com2));
    // Its error logged once, at the read back: unchanged since.
    assert.equal(
      t.logged.error.filter((l) => l.endsWith(": " + com2)).length,
      1,
    );
  }

  // COM1 at another frequency, never taking it: not taken once set
  // again, its not-taken line instead of the one of meanwhile.
  {
    const { box, t } = await ran(["K:COM_RADIO_SET_HZ"]);
    assert.ok(t.s.setupLines.get().includes(com1));
    next(box)();
    await settle();
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM_RADIO_SET_HZ"), 2);
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.725);
    assert.equal(
      t.s.setupStatus.get(),
      "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM ATIS, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM1",
    );
    const not = "COM1 Delivery 121.855 not taken by this aircraft";
    const lines = t.s.setupLines.get();
    assert.ok(lines.includes(not), lines.join("\n"));
    assert.ok(!lines.includes(com1));
    assert.ok(
      t.logged.error.includes("[SkyDemonConnect] cockpit set-up: " + not),
    );
  }

  // Taken by the recheck's read, as the radio showed it late: not set
  // again.
  {
    const { box, t } = await ran();
    t.values["COM ACTIVE FREQUENCY:2"] = 123.13;
    t.values["COM ACTIVE FREQUENCY:1"] = 121.855;
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 1);
    assert.equal(count(t, "K:COM_RADIO_SET_HZ"), 1);
    assert.match(
      t.s.setupStatus.get(),
      /COM DEL\/ATIS, NAV INN\/LEG, ADF DR, fuel and payload$/,
    );
    assert.ok(
      t.s.setupLines
        .get()
        .includes("COM2 ATIS 123.130: EDAA's, of the sim's airport data"),
    );
  }

  // Taxiing by then: not set again, its lines stay.
  {
    const { box, t } = await ran();
    const lines = t.s.setupLines.get();
    t.values["GROUND VELOCITY"] = 8;
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 1);
    assert.equal(t.s.setupStatus.get(), first);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: COM1 at 121.725, not taken at first: not set again, taxiing",
      ),
    );
  }
});

test("cockpit set-up: a value the aircraft puts back after the first read again is set again, once, by the late one", async () => {
  // A sender whose set-up ran as a TDS GTN 650 still booted, COM2 at
  // 124.850 before it, and whose first read again, 10 s after it, found
  // all as set: { box, t, late }, late the late read again, 50 s after
  // that, 60 s after the set-up; values besides, and before, what to do
  // with t before the set-up.
  const ran = async (values, before) => {
    const box = { route: NAV_ROUTE, urls: [], caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(
      box,
      Object.assign({ "COM ACTIVE FREQUENCY:2": 124.85 }, values),
    );
    if (before) {
      before(t);
    }
    await poll(t.s);
    const first = box.caught[10000];
    delete box.caught[10000];
    first();
    await settle();
    // Nothing set again: no read 10 s after it.
    assert.equal(box.caught[10000], undefined);
    const late = box.caught[50000];
    delete box.caught[50000];
    assert.equal(typeof late, "function");
    return { box, t, late };
  };
  const count = (t) =>
    t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  // The late read again's own read once more, kept, and none after it.
  const next = (box) => {
    const fn = box.caught[10000];
    delete box.caught[10000];
    return fn;
  };
  const none = (box) => {
    for (const ms of [10000, 40000, 50000]) {
      assert.equal(box.caught[ms], undefined, String(ms));
    }
  };
  const atis = "COM2 ATIS 123.130: EDAA's, of the sim's airport data";
  const said = "[SkyDemonConnect] cockpit set-up: ";

  // The GTN 650 finished booting after the first read again and put back
  // the frequency it stored, at 50 s: set again, and kept.
  {
    const { box, t, late } = await ran();
    const told = t.s.setupStatus.get();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    assert.equal(count(t), 2);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
    assert.ok(
      t.logged.log.includes(
        said + "COM2 went back to 124.850 after it was set: set again",
      ),
    );
    // Nothing said until read once more.
    assert.ok(t.s.setupLines.get().includes(atis));
    next(box)();
    await settle();
    const line = atis + " (set again after it changed to 124.850)";
    const lines = t.s.setupLines.get();
    assert.ok(lines.includes(line), lines.join("\n"));
    assert.ok(!lines.includes(atis));
    assert.equal(t.s.setupStatus.get(), told);
    assert.equal(t.s.setupWarn, false);
    assert.ok(t.logged.log.includes(said + line));
    assert.ok(t.s.setup.state.includes("\n" + line));
    assert.deepEqual(t.logged.error, []);
    // None after it, also as it puts it back once more.
    none(box);
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    await poll(t.s);
    assert.equal(count(t), 2);
  }

  // Put back again after the late set again: not taken, as the first
  // read again says it.
  {
    const { box, t, late } = await ran();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    next(box)();
    await settle();
    const back =
      "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own";
    assert.ok(t.s.setupLines.get().includes(back));
    assert.match(t.s.setupStatus.get(), /; not taken: COM2$/);
    assert.ok(t.logged.error.includes(said + back));
    none(box);
    assert.equal(count(t), 2);
  }

  // Nothing changed: nothing set, said or logged.
  {
    const { box, t, late } = await ran();
    const told = t.s.setupStatus.get();
    const lines = t.s.setupLines.get();
    const state = t.s.setup.state;
    const logged = t.logged.log.length;
    late();
    await settle();
    assert.equal(count(t), 1);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.equal(t.s.setup.state, state);
    assert.equal(t.logged.log.length, logged);
    assert.deepEqual(t.logged.error, []);
    none(box);
  }

  // Taxiing by then: not set again, only logged, as the pilot may have
  // changed it: not said as not taken.
  {
    const { box, t, late } = await ran();
    const told = t.s.setupStatus.get();
    const lines = t.s.setupLines.get();
    const state = t.s.setup.state;
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    t.values["GROUND VELOCITY"] = 8;
    late();
    await settle();
    assert.equal(count(t), 1);
    const line =
      "COM2 went back to 124.850 after it was set, not set again: taxiing";
    assert.ok(t.logged.log.includes(said + line));
    assert.deepEqual(t.logged.error, []);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.equal(t.s.setup.state, state);
    assert.equal(t.s.setupWarn, false);
    none(box);
  }

  // The pilot set the altitude, the heading bug and COM2's receive by
  // then: none read again, only the radios' frequencies are.
  {
    const { box, t, late } = await ran();
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3000;
    t.values["AUTOPILOT HEADING LOCK DIR:1"] = 120;
    t.values["COM RECEIVE EX1:2"] = 0;
    late();
    await settle();
    for (const event of [
      "K:AP_ALT_VAR_SET_ENGLISH",
      "K:HEADING_BUG_SET",
      "K:COM2_RECEIVE_SELECT",
    ]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 3000);
    assert.equal(t.values["COM RECEIVE EX1:2"], 0);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.equal(t.logged.log.length, logged);
    none(box);
  }

  // The pilot flipped COM1, Delivery to Ground: theirs, only logged,
  // also as the radio held the two so before the set-up.
  {
    const { box, t, late } = await ran({
      "COM ACTIVE FREQUENCY:1": 121.9,
      "COM STANDBY FREQUENCY:1": 121.855,
    });
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
    t.values["COM STANDBY FREQUENCY:1"] = 121.855;
    late();
    await settle();
    for (const event of ["K:COM_RADIO_SET_HZ", "K:COM_STBY_RADIO_SET_HZ"]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.9);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.deepEqual(t.logged.log.slice(logged), [
      said + "COM1 at 121.900, flipped after it was set: left as the pilot's",
      said +
        "COM1 STBY at 121.855, flipped after it was set: left as the pilot's",
    ]);
    none(box);
  }

  // The pilot tuned another into COM1's active, and flipped COM2 to
  // guard and tuned its standby anew: maybe theirs, neither set again
  // nor said.
  {
    const { box, t, late } = await ran();
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["COM ACTIVE FREQUENCY:1"] = 118.5;
    t.values["COM ACTIVE FREQUENCY:2"] = 121.5;
    t.values["COM STANDBY FREQUENCY:2"] = 119.25;
    late();
    await settle();
    for (const event of [
      "K:COM_RADIO_SET_HZ",
      "K:COM_STBY_RADIO_SET_HZ",
      "K:COM2_RADIO_SET_HZ",
    ]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 118.5);
    assert.equal(t.values["COM STANDBY FREQUENCY:2"], 119.25);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(
      t.logged.log
        .slice(logged)
        .includes(
          said +
            "COM1 changed to 118.500 after it was set, not set again: not the aircraft's own, maybe the pilot's",
        ),
      t.logged.log.join("\n"),
    );
    assert.deepEqual(t.logged.error, []);
    none(box);
  }

  // Flipped on a radio of 25 kHz channels, which took Delivery as
  // 121.850: theirs all the same.
  {
    const { box, t, late } = await ran({}, (t) =>
      firstSet(t.values, "K:COM_RADIO_SET_HZ", () => {
        t.values["COM ACTIVE FREQUENCY:1"] = 121.85;
      }),
    );
    assert.ok(
      t.s.setupLines
        .get()
        .includes(
          "COM1 Delivery 121.855: EDAA's, of the sim's airport data (taken as 121.850)",
        ),
    );
    const logged = t.logged.log.length;
    t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
    t.values["COM STANDBY FREQUENCY:1"] = 121.85;
    late();
    await settle();
    for (const event of ["K:COM_RADIO_SET_HZ", "K:COM_STBY_RADIO_SET_HZ"]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.ok(
      t.logged.log
        .slice(logged)
        .every((l) =>
          l.endsWith(", flipped after it was set: left as the pilot's"),
        ),
    );
    none(box);
  }

  // The pilot flipped NAV1 past INN, LEG on its active, INN on standby:
  // theirs, only logged; NAV2's active put back as the aircraft held it:
  // set again.
  {
    const { box, t, late } = await ran({
      "NAV ACTIVE FREQUENCY:1": 110.5,
      "NAV STANDBY FREQUENCY:1": 110.5,
      "NAV ACTIVE FREQUENCY:2": 110.5,
    });
    const count = (event) => t.all.filter(([e]) => e === event).length;
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["NAV ACTIVE FREQUENCY:1"] = 112.3;
    t.values["NAV STANDBY FREQUENCY:1"] = 115;
    t.values["NAV ACTIVE FREQUENCY:2"] = 110.5;
    late();
    await settle();
    assert.equal(count("K:NAV1_RADIO_SET_HZ"), 1);
    assert.equal(count("K:NAV1_STBY_SET_HZ"), 1);
    assert.equal(count("K:NAV2_RADIO_SET_HZ"), 2);
    assert.equal(t.values["NAV ACTIVE FREQUENCY:1"], 112.3);
    assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 115);
    assert.deepEqual(t.logged.log.slice(logged), [
      said + "NAV1 at 112.30, flipped after it was set: left as the pilot's",
      said +
        "NAV1 STBY at 115.00, flipped after it was set: left as the pilot's",
      said + "NAV2 went back to 110.50 after it was set: set again",
    ]);
    next(box)();
    await settle();
    assert.equal(t.values["NAV ACTIVE FREQUENCY:2"], 112.3);
    const line =
      "NAV2 112.30 LEG: the route's second VOR (set again after it changed to 110.50)";
    assert.deepEqual(
      t.s.setupLines.get(),
      lines.map((l) =>
        l === "NAV2 112.30 LEG: the route's second VOR" ? line : l,
      ),
    );
    none(box);
  }

  // NAV1's active put back as a GTN restores its own, its standby as
  // set: not flipped, its active set again.
  {
    const { box, t, late } = await ran({ "NAV ACTIVE FREQUENCY:1": 110.5 });
    t.values["NAV ACTIVE FREQUENCY:1"] = 110.5;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:NAV1_RADIO_SET_HZ").length, 2);
    assert.equal(t.all.filter(([e]) => e === "K:NAV1_STBY_SET_HZ").length, 1);
    next(box)();
    await settle();
    assert.equal(t.values["NAV ACTIVE FREQUENCY:1"], 115);
    assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
  }

  // NAV1's standby put back, its active as set: set again.
  {
    const { box, t, late } = await ran({ "NAV STANDBY FREQUENCY:1": 110.5 });
    t.values["NAV STANDBY FREQUENCY:1"] = 110.5;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:NAV1_STBY_SET_HZ").length, 2);
    next(box)();
    await settle();
    assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
  }

  // COM1's standby at its active's as set, its active the one it held
  // before, as a GTN restores its own: not flipped, its active set again.
  {
    const { box, t, late } = await ran({ "COM ACTIVE FREQUENCY:1": 124.85 });
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    t.values["COM STANDBY FREQUENCY:1"] = 121.855;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:COM_RADIO_SET_HZ").length, 2);
    next(box)();
    await settle();
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.855);
  }

  // The ADF's standby put back: set again, as the radios' frequencies.
  {
    const { box, t, late } = await ran({ "ADF STANDBY FREQUENCY:1": 400 });
    t.values["ADF STANDBY FREQUENCY:1"] = 400;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:ADF_STBY_SET").length, 2);
    next(box)();
    await settle();
    assert.equal(t.values["ADF STANDBY FREQUENCY:1"], 340.5);
  }

  // COM1's active at its standby's, as it held before, the standby as
  // set: not flipped, set again.
  {
    const { box, t, late } = await ran({ "COM ACTIVE FREQUENCY:1": 121.9 });
    t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:COM_RADIO_SET_HZ").length, 2);
    assert.ok(
      t.logged.log.includes(
        said + "COM1 went back to 121.900 after it was set: set again",
      ),
    );
    next(box)();
    await settle();
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.855);
  }

  // The flight left by then: not read again.
  {
    const { box, t, late } = await ran();
    const lines = t.s.setupLines.get();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    box.state = 1;
    late();
    await settle();
    assert.equal(count(t), 1);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(
      t.logged.log.includes(said + "not read again, the flight was left"),
    );
    none(box);
  }
});

test("cockpit set-up: the first read again sets again a radio flipped within its seconds, as the aircraft's", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const t = cockpitSender(box);
  await poll(t.s);
  t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
  t.values["COM STANDBY FREQUENCY:1"] = 121.855;
  box.caught[10000]();
  await settle();
  for (const event of ["K:COM_RADIO_SET_HZ", "K:COM_STBY_RADIO_SET_HZ"]) {
    assert.equal(t.all.filter(([e]) => e === event).length, 2, event);
  }
});

test("cockpit set-up: the late read again sets again, once more, a value the first set again", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  const next = (ms) => {
    const fn = box.caught[ms];
    delete box.caught[ms];
    return fn;
  };
  const count = () => t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  const line =
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data (set again after it changed to 124.850)";
  // Put back within the first read again: set again, kept.
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  next(10000)();
  await settle();
  next(10000)();
  await settle();
  assert.equal(count(), 2);
  assert.ok(t.s.setupLines.get().includes(line));
  // Put back once more, 50 s after the set-up: the late read again, 40 s
  // after the first's last, sets it again; its line says so once.
  assert.equal(box.caught[50000], undefined);
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  next(40000)();
  await settle();
  next(10000)();
  await settle();
  assert.equal(count(), 3);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  const lines = t.s.setupLines.get();
  assert.equal(lines.filter((l) => l.startsWith("COM2 ATIS")).length, 1);
  assert.ok(lines.includes(line), lines.join("\n"));
  assert.doesNotMatch(t.s.setupStatus.get(), /not taken/);
  assert.equal(t.logged.log.filter((l) => l.endsWith(": " + line)).length, 2);
  // No third.
  for (const ms of [10000, 40000, 50000]) {
    assert.equal(box.caught[ms], undefined, String(ms));
  }

  // Put back again after the late set again: not taken, shown on the
  // page after what the first read again showed.
  const u = { route: NAV_ROUTE, urls: [], caught: {} };
  u.timers = [15000, 1000, 2000];
  const v = cockpitSender(u, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(v.s);
  // Put back, kept once set again; put back, and again once set again.
  for (const [ms, back] of [
    [10000, true],
    [10000, false],
    [40000, true],
    [10000, true],
  ]) {
    if (back) {
      v.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    }
    const fn = u.caught[ms];
    delete u.caught[ms];
    fn();
    await settle();
  }
  const back =
    "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own";
  assert.ok(v.s.setupLines.get().includes(back));
  assert.ok(!v.s.setupLines.get().includes(line));
  assert.match(v.s.setupStatus.get(), /; not taken: COM2$/);
  assert.equal(v.s.setupWarn, true);

  // Given up by the first read again: not set at 60 s either.
  const w = { route: NAV_ROUTE, urls: [], caught: {} };
  w.timers = [15000, 1000, 2000];
  const x = cockpitSender(w, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(x.s);
  for (const ms of [10000, 10000]) {
    x.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    const fn = w.caught[ms];
    delete w.caught[ms];
    fn();
    await settle();
  }
  assert.ok(x.s.setupLines.get().includes(back));
  const given = x.s.setupLines.get();
  const logged = x.logged.log.length;
  const fn = w.caught[40000];
  delete w.caught[40000];
  fn();
  await settle();
  assert.equal(x.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length, 2);
  assert.deepEqual(x.s.setupLines.get(), given);
  assert.equal(x.logged.log.length, logged);
  assert.equal(w.caught[10000], undefined);
});

test("cockpit set-up: the late read again comes 60 s after the read back, also as the first's set again took a while", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  // Its set again takes 15 s, e.g. a knob clicked step by step.
  const event = "K:COM2_RADIO_SET_HZ";
  const taken = Object.getOwnPropertyDescriptor(t.values, event).set;
  Object.defineProperty(t.values, event, {
    configurable: true,
    set: (v) => {
      taken(v);
      t.clock.now += 15000;
    },
  });
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  for (const ms of [10000, 10000]) {
    const fn = box.caught[ms];
    delete box.caught[ms];
    fn();
    await settle();
  }
  // 10 s, the set's 15 s and 10 s gone: 25 s after that.
  assert.equal(box.caught[40000], undefined);
  assert.equal(typeof box.caught[25000], "function");
});

test("cockpit set-up: the late read again leaves to a set again what it set or kept since", async () => {
  // A sender whose set-up and its first read again ran, COM1 at 124.850
  // before it: { box, t, late }.
  const ran = async () => {
    const box = { route: NAV_ROUTE, urls: [], caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:1": 124.85 });
    await poll(t.s);
    box.caught[10000]();
    await settle();
    const late = box.caught[50000];
    delete box.caught[50000];
    return { box, t, late };
  };
  const levels = (t) =>
    t.all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH").map(([, v]) => v);
  // NAV_ROUTE saved again in SkyDemon at 5500 ft.
  const saved = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });

  // Saved again between the two: the set again's level stays, never the
  // set-up's; what else went back is set again, said in the log only.
  {
    const { box, t, late } = await ran();
    box.route = saved;
    await poll(t.s);
    assert.deepEqual(levels(t), [4500, 5500]);
    box.caught[10000]();
    await settle();
    const head = t.s.setup.state.split("\n")[0];
    assert.match(head, /^Cockpit set again: ALT 5500/);
    // The set again reads again once only.
    assert.equal(box.caught[50000], undefined);
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    late();
    await settle();
    box.caught[10000]();
    await settle();
    assert.deepEqual(levels(t), [4500, 5500]);
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.855);
    assert.equal(t.s.setup.state.split("\n")[0], head);
    assert.match(t.s.setupStatus.get(), /^Cockpit set again 01:00Z/);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: read again, not shown: set again since",
      ),
    );
  }

  // The pilot set the altitude, then saved again: it stays theirs, said
  // as the set again said it.
  {
    const { box, t, late } = await ran();
    t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
    box.route = saved;
    await poll(t.s);
    const kept =
      "ALT 7000 stays, not set to 5500: you changed it after the set-up";
    assert.equal(t.s.setup.state, "Cockpit set again: nothing set\n" + kept);
    late();
    await settle();
    assert.deepEqual(levels(t), [4500]);
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 7000);
    assert.equal(t.s.setup.state, "Cockpit set again: nothing set\n" + kept);
    assert.doesNotMatch(t.logged.log.join("\n"), /ALT went back/);
  }
});

test("cockpit set-up: the late read again of a set-up started over with a tap, or of a flight the sim restarted, sets and tells nothing", async () => {
  // A set-up whose first read again found all as set, its late one
  // waiting: { box, t, late }, as the aircraft puts back COM2's.
  const ran = async () => {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
      caught: {},
      timers: [15000, 1000, 2000],
    };
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
    await poll(t.s);
    const first = box.caught[10000];
    delete box.caught[10000];
    first();
    await settle();
    const late = box.caught[50000];
    delete box.caught[50000];
    assert.equal(typeof late, "function");
    return { box, t, late };
  };
  const count = (t) =>
    t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  const said = "[SkyDemonConnect] cockpit set-up: not read again";

  // Started over with a tap: the set-up after sets, the one before's
  // late read again nothing.
  {
    const { t, late } = await ran();
    t.s.sendNewest();
    await settle();
    assert.equal(count(t), 2);
    const told = t.s.setupStatus.get();
    const lines = t.s.setupLines.get();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    assert.equal(count(t), 2);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(t.logged.log.includes(said + ": set up anew"));
    assert.ok(!t.logged.log.includes(said + ", the flight was left"));
  }

  // Restarted by the sim: a new flight, in which it neither sets nor
  // tells.
  {
    const { box, t, late } = await ran();
    box.route = Object.assign({}, NAV_ROUTE, { simFlight: 2 });
    assert.equal(await poll(t.s), 0);
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    assert.equal(count(t), 1);
    assert.equal(t.s.setupStatus.get(), "");
    assert.ok(t.logged.log.includes(said + ", the flight was left"));
  }
});

test("cockpit set-up: started over with a tap while a GTN still boots, its late read again sets again the frequency the GTN puts back, its own from before the first set-up", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  box.caught[10000]();
  delete box.caught[10000];
  await settle();
  delete box.caught[50000];
  const count = () => t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  // Tapped while COM2 still holds what the set-up set.
  t.s.sendNewest();
  await settle();
  assert.equal(count(), 2);
  box.caught[10000]();
  delete box.caught[10000];
  await settle();
  const late = box.caught[50000];
  delete box.caught[50000];
  assert.equal(typeof late, "function");
  // The GTN finishes booting: its own 124.850 back, set again.
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  late();
  await settle();
  assert.equal(count(), 3);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: COM2 went back to 124.850 after it was set: set again",
    ),
    t.logged.log.filter((l) => l.includes("COM2")).join("\n"),
  );

  // Changed by the pilot before the tap: what the aircraft held before
  // the first set-up is still its own, the pilot's value not.
  const box2 = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const u = cockpitSender(box2, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(u.s);
  box2.caught[10000]();
  delete box2.caught[10000];
  await settle();
  delete box2.caught[50000];
  u.values["COM ACTIVE FREQUENCY:2"] = 118.5;
  u.s.sendNewest();
  await settle();
  box2.caught[10000]();
  delete box2.caught[10000];
  await settle();
  const late2 = box2.caught[50000];
  u.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  late2();
  await settle();
  assert.equal(u.values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(u.s.setup.ownHeld.get("com2"), 124.85);
});

/**
 * A sender of NAV_ROUTE whose set-up ran as a TDS GTN 650 still booted,
 * COM2 at 124.850 before it, before, if given, done with t after the
 * set-up, its first read again done, its late one dropped:
 * { box, t, count }, count the COM2 sets.
 */
async function bootingSetup(before) {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  if (before) {
    before(t);
  }
  box.caught[10000]();
  delete box.caught[10000];
  await settle();
  delete box.caught[50000];
  const count = () => t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  return { box, t, count };
}

/**
 * Runs the late read again of box's set-up as the GTN puts back put on
 * COM2, its first read again before, if waiting.
 */
async function putBackLate(box, t, put) {
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  const late = box.caught[50000];
  delete box.caught[50000];
  assert.equal(typeof late, "function", "the late read again");
  t.values["COM ACTIVE FREQUENCY:2"] = put;
  late();
  await settle();
}

test("cockpit set-up: tapped twice, the second before the first's set-up ran, or while it read back, the late read again still knows the GTN's own", async () => {
  // Back to back.
  {
    const { box, t } = await bootingSetup();
    t.s.sendNewest();
    t.s.sendNewest();
    await settle();
    await putBackLate(box, t, 124.85);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
  // The second while the first's set-up reads back.
  {
    const { box, t } = await bootingSetup();
    box.timers = [15000, 1000];
    t.s.sendNewest();
    await settle();
    const readBack = box.caught[2000];
    assert.equal(typeof readBack, "function");
    delete box.caught[2000];
    box.timers = [15000, 1000, 2000];
    t.s.sendNewest();
    await settle();
    readBack();
    await settle();
    await putBackLate(box, t, 124.85);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
  // The second after the first's set-up ran.
  {
    const { box, t } = await bootingSetup();
    t.s.sendNewest();
    await settle();
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
    delete box.caught[50000];
    t.s.sendNewest();
    await settle();
    await putBackLate(box, t, 124.85);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
  // A new flight forgets them.
  {
    const { t } = await bootingSetup();
    t.s.sendNewest();
    await settle();
    assert.equal(t.s.setup.ownHeld.get("com2"), 124.85);
    t.s.setup.reset();
    assert.equal(t.s.setup.ownHeld.size, 0);
    assert.equal(t.s.setup.ownBack.size, 0);
  }
});

test("cockpit set-up: what the GTN put back at the first read again stays its own after a tap", async () => {
  // Another stored frequency, put back before the first read again.
  const { box, t } = await bootingSetup((u) => {
    u.values["COM ACTIVE FREQUENCY:2"] = 119.0;
  });
  // Set again by the first read again, read once more.
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  t.s.sendNewest();
  await settle();
  await putBackLate(box, t, 119.0);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
});

test("cockpit set-up: what the aircraft held before the flight's first set-up stays, through a set again of a route saved again and a tap after it", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, {
    "AUTOPILOT ALTITUDE LOCK VAR:1": 1200,
  });
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.equal(s.setup.ownHeld.get("alt"), 1200);
  s.sendNewest();
  await settle();
  assert.equal(s.setup.applied.steps.get("alt").held, 1200);
});

/**
 * Runs the late read again of box's set-up as the aircraft holds values
 * then, its first read again before, if waiting.
 */
async function lateWith(box, t, values) {
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  const late = box.caught[50000];
  delete box.caught[50000];
  assert.equal(typeof late, "function", "the late read again");
  Object.assign(t.values, values);
  late();
  await settle();
}

test("cockpit set-up: after a tap, a frequency the pilot tuned is still the pilot's to the late read again, the GTN's own still its own", async () => {
  // COM2's standby tuned by the pilot before the tap, and again after
  // it: left; COM2's active put back by the GTN: set again.
  {
    const { box, t } = await bootingSetup();
    t.values["COM STANDBY FREQUENCY:2"] = 122.0;
    t.s.sendNewest();
    await settle();
    await lateWith(box, t, {
      "COM ACTIVE FREQUENCY:2": 124.85,
      "COM STANDBY FREQUENCY:2": 122.0,
    });
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
    assert.equal(t.values["COM STANDBY FREQUENCY:2"], 122.0);
  }
  // The first late read again left the pilot's 118.000; after a tap the
  // GTN's own comes back: set again.
  {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
      caught: {},
      timers: [15000, 1000, 2000],
    };
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
    await poll(t.s);
    await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 118.0 });
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 118.0);
    t.s.sendNewest();
    await settle();
    await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 124.85 });
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
});

test("cockpit set-up: a tap while the flight's first set-up reads back keeps the aircraft's own from before it", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000],
  };
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  const readBack = box.caught[2000];
  assert.equal(typeof readBack, "function");
  delete box.caught[2000];
  box.timers = [15000, 1000, 2000];
  t.s.sendNewest();
  await settle();
  readBack();
  await settle();
  await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 124.85 });
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
});

test("cockpit set-up: a standby the aircraft put back at the first read again stays its own after a re-save and a tap", async () => {
  const { box, t } = await bootingSetup((u) => {
    u.values["NAV STANDBY FREQUENCY:1"] = 109.0;
  });
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
  box.route = Object.assign({}, NAV_ROUTE, {
    simFlight: 1,
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(t.s);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  t.s.sendNewest();
  await settle();
  await lateWith(box, t, { "NAV STANDBY FREQUENCY:1": 109.0 });
  assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
});

test("cockpit set-up: a frequency the aircraft held instead at the read back, set again, is its own to the late read again, also after a tap", async () => {
  // COM2 not taken at first, as a GTN still boots, which shows a stored
  // 119.000 at the read back, then takes it as set again.
  const run = async (tap) => {
    const ignores = ["K:COM2_RADIO_SET_HZ"];
    const box = {
      route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
      caught: {},
      timers: [15000, 1000],
    };
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 }, ignores);
    await poll(t.s);
    t.values["COM ACTIVE FREQUENCY:2"] = 119.0;
    box.caught[2000]();
    delete box.caught[2000];
    await settle();
    ignores.length = 0;
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
    assert.deepEqual(plain(t.s.setup.ownBack.get("com2")), [119.0]);
    const late = box.caught[40000];
    delete box.caught[40000];
    assert.equal(typeof late, "function", "the late read again");
    if (tap) {
      box.timers = [15000, 1000, 2000];
      t.s.sendNewest();
      await settle();
      await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 119.0 });
    } else {
      t.values["COM ACTIVE FREQUENCY:2"] = 119.0;
      late();
      await settle();
    }
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  };
  await run(false);
  await run(true);
});

test("cockpit set-up: a flight the sim restarted between taps knows its own anew, not the flight before's", async () => {
  const { box, t } = await bootingSetup();
  t.s.sendNewest();
  await settle();
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  // Restarted: the aircraft's own COM2 now 118.000.
  t.values["COM ACTIVE FREQUENCY:2"] = 118.0;
  box.route = Object.assign({}, NAV_ROUTE, { simFlight: 2 });
  await poll(t.s);
  await poll(t.s);
  await settle();
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  assert.equal(t.s.flights, 2);
  assert.equal(t.s.setup.ownHeld.get("com2"), 118.0);
  t.s.sendNewest();
  await settle();
  // Flight 1's own put back: not the aircraft's own in flight 2, left.
  await putBackLate(box, t, 124.85);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 124.85);
});

test("cockpit set-up: a value that went back as the avionics are off isn't set again without their power, and says why", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values, all } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const n = all.length;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  box.caught[10000]();
  await settle();
  assert.equal(all.length, n);
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "ALT went back to 0 after it was set, not set again: the avionics' power is off or just came",
      ),
    s.setupLines.get().join("\n"),
  );
});
