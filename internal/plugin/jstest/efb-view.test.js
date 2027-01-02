// Unit tests of the EFB app's page: the HTML of its parts, e.g. the pilot
// log, the live and the status line, and the view that shows them in
// their order and width. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  plain,
  sdcList,
  sdcAlert,
  sdcFreq,
  sdcFlat,
  sdcItem,
  settle,
  quietConsole,
} = require("./load.js");
const {
  FLOWN,
  landedLines,
  nextHtml,
  pageState,
  app,
  C172,
  LBS,
  talking,
  response,
  LiveSubject,
  FSComponent,
  ROUTE,
  routeSender,
  poll,
  pollGone,
  viewed,
  routeDetails,
} = require("./efb-helpers.js");
const {
  NAV_ROUTE,
  NAV_FACILITIES,
  cockpitSender,
} = require("./efb-cockpit-helpers.js");

test("routeHtml: the pilot log as planned, and in flight with the times and fuel estimated", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 5500, flightLevel: true },
      { lat: 0, lon: 2, levelFt: 4500 },
    ],
    loads: [{ name: "Fuel", fuel: true, amount: 60 }],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const d = { route, legs: legsOf(route, [null, null, null]) };
  const live = {
    routeId: "r",
    legIndex: 2,
    lbsPerGallon: 6,
    at: [null, null, { ete: 600, eta: 3600, fuel: 10 }],
    passed: [null, 3000, null],
  };
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  const dim = (v) => '<span class="sdc-dim">' + v + "</span>";
  // The two lines of the headings of the last two columns.
  const headings = (html) =>
    ["over", "fuel"].map((c) =>
      new RegExp('<td class="sdc-' + c + '">(.*?)</td>')
        .exec(html)[1]
        .replace(/<div[^>]*>/, "|")
        .replace(/<[^>]*>/g, ""),
    );
  // Before the flight: after how long over each point, and the fuel left.
  const before = routeHtml(d, null);
  for (const text of [
    "<td></td><td></td><td></td><td></td><td>60.0</td></tr>",
    "<td>FL55</td><td>090</td><td>60</td><td>+30 min</td><td>45.0</td></tr>",
    "<td>4,500</td><td>090</td><td>60</td><td>+1 h 00</td><td>30.0</td></tr>",
    '<tr class="sdc-total"><td colspan="6">' +
      sdcList("Total 120 NM", "1 h 00 min", "30.0 L") +
      "</td></tr>",
  ]) {
    assert.ok(before.includes(text), text + " in " + before);
  }
  assert.doesNotMatch(before, /sdc-passed|sdc-active/);
  // In flight: the ATA of one passed; ahead the ETA, how long to go, and
  // the fuel estimated above the planned.
  const html = routeHtml(d, live, null, null, true);
  for (const text of [
    '<tr class="sdc-leg sdc-passed" data-point="1">',
    "<td>60</td><td>00:50Z</td><td>" + dim("45.0") + "</td></tr>",
    '<tr class="sdc-leg sdc-active" data-point="2">',
    "<td>60</td><td>01:00Z" +
      sub("10:00 min") +
      "</td><td>37.9" +
      sub(dim("30.0")) +
      "</td></tr>",
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
  assert.deepEqual(headings(html), ["Over|To go", "Fuel (L)|Est/plan"]);
  // Landed at the destination, which its last leg stays flown to: the log
  // to read, nothing in it dimmed nor marked, and named by what it has.
  // Also where a later start has the points passed to fold: no way ahead.
  for (const unfolded of [null, false, true]) {
    const landed = routeHtml(
      d,
      Object.assign({}, live, { at: [], passed: [0, 3000, 3700] }),
      null,
      null,
      unfolded,
    );
    assert.doesNotMatch(landed, /sdc-passed|sdc-active|sdc-behind/);
    assert.ok(landed.includes("<td>01:01Z</td><td>30.0</td>"), landed);
    assert.deepEqual(headings(landed), ["Over", "Fuel (L)|Plan"]);
  }
  // Taxiing out, too slow for a time to go or an estimate: as planned.
  const taxi = routeHtml(
    d,
    Object.assign({}, live, {
      legIndex: 1,
      at: [null, 1, 2].map((v) => v && { ete: null, eta: null, fuel: null }),
      passed: [null, null, null],
    }),
    null,
    null,
    false,
  );
  assert.ok(taxi.includes("<td>+30 min</td><td>45.0</td>"), taxi);
  assert.deepEqual(headings(taxi), ["Over", "Fuel (L)|Plan"]);
  assert.match(taxi, /sdc-active" data-point="1"/);
  // The times there without the fuel's flow, e.g. a glider's.
  const glider = routeHtml(
    d,
    Object.assign({}, live, {
      at: [null, null, { ete: 600, eta: 3600, fuel: null }],
    }),
  );
  assert.deepEqual(headings(glider), ["Over|To go", "Fuel (L)|Plan"]);
  assert.ok(glider.includes("</td><td>30.0</td>"), glider);
  // A live log of another route isn't shown on this one's legs.
  live.routeId = "other";
  assert.equal(routeHtml(d, live), before);
});

test("routeHtml: the points passed as one row, from two on, a tap adding them", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "L",
    points: [0, 1, 2, 3, 4].map((lon) => ({ lat: 0, lon })),
  };
  const d = {
    route,
    legs: legsOf(route, Array(5).fill(null), ["A", "B", "<C>", "D", "E"]),
  };
  const live = (legIndex, more) =>
    Object.assign(
      {
        routeId: "r",
        legIndex,
        lbsPerGallon: 6,
        at: [0, 1, 2, 3, 4].map((i) =>
          i < legIndex ? null : { nm: 60, ete: 600, eta: 3600, fuel: 10 },
        ),
        passed: [0, 1, 2, 3, 4].map((i) => (i < legIndex ? 3000 : null)),
      },
      more,
    );
  // The row of those passed, or null, then the points that show.
  const rows = (html) => {
    const behind = /<tr class="sdc-behind".*?<\/tr>/.exec(html);
    return [
      behind && behind[0].replace(/<[^>]*>/g, ""),
      [...html.matchAll(/ data-point="(\d)"/g)].map((m) => Number(m[1])),
    ];
  };
  const all = [0, 1, 2, 3, 4];
  // None for one alone, nor where they aren't to fold, as before the
  // flight and once it is over.
  assert.deepEqual(rows(routeHtml(d, live(1), null, null, false)), [null, all]);
  assert.deepEqual(rows(routeHtml(d, live(3))), [null, all]);
  assert.deepEqual(rows(routeHtml(d, null, null, null, false)), [null, all]);
  const closed = routeHtml(d, live(3), null, null, false);
  assert.deepEqual(rows(closed), ["3 points passed, &lt;C&gt; 00:50Z", [3, 4]]);
  assert.match(
    closed,
    /<tr class="sdc-behind" data-passed="3"><td colspan="6"><div class="sdc-fold"><div class="sdc-grow">/,
  );
  // One the aircraft didn't come near has no time.
  assert.equal(
    rows(routeHtml(d, live(3, { passed: [3000, 3000] }), null, null, false))[0],
    "3 points passed, &lt;C&gt;",
  );
  // Opened with a tap: all of them, below it.
  const open = routeHtml(d, live(3), null, null, true);
  assert.deepEqual(rows(open), ["3 points passed, &lt;C&gt; 00:50Z", all]);
  assert.match(open, /<div class="sdc-fold open">/);
  // While the details of a passed point show, it and those after it stay.
  assert.deepEqual(rows(routeHtml(d, live(3), 2, null, false)), [
    "2 points passed, B 00:50Z",
    [2, 3, 4],
  ]);
  assert.deepEqual(rows(routeHtml(d, live(3), 1, null, false)), [null, all]);
  assert.deepEqual(rows(routeHtml(d, live(3), 1, null, true))[1], all);
  // One ahead changes nothing.
  assert.deepEqual(rows(routeHtml(d, live(3), 4, null, false))[1], [3, 4]);
  // The log of a route just flown has no way ahead: as it was flown.
  assert.deepEqual(rows(routeHtml(d, live(4, { at: [] }), null, null, false)), [
    null,
    all,
  ]);
});

test("the fuel left at the destination: too little below 30 minutes at the planned cruise burn, worse without usable fuel", () => {
  const { lowFuel } = app();
  // 10 L unusable, 24 L/h in cruise: amber below 22 L, by the route's
  // level.
  const route = {
    fuelUnit: "L",
    levelFt: 5000,
    points: [],
    profile: { fuelUnusable: 10 },
    performance: {
      entries: [
        { levelFt: 0, kt: 100, burn: 40 },
        { levelFt: 5000, kt: 100, burn: 24 },
      ],
    },
  };
  for (const [left, more, want] of [
    [22.1, 0, ""],
    [21.9, 0, "sdc-warn"],
    [10.1, 0, "sdc-warn"],
    [10, 0, "sdc-low"],
    [-1, 0, "sdc-low"],
    // 2 minutes more are 0.8 L.
    [22.9, 2, ""],
    [22.7, 2, "sdc-warn"],
    [10.9, 2, "sdc-warn"],
    [10.7, 2, "sdc-low"],
  ]) {
    assert.equal(lowFuel(left, route, more), want, left + " " + more);
  }
  // Without a planned burn.
  for (const performance of [undefined, { entries: [] }]) {
    const r = Object.assign({}, route, { performance });
    assert.equal(lowFuel(5, r), "");
  }
  // In the unit the route shows fuel in: 22 L are 5.81 gal.
  const gal = Object.assign({}, route, { fuelShown: "USG" });
  assert.equal(lowFuel(5.82, gal), "");
  assert.equal(lowFuel(5.8, gal), "sdc-warn");
  // The aircraft's own reserve, never less than 30 minutes: 24 L/h are
  // 0.4 L a minute.
  for (const [reserveMin, least] of [
    [undefined, 22],
    [NaN, 22],
    [0, 22],
    [20, 22],
    [45, 28],
    [44.6, 28],
    [90, 46],
  ]) {
    const own = Object.assign({}, route, {
      profile: { fuelUnusable: 10, reserveMin },
    });
    assert.equal(lowFuel(least + 0.1, own), "", "over " + reserveMin);
    assert.equal(lowFuel(least - 0.1, own), "sdc-warn", "below " + reserveMin);
    assert.equal(lowFuel(10, own), "sdc-low", "none at " + reserveMin);
  }
  // The new fuel system's total has no unusable fuel: amber below 12 L.
  const modular = app({ "NEW FUEL SYSTEM": 1 });
  for (const [left, want] of [
    [12.1, ""],
    [11.9, "sdc-warn"],
    [0.1, "sdc-warn"],
    [0, "sdc-low"],
  ]) {
    assert.equal(modular.lowFuel(left, route), want, "modular " + left);
  }
});

test("the fuel left at the destination: what is too little in its colour and said in words, there alone", () => {
  const scope = app();
  const { routeHtml, legsOf } = scope;
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
      { lat: 0, lon: 2 },
    ],
  };
  const d = { route, legs: legsOf(route, [null, null, null]) };
  const LITRES = 3.785411784;
  // The class of the card's amount, what the status line says of it, as its
  // mark and its words, and the classes of the log's estimates, the next
  // point's and the destination's.
  const of = (litres, low) => {
    const live = {
      routeId: "r",
      legIndex: 1,
      low,
      flow: 8,
      lbsPerGallon: 6,
      at: [
        null,
        { nm: 60, ete: 600, eta: 3600, fuel: litres / LITRES },
        { nm: 120, ete: 1200, eta: 4200, fuel: litres / LITRES },
      ],
      passed: [3000, null, null],
      heading: null,
    };
    const card = nextHtml(scope, d, live);
    // Said once: not in the card too.
    assert.doesNotMatch(card, /sdc-alert/);
    const said = scope.fuelAlert(d, live);
    const amount = /(?:<span class="(sdc-\w+)">)?[-\d.]+ L left/.exec(card);
    return [
      amount[1] || "",
      said ? said.mark + ": " + said.text : "",
      [
        ...routeHtml(d, live).matchAll(
          /<td>(?:<span class="(sdc-(?:low|warn))">)?[-\d.]+(?:<\/span>)?<\/td><\/tr>/g,
        ),
      ].map((m) => m[1] || ""),
    ];
  };
  assert.deepEqual(of(5, ""), ["", "", ["", ""]]);
  assert.deepEqual(of(21.9, "sdc-warn"), [
    "sdc-warn",
    "warn: Less than 30 min of usable fuel left at N0000.0 E00200.0",
    ["", "sdc-warn"],
  ]);
  // By the aircraft's own reserve, where that is more.
  for (const [reserveMin, said] of [
    [45, 45],
    [20, 30],
  ]) {
    Object.assign(route, { profile: { reserveMin } });
    assert.equal(
      of(21.9, "sdc-warn")[1],
      "warn: Less than " +
        said +
        " min of usable fuel left at N0000.0 E00200.0",
    );
  }
  assert.deepEqual(of(9.9, "sdc-low"), [
    "sdc-low",
    "bad: No usable fuel left at N0000.0 E00200.0",
    ["", "sdc-low"],
  ]);
  // Below 0 it is red as ever.
  assert.deepEqual(of(-1, ""), ["sdc-low", "", ["sdc-low", "sdc-low"]]);
  assert.equal(of(-1, "sdc-warn")[0], "sdc-low");
});

test("aboutHtml and profileHtml: which route of its file's several, the aircraft and the rules, and the performance", () => {
  const { aboutHtml, profileHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test <A>",
    fuelUnit: "L",
    vfr: true,
    aircraft: { name: "DA40", registration: "D-EXXX" },
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
  };
  const about = (r) => aboutHtml({ route: r, legs: legsOf(r, [null, null]) });
  assert.equal(
    about(Object.assign({ routeNumber: 2, routeCount: 3 }, route)),
    sdcList("Route 2 of 3", "DA40 D-EXXX", "VFR"),
  );
  assert.equal(
    about(
      Object.assign({ routeNumber: 2, routeCount: 3, picked: true }, route),
    ),
    sdcList("Route 2 of 3, picked by you", "DA40 D-EXXX", "VFR"),
  );
  // One alone, or from an older SkyDemonConnect, says nothing of it.
  for (const r of [
    Object.assign({ routeNumber: 1, routeCount: 1 }, route),
    route,
    Object.assign({ routeNumber: "2", routeCount: 3 }, route),
  ]) {
    assert.equal(about(r), sdcList("DA40 D-EXXX", "VFR"));
  }
  // Escaped.
  const perf = Object.assign({}, route, {
    vfr: false,
    aircraft: { name: "<b>" },
    performance: { cruise: "<i>", climbFpm: 700, entries: [] },
  });
  assert.equal(about(perf), sdcList("&lt;b&gt;", "IFR"));
  // What SkyDemon lacks for a climb or a descent to count in the plan.
  for (const [figures, want] of [
    [{}, "Climb 700 fpm, not counted without a speed and a burn"],
    [{ climbKias: 76 }, "Climb 700 fpm at 76 KIAS, not counted without a burn"],
    [
      { climbBurn: 30 },
      /^Climb 700 fpm, 30.0 L\/h .*, not counted without a speed$/,
    ],
    [{ climbKias: 76, climbBurnCeiling: 30 }, "Climb 700 fpm at 76 KIAS"],
    [
      { climbKias: 76, climbBurn: 30 },
      /^Climb 700 fpm at 76 KIAS, 30.0 L\/h \([^,]*$/,
    ],
    [
      { climbFpm: 0, descentFpm: 500 },
      "Descent 500 fpm, not counted without a speed and a burn",
    ],
    [
      { climbFpm: 0, descentFpm: 500, descentKias: 90, descentBurn: 20 },
      /^Descent 500 fpm at 90 KIAS, 20.0 L\/h \([^,]*$/,
    ],
  ]) {
    const performance = Object.assign({}, perf.performance, figures);
    const html = profileHtml(Object.assign({}, perf, { performance }));
    const [, line] = /^<div class="sdc-dim">([^<]*)<\/div>$/.exec(html);
    if (typeof want === "string") {
      assert.equal(line, want);
    } else {
      assert.match(line, want);
    }
  }
});

test("planHtml: the route's name, its ends and their places, its distance, time and level", () => {
  const { planHtml, legsOf, proceduresOf } = app();
  const route = {
    id: "r",
    name: "Test <A>",
    fuelUnit: "L",
    levelFt: 5500,
    flightLevel: true,
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 0.5 },
      { lat: 0, lon: 1 },
    ],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const page = (r, names, told = "") => {
    const legs = legsOf(r, [null, null, null], ["AD<1>", "VRP01", "AD02"]);
    if (names) {
      legs.fromName = names[0];
      legs.legs[legs.legs.length - 1].toName = names[1];
    }
    return planHtml({ route: r, legs }, proceduresOf(told));
  };
  const label = (...parts) =>
    '<div class="sdc-label">' + sdcList(...parts) + "</div>";
  const figure = (name, value) =>
    '<div class="sdc-figure"><div class="sdc-label">' +
    name +
    '</div><div class="sdc-value">' +
    value +
    "</div></div>";
  const name = '<div class="sdc-big">Test &lt;A&gt;</div>';
  assert.equal(
    page(route),
    name +
      label("AD&lt;1&gt; → AD02") +
      '<div class="sdc-figures">' +
      figure("Distance", "60 NM") +
      figure("Time", "30 min") +
      figure("Altitude", "FL55") +
      "</div>",
  );
  // Of feet; without a level or a performance, those left out.
  assert.ok(
    page(Object.assign({}, route, { flightLevel: false })).includes(
      figure("Altitude", "5,500 ft"),
    ),
  );
  // Those of its legs, where they change on the way, up or down.
  const levels = (...legs) =>
    page(
      Object.assign({}, route, {
        points: route.points.map((p, i) =>
          i > 0 ? Object.assign({}, p, legs[i - 1]) : p,
        ),
      }),
    );
  const fl80 = { levelFt: 8000, flightLevel: true };
  const ft4500 = { levelFt: 4500, flightLevel: false };
  assert.ok(
    levels({ levelFt: 6000, flightLevel: true }, fl80).includes(
      figure("Altitude", "FL60 to FL80"),
    ),
  );
  assert.ok(
    levels(fl80, ft4500).includes(figure("Altitude", "4,500 ft to FL80")),
  );
  assert.ok(levels(ft4500, ft4500).includes(figure("Altitude", "4,500 ft")));
  assert.equal(
    page(Object.assign({}, route, { levelFt: 0, performance: null })),
    name +
      label("AD&lt;1&gt; → AD02") +
      '<div class="sdc-figures">' +
      figure("Distance", "60 NM") +
      "</div>",
  );
  // The places of both ends, escaped, or none.
  assert.ok(
    page(route, ["Ost <1>", "West"]).includes(
      label("AD&lt;1&gt; → AD02", "Ost &lt;1&gt; to West"),
    ),
  );
  assert.doesNotMatch(page(route, ["Ost", ""]), /Ost/);
  // Where MSFS has no airfield, last, in amber.
  assert.equal(
    page(Object.assign({}, route, { noAirfield: "MSFS has <none>" })),
    page(route) + sdcAlert("MSFS has &lt;none&gt;"),
  );
  // The SID and the STAR SimBrief planned below its figures, a line each,
  // with what is known of them, escaped; of one of them alone, the other's
  // runway too, and without both nothing. No line breaks between its points.
  const line = (...parts) =>
    '<div class="sdc-alternate">' + sdcList(...parts) + "</div>";
  const named = (kind, name) =>
    `<span class="sdc-kind">${kind}</span> <span class="sdc-name">${name}</span>`;
  for (const [procedures, ...want] of [
    [
      {
        sid: "ABCDE3N",
        sidVia: "FGHIJ",
        sidTo: "ABCDE",
        runway: "26R",
        star: "UVWXY2B",
        via: "UVWXY",
        starTo: "KLMNO",
        arrivalRunway: "08L",
      },
      line(
        named("SID", "ABCDE3N") + " via\u00a0FGHIJ\u00a0to\u00a0ABCDE",
        "runway 26R",
      ),
      line(
        named("STAR", "UVWXY2B") + " via\u00a0UVWXY\u00a0to\u00a0KLMNO",
        "runway 08L",
      ),
    ],
    // Of a plan an earlier version imported.
    [
      { sid: "ABCDE3N", runway: "26R", star: "UVWXY2B", via: "UVWXY" },
      line(named("SID", "ABCDE3N"), "runway 26R"),
      line(named("STAR", "UVWXY2B") + " via\u00a0UVWXY"),
    ],
    // Where it starts isn't clear.
    [
      { sid: "ABCDE3N", sidTo: "<T>" },
      line(named("SID", "ABCDE3N") + " to\u00a0&lt;T&gt;"),
    ],
    [
      { sid: "<S>", runway: "<R>", arrivalRunway: "08L" },
      line(named("SID", "&lt;S&gt;"), "runway &lt;R&gt;"),
      line("Arrival runway 08L"),
    ],
    [
      { runway: "<D>", star: "<S>", via: "<V>", arrivalRunway: "<R>" },
      line("Departure runway &lt;D&gt;"),
      line(
        named("STAR", "&lt;S&gt;") + " via\u00a0&lt;V&gt;",
        "runway &lt;R&gt;",
      ),
    ],
    [{ sid: "ABCDE3N" }, line(named("SID", "ABCDE3N"))],
    [{ star: "UVWXY2B" }, line(named("STAR", "UVWXY2B"))],
    [{ sid: "ABCDE3N", via: "UVWXY" }, line(named("SID", "ABCDE3N"))],
    [{ runway: "26R", via: "UVWXY", arrivalRunway: "08L" }],
    [{}],
  ]) {
    assert.equal(
      page(Object.assign({}, route, { procedures })),
      page(route) +
        (want.length > 0
          ? '<div><div class="sdc-label">SimBrief planned</div>' +
            want.join("") +
            "</div>"
          : ""),
    );
  }
  // Below each what the avionics have of it, once they tell its name: that it
  // is the same, by names SimBrief and the sim shorten otherwise, and what of
  // it they lack, else what it is.
  const planned = {
    sid: "LAVAA5",
    sidVia: "AAAAA",
    sidTo: "BBBBB",
    runway: "8R",
    star: "COLAX1A",
    via: "SEA",
    arrivalRunway: "16L",
  };
  const avionics = (told, procedures = planned) => {
    const html = page(
      Object.assign({}, route, { id: "r", procedures }),
      undefined,
      told,
    );
    assert.doesNotMatch(html, /sdc-warn|sdc-low/);
    return (
      html.match(/<div class="sdc-loaded">.*?<\/div><\/div><\/div>/g) || []
    )
      .map((line) => line.replace(/<[^>]*>/g, "").replace(/\u00a0/g, " "))
      .join("; ");
  };
  for (const [told, want] of [
    ["", ""],
    ["r~1_2_LAVAA5_BBBBB_08R~", "Avionics: the same"],
    [
      "r~1_2_LAVAA5_BBBBB_08R~3_4_COLA1A_SEA_16L",
      "Avionics: the same; Avionics: the same",
    ],
    ["r~~3_4_COLAX1A_SEA_16R", "Avionics: STAR COLAX1A via SEA · runway 16R"],
    ["r~~3_4_COLA1B_SEA_16L", "Avionics: STAR COLA1B via SEA · runway 16L"],
    ["r~~3_4_COLA2A_SEA_16L", "Avionics: STAR COLA2A via SEA · runway 16L"],
    ["r~~3_4_COLAX1A__16L", "Avionics: the same, no transition"],
    ["r~~3_4_COLAX1A_SEA_", "Avionics: the same, no runway"],
    ["r~1_2_LAVAA5__~", "Avionics: the same, no transition, runway"],
    ["r~1_2_LAVAA6_BBBBB_08R~", "Avionics: SID LAVAA6 to BBBBB · runway 08R"],
    ["r~1_2_LAVAA5_BBBBB_08L~", "Avionics: SID LAVAA5 to BBBBB · runway 08L"],
    ["r~1_2_LAVAA5_XX148_08R~", "Avionics: SID LAVAA5 to XX148 · runway 08R"],
    ["r~1_2_<S>__~", "Avionics: SID &lt;S&gt;"],
    // Not named yet, and of another route.
    ["r~1_2___08R~", ""],
    ["x~1_2_LAVAA5_BBBBB_08R~", ""],
  ]) {
    assert.equal(avionics(told), want, told);
  }
  // Of a plan that names the SID alone, the runway alone, and none.
  const told = "r~1_2_LAVAA5_BBBBB_08R~3_4_COLA1A_SEA_16L";
  assert.equal(avionics(told, { sid: "lavaa5" }), "Avionics: the same");
  assert.equal(
    avionics(told, { runway: "08R", star: "COLA1A" }),
    "Avionics: SID LAVAA5 to BBBBB · runway 08R; Avionics: the same",
  );
  assert.equal(avionics(told, {}), "");
  assert.equal(avionics(told, null), "");
  // Above the alternate.
  assert.match(
    page(
      Object.assign({}, route, {
        procedures: { star: "UVWXY2B" },
        alternate: { code: "AD03", lat: 0, lon: 2, levelFt: 0 },
      }),
    ),
    />STAR<.*UVWXY2B.*Alternate AD03/,
  );
  // That it was saved over a SimBrief plan by the route, above its figures.
  assert.equal(
    page(Object.assign({}, route, { savedOver: "SkyDemon saved <it>" })),
    page(route).replace(
      '<div class="sdc-figures">',
      sdcAlert("SkyDemon saved &lt;it&gt;") + "$&",
    ),
  );
});

// The alternate's line of html and those after it in its card, as text, ""
// without one, with what is in a colour after its class.
const alternateText = (html) =>
  html
    .split('<div class="sdc-alternate">')
    .slice(1)
    .join()
    .replace(/<span class="(sdc-low|sdc-warn)">(.*?)<\/span>/g, "$1($2)")
    .replace(/<[^>]*>/g, "|")
    .replace(/\|+( · )\|+/g, "$1")
    .replace(/\|+/g, "|")
    .replace(/^\||\|$/g, "");

test("planHtml: the alternate, how far it is from the destination and the fuel planned to be left there", () => {
  // 60 NM in 30 min, 15 L of 60, then 30 NM on.
  const plan = (alternate, more, values) => {
    const { planHtml, legsOf } = app(values);
    const route = Object.assign(
      {
        id: "r",
        name: "Test",
        fuelUnit: "L",
        levelFt: 5500,
        points: [
          { lat: 0, lon: 0 },
          { lat: 0, lon: 1, levelFt: 5500 },
        ],
        loads: [{ name: "Fuel", fuel: true, amount: 60 }],
        performance: {
          trueAirspeed: true,
          entries: [
            { levelFt: 3000, kt: 120, burn: 24 },
            { levelFt: 5500, kt: 120, burn: 30 },
          ],
        },
        alternate,
      },
      more,
    );
    const legs = legsOf(route, [null, null], ["AD01", "AD02"]);
    return alternateText(planHtml({ route, legs }));
  };
  const at = { code: "AD03", lat: 0, lon: 1.5, levelFt: 5500 };
  const fuel = (amount) => ({ loads: [{ fuel: true, amount }] });
  assert.equal(plan(at), "Alternate AD03 · 30 NM on · 37.5 L left there");
  // By its own level, else the route's.
  const lower = Object.assign({}, at, { levelFt: 3000 });
  assert.equal(plan(lower), "Alternate AD03 · 30 NM on · 39.0 L left there");
  const none = Object.assign({}, at, { levelFt: 0 });
  assert.equal(plan(none), "Alternate AD03 · 30 NM on · 37.5 L left there");
  // Also where only its legs have one.
  assert.equal(
    plan(none, { levelFt: 0 }),
    "Alternate AD03 · 30 NM on · 37.5 L left there",
  );
  // A profile's indicated airspeed made true there, 133 kt.
  const entries = [{ levelFt: 0, kt: 120, burn: 30 }];
  assert.equal(
    plan(at, { performance: { trueAirspeed: false, entries } }),
    "Alternate AD03 · 30 NM on · 39.7 L left there",
  );
  // In the unit of the rest of the page; near by to a tenth.
  assert.equal(
    plan(Object.assign({}, at, { lon: 1.1 }), { fuelShown: "USG" }),
    "Alternate AD03 · 6.0 NM on · 11.5 gal left there",
  );
  // Without fuel or a burn planned, how far alone; without a code, where.
  assert.equal(plan(at, { loads: [] }), "Alternate AD03 · 30 NM on");
  assert.equal(plan(at, { performance: null }), "Alternate AD03 · 30 NM on");
  assert.equal(
    plan(Object.assign({}, at, { code: "" }), { loads: [] }),
    "Alternate N0000.0 E00130.0 · 30 NM on",
  );
  assert.match(plan(Object.assign({}, at, { code: "<b>" })), /&lt;b&gt;/);
  // Less than 30 min, 15 L, on top of the unusable fuel, which SkyDemon's
  // plan holds also in an aircraft whose tanks the sim counts without it.
  const warn = "Less than 30 min of usable fuel left at AD03";
  assert.equal(
    plan(at, fuel(37)),
    "Alternate AD03 · 30 NM on · sdc-warn(14.5 L left there)|" + warn,
  );
  for (const values of [{}, { "NEW FUEL SYSTEM": 1 }]) {
    const more = Object.assign(fuel(40), { profile: { fuelUnusable: 4 } });
    assert.equal(
      plan(at, more, values),
      "Alternate AD03 · 30 NM on · sdc-warn(17.5 L left there)|" + warn,
    );
  }
  // By the aircraft's own reserve, 45 min, 22.5 L.
  const own = Object.assign(fuel(44), { profile: { reserveMin: 45 } });
  assert.equal(
    plan(at, own),
    "Alternate AD03 · 30 NM on · sdc-warn(21.5 L left there)|" +
      "Less than 45 min of usable fuel left at AD03",
  );
  assert.equal(
    plan(at, fuel(20)),
    "Alternate AD03 · 30 NM on · sdc-low(-2.5 L left there)|" +
      "No usable fuel left at AD03",
  );
  // None: as without one in SkyDemon or from an older SkyDemonConnect, or
  // where it is the destination.
  assert.equal(plan(undefined), "");
  assert.equal(plan(Object.assign({}, at, { lon: 1.01 })), "");
});

test("view: the Plan page credits the names of the route's ends alone", () => {
  const { scope, sender, r } = viewed();
  const credits = r.planCredits.instance;
  const show = (...names) =>
    sender.details.set(
      routeDetails(
        scope,
        Object.assign({}, ROUTE, {
          points: ROUTE.points.map((p, i) =>
            Object.assign({}, p, { name: names[i], nameFrom: "geonames" }),
          ),
        }),
      ),
    );
  assert.equal(credits.style.display, "none");
  show("Ost", "", "West");
  assert.match(
    credits.innerHTML,
    /^<div class="sdc-hint">.*>Town names: &copy; GeoNames/,
  );
  assert.equal(credits.style.display, "");
  show("", "Mitte", "");
  assert.equal(credits.style.display, "none");
});

test("planHtml: the ends left out where the name is no more", () => {
  const { planHtml, legsOf } = app();
  // The page's name and, below it, the ends, without its figures.
  const ends = (d) => {
    const html = planHtml(d);
    const at = html.indexOf('<div class="sdc-figures">');
    return at < 0 ? html : html.slice(0, at);
  };
  const label = (text) => '<div class="sdc-label">' + sdcList(text) + "</div>";
  const line = (name, idents) => {
    const route = {
      id: "r",
      name,
      levelFt: 4500,
      points: idents.map((_, i) => ({ lat: 0, lon: i / 2 })),
    };
    return ends({
      route,
      legs: legsOf(
        route,
        idents.map(() => null),
        idents,
      ),
    });
  };
  const nameHtml = (name) =>
    '<div class="sdc-big">' + name.replace(">", "&gt;") + "</div>";
  const named = nameHtml;
  const edkb = ["EDKB", "VRP01", "EDFE"];
  const round = ["EDKB", "VRP01", "EDKB"];
  for (const [name, idents] of [
    ["EDKB-EDFE", edkb],
    ["edkb-edfe", edkb],
    ["EDKB – EDFE", edkb],
    ["EDKB—EDFE", edkb],
    ["EDKB → EDFE", edkb],
    ["EDKB>EDFE", edkb],
    ["EDKB_EDFE", edkb],
    ["EDKB  EDFE", edkb],
    ["EDKB-EDFE", ["edkb", "VRP01", "edfe"]],
    ["SimBrief EPZG-EPSC", ["EPZG", "EPSC"]],
    ["simbrief EPZG – EPSC", ["EPZG", "EPSC"]],
    ["X1-EDFE", ["X1", "EDFE"]],
    // A round trip by its one ident.
    ["EDKB", round],
    ["edkb", round],
    ["SimBrief EDKB", round],
  ]) {
    assert.equal(line(name, idents), named(name), name);
  }
  for (const [name, idents] of [
    // More than the ends, other ends, or the ends the other way round.
    ["EDKB-EDFE", round],
    ["EDKB-EDFE (alt EDDF)", ["EDKB", "VRP01", "EDDF"]],
    ["EDKB-EDFE (alt EDDF)", edkb],
    ["EDKB-EDFE-EDKB", round],
    ["EDKB-EDKB", edkb],
    ["EDKB EDKB-EDFE", edkb],
    ["EDKB local", round],
    ["Ausflug EDKB EDFE", edkb],
    ["EDFE-EDKB", edkb],
    ["EDKB-EDFE", ["EDFE", "VRP01", "EDKB"]],
    ["EDKBX-EDFE", edkb],
    ["EDKX-EDFE", edkb],
    ["EDKB-EDFX", edkb],
    ["EDKB-EDFEN", edkb],
    ["EDKB--EDFE", edkb],
    ["EDKBEDFE", edkb],
    ["EDKB-EDFE (route 1 of 2)", edkb],
    ["SimBrief  EDKB-EDFE", edkb],
    ["EDKB\tEDFE", edkb],
    ["EDKB\u00a0-\u00a0EDFE", edkb],
    ["Ausflug", edkb],
    ["EDKB", edkb],
    // Idents of digits only, as numbers of a name.
    ["Route 1 to 2", ["1", "2"]],
    ["1-2", ["1", "2"]],
  ]) {
    assert.equal(
      line(name, idents),
      nameHtml(name) + label(idents[0] + " → " + idents[idents.length - 1]),
      name,
    );
  }
  // A point by its position, and one not an ident, aren't named.
  const route = {
    id: "r",
    name: "N0000.0 E00000.0 - N0000.0 E00100.0",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
  };
  assert.equal(
    ends({ route, legs: legsOf(route, [null, null]) }),
    nameHtml(route.name) + label("N0000.0 E00000.0 → N0000.0 E00100.0"),
  );
  const odd = Object.assign({}, route, { name: "AD<1>" });
  assert.equal(
    ends({
      route: odd,
      legs: legsOf(odd, [null, null], ["AD<1>", "AD<1>"]),
    }),
    '<div class="sdc-big">AD&lt;1&gt;</div>' +
      label("AD&lt;1&gt; → AD&lt;1&gt;"),
  );
});

test("routeHtml: six columns, with units, as wide as the page", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "kg",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 3000 },
    ],
  };
  const html = routeHtml({ route, legs: legsOf(route, [null, null]) }, null);
  const header = html.slice(
    html.indexOf('<tr class="sdc-dim sdc-heads">'),
    html.indexOf("</tr>"),
  );
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  assert.equal(header.split("<td").length - 1, 6, header);
  // Each names the value below, with its unit, the points' the route.
  assert.equal(
    header.slice(header.indexOf("<td")),
    '<td class="sdc-point">Test</td>' +
      '<td class="sdc-alt">ft</td>' +
      '<td class="sdc-trk">Trk °T</td>' +
      '<td class="sdc-dist">NM</td>' +
      '<td class="sdc-over">Over</td>' +
      '<td class="sdc-fuel">Fuel (kg)' +
      sub("Plan") +
      "</td>",
  );
  // The columns' widths, in the style, take the whole page.
  const { STYLE } = app();
  const widths = ["point", "alt", "trk", "dist", "over", "fuel"].map((c) => {
    const m = STYLE.match(
      new RegExp("\\.sdc-" + c + " \\{ width: (\\d+)%; \\}"),
    );
    assert.ok(m, c);
    return Number(m[1]);
  });
  assert.equal(
    widths.reduce((a, b) => a + b),
    100,
  );
  // A point's name in full, over ft, Trk and NM, ends before Over.
  const [, name] = STYLE.match(/\.sdc-to \.sdc-pos \{ width: (\d+)%; \}/) || [];
  assert.ok((widths[0] * Number(name)) / 100 < 100 - widths[4] - widths[5]);
  // So in two columns, where the log is on a card.
  const wide = ["point", "alt", "trk", "dist", "over", "fuel"].map((c) => {
    const m = STYLE.match(
      new RegExp("\\.sdc-wide \\.sdc-" + c + " \\{ width: ([\\d.]+)%; \\}"),
    );
    assert.ok(m, c);
    return Number(m[1]);
  });
  assert.ok(Math.abs(wide.reduce((a, b) => a + b) - 100) < 1e-9);
});

