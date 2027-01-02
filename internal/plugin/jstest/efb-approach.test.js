// Unit tests of the EFB app's card of the approach loaded in the avionics: what
// it reads of what the route plugin tells, see avionics-plan.test.js, what it
// says of the CDI, and what it shows. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app, poll, ROUTE, routeSender, viewed } = require("./efb-helpers.js");

const HOLD = "80_FRANK_TAGIL.079.L.10m.400";
const ILS =
  "nf_50.0000_8.0000_ILS_110.30_IFSW_257_3.0_" + HOLD + "_EDFE_26_ILS 26";
/** ILS with another need and phase, or by GPS. */
const on = (state) => state + ILS.slice(2);
const RNAV = (state) =>
  state + "_50.0000_8.0000______" + HOLD + "_EDFE_26_RNAV GPS 26";
const VOR = (state) =>
  state + "_50.0000_8.0000_VOR_115.95_TAU_240___TAGIL__EDFE_26_VOR 26";

test("approachOf reads what the route plugin tells, and nothing odd", () => {
  const { approachOf, proceduresApart } = app();
  assert.deepEqual(plain(approachOf(ILS)), {
    needs: "n",
    phase: "f",
    at: { lat: 50, lon: 8 },
    kind: "ILS",
    freq: "110.30",
    ident: "IFSW",
    course: "257",
    path: "3.0",
    climbFt: 800,
    points: ["FRANK"],
    hold: {
      fix: "TAGIL",
      course: "079",
      turn: "L",
      leg: 1,
      unit: "m",
      ft: 4000,
    },
    airport: "EDFE",
    runway: "26",
    name: "ILS 26",
  });
  const bare = approachOf("xa_-50.0000_-8.0000___________");
  assert.deepEqual(plain(bare), {
    needs: "x",
    phase: "a",
    at: { lat: -50, lon: -8 },
    kind: "",
    freq: "",
    ident: "",
    course: "",
    path: "",
    climbFt: 0,
    points: [],
    hold: null,
    airport: "",
    runway: "",
    name: "",
  });
  assert.deepEqual(
    plain(approachOf("xa_50.0000_8.0000________TAGIL....___").hold),
    {
      fix: "TAGIL",
      course: "",
      turn: "",
      leg: 0,
      unit: "",
      ft: 0,
    },
  );
  for (const odd of [
    "",
    "xa_50.0000_8.0000_________TAGIL....___",
    "nf",
    ILS + "_",
    ILS.replace("nf", "nq"),
    ILS.replace("nf", "yf"),
    ILS.replace("50.0000", "50"),
    ILS.replace("ILS_", "TACAN_"),
    ILS.replace("110.30", "110.3"),
    ILS.replace("_257_", "_25_"),
    ILS.replace("_3.0_", "_30_"),
    ILS.replace("FRANK", "<b>"),
    ILS.replace(".L.", ".X."),
    ILS.replace("EDFE", "ED<E"),
    ILS.replace("_26_", "_6_"),
    ILS.replace("_26_", "_26<_"),
  ]) {
    assert.equal(approachOf(odd), null, odd);
  }
  // Behind the SID, the STAR and the limits, whose text is as without.
  assert.deepEqual(plain(proceduresApart("r~1_1_S__~~4a30~" + ILS)), {
    procedures: "r~1_1_S__~~4a30",
    approach: ILS,
  });
  assert.deepEqual(plain(proceduresApart("r~1_1_S__~")), {
    procedures: "r~1_1_S__~",
    approach: "",
  });
  assert.deepEqual(plain(proceduresApart("")), {
    procedures: "",
    approach: "",
  });
});

// The CDI on GPS and on each NAV radio, and those tuned.
const GPS = { "GPS DRIVES NAV1": 1, "AUTOPILOT NAV SELECTED": 1 };
const NAV = (n) => ({ "GPS DRIVES NAV1": 0, "AUTOPILOT NAV SELECTED": n });
const TUNED = (one, two) => ({
  "NAV ACTIVE FREQUENCY:1": one,
  "NAV ACTIVE FREQUENCY:2": two,
});

/**
 * What an ApproachCheck says of the CDI by values: look(text, nm, ft) looks
 * once, and gives its line, "!" before it on final, "" for nothing.
 */
function checking(values) {
  const { ApproachCheck, approachOf } = app(values);
  const check = new ApproachCheck();
  return (text, nm = 1, ft = 2000) => {
    const { cdi, warn } = check.look(approachOf(text), text, nm, ft);
    return (warn ? "!" : "") + cdi;
  };
}

