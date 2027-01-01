/**
 * What the tests of a link's tab share: links, what a pilot has on the device
 * before one comes, and what the page says of it.
 */
import assert from "node:assert/strict";
import {
  DA40,
  aircraftStored,
  awake,
  becomesTrue,
  changed,
  flightsKept,
  headline,
  lastFlights,
  onDevice,
  open,
  row,
  settled,
  tappable,
  textOf,
} from "./pilot.js";
export const ROUTE = "EDKB-EDFE.flightplan";
export const BACK = "EDFE-EDKB.flightplan";
/** Under which the browser has the flights. */
export const FLIGHTS = "skydemonconnect.planner.flights";
/** Under which it has the aircraft. */
export const HANGAR = "skydemonconnect.planner.hangar";
export const CRAFT = "Diamond DA40D (D-EXXX)";

/** A file of names, each of a waypoint of the route by its position. */
export const namesOf = (points, name = "EDKB-EDFE.gpx") => ({
  name,
  buffer: Buffer.from(
    `<?xml version="1.0" encoding="utf-8"?>
<gpx version="1.1" creator="SkyDemon for iPhone" xmlns="http://www.topografix.com/GPX/1/1"><rte>${points
      .map(
        ([lat, lon, called]) =>
          `<rtept lat="${lat}" lon="${lon}"><name>${called}</name></rtept>`,
      )
      .join("")}</rte></gpx>`,
  ),
});
export const UNKEL = [50.69699, 7.30908];
/** The first waypoint of the route, with a made-up name. */
export const NAMES = namesOf([[...UNKEL, "Rheinbogen Unkel"]]);

/** Degrees as SkyDemon writes them, e.g. "N500600.00 E0070600.00". */
export const written = (lat, lon) => {
  const one = (degrees, side, width) =>
    `${side}${String(Math.floor(degrees)).padStart(width, "0")}${String(Math.round((degrees % 1) * 60)).padStart(2, "0")}00.00`;
  return `${one(lat, "N", 2)} ${one(lon, "E", 3)}`;
};

/** A route of one leg, far from the others, in the aircraft of the example. */
export const madeUp = (name, lat) =>
  changed(ROUTE, (text) => {
    const [start, end] = [
      text.indexOf("<PrimaryRoute"),
      text.indexOf("<WeightBalance>"),
    ];
    return `${text.slice(0, start)}<PrimaryRoute CourseType="GreatCircle" Start="${written(lat, 7.1)}" StartType="Aerodrome" Level="4500" CruiseProfile="65 %" Rules="Vfr" Time="134264376000000000" PlannedFuel="74.000000">
<RhumbLineRoute To="${written(lat + 0.2, 7.9)}" ToType="Aerodrome" Level="MSL" LevelChange="B" />
${text.slice(end)}`;
  }).then((file) => ({ ...file, name: `${name}.flightplan` }));

/** The pilot's aircraft as somebody else has it: 200 kg less, and thrifty. */
export const evilCraft = () =>
  changed(DA40, (text) =>
    text
      .replace('EmptyWeight="824.600000"', 'EmptyWeight="624.600000"')
      .replace(
        /FuelBurn="(\d+\.\d+)"/g,
        (_, burn) => `FuelBurn="${(Number(burn) / 3).toFixed(6)}"`,
      ),
  );

export const hash = (page) => page.evaluate(() => location.hash);
export const title = (page, text) =>
  headline(page).getByText(text, { exact: true }).waitFor();
/** What stands above the page of a link, and the ways of it. */
export const linked = (page) => page.locator(".told.linked");
export const way = (page, name) =>
  linked(page).getByRole("button", { name }).click();
export const UNKEPT = "This tab is from a link and isn't kept.";
/** What else that says, where Keep takes or changes something. */
export const NAMED =
  "Keep also takes its names of waypoints for all your routes.";
/** The same where names that are kept are gone by that. */
export const NAMED_OVER =
  "Keep also takes its names of waypoints for all your routes, in place of some of yours.";
export const replaces = (/** @type {string} */ what) =>
  `Keep also replaces your ${what} with what is in this tab.`;
/** What else the page says. */
export const told = (page) => page.locator(".told:not(.linked)");
/** The names of the files the Go part has open. */
export const filesOpen = (page) =>
  page.evaluate(() =>
    JSON.parse(globalThis.planner.call("list", "{}").json).files.map(
      ({ name }) => name,
    ),
  );
/** Has the browser go to a link while the page is open. */
export const follow = (page, link) =>
  page.evaluate((to) => {
    location.hash = to;
  }, link);

/** What the tab is marked with as one of a link, null for one that isn't. */
export const markOf = (page) =>
  page.evaluate(() => sessionStorage.getItem("skydemonconnect.planner.link"));

/** Waits until the notice says so, and that alone. */
export async function says(page, words) {
  await becomesTrue(
    async () =>
      (await linked(page).count()) === 1 &&
      (await textOf(linked(page))) === words,
  ).catch(async () => assert.equal(await textOf(linked(page)), words));
}

/** Another tab in the place of the page's, as the pilot opens one. */
export async function newTab(page) {
  const next = await page.context().newPage();
  await page.close();
  return next;
}

/**
 * Has the browser keep what a pilot has: an aircraft, a power for it, five
 * flights, one of them with a pick, and the names of a waypoint of it. It
 * gives another tab, and what is kept.
 */
export async function atHome(page, url) {
  await page.goto(url);
  const others = [51.2, 52.2, 53.2, 54.2];
  await open(
    page,
    DA40,
    ROUTE,
    NAMES,
    ...(await Promise.all(others.map((lat, i) => madeUp(`Mine ${i}`, lat)))),
  );
  await title(page, "EDKB-EDFE");
  await row(page, "6,500 ft").click();
  await flightsKept(page, 5);
  await aircraftStored(page);
  await settled(page);
  // The pick is written after it is drawn.
  await becomesTrue(async () =>
    (await onDevice(page)).rows[FLIGHTS].some((one) =>
      JSON.stringify(one).includes("6500"),
    ),
  );
  const next = await newTab(page);
  await next.goto(url);
  await awake(next);
  await settled(next);
  const device = await onDevice(next);
  assert.equal(await lastFlights(next).count(), 5);
  await next.goto("about:blank");
  return { page: next, device };
}

/** Has the browser keep what it kept, and the page say so. */
export async function isAsBefore(page, device, where) {
  await settled(page);
  assert.deepEqual(await onDevice(page), device, where);
}

/** The start page, for what the device has. */
export async function home(page, url) {
  await page.goto(url);
  await awake(page);
  return page;
}

/** The route saved again at another altitude. */
export const newer = () =>
  changed(ROUTE, (text) => text.replace('Level="4500"', 'Level="5500"'));
/** Whether an altitude is the one picked. */
export const isPicked = (page, name) =>
  row(page, name).evaluate(
    (one) => one.checked ?? one.getAttribute("aria-checked") === "true",
  );
/** Those kept, by the name of their first file, with what was picked. */
export const keptOf = async (page) =>
  Object.fromEntries(
    ((await onDevice(page)).rows[FLIGHTS] ?? [])
      .map((one) => JSON.parse(one))
      .map(({ files, did }) => [
        files[0].name,
        Object.values(did).map(({ picks }) => picks)[0] ?? {},
      ]),
  );
/** Keeps the tab, and waits until it is kept. */
export async function keep(page) {
  await tappable(page);
  await way(page, "Keep");
  await linked(page).waitFor({ state: "detached" });
  assert.equal(await markOf(page), null);
  await settled(page);
}
