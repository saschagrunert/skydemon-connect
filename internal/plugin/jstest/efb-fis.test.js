// Unit tests of the FIS where the aircraft flies, on the EFB app's page
// Flight: asked of SkyDemonConnect in flight, again further on, and nothing
// without one. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  plain,
  sdcAlert,
  sdcFreq,
  sdcList,
  settle,
  TOKEN,
} = require("./load.js");
const {
  app,
  response,
  ROUTE,
  routeDetails,
  viewed,
} = require("./efb-helpers.js");

const MUENCHEN = {
  mhz: 126.95,
  name: "MUENCHEN INFORMATION",
  sector: "FIS MUENCHEN",
  edgeNm: 40,
  limitFt: 3000,
};

/**
 * A FlightFis whose asks box.answer answers, a body, or a status alone,
 * without SkyDemonConnect's proof with box.unproven, at box.now: { fis,
 * urls, at }, what was asked for, and the FIS at lat, 10° E, ft, once an ask was
 * answered.
 */
function flight(box) {
  const urls = [];
  box.now = box.now || 1e12;
  const scope = app(
    {},
    {
      Date: { now: () => box.now },
      fetch: async (url) => {
        urls.push(String(url).replace(/&nonce=.*/, ""));
        return typeof box.answer === "number"
          ? response(box.answer)
          : response(200, box.answer);
      },
    },
    // Installed, it takes proven answers alone.
    box.unproven ? TOKEN : undefined,
  );
  const fis = new scope.FlightFis();
  const at = async (lat, ft, more) => {
    const { aloft = true, flight: n = 1, lon = 10 } = more || {};
    fis.here({ lat, lon }, ft, aloft, n);
    await settle();
    return plain(fis.here({ lat, lon }, ft, aloft, n));
  };
  return { fis, urls, at };
}

const MIN = 60000;
const SHOWN = { mhz: 126.95, name: "MUENCHEN INFORMATION" };

test("the FIS where the aircraft flies is asked for by its position and altitude, in flight only", async () => {
  const box = { answer: MUENCHEN };
  const t = flight(box);
  assert.equal(await t.at(48, 1500, { aloft: false }), null);
  assert.equal(await t.at(0, 1500, { lon: 0 }), null);
  assert.equal(await t.at(48, NaN), null);
  assert.deepEqual(t.urls, []);
  assert.deepEqual(await t.at(48, 1500.4), SHOWN);
  assert.deepEqual(t.urls, [
    "http://127.0.0.1:49080/fis?lat=48.00000&lon=10.00000&alt=1500",
  ]);
  // Landed, none, and back in the air, as before.
  assert.equal(await t.at(48, 1500, { aloft: false }), null);
  assert.deepEqual(await t.at(48, 1500), SHOWN);
  assert.equal(t.urls.length, 1);
  // Another flight's is asked for at once, none until it is there.
  box.answer = 500;
  assert.equal(await t.at(48, 1500, { flight: 2 }), null);
  assert.equal(t.urls.length, 2);
  // An answer for the flight before comes too late.
  box.answer = MUENCHEN;
  box.now += 2 * MIN;
  t.fis.here({ lat: 48, lon: 10 }, 1500, true, 2);
  t.fis.here({ lat: 48, lon: 10 }, 1500, false, 3);
  await settle();
  assert.equal(t.fis.fis, null);
});