test("what the CDI is on that the approach isn't flown by is said, early and on final", () => {
  for (const [name, cdi, tuned, of, early, late] of [
    [
      "GPS",
      GPS,
      TUNED(110.3, 113),
      on,
      "CDI on GPS now, LOC1 for final",
      "CDI still on GPS: switch to LOC1",
    ],
    [
      "GPS, tuned on NAV2",
      GPS,
      TUNED(113, 110.3),
      on,
      "CDI on GPS now, LOC2 for final",
      "CDI still on GPS: switch to LOC2",
    ],
    [
      "the other NAV",
      NAV(2),
      TUNED(110.3, 113),
      on,
      "CDI on NAV2 now, LOC1 for final",
      "CDI still on NAV2: switch to LOC1",
    ],
    [
      "GPS, neither tuned",
      GPS,
      TUNED(113, 0),
      on,
      "NAV1 not on 110.30 yet",
      "NAV1 isn't on 110.30",
    ],
    [
      "NAV2, neither tuned",
      NAV(2),
      TUNED(113, 110.35),
      on,
      "NAV2 not on 110.30 yet",
      "NAV2 isn't on 110.30",
    ],
    [
      "a NAV on a GPS approach",
      NAV(1),
      TUNED(110.3, 110.3),
      RNAV,
      "CDI on NAV1 now, GPS for final",
      "CDI still on NAV1: switch to GPS",
    ],
    [
      "GPS on a VOR's",
      GPS,
      TUNED(115.95, 0),
      VOR,
      "CDI on GPS now, VOR1 for final",
      "CDI still on GPS: switch to VOR1",
    ],
    ["right on NAV1", NAV(1), TUNED(110.3, 0), on, "", ""],
    ["right on NAV2", NAV(2), TUNED(110.3, 110.3), on, "", ""],
    ["right on GPS", GPS, TUNED(0, 0), RNAV, "", ""],
    // Neither known.
    ["no CDI", NAV(0), TUNED(110.3, 113), on, "", ""],
    ["another CDI", NAV(3), TUNED(113, 113), on, "", ""],
    [
      "an aircraft that doesn't tell",
      { "GPS DRIVES NAV1": undefined },
      TUNED(113, 113),
      on,
      "",
      "",
    ],
    ["NAV radios it doesn't tell of", GPS, TUNED(undefined, 0), on, "", ""],
  ]) {
    const look = checking(Object.assign({}, cdi, tuned));
    const need = of === RNAV ? "g" : "n";
    assert.equal(look(of(need + "a"), 20), early, name);
    for (const say of [early, late && "!" + late]) {
      assert.equal(look(of(need + "p")), say, name);
    }
    // On the missed approach, and where the avionics fly it by GPS whatever
    // it is: nothing.
    assert.equal(look(of(need + "m")), "", name);
    assert.equal(look(of("xp")), "", name);
  }
});

test("on final is 2 NM from its fix, and amber from the third look", () => {
  const values = Object.assign({}, GPS, TUNED(110.3, 0));
  const look = checking(values);
  const early = "CDI on GPS now, LOC1 for final";
  const late = "!CDI still on GPS: switch to LOC1";
  // Long before it, only quietly, and amber at once then.
  for (let i = 0; i < 5; i++) {
    assert.equal(look(on("nf"), 2.1), early);
  }
  assert.equal(look(on("nf"), 1.9), late);
  // Right once, before the fix: it counts anew.
  Object.assign(values, NAV(1));
  assert.equal(look(on("nf"), 1), "");
  Object.assign(values, GPS);
  assert.deepEqual(
    [1, 2, 3].map(() => look(on("nf"), 0.5)),
    [early, early, late],
  );
  // Still, past the fix, on any distance.
  assert.equal(look(on("np"), 3), late);
});

test("past the fix by a Direct-To from elsewhere, e.g. to the runway, isn't on final", () => {
  const values = Object.assign({}, GPS, TUNED(110.3, 0));
  const look = checking(values);
  for (const nm of [15, 9, 2.1, 6]) {
    assert.equal(look(on("np"), nm), "CDI on GPS now, LOC1 for final");
  }
  // By its fix, it is.
  assert.equal(look(on("np"), 2), "!CDI still on GPS: switch to LOC1");
  // Right once, far from it: as good.
  const other = checking(values);
  Object.assign(values, NAV(1));
  assert.equal(other(on("np"), 5), "");
  Object.assign(values, GPS);
  assert.equal(other(on("np"), 5), "");
});