test("pairsHtml: in one row in two columns but with imperial gallons, whose names need more", () => {
  const { pairsHtml, liveFigures } = app();
  const live = {
    gs: 112,
    wind: { dir: 250, kt: 14 },
    along: { head: -7, cross: 12 },
    fob: 32,
    flow: 8.4,
    lbsPerGallon: 6,
  };
  for (const [unit, short] of [
    ["L", true],
    ["USG", true],
    ["IG", false],
    ["kg", true],
    ["lb", true],
  ]) {
    const html = pairsHtml(liveFigures(live, unit));
    assert.equal(html.includes("sdc-short"), short, unit);
    assert.equal(html.split('class="sdc-figure"').length - 1, 4, unit);
  }
  assert.equal(pairsHtml([]), "");
});

// Coherent GT shrinks a column's items below their content, which then
// lies over the next, and makes a block in a cell as wide as its text.
test("STYLE: the page's parts keep their height, a cell's lines its side", () => {
  const { STYLE } = app();
  const has = (rule) =>
    assert.ok(STYLE.includes(".skydemon-connect " + rule), rule);
  has("> * { flex-shrink: 0; }");
  assert.match(STYLE, /\.skydemon-connect \.sdc-pos \{ width: 100%;/);
  has("td:not(:first-child) > .sdc-pos { text-align: right; }");
  // But a point's name in full, over the cells beside it, which have none.
  has(".sdc-legs .sdc-to .sdc-pos { width: 240%; }");
  // Cells of one line, but the points' names, which wrap.
  assert.match(STYLE, /\.sdc-legs td \{[^}]* white-space: nowrap;/);
  assert.match(
    STYLE,
    /\.sdc-legs td:first-child \{[^}]* white-space: normal; word-wrap: break-word;/,
  );
  // Clear of the EFB's bar over the app above, and spaced by margins, not
  // a flex box's gap, which Coherent GT leaves out, nor in a grid.
  assert.match(
    STYLE,
    /\.skydemon-connect \{ display: flex; flex-direction: column; padding: 52px 24px 0;/,
  );
  assert.doesNotMatch(STYLE, /gap:|grid|animation|transition/);
  // Any part of a page may be hidden: each is spaced below, not above.
  has(".sdc-col > * { margin-bottom: 20px; }");
  // What asks for something is on blue, what is set by hand amber.
  has(".sdc-status.sdc-todo { background: #17405c; font-weight: bold; }");
  // Six figures side by side on the page of one column alone.
  has(".sdc-wide .sdc-one .sdc-three .sdc-figure { width: 16.66%; }");
  has(".sdc-hand .sdc-value { color: #ffc24a; }");
  // The names of the values in one line each, so that these line up.
  has(".sdc-three .sdc-label { white-space: nowrap; }");
  assert.match(STYLE, /\.sdc-card > \*,[^{]* \{ margin-bottom: 16px; \}/);
  has(".sdc-list > * + * { margin-top: 8px; }");
  // What a fold opens is smaller than the page's text, all alike.
  has(
    ".sdc-fold + .sdc-list, .skydemon-connect .sdc-fold + .sdc-blocks > .sdc-list { font-size: 0.8571em; }",
  );
  assert.doesNotMatch(STYLE, /\.sdc-loads \{/);
  // A line to tap alone is 60 px high, its padding taken back by its
  // margins in a card.
  has(".sdc-fold { display: flex; align-items: flex-start; padding: 13px 0; }");
  has(".sdc-card > .sdc-fold { margin: -13px 0 3px; }");
  // A row of the pilot log too.
  has(".sdc-legs .sdc-leg td { height: 2em; }");
  // A word wider than its line, e.g. a file's path, wraps within.
  assert.match(STYLE, /\.skydemon-connect \{ [^}]* word-wrap: break-word; \}/);
  // The angle, the dots and the ticks drawn, not of the EFB's font.
  has(".sdc-chevron { flex: none; width: 16px; height: 16px;");
  has(".sdc-fold.open .sdc-chevron {");
  has(".sdc-tick { width: 10px; height: 20px;");
  // A line after its dot wraps below its text, not its dot.
  has(".sdc-item { position: relative; padding-left: 32px; }");
  has(".sdc-mark { position: absolute; left: 1px;");
  // Sized with the page's text, see fontFor, but the largest and the smallest.
  assert.doesNotMatch(
    STYLE.replace(/^\.skydemon-connect \{[^}]*\}/, ""),
    /font-size: (?!46px|22px)\d+px/,
  );
  has(".sdc-buttons { display: flex; flex-wrap: wrap; margin-right: -12px; }");
  // Outlined, but the one the page needs, which is bold too.
  assert.match(
    STYLE,
    /\.sdc-button \{ flex: 1 1 auto; max-width: 100%;[^}]* border: 2px solid rgba\(255, 255, 255, 0\.14\);[^}]* background: rgba\(255, 255, 255, 0\.09\);/,
  );
  has(".sdc-button.sdc-route { text-align: left; }");
  // A switch turned off as clear on its card.
  assert.match(
    STYLE,
    /\.sdc-track \{[^}]* border: 2px solid #8791a2; background: #5b6575; \}/,
  );
  has(
    ".sdc-button.sdc-needed { background: #0b76c4; border-color: #0b76c4; font-weight: bold; }",
  );
  // A hint is a block of its own lines, also inside a line of larger
  // text.
  has(".sdc-hint { display: block;");
  assert.match(STYLE, /\.sdc-loads td \{[^}]* vertical-align: top; \}/);
  // The end clear of the EFB's buttons below, by an element of its own.
  has(".sdc-end { height: 92px; }");
});

test("routeHtml: every row has a cell for each column, every value its place", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "kg",
    points: [
      { lat: 0, lon: 0 },
      // A name from openAIP, hostile: escaped, in its cell.
      { lat: 0, lon: 1, levelFt: 3000, name: "</td><td><x>&", ident: "E" },
      { lat: 0, lon: 2, levelFt: 3000 },
    ],
    loads: [{ name: "Fuel", fuel: true, amount: 40 }],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const d = {
    route,
    legs: legsOf(route, [null, null, null], [null, "<b>&", null]),
  };
  for (const live of [
    null,
    {
      routeId: "r",
      legIndex: 2,
      lbsPerGallon: 6,
      at: [null, null, { ete: 600, eta: 3600, fuel: 10 }],
      passed: [1800, 3000, null],
    },
  ]) {
    const html = routeHtml(d, live);
    const rows = html.split("<tr").slice(1);
    assert.equal(rows.length, 5);
    // Each row's cells, as they read, each value in its place.
    const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
    const cells = (...c) =>
      c.map((v) => (v.startsWith("<td") ? v : "<td>" + v + "</td>")).join("") +
      "</tr>";
    const point = (v) => '<td class="sdc-to">' + v + "</td>";
    // As planned in grey, among the estimates.
    const planned = (text) =>
      live ? '<span class="sdc-dim">' + text + "</span>" : text;
    const want = [
      // The departure: ATD, the fuel planned.
      cells(
        point("N0000.0 E00000.0"),
        "",
        "",
        "",
        live ? "00:30Z" + sub("ATD") : "",
        planned("40.0"),
      ),
      // Passed in flight: ATA.
      cells(
        // The ident and the name, both escaped, the name with a break
        // point after its "/", outside the entities.
        point(
          "&lt;b&gt;&amp;" +
            sub(sdcList("&lt;/<wbr>td&gt;&lt;td&gt;&lt;x&gt;&amp;")),
        ),
        "3,000",
        "090",
        "60",
        live ? "00:50Z" : "+30 min",
        planned("25.0"),
      ),
      // Ahead in flight: to go, ETA, fuel left.
      cells(
        point("N0000.0 E00200.0"),
        "3,000",
        "090",
        "60",
        live ? "01:00Z" + sub("10:00 min") : "+1 h 00",
        live ? "27.2" + sub(planned("10.0")) : "10.0",
      ),
    ];
    for (const [n, row] of want.entries()) {
      const got = rows[n + 1].slice(0, rows[n + 1].indexOf("</tr>") + 5);
      assert.equal(got.split("<td").length - 1, 6, got);
      assert.ok(got.endsWith(row), n + ": " + row + " in " + got);
    }
    // Credited in the hints' smaller size.
    assert.ok(/<div class="sdc-hint">.*>Names: &copy; openAIP/.test(html));
  }
});

test("pointCell: no name below the ident where it is the ident, a navaid's frequency", () => {
  const { pointCell } = app();
  const cell = (ident, ...parts) =>
    '<td class="sdc-to">' +
    ident +
    (parts.length > 0
      ? '<div class="sdc-pos">' + sdcList(...parts) + "</div>"
      : "") +
    "</td>";
  for (const [args, want] of [
    // The sim's waypoint, named as its ident, of any case, trimmed.
    [["OBOLA", "OBOLA", ""], cell("OBOLA")],
    [["DENKO", " denko ", ""], cell("DENKO")],
    // An airport's frequencies are below its row, see pointMoreHtml.
    [["EPZG", "EPZG", "TWR 118.755 · 189 ft"], cell("EPZG")],
    [["SGB", "SIEGBURG", "117.20"], cell("SGB", "SIEGBURG", "117.20")],
    // Another name stays, also one that only starts with the ident.
    [["ECHO", "ECHO 1", ""], cell("ECHO", "ECHO 1")],
    [["E", "ECHO", ""], cell("E", "ECHO")],
  ]) {
    assert.equal(pointCell(...args), want, args.join("|"));
  }
});

test("routeHtml: a point tapped shows more of its leg below its row", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 1000 },
    ],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const legs = legsOf(route, [null, null], ["AD01", "VRP01"]);
  const more = (open) => {
    const rows = routeHtml({ route, legs }, null, open).split("<tr").slice(1);
    const at = rows.findIndex((r) => r.startsWith(' class="sdc-more"'));
    return at < 0 ? null : [at, rows[at]];
  };
  assert.equal(more(null), null);
  const row = (...parts) =>
    ' class="sdc-more"><td colspan="6">' + sdcList(...parts) + "</td></tr>";
  // Below its row, of the start its position alone.
  assert.deepEqual(more(0), [2, row("N0000.0 E00000.0")]);
  assert.deepEqual(more(1), [
    3,
    row("TAS 120 kt", "leg 30 min", "15.0 L", "N0000.0 E00100.0"),
  ]);
  // Of an airport its frequencies and elevation, in place of a position,
  // which a point without a name has in its row.
  legs.fromPos = "";
  legs.fromInfo = "TWR 118.755 · 189 ft";
  assert.deepEqual(more(0), [
    2,
    row("189 ft").replace(
      "</td>",
      '<div class="sdc-buttons sdc-freqs">' +
        sdcFreq("com 118.755", "TWR 118.755") +
        "</div></td>",
    ),
  ]);
  legs.fromInfo = "";
  assert.match(more(0)[1], />Nothing else known</);
});

test("timesHtml: the block times there are, and the flight and block time", () => {
  const { timesHtml, noTimes } = app();
  assert.equal(timesHtml(noTimes()), "");
  const t = Object.assign(noTimes(), {
    engineStart: 36000,
    offBlocks: 36300,
    takeoff: 36600,
  });
  const text = () =>
    [
      ...timesHtml(t).matchAll(
        /<div class="sdc-label">([^<]*)<\/div><div class="sdc-value">([^<]*)</g,
      ),
    ].map((m) => m[1] + " " + m[2]);
  // In groups of three on a line, or one below the other: how many figures
  // in each.
  const groups = () =>
    timesHtml(t)
      .split('<div class="sdc-figures sdc-times">')
      .slice(1)
      .map((g) => g.split('"sdc-figure"').length - 1);
  assert.deepEqual(groups(), [3]);
  assert.deepEqual(text(), [
    "Engine start 10:00Z",
    "Off blocks 10:05Z",
    "Takeoff 10:10Z",
  ]);
  t.landing = 40200;
  assert.deepEqual(text().slice(3), ["Landing 11:10Z", "Flight time 1:00"]);
  assert.deepEqual(groups(), [3, 2]);
  // Over midnight.
  t.onBlocks = 600;
  t.offBlocks = 86000;
  assert.equal(text().at(-1), "Block time 0:17");
  // None left alone: of four two and two, of the six times three each.
  t.engineStart = t.takeoff = null;
  assert.deepEqual(groups(), [2, 2]);
  t.engineStart = 36000;
  t.takeoff = 36600;
  t.engineStop = 660;
  assert.equal(
    timesHtml(t, true).split('<div class="sdc-figures sdc-times">').length - 1,
    2,
  );
});