test("the FIS where the aircraft flies is asked for again 10 NM on, 1000 ft up or down, or at a sector's edge or limit, every 2 minutes at most", async () => {
  // Each: how far the edge and the limit were, where the aircraft goes, 1° being 60 NM,
  // and whether it asks again, once 2 minutes are over.
  for (const [edgeNm, limitFt, dLat, ft, again] of [
    [40, 3000, 9.9 / 60, 3000, false],
    [40, 3000, 10.1 / 60, 3000, true],
    [3, 3000, 2.9 / 60, 3000, false],
    [3, 3000, 3.1 / 60, 3000, true],
    [40, 3000, 0, 3900, false],
    [40, 3000, 0, 4000, true],
    [40, 3000, 0, 2000, true],
    // Levelled off just above a limit.
    [40, 900, 0, 3890, false],
    [40, 900, 0, 3950, true],
    [40, 900, 0, 2050, true],
  ]) {
    const box = { answer: Object.assign({}, MUENCHEN, { edgeNm, limitFt }) };
    const t = flight(box);
    const what = [edgeNm, limitFt, dLat, ft].join(" ");
    await t.at(48, 3000);
    box.answer = { mhz: 128.95, name: "LANGEN INFORMATION" };
    box.now += 2 * MIN - 1;
    // Not yet, wherever it is.
    assert.deepEqual(await t.at(48 + dLat, ft), SHOWN, what);
    assert.equal(t.urls.length, 1, what);
    box.now += 1;
    const got = await t.at(48 + dLat, ft);
    assert.equal(t.urls.length, again ? 2 : 1, what);
    assert.equal(got.mhz, again ? 128.95 : 126.95, what);
  }
});

test("without a FIS, e.g. without an openAIP key, none shows, asked for again every 2 minutes", async () => {
  for (const answer of [
    { reason: "no openAIP API key" },
    { mhz: 257.8, name: "MIL" },
  ]) {
    const box = { answer };
    const t = flight(box);
    assert.equal(await t.at(48, 3000), null);
    box.now += 2 * MIN - 1;
    assert.equal(await t.at(49, 3000), null);
    assert.equal(t.urls.length, 1);
    box.now += 1;
    box.answer = MUENCHEN;
    assert.deepEqual(await t.at(48, 3000), SHOWN);
    assert.equal(t.urls.length, 2);
    // Once found, none shows where there is none.
    box.answer = answer;
    box.now += 2 * MIN;
    assert.equal(await t.at(49, 3000), null);
  }
});

test("without an answer of SkyDemonConnect's, the FIS found stays up to 20 NM on, asked for once more after 30 seconds, then every 2 minutes", async () => {
  // An error, too many asked for, and another program's.
  for (const [answer, unproven] of [
    [503, false],
    [429, false],
    [MUENCHEN, true],
  ]) {
    const what = answer + " " + unproven;
    // None found before: none shows.
    const none = flight({ answer, unproven });
    assert.equal(await none.at(48, 3000), null, what);
    if (unproven) {
      continue;
    }
    const box = { answer: MUENCHEN };
    const t = flight(box);
    assert.deepEqual(await t.at(48, 3000), SHOWN, what);
    // How long after the request before each comes, and not a moment
    // sooner: 48 an hour, of the 60 SkyDemonConnect takes.
    box.answer = answer;
    let n = 1;
    for (const wait of [2 * MIN, MIN / 2, 2 * MIN, MIN / 2, 2 * MIN]) {
      box.now += wait - 1;
      assert.deepEqual(await t.at(48 + 19 / 60, 3000), SHOWN, what);
      assert.equal(t.urls.length, n, what);
      box.now += 1;
      assert.deepEqual(await t.at(48 + 19 / 60, 3000), SHOWN, what);
      assert.equal(t.urls.length, ++n, what);
    }
    // Answered again: as before, every 2 minutes.
    box.answer = { mhz: 128.95, name: "LANGEN INFORMATION" };
    box.now += MIN / 2;
    assert.equal((await t.at(48 + 19 / 60, 3000)).mhz, 128.95, what);
    box.now += 2 * MIN - 1;
    await t.at(49, 3000);
    assert.equal(t.urls.length, n + 1, what);
    // Farther on without an answer, it may be another's.
    box.answer = answer;
    box.now += 1;
    assert.equal(await t.at(49, 3000), null, what);
    assert.equal(t.urls.length, n + 2, what);
  }
});

const FIS = "FIS 126.950";
const NAME = "Muenchen Information";
const HERE = { fis: SHOWN };
const TUNED = {
  of: "com 126.950",
  text: "COM1 standby 126.950",
  warn: false,
};
const REFUSED = { ...TUNED, text: "COM1 stays on 118.000", warn: true };
// The FIS to tap, and once a tap tuned it.
const BY_FIS = sdcFreq("com 126.950", FIS, NAME);
const WHY = sdcAlert(REFUSED.text);
const DID = sdcFreq("com 126.950", FIS, NAME, 1);
const CALLED = `<div>${NAME}</div>`;