test("once it was right past the fix, the CDI is the pilot's: nothing is said until another approach", () => {
  const values = Object.assign({}, NAV(1), TUNED(110.3, 0));
  const look = checking(values);
  assert.equal(look(on("np")), "");
  // As the avionics put it back on GPS, going around.
  Object.assign(values, GPS);
  for (let i = 0; i < 4; i++) {
    assert.equal(look(on("np")), "");
  }
  assert.equal(look(on("nm")), "");
  // The same again, from before its fix, and another one.
  assert.notEqual(look(on("na"), 10), "");
  look(on("np"));
  assert.equal(look(on("np")).charAt(0), "!");
  Object.assign(values, NAV(1));
  look(on("np"));
  Object.assign(values, GPS);
  assert.equal(look(on("np")), "");
  assert.notEqual(look(on("np").replace("26", "08")), "");
});

test("a climb of more than 300 ft on final is a go-around, whose CDI is left alone", () => {
  const look = checking(Object.assign({}, GPS, TUNED(110.3, 0)));
  const fly = (...fts) => fts.map((ft) => look(on("np"), 1, ft).charAt(0));
  assert.deepEqual(fly(2000, 1500, 1000, 1300), ["C", "C", "!", "!"]);
  assert.deepEqual(fly(1301, 1000), ["", ""]);
  // Until it is flown again.
  assert.notEqual(look(on("nf"), 5, 3000), "");
  assert.deepEqual(fly(2000, 1900), ["!", "!"]);
});

test("past its fix the aircraft is on its final to the runway until it goes around, whoever flies it by what", () => {
  // The CDI right or wrong, or the avionics flying it by GPS whatever it is.
  for (const [need, cdi] of [
    ["n", NAV(1)],
    ["n", GPS],
    ["x", GPS],
  ]) {
    const values = Object.assign({}, cdi, TUNED(110.3, 0));
    const { ApproachCheck, approachOf } = app(values);
    const check = new ApproachCheck();
    const past = (phase, nm, ft, text = on(need + phase)) =>
      check.look(approachOf(text), text, nm, ft).past;
    // To the runway from elsewhere.
    assert.equal(past("p", 6, 3000), false);
    // Before the fix, and past it on any distance.
    assert.deepEqual(
      [past("a", 9, 3000), past("f", 3, 2500), past("f", 0.1, 2000)],
      [false, false, false],
    );
    assert.deepEqual(
      [past("p", 0.1, 2000), past("p", 3, 1000), past("p", 4, 1300)],
      [true, true, true],
    );
    // Going around, and level after it, then flown again.
    assert.deepEqual(
      [past("p", 4, 1301), past("p", 4, 1000), past("m", 5, 1500)],
      [false, false, false],
    );
    assert.deepEqual(
      [past("a", 9, 3000), past("f", 1, 2000), past("p", 0.1, 2000)],
      [false, false, true],
    );
    // A circling one, to no runway.
    const circles = on(need + "p").replace("_26_ILS 26", "__ILS A");
    assert.equal(past("p", 0.1, 2000, circles), false);
  }
});

/** Near ILS's fix in the air. */
const NEAR = {
  "PLANE LATITUDE": 50,
  "PLANE LONGITUDE": 8.2,
  "PLANE ALTITUDE": 3000,
};