test("metarHtml: the nearest METAR's line, its station by its airport's name, how far, and its text after the station", () => {
  const { metarHtml } = app();
  const text = (o) =>
    metarHtml(
      Object.assign(
        {
          ident: "EDJA",
          name: "MEMMINGEN ALLGAEU",
          text: "EDJA 151150Z 04003KT 9999 FEW040 05/M01 Q1028",
          m: 14.2 * 1852,
        },
        o,
      ),
    )
      .replace("</div><div>", ": ")
      .replace(/<[^>]*>/g, "")
      .replace(/\u00a0/g, " ");
  // When it was made last.
  const report = "04003KT 9999 FEW040 05/M01 Q1028 151150Z";
  assert.equal(text({}), "METAR Memmingen Allgaeu (EDJA), 14 NM: " + report);
  // No line ends within a group.
  assert.match(
    metarHtml({ ident: "EDJA", name: "", text: "EDJA 4000 -RA 05/M01", m: 0 }),
    />4000 <span class="sdc-whole">-RA<\/span> <span class="sdc-whole">05\/M01<\/span>/,
  );
  // Without a name, or one that is its code again.
  assert.equal(text({ name: "" }), "METAR EDJA, 14 NM: " + report);
  assert.equal(text({ name: "edja" }), "METAR EDJA, 14 NM: " + report);
  // A tenth below 10 NM, as the other texts.
  assert.equal(
    text({ m: 5.44 * 1852 }).split(":")[0],
    "METAR Memmingen Allgaeu (EDJA), 5.4 NM",
  );
  assert.equal(
    text({ m: 0.3 * 1852 }).split(":")[0],
    "METAR Memmingen Allgaeu (EDJA), 0.3 NM",
  );
  // On one line, without "METAR" or "SPECI" before it, which the line
  // starts with, a special report's with "SPECI", nor the "=" at its end,
  // nor the station, which the head names; one of another station, or
  // after "COR", kept whole, as the sim gives it.
  assert.equal(
    text({ text: " METAR  EDJA 151150Z\n04003KT 9999 FEW040 05/M01 Q1028= " }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: " + report,
  );
  assert.equal(
    text({ text: "SPECI EDJA " + report + "=" }),
    "SPECI Memmingen Allgaeu (EDJA), 14 NM: " + report,
  );
  assert.equal(
    text({ text: " SPECI\nEDJA " + report }),
    "SPECI Memmingen Allgaeu (EDJA), 14 NM: " + report,
  );
  assert.equal(
    text({ text: "SPECIAL EDJA " + report }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: SPECIAL EDJA " + report,
  );
  assert.equal(
    text({ text: "EDMA " + report }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: EDMA " + report,
  );
  assert.equal(
    text({ text: "EDJA" }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: ",
  );
  assert.equal(
    text({ text: "EDJAX " + report }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: EDJAX " + report,
  );
  assert.equal(
    text({ text: "COR EDJA " + report }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: COR EDJA " + report,
  );
  // 200 characters at most, " …" with them, one longer cut after a
  // word; one of 200 whole.
  const long = "EDJA " + report + " RMK" + " AO2 SLP123".repeat(30);
  const cut = text({ text: long }).split("NM: ")[1];
  assert.ok(cut.length <= 200 && cut.length > 190, cut);
  assert.ok(cut.endsWith(" SLP123 …") || cut.endsWith(" AO2 …"), cut);
  assert.ok(long.startsWith("EDJA " + cut.slice(0, -2) + " "), cut);
  assert.equal(
    text({ text: "X".repeat(199) + " YY" }).split("NM: ")[1],
    "X".repeat(198) + " …",
  );
  const whole = "X".repeat(195) + " Y";
  assert.equal(text({ text: "EDJA " + whole }).split("NM: ")[1], whole);
  assert.equal(
    text({ text: "EDJA " + whole + "YYYY" }).split("NM: ")[1],
    "X".repeat(195) + " …",
  );
  // Escaped, and its head kept together where a number and its unit are.
  const html = metarHtml({
    ident: "EDJA",
    name: "A <b> & B",
    text: "EDJA <x>",
    m: 14 * 1852,
  });
  assert.equal(
    html,
    '<div class="sdc-label">METAR A &lt;b&gt; &amp; B (EDJA), 14\u00a0NM</div><div>&lt;x&gt;</div>',
  );
  // The destination's own, and another station's for it.
  const there = { ident: "EDJA", name: "", text: "EDJA Q1028", m: 14 * 1852 };
  const head = (of) =>
    /">(.*?)<\/div>/
      .exec(metarHtml(Object.assign({ of }, there)))[1]
      .replace(/\u00a0/g, " ");
  assert.equal(head(""), "METAR EDJA");
  assert.equal(head("ED<K"), "METAR for ED&lt;K: EDJA, 14 NM from it");
  // None without a METAR.
  assert.equal(metarHtml(null), "");
  assert.equal(metarHtml(undefined), "");
});

test("airportName: an airport's name in capitals alone cased as a name, any other as it is", () => {
  const { airportName } = app();
  for (const [name, want] of [
    ["MEMMINGEN ALLGAEU", "Memmingen Allgaeu"],
    ["FRANKFURT/MAIN", "Frankfurt/Main"],
    ["KOLN-BONN", "Koln-Bonn"],
    ["MÜNCHEN", "München"],
    ["ST. GALLEN-ALTENRHEIN", "St. Gallen-Altenrhein"],
    ["MT. HOOD", "Mt. Hood"],
    ["KING'S LYNN", "King's Lynn"],
    ["PILOT'S FIELD", "Pilot's Field"],
    ["CHICAGO O'HARE INTL", "Chicago O'Hare Intl"],
    ["D'ARCY", "D'Arcy"],
    ["L\u2019AQUILA", "L\u2019Aquila"],
    ["1ST AIR", "1st Air"],
    ["(HELI) 09L", "(Heli) 09l"],
    ["EDWARDS AFB", "Edwards AFB"],
    ["RAF BRIZE NORTON", "RAF Brize Norton"],
    ["NAS PENSACOLA", "NAS Pensacola"],
    ["SAFB", "Safb"],
    ["  ZELL AM SEE ", "Zell Am See"],
    ["Memmingen", "Memmingen"],
    ["McCarran Intl", "McCarran Intl"],
    ["EDJA", ""],
    ["edja", ""],
    ["", ""],
  ]) {
    assert.equal(airportName(name, "EDJA"), want, name);
  }
});

test("liveFigures: speed, wind, fuel and flow, each with its unit", () => {
  const { liveFigures } = app();
  const text = (live, unit) =>
    liveFigures(live, unit).map((f) =>
      [f.label, f.value, f.note].filter(Boolean).join("|"),
    );
  assert.deepEqual(plain(text(null, "L")), []);
  const live = {
    gs: 101.4,
    fob: 20,
    flow: 8,
    lbsPerGallon: 6,
    wind: { dir: 270, kt: 15.2 },
    along: { head: -13.2, cross: 7.6 },
  };
  assert.deepEqual(plain(text(live, "L")), [
    "GS|101 kt",
    'Wind, true|270°/15 kt|<span class="sdc-wind">' +
      '<span title="Tailwind 13 kt">' +
      '<span class="sdc-arrow sdc-up"></span>13</span> ' +
      '<span title="From right 8 kt">' +
      '<span class="sdc-arrow sdc-left"></span>8</span> kt</span>',
    "Fuel|75.7 L|20.0 gal",
    "Flow|30.3 L/h|8.0 gal/h",
  ]);
  live.wind = { dir: 0, kt: 0.2 };
  live.flow = 0;
  assert.deepEqual(plain(text(live, "kg")), [
    "GS|101 kt",
    "Wind, true|Calm|&nbsp;",
    "Fuel|54.4 kg|20.0 gal",
  ]);
  live.wind = null;
  assert.deepEqual(plain(text(live, "USG")), ["GS|101 kt", "Fuel|20.0 gal"]);
});

test("the wind's parts: by the track from 20 kt on, slower by the heading, each an arrow the way it blows", () => {
  const { STYLE, Tracker, liveFigures } = app();
  const figure = (from, kt, more) => {
    const values = Object.assign(
      {
        "NUMBER OF ENGINES": 1,
        "ENG COMBUSTION:1": 1,
        "GROUND VELOCITY": 100,
        "AMBIENT WIND DIRECTION": from,
        "AMBIENT WIND VELOCITY": kt,
        "GPS GROUND TRUE TRACK": 350,
        "PLANE HEADING DEGREES TRUE": 80,
      },
      more,
    );
    const read = (name) => (name in values ? values[name] : 0);
    const { live } = new Tracker(read).tick(null);
    return liveFigures(live, "L").find((f) => f.label === "Wind, true");
  };
  // The line below the wind, its arrows as signs, after their words, of
  // which each part says the same.
  const signs = { up: "↑", down: "↓", left: "←", right: "→" };
  const note = (from, kt, more) => {
    const words = [];
    const line = figure(from, kt, more)
      .note.replace(
        /<span title="([^"]*)"><span class="sdc-arrow sdc-(\w+)"><\/span>(\d+)<\/span>/g,
        (_, title, to, n) => {
          assert.ok(title.endsWith(" " + n + " kt"), title);
          words.push(title);
          return signs[to] + " " + n;
        },
      )
      .replace(/^<span class="sdc-wind">(.*)<\/span>$/, "$1");
    return words.concat(line).join("|");
  };
  const blank = "&nbsp;";

  // Every quarter, across north too, and straight along and across.
  for (const [from, want] of [
    [20, "Headwind 21 kt|From right 12 kt|↓ 21 ← 12 kt"],
    [320, "Headwind 21 kt|From left 12 kt|↓ 21 → 12 kt"],
    [140, "Tailwind 21 kt|From right 12 kt|↑ 21 ← 12 kt"],
    [200, "Tailwind 21 kt|From left 12 kt|↑ 21 → 12 kt"],
    [350, "Headwind 24 kt|↓ 24 kt"],
    [170, "Tailwind 24 kt|↑ 24 kt"],
    [80, "From right 24 kt|← 24 kt"],
    [260, "From left 24 kt|→ 24 kt"],
    // Less than half a knot of it is none, from either side.
    [351, "Headwind 24 kt|↓ 24 kt"],
    [349, "Headwind 24 kt|↓ 24 kt"],
    [81, "From right 24 kt|← 24 kt"],
  ]) {
    assert.equal(note(from, 24), want, String(from));
  }

  // By the heading where the aircraft stands or taxies, whatever its track.
  const track = "From right 9 kt|← 9 kt";
  const nose = "Headwind 9 kt|↓ 9 kt";
  for (const [gs, want] of [
    [0, nose],
    [19.9, nose],
    [20, track],
  ]) {
    assert.equal(note(80, 9, { "GROUND VELOCITY": gs }), want, String(gs));
  }

  // The arrow is drawn upwards, and turned for the others.
  assert.match(STYLE, /\.sdc-arrow::before \{[^}]* top: 0;/);
  for (const [to, deg] of [
    ["down", 180],
    ["left", -90],
    ["right", 90],
  ]) {
    const turned = `.sdc-arrow.sdc-${to} { transform: rotate(${deg}deg); }`;
    assert.ok(STYLE.includes(turned), to);
  }

  // Nothing said of a calm.
  for (const kt of [0, 0.4]) {
    assert.equal(figure(80, kt).value, "Calm");
    assert.equal(note(80, kt), blank);
  }
  assert.equal(figure(80, 0.6).value, "080°/1 kt");
  assert.equal(note(80, 0.6), "From right 1 kt|← 1 kt");

  // What the sim doesn't say isn't told, nor by the other.
  const still = { "GROUND VELOCITY": 0 };
  for (const none of [null, undefined, NaN]) {
    const noTrack = { "GPS GROUND TRUE TRACK": none };
    const noHeading = { "PLANE HEADING DEGREES TRUE": none };
    assert.equal(note(80, 9, noTrack), blank);
    assert.equal(note(80, 9, noHeading), track);
    assert.equal(note(80, 9, Object.assign(noHeading, still)), blank);
    assert.equal(note(80, 9, Object.assign(noTrack, still)), nose);
    assert.equal(figure(none, 9), undefined);
    assert.equal(figure(80, none), undefined);
  }
});

test("the times planned and to go in minutes, as hours from an hour on, each with its unit", () => {
  const { timeText, toGoText, duration } = app();
  for (const [sec, planned, toGo, flown] of [
    [0, "0 min", "0:00 min", "0:00"],
    [40, "1 min", "0:40 min", "0:01"],
    [59.6, "1 min", "1:00 min", "0:01"],
    [564, "9 min", "9:24 min", "0:09"],
    [2520, "42 min", "42:00 min", "0:42"],
    [3569, "59 min", "59:29 min", "0:59"],
    [3599.4, "1 h 00 min", "59:59 min", "1:00"],
    [3599.6, "1 h 00 min", "1 h 00 min", "1:00"],
    [3900, "1 h 05 min", "1 h 05 min", "1:05"],
    [36060, "10 h 01 min", "10 h 01 min", "10:01"],
  ]) {
    assert.deepEqual(
      [timeText(sec), toGoText(sec), duration(sec)],
      [planned, toGo, flown],
      String(sec),
    );
  }
});

test("nextHtml and routeHtml: the next point's time to go is the same in both, the points after it in whole minutes", () => {
  const scope = app();
  const { routeHtml, legsOf } = scope;
  const route = {
    id: "r",
    name: "Test",
    points: [0, 1, 2, 3].map((lon) => ({ lat: 0, lon })),
    loads: [],
  };
  const d = { route, legs: legsOf(route, [], []) };
  const at = (ete) => ({ nm: 9, ete, eta: ete, fuel: null });
  const live = (...etes) => ({
    routeId: "r",
    legIndex: 1,
    at: [null].concat(etes.map(at)),
    passed: [0, null, null, null],
  });
  const toGo = (l) =>
    Array.from(
      routeHtml(d, l).matchAll(/Z<div class="sdc-pos">(\d[^<]*)</g),
      (m) => m[1],
    );
  const card = (l) =>
    /NM<[^]*?<div class="sdc-huge">(.*?) to go</
      .exec(nextHtml(scope, d, l))[1]
      .replace(/<[^>]*>/g, "");
  const short = live(564, 960, 3900);
  assert.deepEqual(toGo(short), ["9:24 min", "16 min", "1 h 05 min"]);
  assert.equal(card(short), "9:24 min");
  assert.equal(card(live(40, 960, 3900)), "0:40 min");
  const long = live(3900, 4000, 7200);
  assert.deepEqual(toGo(long), ["1 h 05 min", "1 h 07 min", "2 h 00 min"]);
  assert.equal(card(long), "1 h 05 min");
});

test("view: a tap on the status line asks SkyDemonConnect at once while it isn't answering", () => {
  const { sender, r } = viewed();
  let polled = 0;
  sender.pollNow = () => polled++;
  const tap = () => r.statusBar.instance.listeners.click();
  tap();
  assert.equal(polled, 0);
  sender.failing = "x";
  tap();
  assert.equal(polled, 1);
  sender.failing = null;
  tap();
  assert.equal(polled, 1);
});

test("nextHtml: the next point, how far, how long and the heading, and the destination", () => {
  const scope = app();
  const { legsOf } = scope;
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
      { lat: 0, lon: 2 },
    ],
    loads: [{ name: "Fuel", fuel: true, amount: 60 }],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const legs = legsOf(route, [null, null, null], ["AD01", "VRP<1>", "AD02"]);
  const d = { route, legs };
  const live = {
    routeId: "r",
    legIndex: 1,
    lbsPerGallon: 6,
    at: [
      null,
      { nm: 9.94, ete: 420, eta: 3000, fuel: 15 },
      { nm: 70, ete: 2220, eta: 4800, fuel: 7 },
    ],
    passed: [2400, null, null],
    heading: { deg: 93, mag: true },
  };
  const text = (l) =>
    sdcFlat(nextHtml(scope, d, l))
      .replace(/<[^>]*>/g, "|")
      .replace(/\|+( · )\|+/g, "$1")
      .replace(/\|+/g, "|");
  assert.equal(
    text(live),
    "|Next| |VRP&lt;1&gt;|9.9| NM|7:00| min to go|093°M| HDG|AD02| 70 NM|37 min · 01:20Z|26.5 L left |−3.5|",
  );
  // Below 30 kt: how far alone, as the times and the heading come then.
  const slow = Object.assign({}, live, {
    heading: null,
    at: live.at.map((a) => a && { nm: a.nm, ete: null, eta: null, fuel: null }),
  });
  assert.equal(
    text(slow),
    "|Next| |VRP&lt;1&gt;|9.9| NM|090°T| TRK|AD02| 70 NM|",
  );
  // On the last leg the destination is the next point: once.
  const last = Object.assign({}, live, { legIndex: 2 });
  assert.equal(
    text(last),
    "|Next| |AD02|70| NM|37:00| min to go|093°M| HDG|AD02|01:20Z|26.5 L left |−3.5|",
  );
  // The alternate below the destination, 60 NM on, until the landing: how
  // far, and the fuel left there as estimated now.
  route.alternate = { code: "AD03", lat: 0, lon: 3, levelFt: 0 };
  const there = (fuel, low) =>
    alternateText(
      nextHtml(scope, d, Object.assign({ alternate: { fuel, low } }, live)),
    );
  assert.equal(there(3, ""), "Alternate AD03 · 60 NM on · 11.4 L left there");
  assert.equal(
    there(3, "sdc-warn"),
    "Alternate AD03 · 60 NM on · sdc-warn(11.4 L left there)",
  );
  assert.equal(
    there(-1, ""),
    "Alternate AD03 · 60 NM on · sdc-low(-3.8 L left there)",
  );
  assert.equal(there(null, ""), "Alternate AD03 · 60 NM on");
  // Straight there on a diversion, see Tracker.diverts.
  const to = {
    nm: 12.3,
    ete: 420,
    eta: 3000,
    heading: { deg: 7, mag: true },
    track: { deg: 90, mag: false },
  };
  const diverted = (change) =>
    text(
      Object.assign({}, last, {
        alternate: { fuel: 3, low: "", to: Object.assign({}, to, change) },
      }),
    );
  assert.equal(
    diverted(),
    "|Next| |AD03|12| NM|7:00| min to go|007°M| HDG|AD03|00:50Z|11.4 L left|AD02 · 70 NM · 37 min · 01:20Z · 26.5 L left|",
  );
  // Rolling out there.
  assert.match(
    diverted({ nm: 0.1, ete: null, eta: null, heading: null }),
    /^\|Next\| \|AD03\|0\.1\| NM\|090°T\| TRK\|AD03\|11\.4 L left\|AD02 .* left\|$/,
  );
  // At the altitude planned there, else the route's.
  route.alternate.levelFt = 4500;
  assert.match(diverted(), /^\|Next\| \|AD03\|plan \|4,500\| ft\|12\|/);
  route.alternate.levelFt = 10000;
  route.alternate.flightLevel = true;
  assert.match(diverted(), /^\|Next\| \|AD03\|plan \|FL100\|12\|/);
  route.alternate.levelFt = 0;
  route.alternate.flightLevel = false;
  const { levelFt, flightLevel } = route;
  Object.assign(route, { levelFt: 9500, flightLevel: true });
  assert.match(diverted(), /^\|Next\| \|AD03\|plan \|FL95\|12\|/);
  Object.assign(route, { levelFt, flightLevel });
  // In the unit the route shows fuel in.
  route.fuelShown = "USG";
  assert.equal(there(3, ""), "Alternate AD03 · 60 NM on · 3.0 gal left there");
  delete route.fuelShown;
  assert.equal(alternateText(nextHtml(scope, d, live)), "");
  // The leg's altitude, as planned, where it has one.
  legs.legs[0].levelFt = 3500;
  assert.match(
    text(live),
    /^\|Next\| \|VRP&lt;1&gt;\|plan \|3,500\| ft\|9\.9\|/,
  );
  legs.legs[0].levelFt = 5500;
  legs.legs[0].flightLevel = true;
  assert.match(text(live), /^\|Next\| \|VRP&lt;1&gt;\|plan \|FL55\|9\.9\|/);
  // Without a leg flown, or of another route: nothing.
  assert.equal(nextHtml(scope, d, null), "");
  assert.equal(nextHtml(scope, null, live), "");
  assert.equal(
    nextHtml(scope, d, Object.assign({}, live, { legIndex: null })),
    "",
  );
  assert.equal(
    nextHtml(scope, d, Object.assign({}, live, { routeId: "o" })),
    "",
  );
});

test("routeHtml: on a diversion the alternate's row is the one flown to, with its figures, those not passed dimmed, and its landing", () => {
  const scope = app();
  const route = Object.assign({}, ROUTE, {
    alternate: { code: "AD03", lat: 0, lon: 3, levelFt: 4500 },
  });
  let d = routeDetails(scope, route);
  const to = {
    ata: null,
    nm: 12.3,
    ete: 420,
    eta: 3000,
    heading: null,
    track: { deg: 9, mag: false },
    began: { along: 9, nm: 21.6 },
  };
  const rows = (change, alternate, open = null) =>
    scope
      .routeHtml(
        d,
        {
          routeId: route.id,
          legIndex: 2,
          at: [null, null, { nm: 9, ete: 300, eta: 5400, fuel: 10 }],
          passed: [3600, 3660, null],
          fob: 20,
          lbsPerGallon: 6,
          low: "",
          alternate: Object.assign(
            { fuel: 3, low: "sdc-warn", to: Object.assign({}, to, change) },
            alternate,
          ),
        },
        open,
        null,
        false,
      )
      .split("<tr ")
      .slice(1)
      .map((row) => [
        /^class="([^"]*)"/.exec(row)[1],
        row
          .replace(/^[^>]*>/, "")
          .replace(/<\/t[dr]>/g, "|")
          .replace(/<[^>]*>/g, " ")
          .replace(/&nbsp;|\u00a0/g, " ")
          .replace(/ +/g, " ")
          .replace(/ ?\| ?/g, "|")
          .trim(),
      ]);
  const at = (all) => all.findIndex(([, text]) => text.includes("AD03"));
  const flown = rows();
  const n = at(flown);
  assert.equal(flown[n - 1][0], "sdc-leg sdc-passed");
  assert.match(flown[n - 1][1], /AD02/);
  assert.deepEqual(flown[n].slice(0, 2), [
    "sdc-leg sdc-active",
    "AD03 Alternate|4,500|009|22|00:50Z 7:00 min|11.4||",
  ]);
  // Neither how long nor the fuel known.
  assert.equal(
    rows({ ete: null, eta: null }, { fuel: null })[n][1],
    "AD03 Alternate|4,500|009|22||||",
  );
  // Landed there.
  const [cls, text] = rows({ ata: 2940, ete: 0 })[n];
  assert.equal(cls, "sdc-leg sdc-passed");
  assert.match(text, /\|00:49Z\|/);
  // Opened before its airport is found.
  assert.match(rows({}, {}, 3)[n + 1][1], /^Nothing else known/);
  // On the way to the destination it has none.
  assert.equal(at(rows({}, { to: undefined })), -1);
  // Of a route without any altitude, neither has it one.
  const { alternate, points } = route;
  const level = (p) => Object.assign({}, p, { levelFt: 0 });
  d = routeDetails(
    scope,
    Object.assign(level(route), {
      points: points.map(level),
      alternate: level(alternate),
    }),
  );
  assert.match(rows()[n][1], /^AD03 Alternate\|\|009\|/);
});

test("view: the METAR is with its field's runway while that shows, else in its own card", () => {
  const { sender, r } = viewed();
  const metar = { ident: "EDFE", name: "", text: "EDFE Q1016", m: 0, of: "" };
  const live = (at) => ({
    gs: 90,
    fob: 20,
    flow: 0,
    lbsPerGallon: 6,
    wind: null,
    metar: Object.assign({ at }, metar),
  });
  const card = () => [
    r.metarCard.instance.innerHTML,
    r.fieldNow.instance.innerHTML.includes("Q1016"),
  ];
  const field = {
    name: "EDFE",
    op: "landing",
    state: "dry",
    why: "",
    lessM: 0,
    note: "",
    sums: { why: "", ends: [], assumed: [], by: "", reason: "None" },
  };
  const own =
    '<div class="sdc-label">METAR EDFE</div><div><span class="sdc-name">Q1016</span></div>';
  sender.live.set(live(1));
  assert.deepEqual(card(), [own, false]);
  const shown = { route: "r", rows: [null, field, null], now: [1] };
  sender.fields.set(shown);
  assert.deepEqual(card(), ["", true]);
  assert.equal(r.metarCard.instance.style.display, "none");
  // Of another field, and once the runway goes.
  sender.live.set(live(0));
  assert.deepEqual(card(), [own, false]);
  sender.live.set(live(1));
  sender.fields.set(Object.assign({}, shown, { now: [] }));
  assert.deepEqual(card(), [own, false]);
});

test("view: looking back at an earlier flight hides what is of now, not during a tap, until the flight goes on", () => {
  const { sender, view, r, scope } = viewed();
  const t = Object.assign(scope.noTimes(), { takeoff: 60, landing: 3600 });
  const flight = (number, name) => ({
    number,
    name,
    times: t,
    at: { name: "EDBB", full: "", info: "" },
    flown: FLOWN,
    log: null,
    repeats: false,
  });
  const flights = (earlier, turns = 1) =>
    sender.flightsShown.set({ earlier, name: "", routes: [], turns });
  const el = r.flights.instance;
  const tap = (number) =>
    el.listeners.click({
      target: { getAttribute: (a) => (a === "data-flight" ? number : null) },
    });
  const back = () => r.flightPage.instance.classes.has("sdc-back");
  assert.equal(el.style.display, "none");

  // A change during a tap, which may be of a button, waits for its end.
  r.root.instance.listeners.mousedown();
  flights([flight(3, "EDAA-<EDBB>")]);
  assert.equal(el.style.display, "none");
  r.root.instance.listeners.mouseup();
  flights([flight(3, "EDAA-<EDBB>"), flight(4, "EDBB-EDBB")]);
  assert.equal(
    el.innerHTML.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|"),
    "|3 EDAA-&lt;EDBB&gt;|Landed 01:00Z|4 EDBB-EDBB|Landed 01:00Z|This flight|Now|",
  );
  assert.ok(!back());

  tap("3");
  assert.ok(back());
  assert.equal(view.lookedAt().number, 3);
  assert.match(r.landed.instance.innerHTML, /Landed at EDBB/);
  // Without a route there is no pilot log.
  assert.equal(r.logBox.instance.style.display, "none");
  tap("5");
  assert.ok(!back());
  assert.equal(r.landedCard.instance.style.display, "none");
  assert.equal(r.logBox.instance.style.display, "");

  tap("4");
  sender.times.set(Object.assign(scope.noTimes(), { engineStart: 4000 }));
  assert.ok(back());
  flights(sender.flightsShown.get().earlier, 9);
  assert.ok(!back());

  // So does a tap on the status line, for a part of the page.
  tap("4");
  assert.ok(back());
  view.pick("flight");
  assert.ok(back());
  for (const name of ["live", "main"]) {
    r[name].instance.getBoundingClientRect = () => ({ top: 0 });
  }
  view.pick("flight", "live");
  assert.ok(!back());

  // What the page has of now goes by its style.
  assert.match(
    scope.STYLE.replace(/\s+/g, " "),
    /\.sdc-back \.sdc-now \{ display: none !important; \}/,
  );
  for (const name of [
    "nextRouteCard",
    "nextCard",
    "live",
    "calls",
    "approachCard",
    "fieldNow",
    "metarCard",
    "times",
  ]) {
    assert.match(r[name].instance.props.class, / sdc-now$/, name);
  }
});

test("landedHtml: where and when the aircraft landed, and the flight summed up once it is, beside its plan", () => {
  const { landedHtml, noTimes } = app();
  const text = (t, at, flown) => landedLines(landedHtml(t, at, flown));
  const t = Object.assign(noTimes(), { takeoff: 3600, landing: 6060 });
  const levels = [
    { altFt: 4500, kt: 115, kias: 106, gph: 8.4, flowGph: 8.4, minutes: 13 },
    { altFt: 6500, kt: 117, kias: 104, gph: 8, flowGph: 0, minutes: 25 },
  ];
  const flown = Object.assign({}, FLOWN, {
    planned: { sec: 2100, fuel: 23.6, nm: 70 },
    fuelGal: 6.4,
    nm: 73.4,
    landings: [{ ago: 0, fpm: 163, kias: 58, cross: 6, head: -11, notes: [] }],
    levels,
    parts: { wind: 330, way: 0, climb: 60, speed: -30, paused: 0 },
    route: {
      fuelUnit: "L",
      performance: {
        cruise: "<b>",
        trueAirspeed: true,
        entries: [{ levelFt: 0, kt: 110, burn: 30 }],
      },
    },
  });
  assert.equal(landedHtml(noTimes(), null, null), "");
  // Before the flight started anew is over.
  assert.equal(landedHtml(noTimes(), null, flown), "");
  // Nor before it is summed up: it may be a touch and go.
  assert.equal(landedHtml(t, { name: "AD02", full: "" }, null), "");
  assert.deepEqual(text(t, { name: "AD02", full: "West <1>" }, FLOWN), [
    "Landed at AD02 \u00b7 01:41Z \u00b7 West &lt;1&gt;",
    "Flight time 0:41",
  ]);
  // The block times below, each once.
  assert.match(
    landedHtml(t, null, FLOWN),
    /<div class="sdc-rule"><\/div><div class="sdc-lines">/,
  );
  const times = (o) =>
    landedHtml(Object.assign({}, t, o), null, FLOWN)
      .split('<div class="sdc-rule">')[1]
      .match(/sdc-label">[^<]*/g)
      .map((m) => m.slice(11));
  assert.deepEqual(times({}), ["Takeoff", "Landing"]);

  // Beside the plan, each difference that of the values as shown; the
  // cruise held longest.
  assert.deepEqual(text(t, { name: "AD02", full: "ad02" }, flown), [
    "Landed at AD02 5 of 5 stars \u00b7 01:41Z",
    "Soft \u00b7 58 KIAS \u00b7 6 kt crosswind \u00b7 11 kt tailwind",
    "163 ft/min",
    "| Flown | Planned | Difference",
    "Flight time | 0:41 | 0:35 | +6 min",
    "headwind +5 min \u00b7 climb +1 min",
    "Fuel used L | 24.2 | 23.6 | +0.6",
    "Distance NM | 73 | 70 | +3",
    "Cruise kt TAS | 117 | 110 | +7",
    "Fuel burn L/h | 30.3 | 30.0 | +0.3",
    "at 6,500 ft, over 25 min",
    "To plan with it, type 117 kt TAS and 30.3 L/h at 6,500 ft into SkyDemon's cruise profile &lt;b&gt;",
  ]);
  // Without the plan's times, fuel or cruise: a dash, no difference.
  assert.deepEqual(
    text(
      t,
      null,
      Object.assign({}, flown, {
        planned: { sec: null, fuel: null, nm: 70 },
        route: { fuelUnit: "L", performance: null },
        landings: FLOWN.landings,
      }),
    ).slice(2),
    [
      "Flight time | 0:41 | \u2013 |",
      "Fuel used L | 24.2 | \u2013 |",
      "Distance NM | 73 | 70 | +3",
      "Cruise kt TAS | 117 | \u2013 |",
      "Fuel burn L/h | 30.3 | \u2013 |",
      "at 6,500 ft, over 25 min",
    ],
  );
  // What isn't known has no row.
  assert.deepEqual(
    text(
      t,
      null,
      Object.assign({}, flown, {
        fuelGal: null,
        nm: null,
        levels: [],
        parts: null,
        landings: FLOWN.landings,
      }),
    ).slice(2),
    ["Flight time | 0:41 | 0:35 | +6 min"],
  );

  // By no route: figures, each level cruised at, without what to type into
  // SkyDemon.
  const alone = Object.assign({}, flown, { planned: null, route: null });
  assert.deepEqual(text(t, null, alone).slice(1), [
    "Soft \u00b7 58 KIAS \u00b7 6 kt crosswind \u00b7 11 kt tailwind",
    "163 ft/min",
    "Flight time 0:41",
    "Fuel used 24.2 L",
    "Distance 73 NM",
    "At 4,500 ft, over 13 min 115 kt TAS, 31.8 L/h",
    "At 6,500 ft, over 25 min 117 kt TAS, 30.3 L/h",
  ]);

  // From the blocks to the blocks, once on them again.
  t.offBlocks = 3300;
  assert.doesNotMatch(landedHtml(t, null, FLOWN), /Block time/);
  t.onBlocks = 6360;
  assert.deepEqual(text(t, null, FLOWN), [
    "Landed \u00b7 01:41Z",
    "Flight time 0:41",
    "Block time 0:51",
  ]);
  assert.deepEqual(times({}), [
    "Off blocks",
    "Takeoff",
    "Landing",
    "On blocks",
  ]);
  assert.ok(text(t, null, flown).includes("Block time | 0:51 | \u2013 |"));
  // Started in the air: no flight time.
  t.offBlocks = t.onBlocks = t.takeoff = null;
  assert.deepEqual(text(t, null, Object.assign({}, FLOWN, { fuelGal: 6.4 })), [
    "Landed \u00b7 01:41Z",
    "Fuel used 24.2 L",
  ]);
});

test("the flight and block time are those between the times shown beside them, whatever their seconds", () => {
  const { timesHtml, landedHtml, noTimes } = app();
  const day = 86400;
  for (const [from, to, said] of [
    // 00:01:55 to 00:11:20, 9.4 minutes.
    [115, 680, ["00:01Z", "00:11Z", "0:10"]],
    // 00:01:05 to 00:10:55, 9.8 minutes.
    [65, 655, ["00:01Z", "00:10Z", "0:09"]],
    // Over midnight, and to one a little before it, see secondsBetween.
    [day - 61.5, 119.5, ["23:58Z", "00:01Z", "0:03"]],
    [600, 598, ["00:10Z", "00:09Z", "0:00"]],
  ]) {
    const [out, back, long] = said;
    const t = Object.assign(noTimes(), {
      offBlocks: from,
      takeoff: from,
      landing: to,
      onBlocks: to,
    });
    const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/ +/g, " ");
    const times = `Off blocks ${out} Takeoff ${out} Landing ${back} On blocks ${back}`;
    const spans = `Flight time ${long} Block time ${long}`;
    assert.equal(text(timesHtml(t)), ` ${times} ${spans} `);
    assert.equal(
      text(landedHtml(t, null, FLOWN)),
      ` Landed ${back} ${spans} ${times} `,
    );
    // Also beside a plan without a time.
    const planned = { sec: null, fuel: null, nm: null };
    assert.ok(
      text(landedHtml(t, null, { ...FLOWN, planned })).includes(
        ` Flight time ${long} \u2013 `,
      ),
    );
  }
});

test("splitHtml: why it took longer in whole minutes that add up to the difference, the largest first", () => {
  const { splitHtml } = app();
  const text = (wind, way, climb, speed, by) =>
    splitHtml({ wind, way, climb, speed, paused: 0 }, by).replace(
      /<[^>]*>/g,
      "",
    );
  assert.equal(text(150, 20, 10, 0, 1), "");
  assert.equal(text(0, 0, 0, 0, 0), "");
  assert.equal(splitHtml(null, 9), "");
  assert.equal(text(100, 20, 10, 0, 2), "headwind +2 min");
  // What rounding leaves goes to those nearest the next minute.
  assert.equal(
    text(100, 95, 85, 80, 6),
    "headwind +2 min \u00b7 longer way +2 min \u00b7 climb +1 min \u00b7 slower +1 min",
  );
  assert.equal(
    text(-100, -80, 0, 30, -3),
    "tailwind \u22122 min \u00b7 shorter way \u22121 min",
  );
  assert.equal(
    text(-300, 60, -60, -90, -7),
    "tailwind \u22125 min \u00b7 faster \u22122 min \u00b7 longer way +1 min \u00b7 climb \u22121 min",
  );
});

test("profileHtml: the cruise as planned, true or indicated, the climb and descent", () => {
  const { profileHtml } = app();
  const route = {
    fuelUnit: "L",
    levelFt: 4500,
    points: [],
    performance: {
      cruise: "<i>65 %</i>",
      trueAirspeed: false,
      entries: [{ levelFt: 0, kt: 105, burn: 30 }],
      climbFpm: 700,
      climbFpmCeiling: 300,
      ceilingFt: "<img src=x>",
      climbKias: 75,
      descentFpm: 500,
      descentKias: 90,
    },
  };
  const html = profileHtml(route);
  assert.ok(!html.includes("<i>") && !html.includes("<img"), html);
  assert.ok(
    html.includes(
      "Cruise &lt;i&gt;65 %&lt;/i&gt;: 105 KIAS, 30.0 L/h (7.9 gal/h) at 4,500 ft",
    ),
    html,
  );
  assert.ok(html.includes("Descent 500 fpm at 90 KIAS"), html);
  assert.equal(profileHtml({ performance: null }), "");
});

test("routeHtml: short legs, the fuel planned to be left, ATD, fuel below 0", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "<b>Test</b>",
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 0.005, levelFt: 1000 },
      { lat: 0, lon: 1.005, levelFt: 1000 },
    ],
    loads: [{ name: "Fuel", fuel: true, amount: 18 }],
    performance: {
      trueAirspeed: false,
      taxiFuel: 2,
      entries: [{ levelFt: 0, kt: 100, burn: 30 }],
    },
  };
  const d = { route, legs: legsOf(route, [null, null, null]) };
  const live = {
    routeId: "r",
    legIndex: 2,
    lbsPerGallon: 6,
    at: [null, null, { ete: 600, eta: 3600, fuel: -1 }],
    passed: [3000, 3060, null],
  };
  const html = routeHtml(d, live, null, null, true);
  // The name is in the points' heading, escaped.
  assert.ok(
    html.includes('<td class="sdc-point">&lt;b&gt;Test&lt;/b&gt;<'),
    html,
  );
  for (const text of [
    // 0.3 NM to a tenth.
    "<td>1,000</td><td>090</td><td>0.3</td>",
    // 18 L, less 2 L to taxi, less the legs'.
    '<td>00:50Z<div class="sdc-pos">ATD</div></td><td><span class="sdc-dim">16.0</span></td>',
    '<td>00:51Z</td><td><span class="sdc-dim">15.9</span></td>',
    '<span class="sdc-low">-1.7</span>',
    '<tr class="sdc-leg sdc-passed" data-point="0"><td class="sdc-to">N0000.0 E00000.0</td>',
    '<span class="sdc-low">-3.8</span>',
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
});

