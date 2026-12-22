// Unit tests of the EFB app's page: the HTML of its parts, e.g. the pilot
// log, the live and the status line, and the view that shows them in
// their order and width. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, sdcList, sdcFlat, settle, quietConsole } = require("./load.js");
const {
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
const { NAV_ROUTE, cockpitSender } = require("./efb-cockpit-helpers.js");

test("routeHtml: the pilot log with planned, live and passed columns", () => {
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
  const html = routeHtml(d, live);
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  for (const text of [
    // The leg's altitude and TAS, its track and distance.
    "<td>FL55" + sub("120") + "</td><td>090" + sub("60") + "</td>",
    "<td>4,500" + sub("120") + "</td>",
    // Passed: the ATA below the ETA's place; ahead: the time to go
    // below the leg's, the ETA, and the fuel left below the leg's.
    "<td>0:30</td><td>&nbsp;" + sub("00:50Z") + "</td><td>15.0</td>",
    "<td>0:30" +
      sub("0:10") +
      "</td><td>01:00Z</td><td>15.0" +
      sub("37.9 left") +
      "</td>",
    // The totals, named, each under its heading.
    '<tr class="sdc-total"><td>Total</td><td></td><td>&nbsp;' +
      sub("120") +
      "</td><td>1:00</td><td></td><td>30.0</td>",
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
  // A live log of another route isn't shown on this one's legs.
  live.routeId = "other";
  assert.ok(!routeHtml(d, live).includes("00:50Z"));
});

test("routeMoreHtml: which route of its file's several, the aircraft and the rules", () => {
  const { routeMoreHtml, legsOf } = app();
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
  const about = (r) =>
    routeMoreHtml({ route: r, legs: legsOf(r, [null, null]) });
  const line = (...parts) =>
    '<div class="sdc-dim">' + sdcList(...parts) + "</div>";
  assert.equal(
    about(Object.assign({ routeNumber: 2, routeCount: 3 }, route)),
    line("Route 2 of 3", "DA40 D-EXXX", "VFR"),
  );
  assert.equal(
    about(
      Object.assign({ routeNumber: 2, routeCount: 3, picked: true }, route),
    ),
    line("Route 2 of 3, picked by you", "DA40 D-EXXX", "VFR"),
  );
  // One alone, or from an older SkyDemonConnect, says nothing of it.
  for (const r of [
    Object.assign({ routeNumber: 1, routeCount: 1 }, route),
    route,
    Object.assign({ routeNumber: "2", routeCount: 3 }, route),
  ]) {
    assert.equal(about(r), line("DA40 D-EXXX", "VFR"));
  }
  // The performance below, escaped.
  const perf = Object.assign({}, route, {
    vfr: false,
    aircraft: { name: "<b>" },
    performance: { cruise: "<i>", climbFpm: 700, entries: [] },
  });
  assert.equal(
    about(perf),
    line("&lt;b&gt;", "IFR") + '<div class="sdc-dim">Climb 700 fpm</div>',
  );
});

test("routeSummaryHtml: the route in one line, its name, ends, level and fuel", () => {
  const { routeSummaryHtml, legsOf } = app();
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
    loads: [
      { name: "Fuel", fuel: true, amount: 100 },
      { name: "Aux", fuel: true, amount: 20.5 },
      { name: "Pilot", fuel: false, amount: 80 },
    ],
  };
  const line = (r) =>
    routeSummaryHtml({
      route: r,
      legs: legsOf(r, [null, null, null], ["AD<1>", "VRP01", "AD02"]),
    });
  const name = '<span class="sdc-name">Test &lt;A&gt;</span>';
  assert.equal(
    line(route),
    sdcList(name, "AD&lt;1&gt; → AD02", "FL55", "fuel 120.5 L"),
  );
  // Of feet, in kg, and without a level or fuel, those left out.
  assert.equal(
    line(Object.assign({}, route, { flightLevel: false, fuelUnit: "kg" })),
    sdcList(name, "AD&lt;1&gt; → AD02", "5,500 ft", "fuel 120.5 kg"),
  );
  assert.equal(
    line(Object.assign({}, route, { levelFt: 0, loads: null })),
    sdcList(name, "AD&lt;1&gt; → AD02"),
  );
});

test("routeSummaryHtml: the ends left out where the name is no more", () => {
  const { routeSummaryHtml, legsOf } = app();
  const line = (name, idents) => {
    const route = {
      id: "r",
      name,
      levelFt: 4500,
      points: idents.map((_, i) => ({ lat: 0, lon: i / 2 })),
    };
    return routeSummaryHtml({
      route,
      legs: legsOf(
        route,
        idents.map(() => null),
        idents,
      ),
    });
  };
  const nameHtml = (name) =>
    '<span class="sdc-name">' + name.replace(">", "&gt;") + "</span>";
  const named = (name) => sdcList(nameHtml(name), "4,500 ft");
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
      sdcList(
        nameHtml(name),
        idents[0] + " → " + idents[idents.length - 1],
        "4,500 ft",
      ),
      name,
    );
  }
  // Nothing else: the name alone.
  assert.equal(
    routeSummaryHtml({
      route: { id: "r", name: "EDKB-EDFE", points: [] },
      legs: { from: "EDKB", legs: [{ to: "EDFE" }] },
    }),
    sdcList('<span class="sdc-name">EDKB-EDFE</span>'),
  );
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
    routeSummaryHtml({ route, legs: legsOf(route, [null, null]) }),
    sdcList(
      '<span class="sdc-name">N0000.0 E00000.0 - N0000.0 E00100.0</span>',
      "N0000.0 E00000.0 → N0000.0 E00100.0",
    ),
  );
  const odd = Object.assign({}, route, { name: "AD<1>" });
  assert.equal(
    routeSummaryHtml({
      route: odd,
      legs: legsOf(odd, [null, null], ["AD<1>", "AD<1>"]),
    }),
    sdcList(
      '<span class="sdc-name">AD&lt;1&gt;</span>',
      "AD&lt;1&gt; → AD&lt;1&gt;",
    ),
  );
});