test("approachNow: only in the air within 30 NM, with the minimums the avionics have", () => {
  const values = Object.assign({}, NEAR, NAV(1), TUNED(110.3, 0));
  values["PLANE LONGITUDE"] = 8;
  const { ApproachCheck, approachNow } = app(values);
  const now = (text = ILS) => approachNow(text, new ApproachCheck());
  assert.equal(now().name, "ILS 26");
  assert.equal(now("odd"), null);
  assert.equal(now(""), null);
  // The avionics' own visual one has no card.
  assert.equal(now("va_50.0000_8.0000_________EDFE_26_"), null);
  for (const [value, there] of [
    [{ "SIM ON GROUND": 1 }, false],
    [{ "SIM ON GROUND": 0, "PLANE LATITUDE": 50.48 }, true],
    [{ "PLANE LATITUDE": 50.52 }, false],
    // Where the sim has the aircraft while it loads.
    [{ "PLANE LATITUDE": 0, "PLANE LONGITUDE": 0 }, false],
    [NEAR, true],
  ]) {
    Object.assign(values, value);
    assert.equal(now() !== null, there, JSON.stringify(value));
  }
  // Landed, it says no more after a touch-and-go, until it is before final.
  Object.assign(values, GPS);
  const check = new ApproachCheck();
  const cdi = (phase) => approachNow(on("n" + phase), check).cdi;
  assert.notEqual(cdi("p"), "");
  values["SIM ON GROUND"] = 1;
  assert.equal(approachNow(ILS, check), null);
  values["SIM ON GROUND"] = 0;
  assert.equal(cdi("p"), "");
  assert.notEqual(cdi("a"), "");
  const past = () => approachNow(on("np"), check).past;
  values["PLANE LONGITUDE"] = 8;
  assert.equal(past(), true);
  values["SIM ON GROUND"] = 1;
  approachNow(on("np"), check);
  values["SIM ON GROUND"] = 0;
  assert.equal(past(), false);
  for (const [mode, baro, radio, want] of [
    [0, 640, 200, null],
    [1, 640, 200, { name: "Baro minimum", ft: 640 }],
    [1, 0, 200, null],
    [2, 640, 200, { name: "Radio minimum", ft: 200 }],
    [2, 640, 0, null],
    [3, 640, 200, null],
  ]) {
    Object.assign(values, {
      "L:WT_MINIMUMS_MODE": mode,
      "DECISION ALTITUDE MSL": baro,
      "DECISION HEIGHT": radio,
    });
    assert.deepEqual(plain(now().minimum), want, [mode, baro, radio].join());
  }
});

/** html as text, its elements apart. */
const textOf = (html) =>
  html
    .replace(/<[^>]*>/g, "|")
    .replace(/&nbsp;| /g, " ")
    .replace(/\s*\|[|\s]*/g, "|")
    .replace(/^\||\|$/g, "");