test("routeHtml: a navaid's frequency below its ident, an airport's frequencies at a tap", () => {
  const { routeHtml, legsOf, facilityInfo } = app();
  const airport = {
    icao: "A      EDDP ",
    lat: 0,
    lon: 0,
    altitude: 141,
    runways: [{ elevation: 140 }],
    frequencies: [
      { type: 1, freqMHz: 126.105, name: "ATIS" },
      { type: 6, freqMHz: 121.1, name: "TWR" },
    ],
  };
  const afis = {
    icao: "A      EDAQ ",
    altitude: 30.48,
    frequencies: [{ type: 4, freqMHz: 122.6, name: "Halle Info" }],
  };
  const vor = { icao: "VED    LEG  ", freqMHz: 115.95, lat: 0, lon: 1 };
  const ndb = { icao: "NEB    HAL  ", freqMHz: 345, lat: 0, lon: 2 };
  assert.equal(facilityInfo(airport), "ATIS 126.105 · TWR 121.100 · 463 ft");
  assert.equal(
    facilityInfo(airport, true),
    "TWR 121.100 · ATIS 126.105 · 463 ft",
  );
  assert.equal(facilityInfo(afis), "AFIS 122.600 · 100 ft");
  // Without an ATIS its AWOS, else its ASOS, as the cockpit set-up.
  const asos = { type: 13, freqMHz: 119.275, name: "ASOS" };
  const awos = { type: 12, freqMHz: 118.325, name: "AWOS" };
  for (const [more, info] of [
    [[asos], "ASOS 119.275"],
    [[asos, awos], "AWOS 118.325"],
    [[awos, { type: 1, freqMHz: 126.105, name: "ATIS" }], "ATIS 126.105"],
  ]) {
    assert.equal(
      facilityInfo(
        Object.assign({}, afis, { frequencies: afis.frequencies.concat(more) }),
      ),
      info + " · AFIS 122.600 · 100 ft",
    );
  }
  // Without a Tower, CTAF or Unicom, its FSS named after it, as the
  // cockpit set-up's Radio, as at EDMK; not one of another name.
  const edmk = {
    icao: "A      EDMK ",
    name: "KEMPTEN-DURACH",
    frequencies: [
      { type: 11, freqMHz: 128.95, name: "LANGEN INFORMATION" },
      { type: 11, freqMHz: 124.005, name: "KEMPTEN" },
    ],
  };
  assert.equal(facilityInfo(edmk), "RADIO 124.005");
  // Before a Multicom, as the set-up tunes it, but after a Tower.
  const multicom = { type: 2, freqMHz: 122.9, name: "MULTICOM" };
  edmk.frequencies.push(multicom);
  assert.equal(facilityInfo(edmk), "RADIO 124.005");
  edmk.frequencies.push({ type: 6, freqMHz: 118.1, name: "TOWER" });
  assert.equal(facilityInfo(edmk), "TWR 118.100");
  // One named a FIS's as AFIS, as a CTAF so named would be.
  const lklt = {
    icao: "A      LKLT ",
    name: "PRAHA LETNANY",
    city: "Praha",
    frequencies: [
      { type: 11, freqMHz: 124.6, name: "PRAHA INFORMATION" },
      { type: 11, freqMHz: 122.6, name: "LETNANY INFORMATION" },
    ],
  };
  assert.equal(facilityInfo(lklt), "AFIS 122.600");
  // Before a Unicom that is another's FIS.
  const unicom = { type: 3, freqMHz: 128.95, name: "LANGEN INFORMATION" };
  assert.equal(
    facilityInfo(
      Object.assign({}, edmk, { frequencies: [unicom, edmk.frequencies[1]] }),
    ),
    "RADIO 124.005",
  );
  // Without the field's own FSS, the Multicom; without that, none.
  edmk.frequencies = [edmk.frequencies[0], multicom];
  assert.equal(facilityInfo(edmk), "MULTICOM 122.900");
  edmk.frequencies.pop();
  assert.equal(facilityInfo(edmk), "");
  // A frequency listed twice, as at EDAQ, on the 25 kHz grid and as the
  // 8.33 kHz channel of the same frequency: by the channel.
  const edaq = {
    icao: "A      EDAQ ",
    frequencies: [
      { type: 11, freqMHz: 135.155, name: "OPPIN" },
      { type: 6, freqMHz: 135.15, name: "Oppin Info" },
      { type: 1, freqMHz: 118.75, name: "ATIS" },
    ],
  };
  assert.equal(facilityInfo(edaq), "ATIS 118.750 · TWR 135.155");
  edaq.frequencies.push({ type: 4, freqMHz: 118.755, name: "CTAF" });
  assert.equal(facilityInfo(edaq), "ATIS 118.755 · TWR 135.155");
  assert.equal(facilityInfo(vor), "115.95");
  assert.equal(facilityInfo(ndb), "345 kHz");
  assert.equal(facilityInfo({ icao: "WED    ERUKI" }), "");
  // Of a newer framework, by the kind its IcaoValue tells, without icao.
  const value = { __Type: "JS_ICAO", type: "V", region: "ED", ident: "LEG" };
  assert.equal(facilityInfo({ icaoStruct: value, freqMHz: 115.95 }), "115.95");

  const route = {
    id: "r",
    name: "Test",
    points: [
      { lat: 0, lon: 0, aerodrome: true },
      { lat: 0, lon: 1 },
      { lat: 0, lon: 2 },
    ],
  };
  const legs = legsOf(route, [airport, vor, ndb]);
  const html = routeHtml({ route, legs }, null, 0);
  // Its elevation is in its row, see below.
  assert.ok(
    html.includes(
      '<tr class="sdc-more"><td colspan="6">' +
        '<div class="sdc-buttons sdc-freqs">' +
        sdcFreq("com 121.100", "TWR 121.100") +
        sdcFreq("atis 126.105", "ATIS 126.105") +
        "</div></td>",
    ),
    html,
  );
  assert.ok(
    html.includes('LEG<div class="sdc-pos">' + sdcList("115.95") + "</div>"),
    html,
  );
});

test("routeHtml: the elevations of the route's ends among its altitudes, dim, where known", () => {
  const { routeHtml, legsOf } = app();
  const field = (altitude) => ({ icao: "A      EDAA ", altitude });
  const [low, between, high] = [field(141), field(200), field(396.24)];
  const point = (lon, levelFt) => ({ lat: 0, lon, levelFt, aerodrome: true });
  // The rows' cells of the altitude, and what is open below the point.
  const shown = (facs, open = null, levelFt = 4500, details = {}) => {
    const points = [point(0, 0), point(1, 4500), point(2, levelFt)];
    const route = { id: "r", name: "Test", points };
    const d = Object.assign({ route, legs: legsOf(route, facs) }, details);
    const html = routeHtml(d, null, open);
    const cells = html
      .split('<tr class="sdc-leg"')
      .slice(1)
      .map((row) => row.split("<td")[2].replace(/^[^>]*>|<\/td>$/g, ""));
    const more = /<tr class="sdc-more">.*?<\/tr>/.exec(html);
    return { html, cells, more: more ? more[0] : "" };
  };
  const dim = (text) => '<span class="sdc-dim">' + text + "</span>";
  const all = [low, between, high];
  const { html, cells } = shown(all);
  assert.deepEqual(cells, [
    dim("463"),
    "4,500",
    '4,500<div class="sdc-pos">' + dim("1,300") + "</div>",
  ]);
  // The name of the last ends before it.
  assert.equal(html.split(" sdc-lands").length, 2);
  assert.match(
    html.split('data-point="2"')[1],
    /^><td class="sdc-to sdc-lands/,
  );
  // On the first line without an altitude to fly at.
  const without = shown(all, null, 0);
  assert.equal(without.cells[2], dim("1,300"));
  assert.doesNotMatch(without.html, /sdc-lands/);
  // Not said again below the row, but of a point between them.
  assert.doesNotMatch(shown(all, 0).more, / ft</);
  assert.match(shown(all, 1).more, />656 ft</);
  assert.doesNotMatch(shown(all, 2).more, / ft</);
  // At sea level, and below it.
  assert.deepEqual(shown([field(0), between, field(-3.35)], null, 0).cells, [
    dim("0"),
    "4,500",
    dim("-11"),
  ]);
  // Not known.
  const unknown = shown([null, null, null]);
  assert.deepEqual(unknown.cells, ["", "4,500", "4,500"]);
  assert.doesNotMatch(unknown.html, /sdc-lands/);
  // A limit has its place: then it is said below the row.
  const ft = { ft: 1350, flightLevel: false };
  const limits = [null, null, { over: ft, under: ft, speed: null }];
  const limited = shown(all, 2, 0, { limits });
  assert.match(limited.cells[2], /^<div class="sdc-limit">/);
  assert.doesNotMatch(limited.cells[2], /1,300/);
  assert.match(limited.more, />1,300 ft</);
});

test("facilityInfo: an airport's frequencies in the order called, at the start and elsewhere, by the set-up's rules, each once", () => {
  const { facilityInfo } = app();
  const info = (frequencies, ...at) =>
    facilityInfo(
      {
        icao: "A      EDAA ",
        frequencies: frequencies.map(([type, freqMHz, name = ""]) => ({
          type,
          freqMHz,
          name,
        })),
      },
      ...at,
    );
  const big = [
    [9, 127.955],
    [8, 120.855],
    [8, 124.455],
    [6, 118.755],
    [6, 119.755],
    [5, 121.905],
    [5, 121.705, "APRON"],
    [7, 121.855],
    [1, 126.105, "ARR ATIS"],
    [1, 123.13, "DEP ATIS"],
    [11, 126.95, "LANGEN INFORMATION"],
  ];
  const out = "DEL 121.855 · APRON 121.705 · GND 121.905 · TWR 118.755";
  const back = "TWR 118.755 · GND 121.905 · APRON 121.705";
  const alone = [
    [7, 121.7],
    [8, 125.1],
    [4, 122.8, "Test Radio"],
  ];
  for (const [frequencies, starts, vfr, want] of [
    [big, true, true, out + " · ATIS 123.130"],
    [big, true, false, out + " · DEP 127.955 · ATIS 123.130"],
    [big, false, true, "ATIS 126.105 · APP 120.855 · " + back],
    // At a field of its own station alone, VFR, that one.
    [alone, true, true, "RADIO 122.800"],
    [alone, true, false, "DEL 121.700 · RADIO 122.800"],
    [alone, false, true, "RADIO 122.800"],
    [alone, false, false, "APP 125.100 · RADIO 122.800"],
    // One frequency of two, by the first called, but not the ATIS's.
    [
      [
        [5, 118.105],
        [6, 118.105],
        [1, 118.1],
      ],
      true,
      true,
      "GND 118.105",
    ],
    [
      [
        [5, 118.105],
        [6, 118.105],
        [1, 118.105],
      ],
      false,
      true,
      "TWR 118.105",
    ],
    // Only the weather shows where no COM radio tunes it.
    [
      [
        [1, 115.95],
        [6, 257.8],
        [6, 118.1],
      ],
      true,
      true,
      "TWR 118.100 · ATIS 115.950",
    ],
    [[], true, true, ""],
  ]) {
    assert.equal(info(frequencies, starts, vfr), want);
  }
});

test("view: the start's point is open by itself while it is called, unless the pilot closed it, the frequencies of where the aircraft arrives stand above the log, and nothing moves during a tap", () => {
  const { scope, sender, r, timers } = viewed();
  const d = routeDetails(scope, ROUTE);
  Object.assign(d.legs, { fromPos: "", fromInfo: "GND 121.905" });
  Object.assign(d.legs.legs[1], { toPos: "", toInfo: "TWR 118.755" });
  sender.details.set(d);
  const log = r.log.instance;
  const tap = (n) =>
    log.listeners.click({
      target: { getAttribute: (a) => (a === "data-point" ? n : null) },
    });
  const open = () =>
    [
      ...log.innerHTML.matchAll(
        /data-point="(\d)">(?:(?!<tr).)*<tr class="sdc-more/g,
      ),
    ].map((m) => m[1]);
  // The airport and the frequencies above the log, null for none.
  const calls = () => {
    const { innerHTML, style } = r.calls.instance;
    const [, name] = /sdc-label">([^<]*)</.exec(innerHTML) || [];
    const tune = [...innerHTML.matchAll(/data-tune="([^"]*)"/g)];
    return style.display === "none" ? null : [name, ...tune.map((m) => m[1])];
  };
  const called = (of, more) =>
    sender.called.set(
      of && Object.assign({ of, name: "", info: "" }, more || {}),
    );
  assert.deepEqual(open(), []);
  called("start");
  assert.deepEqual(open(), ["0"]);
  assert.equal(calls(), null);
  // Another beside it, which stays as it closes by itself.
  tap("1");
  assert.deepEqual(open(), ["0", "1"]);
  called(null);
  assert.deepEqual(open(), ["1"]);
  tap("1");
  // Closed by the pilot, and opened again, it is theirs.
  called("start");
  tap("0");
  assert.deepEqual(open(), []);
  called(null);
  called("start");
  assert.deepEqual(open(), []);
  tap("0");
  called(null);
  assert.deepEqual(open(), ["0"]);
  tap("0");
  // Not under the finger.
  const root = r.root.instance;
  root.listeners.mousedown();
  called("end");
  assert.equal(calls(), null);
  root.listeners.mouseup();
  timers.at(-1)[0]();
  const END = [d.legs.legs[1].to, "com 118.755"];
  assert.deepEqual(calls(), END);
  assert.deepEqual(open(), []);
  tap("2");
  assert.deepEqual(open(), ["2"]);
  tap("2");
  // With the FIS behind them, in the log no more.
  sender.live.set({ fis: { mhz: 126.95, name: "Info" }, gs: 90 });
  assert.deepEqual(calls(), END.concat("com 126.950"));
  assert.doesNotMatch(log.innerHTML, /126\.950/);
  sender.live.set(null);
  // The alternate below the others, only while it is called.
  const info = "ATIS 126.105 · TWR 119.355 · 289 ft";
  called("alternate", { name: "AD03", info });
  assert.deepEqual(calls(), ["AD03", "atis 126.105", "com 119.355"]);
  assert.deepEqual(open(), []);
  tap("3");
  assert.deepEqual(open(), ["3"]);
  assert.match(
    log.innerHTML,
    />AD03<.*>Alternate<.*289\sft.*>TWR<.*>119\.355</,
  );
  tap("3");
  assert.deepEqual(open(), []);
  assert.match(log.innerHTML, />AD03</);
  // One the sim knows nothing of has no row.
  called("alternate", { name: "AD03" });
  assert.equal(calls(), null);
  assert.doesNotMatch(log.innerHTML, />AD03</);
  called("alternate", { name: "AD03", info });
  // Ahead, as the others flown to.
  sender.live.set({
    routeId: ROUTE.id,
    legIndex: 2,
    at: [null, null, { nm: 9, ete: 300, eta: 5400, fuel: 10 }],
    passed: [3600, 3660, null],
    gs: 90,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
    low: "",
  });
  assert.match(log.innerHTML, /<tr class="sdc-leg" data-point="3">/);
  sender.live.set(null);
  called("end");
  assert.deepEqual(calls(), END);
  assert.doesNotMatch(log.innerHTML, />AD03</);
  // None without a frequency to tap.
  d.legs.legs[1].toInfo = "189 ft";
  sender.details.set(Object.assign({}, d));
  assert.equal(calls(), null);
  // Each flight anew.
  called("start");
  tap("0");
  sender.page.set(pageState({ flight: 1 }));
  assert.deepEqual(open(), ["0"]);
});

/** The elements of a tree whose own text is text. */
function withText(el, text) {
  if (!el || !Array.isArray(el.children)) {
    return [];
  }
  const own = el.children.includes(text) ? [el] : [];
  return own.concat(...el.children.map((c) => withText(c, text)));
}

/**
 * The app's class, as the EFB takes it, in a scope with globals: { App,
 * scope, logged }.
 */
function efbApp(globals) {
  let App = null;
  const quiet = quietConsole();
  const scope = app(
    {},
    Object.assign(
      {
        console: quiet.console,
        msfssdk: {
          DisplayComponent: class {
            constructor(props) {
              this.props = props;
            }
            onAfterRender() {}
          },
          Subject: LiveSubject,
          FSComponent,
          FacilityLoader: class {},
          FacilityRepository: { getRepository: () => ({}) },
        },
        EFB_API: {
          use: (cls) => {
            App = cls;
          },
        },
      },
      globals,
    ),
  );
  scope.Sender.prototype.start = function () {};
  return { App, scope, logged: quiet.logged };
}

test("App: says once as it is installed that it found the EFB's hooks, also for SkyDemonConnect's log", async () => {
  const { App, scope, logged } = efbApp({ Coherent: { trigger: () => {} } });
  const notifications = {
    addNotification: () => {},
    deletePermanentNotification: () => {},
  };
  const a = new App();
  await a._install({ bus: {}, notificationManager: notifications });
  assert.equal(a.sender.notifications, notifications);
  const text =
    "notifications (addNotification), notification withdrawal" +
    " (deletePermanentNotification), app installed (Coherent.trigger): found";
  const lines = logged.log.filter((l) => l.includes(" hooks: "));
  assert.deepEqual(lines, ["[SkyDemonConnect] EFB hooks: " + text]);
  // Once, with the next request.
  assert.deepEqual(plain(scope.takeNotes()), ["hooks: " + text]);
  assert.deepEqual(plain(scope.takeNotes()), []);
  assert.deepEqual(logged.error, []);
});

test("App: without the EFB's withdrawal of notifications, it says so once, and an offer's notification stays, without an error", async () => {
  const { App, scope, logged } = efbApp({ Coherent: { trigger: () => {} } });
  const added = [];
  const notifications = { addNotification: (n) => added.push(n) };
  const a = new App();
  await a._install({ bus: {}, notificationManager: notifications });
  assert.equal(a.sender.notifications, notifications);
  const text =
    "notifications (addNotification), app installed (Coherent.trigger):" +
    " found; notification withdrawal (deletePermanentNotification): not" +
    " found, an offer's notification stays";
  const lines = logged.log.filter((l) => l.includes(" hooks: "));
  assert.deepEqual(lines, ["[SkyDemonConnect] EFB hooks: " + text]);
  assert.deepEqual(plain(scope.takeNotes()), ["hooks: " + text]);
  // Offered, then taken back: it stays.
  a.sender.offered = a.sender.notify("Saved", "info", "Route");
  assert.equal(added.length, 1);
  a.sender.withdraw();
  assert.equal(a.sender.offered, null);
  assert.deepEqual(logged.error, []);
});

for (const [what, coherent] of [
  ["no Coherent, as outside the sim", undefined],
  ["a Coherent without its trigger", {}],
]) {
  test(
    "App: without the EFB's hooks, with " +
      what +
      ", it says so once, and goes without notifications",
    async () => {
      // Notifications of another kind, e.g. after an update of the EFB.
      const { App, scope, logged } = efbApp({ Coherent: coherent });
      const a = new App();
      await a._install({ bus: {}, notificationManager: { add: () => {} } });
      assert.equal(a.isReady, true);
      assert.equal(a.sender.notifications, null);
      assert.equal(a.sender.notify("Saved", "info"), null);
      const text =
        "notifications (addNotification): not found, none, the page alone" +
        " says what they would; notification withdrawal" +
        " (deletePermanentNotification): not found, an offer's notification" +
        " stays; app installed (Coherent.trigger): not found, the EFB isn't" +
        " told that the app is installed";
      const lines = logged.log.filter((l) => l.includes(" hooks: "));
      assert.deepEqual(lines, ["[SkyDemonConnect] EFB hooks: " + text]);
      assert.deepEqual(plain(scope.takeNotes()), ["hooks: " + text]);
      assert.deepEqual(logged.error, []);
    },
  );
}

test("App: installed once, it starts its Sender and renders the view of it", async () => {
  let App = null;
  const triggered = [];
  const scope = app(
    {},
    {
      msfssdk: {
        DisplayComponent: class {
          constructor(props) {
            this.props = props;
          }
          onAfterRender() {}
        },
        Subject: LiveSubject,
        FSComponent,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: {
        use: (cls) => {
          App = cls;
        },
      },
      Coherent: { trigger: (...a) => triggered.push(a) },
    },
  );
  const started = [];
  scope.Sender.prototype.start = function () {
    started.push(this);
  };
  const a = new App();
  assert.equal(a.isReady, false);
  assert.equal(a.favoriteIndex, -1);
  const notifications = {
    addNotification: () => {},
    deletePermanentNotification: () => {},
  };
  await a._install({
    bus: {},
    notificationManager: notifications,
    favoriteIndex: 2,
    options: { isSearchable: false },
  });
  assert.equal(a.isReady, true);
  assert.deepEqual(started, [a.sender]);
  assert.equal(a.sender.notifications, notifications);
  assert.equal(a.notificationManager, notifications);
  assert.equal(a.favoriteIndex, 2);
  a.favoriteIndex = 3;
  assert.equal(a.favoriteIndex, 3);
  assert.equal(a.getIsSearchable(), false);
  assert.equal(a.getIsFavoritable(), true);
  assert.equal(a.name, "SkyDemonConnect");
  assert.equal(a.internalName, "SkyDemonConnect");
  assert.match(a.icon, /SkyDemonConnect\/icon\.svg$/);
  assert.equal(a.compatibleAircraftModels, undefined);
  assert.equal(triggered.length, 1);
  assert.deepEqual(triggered[0].slice(0, 3), [
    "EFB_APP_INSTALLED",
    "SkyDemonConnect",
    "SkyDemonConnect",
  ]);
  assert.equal(triggered[0][4], a.getVersion());
  // Once only: the EFB installs each app once.
  await assert.rejects(a._install({ bus: {} }), /already installed/);
  assert.equal(started.length, 1);
  // The view of its Sender.
  assert.equal(a.render().props.sender, a.sender);
});

test("view: File on VATSIM, Plan in SimBrief and Open in Navigraph Charts in one row of the route's card, shown as a route can open them", () => {
  const { sender, view, tree } = viewed();
  const tapped = [];
  sender.fileOnVatsim = () => tapped.push("VATSIM");
  sender.planInSimBrief = () => tapped.push("SimBrief");
  sender.openInCharts = () => tapped.push("Charts");
  const r = view.refs;
  // The page's style first, its parts, and its end, a space clear of the
  // EFB's buttons.
  assert.equal(tree.children[0].tag, "style");
  assert.deepEqual(tree.children.slice(1), [r.main.instance, r.end.instance]);
  assert.equal(tree.children.at(-1).props.class, "sdc-end");

  const [file] = withText(tree, "File on VATSIM");
  const [plan] = withText(tree, "Plan in SimBrief");
  const [charts] = withText(tree, "Open in Navigraph Charts");
  assert.ok(file && plan && charts);
  // In a card of their own, what one of them said below them; the routes of a
  // file of several and Use this route in the route's.
  const buttons = r.buttons.instance;
  const line = r.fileLine.instance;
  const routes = r.fileRoutes.instance;
  const use = r.useButtons.instance;
  const has = (card, ...parts) =>
    parts.every(
      (el, i) => r[card].instance.children.slice(-parts.length)[i] === el,
    );
  assert.ok(has("planCard", routes, r.sendRow.instance, use));
  assert.ok(has("importCard", buttons, line, r.importPart.instance));
  assert.deepEqual(buttons.children, [file, plan, charts]);
  assert.equal(buttons.props.class, "sdc-buttons");
  assert.equal(plan.props.class, "sdc-button");

  // No route: neither the buttons' row, nor their line.
  assert.equal(buttons.style.display, "none");
  assert.equal(line.style.display, "none");
  assert.equal(use.style.display, "none");

  // A route: the buttons, the line once they said something.
  sender.canFile.set(true);
  assert.equal(buttons.style.display, "");
  assert.equal(line.style.display, "none");

  plan.listeners.click();
  file.listeners.click();
  charts.listeners.click();
  assert.deepEqual(tapped, ["SimBrief", "VATSIM", "Charts"]);

  // Of a file of one, no row of its routes.
  assert.equal(routes.style.display, "none");

  // What it said, escaped, stays when the route goes, the buttons' row
  // doesn't, so no gap is left for it.
  sender.fileStatus.set("SimBrief: <opened>");
  sender.canFile.set(false);
  assert.equal(line.innerHTML, sdcItem("", "SimBrief: &lt;opened&gt;"));
  assert.equal(line.style.display, "");
  assert.equal(buttons.style.display, "none");
});

test("view: of a file of several, a row of its routes above File on VATSIM and Plan in SimBrief picks the one they open with", () => {
  const { scope, sender, view } = viewed();
  const routes = view.refs.fileRoutes.instance;
  assert.equal(routes.props.class, "sdc-buttons");

  // Route 1 of 2 handed out: the row, with it picked.
  sender.files.takeIn(
    Object.assign({}, ROUTE, {
      routeNumber: 1,
      routeCount: 3,
      formRoutes: [
        { number: 1, name: "EDMK-EDNV" },
        { number: 3, name: "" },
      ],
    }),
  );
  assert.equal(routes.style.display, "");
  const names = () =>
    routes.innerHTML
      .replace(/<div class="sdc-button/g, "\n$&")
      .replace(/<\/div><div class="sdc-hint">/g, ": ")
      .replace(/<[^>]*>/g, "")
      .slice(1);
  assert.match(
    routes.innerHTML,
    /^<div class="sdc-button sdc-route sdc-picked" data-route="1"><div class="sdc-name">1 EDMK-EDNV</,
  );
  assert.match(
    routes.innerHTML,
    /<div class="sdc-button sdc-route" data-route="3"><div class="sdc-name">Route 3</,
  );
  // Which of them the flight has: none while no route counts for it.
  assert.equal(names(), "1 EDMK-EDNV: Not in use\nRoute 3: Not in use");
  sender.details.set(routeDetails(scope, ROUTE));
  assert.equal(names(), "1 EDMK-EDNV: For this flight\nRoute 3: Not in use");
  sender.sent.set(true);
  assert.equal(names(), "1 EDMK-EDNV: In the avionics\nRoute 3: Not in use");
  sender.sent.set(false);
  // Flown, and only still shown after the turnaround: none of them.
  sender.keptFlown = { id: ROUTE.id, takeoffs: 1 };
  sender.elsewhere = ROUTE.id;
  sender.details.set(routeDetails(scope, ROUTE));
  assert.equal(sender.shows(ROUTE), true);
  assert.equal(names(), "1 EDMK-EDNV: Not in use\nRoute 3: Not in use");
  // By its number and name: another file's first isn't flown.
  const flown = (name) =>
    sender.flightsShown.set(
      Object.assign({}, sender.flightsShown.get(), {
        routes: [{ number: 1, name }],
      }),
    );
  flown("EDMK-EDMA");
  assert.equal(names(), "1 EDMK-EDNV: Not in use\nRoute 3: Not in use");
  flown("EDMK-EDNV");
  assert.equal(names(), "1 EDMK-EDNV: Flown\nRoute 3: Not in use");
  sender.keptFlown = sender.elsewhere = null;
  sender.details.set(routeDetails(scope, ROUTE));
  // Flown, and in use again.
  assert.equal(names(), "1 EDMK-EDNV: For this flight\nRoute 3: Not in use");
  const use = view.refs.useButtons.instance;
  assert.equal(use.style.display, "none");

  // A tap on the third's button, or its text, picks it; one between
  // them, nothing.
  const button = (n) => ({
    getAttribute: (name) => (name === "data-route" ? String(n) : null),
    parentNode: routes,
  });
  const between = { getAttribute: () => null, parentNode: null };
  routes.listeners.click({ target: { parentNode: button(3) } });
  assert.equal(sender.filePicked.get(), 3);
  assert.match(routes.innerHTML, /sdc-picked" data-route="3"/);
  // Not the one handed out: a button to have it be.
  assert.equal(use.style.display, "");
  // The one blue button then: Send to avionics would send the first.
  const send = view.refs.sendRow.instance;
  sender.page.set(pageState({ send: true }));
  assert.equal(send.style.display, "none");
  assert.equal(view.refs.sendButtons.instance.style.display, "");
  let used = 0;
  sender.useFileRoute = () => used++;
  view.refs.use.instance.listeners.click();
  assert.equal(used, 1);
  routes.listeners.click({ target: between });
  routes.listeners.click({});
  assert.equal(sender.filePicked.get(), 3);

  // The one handed out picked: nothing to have.
  routes.listeners.click({ target: button(1) });
  assert.equal(use.style.display, "none");
  assert.equal(send.style.display, "");

  // The one picked filled, not as a button that does something.
  assert.match(
    scope.STYLE,
    /\.sdc-button\.sdc-route\.sdc-picked \{ border-color: #55b4f2; background: #17405c; \}/,
  );
});

test("view: the route's part of the page is written only when it changed", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  let html = "";
  let writes = 0;
  Object.defineProperty(view.refs.log.instance, "innerHTML", {
    get: () => html,
    set: (v) => {
      html = v;
      writes++;
    },
  });
  // The live values' and the loads' writes too.
  const others = { live: 0, fuelLoads: 0 };
  for (const name of Object.keys(others)) {
    const el = view.refs[name].instance;
    let v = el.innerHTML;
    Object.defineProperty(el, "innerHTML", {
      get: () => v,
      set: (x) => {
        v = x;
        others[name]++;
      },
    });
  }
  view.onAfterRender(tree);
  // Shown from the start, not waiting for the EFB to open it.
  assert.equal(html, '<div class="sdc-plain">No route yet</div>');
  const details = () => ({
    route: ROUTE,
    legs: scope.legsOf(ROUTE, [null, null, null], ["AD01", "VRP01", "AD02"]),
    plan: scope.loadPlan(ROUTE),
  });
  sender.details.set(details());
  assert.match(html, /VRP01/);
  assert.equal(writes, 2);
  assert.equal(others.fuelLoads, 2);
  // Shown again, the same: nothing written.
  sender.details.set(details());
  assert.equal(writes, 2);
  assert.equal(others.fuelLoads, 2);
  // On the ground, the live log each second, the same: written once.
  const live = {
    routeId: "r",
    legIndex: null,
    passed: [],
    gs: 0,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
  };
  for (let i = 0; i < 3; i++) {
    sender.live.set(Object.assign({}, live));
  }
  assert.equal(writes, 2);
  assert.match(
    view.refs.live.instance.innerHTML,
    />GS<\/div><div class="sdc-value">0\u00a0kt</,
  );
  // Empty at first, then once.
  assert.equal(others.live, 2);

  // Along the legs, the live log is in the route's part.
  sender.live.set(
    Object.assign({}, live, { legIndex: 1, at: [], passed: [3600] }),
  );
  assert.equal(writes, 3);
  assert.match(html, /ATD/);
  // Gone, e.g. as the flight ended: the route alone again.
  sender.live.set(null);
  assert.equal(writes, 4);
  assert.doesNotMatch(html, /ATD/);
  assert.equal(view.refs.live.instance.style.display, "none");
});

test("view: the next point, the route's line and the pilot log list their parts, a dot only between two on a line", () => {
  const { scope, sender, r } = viewed();
  const route = Object.assign({}, ROUTE, {
    aircraft: { name: "DA40" },
    vfr: true,
  });
  const legs = scope.legsOf(
    route,
    [null, null, null],
    ["EPZG", "VRP01", "AD02"],
  );
  legs.legs[0].toName = "BABIMOST/WEST";
  legs.legs[0].toInfo = "117.20";
  sender.details.set({ route, legs, plan: scope.loadPlan(route) });
  sender.live.set({
    routeId: route.id,
    legIndex: 1,
    at: [
      null,
      { nm: 5, ete: 60, eta: 3600, fuel: 10 },
      { nm: 9, ete: 90, eta: 3700, fuel: 9 },
    ],
    passed: [],
    gs: 90,
    fob: 20,
    flow: 8,
    lbsPerGallon: 6,
    wind: null,
  });
  // The name breaks after "/" where it is wider than its line; each dot
  // of the page in a list's separator, hidden at a line's start, see
  // listHtml.
  const log = r.log.instance.innerHTML;
  assert.ok(log.includes(sdcList("BABIMOST/<wbr>WEST", "117.20")), log);
  for (const name of ["log", "aboutLine", "nextEnd"]) {
    const html = r[name].instance.innerHTML;
    const dots = html.split("·").length - 1;
    assert.ok(dots > 0, name + ": " + html);
    assert.equal(
      html.split('<span class="sdc-sep"> · </span>').length - 1,
      dots,
      html,
    );
  }
});

test("view: the nearest METAR in a card of its own, while it shows, written only when it changed", () => {
  const { scope, sender, r } = viewed();
  const el = r.metarCard.instance;
  let writes = 0;
  let v = el.innerHTML;
  Object.defineProperty(el, "innerHTML", {
    get: () => v,
    set: (x) => {
      v = x;
      writes++;
    },
  });
  const live = { gs: 90, fob: 20, flow: 0, lbsPerGallon: 6, wind: null };
  const metar = {
    ident: "EDJA",
    name: "MEMMINGEN",
    text: "EDJA 151150Z 04003KT 9999 FEW040 05/M01 Q1028",
    m: 14 * 1852,
  };
  // Without a METAR within 30 NM: no card.
  sender.live.set(Object.assign({}, live, { metar: null }));
  assert.equal(el.style.display, "none");
  assert.equal(writes, 0);
  for (let i = 0; i < 3; i++) {
    sender.live.set(Object.assign({}, live, { metar }));
  }
  assert.equal(writes, 1);
  // Its text as the sim gives it, not kept together.
  assert.equal(el.innerHTML, scope.metarHtml(metar));
  assert.equal(el.style.display, "");
  // Gone with the live values, e.g. as the engines stopped.
  sender.live.set(null);
  assert.equal(el.style.display, "none");
});

test("view: paused or closed, the live log waits until resumed or opened", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  // Opened before it is made: nothing to show yet.
  view.onOpen();
  const tree = view.render();
  let writes = 0;
  let html = "";
  Object.defineProperty(view.refs.log.instance, "innerHTML", {
    get: () => html,
    set: (v) => {
      html = v;
      writes++;
    },
  });
  view.onAfterRender(tree);
  sender.details.set({
    route: ROUTE,
    legs: scope.legsOf(ROUTE, [null, null, null], ["AD01", "VRP01", "AD02"]),
    plan: scope.loadPlan(ROUTE),
  });
  assert.equal(writes, 2);
  const live = (gs, passed) => ({
    routeId: "r",
    legIndex: 1,
    at: [],
    passed,
    gs,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
  });
  sender.live.set(live(90, [3600]));
  assert.equal(writes, 3);
  assert.match(
    view.refs.live.instance.innerHTML,
    />GS<\/div><div class="sdc-value">90\u00a0kt</,
  );

  for (const [hide, show] of [
    ["onPause", "onResume"],
    ["onClose", "onOpen"],
  ]) {
    view[hide]();
    const before = writes;
    for (let gs = 91; gs < 95; gs++) {
      sender.live.set(live(gs, [3600 + gs]));
    }
    assert.equal(writes, before, hide);
    assert.match(
      view.refs.live.instance.innerHTML,
      />GS<\/div><div class="sdc-value">90\u00a0kt</,
      hide,
    );
    // Shown again, as it is now, once.
    view[show]();
    assert.equal(writes, before + 1, show);
    assert.match(html, /01:01Z/, show);
    assert.match(
      view.refs.live.instance.innerHTML,
      />GS<\/div><div class="sdc-value">94\u00a0kt</,
      show,
    );
    // And each second again.
    sender.live.set(live(90, [3600]));
    assert.equal(writes, before + 2, show);
    assert.match(
      view.refs.live.instance.innerHTML,
      />GS<\/div><div class="sdc-value">90\u00a0kt</,
      show,
    );
  }
  // Resumed without a pause, nothing changed: nothing written.
  view.onResume();
  assert.equal(writes, 7);

  // A new route while paused, its loads at once, the route once resumed.
  view.onPause();
  sender.live.set(null);
  const other = Object.assign({}, ROUTE, { id: "o", name: "Other" });
  sender.details.set({
    route: other,
    legs: scope.legsOf(other, [null, null, null], ["AD03", "VRP01", "AD04"]),
    plan: scope.loadPlan(other),
  });
  assert.equal(writes, 7);
  assert.doesNotMatch(html, /AD03/);
  view.onResume();
  assert.equal(writes, 8);
  assert.match(html, /AD03/);
});

test("view: what the aircraft weighs now below what loading said, in red above its maximum", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);
  const mass = view.refs.mass.instance;
  // In the fuel and payload's card, below what loading said.
  const card = view.refs.fuelCard.instance;
  assert.deepEqual(card.children.slice(-2), [
    view.refs.loadStatus.instance,
    mass,
  ]);
  assert.equal(mass.style.display, "none");
  // What loading said, escaped, and the card with it.
  assert.equal(card.style.display, "none");
  sender.loadStatus.set("Loaded at 01:00Z: <all>");
  assert.equal(
    view.refs.loadStatus.instance.innerHTML,
    sdcItem("", "Loaded at 01:00Z: &lt;all&gt;"),
  );
  assert.equal(card.style.display, "");

  sender.mass.set({ kg: 1121, maxKg: 1200 });
  assert.equal(
    mass.innerHTML,
    "The aircraft now weighs 1,121\u00a0kg, 79\u00a0kg below maximum",
  );
  assert.equal(mass.style.display, "");
  sender.mass.set({ kg: 1210, maxKg: 1200 });
  assert.equal(
    mass.innerHTML,
    sdcAlert(
      "The aircraft now weighs 1,210\u00a0kg, 10\u00a0kg above maximum",
      true,
    ),
  );
  sender.mass.set(null);
  assert.equal(mass.style.display, "none");
});

