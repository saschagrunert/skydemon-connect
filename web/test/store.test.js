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
  forgetUnread,
  forgetUser,
  isByLink,
  isOutdated,
  keepAlways,
  keepCurrency,
  keepFilesInTab,
  keepInTab,
  keepLayersOff,
  keepMine,
  keepNames,
  keepReportsInTab,
  keepTab,
  keepUser,
  keepWindsInTab,
  keepsMine,
  keepsNames,
  keptAlways,
  keptCurrency,
  keptInTab,
  keptLayersOff,
  keptMine,
  keptNames,
  keptUser,
  namesTaken,
  leaveTab,
  openByLink,
  removeAircraft,
  reportsKeptInTab,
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
  const nobody = { name: "", onDevice: false, isTicked: false };
  assert.deepEqual(keptUser(), nobody);
  keepUser("pilot", false);
  assert.deepEqual(keptUser(), {
    name: "pilot",
    onDevice: false,
    isTicked: false,
  });
  assert.deepEqual(Object.keys(browser), []);
  assert.equal(forgetUser(), true);
  assert.deepEqual(keptUser(), nobody);

  keepUser("pilot", true);
  assert.deepEqual(keptUser(), {
    name: "pilot",
    onDevice: true,
    isTicked: true,
  });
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

test("which layers the map is without is kept", () => {
  assert.deepEqual(keptLayersOff(), []);
  assert.equal(keepLayersOff(["rain"]), true);
  assert.deepEqual(keptLayersOff(), ["rain"]);
  assert.equal(keepLayersOff([]), true);
  assert.equal(`${PREFIX}layers` in browser, false);
  browser[`${PREFIX}layers`] = '"rain"';
  assert.deepEqual(keptLayersOff(), []);
});

test("that the maps' chart was off is forgotten, nothing else", () => {
  keepAlways(true);
  browser[`${PREFIX}chart`] = "false";
  assert.equal(forgetUnread(), true);
  assert.deepEqual(Object.keys(browser), [`${PREFIX}forecast`]);
});

/** What a browser keeps, as it is before a tab of a link is there. */
const KEPT = {
  names: [name("ECHOX"), name("ECHOY")],
  mine: { ...NOTHING, rates: [{ name: "a", rate: 1 }] },
};
function name(ident) {
  return { lat: 50, lon: 7, ident, name: "", from: "gpx" };
}
/** What the pilot was told that keeping the tab of a link takes: all. */
const allowed = (/** @type {0 | 1 | 2} */ names) => ({
  ...{ flights: new Set([""]), aircraft: new Set([""]), names },
  isExceeded: false,
});
const ALL = allowed(2);
const keepSome = () => {
  keepNames(KEPT.names);
  keepMine(KEPT.mine);
  keepCurrency("EUR");
  keepAlways(true);
  keepUser("pilot", true);
  countFlights(3);
};

