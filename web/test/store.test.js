/**
 * What the page keeps in the browser, with a stand-in for its storages.
 * The aircraft, in IndexedDB, are tested in browsers: store.browser.js.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  changeFlights,
  countFlights,
  filesKeptInTab,
  flightsCounted,
  flightsKept,
  forgetEverything,
  forgetUser,
  keepAlways,
  keepCharted,
  keepCurrency,
  keepFilesInTab,
  keepInTab,
  keepMine,
  keepNames,
  keepReportsInTab,
  keepUser,
  keepWindsInTab,
  keepsMine,
  keepsNames,
  keptAlways,
  keptCharted,
  keptCurrency,
  keptInTab,
  keptMine,
  keptNames,
  keptUser,
  reportsKeptInTab,
  leaveTab,
  removeAircraft,
  storeAircraft,
  storedAircraft,
  windsKeptInTab,
} from "../page/store.js";

const PREFIX = "skydemonconnect.planner.";

/** A storage as a browser has it: its keys are properties of its own. */
class FakeStorage {
  /** How many characters have room, as a browser's 5 MB. */
  #room;

  constructor(room = Infinity) {
    this.#room = room;
  }

  getItem(key) {
    return Object.hasOwn(this, key) ? this[key] : null;
  }

  setItem(key, value) {
    const taken = Object.entries(this)
      .filter(([other]) => other !== key)
      .reduce((sum, [other, text]) => sum + other.length + text.length, 0);
    if (taken + key.length + value.length > this.#room) {
      throw new Error("QuotaExceededError");
    }
    this[key] = value;
  }

  removeItem(key) {
    delete this[key];
  }
}

/** Gives the page's storages, or the getters of a browser that refuses. */
function storages(tab, browser) {
  for (const [name, storage] of [
    ["sessionStorage", tab],
    ["localStorage", browser],
  ]) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get: () => {
        if (!storage) {
          throw new Error("SecurityError");
        }
        return storage;
      },
    });
  }
}

let tab;
let browser;

beforeEach(() => {
  tab = new FakeStorage();
  browser = new FakeStorage();
  storages(tab, browser);
});

afterEach(() => {
  delete globalThis.sessionStorage;
  delete globalThis.localStorage;
});

const file = (name, ...bytes) => ({ name, bytes: new Uint8Array(bytes) });

test("a value of the page is kept in the tab until it is null", () => {
  assert.equal(keptInTab("state"), null);
  assert.equal(keepInTab("state", { flight: "a" }), true);
  assert.deepEqual(keptInTab("state"), { flight: "a" });
  assert.deepEqual(Object.keys(tab), [PREFIX + "state"]);
  keepInTab("state", null);
  assert.equal(keptInTab("state"), null);
  assert.deepEqual(Object.keys(tab), []);
});

test("without a database no flight is kept, and none is said to be", async () => {
  assert.equal(await changeFlights((before) => before), null);
  assert.equal(await flightsKept(), null);
  assert.equal(flightsCounted(), 0);
  countFlights(3);
  assert.equal(flightsCounted(), 3);
  countFlights(0);
  assert.equal(PREFIX + "flights" in localStorage, false);
  localStorage.setItem(PREFIX + "flights", "many");
  assert.equal(flightsCounted(), 0);
});

test("open files come back as they were, in their order", () => {
  // Every byte there is, and more than are turned into text at once.
  const all = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256);
  const files = [
    { name: "EDKB-EDFE.flightplan", bytes: all },
    ...Array.from({ length: 11 }, (_, i) => file(`${i}.aircraft`, i)),
    file("empty.aircraft"),
    { ...file("saved.flightplan"), saved: 1_750_000_000_000 },
  ];
  assert.equal(keepFilesInTab(files), true);
  assert.deepEqual(filesKeptInTab(), { files, lost: [] });
});