test("view: the page of the flight's phase, unless the pilot picked one in it, changed only once a tap is done", () => {
  const { sender, view, r, timers, cleared } = viewed();
  const pages = ["plan", "cockpit", "flight"];
  // The page shown, whose tab alone is filled.
  const shown = () => {
    const on = pages.filter(
      (p) => r[p + "Page"].instance.style.display !== "none",
    );
    assert.deepEqual(
      pages.filter((p) => r[p + "Tab"].instance.classes.has("sdc-on")),
      on,
    );
    return on.join();
  };
  const root = r.root.instance;
  assert.equal(shown(), "plan");
  // Each page from its top.
  root.scrollTop = 400;
  sender.page.set(pageState({ phase: "cockpit", flight: 1 }));
  assert.equal(shown(), "cockpit");
  assert.equal(root.scrollTop, 0);
  // Not scrolled while the page stays.
  root.scrollTop = 300;
  sender.page.set(pageState({ phase: "cockpit", flight: 1, send: true }));
  assert.equal(shown(), "cockpit");
  assert.equal(root.scrollTop, 300);
  // One picked stays in the phase, also as the page needs a button.
  r.planTab.instance.listeners.click();
  assert.equal(shown(), "plan");
  sender.page.set(pageState({ phase: "cockpit", flight: 1 }));
  assert.equal(shown(), "plan");
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.equal(shown(), "flight");
  // The status line opens the cockpit's.
  r.statusBar.instance.listeners.click();
  assert.equal(shown(), "cockpit");
  // Off blocks once more: the flight's again, and one picked since stays,
  // also as the block times start anew in the turnaround.
  sender.page.set(pageState({ phase: "flight", flight: 1, left: 1 }));
  assert.equal(shown(), "flight");
  r.statusBar.instance.listeners.click();
  sender.page.set(pageState({ phase: "flight", flight: 1, left: 0 }));
  assert.equal(shown(), "cockpit");
  sender.page.set(pageState({ phase: "flight", flight: 1, left: 1 }));
  assert.equal(shown(), "flight");
  r.statusBar.instance.listeners.click();
  // Another flight, also in the same phase, picks anew.
  sender.page.set(pageState({ phase: "flight", flight: 2 }));
  assert.equal(shown(), "flight");

  // During a tap, once it ends.
  root.listeners.mousedown();
  sender.page.set(pageState({ flight: 3 }));
  assert.equal(shown(), "flight");
  // Its timer, see below, goes with it.
  assert.equal(timers.length, 1);
  root.listeners.mouseup();
  assert.equal(shown(), "plan");
  assert.deepEqual(cleared, [1]);
  // Or should the EFB not tell its end, PRESS_MS after it began, by one
  // timer, however often the page changes meanwhile.
  root.listeners.mousedown();
  sender.page.set(pageState({ phase: "flight", flight: 4 }));
  sender.page.set(pageState({ phase: "flight", flight: 4, send: true }));
  assert.equal(shown(), "plan");
  assert.equal(timers.length, 2);
  assert.ok(timers[1][1] > 5000 && timers[1][1] <= 10000, String(timers[1][1]));
  timers[1][0]();
  assert.equal(shown(), "flight");
  // Done: a tap's end clears none.
  root.listeners.mouseup();
  assert.deepEqual(cleared, [1]);
  // Not so long where it tells a click alone, though a finger that rests
  // on the page for seconds holds it.
  root.listeners.mousedown();
  view.pressedAt -= 5000;
  sender.page.set(pageState({ flight: 4 }));
  assert.equal(shown(), "flight");
  root.listeners.click();
  assert.equal(shown(), "plan");
  assert.deepEqual(cleared, [1, 3]);
  root.listeners.click();
  sender.page.set(pageState({ phase: "flight", flight: 4 }));
  assert.equal(shown(), "flight");
  // A tap on a tab, whose click comes after its end, opens its page.
  root.listeners.mousedown();
  root.listeners.mouseup();
  r.cockpitTab.instance.listeners.click();
  assert.equal(shown(), "cockpit");
  // A tap long ago holds nothing back.
  root.listeners.mousedown();
  view.pressedAt -= 10000;
  sender.page.set(pageState({ flight: 5 }));
  assert.equal(shown(), "plan");
  // A timer still set goes with the view.
  root.listeners.mousedown();
  sender.page.set(pageState({ phase: "flight", flight: 6 }));
  assert.equal(timers.length, 4);
  view.destroy();
  assert.deepEqual(cleared, [1, 3, 4]);
});

test("view: a tap on a point of the pilot log opens it, also as the log changes during the tap", () => {
  const { scope, sender, r, timers } = viewed();
  sender.details.set(routeDetails(scope, ROUTE));
  const log = r.log.instance;
  const row = (n) => ({
    target: {
      parentNode: {
        getAttribute: (name) => (name === "data-point" ? String(n) : null),
      },
    },
  });
  const open = () => {
    const m = /data-point="(\d)">(?:(?!<tr).)*<tr class="sdc-more/.exec(
      log.innerHTML,
    );
    return m ? Number(m[1]) : null;
  };
  assert.equal(open(), null);
  log.listeners.click(row(1));
  assert.equal(open(), 1);
  // Another in its place, the start's too, and again: closed.
  log.listeners.click(row(0));
  assert.equal(open(), 0);
  log.listeners.click(row(0));
  assert.equal(open(), null);
  // Next to a row: nothing.
  log.listeners.click({ target: { getAttribute: () => null } });
  log.listeners.click({});
  assert.equal(open(), null);

  // The live log of each second waits for the tap's end and its click, so
  // that the row under the finger stays.
  const live = {
    routeId: ROUTE.id,
    legIndex: 1,
    at: [],
    passed: [3600],
    gs: 90,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
  };
  const root = r.root.instance;
  root.listeners.mousedown();
  const before = log.innerHTML;
  sender.live.set(live);
  assert.equal(log.innerHTML, before);
  root.listeners.mouseup();
  assert.equal(log.innerHTML, before);
  log.listeners.click(row(1));
  assert.equal(open(), 1);
  assert.match(log.innerHTML, /01:00Z/);
  // Without a click, right after.
  root.listeners.mousedown();
  sender.live.set(Object.assign({}, live, { passed: [3660] }));
  root.listeners.mouseup();
  assert.doesNotMatch(log.innerHTML, /01:01Z/);
  const [then, ms] = timers.at(-1);
  assert.equal(ms, 0);
  then();
  assert.match(log.innerHTML, /01:01Z/);
  // Closed as the flight changes.
  sender.page.set(pageState({ flight: 1 }));
  sender.live.set(null);
  assert.equal(open(), null);
});

test("view: the pilot log by the avionics' flight plan, a row open until its points change", () => {
  const { scope, sender, r } = viewed();
  const d = routeDetails(scope, ROUTE);
  sender.details.set(d);
  const log = r.log.instance;
  const today = log.innerHTML;
  const by = (points, to = 1) =>
    sender.log.set(
      scope.logOf(d, scope.planOf(ROUTE.id + "~" + to + "~~~" + points)),
    );
  const tap = (n) =>
    log.listeners.click({
      target: { getAttribute: (a) => (a === "data-point" ? n : null) },
    });
  const open = () => {
    const m = /data-point="(\d)">(?:(?!<tr).)*<tr class="sdc-more/.exec(
      log.innerHTML,
    );
    return m ? m[1] : "";
  };
  tap("1");
  assert.equal(open(), "1");
  by("0~.KRESO_50.2000_7.4000_h~1-2");
  assert.match(log.innerHTML, /KRESO/);
  assert.match(log.innerHTML, /Hold: time not counted/);
  assert.equal(open(), "");
  tap("1");
  assert.equal(open(), "1");
  // The next leg begins, or the approach's name comes: the same points.
  by("0~.KRESO_50.2000_7.4000_h~1-2", 2);
  assert.equal(open(), "1");
  by("0-1~.KRESO_50.2000_7.4000_h~2");
  assert.equal(open(), "");
  sender.log.set(null);
  assert.equal(log.innerHTML, today);
});

test("view: a tap opens the points passed in the pilot log and folds them again, with the one of them open; all show once the flight is summed up", () => {
  const { scope, sender, r } = viewed();
  sender.details.set(routeDetails(scope, ROUTE));
  const log = r.log.instance;
  const live = {
    routeId: ROUTE.id,
    legIndex: 2,
    at: [null, null, { nm: 10, ete: 300, eta: 5400, fuel: 10 }],
    passed: [3600, 4500, null],
    gs: 90,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
    low: "",
  };
  const on = (attribute, value) => ({
    target: { getAttribute: (n) => (n === attribute ? value : null) },
  });
  const points = () =>
    [...log.innerHTML.matchAll(/ data-point="(\d)"/g)].map((m) => m[1]).join();
  const said = () => /2 points passed/.test(log.innerHTML);
  const details = () => log.innerHTML.includes('"sdc-more');
  sender.live.set(live);
  assert.ok(said());
  assert.equal(points(), "2");
  const tap = () => log.listeners.click(on("data-passed", "2"));
  tap();
  assert.ok(said());
  assert.equal(points(), "0,1,2");
  // The start opened, and folded with its row.
  log.listeners.click(on("data-point", "0"));
  assert.ok(details());
  tap();
  assert.equal(points(), "2");
  assert.ok(!details());
  // The point ahead stays open.
  log.listeners.click(on("data-point", "2"));
  tap();
  assert.ok(details());
  assert.equal(points(), "0,1,2");
  // Folded again for the next flight.
  sender.page.set(pageState({ flight: 1 }));
  assert.equal(points(), "2");

  // Landed: all, once summed up, also with the next second's live log.
  sender.times.set(Object.assign(scope.noTimes(), { landing: 5400 }));
  sender.live.set(Object.assign({}, live, { passed: [3600, 4500, 5400] }));
  assert.equal(points(), "2");
  sender.flown.set(FLOWN);
  sender.live.set(Object.assign({}, live, { passed: [3600, 4500, 5400] }));
  assert.ok(!said());
  assert.equal(points(), "0,1,2");
  // Its card has the block times then, not the page's end.
  assert.match(r.landed.instance.innerHTML, /sdc-times/);
  assert.equal(r.times.instance.style.display, "none");
  sender.flown.set(null);
  assert.equal(r.times.instance.style.display, "");
});