test("fisHtml: the FIS to tap without a pilot log, with what the tap did and its credit; nothing without one", () => {
  const { fisHtml } = app();
  assert.equal(fisHtml(null), "");
  assert.equal(fisHtml(undefined), "");
  const html = (name, by = sdcFreq("com 126.950", FIS, name), did = "") =>
    '<div class="sdc-plain sdc-fis"><div class="sdc-buttons sdc-freqs">' +
    by +
    "</div>" +
    did +
    '<div class="sdc-hint">' +
    sdcList(
      `${("FIS " + name).trim()}: &copy; openAIP (www.openaip.net), CC BY-NC 4.0`,
    ) +
    "</div></div>";
  assert.equal(fisHtml(SHOWN), html(NAME));
  assert.equal(fisHtml({ mhz: 126.95, name: "" }), html(""));
  assert.equal(fisHtml({ mhz: 126.95, name: 'A"<b' }), html("A&quot;&lt;b"));
  assert.equal(fisHtml(SHOWN, TUNED), html(NAME, DID, CALLED));
  assert.equal(fisHtml(SHOWN, REFUSED), html(NAME, BY_FIS, WHY));
});

test("routeHtml: the FIS in one group with the frequencies open at the pilot log's last point, above it as the aircraft arrives, else below that, with what the tap did once", () => {
  const scope = app();
  const { routeHtml, callsHtml } = scope;
  const d = routeDetails(scope, ROUTE);
  Object.assign(d.legs.legs[1], {
    toPos: "",
    toInfo: "ATIS 126.105 · TWR 118.755",
  });
  const END = [
    sdcFreq("atis 126.105", "ATIS 126.105"),
    sdcFreq("com 118.755", "TWR 118.755"),
  ];
  const called = (more) =>
    Object.assign(
      {
        of: "end",
        name: "",
        info: d.legs.legs[1].toInfo,
        at: 2,
        open: false,
      },
      more || {},
    );
  const there = called({
    of: "alternate",
    name: "AD03",
    info: "TWR 119.355",
    at: 3,
  });
  // The buttons of the rows after the last point's, or null for no such row
  // right above the total, and what the tap did.
  const last = (html) => {
    const m =
      /<tr class="sdc-leg[^>]*data-point="(\d)">(?:(?!<tr).)*<tr class="sdc-more"><td colspan="6">(?:(?!<tr).)*?<div class="sdc-buttons sdc-freqs">((?:(?!<tr).)*?<\/div>)<\/div>((?:(?!<tr).)*)<\/td><\/tr><tr class="sdc-total/.exec(
        html,
      );
    return m && m.slice(1);
  };
  const group = (live, open, by, tuned = null) =>
    last(routeHtml(d, live, open, tuned, null, by));
  // None: as without.
  assert.equal(group(null, null, null), null);
  assert.equal(routeHtml(d, { fis: null }), routeHtml(d, null));
  assert.deepEqual(group(null, 2, null), ["2", END.join(""), ""]);
  // Nothing open there: by itself, also with another point open.
  assert.deepEqual(group(HERE, null, null), ["2", BY_FIS, ""]);
  assert.deepEqual(group(HERE, 1, null), ["2", BY_FIS, ""]);
  const start = called({ of: "start", info: "TWR 119.005", at: 0 });
  assert.deepEqual(group(HERE, null, start, TUNED), ["2", DID, CALLED]);
  // Behind the destination's opened by a tap, with what the tap on any of
  // them did below all.
  const ATIS = { of: "atis 126.105", text: "COM2 stays", warn: true };
  const all = END.concat(BY_FIS).join("");
  assert.deepEqual(group(HERE, 2, null), ["2", all, ""]);
  assert.deepEqual(group(HERE, 2, null, REFUSED)[2], WHY);
  assert.deepEqual(group(HERE, 2, null, ATIS)[2], sdcAlert("COM2 stays"));
  // Behind those of where the aircraft arrives above the log, and not in it.
  const TWR = sdcFreq("com 119.355", "TWR 119.355");
  assert.equal(group(HERE, null, called()), null);
  assert.deepEqual(group(HERE, 2, called()), ["2", END.join(""), ""]);
  const above = (/** @type {any} */ by, tuned = null) =>
    callsHtml(d, by, HERE.fis, tuned);
  const box = (name, freqs, did = "") =>
    `<div class="sdc-label">${name}</div>` +
    `<div class="sdc-buttons sdc-freqs">${freqs}</div>${did}`;
  assert.equal(above(called()), box(d.legs.legs[1].to, all));
  assert.equal(above(there, REFUSED), box("AD03", TWR + BY_FIS, WHY));
  assert.equal(above(start), "");
  assert.equal(above(null), "");
  // Once, on every way, and its credit below the log.
  for (const open of [null, 0, 1, 2]) {
    for (const by of [null, called(), there]) {
      const log = routeHtml(d, HERE, open, REFUSED, null, by);
      const html = above(by, REFUSED) + log;
      assert.equal(html.split(BY_FIS).length, 2);
      assert.equal(html.split(WHY).length, 2);
      assert.match(
        html,
        /<\/table>.*<div class="sdc-hint">.*FIS Muenchen Information: &copy; openAIP/,
      );
    }
  }
  // A last point of which nothing is known says so, opened.
  Object.assign(d.legs.legs[1], { toInfo: "", kt: 0, sec: null, fuel: null });
  assert.match(
    routeHtml(d, HERE, 2),
    /Nothing else known<div class="sdc-buttons sdc-freqs">/,
  );
});