test("open files take the place of those before", () => {
  keepInTab("state", 1);
  keepFilesInTab([file("a", 1), file("b", 2), file("c", 3)]);
  keepFilesInTab([file("d", 4)]);
  assert.deepEqual(filesKeptInTab(), { files: [file("d", 4)], lost: [] });
  assert.equal(keptInTab("state"), 1);
});

test("where not all have room, the last opened stay, and all else", () => {
  storages(new FakeStorage(53_000), browser);
  const files = ["a", "b", "c", "d"].map((name) => ({
    name,
    bytes: new Uint8Array(1000),
  }));
  const large = { name: "large", bytes: new Uint8Array(10_000) };
  assert.equal(keepFilesInTab([...files, large]), false);
  // One that has no room by itself doesn't take the others along.
  assert.deepEqual(filesKeptInTab(), {
    files: files.slice(2),
    lost: ["a", "b", "large"],
  });
  // Nor do they fill it up: what is picked is written after them.
  assert.equal(keepInTab("state", "x".repeat(40_000)), true);
});

/** A forecast as it came, so many letters long. */
const winds = (got, letters = 10) => ({
  url: `https://weather.example/?${got}`,
  got,
  answer: "x".repeat(letters),
});

test("forecasts come back in their order, in the tab alone", () => {
  keepWindsInTab([winds(1), winds(2), winds(3)]);
  assert.deepEqual(windsKeptInTab(), [winds(1), winds(2), winds(3)]);
  assert.deepEqual(Object.keys(browser), []);
  // More than ten, too.
  const many = Array.from({ length: 12 }, (_, i) => winds(i));
  keepWindsInTab(many);
  assert.deepEqual(windsKeptInTab(), many);
  keepWindsInTab([winds(2)]);
  assert.deepEqual(windsKeptInTab(), [winds(2)]);
  keepWindsInTab([]);
  assert.deepEqual(Object.keys(tab), []);
});

test("where not all forecasts have room, the newest stay", () => {
  storages(new FakeStorage(60_000), browser);
  keepInTab("state", 1);
  keepWindsInTab([winds(1, 9000), winds(2, 9000), winds(3, 9000)]);
  const { length } = windsKeptInTab();
  assert.ok(length > 0 && length < 3, `${length} of 3`);
  assert.equal(windsKeptInTab().at(-1).got, 3);
  assert.equal(keptInTab("state"), 1);
});

test("METARs and TAFs come back, as far as there is room for them", () => {
  const all = [
    { kind: "metar", station: "EDXA", got: 1, kept: "[]" },
    { kind: "taf", station: "EDXA", got: 2, kept: "" },
  ];
  keepReportsInTab(all);
  assert.deepEqual(reportsKeptInTab(), all);
  assert.deepEqual(Object.keys(browser), []);
  keepReportsInTab([]);
  assert.deepEqual(Object.keys(tab), []);
  tab[PREFIX + "reports"] =
    '[null,1,{"kind":"x","station":"EDXA","got":1,"kept":""}]';
  assert.deepEqual(reportsKeptInTab(), []);
  // Those before go, too, where the new ones have no room.
  storages(new FakeStorage(1000), browser);
  keepReportsInTab(all);
  assert.deepEqual(reportsKeptInTab(), all);
  keepReportsInTab([{ ...all[0], kept: "x".repeat(2000) }]);
  assert.deepEqual(reportsKeptInTab(), []);
});

test("what another version of the page kept does no harm", () => {
  tab[PREFIX + "file.0"] = "no JSON";
  tab[PREFIX + "file.1"] = '{"name":"a","content":"*"}';
  tab[PREFIX + "file.2"] = "null";
  tab[PREFIX + "file.3"] = '{"name":"b","content":"AQ=="}';
  assert.deepEqual(filesKeptInTab(), { files: [file("b", 1)], lost: ["a"] });
  tab[PREFIX + "winds.0"] = '{"url":1}';
  tab[PREFIX + "winds.1"] = "null";
  assert.deepEqual(windsKeptInTab(), []);
  browser[PREFIX + "simbrief-user"] = "{}";
  assert.equal(keptUser().name, "");
});