test("view: a point left open closes two points on, to fold with the others, not during a tap nor among those a tap opened", () => {
  const { scope, sender, r, timers } = viewed();
  const route = Object.assign({}, ROUTE, {
    points: [0, 1, 2, 3, 4].map((lon) => ({ lat: 50, lon })),
  });
  sender.details.set(
    Object.assign(routeDetails(scope, route), {
      legs: scope.legsOf(route, Array(5).fill(null)),
    }),
  );
  const log = r.log.instance;
  const root = r.root.instance;
  const tap = (attribute, value) =>
    log.listeners.click({
      target: { getAttribute: (n) => (n === attribute ? value : null) },
    });
  const to = (legIndex, more) =>
    sender.live.set(
      Object.assign(
        {
          routeId: ROUTE.id,
          legIndex,
          at: [0, 1, 2, 3, 4].map((i) =>
            i < legIndex ? null : { nm: 9, ete: 300, eta: 5400, fuel: 10 },
          ),
          passed: [0, 1, 2, 3, 4].map((i) => (i < legIndex ? 3600 : null)),
          gs: 90,
          fob: 20,
          lbsPerGallon: 6,
          flow: 0,
          low: "",
        },
        more,
      ),
    );
  // The points that show, the one open with a "+".
  const rows = () =>
    [
      ...log.innerHTML.matchAll(
        / data-point="(\d)"[^]*?<\/tr>(<tr class="sdc-more)?/g,
      ),
    ]
      .map((m) => m[1] + (m[2] ? "+" : ""))
      .join();
  // The start, opened on the ground.
  to(1, { passed: Array(5).fill(null) });
  tap("data-point", "0");
  to(1);
  assert.equal(rows(), "0+,1,2,3,4");
  root.listeners.mousedown();
  to(2);
  assert.equal(rows(), "0+,1,2,3,4");
  root.listeners.mouseup();
  assert.equal(rows(), "0+,1,2,3,4");
  timers.at(-1)[0]();
  assert.equal(rows(), "2,3,4");
  // Opened that far behind, it stays until the next point, also where one
  // is passed during the tap.
  sender.page.set(pageState({ flight: 1 }));
  to(1);
  tap("data-point", "1");
  to(2);
  assert.equal(rows(), "0,1+,2,3,4");
  tap("data-point", "0");
  assert.equal(rows(), "0+,1,2,3,4");
  to(2);
  assert.equal(rows(), "0+,1,2,3,4");
  to(3);
  assert.equal(rows(), "3,4");
  sender.page.set(pageState({ flight: 2 }));
  to(1);
  root.listeners.mousedown();
  to(2);
  root.listeners.mouseup();
  tap("data-point", "0");
  timers.at(-1)[0]();
  assert.equal(rows(), "0+,1,2,3,4");
  tap("data-point", "0");
  assert.equal(rows(), "2,3,4");
  // Closed with a tap during which a point is passed.
  sender.page.set(pageState({ flight: 3 }));
  to(1);
  tap("data-point", "0");
  root.listeners.mousedown();
  to(2);
  root.listeners.mouseup();
  tap("data-point", "0");
  timers.at(-1)[0]();
  assert.equal(rows(), "2,3,4");
  // Another, opened on the way to it: not as it is passed, but at the
  // next.
  tap("data-point", "2");
  to(3);
  assert.equal(rows(), "2+,3,4");
  to(4);
  assert.equal(rows(), "4");
  // One of those a tap opened stays.
  tap("data-passed", "4");
  tap("data-point", "0");
  to(4);
  assert.equal(rows(), "0+,1,2,3,4");
  // As does one of the log of a route just flown, which folds none.
  sender.page.set(pageState({ flight: 4 }));
  to(4, { at: [] });
  tap("data-point", "0");
  to(4, { at: [] });
  assert.equal(rows(), "0+,1,2,3,4");
});

test("view: a line with a triangle shows more below it when tapped, until tapped again or the flight changes", () => {
  const { scope, sender, r } = viewed();
  const open = (name) => r[name + "More"].instance.style.display === "";
  // Nothing to show: no line, and a tap does nothing, also once it has.
  assert.equal(r.setupFold.instance.style.display, "none");
  r.setupFold.instance.listeners.click();
  sender.setupStatus.set("Cockpit set 01:00Z: HDG 090");
  sender.setupLines.set(["Heading bug 090°"]);
  assert.equal(r.setupFold.instance.style.display, "");
  assert.ok(!open("setup"));
  assert.equal(r.aboutFold.instance.style.display, "none");

  const route = Object.assign({}, ROUTE, {
    vfr: true,
    performance: { climbFpm: 700, entries: [] },
  });
  sender.details.set(routeDetails(scope, route));
  assert.equal(r.aboutFold.instance.style.display, "");
  assert.equal(r.aboutChevron.instance.style.display, "");
  assert.ok(!open("about"));
  r.aboutFold.instance.listeners.click();
  assert.ok(open("about"));
  assert.match(r.aboutMore.instance.innerHTML, /Climb/);
  assert.ok(r.aboutFold.instance.classes.has("open"));
  r.aboutFold.instance.listeners.click();
  assert.ok(!open("about"));
  assert.ok(!r.aboutFold.instance.classes.has("open"));

  // Kept as the page changes in the flight, closed once it changes.
  r.aboutFold.instance.listeners.click();
  r.setupFold.instance.listeners.click();
  sender.page.set(pageState({ phase: "flight" }));
  assert.ok(open("about") && open("setup"));
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.ok(!open("about") && !open("setup"));
  assert.ok(!r.setupFold.instance.classes.has("open"));
});

test("view: the status line, amber where something is wrong, a triangle where the Cockpit page has more to do", () => {
  const { sender, r } = viewed();
  const bar = r.statusBar.instance;
  const text = () =>
    bar.innerHTML.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
  const more = () => bar.innerHTML.includes("sdc-chevron");
  assert.equal(text(), "|Waiting for the flight to start|");
  assert.ok(!more());
  sender.route = ROUTE;
  sender.setupShownFor = ROUTE.id;
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  sender.setupStatus.set("Cockpit set 01:00Z: ALT 4500");
  assert.equal(text(), "|Route loaded, cockpit set 01:00Z|");
  assert.ok(!more() && !bar.classes.has("sdc-warn"));
  // On every page the same.
  for (const page of ["plan", "cockpit", "flight", "plan"]) {
    r[page + "Tab"].instance.listeners.click();
    assert.equal(text(), "|Route loaded, cockpit set 01:00Z|", page);
  }
  // What the aircraft didn't take, in amber up to the takeoff, then only
  // its dot, the line still leading to the Cockpit page.
  sender.setupWarn = true;
  sender.page.set(pageState({ told: true }));
  const not = "|This aircraft didn't take all of the cockpit set-up|";
  assert.equal(text().replace("&#39;", "'"), not);
  assert.ok(more() && bar.classes.has("sdc-warn"));
  sender.page.set(pageState({ told: true, flown: true }));
  assert.equal(text().replace("&#39;", "'"), not);
  assert.ok(more() && !bar.classes.has("sdc-warn"));
  assert.match(bar.innerHTML, /sdc-mark warn/);
  // Nor does it hide what else goes wrong in the air.
  sender.failing = "x";
  sender.status.set("SkyDemonConnect isn't answering");
  assert.ok(bar.classes.has("sdc-warn"));
  sender.failing = null;
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.setupWarn = false;
  sender.page.set(pageState({}));
  sender.taxiStatus.set("Fuel <x>");
  assert.equal(text(), "|Fuel &lt;x&gt;|");
  assert.ok(more() && bar.classes.has("sdc-warn"));
  const marked = () =>
    ["plan", "cockpit", "flight"].filter(
      (name) => r[name + "Mark"].instance.innerHTML !== "",
    );
  assert.deepEqual(marked(), ["cockpit"]);
  // Nothing to do on the Cockpit page where SkyDemon isn't connected: no
  // angle, and no mark on its tab.
  sender.taxiStatus.set("");
  sender.skyDemonStatus.set("SkyDemon isn't connected: <x>");
  assert.match(text(), /^\|SkyDemon isn.*t connected: &lt;x&gt;\|$/);
  assert.ok(!more() && bar.classes.has("sdc-warn"));
  assert.deepEqual(marked(), []);
  sender.skyDemonStatus.set("");
  sender.taxiStatus.set("Fuel <x>");
  // On the page it opens, no triangle.
  bar.listeners.click();
  assert.ok(!more() && bar.classes.has("sdc-warn"));
  sender.taxiStatus.set("");
  assert.ok(!bar.classes.has("sdc-warn"));
  // The route has a card of its own while a set-up has no lines to put it
  // below, and only for more than this line says.
  const shown = (name) => r[name].instance.style.display !== "none";
  const handed =
    '<div class="sdc-item"><span class="sdc-mark ok"></span>Handed to the avionics at 01:00Z</div>';
  assert.ok(shown("routeCard"));
  assert.equal(r.routeLine.instance.innerHTML, handed);
  sender.setupLines.set(["Heading bug 090°"]);
  assert.ok(!shown("routeCard") && shown("sentPart"));
  assert.equal(r.sentLine.instance.innerHTML, handed);
  assert.ok(!shown("sentButtons"));
  sender.canSend.set(true);
  assert.ok(!shown("routeCard") && shown("sentButtons"));
  let again = 0;
  sender.sendNewest = () => again++;
  r.sendAgain.instance.listeners.click();
  assert.equal(again, 1);
  // Of what was set for another route, its card names it.
  const { setupOf } = sender;
  sender.setupOf = () => "";
  sender.page.set(pageState({ left: 1 }));
  assert.ok(shown("routeCard") && !shown("sentPart"));
  assert.equal(r.setupName.instance.innerHTML, "Cockpit");
  sender.setupOf = setupOf;
  sender.page.set(pageState({}));
  assert.ok(!shown("routeCard"));
  // A route loaded only in part, amber: with its button, not said twice.
  sender.status.set("The G1000: EDAA-EDBB loaded without 2 points");
  assert.equal(text(), "|The G1000: EDAA-EDBB loaded without 2 points|");
  assert.ok(bar.classes.has("sdc-warn"));
  assert.ok(shown("routeCard") && shown("sendButtons"));
  assert.ok(!shown("routeLine") && !shown("sentPart"));
  sender.canSend.set(false);
  assert.ok(!shown("routeCard"));
  // But where something more urgent is.
  sender.taxiStatus.set("Fuel <x>");
  assert.ok(shown("routeCard"));
  assert.match(r.routeLine.instance.innerHTML, /sdc-mark warn/);
});

test("view: that the aircraft didn't take all goes from the status line five minutes after the page first said so, for each line of it", () => {
  const clock = { now: 1e12 };
  const min = 60000;
  const { sender, view, r } = viewed(
    {},
    {
      Date: class extends Date {
        static now() {
          return clock.now;
        }
      },
    },
  );
  const bar = r.statusBar.instance;
  const text = () =>
    bar.innerHTML.replace(/<[^>]*>/g, "").replace("&#39;", "'");
  const NOT = "This aircraft didn't take all of the cockpit set-up";
  const SET = "Route loaded, cockpit set 01:00Z";
  // Nothing else changes: the EFB's update loop alone.
  const pass = (ms) => {
    clock.now += ms;
    view.onUpdate(clock.now);
    return text();
  };
  const ADF = "ADF standby 340 AA (AAMAR) not taken by this aircraft";
  const COM = "COM1 118.000 not taken by this aircraft";
  const say = (lines, id, earlier, failed = "ADF") => {
    sender.route = Object.assign({}, ROUTE, { id });
    sender.showSetup(
      "Cockpit set 01:00Z: HDG 090; not taken: " + failed,
      ["Heading bug 090°"].concat(lines),
      id,
      true,
      earlier,
    );
    return text();
  };
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  // The page made as the EFB starts, but never opened, or closed.
  assert.equal(say([ADF], "a"), NOT);
  assert.equal(pass(10 * min), NOT);
  view.onClose();
  assert.equal(pass(10 * min), NOT);
  // From when the pilot opened it.
  view.onOpen();
  assert.equal(text(), NOT);
  assert.equal(pass(5 * min - 1), NOT);
  assert.ok(bar.classes.has("sdc-warn"));
  assert.equal(pass(1000), SET);
  assert.ok(!bar.classes.has("sdc-warn"));
  assert.match(bar.innerHTML, /sdc-mark ok/);
  // The Cockpit page names it still, in amber.
  r.cockpitTab.instance.listeners.click();
  assert.match(
    r.setupBad.instance.innerHTML,
    /Set by hand, .*sdc-hand.*>ADF standby<.*>340</,
  );
  // Marked there, once.
  assert.match(r.setupBad.instance.innerHTML, /sdc-mark warn/);
  assert.match(r.setupHead.instance.innerHTML, /sdc-mark"/);
  // Not again for the same, also set again, nor for the route saved again
  // in flight; for a new line it is.
  assert.equal(say([ADF], "a"), SET);
  assert.equal(say([], "a", [ADF]), SET);
  let flown = true;
  sender.setupFlew = () => flown;
  sender.refreshPage();
  assert.equal(say([ADF], "b"), SET);
  assert.equal(say([ADF, COM], "b", [], "ADF, COM1"), NOT);
  assert.ok(!bar.classes.has("sdc-warn"));
  assert.equal(pass(5 * min - 1), NOT);
  assert.equal(pass(1000), SET);
  // A new line of the same summary, e.g. the arrival presets'.
  const ARRIVAL =
    "Arrival AD02: COM2 standby 126.405 not taken by this aircraft";
  sender.setupLines.set([ADF, COM, ARRIVAL]);
  assert.equal(text(), NOT);
  assert.equal(pass(5 * min), SET);
  // Another route's set-up warns anew, and another flight's.
  flown = false;
  sender.refreshPage();
  assert.equal(say([ADF], "c"), NOT);
  assert.equal(pass(5 * min), SET);
  sender.flight++;
  sender.refreshPage();
  assert.equal(text(), NOT);
  // Closed or paused meanwhile, it is gone as the page is there again.
  view.onPause();
  assert.equal(pass(5 * min), NOT);
  view.onResume();
  assert.equal(text(), SET);
});

test("view: the warning of the arrival presets alone, and of a set-up of which nothing was taken, goes to what became of the route", () => {
  const clock = { now: 1e12 };
  const { sender, view, r } = viewed(
    {},
    {
      Date: class extends Date {
        static now() {
          return clock.now;
        }
      },
    },
  );
  const text = () => r.statusBar.instance.innerHTML.replace(/<[^>]*>/g, "");
  view.onOpen();
  sender.route = ROUTE;
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  for (const said of [
    "Arrival AD02: COM2 standby 126.405 not taken by this aircraft",
    "Cockpit set-up 01:00Z: not taken: ADF",
  ]) {
    sender.showSetup(said, [], ROUTE.id, true);
    view.onUpdate((clock.now += 1000));
    assert.notEqual(text(), "Handed to the avionics at 01:00Z", said);
    view.onUpdate((clock.now += 5 * 60000));
    assert.equal(text(), "Handed to the avionics at 01:00Z", said);
    assert.match(r.statusBar.instance.innerHTML, /sdc-mark ok/);
  }
});

test("view: the Route card names the route of the flight, only the newest; the loads the set-up left out amber on the status line until flown", () => {
  const { scope, sender, r } = viewed();
  const head = () => r.routeHead.instance.innerHTML;
  assert.equal(head(), "Route");
  const named = Object.assign({}, ROUTE, { name: "Aa <- Bb" });
  sender.route = named;
  sender.details.set(routeDetails(scope, named));
  assert.equal(head(), "Route Aa &lt;- Bb");
  // Not one that is none for the flight, though it is still shown.
  sender.elsewhere = named.id;
  sender.status.set("No route for this flight");
  assert.equal(head(), "Route");
  // Nor green, though the avionics had it for the flight before.
  sender.sent.set(true);
  assert.doesNotMatch(r.routeLine.instance.innerHTML, /sdc-mark ok/);
  sender.elsewhere = null;
  sender.route = Object.assign({}, named, { id: "newer" });
  sender.status.set("Not sent: a new route");
  assert.equal(head(), "Route");

  const brake = "Fuel and payload not loaded: the parking brake is off";
  const bar = r.statusBar.instance;
  sender.page.set(pageState({ load: brake, missed: true }));
  assert.ok(bar.innerHTML.includes(brake) && bar.classes.has("sdc-alert"));
  // Not once the aircraft has flown, see Sender.loadsMissed.
  sender.page.set(pageState({ load: brake }));
  sender.status.set("Handed to the avionics at 01:00Z");
  assert.ok(!bar.innerHTML.includes(brake) && !bar.classes.has("sdc-alert"));
});

test("statusOf: the most urgent of what the app has to say, else what happened to the route and the cockpit", () => {
  const { statusOf } = app();
  const of = (o) => {
    const s = statusOf(
      Object.assign(
        {
          status: "Handed to the avionics at 14:31Z",
          sent: true,
          counts: true,
          failing: false,
          taxi: "",
          skyDemon: "",
          page: pageState({}),
          steps: null,
          setup: { summary: "", warn: false, waiting: true, arrival: false },
          of: "route",
          next: false,
        },
        o,
      ),
    );
    return [s.mark, s.text, s.step ? "step" : ""].join("|");
  };
  const did = (summary, warn) => ({
    summary,
    warn: !!warn,
    waiting: false,
    arrival: summary.startsWith("Arrival "),
  });
  const step = (at, label, short) => ({
    steps: ["Route", "At its start", "Battery", "Avionics", "Cockpit set"].map(
      (l, i) => ({ label: l, done: i < at }),
    ),
    at,
    short,
    away: label === "At its start",
  });
  assert.equal(of({}), "ok|Handed to the avionics at 14:31Z|");
  assert.equal(of({ sent: false, status: "No route yet" }), "|No route yet|");
  // Why there is none: amber where that is a fault, not the pilot's choice
  // nor what goes by itself.
  const { noRouteYetText } = app();
  for (const [reason, mark] of [
    ["SkyDemon's Routes folder not found", "warn"],
    ["SkyDemon's Routes folder can't be read: see the log", "warn"],
    ["the route saved last can't be read: see the log", "warn"],
    ["no Documents folder: set the Routes folder, then restart", "warn"],
    ["SkyDemon's routes are still being read", ""],
    ["SkyDemon routes are off: tick them in Settings and restart", ""],
    ["SkyDemon routes are off: it was started with -no-route", ""],
    ["", ""],
  ]) {
    const status = noRouteYetText(reason);
    assert.equal(of({ sent: false, status }), mark + "|" + status + "|");
  }
  // Each before those after it.
  const all = {
    failing: true,
    status: "SkyDemonConnect isn't answering",
    sent: false,
    taxi: "Fuel x",
    page: pageState({ send: true, setUp: true }),
    steps: step(2, "Battery", "Turn on the battery"),
    setup: { summary: "Set up now: waits", warn: false, waiting: true },
  };
  assert.equal(of(all), "warn|SkyDemonConnect isn't answering|");
  // Too little fuel in flight comes before that, the aircraft above its
  // maximum after it and before the rest.
  const alert = (page, text) => ({
    alert: { mark: "bad", text, page, part: "", flies: true },
  });
  const low = alert("flight", "No usable fuel left at AD02");
  const heavy = alert("plan", "Weight now 18 kg above maximum");
  assert.equal(
    of(Object.assign({}, all, low)),
    "bad|No usable fuel left at AD02|",
  );
  assert.equal(
    of(Object.assign({}, all, heavy)),
    "warn|SkyDemonConnect isn't answering|",
  );
  all.failing = false;
  assert.equal(
    of(Object.assign({}, all, heavy)),
    "bad|Weight now 18 kg above maximum|",
  );
  assert.equal(of(all), "warn|Fuel x|");
  // Of a balance outside, as red as its card.
  assert.equal(
    of(Object.assign({}, all, { taxi: "Balance x", taxiBad: true })),
    "bad|Balance x|",
  );
  all.taxi = "";
  all.status = "Not sent: a new route";
  assert.equal(of(all), "busy|Turn on the battery|step");
  // SkyDemon not connected: not over a route to send, the avionics'
  // question or what a tap does, but over a route for another flight, and
  // over what was loaded in part.
  all.steps = null;
  all.skyDemon = "SkyDemon isn't connected";
  for (const page of [{ send: true }, { asked: true }, { loading: true }]) {
    assert.equal(
      of(Object.assign({}, all, { page: pageState(page) })),
      "busy|Not sent: a new route|",
    );
  }
  assert.equal(
    of(Object.assign({}, all, { counts: false })),
    "warn|SkyDemon isn't connected|",
  );
  assert.equal(
    of({ skyDemon: all.skyDemon, status: "EDKB-EDFE loaded without 2 points" }),
    "warn|SkyDemon isn't connected|",
  );
  all.skyDemon = "";
  // On the way to its start, what happened to the route.
  all.steps = step(1, "At its start", "Not at the route's start");
  assert.equal(of(all), "busy|Not sent: a new route|");
  // That it ends here instead, amber where that is surely a mistake.
  for (const [warn, mark] of [
    [true, "warn"],
    [false, "busy"],
  ]) {
    all.page.swapped = { text: "A-B ends here", warn };
    assert.equal(of(all), mark + "|A-B ends here|");
  }
  all.page.swapped = null;
  all.page.send = false;
  assert.equal(of(all), "busy|Set up now: waits|");
  // The next route's card says so, and what then happens.
  all.next = true;
  assert.equal(of(all), "busy|Not sent: a new route|");
  all.next = false;
  all.page.setUp = false;
  assert.equal(of(all), "busy|Not sent: a new route|");
  all.status = "";
  assert.equal(of(all), "busy|Not at the route's start|");
  // What the set-up did, and when, also a route plugin's.
  assert.equal(
    of({ setup: did("The G1000: Cockpit set 14:32Z: ALT 4500") }),
    "ok|Route loaded, cockpit set 14:32Z|",
  );
  assert.equal(
    of({
      setup: did("Cockpit set 14:32Z: HDG 090; not taken: ALT", true),
    }),
    "warn|This aircraft didn't take all of the cockpit set-up|",
  );
  // The avionics off again: never that the route is loaded, also where
  // they no longer have it, e.g. a G3000.
  const off = pageState({ off: true });
  const set = did("The G3000: Cockpit set 14:32Z: ALT 4500");
  for (const sent of [true, false]) {
    assert.equal(
      of({ page: off, sent, setup: set }),
      "|Cockpit set 14:32Z, avionics off|",
    );
  }
  assert.equal(
    of({ page: off, setup: did("Cockpit set") }),
    "|Cockpit set, avionics off|",
  );
  // But what went wrong, what to do, and what became of the route where
  // the airport alone was set up.
  const without = "The G3000: EDKB-EDFE loaded without 2 points";
  assert.equal(
    of({ page: off, status: without, setup: set }),
    "warn|" + without + "|",
  );
  assert.equal(
    of({
      page: pageState({ off: true, send: true }),
      sent: false,
      status: "EDKB-EDFE no longer loaded",
      setup: set,
    }),
    "busy|EDKB-EDFE no longer loaded|",
  );
  assert.equal(
    of({ page: off, of: "airport", setup: set }),
    "ok|Handed to the avionics at 14:31Z|",
  );
  assert.equal(
    of({ setup: did("Cockpit set-up 14:32Z: nothing set") }),
    "ok|Handed to the avionics at 14:31Z|",
  );
  assert.equal(
    of({
      sent: false,
      status: "No route for this flight",
      setup: did("Cockpit set 14:32Z: QNH 1018"),
    }),
    "|No route for this flight|",
  );
  // Of the airport alone, or of the route before: what happened to the
  // newest route, never that it is loaded, nor what the aircraft didn't
  // take of the one before.
  for (const [set, warn] of [
    ["airport", false],
    ["flown", false],
    ["flown", true],
    ["", false],
  ]) {
    assert.equal(
      of({
        sent: false,
        status: "No route for this flight",
        of: set,
        setup: did("Cockpit set 14:32Z: QNH 1018", warn),
      }),
      "|No route for this flight|",
      set,
    );
  }
  // The avionics have the route, but the airport alone was set up.
  assert.equal(
    of({ of: "airport", setup: did("Cockpit set 14:32Z: QNH 1018") }),
    "ok|Handed to the avionics at 14:31Z|",
  );
  // The arrival presets alone set no cockpit, but may have failed.
  const arrival = "Arrival EDBB: COM1 standby 122.500";
  assert.equal(
    of({ setup: did(arrival) }),
    "ok|Handed to the avionics at 14:31Z|",
  );
  assert.equal(of({ setup: did(arrival, true) }), "warn|" + arrival + "|");
  // The fuel and payload that the set-up left out, not those left to the
  // pilot or to a set-up that is off.
  const loads = (load, missed) =>
    of({
      page: pageState({ load, missed }),
      setup: did("Cockpit set 14:32Z: ALT 4500"),
    });
  const brake = "Fuel and payload not loaded: the parking brake is off";
  assert.equal(loads(brake, true), "warn|" + brake + "|");
  // What the aircraft holds of one taken in part is beside Load.
  assert.equal(
    loads("Fuel and payload only partly loaded: fuel 10.0 L", true),
    "warn|Fuel and payload only partly loaded|",
  );
  for (const load of [
    // Once the aircraft has flown.
    brake,
    "Cockpit set-up is off",
    "Fuel and payload not loaded: left to you, as their switch is off",
    "Not loaded by the cockpit set-up",
  ]) {
    assert.equal(
      loads(load, false),
      "ok|Route loaded, cockpit set 14:32Z|",
      load,
    );
  }
  // What a load or a send left out is told in full, in amber, also with
  // nothing set up, but for a route of this flight alone.
  for (const status of [
    "The G1000: EDKB-EDFE loaded without 2 points",
    "The G1000: EDKB-EDFE loaded without altitudes",
    "The G1000: EDKB-EDFE loaded; 2 points not found yet",
    "Handed to the avionics at 14:31Z; 2 points not found yet, as positions",
  ]) {
    assert.equal(
      of({ status, setup: did("Cockpit set 14:32Z: ALT 4500") }),
      "warn|" + status + "|",
      status,
    );
    assert.equal(of({ status }), "warn|" + status + "|", status);
    assert.equal(of({ status, sent: false }), "|" + status + "|", status);
  }
  // A tap on Set up the cockpit now, handed to the route plugin.
  const asks = "Asking the G1000 to set up the cockpit…";
  assert.equal(
    of({
      page: pageState({ asks, setUp: true }),
      setup: did("Cockpit set 14:32Z: ALT 4500"),
    }),
    "busy|" + asks + "|",
  );
  // The avionics' question, over the way to the route's start, but not
  // over what the airport's set-up waits for, which the page's steps say.
  const asked = {
    status: "The G1000 asks whether to load EDKB-EDFE",
    sent: false,
    page: pageState({ asked: true }),
  };
  assert.equal(
    of(Object.assign({ steps: step(1, "At its start", "x") }, asked)),
    "busy|The G1000 asks whether to load EDKB-EDFE|",
  );
  assert.equal(
    of(Object.assign({ steps: step(2, "Battery", "Turn it on") }, asked)),
    "busy|Turn it on|step",
  );
});

test("stepsHtml: a ring for each step, ticked where done, what to do, and the avionics' power as a bar", () => {
  const { stepsHtml } = app();
  const steps = (at, o) =>
    Object.assign(
      {
        steps: ["Route", "At its start", "Battery", "Avionics", "Set"].map(
          (label, i) => ({ label, done: i < at }),
        ),
        at,
        short: "",
        title: "Do <this>",
        text: "Then & that",
        lasted: null,
        stuck: false,
      },
      o,
    );
  const html = stepsHtml(steps(2));
  assert.equal(html.split('"sdc-tick"').length - 1, 2);
  assert.equal(html.split('class="sdc-step sdc-done"').length - 1, 2);
  assert.match(html, /class="sdc-step sdc-now">(?:(?!sdc-step).)*>Battery</);
  // The line to the step to do now is green.
  assert.equal(html.split("sdc-line sdc-done").length - 1, 4);
  assert.ok(
    html.includes("Do &lt;this&gt;") && html.includes("Then &amp; that"),
  );
  assert.doesNotMatch(html, /sdc-second|sdc-warn/);
  const bar = stepsHtml(steps(4, { lasted: 3 }));
  assert.equal(bar.split('class="sdc-second sdc-on"').length - 1, 3);
  assert.equal(bar.split('class="sdc-second"').length - 1, 2);
  assert.match(
    stepsHtml(steps(2, { stuck: true })),
    /<div class="sdc-item sdc-alert sdc-warn"><span class="sdc-mark warn"><\/span>On already\? Then this aircraft doesn&#39;t tell the app that it has power, so the app can&#39;t set the cockpit: set it by hand</,
  );
});

test("view: the steps on the Cockpit page while the set-up waits, with what it will set, then what it set", () => {
  const { scope, sender, r } = viewed({
    "KOHLSMAN SETTING MB:1": 1013,
    "SEA LEVEL PRESSURE": 1018,
    "COM AVAILABLE:1": 1,
    "COM AVAILABLE:2": 1,
  });
  const shown = (name) => r[name].instance.style.display !== "none";
  const text = (name) =>
    r[name].instance.innerHTML
      .replace(/<[^>]*>/g, "|")
      .replace(/\|+/g, "|")
      .replace(/\u00a0/g, " ");
  assert.ok(!shown("stepsCard"));
  assert.equal(text("setupHead"), "|Not set yet|");
  // With SkyDemon routes off none comes, as its switch can't turn on.
  sender.reason = "SkyDemon routes are off: tick them in Settings and restart";
  sender.status.set("SkyDemon routes are off: x");
  assert.equal(text("setupHead"), "|Off while SkyDemon routes are off|");
  sender.setupSwitch.on.set(false);
  assert.equal(text("setupHead"), "|Cockpit set-up is off|");
  sender.reason = "";
  sender.setupSwitch.on.set(true);
  assert.equal(text("setupHead"), "|Not set yet|");

  sender.details.set(routeDetails(scope, ROUTE));
  sender.route = ROUTE;
  sender.setupState.set(
    "Cockpit set-up waits for the avionics' power\nPower after 30 s: …",
  );
  const steps = new scope.SetupSteps();
  steps.lookPower();
  const look = (o) =>
    steps.look(
      Object.assign(
        {
          state: sender.setupState.get(),
          route: true,
          from: "AD01",
          atStart: true,
          moving: false,
          noLoads: "",
        },
        o,
      ),
    );
  sender.steps.set(look());
  assert.ok(shown("stepsCard"));
  // The step to do is the status line's, on blue, and not again in the card.
  const step = sender.steps.get();
  assert.ok(text("statusBar").includes(step.short), text("statusBar"));
  assert.ok(r.statusBar.instance.classes.has("sdc-todo"));
  assert.ok(!text("stepsCard").includes(step.title), text("stepsCard"));
  assert.equal(text("setupHead"), "|Will be set|");
  assert.match(r.setupValues.instance.innerHTML, /sdc-three sdc-coming/);
  assert.match(text("setupValues"), /Payload\|80 kg\|/);
  // Until the sim's facilities are known, whose radios.
  assert.equal(
    text("setupNot"),
    "Also the COM radios for its start and the NAV radios for the route",
  );
  // Not as it sets again only what the route changed.
  const state = sender.setupState.get();
  sender.setupState.set(
    "Cockpit set-up waits for the avionics' power, to set again what the route changed\n" +
      "Autopilot altitude 5,000 ft: the route's first leg, changed with the route",
  );
  sender.steps.set(look({ noLoads: "the engines run" }));
  assert.equal(text("setupHead"), "|Will be set again|");
  assert.equal(text("setupValues"), "|Altitude|5,000 ft|");
  assert.ok(!shown("setupNot"));
  sender.setupState.set(state);
  sender.facs = {
    id: ROUTE.id,
    result: { facs: [NAV_FACILITIES[0], null, null] },
  };
  sender.steps.set(look());
  assert.match(
    text("setupValues"),
    /\|COM1\|121\.855\|EDAA Delivery\|COM2\|123\.130\|EDAA ATIS\|/,
  );
  assert.ok(!shown("setupNot"));
  // Not the fuel and payload where it wouldn't load them.
  sender.steps.set(look({ noLoads: "the engines run" }));
  assert.doesNotMatch(text("setupValues"), /Payload/);
  assert.equal(text("setupNot"), "Not the fuel and payload: the engines run");
  // Where to go, also where the line has no more than the step.
  const status = sender.status.get();
  sender.status.set("");
  sender.steps.set(
    look({
      state: "Cockpit not set up: not at the route's start (12 NM away)",
      atStart: false,
    }),
  );
  assert.equal(text("statusBar"), "|Not at the route&#39;s start|");
  assert.match(text("stepsCard"), /\|Go to AD01\|/);
  sender.status.set(status);
  sender.steps.set(look());
  assert.match(text("setupLine"), /What it waits for/);
  assert.match(
    text("setupLines"),
    /waits for the avionics&#39; power\|Power after 30 s: …/,
  );
  // Without the fuel and payload switched on, not those.
  sender.loadsSwitch.on.set(false);
  assert.doesNotMatch(text("setupValues"), /Payload|Fuel/);

  // Without a route for the flight, those of the airport alone, though
  // the route flown is still shown: with a route plugin, whose they are.
  const alone =
    "Cockpit set-up waits for the avionics' power\nFor EDAA, without a route: after the landing";
  sender.steps.set(look({ route: false, state: alone }));
  assert.equal(text("setupHead"), "|Will be set for EDAA|");
  assert.ok(!shown("setupValues"));
  assert.equal(text("setupNot"), "The QNH and the COM radios");
  const edaa = NAV_FACILITIES[0];
  sender.setup.waiting = {
    route: scope.airportRoute(edaa),
    departure: edaa,
    fixes: [],
  };
  sender.steps.set(look({ route: false, state: alone }));
  assert.match(text("setupValues"), /^\|QNH\|.*\|COM1\|.*\|COM2\|/);
  assert.doesNotMatch(text("setupValues"), /Payload|Heading|Altitude/);
  assert.ok(!shown("setupNot"));
  sender.setup.waiting = null;

  // What it did, once it did, instead, escaped.
  sender.steps.set(null);
  sender.setupStatus.set("Cockpit set 01:00Z: HDG 090; not taken: ALT");
  sender.setupWarn = true;
  sender.setupLines.set([
    "Heading bug 090°: <b>",
    "Autopilot altitude FL80 not taken by this aircraft",
    "ADF not set: no NDB on the route",
  ]);
  assert.ok(!shown("stepsCard"));
  assert.equal(
    r.setupHead.instance.innerHTML,
    sdcItem("", "Cockpit set 01:00Z"),
  );
  assert.equal(text("setupValues"), "|Heading|090°|");
  assert.equal(
    text("setupBad"),
    "|Set by hand, not taken by this aircraft:|Altitude|FL80|",
  );
  // Nothing to do about it: below the tap alone.
  assert.ok(!shown("setupNot"));
  assert.match(text("setupLines"), /ADF not set: no NDB on the route/);
  assert.match(text("setupLines"), /Heading bug 090°: &lt;b&gt;/);
  // About to set up anew: what it will set, no warning, and what it did
  // below a tap.
  sender.steps.set(look());
  assert.equal(text("setupHead"), "|Will be set again|");
  assert.match(text("setupValues"), /\|COM1\|/);
  assert.ok(!shown("setupBad"));
  assert.match(
    text("setupLines"),
    /^\|Cockpit set 01:00Z: .*\|Heading bug 090°.*not taken by/,
  );
  sender.steps.set(null);
  // Of a set again, what was set before it too, listed below a tap.
  sender.setupEarlier = ["COM1 121.900: EDAA's", "Heading bug 080°"];
  sender.setupStatus.set("Cockpit set again 01:05Z (the route changed)");
  assert.equal(text("setupValues"), "|COM1|121.900|EDAA|Heading|090°|changed|");
  assert.match(
    text("setupLines"),
    /Heading bug 090°.*\|Set before:\|COM1 121\.900.*\|Heading bug 080°/,
  );
  // What the heading bug was set to since, at takeoff or on final, in the
  // place of either, and listed in that of what the set-up did last.
  sender.bugSaid.set("Heading bug 247°, runway 25");
  assert.equal(
    text("setupValues"),
    "|COM1|121.900|EDAA|Heading|247°|runway 25|",
  );
  assert.match(
    text("setupLines"),
    /^\|Heading bug 247°, runway 25\|.*Set before:\|.*\|Heading bug 080°/,
  );
  assert.ok(!text("setupLines").includes("090°"));
  // Also of several.
  const lines = sender.setupLines.get();
  const stays = "HDG 120 stays, not set to 90: changed since";
  sender.setupLines.set(lines.concat(stays));
  assert.ok(!text("setupLines").includes("HDG 120"));
  assert.match(text("setupValues"), /\|Heading\|247°\|runway 25\|/);
  sender.setupLines.set(["ADF not set: no NDB on the route"]);
  assert.match(
    text("setupLines"),
    /ADF not set.*\|Heading bug 247°, runway 25\|Set before:\|/,
  );
  assert.equal(
    text("setupValues"),
    "|COM1|121.900|EDAA|Heading|247°|runway 25|",
  );
  sender.bugSaid.set("Heading bug 248° not taken by this aircraft");
  assert.equal(text("setupValues"), "|COM1|121.900|EDAA|");
  assert.match(text("setupBad"), /\|Heading\|248°\|$/);
  sender.setupEarlier = [];
  sender.bugSaid.set("Heading bug 248°, final of ILS 25");
  assert.equal(text("setupValues"), "|Heading|248°|final of ILS 25|");
  sender.bugSaid.set("Heading bug 248° not taken by this aircraft");
  assert.equal(
    text("setupBad"),
    "|Set by hand, not taken by this aircraft:|Heading|248°|",
  );
  assert.ok(!shown("setupValues"));
  sender.bugSaid.set("");
  // What a tap on Set up the cockpit now asked the route plugin for, in
  // its place, on the status line alone, the Route card saying what happened
  // to the route.
  const route = text("routeLine");
  const asks = "Asking the G1000 to set up the cockpit…";
  sender.page.set(pageState({ asks }));
  assert.ok(!shown("setupHead"));
  assert.ok(r.statusBar.instance.innerHTML.includes(asks));
  assert.equal(text("routeLine"), route);
  sender.taxiStatus.set("Fuel x");
  assert.equal(text("setupHead"), "|" + asks + "|");
  sender.taxiStatus.set("");
  sender.page.set(pageState());
  // Before takeoff the status line says that the fuel differs, not why.
  const brakeOff = "Fuel and payload not loaded: the parking brake is off";
  sender.setupLines.set([brakeOff]);
  sender.taxiStatus.set("Fuel x");
  sender.page.set(pageState({ load: "" }));
  assert.equal(
    text("setupNot"),
    "Not set: fuel and payload (the parking brake is off)",
  );
  sender.taxiStatus.set("");
  sender.page.set(pageState({ load: brakeOff, missed: true }));
  assert.ok(!shown("setupNot"));
  assert.ok(text("statusBar").includes(brakeOff));
  sender.page.set(pageState());
  // One that set nothing the page knows: all it says.
  sender.setupWarn = false;
  sender.setupStatus.set("Cockpit set 01:00Z: LIGHTS");
  sender.setupLines.set([]);
  assert.equal(text("setupHead"), "|Cockpit set 01:00Z: LIGHTS|");
  assert.ok(!shown("setupValues") && !shown("setupBad") && !shown("setupNot"));
});

test("view: the heading bug at takeoff also without a set-up, and by one the runway it was set to", () => {
  const { sender, r } = viewed();
  const text = (name) =>
    r[name].instance.innerHTML.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
  sender.setupSwitch.on.set(false);
  const head = text("setupHead");
  sender.bugSaid.set("Heading bug 247°, runway 25");
  assert.equal(text("setupValues"), "|Heading|247°|runway 25|");
  assert.equal(text("setupHead"), head);
  sender.bugSaid.set("");
  sender.setupStatus.set("Cockpit set 01:00Z: HDG 247, CRS1 093");
  sender.setupLines.set([
    "Heading bug 247°: runway 25's magnetic heading, 249° true, variation 2° E",
    "NAV1 course 093°: the first leg's magnetic course, 095° true, variation 2° E",
  ]);
  assert.equal(
    text("setupValues"),
    "|Heading|247°|runway 25|NAV1 course|093°|",
  );
});

test("view: what to tap Set up the cockpit now for, once on the page, where the status line says it, with the button", () => {
  const { sender, r } = viewed();
  const shown = (name) => r[name].instance.style.display !== "none";
  const why = "Cockpit left as it is: set up before the last landing";
  sender.setupState.set(why);
  assert.ok(shown("setupHead") && !shown("setUpButtons"));
  sender.page.set(pageState({ setUp: true }));
  assert.ok(r.statusBar.instance.innerHTML.includes(why));
  assert.ok(!shown("setupHead") && shown("setUpButtons"));
  sender.taxiStatus.set("Fuel x");
  assert.ok(shown("setupHead") && shown("setUpButtons"));
});

test("view: Send to avionics on the Cockpit page, filled where needed, then on the Plan page too, Send again once sent", () => {
  const { sender, r } = viewed();
  let sent = 0;
  sender.sendNewest = () => sent++;
  const shown = () =>
    [r.sendButtons, r.sendRow].map((x) => x.instance.style.display !== "none");
  const filled = () => r.send.instance.classes.has("sdc-needed");
  assert.deepEqual(shown(), [false, false]);
  // Can send, not needed.
  sender.canSend.set(true);
  assert.deepEqual(shown(), [true, false]);
  assert.ok(!filled());
  // Gone, e.g. as a route plugin loads the routes.
  sender.canSend.set(false);
  assert.deepEqual(shown(), [false, false]);
  // Needed.
  sender.page.set(pageState({ send: true }));
  assert.deepEqual(shown(), [true, true]);
  assert.ok(filled());
  r.send.instance.listeners.click();
  r.sendHere.instance.listeners.click();
  assert.equal(sent, 2);

  assert.equal(r.send.instance.textContent, "Send to avionics");
  assert.equal(r.sendHere.instance.textContent, "Send to avionics");
  sender.sent.set(true);
  assert.equal(r.send.instance.textContent, "Send again");
  sender.sent.set(false);
  assert.equal(r.send.instance.textContent, "Send to avionics");
});

test("view: Set up the cockpit now on the Cockpit page wherever it can, filled where needed", () => {
  const { sender, r } = viewed();
  let taps = 0;
  sender.setUpNow = () => taps++;
  const row = r.setUpButtons.instance;
  const filled = () => r.setUp.instance.classes.has("sdc-needed");
  assert.equal(row.style.display, "none");
  sender.canSetUp.set(true);
  assert.equal(row.style.display, "");
  assert.ok(!filled());
  sender.page.set(pageState({ setUp: true }));
  assert.ok(filled());
  r.setUp.instance.listeners.click();
  assert.equal(taps, 1);
  sender.page.set(pageState());
  sender.canSetUp.set(false);
  assert.equal(row.style.display, "none");
});

test("view: the button that sends loads the route where a route plugin does", () => {
  const { sender, r } = viewed();
  sender.avionics = "G3000";
  sender.canSend.set(true);
  assert.equal(r.send.instance.textContent, "Load in the G3000");
  sender.sent.set(true);
  assert.equal(r.send.instance.textContent, "Load again in the G3000");
});

test("view: the fuel and payload on the Plan page, with Load where it can, filled, with why, where needed, then on the Cockpit page too", () => {
  const { scope, sender, r } = viewed();
  let loaded = 0;
  sender.loadNewest = () => loaded++;
  const shown = (name) => r[name].instance.style.display !== "none";
  const text = (name) =>
    r[name].instance.innerHTML.replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ");
  // Nothing to say: no card.
  assert.ok(!shown("fuelCard") && !shown("needCard"));

  sender.details.set(routeDetails(scope, ROUTE));
  assert.ok(shown("fuelCard") && !shown("needCard"));
  assert.match(text("fuelHead"), /^Payload80 kg/);
  assert.ok(!shown("loadButtons") && !shown("loadedLine"));

  // The table below a tap.
  assert.equal(text("fuelLine"), "Tanks and seats");
  assert.ok(!shown("fuelMore"));
  r.fuelFold.instance.listeners.click();
  assert.ok(shown("fuelMore"));
  assert.match(r.fuelLoads.instance.innerHTML, /^<table class="sdc-loads">/);
  assert.ok(!shown("reloadButtons"));
  // Load where it can, below them, as nothing asks for it.
  const more = r.fuelMore.instance.children;
  assert.deepEqual(more, [r.fuelLoads.instance, r.reloadButtons.instance]);
  sender.canLoad.set(true);
  assert.ok(shown("reloadButtons") && !shown("loadButtons"));
  assert.ok(!shown("needCard"));
  assert.ok(!r.reload.instance.classes.has("sdc-needed"));
  r.reload.instance.listeners.click();
  assert.equal(loaded, 1);
  // On the card again once a tap on it went wrong.
  sender.loadMark.set("warn");
  sender.loadStatus.set("Not loaded (MSFS didn't answer)");
  assert.ok(shown("loadButtons") && !shown("reloadButtons"));
  assert.ok(r.load.instance.classes.has("sdc-needed"));
  assert.ok(shown("needButtons"));
  assert.ok(shown("needStatus") && !shown("needLine"));
  assert.ok(r.needCard.instance.classes.has("sdc-asks"));
  sender.loadStatus.set("");
  assert.ok(shown("reloadButtons") && !shown("loadButtons"));

  // Needed: with why, escaped, on both pages.
  sender.page.set(pageState({ load: "Fuel and payload not loaded: <why>" }));
  assert.ok(shown("loadButtons") && !shown("reloadButtons"));
  assert.ok(r.load.instance.classes.has("sdc-needed"));
  assert.ok(shown("needCard") && shown("needButtons"));
  // Above the others, amber, as what is wrong, not as what the pilot has
  // left to himself.
  const amber = () => [
    /sdc-mark warn/.test(r.needLine.instance.innerHTML),
    /sdc-mark warn/.test(r.loadedLine.instance.innerHTML),
  ];
  sender.page.set(
    pageState({ load: "Fuel and payload not loaded: <why>", missed: true }),
  );
  const [column] = r.cockpitPage.instance.children;
  assert.ok(column.children[1] === r.needCard.instance);
  // Not again below the status line that says it.
  assert.equal(text("statusBar"), "Fuel and payload not loaded: &lt;why&gt;");
  assert.ok(!shown("needLine") && !shown("loadedLine"));
  assert.ok(shown("needButtons") && shown("loadButtons"));
  const { status } = sender;
  const before = status.get();
  sender.failing = "x";
  status.set("SkyDemonConnect isn't answering");
  assert.deepEqual(amber(), [true, true]);
  sender.failing = null;
  status.set(before);
  const left = "Fuel and payload not loaded: left to you";
  sender.page.set(pageState({ load: left }));
  assert.deepEqual(amber(), [false, false]);
  assert.equal(text("needLine"), left);
  // That the set-up is off, its card says below: here only on the Plan page.
  sender.page.set(pageState({ load: "Cockpit set-up is off" }));
  assert.equal(text("loadedLine"), "Cockpit set-up is off");
  assert.ok(shown("needButtons") && !shown("needLine"));
  // To come by itself: said on the Plan page alone, the button not filled.
  sender.page.set(
    pageState({ later: "Will be loaded with the cockpit set-up" }),
  );
  assert.equal(text("loadedLine"), "Will be loaded with the cockpit set-up");
  assert.ok(!shown("needCard") && !shown("loadButtons"));
  sender.page.set(pageState({ load: "Fuel and payload not loaded: <why>" }));
  assert.equal(text("loadedLine"), "Fuel and payload not loaded: &lt;why&gt;");
  assert.equal(text("needLine"), "Fuel and payload not loaded: &lt;why&gt;");
  r.load.instance.listeners.click();
  r.loadHere.instance.listeners.click();
  assert.equal(loaded, 3);

  // The warning before takeoff, which the status line says, Load without a
  // why of its own.
  sender.taxiStatus.set("Payload <1 kg>");
  sender.page.set(pageState({ load: "" }));
  assert.equal(text("statusBar"), "Payload &lt;1 kg&gt;");
  assert.ok(!shown("taxiLine") && !shown("needLine"));
  assert.ok(shown("loadButtons") && !shown("loadedLine"));
  assert.ok(shown("needButtons"));
  // In the cards while that says something else.
  sender.failing = "x";
  status.set("SkyDemonConnect isn't answering");
  assert.equal(text("taxiLine"), "Payload &lt;1 kg&gt;");
  assert.equal(text("needLine"), "Payload &lt;1 kg&gt;");
  sender.failing = null;
  status.set(before);

  // What loading said, on both, until the flight ends.
  sender.taxiStatus.set("");
  sender.page.set(pageState());
  sender.loadMark.set("ok");
  sender.loadStatus.set("Loaded at 01:00Z: <x>");
  assert.equal(
    r.loadStatus.instance.innerHTML,
    sdcItem("ok", "Loaded at 01:00Z: &lt;x&gt;"),
  );
  assert.equal(text("loadStatus"), "Loaded at 01:00Z: &lt;x&gt;");
  // Of what, without the button.
  assert.equal(text("needStatus"), "Loaded at 01:00Z: &lt;x&gt;");
  assert.ok(!shown("needLine") && !r.needCard.instance.classes.has("sdc-asks"));
  assert.ok(shown("needCard") && !shown("needButtons"));

  // Of what the aircraft didn't take, that alone, where it tells it, also
  // not again among what the set-up did.
  const partly = "Fuel and payload only partly loaded: ";
  const holds = "the aircraft holds 10.0 L";
  const lines = () =>
    ["loadedLine", "needLine", "setupBad"].map((name) =>
      shown(name) ? text(name).replace(/<[^>]*>/g, "") : "",
    );
  sender.setupStatus.set("Cockpit set 01:00Z; not taken: LOAD");
  sender.setupLines.set([partly + holds]);
  for (const [did, said] of [
    ["", [partly + holds, partly + holds, ""]],
    ["Loaded at 01:00Z: " + holds, ["", "", ""]],
    [
      "Fuel and payload only partly loaded again at 01:00Z, changed in SkyDemon: " +
        holds,
      ["", "", ""],
    ],
    // A load that read nothing back.
    ["Not loaded (MSFS didn't answer)", [partly + holds, partly + holds, ""]],
  ]) {
    sender.loadStatus.set(did);
    sender.page.set(pageState({ load: partly + holds, missed: true }));
    assert.deepEqual(lines(), said, did);
  }
  // In flight, without that card: by the set-up.
  sender.loadStatus.set("");
  sender.page.set(pageState());
  assert.deepEqual(lines(), ["", "", partly + holds]);
  // Loaded in part again since, another: that alone.
  const { loadsSince } = sender;
  const now = "the aircraft holds 12.0 L";
  sender.loadsSince = () => partly + now;
  sender.loadStatus.set("Loaded at 01:10Z: " + now);
  sender.page.set(pageState({ load: "", missed: false }));
  assert.deepEqual(lines().slice(2), [""]);
  // Loaded since, what the route had none of then goes, where it has some.
  const none = ["fuel", "payload"].map((what) => what + " (none in the route)");
  sender.setupLines.set([
    "Fuel not set: none in the route",
    "Payload not set: none in the route",
  ]);
  sender.loadsSince = () => "";
  for (const [has, left] of [
    [[], none],
    [[true], [none[1]]],
    [[false], [none[0]]],
    [[false, true], []],
  ]) {
    const loads = has.map((fuel) => ({ name: "A", fuel, amount: 1 }));
    sender.route = Object.assign({}, ROUTE, { loads });
    sender.page.set(pageState());
    assert.equal(
      text("setupNot"),
      left.length > 0 ? "Not set: " + left.join(", ") : "",
    );
  }
  sender.route = null;
  sender.loadsSince = loadsSince;
  sender.page.set(pageState());
  sender.setupStatus.set("");
  sender.setupLines.set([]);

  // Loaded with the set-up.
  sender.loadStatus.set("");
  sender.setupStatus.set("Cockpit set 01:00Z: fuel and payload");
  sender.setupLines.set(["Fuel and payload, SkyDemon's: payload on 1 station"]);
  assert.equal(text("loadedLine"), "Loaded with the cockpit set-up");
  assert.ok(!shown("needCard"));
  // Not the fuel, where Refuel at stops keeps that aboard.
  sender.setupLines.set([
    "Fuel and payload, SkyDemon's: fuel 40 L, kept: Refuel at stops is off; payload on 1 station",
  ]);
  sender.page.set(pageState());
  assert.equal(
    text("loadedLine"),
    "Payload loaded with the cockpit set-up, the fuel aboard stays",
  );
  sender.setupLines.set(["Fuel and payload, SkyDemon's: payload on 1 station"]);
  sender.page.set(pageState());

  // Where the aircraft differ, said on the line to tap.
  const d = routeDetails(scope, ROUTE);
  d.plan.differences = ["Maximum takeoff weight 1,000 kg, not 1,100 kg"];
  sender.details.set(d);
  assert.equal(
    r.fuelLine.instance.innerHTML,
    sdcAlert("The aircraft differs from SkyDemon's"),
  );
});

test("view: the cockpit set-up's switches, each with what it does and whether it is on", () => {
  const { sender, r } = viewed();
  const toggled = [];
  sender.toggleSetup = () => toggled.push("setup");
  sender.toggleLoads = () => toggled.push("loads");
  sender.toggleNext = () => toggled.push("next");
  sender.toggleBug = () => toggled.push("bug");
  sender.toggleRefuel = () => toggled.push("refuel");
  const text = (name) =>
    r[name].instance.innerHTML.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
  assert.match(
    text("setupSwitch"),
    /^\|Cockpit set-up\|At the route&#39;s start; without a route, the airport&#39;s QNH and radios\|On\|$/,
  );
  assert.equal(
    text("loadsSwitch"),
    "|With fuel and payload|Off: you load them yourself|On|",
  );
  assert.equal(
    text("refuelSwitch"),
    "|Refuel at stops|Off: after a landing the fuel aboard stays, only the payload loads|On|",
  );
  assert.equal(
    text("nextSwitch"),
    "|Next frequency on standby|On COM1, e.g. the Tower while you talk to Ground|On|",
  );
  assert.equal(
    text("bugSwitch"),
    "|Heading bug and course|To the runway and the final; an HSI&#39;s course to each GPS leg|On|",
  );
  assert.match(r.setupSwitch.instance.innerHTML, /sdc-track sdc-on/);
  sender.setupSwitch.on.set(false);
  assert.match(text("setupSwitch"), /\|Off\|$/);
  assert.doesNotMatch(r.setupSwitch.instance.innerHTML, /sdc-on/);
  assert.match(text("loadsSwitch"), /\|On\|$/);
  sender.loadsSwitch.on.set(false);
  assert.match(text("loadsSwitch"), /\|Off\|$/);
  assert.match(text("nextSwitch"), /\|On\|$/);
  sender.nextSwitch.on.set(false);
  assert.match(text("nextSwitch"), /\|Off\|$/);
  r.setupSwitch.instance.listeners.click();
  r.loadsSwitch.instance.listeners.click();
  r.nextSwitch.instance.listeners.click();
  assert.match(text("bugSwitch"), /\|On\|$/);
  sender.bugSwitch.on.set(false);
  assert.match(text("bugSwitch"), /\|Off\|$/);
  r.bugSwitch.instance.listeners.click();
  r.refuelSwitch.instance.listeners.click();
  assert.deepEqual(toggled, ["setup", "loads", "next", "bug", "refuel"]);
  // Below a tap, but which are off is seen without it.
  assert.equal(r.toolsMore.instance.style.display, "none");
  const LINE = "Set-up switches, create aircraft";
  assert.equal(
    text("toolsLine"),
    LINE +
      "|Off: cockpit set-up, fuel and payload, next frequency on standby, heading bug and course|",
  );
  r.toolsFold.instance.listeners.click();
  assert.equal(r.toolsMore.instance.style.display, "");
  assert.equal(text("toolsLine"), LINE);
  r.toolsFold.instance.listeners.click();
  sender.setupSwitch.on.set(true);
  sender.nextSwitch.on.set(true);
  sender.bugSwitch.on.set(true);
  assert.equal(text("toolsLine"), LINE + "|Off: fuel and payload|");
  sender.refuelSwitch.on.set(false);
  assert.equal(
    text("toolsLine"),
    LINE + "|Off: fuel and payload, refuel at stops|",
  );
  sender.refuelSwitch.on.set(true);
  // Closed with the flight, too.
  r.toolsFold.instance.listeners.click();
  assert.equal(text("toolsLine"), LINE);
  sender.page.set(pageState({ flight: 1 }));
  assert.equal(r.toolsMore.instance.style.display, "none");
  assert.equal(text("toolsLine"), LINE + "|Off: fuel and payload|");
  sender.loadsSwitch.on.set(true);
  assert.equal(text("toolsLine"), LINE);
  // What failed, only then, and without the tap.
  assert.equal(r.switchLine.instance.style.display, "none");
  sender.setupSwitch.status.set("Not changed (<no answer>)");
  assert.equal(
    r.switchLine.instance.innerHTML,
    sdcAlert("Not changed (&lt;no answer&gt;)"),
  );
  assert.equal(r.switchLine.instance.style.display, "");
  assert.ok(!r.toolsMore.instance.children.includes(r.switchLine.instance));
});

test("view: SkyDemonConnect's version at the Cockpit page's end, small, once an answer told it, escaped", () => {
  const { sender, r } = viewed();
  const line = r.versionLine.instance;
  const [column] = r.cockpitPage.instance.children;
  assert.equal(column.children.at(-1), r.toolsCard.instance);
  assert.equal(r.toolsCard.instance.children.at(-1), r.toolsMore.instance);
  assert.equal(r.toolsMore.instance.children.at(-1), line);
  assert.equal(line.props.class, "sdc-hint");
  assert.equal(line.style.display, "none");
  sender.connectVersion.set("v0.9.1-31-gbcaddc6");
  assert.equal(line.innerHTML, "SkyDemonConnect v0.9.1-31-gbcaddc6");
  assert.equal(line.style.display, "");
  sender.connectVersion.set("<dev>");
  assert.equal(line.innerHTML, "SkyDemonConnect &lt;dev&gt;");
  sender.connectVersion.set("");
  assert.equal(line.style.display, "none");
});

test("view: once landed, where and how long, in place of the next point", () => {
  const { scope, sender, r, values } = viewed();
  const shown = (name) => r[name].instance.style.display !== "none";
  const text = (name) =>
    r[name].instance.innerHTML.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
  sender.details.set(routeDetails(scope, ROUTE));
  // The one flown.
  sender.measured.details = sender.details.get();
  const live = {
    routeId: ROUTE.id,
    legIndex: 2,
    at: [null, null, { nm: 5, ete: 60, eta: 3600, fuel: 10 }],
    passed: [3000, 3300, null],
    gs: 90,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
  };
  sender.live.set(live);
  assert.ok(shown("nextCard") && !shown("landedCard"));
  const end = ROUTE.points[ROUTE.points.length - 1];
  const times = (o) =>
    sender.times.set(Object.assign(scope.noTimes(), { takeoff: 3000 }, o));
  values["PLANE LATITUDE"] = end.lat;
  values["PLANE LONGITUDE"] = end.lon;
  // Down, as at a touch and go: as before, until it is summed up.
  times({ landing: 3600 });
  sender.live.set(Object.assign({}, live));
  assert.ok(shown("nextCard") && !shown("landedCard"));
  sender.flown.set(FLOWN);
  assert.ok(!shown("nextCard") && shown("landedCard"));
  assert.match(
    text("landed"),
    /^\|Landed at AD02\|01:00Z\|Flight time\|0:10\|/,
  );
  // Where it landed stays as it taxies, or is looked at elsewhere.
  values["PLANE LATITUDE"] = end.lat + 1;
  times({ landing: 3600, onBlocks: 3700 });
  assert.match(text("landed"), /Landed at AD02/);
  // Off again, and landed away from the destination.
  times({});
  sender.flown.set(null);
  sender.live.set(Object.assign({}, live));
  assert.ok(shown("nextCard") && !shown("landedCard"));
  times({ landing: 4000 });
  sender.flown.set(FLOWN);
  assert.match(text("landed"), /^\|Landed\|01:06Z\|/);
  // On a far runway of the destination, within 5 NM as its ATA in the
  // pilot log, and just beyond.
  for (const [nm, at] of [
    [4.9, "Landed at AD02"],
    [5.1, "Landed"],
  ]) {
    times({});
    values["PLANE LATITUDE"] = end.lat + nm / 60;
    times({ landing: 4000 });
    assert.ok(text("landed").startsWith("|" + at + "|"), nm + " NM");
  }
});

test("view: the points of the route flown unfold below the flight summed up, with a tap, closed at first and for a flight without them", () => {
  const { sender, r, scope } = viewed();
  const fold = r.pointsFold.instance;
  const more = r.pointsMore.instance;
  const shown = (el) => el.style.display !== "none";
  sender.times.set(
    Object.assign(scope.noTimes(), { takeoff: 3600, landing: 6060 }),
  );
  sender.flown.set(FLOWN);
  assert.ok(shown(r.landedCard.instance) && !shown(fold) && !shown(more));
  const point = (o) =>
    Object.assign(
      { name: "P", full: "", sec: 0, gal: 20, plan: 0, left: 70, parts: null },
      o,
    );
  const by = Object.assign({}, FLOWN, {
    planned: { sec: 2100, fuel: 23.6, nm: 70 },
    points: [
      point({ name: "EDAA" }),
      point({ name: "<MID>", full: "Middle", sec: null, plan: 900, gal: null }),
      point({
        name: "SGB",
        sec: 1800,
        plan: 1560,
        gal: 16,
        left: null,
        parts: { wind: 200, way: 40, climb: 0, speed: 0, paused: 0 },
      }),
      point({ name: "EDBB", sec: 2460, plan: 2100, gal: 13.6, left: 46.4 }),
    ],
    route: { name: "EDAA-EDBB", fuelUnit: "L" },
  });
  sender.flown.set(by);
  assert.ok(shown(fold) && !shown(more));
  const line = r.pointsLine.instance;
  assert.match(line.innerHTML, /Point by point/);
  assert.match(line.innerHTML, /largest \+4\u00a0min, to SGB/);
  fold.listeners.click({});
  assert.ok(shown(more));
  // Not passed: a dash and no difference; its stretch with the next one's.
  assert.deepEqual(landedLines(more.innerHTML), [
    "EDAA-EDBB | Over / Plan | Diff. / min | Fuel left (L) / Plan",
    "EDAA | 01:00Z / takeoff |  | 75.7 / 70.0",
    "&lt;MID&gt; / Middle | \u2013 / 01:15Z |  | \u2013 / 70.0",
    "SGB | 01:30Z / 01:26Z | +4 | 60.6",
    "headwind +3\u00a0min \u00b7 longer way +1\u00a0min",
    "EDBB | 01:41Z / 01:35Z | +6 | 51.5 / 46.4",
  ]);
  sender.flown.set(null);
  assert.ok(!shown(fold) && !shown(more));
});

test("pluginSetupWarn: a route plugin's set-up not all taken, by its line or, cut short, by its lines", () => {
  const { pluginSetupWarn } = app();
  assert.equal(
    pluginSetupWarn("Cockpit set: HDG 090; not taken: ALT", []),
    true,
  );
  const cut = "Cockpit set: ALT 4500, HDG/CRS 090, COM…";
  for (const [lines, warn] of [
    [["Autopilot altitude 4,500 ft: the route's first leg"], false],
    [
      [
        "Heading bug 093°: the first leg's magnetic course (set again after it changed to 120)",
      ],
      false,
    ],
    [
      ["COM1 went back to 124.850 after it was set, not set again: taxiing"],
      true,
    ],
    [
      [
        "COM1 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own",
      ],
      true,
    ],
    [
      [
        "ALT went back to 3500 after it was set; set again, the KAS 297B's knob left it at 8500: not taken",
      ],
      true,
    ],
    // With a note after it, of an altitude select not initialised.
    [
      [
        "ALT went back to 3500 after it was set; set again, its key event's steps left it at 4000: not taken (no altitude selected on the avionics)",
      ],
      true,
    ],
    [["COM1 Ground 121.900 not taken by this aircraft"], true],
    // Of a KAS 297B's knob, the line goes on.
    [
      [
        "Autopilot altitude FL80 not taken by this aircraft (KAS 297B, by its knob)",
      ],
      true,
    ],
    [["Fuel and payload only partly loaded: fuel 10.0 L"], true],
  ]) {
    assert.equal(pluginSetupWarn(cut, lines), warn, lines[0]);
  }
});

test("setupText and pluginSetupText: what the set-up did with its time, in full and in words", () => {
  const { setupText, pluginSetupText } = app();
  assert.equal(
    setupText(
      [
        ["ALT", "5500"],
        ["HDG/CRS", "075"],
        ["COM", "DEL/ATIS"],
        ["FUEL/PAYLOAD", ""],
      ],
      [],
      "14:32Z",
    ),
    "Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, COM DEL/ATIS, fuel and payload",
  );
  assert.equal(
    setupText([["HDG", "090"]], ["ALT", "LOAD"], "14:32Z"),
    "Cockpit set 14:32Z: HDG 090; not taken: ALT, fuel and payload",
  );
  assert.equal(
    setupText([], ["COM1"], "14:32Z"),
    "Cockpit set-up 14:32Z: not taken: COM1",
  );
  assert.equal(
    setupText([], [], "14:32Z"),
    "Cockpit set-up 14:32Z: nothing set",
  );
  // A set again, of SkyDemon's change or of the sim's airport data.
  assert.equal(
    setupText([["ALT", "FL110"]], [], "14:32Z", true),
    "Cockpit set again 14:32Z (the route changed): ALT FL110",
  );
  assert.equal(
    setupText([["COM", "GUARD"]], [], "14:32Z", true, true),
    "Cockpit set again 14:32Z (changed in the sim): COM GUARD",
  );

  // The MFD's line, as the route plugin's set-up made it.
  for (const [summary, text] of [
    [
      "Cockpit set: ALT 5500, HDG/CRS 075, COM, LOAD",
      "Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, COM, fuel and payload",
    ],
    [
      "Cockpit set: FUEL/PAYLOAD; not taken: COM1, LOAD",
      "Cockpit set 14:32Z: fuel and payload; not taken: COM1, fuel and payload",
    ],
    ["Cockpit set: PAYLOAD", "Cockpit set 14:32Z: payload"],
    ["Cockpit set-up not taken: ALT", "Cockpit set-up 14:32Z: not taken: ALT"],
    ["Cockpit set-up", "Cockpit set-up 14:32Z: nothing set"],
    // A word with LOAD in it stays.
    ["Cockpit set: NAV LOADX", "Cockpit set 14:32Z: NAV LOADX"],
    // A set again, of a route saved again.
    [
      "Cockpit set again: ALT FL110, HDG 093",
      "Cockpit set again 14:32Z (the route changed): ALT FL110, HDG 093",
    ],
    [
      "Cockpit set again; not taken: ALT",
      "Cockpit set again 14:32Z (the route changed): not taken: ALT",
    ],
    // Of the COM radios alone: of the sim's airport data.
    [
      "Cockpit set again: COM GUARD",
      "Cockpit set again 14:32Z (changed in the sim): COM GUARD",
    ],
    [
      "Cockpit set again: COM; not taken: COM2 STBY",
      "Cockpit set again 14:32Z (changed in the sim): COM; not taken: COM2 STBY",
    ],
    [
      "Cockpit set again: ALT FL110, COM GUARD",
      "Cockpit set again 14:32Z (the route changed): ALT FL110, COM GUARD",
    ],
    [
      "Cockpit set again; not taken: COM2",
      "Cockpit set again 14:32Z (changed in the sim): not taken: COM2",
    ],
    // Its parts left out, "…" in their place, and cut.
    [
      "Cockpit set again: COM, …; not taken: COM2",
      "Cockpit set again 14:32Z (changed in the sim): COM, …; not taken: COM2",
    ],
    [
      "Cockpit set again: COM; not taken: COM1 STBY, COM2, COM2 …",
      "Cockpit set again 14:32Z (changed in the sim): COM; not taken: COM1 STBY, COM2, COM2 …",
    ],
    // Nothing set again, all of it kept: of SkyDemon's change.
    [
      "Cockpit set again: nothing set",
      "Cockpit set again 14:32Z (the route changed): nothing set",
    ],
  ]) {
    assert.equal(pluginSetupText(summary, "14:32Z"), text, summary);
  }
  // Of the COM radios alone, but as the route's rules changed: its
  // lines say SkyDemon's.
  assert.equal(
    pluginSetupText("Cockpit set again: COM GUARD", "14:32Z", [
      "COM2 guard 121.500, changed with the route",
    ]),
    "Cockpit set again 14:32Z (the route changed): COM GUARD",
  );
  assert.equal(
    pluginSetupText("Cockpit set again: COM GUARD", "14:32Z", [
      "COM2 guard 121.500, changed in the sim",
    ]),
    "Cockpit set again 14:32Z (changed in the sim): COM GUARD",
  );
});

test("fuelHeadHtml and takeoffMass: the fuel, payload and takeoff mass", () => {
  const values = Object.assign({}, C172, { "EMPTY WEIGHT": 900 * LBS });
  const { fuelHeadHtml, takeoffMass, safeLoadPlan } = app(values);
  const route = {
    id: "r",
    fuelUnit: "L",
    performance: { taxiFuel: 5 },
    profile: { emptyKg: 900, maxKg: 1200, fuelKgPerL: 0.72 },
    loads: [
      { name: "Fuel", fuel: true, amount: 105 },
      { name: "Pilot", fuel: false, amount: 80 },
      { name: "Rear", fuel: false, amount: 120.4 },
    ],
  };
  // Its values as text, each with its name and note.
  const line = (r) =>
    fuelHeadHtml({
      route: r,
      plan: safeLoadPlan(r),
      legs: { from: "AD01", legs: [] },
    })
      .replace(/<div class="sdc-figure">/g, "; ")
      .replace(/<\/div><div class="sdc-(value|label)">/g, " ")
      .replace(/<\/?div[^>]*>/g, "")
      .replace(/^; /, "");
  // 900 kg, 200.4 kg of payload, 100 L after the taxi fuel at 0.72 kg/L.
  assert.deepEqual(plain(takeoffMass(route)), { kg: 1172.4, maxKg: 1200 });
  const fuel = "Fuel 105.0 L 27.7 gal";
  const seats = "Payload 200 kg 2 stations";
  assert.equal(
    line(route),
    fuel + "; " + seats + "; Takeoff weight 1,172 kg 28 kg below maximum",
  );
  // Above the maximum, in red; without one, the mass alone.
  const heavy = Object.assign({}, route, {
    profile: Object.assign({}, route.profile, { maxKg: 1100 }),
  });
  assert.ok(
    line(heavy).endsWith(
      '; Takeoff weight <span class="sdc-low">1,172 kg</span>' +
        ' <span class="sdc-low sdc-name">72 kg above maximum</span>',
    ),
    line(heavy),
  );
  const noMax = Object.assign({}, route, {
    profile: { emptyKg: 900, fuelKgPerL: 0.72 },
  });
  assert.deepEqual(plain(takeoffMass(noMax)), { kg: 1172.4, maxKg: 0 });
  assert.ok(line(noMax).endsWith("; Takeoff weight 1,172 kg"), line(noMax));
  // In kg, the fuel's own mass.
  const kg = Object.assign({}, route, {
    fuelUnit: "kg",
    profile: { emptyKg: 900 },
  });
  assert.equal(takeoffMass(kg).kg, 900 + 200.4 + 100);
  assert.match(line(kg), /^Fuel 105\.0 kg; /);
  // No mass where the fuel's or the aircraft's is unknown.
  for (const r of [
    Object.assign({}, route, { fuelUnitAssumed: true }),
    Object.assign({}, route, { profile: { emptyKg: 900 } }),
    Object.assign({}, route, { profile: null }),
  ]) {
    assert.equal(takeoffMass(r), null);
    assert.equal(line(r), fuel + "; " + seats);
  }
  // No tanks, e.g. a glider: the payload's mass; no more taxi fuel than fuel.
  const payload = Object.assign({}, route, { loads: route.loads.slice(1) });
  assert.equal(takeoffMass(payload).kg, 1100.4);
  assert.equal(
    line(payload),
    seats + "; Takeoff weight 1,100 kg 100 kg below maximum",
  );
  const little = Object.assign({}, route, {
    loads: [{ name: "Fuel", fuel: true, amount: 2 }, route.loads[1]],
  });
  assert.equal(takeoffMass(little).kg, 980);
  // No fuel, or no payload, planned: the aircraft's own is aboard.
  const tanks = Object.assign({}, route.profile, { fuelCapacity: 200 });
  assert.equal(line(Object.assign({}, payload, { profile: tanks })), seats);
  const noCapacity = Object.assign({}, route.profile, {
    fuelCapacity: 0,
    fuelUnusable: 6,
  });
  assert.equal(
    line(Object.assign({}, payload, { profile: noCapacity })),
    seats,
  );
  assert.equal(
    line(Object.assign({}, route, { loads: route.loads.slice(0, 1) })),
    fuel,
  );
  // Nothing to say: nothing.
  assert.equal(line(Object.assign({}, route, { loads: null })), "");
  assert.equal(fuelHeadHtml(null), "");
});

test("Sender: the page's phase: the plan's until the route's start, the cockpit's there, the flight's from off blocks until the flight ends", () => {
  const { s, values } = talking({});
  const phase = () => {
    s.refreshPage();
    return s.page.get().phase;
  };
  // A new flight starts with the plan, whatever the one before was, also
  // before the next tick, which starts its block times over.
  const next = () => {
    s.leaveFlight();
    s.startFlight();
    values["SIM ON GROUND"] = 1;
    values["GROUND VELOCITY"] = 0;
  };
  next();
  assert.equal(phase(), "plan");
  // Moving on the ground, before off blocks: still.
  values["GROUND VELOCITY"] = 2;
  assert.equal(phase(), "plan");
  // Nor in the air as the flight starts, a state the sim may still have
  // from before: only once seen flying, see flightSeen.
  values["SIM ON GROUND"] = 0;
  values["GROUND VELOCITY"] = 90;
  assert.equal(phase(), "plan");

  const flew = () => (s.seen = { flew: true, at: null });
  const offBlocks = () =>
    s.times.set(Object.assign({}, s.tracker.times, { offBlocks: 3600 }));
  for (const [what, set, want] of [
    ["sent", () => (s.sentId = "r"), "cockpit"],
    [
      "set up",
      () => s.setupStatus.set("Cockpit set 01:00Z: ALT 4500"),
      "cockpit",
    ],
    ["flown", flew, "flight"],
    ["off blocks", offBlocks, "flight"],
  ]) {
    next();
    assert.equal(phase(), "plan", what);
    set();
    assert.equal(phase(), want, what);
    // Then never back until the flight ends, also landed, or with another
    // route.
    s.sentId = null;
    s.setupStatus.set("");
    s.times.set(s.tracker.times);
    values["SIM ON GROUND"] = 1;
    values["GROUND VELOCITY"] = 0;
    assert.equal(phase(), want, what);
    assert.equal(s.page.get().flight, s.flight);
  }
  // From the cockpit's to the flight's.
  next();
  s.sentId = "r";
  assert.equal(phase(), "cockpit");
  offBlocks();
  assert.equal(phase(), "flight");
  // Not the cockpit's for the airport alone, without a route.
  next();
  s.setupShownFor = "airport:EDDK";
  s.setupStatus.set("Cockpit set 01:00Z: QNH 1018");
  assert.equal(phase(), "plan");
  // No flight: the plan's.
  s.sentId = "r";
  s.away = true;
  assert.equal(phase(), "plan");
});

test("Sender: Send to avionics where the route wasn't sent, and isn't being sent", () => {
  const { s } = talking({});
  const needed = () => {
    s.refreshPage();
    return s.page.get().send;
  };
  assert.equal(needed(), false);
  s.canSend.set(true);
  assert.equal(needed(), false, "no route");
  s.route = ROUTE;
  assert.equal(needed(), true);
  s.canSend.set(false);
  assert.equal(needed(), false, "can't send, e.g. a route plugin loads");
  s.canSend.set(true);
  s.pending = { id: "r", auto: true };
  assert.equal(needed(), false, "being sent by itself");
  s.pending.auto = false;
  assert.equal(needed(), false, "being sent by a tap");
  s.pending = { id: "older", auto: true };
  assert.equal(needed(), true);
  s.pending = null;
  s.sentId = "r";
  assert.equal(needed(), false, "sent");
  s.sentId = "older";
  assert.equal(needed(), true);
});

test("Sender: the page as a route at its start is sent and set up by itself, or offered elsewhere", async () => {
  // At its start: sent, the cockpit's page as the set-up sets up; Load
  // not needed once it loaded the fuel and payload, nor while it is about
  // to.
  const box = { route: NAV_ROUTE, sendHeld: null };
  let release;
  box.sendHeld = new Promise((resolve) => {
    release = resolve;
  });
  const { s } = cockpitSender(box);
  await poll(s);
  assert.equal(s.canLoad.get(), true);
  assert.deepEqual(
    plain(s.page.get()),
    pageState({
      phase: "cockpit",
      flight: 1,
      later: "Will be loaded with the cockpit set-up",
    }),
  );
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(
    plain(s.page.get()),
    pageState({ phase: "cockpit", flight: 1, of: "route", told: true }),
  );

  // Not while the set-up reads back what it put in, nor once it did.
  const held = { route: NAV_ROUTE, caught: {} };
  const h = cockpitSender(held);
  await poll(h.s);
  assert.equal(held.sent.length, 1);
  assert.equal(h.s.setup.over, true);
  assert.equal(h.s.setupStatus.get(), "");
  assert.equal(h.s.page.get().load, null);
  h.s.refreshPage();
  assert.equal(h.s.page.get().load, null);
  held.caught[2000]();
  await settle();
  assert.match(h.s.setupStatus.get(), /fuel and payload$/);
  assert.equal(h.s.setupsRunning, 0);
  assert.equal(h.s.page.get().load, null);

  // The parking brake off: the set-up says why it didn't load them.
  const off = { route: NAV_ROUTE };
  const t = cockpitSender(off, { "BRAKE PARKING POSITION": 0 });
  await poll(t.s);
  assert.deepEqual(
    plain(t.s.page.get()),
    pageState({
      phase: "cockpit",
      flight: 1,
      load: "Fuel and payload not loaded: the parking brake is off",
      missed: true,
      of: "route",
      told: true,
    }),
  );

  // Away from its start, saved before the flight: offered, on the plan's page.
  const away = { route: ROUTE };
  const u = routeSender(away);
  u.values["PLANE LATITUDE"] = 51;
  await poll(u.s);
  assert.equal(away.sent.length, 0);
  assert.deepEqual(
    plain(u.s.page.get()),
    pageState({
      send: true,
      flight: 1,
      later: "Loads at EDAA \u00b7 60 NM away",
    }),
  );
  // Not once a route plugin loads the routes, with that answer.
  away.g1000 = true;
  await poll(u.s);
  assert.equal(u.s.page.get().send, false);
  away.g1000 = false;
  await pollGone(u.s, u.clock);
  assert.equal(u.s.page.get().send, true);
  // Sent with a tap: no longer needed, at once, and the cockpit's page.
  u.s.sendNewest();
  assert.equal(u.s.page.get().send, false);
  await settle();
  assert.equal(away.sent.length, 1);
  assert.equal(u.s.page.get().send, false);
  assert.equal(u.s.page.get().phase, "cockpit");
  // The flight left: the plan again, nothing needed.
  away.state = 1;
  await poll(u.s);
  assert.deepEqual(plain(u.s.page.get()), pageState({ flight: 2 }));
});

test("Sender: the route plugin's set-up on the status line at the time it was first seen, also once read again", () => {
  const { s, values } = talking({});
  const take = (setupRun, done) =>
    s.takeSetup(
      { setup: true, setupDone: done, setupRun },
      "G1000",
      s.switched(),
    );
  take(1, "Cockpit set: ALT 4500, LOAD\nAutopilot altitude 4,500 ft");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set 01:00Z: ALT 4500, fuel and payload",
  );
  assert.deepEqual(plain(s.setupLines.get()), ["Autopilot altitude 4,500 ft"]);
  assert.equal(s.setupWarn, false);
  // The same later: its time stays, and so it does as the set-up read
  // its values again, of the same number.
  values["E:ZULU TIME"] = 3660;
  take(1, "Cockpit set: ALT 4500, LOAD\nAutopilot altitude 4,500 ft");
  assert.match(s.setupStatus.get(), /01:00Z/);
  take(1, "Cockpit set-up not taken: ALT");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set-up 01:00Z: not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  // Started over, without what it did between: another, its own time.
  s.takeSetup({ setup: true }, "G1000", s.switched());
  assert.equal(s.setupStatus.get(), "");
  take(2, "Cockpit set-up not taken: ALT");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set-up 01:01Z: not taken: ALT",
  );
  // A new flight: the same text anew.
  values["E:ZULU TIME"] = 3720;
  s.startFlight();
  take(3, "Cockpit set-up not taken: ALT");
  assert.match(s.setupStatus.get(), /01:02Z/);
  // A set again, of the route saved again: at its own time, and so is
  // one after it; read again, its time stays.
  values["E:ZULU TIME"] = 3780;
  take(4, "Cockpit set again: ALT 5500\nAutopilot altitude 5,500 ft");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:03Z (the route changed): ALT 5500",
  );
  values["E:ZULU TIME"] = 3840;
  take(
    4,
    "Cockpit set again: ALT 5500\nAutopilot altitude 5,500 ft (set again after it changed to 4,500 ft)",
  );
  assert.match(s.setupStatus.get(), /01:03Z/);
  take(5, "Cockpit set again: ALT 6500\nAutopilot altitude 6,500 ft");
  assert.match(s.setupStatus.get(), /again 01:04Z/);
  // Of the COM radios alone: the sim's, unless a line says SkyDemon's,
  // as COM1's standby of the route's rules changed.
  take(
    6,
    "Cockpit set again: COM GUARD\nCOM2 guard 121.500, changed in the sim",
  );
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:04Z (changed in the sim): COM GUARD",
  );
  take(
    7,
    "Cockpit set again: COM GUARD\nCOM2 guard 121.500, changed in the sim\nCOM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed with the route",
  );
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:04Z (the route changed): COM GUARD",
  );
});