test("in the tab of a link nothing changes what the browser keeps", async () => {
  keepSome();
  const before = { ...browser };
  assert.equal(isByLink(), false);
  openByLink();
  assert.equal(isByLink(), true);
  assert.equal(isOutdated(), false);
  // It has what is kept, and says that the rest is kept in the tab.
  assert.deepEqual(keptNames(), KEPT.names);
  assert.deepEqual(keptMine(), KEPT.mine);
  assert.equal(keptCurrency(), "EUR");
  assert.equal(flightsCounted(), 3);
  assert.equal(namesTaken(), 0);

  const names = [KEPT.names[0], name("THEIRS")];
  const mine = { ...NOTHING, minima: [{ ceilingFt: 1000 }] };
  assert.ok(keepsNames() && keepNames(names));
  assert.ok(keepsMine() && keepMine(mine));
  assert.ok(keepCurrency("CHF"));
  assert.ok(keepAlways(false));
  keepUser("theirs", true);
  countFlights(0);
  assert.deepEqual({ ...browser }, before);
  assert.deepEqual(keptNames(), names);
  assert.deepEqual(keptMine(), mine);
  assert.equal(keptCurrency(), "CHF");
  assert.equal(keptAlways(), false);
  assert.deepEqual(keptUser(), {
    ...{ name: "theirs", onDevice: false, isTicked: true },
  });
  assert.equal(namesTaken(), 2);
  assert.equal(await storeAircraft(file("a", 1)), false);
  assert.equal(await changeFlights(() => []), null);

  // Another tab changes the rest of it meanwhile, which stays.
  const key = PREFIX + "names";
  browser.setItem(key, JSON.stringify([...KEPT.names, name("NEW")]));
  assert.deepEqual(keptNames(), [names[0], name("NEW"), names[1]]);
  keepTab(ALL);
  assert.equal(isByLink(), false);
  assert.deepEqual(keptNames(), [names[0], name("NEW"), names[1]]);
  assert.deepEqual(JSON.parse(browser[key]), keptNames());
  assert.deepEqual(keptMine(), mine);
  assert.equal(keptCurrency(), "CHF");
  assert.equal(keptAlways(), false);
  assert.equal(browser[PREFIX + "simbrief-user"], '"theirs"');
  assert.equal(flightsCounted(), 3);
  assert.deepEqual(Object.keys(tab), [PREFIX + "simbrief-user"]);
});

test("names count as others where one is new or gone, not where one moves by a hair", () => {
  const of = (
    /** @type {string} */ called,
    /** @type {number} */ lat = 50,
    from = "gpx",
  ) => ({ ...name("ECHOX"), name: called, lat, from });
  /** @type {[NamedPoint[], NamedPoint[], 0 | 1 | 2][]} */
  const cases = [
    [[of("a")], [of("a", 50.00001)], 0],
    [[of("a")], [of("a", 50.1)], 2],
    [[of("a")], [of("a"), of("b", 51)], 1],
    [[of("a", 50, "other")], [of("a", 50, "other"), of("b")], 1],
    [[of("a"), of("b", 51)], [of("a")], 2],
    [[], [of("a")], 1],
    // Which of two names of one place counts goes by whose they are, and what
    // they are of.
    [[of("a", 50, "other")], [of("a", 50, "gpx")], 2],
    [[of("a")], [{ ...of("a"), kind: "aerodrome" }], 2],
    [[of("a")], [{ ...of("a"), fix: true }], 2],
  ];
  for (const [before, now, taken] of cases) {
    storages(tab, browser);
    keepNames(before);
    openByLink();
    keepNames(now);
    assert.equal(namesTaken(), taken, JSON.stringify([before, now]));
    if (taken > 0) {
      // Not without the pilot's knowing, nor is the tab any other then.
      const less = allowed(taken === 2 ? 1 : 0);
      const there = { ...browser };
      assert.equal(keepTab(less), "names");
      assert.equal(less.isExceeded, true);
      assert.equal(isByLink(), true);
      assert.deepEqual({ ...browser }, there);
    }
    // Another tab keeps the same meanwhile.
    browser.setItem(PREFIX + "names", JSON.stringify(now));
    assert.equal(namesTaken(), 0);
    keepTab(ALL);
    browser.removeItem(PREFIX + "names");
  }
});

test("where no name is left the browser has none kept", () => {
  keepNames([name("ECHOX")]);
  openByLink();
  keepNames([]);
  assert.equal(keepTab(ALL), "");
  assert.deepEqual(Object.keys(browser), []);
});

test("names that say nothing new are left as they are", () => {
  keepNames([name("ECHOX")]);
  const there = { ...browser };
  openByLink();
  keepNames([{ ...name("ECHOX"), lat: 50.00001 }]);
  assert.equal(keepTab(allowed(0)), "");
  assert.equal(isByLink(), false);
  assert.deepEqual({ ...browser }, there);
});