test("the SimBrief user is kept as ticked, and forgotten in the tab too", () => {
  const nobody = { name: "", onDevice: false };
  assert.deepEqual(keptUser(), nobody);
  keepUser("pilot", false);
  assert.deepEqual(keptUser(), { name: "pilot", onDevice: false });
  assert.deepEqual(Object.keys(browser), []);
  assert.equal(forgetUser(), true);
  assert.deepEqual(keptUser(), nobody);

  keepUser("pilot", true);
  assert.deepEqual(keptUser(), { name: "pilot", onDevice: true });
  assert.equal(forgetUser(), true);
  assert.deepEqual(keptUser(), nobody);
  assert.deepEqual([...Object.keys(tab), ...Object.keys(browser)], []);
});

test("the names of points are kept on the device until there are none", () => {
  const names = [
    { lat: 50, lon: 7, ident: "ECHOX", name: "", from: "gpx", fix: true },
  ];
  assert.deepEqual(keptNames(), []);
  assert.equal(keepNames(names), true);
  assert.deepEqual(keptNames(), names);
  assert.deepEqual(Object.keys(tab), []);
  assert.deepEqual(Object.keys(browser), [PREFIX + "names"]);
  assert.equal(keepNames([]), true);
  assert.deepEqual(Object.keys(browser), []);

  browser[PREFIX + "names"] = "{}";
  assert.deepEqual(keptNames(), []);
  storages(tab, new FakeStorage(50));
  assert.equal(keepsNames(), true);
  assert.equal(keepNames(names), false);
  // Until there is room again.
  assert.equal(keepsNames(), false);
  storages(tab, browser);
  assert.equal(keepsNames(), false);
  assert.equal(keepNames(names), true);
  assert.equal(keepsNames(), true);
});

const NOTHING = {
  distances: [],
  runways: [],
  rates: [],
  prices: [],
  powers: [],
  minima: [],
};

test("the pilot's own of all kinds are kept, those changed last", () => {
  const runway = (code) => ({ code, name: "", lengthM: 600, surface: "grass" });
  const own = {
    name: "Cessna 172",
    registration: "D-EXXA",
    takeoffM: 500,
    landingM: 0,
    crossLimitKt: 15,
  };
  assert.deepEqual(keptMine(), NOTHING);
  const mine = {
    distances: [own],
    runways: [runway("EDXX")],
    rates: [
      { name: "Cessna 172", registration: "", hourly: 180, withFuel: false },
    ],
    prices: [{ fuel: "avgas", price: 2.9, per: "L" }],
    powers: [{ name: "Cessna 172", registration: "D-EXXA", power: "65 %" }],
    minima: [{ ceilingFt: 1000, visibilityM: 0 }],
  };
  assert.equal(keepMine(mine), true);
  assert.deepEqual(keptMine(), mine);
  assert.deepEqual(Object.keys(tab), []);
  assert.deepEqual(Object.keys(browser), [
    PREFIX + "distances",
    PREFIX + "runways",
    PREFIX + "rates",
    PREFIX + "prices",
    PREFIX + "powers",
    PREFIX + "minima",
  ]);

  const many = Array.from({ length: 201 }, (_, i) => runway(`X${i}`));
  keepMine({ ...NOTHING, runways: many });
  assert.deepEqual(keptMine(), { ...NOTHING, runways: many.slice(1) });
  assert.deepEqual(Object.keys(browser), [PREFIX + "runways"]);

  browser[PREFIX + "distances"] = "{}";
  browser[PREFIX + "runways"] = "[null, 1]";
  assert.deepEqual(keptMine(), NOTHING);
  storages(tab, new FakeStorage(50));
  assert.equal(keepMine(mine), false);
  // Until there is room again.
  assert.equal(keepsMine(), false);
  storages(tab, browser);
  assert.equal(keepMine(mine), true);
  // After a reload nothing was refused yet, but there is room for none.
  storages(tab, new FakeStorage(50));
  assert.equal(keepsMine(), false);
  storages(tab, browser);
  assert.equal(keepsMine(), true);
});