test("view: from WIDE_PX on, the pages Plan and Flight in two columns", () => {
  const { view, r } = viewed();
  const root = r.root.instance;
  const wide = () => r.main.instance.classes.has("sdc-wide");
  // The parts of the pages Plan and Flight are in two columns, one above the
  // other until wide; those of Cockpit always.
  assert.deepEqual(
    Array.from(r.cockpitPage.instance.children, (c) => c.props.class),
    ["sdc-col"],
  );
  for (const name of ["plan", "flight"]) {
    const columns = r[name + "Page"].instance.children.at(-1);
    assert.equal(columns.props.class, "sdc-cols", name);
    assert.deepEqual(
      Array.from(columns.children, (c) => c.props.class),
      ["sdc-col", "sdc-col"],
      name,
    );
  }
  // Not shown yet, of no width: one column.
  root.clientWidth = 0;
  view.onOpen();
  assert.equal(view.areaWidth(), 0);
  assert.ok(!wide());
  // Narrow, and the tablet's in portrait: one.
  for (const px of [530, 800, 940]) {
    root.clientWidth = px;
    view.onOpen();
    assert.ok(!wide(), String(px));
    // Its next point's figures smaller below NARROW_PX.
    const narrow = r.main.instance.classes.has("sdc-narrow");
    assert.equal(narrow, px < 800, String(px));
  }
  // As wide as a window on the PC, opened or resumed: two.
  root.clientWidth = 1280;
  view.onOpen();
  assert.ok(wide());
  root.clientWidth = 530;
  view.onOpen();
  assert.ok(!wide());
  root.clientWidth = 1280;
  view.onResume();
  assert.ok(wide());
  // Resized: measured again at most every MEASURE_MS, while shown, from
  // WIDE_PX on.
  root.clientWidth = 1139;
  view.onUpdate(10000);
  assert.ok(!wide());
  root.clientWidth = 1140;
  view.onUpdate(10999);
  assert.ok(!wide());
  view.onUpdate(11000);
  assert.ok(wide());
  view.onPause();
  root.clientWidth = 530;
  view.onUpdate(20000);
  assert.ok(wide());
  // Not during a tap.
  view.onResume();
  root.clientWidth = 1280;
  view.measure();
  root.listeners.mousedown();
  root.clientWidth = 530;
  view.onUpdate(30000);
  assert.ok(wide());
  root.listeners.mouseup();
  assert.ok(!wide());
});

