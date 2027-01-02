// planner.wasm as the page runs it, see make test-wasm: it opens every file
// of the tests of internal/flightplan, internal/simbrief and internal/webplan,
// asks every question with every pick, makes every file and link, and opens
// the files made again. Each answer is checked against web/planner.d.ts, and
// its figures against each other and against those of the file made of it.
// What they are to be is for the tests of internal/webplan.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { gunzipSync } = require("node:zlib");
const { Contract } = require("./contract.js");
const { placesFile } = require("./places.js");

const ROOT = path.join(__dirname, "../../..");
const WASM = path.join(ROOT, "build/planner.wasm");
const WASM_EXEC = path.join(ROOT, "build/wasm_exec.js");
const WEBPLAN = "internal/webplan/testdata/";
const EXAMPLE = `${WEBPLAN}example/`;
const SIMBRIEF = "internal/simbrief/testdata/";
const AIRCRAFT = [
  `${EXAMPLE}Diamond DA40D (D-EXXX).aircraft`,
  `${EXAMPLE}Cessna 172 (D-EYYY).aircraft`,
];

/** The calls that make a file. */
const MAKERS = [
  "backup",
  "keep",
  "paste",
  "reroute",
  "send",
  "skydemon",
  "starter",
  "wayBack",
];

/** A direct line. */
const LINE = { text: "edkb EDFE" };

/** A route over two towns, and made-up names a few hundred metres off them. */
const TOWNS_ROUTE = "internal/flightplan/testdata/Plauen - Zwickau.flightplan";
const TOWNS = placesFile([
  ["Mühlwiese an der Probe", 50.624, 12.301],
  ["Neuau", 50.728, 12.376],
  ["Weiler", 50.7, 12.2],
]);

/** What SkyDemon would export of it, with made-up names for its points. */
const TOWNS_GPX = new TextEncoder().encode(`<?xml version="1.0"?>
<gpx version="1.1" creator="SkyDemon"><rte><name>Plauen - Zwickau</name>
<rtept lat="50.6216667" lon="12.3033333"><name>Mühlwiese</name><sym /></rtept>
<rtept lat="50.6638889" lon="12.3527778"><name /><sym>ECHOX</sym></rtept>
</rte></gpx>`);

/** What a flight is picked by, in the order of its questions. */
const QUESTIONS = ["altitude", "power", "route", "aircraft"];

/** The lines of the fuel a flight needs, in SkyDemon's order. */
const NEEDED = [
  "taxi",
  "trip",
  "diversion",
  "holding",
  "landing",
  "contingency",
  "final",
];

/** Before the example's flights and after its plan of SimBrief's. */
const NOW = Date.UTC(2026, 5, 20, 12, 40);

const contract = new Contract();

/** How long the calls took, in ms, by their names. */
const times = new Map();

/** The content of a file of the repository. */
const read = (name) => new Uint8Array(fs.readFileSync(path.join(ROOT, name)));

/** The files of a folder whose names end so. */
const filesIn = (folder, end) =>
  fs
    .readdirSync(path.join(ROOT, folder))
    .filter((name) => name.endsWith(end))
    .map((name) => folder + name);

const ROUTES = [
  ...filesIn("internal/flightplan/testdata/", ".flightplan"),
  ...filesIn(EXAMPLE, ".flightplan"),
];
const FILES = [
  ...ROUTES,
  ...filesIn("internal/flightplan/testdata/", ".aircraft"),
  ...AIRCRAFT,
];
/** SimBrief's plans, and its answers that aren't one, by what they are. */
const PLANS = [
  ...filesIn(SIMBRIEF, ".json").filter((name) => /\/ofp/.test(name)),
  `${WEBPLAN}simbrief.json`,
];
const REFUSED = {
  "no-plan.json": "simbrief-no-plan",
  "unknown-user.json": "simbrief-unknown-user",
  // Only the airframe of one.
  "airframe.json": "simbrief-answer",
};

/** Notes how long run took, and returns what it returns. */
function timed(name, run) {
  const start = performance.now();
  const out = run();
  times.set(name, [...(times.get(name) ?? []), performance.now() - start]);
  return out;
}

/** What is told to a hundredth, by where it is in an answer. */
const HUNDREDTHS = /\.cost$|^(notamS|s)paces\.(spaces\.\d+\.(nm|in)|gaps)\./;

/**
 * The numbers finer than a tenth, a cost and where an airspace is, for the
 * profile to zoom, than a hundredth, but where the contract has them so.
 */
function tooFine(value, at) {
  if (typeof value === "number") {
    const parts = value * (HUNDREDTHS.test(at) ? 100 : 10);
    return Math.abs(parts - Math.round(parts)) < 1e-6
      ? []
      : [`${at}: ${value}`];
  }
  const fine = [
    "path",
    "at",
    "otherPerUnit",
    "kgPerUnit",
    "lat",
    "lon",
    "x",
    "y",
    "world",
  ];
  return typeof value !== "object" || value === null
    ? []
    : Object.entries(value)
        .filter(([key]) => !fine.includes(key))
        .flatMap(([key, one]) => tooFine(one, `${at}.${key}`));
}

/** What the page says it is, see startPlanner in web/page/planner.js. */
const VERSION = "v1.2.3-4-gabcdef0";

/** planner.wasm, started anew, called as the page calls it. */
class Desk {
  static #module;