test("where there is no room for what was entered the tab is a link's still", () => {
  storages(tab, new FakeStorage(400));
  keepMine({ ...NOTHING, rates: [{ name: "a" }] });
  openByLink();
  const minima = [{ ceilingFt: 1000 }];
  keepMine({ ...NOTHING, minima });
  keepNames(Array.from({ length: 9 }, (_, i) => name("N" + i)));
  const mark = tab.getItem(PREFIX + "link");
  const its = allowed(1);
  assert.equal(keepTab(its), "names");
  assert.equal(its.isExceeded, false);
  assert.equal(tab.getItem(PREFIX + "link"), mark);
  assert.equal(keptNames().length, 9);
  assert.deepEqual(keptMine().minima, minima);
  // With room for them it goes on.
  storages(tab, browser);
  assert.equal(keepTab(its), "");
  assert.equal(keptNames().length, 9);
  assert.equal(tab.getItem(PREFIX + "link"), null);
});

test("another link in the tab outdates a page of the one before", () => {
  openByLink();
  const first = tab.getItem(PREFIX + "link");
  const goBack = openByLink();
  const second = tab.getItem(PREFIX + "link");
  assert.notEqual(second, first);
  tab.setItem(PREFIX + "link", first);
  assert.equal(isOutdated(), true);
  tab.setItem(PREFIX + "link", second);
  assert.equal(isOutdated(), false);
  // Where none of its files can be opened the tab is of the first one again.
  goBack();
  assert.equal(tab.getItem(PREFIX + "link"), first);
  assert.equal(isOutdated(), false);
  keepTab(ALL);
});

test("what is put back as it was isn't aside, and a link drops names alone", () => {
  keepSome();
  openByLink();
  keepNames([name("THEIRS")]);
  keepCurrency("CHF");
  const goBack = openByLink();
  assert.deepEqual(keptNames(), KEPT.names);
  assert.equal(keptCurrency(), "CHF");
  // Where no file of the second one can be opened, the first one's are back.
  goBack();
  assert.deepEqual(keptNames(), [name("THEIRS")]);
  assert.equal(isByLink(), true);
  keepNames(KEPT.names);
  keepCurrency("EUR");
  assert.deepEqual(Object.keys(tab), [
    PREFIX + "simbrief-user",
    PREFIX + "link",
  ]);
  keepTab(ALL);
});

test("a link none of whose files can be opened leaves the tab as it was", () => {
  keepSome();
  const before = { ...browser };
  const goBack = openByLink();
  goBack();
  assert.equal(isByLink(), false);
  assert.deepEqual({ ...browser }, before);
  assert.deepEqual(Object.keys(tab), [PREFIX + "simbrief-user"]);
});

test("a tab that can't be marked as a link's keeps nothing for a reload", () => {
  storages(null, browser);
  openByLink();
  storages(new FakeStorage(PREFIX.length + 5), browser);
  assert.equal(keepInTab("s", 1), false);
  assert.deepEqual(Object.keys(sessionStorage), []);
  storages(tab, browser);
  assert.equal(keepInTab("s", 1), true);
  assert.deepEqual(Object.keys(tab), [PREFIX + "link", PREFIX + "s"]);
  // Nor is it one as any other where another page took the mark away.
  tab.removeItem(PREFIX + "link");
  assert.equal(isOutdated(), true);
  keepInTab("s", 2);
  assert.equal(isOutdated(), false);
  keepTab(ALL);
});

test("in the tab of a link the pilot forgets as in any other", async () => {
  keepSome();
  openByLink();
  keepCurrency("CHF");
  countFlights(2, true);
  assert.equal(flightsCounted(), 2);
  keepUser("theirs", true);
  assert.equal(forgetUser(), true);
  assert.equal(keptUser().name, "");
  assert.equal(PREFIX + "simbrief-user" in browser, false);
  assert.equal(await forgetEverything(), true);
  assert.deepEqual(Object.keys(browser), []);
  assert.deepEqual(Object.keys(tab), []);
  keepTab(ALL);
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
  assert.equal(forgetUnread(), false);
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
