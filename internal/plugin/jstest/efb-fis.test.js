// Unit tests of the FIS where the aircraft flies, on the EFB app's page
// Flight: asked of SkyDemonConnect in flight, again further on, and nothing
// without one. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, sdcFreq, settle, TOKEN } = require("./load.js");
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

test("fisHtml: the FIS to tap, with what the tap did; nothing without one", () => {
  const { fisHtml } = app();
  assert.equal(fisHtml(null), "");
  assert.equal(fisHtml(undefined), "");
  const html = (text) =>
    '<div class="sdc-dim">FIS</div><div class="sdc-buttons sdc-freqs">' +
    sdcFreq("com 126.950", text) +
    "</div>";
  assert.equal(fisHtml(SHOWN), html("126.950 Muenchen Information"));
  assert.equal(fisHtml({ mhz: 126.95, name: "" }), html("126.950"));
  assert.equal(fisHtml({ mhz: 126.95, name: "A<b" }), html("126.950 A&lt;b"));
  assert.equal(
    fisHtml(SHOWN, { of: "com 126.950", text: "COM1", warn: false }),
    html("126.950 Muenchen Information") + "<div>COM1</div>",
  );
});

test("Sender and view: the FIS on the page Flight, asked for in flight, with what a tap on it did, not made anew under the finger", () => {
  for (const ground of [0, 1]) {
    const { scope, sender, r } = viewed({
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
    const card = r.fisCard.instance;
    // On top of the pilot log, whose points have the other frequencies.
    assert.equal(r.logBox.instance.children[0], card);
    assert.equal(r.logBox.instance.children[1], r.log.instance);
    // openAIP's credit of it is below the pilot log, with it alone.
    const credit = r.fisCredit.instance;
    assert.ok(r.logBox.instance.children.includes(credit));
    for (const of of [card, credit]) {
      assert.equal(of.style.display, ground ? "none" : "");
    }
    if (ground) {
      continue;
    }
    assert.ok(card.innerHTML.includes('data-tune="com 126.950"'));
    assert.match(credit.innerHTML, /^FIS:\s&copy;\sopenAIP\s.*CC\sBY-NC\s4\.0/);
    // Down on it: as it is, until the finger is up.
    const shown = card.innerHTML;
    r.root.instance.listeners.mousedown();
    sender.tuned.set({ of: "com 126.950", text: "COM1", warn: false });
    sender.live.set(Object.assign({}, sender.live.get(), { fis: null }));
    assert.equal(card.innerHTML, shown);
    assert.equal(card.style.display, "");
    sender.live.set(Object.assign({}, sender.live.get(), { fis: SHOWN }));
    r.root.instance.listeners.mouseup();
    sender.live.set(Object.assign({}, sender.live.get()));
    assert.match(card.innerHTML, /<div>COM1</);
    // In line with the flight's name alone, or with the log's points.
    const named = () => r.logBox.instance.classes.has("sdc-named");
    assert.ok(named());
    sender.details.set(routeDetails(scope, ROUTE));
    assert.ok(!named());
    // Not made anew with the log.
    assert.match(card.innerHTML, /<div>COM1</);
    // Landed.
    sender.live.set(Object.assign({}, sender.live.get(), { fis: null }));
    assert.equal(card.style.display, "none");
    assert.equal(credit.style.display, "none");
  }
});