  static start() {
    if (!Desk.#module) {
      require(WASM_EXEC);
      const wasm = fs.readFileSync(WASM);
      Desk.#module = timed("compile", () => new WebAssembly.Module(wasm));
    }
    const desk = new Desk();
    timed("start", () => {
      const go = new globalThis.Go();
      go.argv = ["planner.wasm", VERSION];
      // It ends with the test: Go's main waits for calls for good.
      void go.run(new WebAssembly.Instance(Desk.#module, go.importObject));
    });
    desk.planner = globalThis.planner;
    delete globalThis.planner;
    return desk;
  }

  /** What a call gives: its answer, checked, or its problem, and its file. */
  call(name, arg = {}, bytes = undefined) {
    const said = `${name} ${JSON.stringify(arg)}`;
    const raw = timed(name, () =>
      this.planner.call(name, JSON.stringify(arg), bytes),
    );
    const answer = JSON.parse(raw.json);
    if (answer.error) {
      const wrong = contract.wrong({ name: "Problem" }, answer.error, name);
      assert.deepEqual(wrong, [], said);
      assert.notEqual(answer.error.code, "internal", answer.error.detail);
      assert.equal(raw.bytes, undefined, said);
      return { problem: answer.error };
    }
    assert.deepEqual(contract.wrongIn(name, answer), [], said);
    assert.deepEqual(tooFine(answer, name), [], said);
    const makes = MAKERS.includes(name);
    assert.equal(raw.bytes instanceof Uint8Array, makes, said);
    return { answer, bytes: raw.bytes };
  }

  /** The answer of a call that has to give one. */
  ask(name, arg, bytes) {
    const { answer, problem } = this.call(name, arg, bytes);
    assert.ok(answer, `${name} ${JSON.stringify(arg)}: ${problem?.code}`);
    return answer;
  }

  /** The code of the problem of a call that has to have one. */
  problem(name, arg, bytes) {
    const { problem } = this.call(name, arg, bytes);
    assert.ok(problem, `${name} ${JSON.stringify(arg)}: no problem`);
    return problem.code;
  }

  /** Opens a file: what open gives, and the list with it. */
  open(name, bytes = read(name)) {
    const opened = this.ask("open", { name: path.basename(name) }, bytes);
    return { ...opened, list: this.ask("list") };
  }

  airports() {
    return this.ask("airports", {}, read(`${EXAMPLE}airports.txt`));
  }

  towns() {
    return this.ask("towns", {}, TOWNS);
  }
}

/** Whether a and b are the same but for what adding up tenths is off by. */
const near = (a, b, said) =>
  assert.ok(Math.abs(a - b) < 0.01, `${said}: ${a}, not ${b}`);

const sum = (values) => values.reduce((all, one) => all + one, 0);

/** A number as the drawing rounds it. */
const whole = (value) => Math.floor(value + 0.5);

/** The fuel a row needs adds up, and is covered up to the line it names. */
function checkNeeded(row, said) {
  const { needed } = row;
  const lines = NEEDED.map((key) => needed[key]);
  near(sum(lines), needed.total, said);
  near(needed.trip, row.trip, said);
  assert.ok(Math.min(...lines) >= 0, `${said}: ${lines}`);
  assert.equal(needed.alternate !== null || needed.diversion === 0, true, said);
  assert.equal(needed.spare === null, row.usable === null, said);
  if (needed.spare === null) {
    assert.equal(needed.short, null, said);
    return;
  }
  const usable = row.usable + needed.taxi;
  near(usable - needed.total, needed.spare, said);
  const short = lines.findIndex(
    (_, i) => sum(lines.slice(0, i + 1)) > usable + 0.01,
  );
  assert.equal(needed.short, NEEDED[short] ?? null, said);
}

/** A row's figures are those its line has, and fit each other. */
function checkRow(row, known, said) {
  assert.equal(row.points.length, row.levels.length + 1, said);
  assert.equal(row.levelUnits.length, row.levels.length, said);
  assert.equal(row.limit === null, row.reached, said);
  assert.equal(row.points[0].nm, 0, said);
  assert.equal(row.points.at(-1).nm, row.dist, said);
  if (!known) {
    const { path: line, minutes, trip, left, usable, needed } = row;
    const nothing = [[], null, null, null, null, null];
    const all = [line, minutes, trip, left, usable, needed];
    assert.deepEqual(all, nothing, said);
    return;
  }
  if (row.needed) {
    checkNeeded(row, said);
  }

  const [nm, ft, min, fuel] = row.path.at(-1);
  assert.deepEqual(row.path[0].slice(0, 4), [0, row.elev[0], 0, 0], said);
  assert.ok(Math.abs(nm - row.dist) < 0.0501, `${said}: ${nm}, ${row.dist} NM`);
  assert.ok(ft >= row.elev[1], `${said}: ends at ${ft} ft`);
  assert.equal(whole(min), row.minutes, said);
  near(whole(fuel * 10) / 10, row.trip, said);
  near(row.usable - row.trip, row.left, said);
  assert.equal(row.top, Math.max(...row.path.map((place) => place[1])), said);
  for (let i = 1; i < row.path.length; i++) {
    for (const one of [0, 2, 3]) {
      assert.ok(row.path[i][one] >= row.path[i - 1][one], `${said}: goes back`);
    }
  }
}

/**
 * A balance is of the flight's weights, and says either what is missing or
 * all there is to say. A row is outside of its limits as the flight is.
 */
function checkBalance({ balance, flown, weight }, said) {
  const { state, missing, envelope, takeoff, landing, noFuel } = balance;
  const { path: line, rest, outside, room } = balance;
  const known = state !== "unknown";
  assert.equal(missing.length === 0, known, said);
  assert.equal(flown.balance, state, said);
  assert.deepEqual(flown.outside, state === "outside" ? outside : [], said);
  assert.equal(outside.length > 0, known && state !== "inside", said);
  // Those of the way shown first, of which "outside" has one, "tanks" none.
  const byTanks = outside.map(({ tanks }) => tanks);
  assert.deepEqual(byTanks, byTanks.toSorted(), said);
  assert.ok(state !== "outside" || byTanks[0] === false, said);
  assert.ok(state !== "tanks" || byTanks[0] === true, said);
  const between = state === "inside" || state === "later";
  assert.equal(room.length, between ? 4 : 0, said);
  if (!known) {
    const nothing = [envelope, takeoff, landing, noFuel, line, rest];
    assert.deepEqual(nothing, [null, null, null, null, [], []], said);
    return;
  }

  assert.equal(takeoff.kg, weight.takeoffKg, said);
  assert.equal(landing.kg, weight.landingKg, said);
  const finer = Math.abs(envelope.maxKg - weight.maxKg);
  assert.ok(finer <= 0.5501, `${said}: ${envelope.maxKg} kg at most`);
  assert.ok(envelope.corners.length >= 3, said);
  assert.deepEqual(line.at(-1), rest[0], said);
  for (const [[, kg], point] of [
    [line[0], takeoff],
    [rest[0], landing],
    [rest.at(-1), noFuel],
  ]) {
    assert.ok(Math.abs(kg - point.kg) <= 0.5501, `${said}: ${kg} kg`);
  }
  const heavy = outside.some(({ limit }) => limit === "heavy");
  const over = weight.maxKg !== null && weight.takeoffKg > weight.maxKg;
  assert.ok(heavy || !over, `${said}: too heavy, but not outside`);
}

/** Whether a flight is counted: with its own aircraft or with another. */
const isKnown = (flight, picks) => flight.known || picks.aircraft !== undefined;

/** The rows of a question with the other picks, one of them the planned. */
function rowsOf(desk, flight, question, picks, air = null) {
  const said = `${flight.title}, ${question} of ${JSON.stringify(picks)}`;
  const arg = { flight: flight.id, question, picks, air };
  const { choices } = desk.ask("choices", arg);
  // Without its own aircraft a flight has no power until another is picked,
  // of which none is the planned one.
  const known = isKnown(flight, picks) || question === "aircraft";
  const flies = flight.known || flight.questions.includes("aircraft");
  const some = { power: known, aircraft: flies }[question] ?? true;
  const one = question === "aircraft" ? flight.known : some;
  const planned = choices.filter((row) => row.planned);
  assert.equal(choices.length > 0, some, said);
  assert.equal(planned.length, one ? 1 : 0, said);
  for (const key of ["id", "name"]) {
    const all = new Set(choices.map((row) => row[key]));
    assert.equal(all.size, choices.length, `${said}: ${key} twice`);
  }
  for (const row of choices) {
    checkRow(row, known, `${said}: ${row.name}`);
    assert.equal(row.wind !== null, known && air !== null, said);
    // The drawing takes the same form of all.
    assert.equal(row.sub.length, choices[0].sub.length, said);
    assert.deepEqual(
      row.note.map((forms) => forms.length),
      choices[0].note.map((forms) => forms.length),
      said,
    );
  }
  return choices;
}

/** The flight as picked, whose figures add up as they are shown. */
function planOf(desk, flight, picks, air = null) {
  const said = `${flight.title} ${JSON.stringify(picks)}`;
  const plan = desk.ask("plan", { flight: flight.id, picks, air, now: NOW });
  const { flown, fuel, weight, points } = plan;
  const known = isKnown(flight, picks);
  checkRow(flown, known, said);
  assert.deepEqual({ ...plan.picks, ...picks }, plan.picks, said);
  assert.deepEqual(
    plan.changed,
    QUESTIONS.filter((one) => plan.picks[one] !== flight.planned[one]),
    said,
  );
  assert.deepEqual(
    points.map(({ id, coded, kind }) => ({ id, coded, kind })),
    flown.points.map(({ id, coded, kind }) => ({ id, coded, kind })),
    said,
  );
  assert.deepEqual(
    points.slice(1).map(({ leg }) => (leg.flightLevel ? "FL" : "ft")),
    flown.levelUnits,
    said,
  );
  assert.equal(plan.planned !== null, flight.known, said);
  checkFields(plan, flight, picks, air, said);
  if (!known) {
    assert.deepEqual([fuel, weight, plan.balance], [null, null, null], said);
    assert.equal(plan.flown.balance, null, said);
    return plan;
  }

  const own = flight.routes.find(({ id }) => id === plan.picks.route);
  assert.equal(flown.needed !== null, own.source === "skydemon", said);
  if (flown.needed) {
    const { taxi, alternate } = flown.needed;
    near(taxi, fuel.taxi, said);
    assert.equal(alternate !== null, own.alternate !== null, said);
    assert.equal(alternate?.nm ?? null, own.onward, said);
  }
  near(fuel.climb + fuel.cruise + fuel.descent, fuel.trip, said);
  near(fuel.tanks - fuel.unusable, fuel.usable, said);
  near(fuel.usable - fuel.taxi - fuel.trip, fuel.left, said);
  near(fuel.usable - fuel.taxi, flown.usable, said);
  assert.equal(fuel.empty !== null, fuel.left < 0, said);
  const legs = points.slice(1).map(({ leg }) => leg);
  assert.equal(sum(legs.map((leg) => leg.minutes)), flown.minutes, said);
  assert.equal(points.at(-1).min, flown.minutes, said);
  assert.equal(points[0].left, flown.usable, said);
  assert.equal(points.at(-1).left, fuel.left, said);
  if (weight) {
    const { emptyKg, fuelKg, loads, takeoffKg, landingKg } = weight;
    const kg = emptyKg + fuelKg + sum(loads.map((load) => load.kg));
    assert.equal(kg, takeoffKg, said);
    assert.ok(landingKg <= takeoffKg, said);
  }
  checkBalance(plan, said);
  return plan;
}

/** The takeoff and the landings of a plan, and what is left of each runway. */
function checkFields(plan, flight, picks, air, said) {
  const { alternate } = flight.routes.find(({ id }) => id === plan.picks.route);
  assert.deepEqual(
    plan.fields.map(({ role, airfield }) => [role, airfield]),
    [
      ["from", flight.from],
      ["to", flight.to],
      ...(alternate ? [["alternate", alternate]] : []),
    ],
    said,
  );
  for (const { role, code, airfield, tempC, sums } of plan.fields) {
    const at = `${said}: ${role}`;
    assert.equal(code, airfield.coded ? airfield.id : "", at);
    assert.ok(sums.ends.length > 0 || sums.why === "", at);
    assert.ok(sums.ends.length > 0 || sums.reason, at);
    // Without a forecast a hot day is counted, and that is said.
    const isKnown = sums.assumed.every((one) => !one.startsWith("temperature"));
    const isCounted = sums.by !== "" && sums.ends.length > 0;
    assert.equal(isCounted && !isKnown, isCounted && tempC === null, at);
    assert.ok(air !== null || tempC === null, at);
    for (const [i, end] of sums.ends.entries()) {
      assert.equal(end.steps.length > 0, i === 0 && end.needM > 0, at);
      if (end.verdict === "none") {
        assert.deepEqual([end.needM, end.advisedM], [0, 0], at);
        continue;
      }
      assert.equal(end.availableM - end.needM, end.leftM, at);
      assert.equal(end.verdict === "short", end.leftM < 0, at);
      assert.equal(
        end.verdict === "ok",
        end.advisedM <= end.availableM && end.leftM >= 0,
        at,
      );
      assert.equal(end.headKt === null, air === null, at);
    }
  }
}

/** All picks a flight has, each question's with those of the ones before. */
function* everyPick(
  desk,
  flight,
  picks = {},
  questions = QUESTIONS,
  air = null,
) {
  const question = questions.at(-1);
  if (!question) {
    yield picks;
    return;
  }
  const others = questions.slice(0, -1);
  const rows = rowsOf(desk, flight, question, picks, air);
  if (rows.length === 0) {
    yield* everyPick(desk, flight, picks, others, air);
  }
  for (const { id } of rows) {
    yield* everyPick(desk, flight, { ...picks, [question]: id }, others, air);
  }
}

/**
 * The file for SkyDemon has the flight as picked, as another desk reads it,
 * but for the points of a SimBrief plan's SID and STAR: without them it is no
 * longer. How long it is.
 */
function checkMade(desk, other, flight, plan, originals) {
  const { picks, flown } = plan;
  const said = `${flight.title} ${JSON.stringify(picks)}, made`;
  const arg = { flight: flight.id, picks, air: null, now: NOW };
  const { answer: made, bytes } = desk.call("skydemon", arg);
  assert.ok(made, said);
  assert.match(made.name, /^[^/\\:*?"<>|]+\.flightplan$/, said);
  const own = flight.routes.find(({ id }) => id === picks.route);
  if (own.source === "skydemon") {
    // Another route of the pilot's is a file of his, too, but for one of a
    // file that opens with another.
    const { routes } = desk
      .ask("list")
      .files.find((file) => file.id === own.file);
    const as = plan.changed.every((question) => question === "route");
    assert.ok(made.same ? as : !as || routes > 1, said);
  }
  if (made.same) {
    assert.deepEqual(bytes, originals.get(own.file), said);
  }

  const back = other.open(made.name, bytes);
  const flights = back.list.flights.filter(({ id }) =>
    back.file.flights.includes(id),
  );
  const isWhole = !flown.points.some(({ extra }) => extra);
  /** What there is of each leg, but of those to a point the file hasn't got. */
  const legs = ({ points }, all) => all.filter((_, i) => !points[i + 1].extra);
  const shown = (row, unit) =>
    JSON.stringify([
      legs(row, row.levels),
      legs(row, row.levelUnits),
      isWhole ? row.minutes : null,
      row.kt,
      isWhole ? row.top : null,
      row.takeoffKg,
      row.maxKg,
      // In another unit the figures are others.
      isWhole && unit === flight.fuelUnit ? [row.trip, row.left] : null,
      // A plan of SimBrief's has reserves of its own, its file has not.
      unit === flight.fuelUnit && own.source === "skydemon" ? row.needed : null,
    ]);
  const all = flights.map((one) => ({
    row: planOf(other, one, {}).flown,
    unit: one.fuelUnit,
  }));
  const { unit } =
    all.find(({ row }) => !isWhole || row.dist === flown.dist) ?? {};
  // A file of several routes that is the pilot's own has them all.
  const same = all.find(
    (one) => shown(one.row, one.unit) === shown(flown, unit),
  );
  assert.ok(
    same,
    `${said}: ${shown(flown, unit)}, not ${all.map((one) => shown(one.row, one.unit))}`,
  );
  if (!isWhole) {
    assert.ok(same.row.dist <= flown.dist, said);
    assert.ok(
      same.row.points.every(({ extra }) => !extra),
      said,
    );
    assert.deepEqual(same.row.uncounted, [...flown.uncounted, "procedures"]);
  }
  other.ask("close", { file: back.file.id });
  return same.row.dist;
}

/**
 * The way back of the flight as picked is as long as its file for SkyDemon,
 * dist, the other way around, and closed again it leaves all as it was.
 */
function checkBack(desk, flight, { picks }, dist) {
  const said = `${flight.title} ${JSON.stringify(picks)}, way back`;
  const before = desk.ask("list");
  const arg = { flight: flight.id, picks, departure: NOW };
  const { answer: made, bytes } = desk.call("wayBack", arg);
  assert.ok(made, said);
  assert.match(made.name, /^[^/\\:*?"<>|]+\.flightplan$/, said);

  const { file, list } = desk.open(made.name, bytes);
  const [back, ...more] = list.flights.filter(({ id }) =>
    file.flights.includes(id),
  );
  assert.deepEqual(more, [], said);
  // A file for SkyDemon has positions, whose codes are those in airports.txt.
  for (const [now, then] of [
    [back.from, flight.to],
    [back.to, flight.from],
  ]) {
    assert.equal(now.coded ? now.id : then.id, then.id, said);
  }
  const { id: route, wayBack } = back.routes.find(
    (one) => one.file === file.id,
  );
  assert.equal(wayBack, true, said);
  near(planOf(desk, back, { route }).flown.dist, dist, said);
  desk.ask("close", { file: file.id });
  assert.deepEqual(desk.ask("list"), before, said);
}

/** The link to SimBrief's page: only what it says is in it, and a page. */
function checkLink(desk, flight, picks) {
  const said = `${flight.title} ${JSON.stringify(picks)}, link`;
  const arg = { flight: flight.id, picks, air: null, now: NOW };
  const { url, left } = desk.ask("simbriefLink", arg);
  const link = new URL(url);
  assert.equal(link.origin, "https://dispatch.simbrief.com", said);
  assert.equal(left.includes("power"), isKnown(flight, picks), said);
}

/**
 * The flight plan has the time the page shows and the callsign, and VATSIM's
 * form the same message: only an aircraft without a registration has none.
 */
function checkFiled(desk, flight, { picks, flown }) {
  const said = `${flight.title} ${JSON.stringify(picks)}, filed`;
  const arg = { flight: flight.id, picks, air: null, now: NOW };
  const { answer, problem } = desk.call("flightPlan", arg);
  if (!answer) {
    assert.equal(problem.code, "no-callsign", said);
    return;
  }
  const { message, vatsim, missing } = answer;
  const lines = message.split("\n");
  assert.match(message, /^\(FPL-[A-Z\d]{1,7}-[VIYZ]G\n[^]*\)$/, said);
  assert.equal(lines.length, 6, said);
  if (flown.minutes) {
    const [, hours, minutes] = lines[4].match(/^-[A-Z\d]{4}(\d\d)(\d\d)/);
    assert.equal(Number(hours) * 60 + Number(minutes), flown.minutes, said);
    assert.ok(!missing.some((what) => what.startsWith("flight time")), said);
  }
  assert.ok(answer.departure >= NOW, said);
  if (vatsim !== null) {
    const { origin, searchParams } = new URL(vatsim);
    assert.equal(origin, "https://my.vatsim.net", said);
    const raw = searchParams.get("raw").split("\n");
    assert.deepEqual(raw.slice(0, 3), lines.slice(0, 3), said);
  }
}

/** The route alone is a text that is read as the route, at its altitudes. */
function checkShort(desk, flight, picks) {
  const said = `${flight.title} ${JSON.stringify(picks)}, alone`;
  const { text } = desk.ask("shortRoute", { flight: flight.id, picks });
  assert.match(text, /^[\w/]+( [\w/]+)+$/, said);
  const { points, unknown, whole } = desk.ask("routeText", { text });
  assert.ok(whole && unknown.length === 0, said);
  assert.equal(points.length, text.split(" ").length, said);
  const written = /^\S*\/N\d{4}[AF](\d{3})/.exec(text);
  assert.equal(points[1].levelFt, Number(written?.[1] ?? 0) * 100, said);
}

/** The route for Navigraph Charts has an ICAO code or a position at each end. */
function checkCharts(desk, flight, picks) {
  const said = `${flight.title} ${JSON.stringify(picks)}, for Charts`;
  const arg = { flight: flight.id, picks };
  const { url, app, coded } = desk.ask("chartsRoute", arg);
  const { origin, pathname, searchParams } = new URL(url);
  const POSITION = /^\d{6}[NS]\d{7}[EW]$/;
  const points = searchParams.get("route").split(" DCT ");
  const ends = [points[0], points.at(-1)];
  assert.ok(points.length > 1, said);
  for (const point of points) {
    assert.match(point, /^([A-Z][A-Z\d]{1,4}|\d{6}[NS]\d{7}[EW])$/, said);
  }
  assert.equal(coded, !ends.some((end) => POSITION.test(end)), said);
  assert.equal(
    app.replace("navigraph-charts://", "https://charts.navigraph.com/"),
    url,
    said,
  );
  assert.equal(
    origin + pathname,
    "https://charts.navigraph.com/flights/import",
    said,
  );
  assert.match(searchParams.get("rules"), /^[IV]FR$/, said);
}

/** Another page with what is sent open, and which flight is to be shown. */
async function openSent(desk, arg, said) {
  const { answer, bytes } = desk.call("send", arg);
  assert.ok(answer, said);
  const { filesOf, shownIn } = await import("../../../web/page/link.js");
  const link = `#open=${Buffer.from(bytes).toString("base64url")}`;
  const other = Desk.start();
  other.airports();
  other.towns();
  for (const { name, read } of filesOf(link)) {
    other.open(name, await read());
  }
  return { answer, other, shown: shownIn(link) };
}

/**
 * The files a flight is sent as open elsewhere as this flight, alone, with the
 * names its points have here.
 */
async function checkSent(desk, flight, { picks, flown }) {
  const said = `${flight.title} ${JSON.stringify(picks)}, sent`;
  const arg = { flight: flight.id, trip: "", picks: { [flight.id]: picks } };
  const { answer, other, shown } = await openSent(desk, arg, said);
  assert.deepEqual([answer.flights, shown], [1, 0], said);
  const { files, flights } = other.ask("list");
  assert.deepEqual([files.length, flights.length], [1, 1], said);
  const there = planOf(other, flights[0], {}).flown;
  // What SimBrief calls by its position alone has a number there.
  const ids = ({ points }) =>
    points
      .filter(({ extra }) => !extra)
      .map(({ id }, i) => (/^\d+[NS]\d+[EW]$/.test(id) ? String(i) : id));
  assert.deepEqual(ids(there), ids(flown), said);
  if (answer.wholeAircraft && ids(flown).length === flown.points.length) {
    assert.deepEqual(
      [there.minutes, there.levels, there.takeoffKg],
      [flown.minutes, flown.levels, flown.takeoffKg],
      said,
    );
  }
}

/** Asks and makes all there is of the flights of the files. */
async function flyAll(t, names, contentOf = read) {
  const [desk, other] = [Desk.start(), Desk.start()];
  const originals = new Map();
  for (const one of [desk, other]) {
    one.airports();
    one.towns();
    // One of the files here only names its aircraft: it is the example's.
    AIRCRAFT.forEach((name) => one.open(name));
  }
  for (const name of names) {
    const bytes = contentOf(name);
    originals.set(desk.open(name, bytes).file.id, bytes);
  }
  for (const flight of desk.ask("list").flights) {
    await t.test(`${flight.title}, ${flight.routes[0].source}`, async () => {
      // One other aircraft is a choice where its own isn't here.
      const own = flight.known ? 1 : 0;
      const several = QUESTIONS.filter(
        (one) =>
          rowsOf(desk, flight, one, {}).length > (one === "aircraft" ? own : 1),
      );
      assert.deepEqual(flight.questions, several);
      for (const picks of everyPick(desk, flight)) {
        const plan = planOf(desk, flight, picks);
        for (const question of new Set(["altitude", ...flight.questions])) {
          // The question's own pick doesn't matter to its rows.
          const { [question]: own, ...others } = picks;
          const row = rowsOf(desk, flight, question, others).find(
            ({ id }) => id === own,
          );
          assert.deepEqual(row.path, plan.flown.path, question);
        }
        const dist = checkMade(desk, other, flight, plan, originals);
        if (flight.offersBack) {
          checkBack(desk, flight, plan, dist);
        }
        checkLink(desk, flight, picks);
        checkFiled(desk, flight, plan);
        checkCharts(desk, flight, picks);
        checkShort(desk, flight, picks);
      }
      await checkSent(desk, flight, planOf(desk, flight, {}));
    });
  }
}

test("an answer that isn't as in planner.d.ts is seen", () => {
  const desk = Desk.start();
  const answer = desk.open(ROUTES[0]).list;
  const wrongIn = (change) => {
    const other = structuredClone(answer);
    change(other.flights[0]);
    return contract.wrongIn("list", other).join();
  };
  const at = "list.flights[0]";
  assert.equal(
    wrongIn(() => {}),
    "",
  );
  for (const [change, wrong] of [
    [(flight) => delete flight.title, "title: missing"],
    [(flight) => (flight.name = ""), "name: not in planner.d.ts"],
    [(flight) => (flight.title = null), "title: null is no string"],
    [(flight) => (flight.from.name = null), "from.name: null is no string"],
    [(flight) => (flight.unit = "m"), 'unit: "m" is no code'],
    [(flight) => (flight.routes[0].nm = "7"), 'routes[0].nm: "7" is no number'],
    [(flight) => (flight.questions = {}), "questions: {} is no list"],
    [(flight) => (flight.planned = []), "planned: [] is no object"],
  ]) {
    assert.equal(wrongIn(change), `${at}.${wrong}`);
  }
  const asked = { departures: { t1: 5 }, url: null, fieldsUrl: null };
  Object.assign(asked, { why: null, places: 0, have: null, lacks: false });
  assert.deepEqual(contract.wrongIn("windsRequest", asked), []);
  for (const [departures, wrong] of [
    [{ t1: 5, t2: "6" }, '.t2: "6" is no number'],
    [[5], ": [5] is no object"],
    [null, ": null is no object"],
  ]) {
    assert.deepEqual(
      contract.wrongIn("windsRequest", { ...asked, departures }),
      [`windsRequest.departures${wrong}`],
    );
  }
  assert.throws(() => new Contract("export type A = keyof B; declare"));
});

test("every flight of SkyDemon's files, with every pick", (t) =>
  flyAll(t, ROUTES));

test("every flight of SimBrief's plans, with every pick", (t) =>
  flyAll(t, PLANS));

test("a flight with an alternate, with every pick", async (t) => {
  const route = `${EXAMPLE}EDKB-EDFE.flightplan`;
  const text = fs.readFileSync(path.join(ROOT, route), "utf8");
  const end = "</PrimaryRoute>";
  assert.ok(text.includes(end));
  for (const level of ["", ' Level="2500"']) {
    const alternate = `<Alternate To="N500000.00 E0075600.00"${level} />`;
    const bytes = new TextEncoder().encode(text.replace(end, alternate + end));
    await flyAll(t, [route], () => bytes);
  }
});

test("files alone, together, again and closed", () => {
  const all = Desk.start();
  all.airports();
  let list;
  for (const name of [...FILES, ...PLANS]) {
    const alone = Desk.start().open(name);
    assert.equal(alone.file.name, path.basename(name));
    assert.equal(alone.again, false, name);
    const kinds = { ".flightplan": "route", ".aircraft": "aircraft" };
    const kind = kinds[path.extname(name)] ?? "simbrief";
    assert.equal(alone.file.kind, kind, name);

    const first = all.open(name);
    const again = all.open(name);
    assert.equal(first.file.id, alone.file.id, name);
    assert.equal(again.again, true, name);
    assert.deepEqual(again.list, first.list, name);
    list = first.list;
  }
  // The same aircraft is in two folders of tests.
  assert.equal(list.files.length, new Set(list.files.map((f) => f.id)).size);
  assert.deepEqual(all.ask("list"), list);
  for (const { id } of list.files) {
    list = all.ask("close", { file: id });
  }
  const none = {
    files: [],
    flights: [],
    trips: [],
    aircraft: [],
    towns: false,
  };
  assert.deepEqual(list, none);
});

test("the towns have names once these are read", () => {
  const desk = Desk.start();
  assert.equal(desk.open(ROUTES.at(-1)).list.towns, false);
  const { list, file } = desk.open(TOWNS_ROUTE);
  assert.equal(list.towns, true);
  const flight = list.flights.find(({ id }) => file.flights.includes(id));
  const names = () =>
    planOf(desk, flight, {}).points.map(({ id, coded }) => [id, coded]);
  const nameless = [
    ["Start", false],
    ["1", false],
    ["2", false],
    ["3", false],
    ["End", false],
  ];
  assert.deepEqual(names(), nameless);

  const named = desk.towns();
  assert.equal(named.towns, false);
  assert.deepEqual(desk.ask("list"), named);
  const [start, , point, , end] = nameless;
  const first = ["Mühlwiese an der Probe", true];
  assert.deepEqual(names(), [start, first, point, ["Neuau", true], end]);
  // The rows of a question have them, too.
  const [row] = rowsOf(desk, flight, "altitude", {});
  assert.equal(row.points[1].id, "Mühlwiese an der Probe");
});

test("a plan tells of the ground once its files are read", () => {
  const desk = Desk.start();
  const { list } = desk.open(ROUTES[0]);
  const [flight] = list.flights;
  const { files, highest } = planOf(desk, flight, {}).terrain;
  assert.deepEqual([files, highest], [["N40E000.gz"], null]);
  assert.deepEqual(desk.ask("ground", { flight: flight.id, picks: {} }), {
    nm: [],
    ft: [],
    hills: [],
  });

  const file = read("web/terrain/" + files[0]);
  assert.deepEqual(desk.ask("terrain", {}, file), {});
  const { terrain, points, flown } = planOf(desk, flight, {});
  assert.deepEqual(terrain.files, []);
  // The Taunus and the Westerwald.
  assert.ok(terrain.highest >= 1500 && terrain.highest <= 3000);
  assert.ok(terrain.tightest.to < points.length);
  assert.equal(terrain.tightest.above, flown.levels[0] - terrain.highest);
  const drawn = desk.ask("ground", { flight: flight.id, picks: {} });
  assert.equal(drawn.nm.length, drawn.ft.length);
  // The source has no obstacles on its ground.
  assert.deepEqual([drawn.hills, terrain.obstacle], [[], false]);
  assert.equal(Math.max(...drawn.ft), terrain.highest);
  assert.deepEqual([drawn.nm.at(0), drawn.nm.at(-1)], [0, flown.dist]);
  // As the page has it where the browser ungzips.
  assert.deepEqual(desk.ask("terrain", {}, gunzipSync(file)), {});
});

test("the mountains on the way have names once their files are read", () => {
  const desk = Desk.start();
  const { list } = desk.open(`${EXAMPLE}EDKB-EDFE.flightplan`);
  const [flight] = list.flights;
  const ask = () => desk.ask("peakNames", { flight: flight.id, picks: {} });
  const files = ["N40E000.gz"];
  assert.deepEqual(ask(), { files, peaks: [] });

  const file = read("web/peaks/" + files[0]);
  assert.deepEqual(desk.ask("peaks", {}, file), {});
  // What makes the ground is known only with that.
  assert.deepEqual(ask(), { files: [], peaks: [] });
  desk.ask("terrain", {}, read("web/terrain/" + files[0]));
  const { peaks } = ask();
  assert.ok(peaks.some(({ name, pass }) => name === "Großer Ölberg" && !pass));
  // As the page has it where the browser ungzips.
  assert.deepEqual(desk.ask("peaks", {}, gunzipSync(file)), {});
});

test("the airspace on the way is known once its files are read", async () => {
  // A module, as the tests of the page are, which have it made up, too.
  const { airspaceFile, SPACES } =
    await import("../../../web/test/airspaces.js");
  const desk = Desk.start();
  const { list } = desk.open(`${EXAMPLE}EDKB-EDFE.flightplan`);
  const [flight] = list.flights;
  const ask = () =>
    desk.ask("spaces", { flight: flight.id, picks: {}, air: null });
  const { files, known, spaces, worst } = ask();
  assert.deepEqual([known, spaces, worst], [false, [], null]);
  assert.deepEqual(files, ["N40E000.gz"]);

  const file = airspaceFile(SPACES);
  assert.deepEqual(desk.ask("airspace", {}, file), {});
  assert.deepEqual(ask().files, []);
  // A limit above the ground needs the ground, too.
  assert.equal(ask().known, false);
  desk.ask("terrain", {}, read("web/terrain/" + files[0]));
  const whole = ask();
  assert.ok(whole.known);
  assert.deepEqual(whole.gaps, []);
  assert.deepEqual(
    whole.spaces.map(({ name }) => name),
    SPACES.map(({ name }) => name),
  );
  // As the page has it where the browser ungzips.
  assert.deepEqual(desk.ask("airspace", {}, gunzipSync(file)), {});
});

test("a map has the routes of a flight, and the ground once it is read", () => {
  const desk = Desk.start();
  desk.airports();
  for (const name of filesIn(EXAMPLE, ".flightplan")) {
    desk.open(name);
  }
  const flight = desk
    .ask("list")
    .flights.find(({ title }) => title === "EDKB-EDFE");
  const ask = () =>
    desk.ask("map", { flight: flight.id, aspect: 1.8, times: 1 });
  const { files, routes, fields, ground, world } = ask();
  // Around 51° north and 8° east, as wide as asked for.
  assert.ok(world.x < 188 / 360 && world.x + world.across > 188 / 360);
  assert.ok(world.y > 0.3 && world.y + world.down < 0.4);
  assert.ok(Math.abs(world.across / world.down - 1.8) < 1e-9);
  assert.deepEqual([files, ground], [["N40E000.gz"], null]);
  assert.deepEqual(
    routes.map(({ id }) => id),
    flight.routes.map(({ id }) => id),
  );
  assert.deepEqual(
    fields.map(({ id }) => id),
    ["EDKB", "EDFE"],
  );
  desk.ask("terrain", {}, read("web/terrain/" + files[0]));
  const whole = ask();
  assert.deepEqual(whole.files, []);
  assert.equal(whole.ground.ft.length % whole.ground.across, 0);
  assert.ok(Math.max(...whole.ground.ft) > 1500);
});

test("the way to ask for NOTAMs along is that of the route picked", () => {
  const desk = Desk.start();
  desk.airports();
  for (const name of filesIn(EXAMPLE, ".flightplan")) {
    desk.open(name);
  }
  const flight = desk
    .ask("list")
    .flights.find(({ title }) => title === "EDKB-EDFE");
  const ends = flight.routes.map(({ id: route }) => {
    const { ways, alternate } = desk.ask("notamWay", {
      flight: flight.id,
      picks: { route },
    });
    assert.equal(ways.length, 1);
    assert.equal(alternate, null);
    return [ways[0][0], ways[0].at(-1), ways[0].length];
  });
  for (const [from, to] of ends) {
    assert.ok(Math.abs(from.lat - 50.77) < 0.01 && from.lon < 7.2);
    assert.ok(Math.abs(to.lat - 49.97) < 0.01 && to.lon > 8.6);
  }
  assert.ok(new Set(ends.map(([, , points]) => points)).size > 1);
});

test("the area of a NOTAM is where the way goes through it", () => {
  const desk = Desk.start();
  const { list } = desk.open(`${EXAMPLE}EDKB-EDFE.flightplan`);
  const [flight] = list.flights;
  const between = (west, east) => ({
    corners: [
      [49, west],
      [49, east],
      [52, east],
      [52, west],
    ],
    low: { of: "level", ft: 2000 },
    high: null,
  });
  const { spaces } = desk.ask("notamSpaces", {
    ...{ flight: flight.id, picks: {}, air: null },
    areas: [between(1, 2), between(7.8, 8.1)],
  });
  const [{ area, nm, low, in: within }] = spaces;
  assert.deepEqual([spaces.length, area, low], [1, 1, [2000, 2000]]);
  assert.deepEqual(within, [nm]);
  assert.ok(nm[0] > 20 && nm[1] < 60);
});

test("a file of SkyDemon's that names the points of a route", () => {
  const desk = Desk.start();
  desk.airports();
  const { list, file } = desk.open(TOWNS_ROUTE);
  const flight = list.flights.find(({ id }) => file.flights.includes(id));
  const named = desk.open("Plauen - Zwickau.gpx", TOWNS_GPX);
  assert.equal(named.file.kind, "names");
  const routes = flight.routes.map(({ id }) => id);
  assert.deepEqual(named.names, { points: 2, routes });
  assert.deepEqual(named.list.files, list.files);
  const ids = (one) =>
    planOf(one, flight, {})
      .points.slice(1, -1)
      .map(({ id }) => id);
  assert.deepEqual(ids(desk), ["Mühlwiese", "ECHOX", "3"]);

  // As the page keeps them over a reload, and forgets them.
  const { names } = desk.ask("names");
  assert.equal(names.length, 2);
  const later = Desk.start();
  later.open(TOWNS_ROUTE);
  later.ask("remember", { names });
  assert.deepEqual(ids(later), ["Mühlwiese", "ECHOX", "3"]);
  assert.deepEqual(later.ask("names").names, names);
  later.ask("remember", { names: [] });
  assert.deepEqual(ids(later), ["1", "2", "3"]);
  // Of a store that holds something else.
  assert.equal(later.problem("remember", { names: [1] }), "bad-call");
});

test("a flight of an aircraft that isn't here", () => {
  const desk = Desk.start();
  // Without the airports too.
  const { list } = desk.open(ROUTES[0]);
  const [flight] = list.flights;
  assert.equal(flight.known, false);
  assert.equal(flight.unknown, "missing");
  const fly = () => {
    for (const picks of everyPick(desk, flight)) {
      planOf(desk, flight, picks);
      checkLink(desk, flight, picks);
      const arg = { flight: flight.id, picks, air: null, now: NOW };
      const whole = picks.aircraft !== undefined;
      assert.equal(desk.ask("skydemon", arg).wholeAircraft, whole);
    }
  };
  fly();
  assert.equal(flight.questions.includes("aircraft"), false);

  // One aircraft that is no other flight's is enough to count with.
  const other = desk.open(AIRCRAFT[1]).list.flights[0];
  assert.equal(other.known, false);
  assert.deepEqual(
    other.questions,
    QUESTIONS.filter(
      (one) => flight.questions.includes(one) || one === "aircraft",
    ),
  );
  Object.assign(flight, other);
  fly();
});

/** A trip sent opens elsewhere as it is, on the flight it was sent from. */
async function checkSentTrip(desk, { id, flights }, picks, totals) {
  for (const [i, flight] of flights.entries()) {
    const said = `${flights.join()} sent from ${flight}`;
    const arg = { flight, trip: id, picks };
    const { answer, other, shown } = await openSent(desk, arg, said);
    assert.equal(answer.flights, flights.length, said);
    assert.equal(shown - 1, flights.indexOf(flights[i]), said);
    const { trips } = other.ask("list");
    assert.equal(trips.length, 1, said);
    assert.equal(trips[0].flights.length, flights.length, said);
    if (answer.wholeAircraft) {
      const there = other.ask("trip", {
        trip: trips[0].id,
        picks: {},
        air: {},
      });
      const figures = ({ minutes, burned, taxi, left, unit }) => ({
        ...{ minutes, burned, taxi, left, unit },
      });
      assert.deepEqual(figures(there), figures(totals), said);
    }
  }
}

test("trips", async () => {
  const desk = Desk.start();
  desk.airports();
  let count = 0;
  for (const name of [...AIRCRAFT, ...ROUTES]) {
    const { list } = desk.open(name);
    for (const { id, flights } of list.trips) {
      count++;
      const totals = desk.ask("trip", { trip: id, picks: {}, air: {} });
      assert.deepEqual(
        totals.flights.map(({ flight }) => flight),
        flights,
      );
      assert.equal(
        sum(totals.flights.map((flight) => flight.minutes)),
        totals.minutes,
      );
      for (const key of ["taxi", "burned"]) {
        near(sum(totals.flights.map((one) => one[key])), totals[key], id);
      }
      await checkSentTrip(desk, { id, flights }, {}, totals);

      const [flight] = list.flights.filter((one) => one.id === flights[0]);
      for (const { id: altitude } of rowsOf(desk, flight, "altitude", {})) {
        const picks = { [flight.id]: { altitude } };
        const other = desk.ask("trip", { trip: id, picks, air: {} });
        const plan = planOf(desk, flight, { altitude });
        assert.equal(other.flights[0].minutes, plan.flown.minutes);
        const { spare, short } = plan.flown.needed;
        const { spare: before, short: until } = other.flights[0];
        assert.deepEqual([before, until], [spare, short]);
        await checkSentTrip(desk, { id, flights }, picks, other);
      }
    }
  }
  assert.ok(count > 0);
});

test("aircraft are kept, brought back, forgotten and compared", () => {
  const desk = Desk.start();
  const later = Desk.start();
  desk.airports();
  for (const name of [...FILES, ...PLANS]) {
    desk.open(name);
  }
  const { aircraft, files } = desk.ask("list");
  const plans = files.filter((file) => file.kind === "simbrief");
  const none = {
    ...{ flight: "", picks: {} },
    ...{ beside: null, levelFt: null, power: "" },
  };

  for (const { id } of aircraft) {
    for (const file of ["", ...plans.map((plan) => plan.id)]) {
      const page = desk.ask("aircraft", { aircraft: id, file, ...none });
      assert.equal(page.skydemon.id, id);
      assert.ok(page.balance.missing.length > 0 || page.balance.empty);
      assert.ok(page.simbrief?.file === file || file === "");
      assert.equal(page.beside, page.simbrief ? "simbrief" : "");
      const order = ["different", "same", "about", "unknown"];
      const states = page.rows.map((row) => order.indexOf(row.state));
      assert.deepEqual(
        states,
        states.toSorted((a, b) => a - b),
      );
    }
    // Each step it offers leads to one that has the way back.
    for (const { id: other } of aircraft) {
      const arg = { aircraft: id, file: "", ...none, beside: other };
      const page = desk.ask("aircraft", arg);
      // Beside itself it is as not picked.
      const first = page.simbrief ? "simbrief" : "";
      assert.equal(page.beside, other === id ? first : other);
      assert.equal(page.pair === null, other === id);
      const { levelFt, higherFt } = page.performance;
      if (higherFt !== null) {
        const above = desk.ask("aircraft", { ...arg, levelFt: higherFt });
        assert.equal(above.performance.levelFt, higherFt);
        assert.equal(above.performance.lowerFt, levelFt);
      }
      const more = page.pair?.higherPower;
      if (more) {
        const { pair } = desk.ask("aircraft", { ...arg, power: more });
        assert.deepEqual(
          [pair.power, pair.lowerPower],
          [more, page.pair.power],
        );
      }
    }

    const { answer: kept, bytes } = desk.call("keep", { aircraft: id });
    assert.equal(kept.aircraft.kept, "same");
    const back = later.ask("restore", { name: kept.name }, bytes);
    assert.equal(back.aircraft.id, id);
    assert.equal(back.name, kept.name);
  }
  // All at once as a backup, which another page tells and keeps.
  const mine = {
    ...{ distances: [], runways: [], rates: [], prices: [], powers: [] },
    minima: [{ ceilingFt: 2000, visibilityM: 8000 }],
  };
  const saving = { saved: 1, currency: "EUR", mine };
  const { answer: made, bytes: backup } = later.call("backup", saving);
  const other = Desk.start();
  const read = other.ask("readBackup", {}, backup);
  assert.deepEqual(read, {
    ...made,
    aircraft: made.aircraft.map((one) => ({ ...one, kept: "no" })),
  });
  assert.deepEqual(read.mine, mine);
  const { aircraft: restored } = other.ask("restoreBackup", {}, backup);
  assert.deepEqual(
    restored,
    later.ask("list").aircraft.map((one) => one.id),
  );

  for (const { id } of later.ask("list").aircraft) {
    later.ask("forget", { aircraft: id });
  }
  assert.deepEqual(later.ask("list").aircraft, []);

  for (const { id } of plans) {
    const page = desk.ask("aircraft", { aircraft: "", file: id, ...none });
    assert.equal(page.skydemon, null);
    assert.equal(page.performance, null);
    assert.equal(page.balance, null);
    assert.equal(page.simbrief.file, id);
    const { answer, bytes, problem } = desk.call("starter", { file: id });
    if (problem) {
      assert.equal(problem.code, "no-fuel-flow");
      continue;
    }
    const opened = later.open(answer.name, bytes);
    const [starter] = opened.list.aircraft;
    assert.equal(starter.simulatorOnly, true);
    // It has a cruise to plan with.
    const its = later.ask("aircraft", {
      aircraft: starter.id,
      file: "",
      ...none,
    });
    const cruise = its.rows.find(({ what }) => what === "cruise");
    assert.ok(cruise.skydemon.length > 0);
    later.ask("close", { file: opened.file.id });
  }
});

test("SimBrief is asked, and its answers are read", () => {
  const desk = Desk.start();
  const asked = desk.ask("simbriefRequest", { user: " 123456 " });
  assert.equal(new URL(asked.url).hostname, "www.simbrief.com");
  assert.equal(new URL(asked.url).searchParams.get("userid"), "123456");
  assert.equal(desk.problem("simbriefRequest", { user: "" }), "simbrief-user");

  for (const name of PLANS) {
    const { file } = desk.ask("simbriefAnswer", { status: 200 }, read(name));
    assert.equal(file.simulatorOnly, true);
    const list = desk.ask("list");
    assert.equal(list.flights.at(-1).simulatorOnly, true);
  }
  for (const [name, code] of Object.entries(REFUSED)) {
    const bytes = read(SIMBRIEF + name);
    const arg = { status: 200 };
    assert.equal(desk.problem("simbriefAnswer", arg, bytes), code, name);
    assert.equal(desk.problem("open", { name }, bytes), code, name);
  }
  const arg = { status: 503 };
  const page = new TextEncoder().encode("<html>Try later</html>");
  assert.equal(desk.problem("simbriefAnswer", arg, page), "simbrief-refused");
});

/** A made-up answer of Open-Meteo to its address: one wind everywhere. */
function forecastFor(address, from, kt) {
  const asked = new URL(address).searchParams;
  const list = (name) => asked.get(name).split(",");
  const [first, last] = ["start_hour", "end_hour"].map(
    (name) => Date.parse(`${asked.get(name)}Z`) / 1000,
  );
  const time = [];
  for (let at = first; at <= last; at += 3600) {
    time.push(at);
  }
  const units = {
    wind_speed: "kn",
    wind_direction: "°",
    temperature_2m: "°C",
    pressure_msl: "hPa",
    precipitation: "mm",
    cloud_cover: "%",
    weather_code: "wmo code",
    cape: "J/kg",
  };
  const ground = {
    temperature_2m: 15,
    pressure_msl: 1018,
    precipitation: 0,
    freezing_level_height: 3500,
    weather_code: 1,
    cape: 0,
    cloud_cover: 0,
  };
  const hourly = { time };
  const hourly_units = { time: "unixtime" };
  // With several models each value has its model's name behind its own.
  const models = list("models");
  const ends = models.length > 1 ? models.map((one) => `_${one}`) : [""];
  for (const name of list("hourly")) {
    // A level's, or that 10 m above the ground, else one of ground.
    const [, what, hPa] = /^(.*)_(?:(\d+)hPa|10m)$/.exec(name) ?? [name, name];
    const metres = 8000 * Math.log(1013 / hPa);
    const wind = { wind_speed: kt, wind_direction: from };
    const value = { ...ground, ...wind }[what] ?? metres;
    for (const end of ends) {
      hourly[name + end] = time.map(() => value);
      hourly_units[name + end] = units[what] ?? "m";
    }
  }
  const longitudes = list("longitude").map(Number);
  const all = list("latitude").map((latitude, i) => ({
    latitude: Number(latitude),
    longitude: longitudes[i],
    hourly_units,
    hourly,
  }));
  return new TextEncoder().encode(
    JSON.stringify(all.length > 1 ? all : all[0]),
  );
}

test("flights in the wind, with every pick", () => {
  const desk = Desk.start();
  desk.airports();
  for (const name of [...AIRCRAFT, ...filesIn(EXAMPLE, ".flightplan")]) {
    desk.open(name);
  }
  const { flights, trips } = desk.ask("list");
  const [flight] = flights;
  const arg = { flight: flight.id, departures: {}, now: NOW };
  const asked = desk.ask("windsRequest", arg);
  assert.equal(new URL(asked.url).origin, "https://api.open-meteo.com");
  assert.deepEqual([asked.why, asked.have], [null, null]);
  assert.deepEqual(
    Object.keys(asked.departures).toSorted(),
    trips[0].flights.toSorted(),
  );

  const read = (kt, got) =>
    desk.ask(
      "winds",
      { url: asked.url, status: 200, got },
      forecastFor(asked.url, 310, kt),
    );
  const airOf = ({ id }) =>
    Object.fromEntries(
      Object.entries(asked.departures).map(([one, departure]) => [
        one,
        { winds: id, departure },
      ]),
    );
  const fresh = read(25, NOW);
  assert.equal(fresh.places, asked.places);
  assert.equal(desk.ask("windsRequest", arg).have, fresh.id);
  const air = airOf(fresh);
  // From the north-west: with the flight there, against the one back.
  const isWith = ({ title }) => title === "EDKB-EDFE";
  assert.deepEqual(flights.map(isWith).toSorted(), [false, true]);

  for (const one of flights) {
    for (const picks of everyPick(desk, one, {}, QUESTIONS, air[one.id])) {
      const plan = planOf(desk, one, picks, air[one.id]);
      const calm = planOf(desk, one, picks);
      const said = `${one.title} ${JSON.stringify(picks)}`;
      const { minutes, trip } = calm.flown;
      assert.deepEqual(plan.still, { minutes, trip }, said);
      assert.equal(calm.still, null, said);
      const { tail, at } = plan.flown.wind;
      const isFaster = plan.flown.minutes < minutes;
      assert.equal(tail > 0, isWith(one), said);
      assert.equal(isFaster, isWith(one), said);
      assert.ok(at.length > 0 && at.length <= 40, said);
      for (const [nm, , from, kt] of at) {
        assert.ok(nm > 0 && nm < plan.flown.dist, said);
        assert.deepEqual([from, kt], [310, 25], said);
      }
      for (const { leg } of plan.points.slice(1)) {
        assert.deepEqual([leg.wind.from, leg.wind.kt], [310, 25], said);
      }
    }
  }

  // The airfields' own air takes the place of the half degree's.
  const airsNow = () =>
    planOf(desk, flight, {}, air[flight.id]).fields.map((field) => field.air);
  assert.deepEqual(
    airsNow().map(({ model, near, wind }) => [model, near, wind.gustKt]),
    airsNow().map(() => ["GFS", false, null]),
  );
  desk.ask(
    "fieldWinds",
    { winds: fresh.id, url: asked.fieldsUrl, status: 200 },
    forecastFor(asked.fieldsUrl, 280, 12),
  );
  for (const { model, near, wind } of airsNow()) {
    assert.deepEqual([model, near], ["ICON-D2", true]);
    assert.deepEqual([wind.from, wind.kt], [280, 12]);
  }

  // Each departure is counted as the plan is then, and moves the whole trip.
  const around = {
    ...{ flight: flight.id, picks: {}, fields: null, goingOnKg: null },
    ...{ air: air[flight.id], departures: {}, now: NOW },
  };
  const hours = desk.ask("hours", around);
  assert.ok(hours.choices.length >= 4);
  for (const { id, minutes, trip } of hours.choices) {
    const departures = hours.departures[id];
    const then = { ...air[flight.id], departure: Number(id) };
    const { flown } = planOf(desk, flight, {}, then);
    assert.deepEqual([minutes, trip], [flown.minutes, flown.trip], id);
    assert.equal(departures[flight.id], Number(id));
    assert.deepEqual(
      Object.keys(departures).toSorted(),
      trips[0].flights.toSorted(),
    );
  }

  const trip = { trip: trips[0].id, picks: {} };
  const both = desk.ask("trip", { ...trip, air });
  assert.equal(both.wind, true);
  assert.equal(
    both.minutes,
    sum(flights.map((one) => planOf(desk, one, {}, air[one.id]).flown.minutes)),
  );
  assert.equal(desk.ask("trip", { ...trip, air: {} }).wind, false);

  // Against a storm no way is made: nothing is counted, and that is said. Not
  // faster than the aircraft flies where the last leg turns across it.
  const storm = airOf(read(80, NOW + 1));
  for (const one of flights) {
    const [question] = one.questions;
    const { choices } = desk.ask("choices", {
      flight: one.id,
      question,
      picks: {},
      air: storm[one.id],
    });
    for (const row of choices) {
      const isAgainst = !isWith(one);
      assert.equal(row.limit === "wind", isAgainst, row.name);
      assert.equal(row.minutes === null, isAgainst, row.name);
      assert.equal(row.path.length === 0, isAgainst, row.name);
    }
  }
  assert.equal(desk.ask("trip", { ...trip, air: storm }).minutes, null);
});

test("the METARs and TAFs of a flight's airfields, or of those beside them", () => {
  const desk = Desk.start();
  desk.airports();
  for (const name of [AIRCRAFT[0], `${EXAMPLE}EDKB-EDFE.flightplan`]) {
    desk.open(name);
  }
  const [flight] = desk.ask("list").flights;
  const arg = { flight: flight.id, departures: {}, now: NOW };
  const { url, departures } = desk.ask("windsRequest", arg);
  assert.deepEqual(planOf(desk, flight, {}).asks, []);
  const { id } = desk.ask(
    "winds",
    { url, status: 200, got: NOW },
    forecastFor(url, 270, 12),
  );
  const air = { winds: id, departure: departures[flight.id] };
  const plan = () => planOf(desk, flight, {}, air);
  const before = plan();
  const sent = {
    "metar EDDK": "EDDK 201220Z 29006KT 9999 FEW042 15/08 Q1018",
    "taf EDDK": "TAF EDDK 201100Z 2012/2118 28007KT CAVOK",
    "taf EDFE":
      "TAF EDFE 201100Z 2012/2118 19014G25KT CAVOK TEMPO 2014/2018 TS",
    // EDFE has its own: this is for EDDF as an alternate nearby.
    "taf EDDF": "TAF EDDF 201100Z 2012/2118 28007KT 9999 BKN009",
  };
  let asked = 0;
  for (let { asks } = before; asks.length > 0; { asks } = plan()) {
    for (const { kind, station, url } of asks) {
      assert.equal(url, `https://metars.eu/api/${kind}s/${station}`);
      const rawText = sent[`${kind} ${station}`];
      const { kept } = desk.ask(
        "report",
        { kind, station, status: rawText ? 200 : 404, got: NOW },
        new TextEncoder().encode(JSON.stringify([{ station, rawText }])),
      );
      assert.equal(kept !== "", rawText !== undefined, station);
      asked++;
    }
  }
  assert.equal(asked, 7);
  const [from, to] = plan().fields;
  assert.deepEqual(
    [from.metar.station, from.metar.nm, from.taf.station],
    ["EDDK", 6, "EDDK"],
  );
  assert.deepEqual([to.taf.nm, to.taf.sent.length], [null, 2]);
  assert.equal(to.counted[0].by, "TAF EDFE");
  assert.ok(to.worse.clear);
  // All but the airfields is as before.
  const after = plan();
  for (const name of Object.keys(before)) {
    if (!["fields", "asks", "notes", "nearby"].includes(name)) {
      assert.deepEqual(after[name], before[name], name);
    }
  }
  const weather = ({ nearby: [{ airfield, weather }] }) => [
    airfield.id,
    weather.taf?.station,
    weather.sky.state,
  ];
  assert.deepEqual(weather(before), ["EDDF", undefined, "unknown"]);
  assert.deepEqual(weather(after), ["EDDF", "EDDF", "look"]);
  assert.equal(
    desk.problem(
      "report",
      { kind: "taf", station: "EDDK", status: 500, got: NOW },
      new Uint8Array(),
    ),
    "report-answer",
  );
});

test("the pilot's own distances and runways", () => {
  const desk = Desk.start();
  desk.airports();
  for (const name of [AIRCRAFT[0], filesIn(EXAMPLE, ".flightplan")[0]]) {
    desk.open(name);
  }
  const [flight] = desk.ask("list").flights;
  const book = planOf(desk, flight, {});
  const [{ code, sums }] = book.fields;
  const [{ name }] = sums.ends;
  assert.deepEqual([sums.why, sums.ends[0].own], ["longest", false]);
  assert.ok(book.known.book.takeoffM > 0);

  const craft = flight.routes[0].aircraft;
  const own = { name: craft.name, registration: craft.registration };
  const mine = {
    distances: [
      // As a page without a limit for the crosswind has kept it.
      { ...own, takeoffM: 700, landingM: 0 },
      { ...own, name: "Another", takeoffM: 10, landingM: 0 },
    ],
    runways: [
      { code, name, lengthM: 400, surface: "grass" },
      { code: "EDXX", name: "north", lengthM: 400, surface: "" },
    ],
    rates: [],
    prices: [],
    powers: [],
    minima: [],
  };
  desk.ask("mine", mine);
  const plan = planOf(desk, flight, {});
  assert.deepEqual(plan.known.own, { takeoffM: 700, landingM: 0 });
  assert.equal(plan.crossLimitKt, 0);
  const [{ sums: at }] = plan.fields;
  assert.deepEqual(
    [at.why, at.ends[0].own, at.ends[0].lengthM, at.ends[0].verdict],
    ["own", true, 400, "short"],
  );
  assert.ok(plan.notes.some(({ code, check }) => code === "runway" && check));

  // What is picked is taken before it.
  const fields = {
    from: { end: name, state: "wet" },
    to: null,
    alternate: null,
  };
  const arg = { flight: flight.id, picks: {}, fields, air: null, now: NOW };
  const [picked] = desk.ask("plan", arg).fields;
  assert.equal(picked.sums.why, "picked");
  assert.match(picked.sums.ends[0].about, /wet/);

  desk.ask("mine", {
    ...{
      distances: [],
      runways: [],
      rates: [],
      prices: [],
      powers: [],
      minima: [],
    },
  });
  assert.deepEqual(planOf(desk, flight, {}), book);
});

test("what a flight costs, by SkyDemon's rate and by the pilot's own", () => {
  const desk = Desk.start();
  desk.airports();
  for (const name of [AIRCRAFT[0], ...filesIn(EXAMPLE, ".flightplan")]) {
    desk.open(name);
  }
  const { flights, trips } = desk.ask("list");
  const [flight] = flights;
  const costs = () => {
    const { flown, planned, rate } = planOf(desk, flight, {});
    const { cost } = desk.ask("trip", {
      trip: trips[0].id,
      picks: {},
      air: {},
    });
    return { flown, planned, rate, trip: cost };
  };
  const before = costs();
  const { flown, rate } = before;
  assert.equal(flown.cost, (rate.hourly * flown.minutes) / 60);
  assert.equal(before.planned.cost, flown.cost);
  assert.ok(before.trip > flown.cost);
  assert.deepEqual([rate.own, rate.withFuel], [false, true]);

  const { name, registration } = flight.routes[0].aircraft;
  const mine = {
    distances: [],
    runways: [],
    rates: [{ name, registration, hourly: 120, withFuel: false }],
    prices: [],
    powers: [],
    minima: [],
  };
  desk.ask("mine", mine);
  assert.deepEqual([costs().flown.cost, costs().trip], [null, null]);
  desk.ask("mine", {
    ...mine,
    prices: [{ fuel: rate.fuel, price: 2, per: "L" }],
  });
  const { fuel } = planOf(desk, flight, {});
  const own = costs();
  const wanted = 2 * flown.minutes + 2 * (flown.trip + fuel.taxi);
  assert.ok(Math.abs(own.flown.cost - wanted) < 0.006, own.flown.cost);
  assert.deepEqual([own.rate.own, own.rate.skydemon], [true, rate.hourly]);
});

test("every call says what is wrong with it", () => {
  const desk = Desk.start();
  const text = (s) => new TextEncoder().encode(s);
  const now = NOW;
  const flight = { flight: "t1", picks: {}, air: null };
  desk.open(ROUTES[0]);
  const known = desk.ask("list").flights[0].id;
  const asked = { flight: known, departures: {}, now };
  const { url } = desk.ask("windsRequest", asked);
  const gone = { winds: "w1", departure: now };
  for (const [name, arg, bytes, code] of [
    ["open", { name: "a" }, new Uint8Array(0), "empty"],
    ["open", { name: "a" }, text("%PDF-1.7"), "not-skydemon"],
    ["open", { name: "a" }, read(ROUTES[0]).slice(0, 700), "damaged"],
    ["restore", { name: "a" }, read(ROUTES[0]), "not-skydemon"],
    ["readBackup", {}, read(ROUTES[0]), "not-skydemon"],
    ["restoreBackup", {}, read(ROUTES[0]), "not-skydemon"],
    ["airports", {}, text("nothing"), "damaged"],
    ["towns", {}, text("nothing"), "damaged"],
    ["towns", {}, TOWNS.subarray(0, -20), "damaged"],
    ["terrain", {}, text("nothing"), "damaged"],
    ["airspace", {}, text("nothing"), "damaged"],
    ["peaks", {}, text("nothing"), "damaged"],
    ["close", { file: "f1" }, undefined, "gone"],
    ["keep", { aircraft: "a1" }, undefined, "gone"],
    ["forget", { aircraft: "a1" }, undefined, "gone"],
    ["skydemon", { ...flight, now }, undefined, "gone"],
    ["send", { flight: "t1", trip: "", picks: {} }, undefined, "gone"],
    ["send", { flight: "t1", trip: "j1", picks: {} }, undefined, "gone"],
    [
      "wayBack",
      { flight: "t1", picks: {}, departure: null },
      undefined,
      "gone",
    ],
    ["paste", { ...LINE, aircraft: "a1" }, undefined, "gone"],
    ["sketch", { flight: "t1", picks: {}, points: [] }, undefined, "gone"],
    ["reroute", { flight: "t1", picks: {}, points: [] }, undefined, "gone"],
    ["plan", { ...flight, now }, undefined, "gone"],
    ["choices", { ...flight, question: "power" }, undefined, "gone"],
    [
      "hours",
      { ...flight, fields: null, goingOnKg: null, air: gone, now },
      undefined,
      "gone",
    ],
    ["ground", { flight: "t1", picks: {} }, undefined, "gone"],
    ["map", { flight: "t1", aspect: 2, times: 1 }, undefined, "gone"],
    ["notamWay", { flight: "t1", picks: {} }, undefined, "gone"],
    ["notamSpaces", { ...flight, areas: [] }, undefined, "gone"],
    ["drawnAir", { ...flight, minutes: 60 }, undefined, "gone"],
    ["trip", { trip: "j1", picks: {}, air: {} }, undefined, "gone"],
    ["simbriefLink", { ...flight, now }, undefined, "gone"],
    ["flightPlan", { ...flight, now }, undefined, "gone"],
    ["chartsRoute", { flight: "t1", picks: {} }, undefined, "gone"],
    ["shortRoute", { flight: "t1", picks: {} }, undefined, "gone"],
    [
      "plan",
      { flight: known, picks: {}, air: gone, now },
      undefined,
      "wind-gone",
    ],
    ["windsRequest", { ...asked, flight: "t1" }, undefined, "gone"],
    ["winds", { url, status: 429, got: now }, text("{}"), "wind-limit"],
    ["winds", { url, status: 400, got: now }, text("<p>"), "wind-refused"],
    ["winds", { url, status: 200, got: now }, text("[]"), "wind-answer"],
    ["winds", { url: "", status: 200, got: now }, text("[]"), "bad-call"],
    [
      "fieldWinds",
      { winds: "w1", url: "", status: 200 },
      text("[]"),
      "wind-gone",
    ],
    [
      "aircraft",
      {
        ...{ aircraft: "", file: "", flight: "", picks: {} },
        ...{ beside: null, levelFt: null, power: "" },
      },
      undefined,
      "gone",
    ],
    ["starter", { file: "f1" }, undefined, "gone"],
    ["list", { all: true }, undefined, "bad-call"],
    ["fly", {}, undefined, "bad-call"],
  ]) {
    assert.equal(desk.problem(name, arg, bytes), code, name);
  }
  assert.equal(desk.ask("version").version, VERSION);
});

test("two airfields alone are the direct line between them", () => {
  const desk = Desk.start();
  // Without the airports there is none.
  assert.deepEqual(desk.ask("routeText", LINE).points, []);
  desk.airports();
  AIRCRAFT.forEach((name) => desk.open(name));

  const { aircraft } = desk.ask("list");
  for (const { id, registration } of aircraft) {
    const arg = { ...LINE, aircraft: id };
    const { answer: made, bytes } = desk.call("paste", arg);
    assert.equal(made.name, "EDKB-EDFE direct.flightplan");
    const { file, list } = desk.open(made.name, bytes);
    const [flight] = list.flights;
    const [route] = flight.routes;
    assert.equal(route.direct, true);
    assert.equal(route.aircraft.registration, registration);
    const { flown, notes } = planOf(desk, flight, {});
    assert.ok(notes.some(({ code, check }) => code === "direct" && check));
    checkBack(desk, flight, { picks: {} }, flown.dist);
    checkLink(desk, flight, {});
    desk.ask("close", { file: file.id });
  }
  const [{ id }] = aircraft;
  for (const text of ["EDXX EDFE", "EDFE EDFE"]) {
    assert.equal(desk.problem("paste", { text, aircraft: id }), "bad-call");
  }
});

test("a pasted route is a flight by the points that are known", () => {
  const desk = Desk.start();
  desk.airports();
  AIRCRAFT.forEach((name) => desk.open(name));
  const text = "EDKB DCT 503338N0071029E N0110A045 KUMIK SGB Z850 EDFE";
  const read = desk.ask("routeText", { text });
  assert.deepEqual([read.whole, read.unknown], [true, ["KUMIK", "Z850"]]);
  const ids = read.points.map(({ id }) => id);
  assert.deepEqual(ids, ["EDKB", "503338N0071029E", "SGB", "EDFE"]);

  // While it is typed each word is suggested as what it may become.
  const typed = { before: "EDKB DCT SG", after: " EDFE", country: "DE" };
  const [first] = desk.ask("suggest", typed).found;
  assert.deepEqual([first.before, first.point.id], ["EDKB DCT SGB", "SGB"]);
  assert.equal(first.point.nm, 31);

  const [{ id: aircraft }] = desk.ask("list").aircraft;
  const { answer: made, bytes } = desk.call("paste", { text, aircraft });
  assert.equal(made.name, "EDKB-EDFE pasted.flightplan");
  const { list } = desk.open(made.name, bytes);
  const [flight] = list.flights;
  assert.equal(flight.routes[0].pasted, true);
  const { flown, notes } = planOf(desk, flight, {});
  assert.deepEqual(flown.levels, [4500, 4500, 4500]);
  near(flown.dist, read.nm, "its way");
  assert.ok(notes.some(({ code, check }) => code === "direct" && check));
  checkBack(desk, flight, { picks: {} }, flown.dist);
  const wrong = { text: "QQQQ EDFE", aircraft };
  assert.equal(desk.problem("paste", wrong), "bad-call");
});

test("airfields to fly to in the weather of then", () => {
  const desk = Desk.start();
  desk.airports();
  AIRCRAFT.forEach((name) => desk.open(name));
  const [{ id: aircraft }] = desk.ask("list").aircraft;
  const search = {
    ...{ from: "EDKB", aircraft, ready: "" },
    ...{ departure: NOW + 36e5, back: NOW + 5 * 36e5, minutes: 60, now: NOW },
  };
  const asked = desk.ask("destinationsRequest", search);
  assert.equal(asked.why, null);
  const [fields, way] = [asked.fieldsUrl, asked.wayUrl].map((url) =>
    forecastFor(url, 310, 20),
  );
  const answers = new Uint8Array([...fields, ...way]);
  const arg = {
    ...{ search, fieldsStatus: 200, fieldsSize: fields.length, wayStatus: 200 },
  };
  const all = desk.ask("destinations", arg, answers);
  const { home, back, backLast, found, wind } = all;
  const lands = found.map((one) => search.back + one.back.minutes * 60_000);
  assert.deepEqual(
    [home.at, back.at, backLast],
    [search.departure, Math.min(...lands), Math.max(...lands)],
  );
  assert.equal(wind, true);
  const [first] = found;
  assert.equal(first.place.airfield.id, "EDFE");
  assert.ok(first.minutes < first.back.minutes, "with the wind, then into it");

  // It is the direct line that is made of it.
  const line = { text: "EDKB EDFE", aircraft, ready: "" };
  const { answer: made, bytes } = desk.call("paste", line);
  const { list } = desk.open(made.name, bytes);
  const still = desk.ask("destinations", { ...arg, wayStatus: 0 }, answers);
  const { flown } = planOf(desk, list.flights[0], {});
  const { nm, minutes } = still.found[0];
  assert.deepEqual([nm, minutes], [flown.dist, flown.minutes]);

  assert.equal(
    desk.ask("destinationsRequest", { ...search, from: "QQQQ" }).why,
    "from",
  );
  for (const [name, more, code] of [
    ["destinationsRequest", { ...search, minutes: 5 }, "bad-call"],
    ["destinations", { ...arg, fieldsStatus: 429 }, "wind-limit"],
  ]) {
    assert.equal(desk.problem(name, more, answers), code);
  }
});

test("a changed route is another one of its flight", () => {
  const desk = Desk.start();
  desk.airports();
  const { list } = desk.open(ROUTES[0]);
  const [flight] = list.flights;
  const arg = { flight: flight.id, picks: {} };
  const own = desk.ask("sketch", { ...arg, points: [] });
  assert.equal(own.same, true);

  const text = "503338N0071029E";
  // At a place on the map it is what is there.
  const { lat, lon, id } = own.points[own.points.length - 1];
  const beside = { lat: lat + 0.01, lon, nm: 1 };
  assert.equal(desk.ask("pointAt", beside).id, id);
  assert.equal(desk.ask("pointAt", { ...beside, nm: 0.1 }).coded, false);
  const { found } = desk.ask("find", { text, points: own.points });
  const [{ point, at, moreNm }] = found;
  const points = own.points.toSpliced(at, 0, point);
  const sketch = desk.ask("sketch", { ...arg, points });
  assert.equal(sketch.same, false);
  near(sketch.nm, own.nm + moreNm, "its way");

  const { answer: made, bytes } = desk.call("reroute", { ...arg, points });
  assert.match(made.name, / changed\.flightplan$/);
  const { file, list: both } = desk.open(made.name, bytes);
  assert.equal(both.flights.length, list.flights.length);
  const { id: route, changed } = both.flights[0].routes.find(
    (one) => one.file === file.id,
  );
  assert.equal(changed, true);
  const { flown } = planOf(desk, both.flights[0], { route });
  near(flown.dist, sketch.nm, "its way once opened");
  assert.equal(flown.points.length, points.length);
});

// What is read by calls as deep would throw, as the stack of a browser is
// small, and end the Go program.
test("nothing nested is too deep for it", () => {
  const desk = Desk.start();
  const deep = 15_000;
  const list = "[".repeat(deep) + "]".repeat(deep);
  const { planner } = desk;
  const { error } = JSON.parse(planner.call("version", `{"a":${list}}`).json);
  assert.equal(error.code, "bad-call");

  const xml = (name) => `<${name}>`.repeat(deep) + `</${name}>`.repeat(deep);
  for (const [text, code] of [
    [`{"fetch":{"status":"Success"},"general":${list}}`, "simbrief-answer"],
    [xml("OFP"), "simbrief-answer"],
    [`<Aircraft Name="A">${xml("LoadingPoints")}</Aircraft>`, undefined],
    [
      `<DivelementsFlightPlanner>${xml("PrimaryRoute")}</DivelementsFlightPlanner>`,
      "no-route",
    ],
    [xml("DivelementsFlightPlanner"), "no-route"],
  ]) {
    const bytes = new TextEncoder().encode(text);
    const { problem } = desk.call("open", { name: "a" }, bytes);
    assert.equal(problem?.code, code, text.slice(0, 80));
  }
  assert.equal(desk.ask("version").version, VERSION);
});

test("no call is left out", (t) => {
  assert.deepEqual(
    contract.calls.filter((name) => !times.has(name)),
    [],
  );
  for (const [name, ms] of times) {
    const sorted = ms.toSorted((a, b) => a - b);
    const [half, most] = [sorted[ms.length >> 1], sorted.at(-1)];
    const often = ms.length > 1 ? `, ${half.toFixed(1)} ms mostly` : "";
    t.diagnostic(
      `${name}: ${ms.length}${often}, ${most.toFixed(1)} ms at most`,
    );
  }
});