test("Sender and view: the FIS in the pilot log, asked for in flight, with what a tap on it did, not made anew under the finger", () => {
  for (const ground of [0, 1]) {
    const { scope, sender, r, timers } = viewed({
      "ENG COMBUSTION:1": 1,
      "SIM ON GROUND": ground,
      "PLANE LATITUDE": 48,
      "PLANE LONGITUDE": 10,
      "PLANE ALTITUDE": 4500,
      "GROUND VELOCITY": 90,
    });
    const asked = [];
    sender.flightFis.here = (...a) => {
      asked.push(a);
      return ground ? null : SHOWN;
    };
    sender.weather.gather = () => {};
    sender.tick();
    assert.deepEqual(plain(asked), [
      [{ lat: 48, lon: 10 }, 4500, !ground, sender.flight],
    ]);
    const log = r.log.instance;
    const none = '<div class="sdc-plain">No route yet</div>';
    if (ground) {
      assert.equal(log.innerHTML.replace(/\s/g, " "), none);
      continue;
    }
    const set = (fis) =>
      sender.live.set(Object.assign({}, sender.live.get(), { fis }));
    const has = () => log.innerHTML.split('data-tune="com 126.950"').length - 1;
    // Without a route, or with the flight's name alone.
    assert.ok(log.innerHTML.replace(/\s/g, " ").startsWith(none));
    assert.equal(has(), 1);
    sender.noRoute.set("EDAA - EDBB");
    assert.match(log.innerHTML, />EDAA\s-\sEDBB<.*data-tune="com 126\.950"/);
    // Down on it: as it is, until the finger is up, also with a log.
    for (const d of [null, routeDetails(scope, ROUTE)]) {
      sender.details.set(d);
      sender.tuned.set(null);
      assert.equal(has(), 1);
      const shown = log.innerHTML;
      r.root.instance.listeners.mousedown();
      sender.tuned.set(TUNED);
      set(null);
      assert.equal(log.innerHTML, shown);
      set(SHOWN);
      r.root.instance.listeners.mouseup();
      // On no point: it opens and closes none.
      const at = (a) => (a === "data-tune" ? TUNED.of : null);
      log.listeners.click({ target: { getAttribute: at } });
      assert.equal(log.innerHTML, shown);
      timers.at(-1)[0]();
      assert.equal(has(), 1);
      assert.equal(log.innerHTML.replace(/\s/g, " ").split(DID).length, 2);
    }
    // Landed.
    set(null);
    assert.equal(has(), 0);
    assert.doesNotMatch(log.innerHTML, /FIS/);
  }
});