test("approachHtml: its name, its button, its figures and its missed approach, only what is known", () => {
  const { approachOf, approachHtml } = app();
  const html = (text, more, tuned = null, room = null) =>
    approachHtml(
      Object.assign(
        approachOf(text),
        { cdi: "", warn: false, minimum: null },
        more,
      ),
      tuned,
      room,
    );
  assert.equal(approachHtml(null, null, null), "");
  assert.equal(
    textOf(html(ILS, { minimum: { name: "Baro minimum", ft: 1640 } })),
    "ILS 26|EDFE|110.30 IFSW|Course|257°M|Glidepath|3.0°" +
      "|Baro minimum|1,640 ft|Missed approach|Climb to|800 ft|·|FRANK|·" +
      "|hold at|TAGIL|4,000 ft|inbound 079°M|·|left turns, 1 min",
  );
  assert.match(html(ILS), /data-tune="nav 110\.30"/);
  const said = html(
    ILS,
    { cdi: "CDI still on GPS: switch to LOC1", warn: true },
    { of: "nav 110.30", text: "NAV1 standby 110.30", warn: false },
  );
  assert.match(said, /sdc-alert sdc-warn/);
  assert.match(
    textOf(said),
    /IFSW\|STBY 1\|CDI still on GPS: switch to LOC1\|Course/,
  );
  assert.match(html(ILS, { cdi: "early" }), /sdc-dim"><div class="sdc-item">/);
  // No station: no button, course nor glidepath.
  assert.equal(
    textOf(html(RNAV("ga").replace(HOLD, "_FRANK_TAGIL.360.R.40n."))),
    "RNAV GPS 26|EDFE|Minimums|Not set|Missed approach|FRANK|·|hold at|TAGIL" +
      "|inbound 360°M|·|right turns, 4 NM",
  );
  assert.equal(
    textOf(html(RNAV("ga").replace(HOLD, "__TAGIL...."))),
    "RNAV GPS 26|EDFE|Minimums|Not set|Missed approach|Hold at|TAGIL",
  );
  assert.equal(
    textOf(html(ILS.replace("ILS_", "BC_").replace(HOLD, "__"))),
    "ILS 26|EDFE|110.30 IFSW|Front course|257°M|Glidepath|3.0°" +
      "|Minimums|Not set",
  );
  assert.equal(
    textOf(html("xa_50.0000_8.0000___________")).split("|")[0],
    "Approach",
  );
  // The name, by the avionics, is escaped.
  assert.match(html(ILS + "<b>"), /ILS 26&lt;b&gt;/);

  // The hold is drawn north up, its fix where the inbound leg ends.
  const room = { w: 400, font: 24, scale: 1 };
  assert.match(
    html(ILS, {}, null, room),
    /<svg[^>]* aria-label="Hold at TAGIL"/,
  );
  const fixAt = (hold) => {
    const [, x, y] =
      /<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(
        html(ILS.replace(".079.L.", hold), {}, null, room),
      ) || [];
    return [Number(x), Number(y)];
  };
  // Of a side of 84: inbound north, turning right, at the top left.
  assert.deepEqual(fixAt(".360.R."), [28, 20]);
  assert.deepEqual(fixAt(".360.L."), [56, 20]);
  assert.deepEqual(fixAt(".090.R."), [64, 28]);
  assert.deepEqual(fixAt(".180.L."), [28, 64]);
  for (const unknown of ["..L.", ".079.."]) {
    assert.doesNotMatch(
      html(ILS.replace(".079.L.", unknown), {}, null, room),
      /<svg/,
    );
  }
});

test("Sender: the approach told is shown as it comes near, with a route and without, and gone with the flight", async () => {
  const told = Object.assign({}, ROUTE, {
    avionicsProcedures: "~~~~" + ILS,
  });
  const box = { route: told, g1000: true, timers: [15000] };
  const { s, values } = routeSender(box);
  await poll(s);
  s.tick();
  assert.equal(s.approach.get(), null);
  Object.assign(values, NEAR, { "SIM ON GROUND": 0 });
  s.tick();
  assert.equal(s.approach.get().name, "ILS 26");
  // The pilot log's text goes without it.
  assert.equal(s.procedures.get(), "~~~");
  // The same again is no change.
  const shown = s.approach.get();
  s.tick();
  assert.equal(s.approach.get(), shown);
  box.route = Object.assign({}, ROUTE);
  await poll(s);
  s.tick();
  assert.equal(s.approach.get(), null);
  // One that fails to be read is logged once and ends nothing else.
  box.route = told;
  await poll(s);
  s.approachCheck.look = () => {
    throw new Error("odd");
  };
  s.tick();
  s.tick();
  assert.equal(s.approach.get(), null);
  assert.notEqual(s.live.get(), null);
  delete s.approachCheck.look;
  s.tick();
  assert.notEqual(s.approach.get(), null);
  s.leaveFlight();
  assert.equal(s.approach.get(), null);
});

test("view: the approach's card, its button, and nothing made anew under the finger", () => {
  const { sender, r, timers, values } = viewed(
    Object.assign({}, NEAR, GPS, TUNED(113, 0)),
  );
  const card = () => r.approachCard.instance;
  const html = () => card().innerHTML;
  assert.equal(html(), "");
  sender.lookAtApproach(ILS);
  assert.match(html(), /NAV1 not on 110\.30 yet/);
  const tapped = [];
  sender.tuner.tune = (of) => tapped.push(of);
  r.root.instance.listeners.click({
    target: { getAttribute: (n) => (n === "data-tune" ? "nav 110.30" : null) },
  });
  assert.deepEqual(tapped, ["nav 110.30"]);
  sender.tuned.set({
    of: "nav 110.30",
    text: "NAV1 standby 110.30",
    warn: false,
  });
  assert.match(html(), />STBY\s1</);
  // While the finger is down, it stays.
  const was = html();
  r.root.instance.listeners.mousedown();
  Object.assign(values, NAV(1), TUNED(110.3, 0));
  sender.lookAtApproach(ILS);
  assert.equal(html(), was);
  r.root.instance.listeners.mouseup();
  timers.at(-1)[0]();
  assert.doesNotMatch(html(), /not on 110\.30/);
  sender.lookAtApproach("");
  assert.equal(html(), "");
});

test("view: without an approach told the ILS shows, and never beside one the avionics tell of", () => {
  const { sender, r } = viewed(Object.assign({}, NEAR, GPS, TUNED(113, 0)));
  const html = () => r.approachCard.instance.innerHTML;
  const { approachOf } = app();
  const alone = { ...approachOf(ILS), name: "ILS 08", freq: "111.50" };
  sender.fieldLooks.ils = () => ({ ...alone, cdi: "", down: null });
  sender.lookAtApproach("");
  assert.match(html(), /ILS\s08.*111\.50/);
  sender.lookAtApproach(ILS);
  assert.match(html(), /ILS\s26/);
  // Nor beside a visual one.
  sender.lookAtApproach(ILS.replace("n", "v"));
  assert.equal(html(), "");
  // A failure is no approach, and ends nothing.
  sender.fieldLooks.ils = () => {
    throw new Error("odd");
  };
  sender.lookAtApproach("");
  assert.equal(html(), "");
});