test("routeHtml: six columns of two lines, with units, as wide as the page", () => {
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
  // Each line names the value on its line below, with its unit; the
  // time's second empty.
  assert.equal(
    header.slice(header.indexOf("<td")),
    '<td class="sdc-point"></td>' +
      '<td class="sdc-alt">Alt (ft)' +
      sub("TAS (kt)") +
      "</td>" +
      '<td class="sdc-trk">Trk (°T)' +
      sub("Dist (NM)") +
      "</td>" +
      '<td class="sdc-time">Time' +
      sub("&nbsp;") +
      "</td>" +
      '<td class="sdc-eta">ETA' +
      sub("ATA") +
      "</td>" +
      '<td class="sdc-fuel">Fuel (kg)' +
      sub("Rem/left") +
      "</td>",
  );
  // The columns' widths, in the style, take the whole page.
  const { STYLE } = app();
  const widths = ["point", "alt", "trk", "time", "eta", "fuel"].map((c) => {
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
});

// Coherent GT shrinks a column's items below their content, which then
// lies over the next, and makes a block in a cell as wide as its text.
test("STYLE: the page's parts keep their height, a cell's lines its side", () => {
  const { STYLE } = app();
  assert.match(STYLE, /\.skydemon-connect > \* \{ flex-shrink: 0; \}/);
  assert.match(
    STYLE,
    /\.sdc-legs \.sdc-pos \{ white-space: normal; width: 100%; \}/,
  );
  assert.match(
    STYLE,
    /\.sdc-legs td:not\(:first-child\) \.sdc-pos \{ text-align: right; \}/,
  );
  // A heading's lines don't wrap, the first as no cell's first.
  assert.match(
    STYLE,
    /\.sdc-legs \.sdc-heads \.sdc-pos \{ white-space: nowrap; \}/,
  );
  assert.match(
    STYLE,
    /\.sdc-legs td \{ padding-right: 6px; white-space: nowrap;/,
  );
  // Clear of the EFB's bar over the app above, and spaced by margins, not
  // a flex box's gap, which Coherent GT leaves out.
  assert.match(
    STYLE,
    /\.skydemon-connect \{ display: flex; flex-direction: column; padding: 52px 24px 0;/,
  );
  assert.doesNotMatch(STYLE, /gap:/);
  assert.match(STYLE, /\.skydemon-connect > \* \+ \* \{ margin-top: 20px; \}/);
  assert.match(STYLE, /\.sdc-fold > \* \+ \* \{ margin-left: 16px; \}/);
  assert.match(STYLE, /\.sdc-list > \* \+ \* \{ margin-top: 8px; \}/);
  // Spaced below the route's line and what it leaves out, which may be
  // hidden, not above the log, whose margin would pass up through the
  // box, setting it lower than the other column's first part.
  assert.match(
    STYLE,
    /\.sdc-box > \.sdc-fold, \.skydemon-connect \.sdc-box > \.sdc-list \{ margin-bottom: 12px; \}/,
  );
  // A line to tap alone is 44 px high, its padding taken back by its
  // margins.
  assert.match(
    STYLE,
    /\.sdc-fold \{ display: flex; align-items: flex-start; padding: 8px 0; margin-top: -8px; margin-bottom: -8px; \}/,
  );
  assert.match(
    STYLE,
    /\.sdc-box > \.sdc-fold \{ padding: 16px 0 0; margin-top: -16px; \}/,
  );
  // A word wider than its line, e.g. a file's path, wraps within.
  assert.match(STYLE, /\.skydemon-connect \{ [^}]* word-wrap: break-word; \}/);
  assert.doesNotMatch(STYLE, /\.sdc-box > \* \+ \*/);
  // The triangle and the dots drawn, not of the EFB's font.
  assert.match(STYLE, /\.sdc-chevron \{ flex: none; width: 0; height: 0;/);
  assert.match(STYLE, /\.sdc-fold\.open \.sdc-chevron \{/);
  assert.match(STYLE, /\.sdc-mark \{ display: inline-block;/);
  // Each part of the status line wraps below its text, not its dot.
  assert.match(
    STYLE,
    /\.sdc-item \{ position: relative; padding-left: 24px; \}/,
  );
  assert.match(
    STYLE,
    /\.sdc-item > \.sdc-mark \{ position: absolute; left: 0;/,
  );
  assert.match(
    STYLE,
    /\.sdc-card\.sdc-stack > \* \+ \* \{ margin-top: 12px; \}/,
  );
  // The block times fit the EFB's window of about 530 px, at 18 px of
  // 24, sized with the page's text, see fontFor, as the rest.
  assert.match(
    STYLE,
    /\.sdc-times \{ font-size: 0\.75em; width: 100%; table-layout: fixed; \}/,
  );
  assert.doesNotMatch(
    STYLE.replace(/^\.skydemon-connect \{[^}]*\}/, ""),
    /font-size: \d+px/,
  );
  assert.match(
    STYLE,
    /\.sdc-buttons \{ display: flex; flex-wrap: wrap; margin-right: -12px; margin-bottom: -12px; \}/,
  );
  // A row of buttons keeps the top margin of the card or list it is in,
  // and in a list it, a hint and what follows the row are 12 px off, as
  // in a card: not glued to the hint above, nor 8 px from the next one.
  assert.doesNotMatch(STYLE, /\.sdc-buttons \{[^}]*margin:/);
  assert.match(
    STYLE,
    /\.sdc-list > \* \+ \.sdc-hint, \.skydemon-connect \.sdc-list > \* \+ \.sdc-buttons, \.skydemon-connect \.sdc-list > \.sdc-buttons \+ \* \{ margin-top: 12px; \}/,
  );
  // A hint is a block of its own lines, also inside a line of larger
  // text.
  assert.match(STYLE, /\.sdc-hint \{ display: block;/);
  // The status line's parts 8 px apart, as a list's lines.
  assert.match(STYLE, /\.sdc-item \+ \.sdc-item \{ margin-top: 8px; \}/);
  // The pilot log's totals' rule 8 px below its last row and 8 px above
  // them, its credits 12 px below its last line, and the fuel and
  // payload's cells from the top.
  assert.match(
    STYLE,
    /\.sdc-legs tr:nth-last-child\(2\) td \{ padding-bottom: 8px; \}/,
  );
  assert.match(STYLE, /\.sdc-total td \{[^}]* padding-top: 8px; \}/);
  assert.match(STYLE, /\.sdc-legs \+ \.sdc-hint \{ margin-top: 8px; \}/);
  assert.match(STYLE, /\.sdc-loads td \{[^}]* vertical-align: top; \}/);
  // The end clear of the EFB's buttons below, by an element of its own.
  assert.match(STYLE, /\.skydemon-connect \.sdc-end \{ height: 92px; \}/);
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
    for (const row of rows) {
      assert.equal(row.split("<td").length - 1, 6, row);
    }
    // Each row's cells, as they read, each value in its place.
    const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
    const cells = (...c) =>
      c.map((v) => (v.startsWith("<td") ? v : "<td>" + v + "</td>")).join("") +
      "</tr>";
    const point = (v) => '<td class="sdc-to">' + v + "</td>";
    const want = [
      // The departure: ATD, the fuel planned.
      cells(
        point("N0000.0 E00000.0"),
        "",
        "",
        "",
        live ? '<span class="sdc-dim">ATD</span>' + sub("00:30Z") : "",
        "&nbsp;" + sub("40.0 rem"),
      ),
      // Passed in flight: ATA.
      cells(
        // The ident and the name, both escaped, the name with a break
        // point after its "/", outside the entities.
        point(
          "&lt;b&gt;&amp;" +
            sub(
              sdcList(
                "&lt;/<wbr>td&gt;&lt;td&gt;&lt;x&gt;&amp;",
                '<span class="sdc-nowrap">N0000.0 E00100.0</span>',
              ),
            ),
        ),
        "3,000" + sub("120"),
        "090" + sub("60"),
        "0:30",
        live ? "&nbsp;" + sub("00:50Z") : "",
        "15.0" + sub("25.0 rem"),
      ),
      // Ahead in flight: to go, ETA, fuel left.
      cells(
        point("N0000.0 E00200.0"),
        "3,000" + sub("120"),
        "090" + sub("60"),
        "0:30" + (live ? sub("0:10") : ""),
        live ? "01:00Z" : "",
        "15.0" + sub("10.0 rem") + (live ? sub("27.2 left") : ""),
      ),
      // The totals, named.
      cells("Total", "", "&nbsp;" + sub("120"), "1:00", "", "30.0"),
    ];
    for (const [n, row] of want.entries()) {
      const got = rows[n + 1].slice(0, rows[n + 1].indexOf("</tr>") + 5);
      assert.ok(got.endsWith(row), n + ": " + row + " in " + got);
    }
    // Credited in the hints' smaller size.
    assert.ok(html.includes('<div class="sdc-hint">Names: &copy; openAIP'));
  }
});

test("pointHtml: no name below the ident where it is the ident, its details kept", () => {
  const { pointHtml } = app();
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  const pos = '<span class="sdc-nowrap">N5000.0 E00700.0</span>';
  for (const [args, want] of [
    // The sim's waypoint, named as its ident, of any case, trimmed.
    [["OBOLA", "", "", "OBOLA"], "OBOLA"],
    [["DENKO", "N5000.0 E00700.0", "", " denko "], "DENKO" + sub(sdcList(pos))],
    // Each of the details a part of the list.
    [
      ["EPZG", "", "TWR 118.755 · 189 ft", "EPZG"],
      "EPZG" + sub(sdcList("TWR 118.755", "189 ft")),
    ],
    // Another name stays, also one that only starts with the ident.
    [
      ["ECHO", "N5000.0 E00700.0", "", "ECHO 1"],
      "ECHO" + sub(sdcList("ECHO 1", pos)),
    ],
    [["E", "", "", "ECHO"], "E" + sub(sdcList("ECHO"))],
  ]) {
    assert.equal(pointHtml(...args), want, args.join("|"));
  }
});

test("timesHtml: the block times, and the flight and block time", () => {
  const { timesHtml, noTimes } = app();
  assert.equal(timesHtml(noTimes()), "");
  const t = Object.assign(noTimes(), {
    engineStart: 36000,
    offBlocks: 36300,
    takeoff: 36600,
    landing: 40200,
  });
  // In two rows of four, each below its names, as the EFB's window is
  // narrow.
  assert.equal(
    timesHtml(t),
    '<table class="sdc-times">' +
      '<tr class="sdc-dim"><td>Engine start</td><td>Off blocks</td>' +
      "<td>Takeoff</td><td>Landing</td></tr>" +
      "<tr><td>10:00Z</td><td>10:05Z</td><td>10:10Z</td><td>11:10Z</td></tr>" +
      '<tr class="sdc-dim sdc-next"><td>On blocks</td><td>Engine stop</td>' +
      "<td>Flight</td><td>Block</td></tr>" +
      "<tr><td>-</td><td>-</td><td>1:00</td><td>-</td></tr></table>",
  );
  // Over midnight.
  t.onBlocks = 600;
  t.offBlocks = 86000;
  assert.match(timesHtml(t), /<td>0:17<\/td><\/tr><\/table>$/);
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
      .replace(/<[^>]*>/g, "")
      .replace(/\u00a0/g, " ");
  const report = "151150Z 04003KT 9999 FEW040 05/M01 Q1028";
  assert.equal(text({}), "METAR Memmingen Allgaeu (EDJA), 14 NM: " + report);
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
    '<div class="sdc-metar"><span class="sdc-dim">METAR A &lt;b&gt; &amp; B (EDJA), 14\u00a0NM:</span> &lt;x&gt;</div>',
  );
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

test("liveParts: speed, fuel, flow, wind and the heading to steer", () => {
  const { liveParts } = app();
  // As the page shows them, with dots between them.
  const liveText = (live, unit) => liveParts(live, unit).join(" · ");
  assert.equal(liveText(null, "L"), "");
  const live = {
    gs: 101.4,
    fob: 20,
    flow: 8,
    lbsPerGallon: 6,
    wind: { dir: 270, kt: 15.2 },
    heading: { deg: 93, mag: true },
  };
  assert.equal(
    liveText(live, "L"),
    "GS 101 kt · fuel 75.7 L (20.0 gal) on board · 30.3 L/h (8.0 gal/h)" +
      " · wind 270°T 15 kt · HDG 093°M on this leg",
  );
  live.wind = { dir: 0, kt: 0.2 };
  live.heading = null;
  live.flow = 0;
  assert.equal(
    liveText(live, "kg"),
    "GS 101 kt · fuel 54.4 kg (20.0 gal) on board · wind calm",
  );
});

test("profileHtml: the cruise as planned, true or indicated, the climb and descent", () => {
  const { profileHtml } = app();
  const route = {
    fuelUnit: "L",
    levelFt: 4500,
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

test("routeHtml: units in the headings, short legs, rem, ATD, fuel below 0", () => {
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
  const html = routeHtml(d, live);
  // The name is the line's above, see routeSummaryHtml.
  assert.ok(html.startsWith('<table class="sdc-legs">'), html);
  for (const text of [
    // 0.3 NM to a tenth, at the true airspeed of 100 KIAS at 1000 ft.
    '<td>1,000<div class="sdc-pos">102</div></td><td>090<div class="sdc-pos">0.3</div></td>',
    // 18 L, less 2 L to taxi, less the legs'.
    '<div class="sdc-pos">16.0 rem</div>',
    '<div class="sdc-pos">15.9 rem</div>',
    '<span class="sdc-low">-1.7 rem</span>',
    '<tr class="sdc-passed"><td class="sdc-to">N0000.0 E00000.0</td>',
    '<td><span class="sdc-dim">ATD</span><div class="sdc-pos">00:50Z</div></td>',
    '<span class="sdc-low">-3.8 left</span>',
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
});

test("routeHtml: frequencies and elevations below the idents", () => {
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
  assert.equal(facilityInfo(airport), "TWR 121.100 · ATIS 126.105 · 463 ft");
  assert.equal(facilityInfo(afis), "AFIS 122.600 · 100 ft");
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
  assert.equal(facilityInfo(edaq), "TWR 135.155 · ATIS 118.750");
  edaq.frequencies.push({ type: 4, freqMHz: 118.755, name: "CTAF" });
  assert.equal(facilityInfo(edaq), "TWR 135.155 · ATIS 118.755");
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
  const html = routeHtml({ route, legs }, null);
  assert.ok(
    html.includes(
      'EDDP<div class="sdc-pos">' +
        sdcList("TWR 121.100", "ATIS 126.105", "463 ft") +
        "</div>",
    ),
    html,
  );
  assert.ok(
    html.includes('LEG<div class="sdc-pos">' + sdcList("115.95") + "</div>"),
    html,
  );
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

test("view: File on VATSIM and Plan in SimBrief in one row of the planning card, shown as a route can open them", () => {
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
  const tapped = [];
  sender.fileOnVatsim = () => tapped.push("VATSIM");
  sender.planInSimBrief = () => tapped.push("SimBrief");

  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);
  // The page's style first, its parts a margin below it, and its end a
  // space clear of the EFB's buttons, after the tools.
  assert.equal(tree.children[0].tag, "style");
  assert.deepEqual(tree.children.slice(1), [
    view.refs.main.instance,
    view.refs.end.instance,
  ]);
  assert.equal(tree.children.at(-1).props.class, "sdc-end");
  assert.equal(
    view.refs.colA.instance.children.at(-1),
    view.refs.toolsCard.instance,
  );

  const [file] = withText(tree, "File on VATSIM");
  const [plan] = withText(tree, "Plan in SimBrief");
  assert.ok(file && plan);
  // In the planning card, in one row of buttons, after the import's and
  // its question's, a line below them.
  const card = view.refs.planCard.instance;
  const buttons = view.refs.buttons.instance;
  const line = view.refs.fileLine.instance;
  const routes = view.refs.fileRoutes.instance;
  const use = view.refs.useButtons.instance;
  assert.deepEqual(card.children.slice(4), [buttons, routes, use, line]);
  assert.deepEqual(buttons.children, [file, plan]);
  assert.equal(buttons.props.class, "sdc-buttons");
  assert.equal(plan.props.class, "sdc-button");
  // Narrower in that row, to fit side by side.
  const { STYLE } = scope;
  assert.match(
    STYLE,
    /\.sdc-buttons \.sdc-button \{ padding: 10px 20px; margin: 0 12px 12px 0; flex: none; max-width: 100%;/,
  );

  // No route: neither the buttons' row, nor their line.
  assert.equal(buttons.style.display, "none");
  assert.equal(line.style.display, "none");
  assert.equal(use.style.display, "none");

  // A route: both, the line a hint.
  sender.canFile.set(true);
  assert.equal(buttons.style.display, "");
  assert.equal(line.style.display, "");
  assert.equal(
    line.innerHTML,
    '<span class="sdc-hint">Opens in the PC\'s browser</span>',
  );

  plan.listeners.click();
  file.listeners.click();
  assert.deepEqual(tapped, ["SimBrief", "VATSIM"]);

  // Of a file of one, no row of its routes.
  assert.equal(routes.style.display, "none");

  // What it said, escaped, stays when the route goes, the buttons' row
  // doesn't, so no gap is left for it.
  sender.fileStatus.set("SimBrief: <opened>");
  sender.canFile.set(false);
  assert.equal(line.innerHTML, "SimBrief: &lt;opened&gt;");
  assert.equal(line.style.display, "");
  assert.equal(buttons.style.display, "none");
});

test("view: of a file of several, a row of its routes below File on VATSIM and Plan in SimBrief picks the one they open with", () => {
  const scope = app(Object.assign({}, C172, { "E:ZULU TIME": 3600 }), {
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
  view.onAfterRender(view.render());
  const routes = view.refs.fileRoutes.instance;
  const line = view.refs.fileLine.instance;
  assert.equal(routes.props.class, "sdc-buttons");

  // Route 1 of 2 handed out: the row, with it picked, the hint saying so.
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
  assert.equal(
    routes.innerHTML,
    '<div class="sdc-button sdc-route sdc-picked" data-route="1">1 EDMK-EDNV</div>' +
      '<div class="sdc-button sdc-route" data-route="3">Route 3</div>',
  );
  assert.equal(
    line.innerHTML,
    '<span class="sdc-hint">Opens the route picked in the PC\'s browser</span>',
  );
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
  // Not the one handed out: a button, and the hint, to have it be.
  assert.equal(use.style.display, "");
  assert.equal(
    line.innerHTML,
    '<span class="sdc-hint">Use this route hands the route picked to the avionics</span>',
  );
  let used = 0;
  sender.useFileRoute = () => used++;
  view.refs.use.instance.listeners.click();
  assert.equal(used, 1);
  routes.listeners.click({ target: between });
  routes.listeners.click({});
  assert.equal(sender.filePicked.get(), 3);

  // While the import asks, no row.
  sender.importQuestion.set("Replace?");
  assert.equal(routes.style.display, "none");
  assert.equal(use.style.display, "none");
  sender.importQuestion.set("");
  assert.equal(routes.style.display, "");
  assert.equal(use.style.display, "");

  // The one handed out picked: nothing to have.
  routes.listeners.click({ target: button(1) });
  assert.equal(use.style.display, "none");

  // The style: smaller, outlined, the one picked filled lighter than a
  // button, and bold.
  assert.match(
    scope.STYLE,
    /\.sdc-buttons \.sdc-route \{ padding: 6px 14px; background: none; border: 2px solid #0078c0; \}/,
  );
  assert.match(
    scope.STYLE,
    /\.sdc-buttons \.sdc-route\.sdc-picked \{ background: rgba\(0, 120, 192, 0\.35\); font-weight: bold; \}/,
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
  Object.defineProperty(view.refs.route.instance, "innerHTML", {
    get: () => html,
    set: (v) => {
      html = v;
      writes++;
    },
  });
  // The live card's and the loads' writes too.
  const others = { live: 0, fuelMore: 0 };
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
  assert.equal(html, "No route yet");
  const details = () => ({
    route: ROUTE,
    legs: scope.legsOf(ROUTE, [null, null, null], ["AD01", "VRP01", "AD02"]),
    plan: scope.loadPlan(ROUTE),
  });
  sender.details.set(details());
  assert.match(html, /VRP01/);
  assert.equal(writes, 2);
  assert.equal(others.fuelMore, 2);
  // Shown again, the same: nothing written.
  sender.details.set(details());
  assert.equal(writes, 2);
  assert.equal(others.fuelMore, 2);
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
    /<span class="sdc-part">GS\u00a00\u00a0kt<\/span>/,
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

test("view: the route's line, the live line and the pilot log list their parts, a dot only between two on a line", () => {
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
  view.onAfterRender(view.render());
  const legs = scope.legsOf(
    ROUTE,
    [null, null, null],
    ["EPZG", "VRP01", "AD02"],
  );
  Object.assign(legs, {
    fromName: "ZIELONA GORA/BABIMOST",
    fromPos: "",
    fromInfo: "TWR 118.755 · 189 ft",
  });
  sender.details.set({ route: ROUTE, legs, plan: scope.loadPlan(ROUTE) });
  // Each of the details a part, the name breaking after "/" where it is
  // wider than its line; each dot of the page in a list's separator,
  // hidden at a line's start, see listHtml.
  const log = view.refs.route.instance.innerHTML;
  assert.ok(
    log.includes(
      sdcList("ZIELONA GORA/<wbr>BABIMOST", "TWR\u00a0118.755", "189\u00a0ft"),
    ),
    log,
  );
  sender.live.set({ gs: 90, fob: 20, flow: 8, lbsPerGallon: 6, wind: null });
  const line = view.refs.routeLine.instance.innerHTML;
  const live = view.refs.live.instance.innerHTML;
  assert.ok(line.startsWith('<div class="sdc-dots">'), line);
  assert.ok(live.startsWith('<div class="sdc-dots">'), live);
  for (const html of [log, line, live]) {
    const dots = html.split("·").length - 1;
    assert.ok(dots > 0, html);
    assert.equal(
      html.split('<span class="sdc-sep"> · </span>').length - 1,
      dots,
      html,
    );
  }
});

test("view: the nearest METAR below the live line, while it shows, written only when it changed", () => {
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
  view.onAfterRender(view.render());
  const el = view.refs.live.instance;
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
  // Without a METAR within 30 NM: the live line alone.
  sender.live.set(Object.assign({}, live, { metar: null }));
  assert.doesNotMatch(el.innerHTML, /sdc-metar|METAR/);
  assert.equal(writes, 1);
  // With one: below the live line, in the card's column.
  for (let i = 0; i < 3; i++) {
    sender.live.set(Object.assign({}, live, { metar }));
  }
  assert.equal(writes, 2);
  assert.equal(
    el.innerHTML,
    scope.keepTogether(scope.listHtml(scope.liveParts(live, "L"))) +
      scope.metarHtml(metar),
  );
  assert.match(
    el.innerHTML,
    /<\/div><\/div><div class="sdc-metar"><span class="sdc-dim">METAR Memmingen \(EDJA\), 14\u00a0NM:<\/span> 151150Z/,
  );
  // Gone with the live line, e.g. as the engines stopped.
  sender.live.set(null);
  assert.equal(el.innerHTML, "");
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
  Object.defineProperty(view.refs.route.instance, "innerHTML", {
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
    /<span class="sdc-part">GS\u00a090\u00a0kt<\/span>/,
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
      /<span class="sdc-part">GS\u00a090\u00a0kt<\/span>/,
      hide,
    );
    // Shown again, as it is now, once.
    view[show]();
    assert.equal(writes, before + 1, show);
    assert.match(html, /01:01Z/, show);
    assert.match(
      view.refs.live.instance.innerHTML,
      /<span class="sdc-part">GS\u00a094\u00a0kt<\/span>/,
      show,
    );
    // And each second again.
    sender.live.set(live(90, [3600]));
    assert.equal(writes, before + 2, show);
    assert.match(
      view.refs.live.instance.innerHTML,
      /<span class="sdc-part">GS\u00a090\u00a0kt<\/span>/,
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
  // In the fuel and payload's card, below what loading said, spaced by
  // the card's margin, as Coherent GT leaves out a flex box's gap.
  const card = view.refs.fuelCard.instance;
  assert.deepEqual(card.children.slice(-2), [
    view.refs.loadStatus.instance,
    mass,
  ]);
  assert.match(
    scope.STYLE,
    /\.sdc-card\.sdc-stack > \* \+ \* \{ margin-top: 12px; \}/,
  );
  assert.doesNotMatch(scope.STYLE, /\.sdc-mass/);
  assert.equal(mass.style.display, "none");
  // What loading said, escaped, and the card with it.
  assert.equal(card.style.display, "none");
  sender.loadStatus.set("Loaded at 01:00Z: <all>");
  assert.equal(
    view.refs.loadStatus.instance.innerHTML,
    "Loaded at 01:00Z: &lt;all&gt;",
  );
  assert.equal(card.style.display, "");

  sender.mass.set({ kg: 1121, maxKg: 1200 });
  assert.equal(
    mass.innerHTML,
    "The aircraft now weighs 1,121 of 1,200\u00a0kg",
  );
  assert.equal(mass.style.display, "");
  sender.mass.set({ kg: 1210, maxKg: 1200 });
  assert.match(mass.innerHTML, /^<span class="sdc-low">/);
  sender.mass.set(null);
  assert.equal(mass.style.display, "none");
});

/** A PageState, of the page's defaults but what changes says. */
function pageState(changes) {
  return Object.assign(
    { phase: "before", send: false, setUp: false, load: null, flight: 0 },
    changes,
  );
}

test("view: the parts in the order of the phase, changed only once a tap is done", () => {
  const { sender, view, tree, r, timers, cleared } = viewed();
  const names = new Map(
    Object.entries(r).map(([name, ref]) => [ref.instance, name]),
  );
  // The parts of each column, by name.
  const order = () =>
    [r.colA, r.colB].map((col) =>
      col.instance.children.map((c) => names.get(c)),
    );
  const before = [
    [
      "planCard",
      "statusCard",
      "routeBox",
      "fuelCard",
      "live",
      "times",
      "toolsCard",
    ],
    [],
  ];
  const flight = [
    [
      "statusCard",
      "live",
      "times",
      "routeBox",
      "fuelCard",
      "planCard",
      "toolsCard",
    ],
    [],
  ];
  // In the page's one column, between its style and its end.
  assert.deepEqual(tree.children.slice(1), [r.main.instance, r.end.instance]);
  assert.deepEqual(order(), before);
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.deepEqual(order(), flight);
  // Nothing moves while the phase stays.
  const moved = r.colA.instance.children.slice();
  sender.page.set(pageState({ phase: "flight", flight: 1, send: true }));
  assert.deepEqual(r.colA.instance.children, moved);
  sender.page.set(pageState({ flight: 2 }));
  assert.deepEqual(order(), before);

  // During a tap, once it ends.
  const root = r.root.instance;
  root.listeners.mousedown();
  sender.page.set(pageState({ phase: "flight", flight: 3 }));
  assert.deepEqual(order(), before);
  // Its timer, see below, goes with it.
  assert.equal(timers.length, 1);
  root.listeners.mouseup();
  assert.deepEqual(order(), flight);
  assert.deepEqual(cleared, [1]);
  // Or should the EFB not tell its end, PRESS_MS after it began, by one
  // timer, however often the page changes meanwhile.
  root.listeners.mousedown();
  sender.page.set(pageState({ flight: 4 }));
  sender.page.set(pageState({ flight: 4, send: true }));
  assert.deepEqual(order(), flight);
  assert.equal(timers.length, 2);
  assert.ok(timers[1][1] > 0 && timers[1][1] <= 1000, String(timers[1][1]));
  timers[1][0]();
  assert.deepEqual(order(), before);
  // Done: a tap's end clears none.
  root.listeners.mouseup();
  assert.deepEqual(cleared, [1]);
  // A tap long ago holds nothing back.
  root.listeners.mousedown();
  view.pressedAt -= 1000;
  sender.page.set(pageState({ phase: "flight", flight: 5 }));
  assert.deepEqual(order(), flight);
  // A timer still set goes with the view.
  root.listeners.mousedown();
  sender.page.set(pageState({ flight: 6 }));
  assert.equal(timers.length, 3);
  view.destroy();
  assert.deepEqual(cleared, [1, 3]);
});

test("view: a line with a triangle shows more below it when tapped, until tapped again or the flight changes", () => {
  const { scope, sender, r } = viewed();
  const open = (name) => r[name + "More"].instance.style.display === "";
  // Nothing to show: no triangle, and a tap does nothing, also once it
  // has.
  assert.equal(r.statusChevron.instance.style.display, "none");
  r.statusFold.instance.listeners.click();
  assert.ok(!open("status"));
  sender.setupLines.set(["Heading bug 090°"]);
  assert.ok(!open("status"));
  sender.setupLines.set([]);
  assert.equal(r.routeFold.instance.style.display, "none");

  sender.details.set(routeDetails(scope, ROUTE));
  assert.equal(r.routeFold.instance.style.display, "");
  assert.equal(r.routeChevron.instance.style.display, "");
  assert.ok(!open("route"));
  r.routeFold.instance.listeners.click();
  assert.ok(open("route"));
  assert.ok(r.routeFold.instance.classes.has("open"));
  r.routeFold.instance.listeners.click();
  assert.ok(!open("route"));
  assert.ok(!r.routeFold.instance.classes.has("open"));

  // Kept as the page changes in the flight, closed once it changes.
  r.routeFold.instance.listeners.click();
  r.toolsFold.instance.listeners.click();
  sender.page.set(pageState({ phase: "flight" }));
  assert.ok(open("route") && open("tools"));
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.ok(!open("route") && !open("tools"));
  assert.ok(!r.toolsFold.instance.classes.has("open"));
});

test("view: the status line, what happened to the route and what the set-up did, all it did below it", () => {
  const { sender, r } = viewed();
  const line = r.statusLine.instance;
  assert.equal(
    line.innerHTML,
    '<div class="sdc-item"><span class="sdc-mark"></span>Waiting for the flight to start</div>',
  );
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  sender.setupStatus.set("Cockpit set 01:00Z: ALT 4500");
  assert.equal(
    line.innerHTML,
    '<div class="sdc-item"><span class="sdc-mark ok"></span>Handed to the avionics at 01:00Z</div>' +
      '<div class="sdc-item"><span class="sdc-mark ok"></span>Cockpit set 01:00Z: ALT\u00a04500</div>',
  );
  // The lines below it, escaped, as they may come from SkyDemonConnect.
  sender.setupLines.set(["COM2 ATIS 123.130: EDAA's", "<b>"]);
  assert.equal(
    r.statusMore.instance.innerHTML,
    '<div class="sdc-dim">COM2 ATIS\u00a0123.130: EDAA&#39;s</div>' +
      '<div class="sdc-dim">&lt;b&gt;</div>',
  );
  assert.equal(r.statusMore.instance.style.display, "none");
  assert.equal(r.statusChevron.instance.style.display, "");
  r.statusFold.instance.listeners.click();
  assert.equal(r.statusMore.instance.style.display, "");
});

test("view: Send to avionics below the status line where needed, else once it is opened, Send again once sent", () => {
  const { sender, r } = viewed();
  let sent = 0;
  sender.sendNewest = () => sent++;
  const card = r.statusCard.instance;
  const row = r.sendButtons.instance;
  // Below the line and what it shows, a row of its own.
  assert.deepEqual(card.children, [
    r.statusFold.instance,
    r.statusMore.instance,
    row,
  ]);
  assert.equal(card.props.class, "sdc-card sdc-stack");
  assert.equal(row.children.length, 2);
  assert.equal(row.children[0], r.send.instance);
  assert.equal(row.children[1], r.setUp.instance);
  assert.equal(row.style.display, "none");

  // Can send, not needed: only below the line opened, which shows
  // nothing else without the set-up's lines.
  sender.canSend.set(true);
  assert.equal(row.style.display, "none");
  assert.equal(r.statusChevron.instance.style.display, "");
  r.statusFold.instance.listeners.click();
  assert.equal(row.style.display, "");
  assert.equal(r.statusMore.instance.style.display, "none");
  // Gone while opened, e.g. as a route plugin loads the routes.
  sender.canSend.set(false);
  assert.equal(row.style.display, "none");
  sender.canSend.set(true);
  r.statusFold.instance.listeners.click();
  assert.equal(row.style.display, "none");

  // Needed: shown, and the line has nothing more to show.
  sender.page.set(pageState({ send: true }));
  assert.equal(row.style.display, "");
  assert.equal(r.statusChevron.instance.style.display, "none");
  r.send.instance.listeners.click();
  assert.equal(sent, 1);

  assert.equal(r.send.instance.textContent, "Send to avionics");
  sender.sent.set(true);
  assert.equal(r.send.instance.textContent, "Send again");
  sender.sent.set(false);
  assert.equal(r.send.instance.textContent, "Send to avionics");

  // Not without a route to send.
  sender.page.set(pageState());
  sender.canSend.set(false);
  r.statusFold.instance.listeners.click();
  assert.equal(row.style.display, "none");
});

test("view: Set up the cockpit now beside Send to avionics, where needed, else once the status line is opened", () => {
  const { sender, r } = viewed();
  let taps = 0;
  sender.setUpNow = () => taps++;
  const shown = () =>
    [r.sendButtons, r.send, r.setUp].map((x) => x.instance.style.display);
  assert.equal(shown()[0], "none");
  sender.canSetUp.set(true);
  assert.equal(shown()[0], "none");
  assert.equal(r.statusChevron.instance.style.display, "");
  // Opened, without a route to send.
  r.statusFold.instance.listeners.click();
  assert.deepEqual(shown(), ["", "none", ""]);
  sender.canSend.set(true);
  assert.deepEqual(shown(), ["", "", ""]);
  r.statusFold.instance.listeners.click();
  assert.equal(shown()[0], "none");
  // Needed: alone, the other below the line still to open.
  sender.page.set(pageState({ setUp: true }));
  assert.deepEqual(shown(), ["", "none", ""]);
  assert.equal(r.statusChevron.instance.style.display, "");
  r.setUp.instance.listeners.click();
  assert.equal(taps, 1);
});

test("view: the button that sends loads the route where a route plugin does", () => {
  const { sender, r } = viewed();
  sender.avionics = "G3000";
  sender.canSend.set(true);
  assert.equal(r.send.instance.textContent, "Load in the G3000");
  sender.sent.set(true);
  assert.equal(r.send.instance.textContent, "Load again in the G3000");
});

test("view: Load fuel and payload below their line, with why, where needed, else once it is opened", () => {
  const { scope, sender, r } = viewed();
  let loaded = 0;
  sender.loadNewest = () => loaded++;
  const card = r.fuelCard.instance;
  const row = r.loadButtons.instance;
  const why = r.loadWhy.instance;
  assert.deepEqual(card.children, [
    r.fuelFold.instance,
    r.fuelMore.instance,
    why,
    row,
    r.loadStatus.instance,
    r.mass.instance,
  ]);
  assert.deepEqual(row.children, [r.load.instance]);
  // Nothing to say: no card.
  assert.equal(card.style.display, "none");

  sender.details.set(routeDetails(scope, ROUTE));
  assert.equal(card.style.display, "");
  assert.equal(r.fuelLine.instance.innerHTML, sdcList("Payload 80\u00a0kg"));
  assert.equal(r.fuelChevron.instance.style.display, "");
  assert.equal(r.fuelMore.instance.style.display, "none");
  assert.equal(row.style.display, "none");
  assert.equal(why.style.display, "none");

  // The table below, and Load once it can load.
  r.fuelFold.instance.listeners.click();
  assert.equal(r.fuelMore.instance.style.display, "");
  assert.match(r.fuelMore.instance.innerHTML, /^<table class="sdc-loads">/);
  assert.equal(row.style.display, "none");
  sender.canLoad.set(true);
  assert.equal(row.style.display, "");
  assert.equal(why.style.display, "none");
  r.fuelFold.instance.listeners.click();
  assert.equal(row.style.display, "none");

  // Needed: with why, escaped, also closed.
  sender.page.set(pageState({ load: "Fuel and payload not loaded: <why>" }));
  assert.equal(row.style.display, "");
  assert.equal(why.style.display, "");
  assert.equal(why.innerHTML, "Fuel and payload not loaded: &lt;why&gt;");
  r.load.instance.listeners.click();
  assert.equal(loaded, 1);

  // The warning before takeoff in the line's place, Load below it,
  // without a why of its own.
  sender.taxiStatus.set("Before takeoff: <payload>");
  assert.equal(
    r.fuelLine.instance.innerHTML,
    '<span class="sdc-warn">Before takeoff: &lt;payload&gt;</span>',
  );
  sender.page.set(pageState({ load: "" }));
  assert.equal(row.style.display, "");
  assert.equal(why.style.display, "none");
});

test("view: the tools last, closed, their line telling the cockpit set-up's switch", () => {
  const { sender, r } = viewed();
  let toggled = 0;
  sender.toggleSetup = () => toggled++;
  assert.equal(r.colA.instance.children.at(-1), r.toolsCard.instance);
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: on"),
  );
  assert.equal(r.toolsMore.instance.style.display, "none");
  assert.equal(r.toolsChevron.instance.style.display, "");
  // The switch below, after its hint, saying how it is.
  const tools = r.toolsMore.instance.children;
  const button = r.setupSwitch.instance;
  const at = tools.findIndex((c) => c.children.includes(button));
  assert.equal(tools[at].props.class, "sdc-buttons");
  assert.match(
    tools[at - 1].children[0],
    /^At the route's start: fuel and payload, radios, QNH, .*; without a route, the airport's QNH and radios$/,
  );
  assert.equal(button.textContent, "Cockpit set-up: on");
  sender.setupSwitch.on.set(false);
  assert.equal(button.textContent, "Cockpit set-up: off");
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: off"),
  );
  button.listeners.click();
  assert.equal(toggled, 1);
  // That of its fuel and payload beside it, told in the line while off.
  const loads = r.loadsSwitch.instance;
  assert.deepEqual(plain(tools[at].children.length), 2);
  assert.equal(tools[at].children[1], loads);
  assert.equal(loads.textContent, "With fuel and payload: on");
  sender.loadsSwitch.on.set(false);
  assert.equal(loads.textContent, "With fuel and payload: off");
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: off"),
  );
  sender.setupSwitch.on.set(true);
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: on, without fuel and payload"),
  );
  sender.toggleLoads = () => (toggled = "loads");
  loads.listeners.click();
  assert.equal(toggled, "loads");
  // What failed, only then.
  assert.equal(r.switchLine.instance.style.display, "none");
  sender.setupSwitch.status.set("Not changed (<no answer>)");
  assert.equal(
    r.switchLine.instance.innerHTML,
    "Not changed (&lt;no answer&gt;)",
  );
  assert.equal(r.switchLine.instance.style.display, "");
  r.toolsFold.instance.listeners.click();
  assert.equal(r.toolsMore.instance.style.display, "");
});

test("view: SkyDemonConnect's version at the tools' end, small, once an answer told it, escaped", () => {
  const { sender, r } = viewed();
  const line = r.versionLine.instance;
  assert.equal(r.toolsMore.instance.children.at(-1), line);
  assert.equal(line.props.class, "sdc-hint");
  assert.equal(line.style.display, "none");
  assert.equal(line.innerHTML, "");
  sender.connectVersion.set("v0.9.1-31-gbcaddc6");
  assert.equal(line.innerHTML, "SkyDemonConnect v0.9.1-31-gbcaddc6");
  assert.equal(line.style.display, "");
  // A line of its own, not a part of the tools' line's list.
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: on"),
  );
  assert.doesNotMatch(line.innerHTML, /sdc-dots|sdc-part/);
  sender.connectVersion.set("<dev>");
  assert.equal(line.innerHTML, "SkyDemonConnect &lt;dev&gt;");
  sender.connectVersion.set("");
  assert.equal(line.style.display, "none");
});

test("statusHtml: each part on its own line after its dot, green where done, amber where not all taken, escaped", () => {
  const { statusHtml } = app();
  const mark = (cls, text) =>
    '<div class="sdc-item"><span class="sdc-mark' +
    (cls ? " " + cls : "") +
    '"></span>' +
    text +
    "</div>";
  assert.equal(statusHtml("", false, "", false), "");
  assert.equal(
    statusHtml("Not <sent>", false, "", false),
    mark("", "Not &lt;sent&gt;"),
  );
  assert.equal(statusHtml("Handed", true, "", false), mark("ok", "Handed"));
  assert.equal(
    statusHtml("", false, "Cockpit set 01:00Z: ALT 4500", false),
    mark("ok", "Cockpit set 01:00Z: ALT 4500"),
  );
  assert.equal(
    statusHtml(
      "Handed",
      true,
      "Cockpit set 01:00Z: HDG 090; not taken: ALT",
      true,
    ),
    mark("ok", "Handed") +
      mark("warn", "Cockpit set 01:00Z: HDG 090; not taken: ALT"),
  );
  assert.equal(
    statusHtml(
      "",
      false,
      "The G1000: Cockpit set-up 01:00Z: nothing set",
      false,
    ),
    mark("", "The G1000: Cockpit set-up 01:00Z: nothing set"),
  );
  // What it does, waiting, never amber.
  assert.equal(
    statusHtml(
      "",
      false,
      "Cockpit set-up waits for the avionics' power",
      true,
      true,
    ),
    mark("", "Cockpit set-up waits for the avionics&#39; power"),
  );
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

test("fuelSummaryHtml and takeoffMass: the fuel, payload and takeoff mass in one line", () => {
  const values = Object.assign({}, C172, { "EMPTY WEIGHT": 900 * LBS });
  const { fuelSummaryHtml, takeoffMass, safeLoadPlan } = app(values);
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
  const html = (r, taxi) =>
    fuelSummaryHtml({ route: r, plan: safeLoadPlan(r) }, taxi || "");
  // A list of its parts, see listHtml, read here as its text.
  const line = (r, taxi) => sdcFlat(html(r, taxi));
  assert.equal(
    html(route),
    sdcList("Fuel 105.0 L", "Payload 200 kg", "TOW 1,172 / 1,200 kg"),
  );
  // 900 kg, 200.4 kg of payload, 100 L after the taxi fuel at 0.72 kg/L.
  assert.deepEqual(plain(takeoffMass(route)), { kg: 1172.4, maxKg: 1200 });
  assert.equal(
    line(route),
    "Fuel 105.0 L · Payload 200 kg · TOW 1,172 / 1,200 kg",
  );
  // Above the maximum, in red; without one, the mass alone.
  const heavy = Object.assign({}, route, {
    profile: Object.assign({}, route.profile, { maxKg: 1100 }),
  });
  assert.equal(
    line(heavy),
    'Fuel 105.0 L · Payload 200 kg · <span class="sdc-low">TOW 1,172 / 1,100 kg</span>',
  );
  const noMax = Object.assign({}, route, {
    profile: { emptyKg: 900, fuelKgPerL: 0.72 },
  });
  assert.deepEqual(plain(takeoffMass(noMax)), { kg: 1172.4, maxKg: 0 });
  assert.equal(line(noMax), "Fuel 105.0 L · Payload 200 kg · TOW 1,172 kg");
  // In kg, the fuel's own mass.
  const kg = Object.assign({}, route, {
    fuelUnit: "kg",
    profile: { emptyKg: 900 },
  });
  assert.equal(takeoffMass(kg).kg, 900 + 200.4 + 100);
  assert.match(line(kg), /^Fuel 105\.0 kg · /);
  // No mass where the fuel's or the aircraft's is unknown.
  for (const r of [
    Object.assign({}, route, { fuelUnitAssumed: true }),
    Object.assign({}, route, { profile: { emptyKg: 900 } }),
    Object.assign({}, route, { profile: null }),
  ]) {
    assert.equal(takeoffMass(r), null);
    assert.equal(line(r), "Fuel 105.0 L · Payload 200 kg");
  }
  // No fuel: the payload's mass; no more taxi fuel than fuel.
  const payload = Object.assign({}, route, { loads: route.loads.slice(1) });
  assert.equal(takeoffMass(payload).kg, 1100.4);
  assert.equal(line(payload), "Payload 200 kg · TOW 1,100 / 1,200 kg");
  const little = Object.assign({}, route, {
    loads: [{ name: "Fuel", fuel: true, amount: 2 }],
  });
  assert.equal(takeoffMass(little).kg, 900);

  // Where SkyDemon's aircraft and the sim's differ, as a warning.
  const differs = Object.assign({}, route, {
    profile: Object.assign({}, route.profile, { emptyKg: 700 }),
  });
  assert.match(
    line(differs),
    / · <span class="sdc-warn">the aircraft differs<\/span>$/,
  );
  assert.equal(
    line(Object.assign({}, differs, { loads: [] })),
    'Fuel and payload · <span class="sdc-warn">the aircraft differs</span>',
  );
  // Nothing to say: nothing; the warning before takeoff in its place.
  assert.equal(line(Object.assign({}, route, { loads: null })), "");
  assert.equal(fuelSummaryHtml(null, ""), "");
  assert.equal(
    line(route, "Before takeoff: <x>"),
    '<span class="sdc-warn">Before takeoff: &lt;x&gt;</span>',
  );
  assert.equal(
    fuelSummaryHtml(null, "Before takeoff: x"),
    '<span class="sdc-warn">Before takeoff: x</span>',
  );
});

test("Sender: the page's phase, before the flight until the route's start, then in flight until the flight ends", () => {
  const { s, values } = talking({});
  const phase = () => {
    s.refreshPage();
    return s.page.get().phase;
  };
  // A new flight starts before, whatever the one before was, also
  // before the next tick, which starts its block times over.
  const next = () => {
    s.leaveFlight();
    s.startFlight();
    values["SIM ON GROUND"] = 1;
    values["GROUND VELOCITY"] = 0;
  };
  next();
  assert.equal(phase(), "before");
  // Moving on the ground, before off blocks: still before.
  values["GROUND VELOCITY"] = 2;
  assert.equal(phase(), "before");
  // Nor in the air as the flight starts, a state the sim may still have
  // from before: only once seen flying, see flightSeen.
  values["SIM ON GROUND"] = 0;
  values["GROUND VELOCITY"] = 90;
  assert.equal(phase(), "before");

  for (const [what, set] of [
    ["sent", () => (s.sentId = "r")],
    ["set up", () => s.setupStatus.set("Cockpit set 01:00Z: ALT 4500")],
    ["flown", () => (s.seen = { flew: true, at: null })],
    [
      "off blocks",
      () =>
        s.times.set(Object.assign({}, s.tracker.times, { offBlocks: 3600 })),
    ],
  ]) {
    next();
    assert.equal(phase(), "before", what);
    set();
    assert.equal(phase(), "flight", what);
    // Then until the flight ends, also landed, or with another route.
    s.sentId = null;
    s.setupStatus.set("");
    s.times.set(s.tracker.times);
    values["SIM ON GROUND"] = 1;
    values["GROUND VELOCITY"] = 0;
    assert.equal(phase(), "flight", what);
    assert.equal(s.page.get().flight, s.flight);
  }
  // No flight: before.
  s.sentId = "r";
  s.away = true;
  assert.equal(phase(), "before");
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
  // At its start: sent, and in flight once sent; Load not needed once
  // the set-up loaded the fuel and payload, nor while it is about to.
  const box = { route: NAV_ROUTE, sendHeld: null };
  let release;
  box.sendHeld = new Promise((resolve) => {
    release = resolve;
  });
  const { s } = cockpitSender(box);
  await poll(s);
  assert.equal(s.canLoad.get(), true);
  assert.deepEqual(plain(s.page.get()), pageState({ flight: 1 }));
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(
    plain(s.page.get()),
    pageState({ phase: "flight", flight: 1 }),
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
      phase: "flight",
      flight: 1,
      load: "Fuel and payload not loaded: the parking brake is off",
    }),
  );

  // Away from its start, saved before the flight: offered, before.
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
      load: "The cockpit set-up loads them at the route's start (60 NM away)",
    }),
  );
  // Not once a route plugin loads the routes, with that answer.
  away.g1000 = true;
  await poll(u.s);
  assert.equal(u.s.page.get().send, false);
  away.g1000 = false;
  await pollGone(u.s, u.clock);
  assert.equal(u.s.page.get().send, true);
  // Sent with a tap: no longer needed, at once, and in flight.
  u.s.sendNewest();
  assert.equal(u.s.page.get().send, false);
  await settle();
  assert.equal(away.sent.length, 1);
  assert.equal(u.s.page.get().send, false);
  assert.equal(u.s.page.get().phase, "flight");
  // The flight left: before again, nothing needed.
  away.state = 1;
  await poll(u.s);
  assert.deepEqual(plain(u.s.page.get()), pageState({ flight: 2 }));
});

test("Sender: the route plugin's set-up on the status line at the time it was first seen, also once read again", () => {
  const { s, values } = talking({});
  const take = (done) =>
    s.takeSetup(
      { setup: true, setupDone: done },
      "G1000",
      s.setupSwitch.version,
    );
  take("Cockpit set: ALT 4500, LOAD\nAutopilot altitude 4,500 ft");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set 01:00Z: ALT 4500, fuel and payload",
  );
  assert.deepEqual(plain(s.setupLines.get()), ["Autopilot altitude 4,500 ft"]);
  assert.equal(s.setupWarn, false);
  // The same later: its time stays, and so it does as the set-up read
  // its values again, a change without an answer without it between.
  values["E:ZULU TIME"] = 3660;
  take("Cockpit set: ALT 4500, LOAD\nAutopilot altitude 4,500 ft");
  assert.match(s.setupStatus.get(), /01:00Z/);
  take("Cockpit set-up not taken: ALT");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set-up 01:00Z: not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  // Started over, without what it did between: another, its own time.
  s.takeSetup({ setup: true }, "G1000", s.setupSwitch.version);
  assert.equal(s.setupStatus.get(), "");
  take("Cockpit set-up not taken: ALT");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set-up 01:01Z: not taken: ALT",
  );
  // A new flight: the same text anew.
  values["E:ZULU TIME"] = 3720;
  s.startFlight();
  take("Cockpit set-up not taken: ALT");
  assert.match(s.setupStatus.get(), /01:02Z/);
  // A set again, of the route saved again: at its own time, and so is
  // one after it; read again, its time stays.
  values["E:ZULU TIME"] = 3780;
  take("Cockpit set again: ALT 5500\nAutopilot altitude 5,500 ft");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:03Z (the route changed): ALT 5500",
  );
  values["E:ZULU TIME"] = 3840;
  take(
    "Cockpit set again: ALT 5500\nAutopilot altitude 5,500 ft (set again after it changed to 4,500 ft)",
  );
  assert.match(s.setupStatus.get(), /01:03Z/);
  take("Cockpit set again: ALT 6500\nAutopilot altitude 6,500 ft");
  assert.match(s.setupStatus.get(), /again 01:04Z/);
  // Of the COM radios alone: the sim's, unless a line says SkyDemon's,
  // as COM1's standby of the route's rules changed.
  take("Cockpit set again: COM GUARD\nCOM2 guard 121.500, changed in the sim");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:04Z (changed in the sim): COM GUARD",
  );
  take(
    "Cockpit set again: COM GUARD\nCOM2 guard 121.500, changed in the sim\nCOM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed with the route",
  );
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:04Z (the route changed): COM GUARD",
  );
});

test("view: from WIDE_PX on, two columns, the cards left, the flight right, in the phase's order", () => {
  const { sender, view, r } = viewed();
  const names = new Map(
    Object.entries(r).map(([name, ref]) => [ref.instance, name]),
  );
  const order = () =>
    [r.colA, r.colB].map((col) =>
      col.instance.children.map((c) => names.get(c)),
    );
  const root = r.root.instance;
  const main = r.main.instance;
  const one = [
    "planCard",
    "statusCard",
    "routeBox",
    "fuelCard",
    "live",
    "times",
    "toolsCard",
  ];
  // Not shown yet, of no width: one column, as made.
  root.clientWidth = 0;
  view.onOpen();
  assert.deepEqual(order(), [one, []]);
  assert.equal(view.areaWidth(), 0);
  // Narrow, as opened: one column, the second hidden.
  root.clientWidth = 530;
  view.onOpen();
  assert.deepEqual(order(), [one, []]);
  assert.equal(r.colB.instance.style.display, "none");
  assert.ok(!main.classes.has("sdc-wide"));
  // The tablet's, in portrait: one column too.
  root.clientWidth = 940;
  view.onOpen();
  assert.ok(!main.classes.has("sdc-wide"));
  // Opened again, wide, and narrow again.
  root.clientWidth = 1280;
  view.onOpen();
  assert.ok(main.classes.has("sdc-wide"));
  root.clientWidth = 530;
  view.onOpen();
  assert.ok(!main.classes.has("sdc-wide"));
  // As wide as a window on the PC, resumed: two.
  root.clientWidth = 1280;
  view.onResume();
  assert.deepEqual(order(), [
    ["planCard", "statusCard", "fuelCard", "toolsCard"],
    ["routeBox", "live", "times"],
  ]);
  assert.equal(r.colB.instance.style.display, "");
  assert.ok(main.classes.has("sdc-wide"));
  // The pilot log's positions on one line from LOG_ROOM_PX on, at the
  // text's 24 px, as much wider as it is larger: 28 px here.
  r.routeBox.instance.clientWidth = 653;
  view.measure();
  assert.ok(!main.classes.has("sdc-roomy"));
  r.routeBox.instance.clientWidth = 654;
  view.measure();
  assert.ok(main.classes.has("sdc-roomy"));
  // In flight, each column in the phase's order.
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.deepEqual(order(), [
    ["statusCard", "fuelCard", "planCard", "toolsCard"],
    ["live", "times", "routeBox"],
  ]);
  // Resized: measured again at most every MEASURE_MS, while shown, from
  // WIDE_PX on.
  root.clientWidth = 1139;
  view.onUpdate(10000);
  assert.ok(!main.classes.has("sdc-wide"));
  assert.deepEqual(order()[1], []);
  root.clientWidth = 1140;
  view.onUpdate(10999);
  assert.ok(!main.classes.has("sdc-wide"));
  view.onUpdate(11000);
  assert.ok(main.classes.has("sdc-wide"));
  view.onPause();
  root.clientWidth = 530;
  view.onUpdate(20000);
  assert.ok(main.classes.has("sdc-wide"));
  // Not during a tap.
  view.onResume();
  root.clientWidth = 1280;
  view.measure();
  root.listeners.mousedown();
  root.clientWidth = 530;
  view.onUpdate(30000);
  assert.ok(main.classes.has("sdc-wide"));
  root.listeners.mouseup();
  assert.ok(!main.classes.has("sdc-wide"));
  assert.deepEqual(order(), [
    [
      "statusCard",
      "live",
      "times",
      "routeBox",
      "fuelCard",
      "planCard",
      "toolsCard",
    ],
    [],
  ]);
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
  // The pilot log's own width not told: as the column has it, the page
  // less its padding, 560 px at 24 px from 608 px wide on.
  root.clientWidth = 600;
  view.measure();
  assert.ok(!r.main.instance.classes.has("sdc-roomy"));
  root.clientWidth = 608;
  view.measure();
  assert.ok(r.main.instance.classes.has("sdc-roomy"));
  root.clientWidth = 940;
  view.measure();
  assert.ok(r.main.instance.classes.has("sdc-roomy"));
});

test("view: the page's width by its box, else the EFB's box, panel or window", () => {
  const panel = LiveSubject.create(0);
  const listeners = {};
  const doc = { documentElement: { clientWidth: 0 } };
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
    ["4:26 h at 8.2 gal/h", "4:26" + N + "h at 8.2" + N + "gal/h"],
    ["130° true, HDG 128°M", "130°" + N + "true, HDG" + N + "128°M"],
    ["start (6 NM away)", "start (6" + N + "NM away)"],
    ["wind 250°T 14 kt", "wind 250°T 14" + N + "kt"],
    ["into 2 of 2 tanks", "into 2 of 2" + N + "tanks"],
    ["ALT 2500, HDG/CRS 133", "ALT" + N + "2500, HDG/CRS" + N + "133"],
    ["TOW 1,038 / 1,111 kg", "TOW" + N + "1,038 / 1,111" + N + "kg"],
    // A list's dots as they are, see listHtml.
    [
      'a<span class="sdc-sep"> · </span>TWR 118.755',
      'a<span class="sdc-sep"> · </span>TWR' + N + "118.755",
    ],
    // Not a word that only starts like a unit, nor a long name.
    ["2 left, 3 hours, Payload 80", "2" + N + "left, 3 hours, Payload 80"],
    ["sizeOf 3", "sizeOf 3"],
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

test("view: the status line says what the cockpit set-up does, in grey, its lines below", () => {
  const { sender, r } = viewed();
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  sender.setupState.set(
    "Cockpit set-up waits for the avionics' power\nPower after 30 s: …",
  );
  const line = r.statusLine.instance.innerHTML;
  assert.match(
    line,
    /<span class="sdc-mark"><\/span>Cockpit set-up waits for the avionics&#39; power<\/div>$/,
  );
  assert.match(r.statusMore.instance.innerHTML, /Power after 30 s: …/);
  // What it did, once it did, instead.
  sender.setupStatus.set("Cockpit set 01:00Z: HDG 090");
  assert.match(
    r.statusLine.instance.innerHTML,
    /<span class="sdc-mark ok"><\/span>Cockpit set 01:00Z: HDG.090<\/div>$/,
  );
});