test("view: two columns only where what is seen is wider than high, by its width alone without a height", () => {
  const height = LiveSubject.create(0);
  let win;
  let resized;
  const { view, r } = viewed(
    {},
    {
      PanelSize: { width: LiveSubject.create(0), height },
      addEventListener(type, h) {
        win = this;
        resized = h;
      },
    },
  );
  const root = r.root.instance;
  const wide = () => r.main.instance.classes.has("sdc-wide");
  // Its own height is its content's, which counts for nothing.
  root.clientHeight = 5000;
  root.clientWidth = 1220;
  view.onOpen();
  assert.ok(wide());
  // The window's height alone, as it says so: landscape, portrait, square.
  for (const [px, two] of [
    [800, true],
    [1900, false],
    [1219, true],
    [1220, false],
    [NaN, true],
  ]) {
    win.innerHeight = px;
    resized();
    assert.equal(wide(), two, String(px));
  }
  // The EFB's panel's, as it says it changed.
  height.set(1900);
  assert.ok(!wide());
  height.set(1000);
  assert.ok(wide());
  // The lower of the two.
  win.innerHeight = 1900;
  resized();
  assert.ok(wide());
  // Not during a tap, but as it ends.
  root.listeners.mousedown();
  height.set(1900);
  assert.ok(wide());
  root.listeners.mouseup();
  assert.ok(!wide());
  // Landscape, but too narrow.
  height.set(600);
  assert.ok(wide());
  root.clientWidth = 1139;
  view.measure();
  assert.ok(!wide());
});

/** What shows a card of by, and has it go again, as its own does. */
const showing = (view, card, yes) => {
  view.shown(card, yes);
  view.place();
};

/** The cards of the columns of a page, by their refs' names. */
const cardsOf = (r, page) => {
  const names = new Map(
    Object.entries(r).map(([name, { instance }]) => [instance, name]),
  );
  return ["Left", "Right"].map((side) =>
    r[page + side].instance.children.map((el) => names.get(el)),
  );
};

const [PLAN_LEFT, PLAN_RIGHT] = [
  ["planCard", "fuelCard"],
  ["balanceCard", "fieldsCard", "importCard", "planCredits"],
];
const [FLIGHT_LEFT, FLIGHT_RIGHT] = [
  [
    "nextRouteCard",
    "landedCard",
    "nextCard",
    "live",
    "calls",
    "approachCard",
    "fieldNow",
  ],
  ["logBox", "metarCard", "times"],
];

test("view: in one column each page's cards are in one order, in two where what decides it shows", () => {
  const { view, r } = viewed();
  const root = r.root.instance;
  const at = (px) => {
    root.clientWidth = px;
    view.measure();
  };
  const one = () => {
    assert.deepEqual(cardsOf(r, "plan"), [PLAN_LEFT, PLAN_RIGHT]);
    assert.deepEqual(cardsOf(r, "flight"), [FLIGHT_LEFT, FLIGHT_RIGHT]);
  };
  // Without a card of the balance or the fields the right column has the
  // others, those hidden last, and without the runways about to be used, the
  // METAR and the block times are on the left.
  const bare = () => {
    assert.deepEqual(cardsOf(r, "plan"), [
      ["planCard", "planCredits"],
      ["fuelCard", "importCard", "balanceCard", "fieldsCard"],
    ]);
    assert.deepEqual(cardsOf(r, "flight"), [
      [
        "landedCard",
        "nextCard",
        "live",
        "calls",
        "fieldNow",
        "metarCard",
        "times",
      ],
      ["nextRouteCard", "approachCard", "logBox"],
    ]);
  };
  const two = () => {
    assert.deepEqual(cardsOf(r, "plan"), [
      ["planCard", "fuelCard", "importCard", "planCredits"],
      ["balanceCard", "fieldsCard"],
    ]);
    assert.deepEqual(cardsOf(r, "flight"), [
      ["landedCard", "nextCard", "live", "calls", "fieldNow"],
      ["nextRouteCard", "approachCard", "logBox", "metarCard", "times"],
    ]);
  };
  one();
  at(936);
  one();
  at(1140);
  bare();
  at(936);
  one();
  // Either of the two of the page Plan does.
  for (const card of ["balanceCard", "fieldsCard"]) {
    at(936);
    showing(view, card, true);
    showing(view, "fieldNow", true);
    one();
    at(1280);
    two();
    view.shown(card, false);
    view.shown("fieldNow", false);
    at(936);
    one();
    at(1280);
    bare();
  }
});

test("view: the frequencies while taxiing in stand above all, as buttons with what a tap did, and change nothing during a tap", () => {
  const { sender, r, timers } = viewed();
  const row = r.taxiIn.instance;
  const shown = () => row.style.display !== "none";
  const freqs = () =>
    [...row.innerHTML.matchAll(/data-tune="([^"]*)"/g)].map((m) => m[1]);
  const page = r.flightPage.instance;
  assert.equal(page.children[0], row);
  assert.ok(!shown());
  sender.taxiIn.set("ATIS 126.105 \u00b7 GND 121.755 \u00b7 384 ft");
  assert.ok(shown());
  assert.deepEqual(freqs(), ["atis 126.105", "com 121.755"]);
  assert.doesNotMatch(row.innerHTML, /384/);
  const text = "COM1 standby 121.755";
  sender.tuned.set({ of: "com 121.755", text, warn: false });
  assert.match(
    row.innerHTML,
    />GND<.*>121\.755<\/span><span class="sdc-radio">STBY\s1</,
  );
  // The turnaround, as the pilot taps.
  const root = r.root.instance;
  root.listeners.mousedown();
  sender.taxiIn.set("");
  assert.ok(shown());
  root.listeners.mouseup();
  timers.at(-1)[0]();
  assert.ok(!shown());
  // An airport without one has no empty row.
  sender.taxiIn.set("384 ft");
  assert.ok(!shown());
});

test("view: the pilot log isn't shown where the flight summed up has it all, but the credit of its names, and in two columns what is left is beside that", () => {
  const { scope, sender, view, r } = viewed();
  r.root.instance.clientWidth = 1280;
  view.measure();
  const d = routeDetails(scope, ROUTE);
  d.route.points[1].name = "E";
  sender.details.set(d);
  const live = { gs: 0, wind: null, along: null, fob: 32, flow: 2 };
  sender.live.set(live);
  const shown = (name) => r[name].instance.style.display !== "none";
  assert.ok(shown("logBox"));
  assert.ok(!shown("landedCredits"));
  sender.logRepeats = () => true;
  sender.live.set(Object.assign({}, live));
  assert.ok(!shown("logBox"));
  assert.match(r.landedCredits.instance.innerHTML, /openAIP/);
  const cards = [
    ["landedCard", "nextCard", "calls", "fieldNow"],
    ["nextRouteCard", "approachCard", "live", "metarCard", "times", "logBox"],
  ];
  assert.deepEqual(cardsOf(r, "flight"), cards);
  // Back, as the next route comes or an engine starts.
  sender.logRepeats = () => false;
  sender.live.set(Object.assign({}, live));
  assert.ok(shown("logBox"));
  assert.match(r.log.instance.innerHTML, /AD02/);
  assert.ok(!shown("landedCredits"));
  assert.deepEqual(cardsOf(r, "flight")[1], [
    "nextRouteCard",
    "approachCard",
    "logBox",
  ]);
});

test("view: before the engines run the pilot log has the page Flight's whole width, never changing during a tap", () => {
  const { scope, sender, r } = viewed();
  sender.details.set(routeDetails(scope, ROUTE));
  const root = r.root.instance;
  const alone = () => r.flightLeft.instance.style.display === "none";
  const live = { gs: 0, wind: null, along: null, fob: 32, flow: 2 };
  sender.live.set(null);
  assert.ok(alone());
  sender.live.set(live);
  assert.ok(!alone());
  root.listeners.mousedown();
  sender.live.set(null);
  assert.ok(!alone());
  root.listeners.mouseup();
  assert.ok(alone());
});

test("view: in two columns the cards follow as those that decide it come and go, but wait for the next route's, and never move during a tap", () => {
  const { scope, sender, view, r } = viewed();
  const root = r.root.instance;
  root.clientWidth = 1280;
  view.measure();
  const right = (page = "plan") => cardsOf(r, page)[1].join(" ");
  const BARE = "fuelCard importCard balanceCard fieldsCard";
  const TWO = "balanceCard fieldsCard";
  assert.equal(right(), BARE);
  showing(view, "fieldsCard", true);
  assert.equal(right(), TWO);
  // Another card in its place.
  showing(view, "balanceCard", true);
  showing(view, "fieldsCard", false);
  assert.equal(right(), TWO);
  // Without a route none comes again.
  showing(view, "balanceCard", false);
  assert.equal(right(), BARE);

  // With one they wait, while the pilot looks at the page.
  sender.details.set(routeDetails(scope, ROUTE));
  view.pick("plan");
  assert.equal(right(), BARE);
  showing(view, "fieldsCard", true);
  showing(view, "fieldsCard", false);
  assert.equal(right(), TWO);
  view.pick("flight");
  assert.equal(right(), BARE);
  showing(view, "fieldsCard", true);
  view.pick("plan");
  showing(view, "fieldsCard", false);
  assert.equal(right(), TWO);
  sender.details.set(null);
  assert.equal(right(), BARE);
  // Those of the page Flight don't: the takeoff's runway is gone for good.
  view.pick("flight");
  sender.details.set(routeDetails(scope, ROUTE));
  showing(view, "fieldNow", true);
  assert.match(right("flight"), /metarCard/);
  showing(view, "fieldNow", false);
  assert.doesNotMatch(right("flight"), /metarCard/);
  sender.details.set(null);

  // During a tap neither, but as it ends.
  showing(view, "fieldsCard", true);
  root.listeners.mousedown();
  root.clientWidth = 936;
  view.measure();
  assert.equal(right(), TWO);
  root.listeners.mouseup();
  assert.deepEqual(cardsOf(r, "plan"), [PLAN_LEFT, PLAN_RIGHT]);
  root.clientWidth = 1280;
  view.measure();
  for (const [yes, before, after] of [
    [false, TWO, BARE],
    [true, BARE, TWO],
  ]) {
    root.listeners.mousedown();
    showing(view, "fieldsCard", yes);
    assert.equal(right(), before);
    root.listeners.mouseup();
    assert.equal(right(), after);
  }
});

test("view: what a tap's answer says is after its dot, in the EFB as in a window", () => {
  const { scope, sender, r } = viewed();
  const lines = [
    [sender.importer, ["importLine"]],
    [sender.files, ["fileLine"]],
    [sender.creator, ["createLine"]],
    [sender.loader, ["loadStatus", "needStatus"]],
  ];
  for (const mark of ["busy", "warn", "ok"]) {
    for (const [of, names] of lines) {
      of.say("Said <" + mark + ">", mark);
      const { view } = scope.SkyDemonConnect.inWindow(
        scope.windowJson(scope.windowState(sender)),
      );
      view.onAfterRender(view.render());
      for (const refs of [r, view.refs]) {
        for (const name of names) {
          assert.equal(
            refs[name].instance.innerHTML,
            sdcItem(mark, "Said &lt;" + mark + "&gt;"),
            name,
          );
        }
      }
    }
  }
  // No dot where nothing is said.
  sender.loader.say("", "");
  assert.equal(r.loadStatus.instance.style.display, "none");
  assert.equal(r.needStatus.instance.style.display, "none");
});

test("view: neither Import latest SimBrief plan nor Create SkyDemon aircraft while SkyDemon routes are off", () => {
  const { sender, r } = viewed();
  const cards = () =>
    ["importCard", "createPart"].map((n) => r[n].instance.style.display);
  const line = () => r.toolsLine.instance.innerHTML.replace(/<[^>]*>/g, "");
  assert.deepEqual(cards(), ["", ""]);
  for (const why of [
    "SkyDemon routes are off: tick them in Settings and restart",
    "SkyDemon routes are off: started with -no-route",
  ]) {
    sender.update(null, false, false, why);
    assert.deepEqual(cards(), ["none", "none"], why);
    assert.equal(line(), "Set-up switches");
    sender.update(null, false, false, "");
    assert.deepEqual(cards(), ["", ""]);
    assert.equal(line(), "Set-up switches, create aircraft");
  }
});

test("view: the text sized for the page's width, 24 px narrow, the EFB's 28 px on its tablet", () => {
  const { view, r, scope } = viewed();
  const root = r.root.instance;
  const sizes = [];
  for (const px of [530, 800, 808, 809, 860, 907, 908, 940, 1280]) {
    root.clientWidth = px;
    view.measure();
    sizes.push(root.style.fontSize || "");
  }
  // Set only where it changes: none at first, as STYLE has 24 px.
  assert.deepEqual(sizes, [
    "",
    "",
    "",
    "25px",
    "26px",
    "27px",
    "28px",
    "28px",
    "28px",
  ]);
  assert.equal(scope.fontFor(530), 24);
  assert.equal(scope.fontFor(940), 28);
});

test("view: drawn half as large, in a window of the PC's browser, as on an EFB twice as wide", () => {
  let win;
  const { view, r } = viewed(
    {},
    {
      innerHeight: 560,
      addEventListener() {
        win = this;
      },
    },
  );
  const root = r.root.instance;
  view.scale = 0.5;
  for (const [px, font, wide] of [
    [265, "", false],
    [450, "13.5px", false],
    [569, "14px", false],
    [570, "14px", true],
  ]) {
    root.clientWidth = px;
    view.measure();
    assert.equal(root.style.fontSize || "", font, String(px));
    assert.equal(r.main.instance.classes.has("sdc-wide"), wide, String(px));
  }
  // Its height is of its own px, as its width.
  win.innerHeight = 580;
  view.measure();
  assert.ok(!r.main.instance.classes.has("sdc-wide"));
});

test("view: the page's width by its box, else the EFB's box, panel or window", () => {
  const panel = LiveSubject.create(0);
  const listeners = {};
  const doc = {
    documentElement: { clientWidth: 0 },
    createElement: () => ({}),
  };
  const { view, r } = viewed(
    {},
    {
      PanelSize: { width: panel, height: LiveSubject.create(0) },
      addEventListener: (type, h) => {
        listeners[type] = h;
      },
      removeEventListener: (type) => {
        delete listeners[type];
      },
      innerWidth: 0,
      document: doc,
    },
  );
  const root = r.root.instance;
  // The widths measured, see measure.
  const got = [];
  const areaWidth = view.areaWidth.bind(view);
  view.areaWidth = () => {
    const px = areaWidth();
    got.push(px);
    return px;
  };
  const width = () => got[got.length - 1];
  // Nothing has a width.
  view.onOpen();
  assert.equal(width(), 0);
  // The window's, as the engine may tell no box's.
  doc.documentElement.clientWidth = 1024;
  view.measure();
  assert.equal(width(), 1024);
  // The EFB's panel's, as it says it changed: measured at once.
  panel.set(990);
  assert.equal(width(), 990);
  // The box the EFB puts the page in, then its own, by its laid-out box
  // over its content's width.
  root.parentElement = { getBoundingClientRect: () => ({ width: 950.4 }) };
  listeners.resize();
  assert.equal(width(), 950);
  root.clientWidth = 900;
  view.measure();
  assert.equal(width(), 900);
  root.getBoundingClientRect = () => ({ width: 935.6 });
  view.measure();
  assert.equal(width(), 936);
  // A box whose size can't be read counts for none.
  root.getBoundingClientRect = () => {
    throw new Error("no layout");
  };
  root.clientWidth = NaN;
  view.measure();
  assert.equal(width(), 950);
  // Hidden, a resize waits for the page to be shown again.
  view.onPause();
  root.getBoundingClientRect = () => ({ width: 700 });
  listeners.resize();
  assert.equal(width(), 950);
  view.onResume();
  assert.equal(width(), 700);
  view.destroy();
  assert.equal(listeners.resize, undefined);
});

test("Sender: the status line's dot green only while what it says is a send handed over", async () => {
  // Sending again: grey until handed over, green again then, grey once
  // it failed.
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(s.sent.get(), true);
  let release;
  box.sendHeld = new Promise((resolve) => {
    release = resolve;
  });
  const sending = s.sendNewest();
  assert.equal(s.status.get(), "Sending to the avionics…");
  assert.equal(s.sent.get(), false);
  release();
  await sending;
  await settle();
  assert.match(s.status.get(), /^Handed to the avionics at /);
  assert.equal(s.sent.get(), true);
  box.sendHeld = null;
  box.sendFails = true;
  await s.sendNewest();
  await settle();
  assert.match(s.status.get(), /^Not sent \(/);
  assert.equal(s.sent.get(), false);
  // SkyDemonConnect down, or its route unreadable: grey.
  const net = {};
  const t = talking(net);
  t.s.sent.set(true);
  net.fetch = () => Promise.resolve(response(200, "{"));
  await t.s.pollOnce();
  assert.equal(t.s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(t.s.sent.get(), false);
  t.s.sent.set(true);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (let i = 0; i < 3; i++) {
    await t.s.pollOnce();
  }
  assert.match(t.s.status.get(), /^SkyDemonConnect isn't answering/);
  assert.equal(t.s.sent.get(), false);
  // The flight left: grey.
  t.s.sent.set(true);
  t.s.leaveFlight();
  assert.equal(t.s.sent.get(), false);
});

test("keepTogether: no break between a number and its unit or name", () => {
  const { keepTogether } = app();
  const N = "\u00a0";
  for (const [html, kept] of [
    ["fuel 140 L (37.0 gal)", "fuel 140" + N + "L (37.0" + N + "gal)"],
    [
      "4 h 26 min at 8.2 gal/h",
      "4" + N + "h 26" + N + "min at 8.2" + N + "gal/h",
    ],
    ["130° true, HDG 128°M", "130°" + N + "true, HDG" + N + "128°M"],
    ["start (6 NM away)", "start (6" + N + "NM away)"],
    ["wind 250°T 14 kt", "wind 250°T 14" + N + "kt"],
    ["into 2 of 2 tanks", "into 2 of 2" + N + "tanks"],
    ["ALT 2500, HDG/CRS 133", "ALT" + N + "2500, HDG/CRS" + N + "133"],
    ["TOW 1,038 / 1,111 kg", "TOW" + N + "1,038 / 1,111" + N + "kg"],
    // A variation, not a position's degrees.
    ["variation 3° E, 3° W", "variation 3°" + N + "E, 3°" + N + "W"],
    ["N5028.5 E00712.5", "N5028.5 E00712.5"],
    // A list's dots as they are, see listHtml.
    [
      'a<span class="sdc-sep"> · </span>TWR 118.755',
      'a<span class="sdc-sep"> · </span>TWR' + N + "118.755",
    ],
    // Not a word that only starts like a unit, nor a long name.
    ["2 left, 3 hours, Payload 80", "2" + N + "left, 3 hours, Payload 80"],
    ["sizeOf 3", "sizeOf 3"],
    // A licence whole, as a line breaks at its hyphen too.
    ["CC BY-NC 4.0", '<span class="sdc-whole">CC BY-NC' + N + "4.0</span>"],
    // Its tags as they are, their text kept together.
    [
      '<span class="sdc-mark ok"></span>Fuel 140 L · <td class="TOW 1 L">',
      '<span class="sdc-mark ok"></span>Fuel' +
        N +
        "140" +
        N +
        'L · <td class="TOW 1 L">',
    ],
    ["", ""],
  ]) {
    assert.equal(keepTogether(html), kept, html);
  }
});

test("listHtml: each part an inline block, the dot before each but the first, its text the parts with dots", () => {
  const { listHtml } = app();
  const part = '<span class="sdc-part">';
  const sep = '<span class="sdc-sep"> · </span>';
  assert.equal(
    listHtml(["SCHWEINFURT", "AFIS 122.605", '<span class="sdc-low">x</span>']),
    '<div class="sdc-dots"><div>' +
      part +
      "SCHWEINFURT</span>" +
      part +
      sep +
      "AFIS 122.605</span>" +
      part +
      sep +
      '<span class="sdc-low">x</span></span></div></div>',
  );
  assert.equal(listHtml(["a"]), sdcList("a"));
  assert.equal(listHtml([]), "");
  // Copied, its text reads as the parts with " · " between them.
  const html = listHtml(["a", "b <i>c</i>", "d"]);
  assert.equal(html.replace(/<[^>]*>/g, ""), "a · b c · d");
  assert.equal(sdcFlat(html), "a · b <i>c</i> · d");
  // The dot of a line's first part hidden, see STYLE.
  const { STYLE } = app();
  assert.match(STYLE, /\.sdc-dots \{ overflow: hidden; \}/);
  assert.match(STYLE, /\.sdc-dots > div \{ margin-left: -1em; \}/);
  // The part's padding as wide as the dot's box, and as the clip.
  assert.match(STYLE, /\.sdc-part \{[^}]* padding-left: 1em;/);
  assert.match(STYLE, /\.sdc-part \{ display: inline-block; max-width: 100%;/);
  assert.match(
    STYLE,
    /\.sdc-sep \{ display: inline-block; width: 1em; margin-left: -1em;/,
  );
});