test("the pilot's currency is kept, also that there is none", () => {
  assert.equal(keptCurrency(), null);
  for (const currency of ["CHF", ""]) {
    assert.equal(keepCurrency(currency), true);
    assert.equal(keptCurrency(), currency);
  }
});

test("whether each flight gets its forecast is kept, and a no at least gone", () => {
  assert.equal(keptAlways(), null);
  for (const isOn of [true, false]) {
    assert.equal(keepAlways(isOn), true);
    assert.equal(keptAlways(), isOn);
  }
  // No text of another version is a yes.
  browser[`${PREFIX}forecast`] = '"yes"';
  assert.equal(keptAlways(), null);
  // One that has no room for the no doesn't go on with the yes.
  const full = new FakeStorage(`${PREFIX}forecast`.length + "true".length);
  storages(tab, full);
  assert.equal(keepAlways(true), true);
  assert.equal(keepAlways(false), false);
  assert.equal(keptAlways(), null);
});

test("whether the maps have the chart is kept until it is off again", () => {
  assert.equal(keptCharted(), false);
  assert.equal(keepCharted(true), true);
  assert.equal(keptCharted(), true);
  assert.equal(keepCharted(false), true);
  assert.equal(keptCharted(), false);
  assert.deepEqual(Object.keys(browser), []);
});

test("everything of the page is forgotten, nothing of another one's", async () => {
  keepUser("pilot", true);
  keepNames([{ lat: 50, lon: 7, ident: "ECHOX", name: "", from: "gpx" }]);
  keepMine({
    distances: [{ name: "" }],
    runways: [{ code: "EDXX" }],
    rates: [{ name: "" }],
    prices: [{ fuel: "" }],
    powers: [{ name: "" }],
    minima: [{ ceilingFt: 1000 }],
  });
  keepCurrency("EUR");
  keepAlways(true);
  keepCharted(true);
  keepInTab("state", 1);
  keepFilesInTab([file("a", 1)]);
  tab.other = "1";
  browser["skydemonconnect.other"] = "1";
  // Node has no IndexedDB, so no aircraft are kept in it.
  assert.equal(await forgetEverything(), true);
  assert.deepEqual(Object.keys(tab), ["other"]);
  assert.deepEqual(Object.keys(browser), ["skydemonconnect.other"]);
});

test("a browser that refuses all of it throws nothing", async () => {
  storages(null, null);
  assert.equal(keepInTab("state", 1), false);
  assert.equal(keptInTab("state"), null);
  assert.equal(keepFilesInTab([file("a", 1)]), false);
  assert.deepEqual(filesKeptInTab(), { files: [], lost: [] });
  keepUser("pilot", true);
  assert.equal(keptUser().name, "");
  assert.equal(keepsNames(), false);
  assert.equal(keepNames([]), false);
  assert.deepEqual(keptNames(), []);
  assert.equal(keepsMine(), false);
  assert.equal(keepMine(NOTHING), false);
  assert.deepEqual(keptMine(), NOTHING);
  assert.equal(keepCurrency("EUR"), false);
  assert.equal(keptCurrency(), null);
  assert.equal(keepAlways(true), false);
  assert.equal(keptAlways(), null);
  assert.equal(keepCharted(true), false);
  assert.equal(keptCharted(), false);
  assert.equal(forgetUser(), false);
  assert.equal(await storeAircraft(file("a", 1)), false);
  assert.deepEqual(await storedAircraft(), []);
  assert.equal(await removeAircraft("a"), true);
  assert.equal(await forgetEverything(), true);
});

// The last one: the page is gone after it.
test("a page that forgets everything keeps nothing until it is gone", () => {
  keepInTab("state", 1);
  leaveTab();
  keepInTab("state", 1);
  keepFilesInTab([file("a", 1)]);
  assert.deepEqual(Object.keys(tab), []);
});
