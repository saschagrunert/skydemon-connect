/**
 * Made-up flights for the tests of the drawing, as the page gives them to
 * web/draw.js, see DrawnFlight. A small model flies them, in place of
 * internal/webplan, whose sums have tests of their own: here it only has
 * to fit together, for all picks at once.
 */

/** The altitudes a table of cruise speeds has. */
const thousands = (first, step) =>
  Array.from({ length: 16 }, (_, i) => first + i * step);

/**
 * The aircraft: the climb's rate falls from the first to the second one at
 * the altitude of the third, ft/min and ft. Speeds are kt, burns litres an
 * hour; a cruise is its burn and its speeds at 1,000 ft, 2,000 ft and on.
 * One with a ceiling, ft, climbs no higher, and one without usable, null,
 * is one nobody knows the fuel of.
 */
export const AIRCRAFT = {
  "D-EXXX": {
    type: "Diamond DA40D",
    code: "DA40",
    usable: 71,
    takeoffKg: 1057,
    maxKg: 1150,
    climb: { rate: [560, 109, 16400], kt: 73, burn: 29.1 },
    descent: { rate: 700, kt: 115, burn: 13.6 },
    cruise: {
      "55 %": [
        13.8,
        [
          107, 108, 108, 109, 110, 111, 112, 113, 114, 114, 115, 116, 117, 118,
          119, 119,
        ],
      ],
      "65 %": [
        16.7,
        [
          111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124,
          124, 125,
        ],
      ],
      "75 %": [
        19.7,
        [
          119, 120, 121, 122, 124, 125, 126, 127, 128, 129, 129, 130, 130, 131,
          132, 133,
        ],
      ],
    },
  },
  "D-EYYY": {
    type: "Cessna 172",
    code: "C172",
    usable: 110,
    takeoffKg: 1030,
    maxKg: 1111,
    climb: { rate: [720, 100, 14000], kt: 74, burn: 42 },
    descent: { rate: 500, kt: 110, burn: 22 },
    cruise: {
      "55 %": [25, thousands(99, 0.8)],
      "65 %": [29, thousands(106, 1)],
      "75 %": [33.5, thousands(113, 1.2)],
    },
  },
  "D-EZZZ": {
    type: "Piper PA-28",
    code: "P28A",
    usable: 136,
    takeoffKg: 1010,
    maxKg: 1157,
    climb: { rate: [660, 90, 14000], kt: 76, burn: 44 },
    descent: { rate: 500, kt: 115, burn: 23 },
    cruise: {
      "55 %": [27, thousands(103, 0.8)],
      "65 %": [31, thousands(110, 1)],
      "75 %": [36, thousands(117, 1.2)],
    },
  },
};

/** Litres, or what weighs as much, in one of a unit. */
const PER_UNIT = { L: 1, USG: 3.785, IG: 4.546, kg: 1.39, lb: 0.63 };
const TAIL = { L: "L", USG: "gal", IG: "imp gal", kg: "kg", lb: "lb" };

const KINDS = {
  A: "Aerodrome",
  R: "Reporting point",
  V: "Radio aid",
  W: "Waypoint",
  T: "Town",
};

const number = (value) => value.toLocaleString("en-US");
const tenth = (value) => Number(value.toFixed(1));
const last = (list) => list[list.length - 1];

/** What the Go part calls a point nobody knows a name of. */
const NAMELESS = /^(Start|End|\d+)$/;

/**
 * The points of a way, e.g. "EDKB:A:0 ECHO:R:7": each its name, the letter
 * of its kind and the NM from the one before. "=3" is a point whose name is
 * a number.
 */
function pointsOf(way) {
  let nm = 0;
  return way.split(" ").map((point) => {
    const [id, kind, leg] = point.split(":");
    nm += Number(leg);
    return {
      id: id.replace("=", ""),
      coded: !NAMELESS.test(id),
      kind: KINDS[kind],
      nm: tenth(nm),
      leg: Number(leg),
    };
  });
}

/** An aircraft's cruise speed at an altitude. */
function speedAt(aircraft, power, ft) {
  const speeds = aircraft.cruise[power][1];
  const at = Math.min(Math.max(ft / 1000 - 1, 0), speeds.length - 1);
  const below = Math.floor(at);
  const next = speeds[below + 1] ?? speeds[below];
  return speeds[below] + (next - speeds[below]) * (at - below);
}

/**
 * The way from one altitude to another, [NM, ft, min, L] every 10 ft. An
 * aircraft without figures for it is there at once, as in webplan.
 */
function slope(aircraft, from, to) {
  const up = to > from;
  const figures = up ? aircraft.climb : aircraft.descent;
  if (!figures) {
    return [0, 1].map((at) => [0, at ? to : from, 0, 0]);
  }
  const { rate, kt, burn } = figures;
  const places = [[0, from, 0, 0]];
  let [nm, ft, min] = [0, from, 0];
  while (up ? ft < to : ft > to) {
    const step = Math.min(10, Math.abs(to - ft));
    const feet = up ? rate[0] + ((rate[1] - rate[0]) * ft) / rate[2] : rate;
    min += step / feet;
    nm += ((kt * (1 + (0.02 * ft) / 1000)) / 60) * (step / feet);
    ft += up ? step : -step;
    places.push([nm, ft, min, (min / 60) * burn]);
  }
  return places;
}

/**
 * Flies a way at the altitudes of its legs, down to 1,000 ft above the last
 * field, as webplan does: each climb and descent begins at a point, and the
 * last descent as late as it may.
 */
function fly(aircraft, power, points, elev, planned) {
  const levels = planned.map((ft) => Math.min(ft, aircraft.ceiling ?? ft));
  const { dist, final } = { dist: last(points).nm, final: elev[1] + 1000 };
  const burn = aircraft.cruise[power][0];
  const path = [[0, elev[0], 0, 0, "climb"]];
  const down = (ft) =>
    ft > final ? slope(aircraft, ft, final) : [[0, ft, 0, 0]];
  const needs = new Map();
  const toLand = (ft) => {
    if (!needs.has(ft)) {
      needs.set(ft, last(down(ft))[0]);
    }
    return needs.get(ft);
  };
  // Adds a climb or a descent as far as limit, and says whether it is time
  // to go down to the field.
  const add = (places, phase, limit) => {
    const [nm0, , min0, burned0] = last(path);
    for (const [nm, ft, min, burned] of places.slice(1)) {
      if (nm0 + nm > dist - toLand(ft) + 1e-9) {
        return true;
      }
      if (nm0 + nm > limit) {
        return false;
      }
      path.push([nm0 + nm, ft, min0 + min, burned0 + burned, phase]);
    }
    return false;
  };

  let climbEnd = null;
  for (let i = 0; i < levels.length; i++) {
    const [level, end] = [levels[i], points[i + 1].nm];
    const now = last(path)[1];
    if (now !== level) {
      const phase = level > now ? "climb" : "descent";
      if (add(slope(aircraft, Math.round(now), level), phase, end)) {
        break;
      }
    }
    const [nm, ft, min, burned] = last(path);
    if (ft === level) {
      climbEnd ??= { min: Math.round(min) };
    }
    const stop = Math.min(end, dist - toLand(ft));
    if (ft === level && stop > nm) {
      const steps = Math.max(1, Math.trunc(stop - nm));
      const hours = (stop - nm) / speedAt(aircraft, power, ft);
      for (let k = 1; k <= steps; k++) {
        const share = k / steps;
        path.push([
          nm + (stop - nm) * share,
          ft,
          min + hours * 60 * share,
          burned + hours * burn * share,
          "cruise",
        ]);
      }
    }
    if (stop < end) {
      break;
    }
  }

  let start = path.length - 1;
  while (start > 0 && path[start][4] === "descent") {
    start--;
  }
  const [toGo, begins] = [dist - path[start][0], path[start][2]];
  const from = last(path);
  for (const [nm, ft, min, burned] of down(Math.round(from[1])).slice(1)) {
    path.push([from[0] + nm, ft, from[2] + min, from[3] + burned, "descent"]);
  }
  last(path)[0] = dist;
  return {
    path: thinned(path),
    top: Math.round(Math.max(...path.map((place) => place[1]))),
    climbEnd,
    descent: { min: Math.round(begins), toGo: tenth(toGo) },
    burns: {
      climb: aircraft.climb?.burn ?? 0,
      cruise: burn,
      descent: aircraft.descent?.burn ?? 0,
    },
  };
}

/** A path with a place every half NM, and wherever its phase changes. */
function thinned(path) {
  const kept = [path[0]];
  path.slice(1).forEach((place, i) => {
    const next = path[i + 2];
    const [before, , , , phase] = place;
    if (
      !next ||
      phase !== next[4] ||
      (place[1] !== next[1] && place[1] === last(kept)[1]) ||
      before - last(kept)[0] >= 0.5
    ) {
      kept.push(place);
    }
  });
  return kept;
}

/** Slower over the ground than this, kt, a flight gets nowhere. */
const SLOWEST = 20;

/**
 * The points of a way with the track of each leg, and in a wind that of the
 * leg to it, which blows a little across.
 */
const withLegs = (way, levels, wind) =>
  way.map((point, i) => {
    if (i === 0) {
      return { ...point, track: null, wind: null };
    }
    const track = 100 + 20 * (i % 4);
    const tail = wind?.(levels[i - 1], (way[i - 1].nm + point.nm) / 2) ?? null;
    const from = (track + (tail < 0 ? 330 : 150) + 40 * (i % 3)) % 360 || 360;
    const kt = Math.round(Math.abs(tail) * 1.2);
    return { ...point, track, wind: wind && { tail, from, kt } };
  });

/** The wind at the ground of both airfields, the first one's with gusts. */
const GROUND = [
  { from: 280, kt: 12, gustKt: 20 },
  { from: 303, kt: 9, gustKt: null },
];

/**
 * A flight as flown in a wind over the same places: each step of its path
 * takes as long as that leaves it. null where that gets it nowhere.
 */
function inWind({ path, climbEnd, descent, ...flight }, wind) {
  const at = [];
  let [min, burned] = [0, 0];
  const blown = [[...path[0]]];
  for (let i = 1; i < path.length; i++) {
    const [nm, ft, , , phase] = path[i];
    const [before, , min0, burned0] = path[i - 1];
    const still = path[i][2] - min0;
    const flown = nm - before;
    let share = 1;
    if (flown > 0 && still > 0) {
      const kt = (flown / still) * 60;
      const tail = wind(ft, nm);
      if (kt + tail < SLOWEST) {
        return null;
      }
      share = kt / (kt + tail);
      if (phase === "cruise" && (at.length === 0 || nm - last(at)[0] >= 10)) {
        at.push([nm, tail, tail < 0 ? 130 : 310, Math.abs(tail)]);
      }
    }
    min += still * share;
    burned += (path[i][3] - burned0) * share;
    blown.push([nm, ft, min, burned, phase]);
  }
  const minuteAt = (still) =>
    Math.round(
      (blown[path.findIndex((place) => place[2] >= still - 0.5)] ??
        last(blown))[2],
    );
  const tails = at.map(([, tail]) => tail);
  return {
    ...flight,
    path: blown,
    climbEnd: climbEnd && { min: minuteAt(climbEnd.min) },
    descent: { ...descent, min: minuteAt(descent.min) },
    wind: {
      tail:
        tails.length > 0
          ? Math.round(tails.reduce((a, b) => a + b, 0) / tails.length)
          : null,
      at,
    },
  };
}

const clock = (minutes) =>
  minutes < 100
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

/**
 * A flight of a few words, each of them left out as in the first of
 * FLIGHTS:
 *
 *   routes    its routes by name, the planned one first: its points, see
 *             pointsOf, and its altitude, or one for each leg, each in feet
 *             or, as a text, a flight level, e.g. "FL65"
 *   elev      the elevations of the two fields
 *   levels    the altitudes to choose from, but for a route in steps
 *   aircraft  the names of those of AIRCRAFT, the planned one first
 *   hangar    more aircraft by name, as in AIRCRAFT
 *   loads     what those of each route, in their order, have otherwise of an
 *             aircraft, e.g. its takeoffKg, or what isn't counted, uncounted
 *   usable    the planned one's usable fuel, L
 *   keeps     what it needs beyond the trip, with its reserves, L, none for
 *             what nobody knows, see Choice.needed
 *   unit, fuelUnit, known, title    as of Flight
 *   wind      how many kt a wind helps at an altitude and after so many NM,
 *             below 0 for one against the flight, none for still air
 *   rates     what an hour of an aircraft costs, by its name, none for one
 *             without a rate
 *   currency  as of DrawnFlight
 *   hills     the ground along any of its routes, none for one nobody knows:
 *             after how much of the way it is how high, ft
 *   air       the night, the clouds and 0 °C on any of its routes, as webplan
 *             has them, but by how much of the way instead of NM, null for
 *             none
 *   airspace  what any of its routes leads through: each a kind, from and to how
 *             much of the way it is, and its limits, ft
 *   qnh       the pressure, hPa, that puts flight levels at other heights, none
 *             where nobody knows it
 *   weather   by an altitude, ft, the weather there: each a kind and the parts
 *             of the way it is in, from and to how much of it
 *   ceilings  what is DrawnFlight.ceilings
 *   lent      true where the aircraft is another than the route's own, so
 *             that none is the planned one, and nothing is as planned
 */
export function flightOf({
  routes,
  title = "EDKB-EDFE",
  elev = [197, 384],
  levels: offered = [2500, 3500, 4500, 5500, 6500, 7500],
  aircraft = ["D-EXXX"],
  hangar = {},
  loads = [],
  usable = null,
  keeps = null,
  unit = "ft",
  fuelUnit = "L",
  known = true,
  wind = null,
  rates = {},
  currency = "",
  lent = false,
  hills = [],
  air = null,
  airspace = [],
  ceilings = [null, null],
  qnh = null,
  weather = () => [],
}) {
  const all = { ...AIRCRAFT, ...hangar };
  const planned = {
    altitude: "planned",
    power: "65 %",
    route: Object.keys(routes)[0],
    aircraft: aircraft[0],
  };
  const altitude = (ft, of) =>
    of === "FL" ? `FL${ft / 100}` : `${number(ft)} ft`;
  // Flight levels to pick start at 5,000 ft, as webplan has them.
  const pickedUnit = (ft, was = unit) =>
    was === "FL" && ft >= 5000 ? "FL" : "ft";
  const ownLevels = (route) =>
    [routes[route][1]]
      .flat()
      .map((one) =>
        typeof one === "string"
          ? { ft: Number(one.slice(2)) * 100, unit: "FL" }
          : { ft: one, unit },
      );
  const isStepped = (route) =>
    new Set(ownLevels(route).map(({ ft }) => ft)).size > 1;
  // What the steps of any route are moved from, as webplan has it.
  const from = Math.max(...ownLevels(planned.route).map(({ ft }) => ft));
  const fuel = (litres) => tenth(litres / PER_UNIT[fuelUnit]);
  const said = (value) => `${value.toFixed(1)} ${TAIL[fuelUnit]}`;
  const points = Object.fromEntries(
    Object.entries(routes).map(([name, [way]]) => [name, pointsOf(way)]),
  );
  const made = new Map();
  const grounds = {};

  /** The flight of a pick for each question, the same one each time. */
  function flown(picks) {
    const ft = Number(picks.altitude);
    let legs = ownLevels(picks.route);
    if (picks.altitude !== "planned") {
      legs = isStepped(picks.route)
        ? legs.map((leg) => {
            const moved = leg.ft + ft - from;
            return { ft: moved, unit: pickedUnit(moved, leg.unit) };
          })
        : [{ ft, unit: pickedUnit(ft) }];
    }
    const key = JSON.stringify([legs, ...Object.values(picks).slice(1)]);
    if (!made.has(key)) {
      made.set(key, make(picks, legs));
    }
    return made.get(key);
  }

  /** The flight of picks, at an altitude for each leg, or one for all. */
  function make(picks, altitudes) {
    const way = points[picks.route];
    const legs = way.slice(1).map((_, i) => altitudes[i] ?? altitudes[0]);
    const levels = legs.map(({ ft }) => ft);
    const levelUnits = legs.map((leg) => leg.unit);
    // A flight level is 27 ft lower for each hPa below the standard.
    const isLower = qnh !== null && levelUnits.includes("FL");
    const heights = legs.map((leg) =>
      isLower && leg.unit === "FL" ? leg.ft - 27 * (1013 - qnh) : leg.ft,
    );
    const dist = last(way).nm;
    const common = {
      points: withLegs(way, levels, wind),
      ground: wind ? GROUND : [null, null],
      ...{ dist, elev, levels, levelUnits, heights },
      qnh: isLower ? qnh : null,
      weather: weather(Math.max(...levels)).map(({ kind, in: parts }) => ({
        kind,
        in: parts.map((part) => part.map((share) => share * dist)),
      })),
    };
    const highest = Math.max(...heights);
    if (!known) {
      return { ...UNKNOWN, ...common, top: highest };
    }
    const load = loads[Object.keys(routes).indexOf(picks.route)];
    const own = { ...all[picks.aircraft], ...load };
    const still = fly(own, picks.power, way, elev, heights);
    const flight = wind ? inWind(still, wind) : { ...still, wind: null };
    if (!flight) {
      const { top } = still;
      return { ...UNKNOWN, ...common, top, reached: false, limit: "wind" };
    }
    const [, , minutes, burned] = last(flight.path);
    const tank =
      picks.aircraft === aircraft[0] ? (usable ?? own.usable) : own.usable;
    const isKnown = tank !== null;
    const left = tank - burned;
    const reached = flight.top >= highest;
    return {
      ...flight,
      ...common,
      path: flight.path.map(([nm, ft, min, litres, phase]) => [
        nm,
        ft,
        min,
        litres / PER_UNIT[fuelUnit],
        phase,
      ]),
      burns: Object.fromEntries(
        Object.entries(flight.burns).map(([phase, burn]) => [
          phase,
          burn / PER_UNIT[fuelUnit],
        ]),
      ),
      reached,
      limit: reached ? null : limitOf(own, picks.power, way, highest),
      minutes: Math.round(minutes),
      trip: fuel(burned),
      left: isKnown ? fuel(left) : null,
      leftMin: isKnown ? Math.round((left / flight.burns.cruise) * 60) : null,
      ruleMin: 30,
      usable: isKnown ? fuel(tank) : null,
      uncounted: own.uncounted ?? [],
      needed: neededOf(burned, isKnown ? left : null, own.reserve ?? true),
      kt: Math.round(speedAt(own, picks.power, flight.top)),
      takeoffKg: isKnown ? own.takeoffKg : null,
      maxKg: own.maxKg,
      balance: isKnown ? (own.balance ?? "inside") : "unknown",
      outside: isKnown ? (own.outside ?? []) : [],
      cost: costOf(picks.aircraft, Math.round(minutes)),
    };
  }

  /** What an aircraft costs for a time, to a hundredth. */
  function costOf(name, minutes) {
    const rate = rates[name];
    return rate ? Math.round((rate * minutes * 100) / 60) / 100 : null;
  }

  /** The fuel needed with the reserves, all of them holding. */
  function neededOf(burned, left, reserve) {
    if (keeps === null) {
      return null;
    }
    const spare = left === null ? null : fuel(left - keeps);
    return {
      total: fuel(burned + keeps),
      taxi: 0,
      trip: fuel(burned),
      diversion: 0,
      holding: fuel(keeps),
      landing: 0,
      contingency: 0,
      final: 0,
      holdingMin: 45,
      finalMin: 0,
      contingencyPercent: 0,
      reserve,
      spare,
      short: (spare ?? 0) < 0 ? (left < 0 ? "trip" : "holding") : null,
      alternate: null,
    };
  }

  /** Why an aircraft doesn't get to the highest altitude of its way. */
  function limitOf(own, power, way, highest) {
    if (highest > (own.ceiling ?? highest)) {
      return "ceiling";
    }
    const whole = [way[0], last(way)];
    const { top } = fly(own, power, whole, elev, [highest]);
    return top >= highest ? "leg" : "distance";
  }

  /** The rows of a route in steps: none moved down too low. */
  function moves(route) {
    const low = Math.min(...ownLevels(route).map(({ ft }) => ft));
    const lowest = Math.min(low, Math.max(...elev) + 1000);
    const sub = ({ levels, levelUnits }) => {
      const [low, high] = [Math.min(...levels), Math.max(...levels)].map((ft) =>
        altitude(ft, levelUnits[levels.indexOf(ft)]),
      );
      const bare = (text) => text.replace(" ft", "");
      const isAlike = low.startsWith("FL") === high.startsWith("FL");
      return [
        `${isAlike ? bare(low) : low}–${high}`,
        `${bare(low)}–${bare(isAlike ? high.replace("FL", "") : high)}`,
      ];
    };
    return [-2, -1, 0, 1, 2, 3]
      .map((n) => n * (unit === "FL" ? 2000 : 1000))
      .filter((by) => low + by >= lowest)
      .map((by) => {
        const short = by
          ? (by < 0 ? "−" : "+") + number(Math.abs(by))
          : "Steps";
        const [id, name] = by
          ? [String(from + by), `${short} ft`]
          : ["planned", short];
        return { id, name, short, sub, plain: by === 0 };
      });
  }

  /** The rows of each question: what each is called, by its flight. */
  const rows = {
    altitude({ route }) {
      if (isStepped(route)) {
        return moves(route);
      }
      const [own] = ownLevels(route);
      return offered
        .filter((ft) => ft !== own.ft)
        .map((ft) => ({
          ft,
          id: String(ft),
          name: altitude(ft, pickedUnit(ft)),
        }))
        .concat({ ...own, id: "planned", name: altitude(own.ft, own.unit) })
        .sort((a, b) => a.ft - b.ft)
        .map((row) => ({ ...row, short: row.name.replace(" ft", "") }));
    },
    power: (picks) =>
      Object.keys(all[picks.aircraft].cruise).map((name) => ({
        id: name,
        name,
        sub({ kt, burns }) {
          if (!burns) {
            return [];
          }
          const burn = `${said(burns.cruise)}/h`;
          return [`${kt} kt, ${burn}`, burn];
        },
      })),
    route: () =>
      Object.keys(routes).map((name) => ({
        id: name,
        name,
        sub({ dist, levels, levelUnits }) {
          const [nm, ft] = [`${Math.round(dist)} NM`, Math.max(...levels)];
          const highest = altitude(ft, levelUnits[levels.indexOf(ft)]);
          const steps = new Set(levels).size > 1;
          return [
            `${nm}, ${steps ? "up to" : "at"} ${highest}`,
            `${nm}, ${steps ? "to" : "at"} ${highest}`,
            `${nm}, ${highest}`,
            nm,
          ];
        },
      })),
    aircraft: () =>
      aircraft.map((name) => ({
        id: name,
        name,
        sub: () => [all[name].type, all[name].code],
        note({ left, leftMin, limit }) {
          if (limit === "wind") {
            return [];
          }
          if (left === null) {
            return [
              ["fuel not known", "fuel unknown"],
              ["weight not known", "no weight"],
            ];
          }
          const { takeoffKg, maxKg } = all[name];
          const kg = `${number(maxKg - takeoffKg)} kg`;
          const time = clock(leftMin, true);
          const whole = leftMin < 60 ? time : `${time} min`;
          return [
            [
              `${said(left)}, ${whole} left`,
              `${said(left)}, ${time} left`,
            ].concat(`${time} left`),
            [`${kg} below maximum`, `${kg} to spare`],
          ];
        },
      })),
  };

  /** Whether a pick is one of this flight's, else the planned one counts. */
  const isPick = {
    altitude: (id, picks) => rows.altitude(picks).some((row) => row.id === id),
    power: (id, picks) => id in all[picks.aircraft].cruise,
    route: (id) => id in routes,
    aircraft: (id) => aircraft.includes(id),
  };

  function choices(question, given = {}) {
    const picks = { ...planned };
    for (const one of ["route", "altitude", "aircraft", "power"]) {
      if (given[one] && isPick[one](given[one], picks)) {
        picks[one] = given[one];
      }
    }
    if (!known && (question === "power" || question === "aircraft")) {
      return [];
    }
    return rows[question](picks).map(
      ({ id, name, short, plain, sub, note }) => {
        const flight = flown({ ...picks, [question]: id });
        return {
          ...flight,
          id,
          name,
          short: short ?? name,
          sub: sub?.(flight) ?? [],
          note: note?.(flight) ?? [],
          planned:
            id === planned[question] && !(lent && question === "aircraft"),
          plan: flight === flown(planned) && !lent,
          plain: plain ?? false,
          marks: [],
        };
      },
    );
  }

  const questions = Object.keys(rows).filter(
    (one) => choices(one).length > 1 || (lent && one === "aircraft"),
  );
  return {
    id: title,
    title,
    unit,
    fuelUnit,
    known,
    planned,
    questions,
    windOf: wind && "14:00Z",
    currency,
    choices,
    // The same one each time, as the page keeps it.
    ground: ({ route = planned.route }) =>
      (grounds[route] ??= {
        nm: hills.map(([share]) => share * last(points[route]).nm),
        ft: hills.map(([, ft]) => ft),
        hills: [],
      }),
    air: ({ route = planned.route }) =>
      airOn(last(points[route] ?? points[planned.route]).nm, air),
    spaces: (picks = {}) => {
      const all = choices("altitude", picks);
      const pick = all.find(({ id }) => id === (picks.altitude ?? "planned"));
      return spacesOn(pick ?? all[0], airspace);
    },
    notams: () => [],
    ceilings: () => ceilings,
    routes: Object.keys(routes).map(() => ({ simbrief: null })),
  };
}

/** An air by shares of the way on one so long. */
const airOn = (dist, air) => ({
  dark: air?.dark ?? [],
  turns: air?.turns ?? [],
  clouds: (air?.clouds ?? []).map(({ from, to, ...band }) => ({
    ...band,
    from: from * dist,
    to: to * dist,
  })),
  zero: {
    nm: (air?.zero ?? []).map(([share]) => share * dist),
    ft: (air?.zero ?? []).map(([, ft]) => ft),
  },
});

/** The kinds that a flight asks for, the strictest first. */
const STRICT = ["P", "R", "A", "B", "C", "CTR", "D"];

/** An airspace by shares of the way, on a flight: as webplan has it. */
function spacesOn({ dist, path, points, heights }, airspace) {
  const way =
    path.length > 0
      ? path
      : heights.flatMap((ft, i) => [
          [points[i].nm, ft],
          [points[i + 1].nm, ft],
        ]);
  const spaces = airspace.map(({ kind, from, to, low, high }) => {
    const inside = way
      .flatMap(([nm, ft], i) => {
        const [far, next] = way[i + 1] ?? [nm, ft];
        // A tenth of a part each: near enough to look at.
        return Array.from({ length: 10 }, (_, k) => [
          nm + ((far - nm) * k) / 10,
          ft + ((next - ft) * k) / 10,
        ]);
      })
      .filter(
        ([nm, ft]) =>
          nm >= from * dist && nm <= to * dist && ft > low && ft < high,
      )
      .map(([nm]) => nm);
    const isIn = inside.length > 0;
    return {
      kind,
      name: kind === "D" ? "Example" : "",
      floor: `${number(low)} ft`,
      ceiling: `${number(high)} ft`,
      nm: [from * dist, to * dist],
      low: [low, low],
      high: [high, high],
      in: isIn ? [[Math.min(...inside), Math.max(...inside)]] : [],
      asks: isIn && STRICT.includes(kind),
    };
  });
  const worst =
    STRICT.find((one) =>
      spaces.some(({ kind, asks }) => asks && kind === one),
    ) ?? null;
  const known = airspace.length > 0;
  return { files: [], known, gaps: [], spaces, worst };
}

/** What isn't known without the aircraft. */
const UNKNOWN = {
  reached: true,
  limit: null,
  minutes: null,
  trip: null,
  left: null,
  leftMin: null,
  ruleMin: 30,
  usable: null,
  uncounted: [],
  needed: null,
  kt: null,
  takeoffKg: null,
  maxKg: null,
  balance: null,
  outside: [],
  climbEnd: null,
  descent: null,
  burns: null,
  path: [],
  wind: null,
  cost: null,
};

const VIA_SGB = ["EDKB:A:0 ECHO:R:7 SGB:V:24 NOVEM:R:37 EDFE:A:6", 4500];
const VIA_KOBLN = [
  "EDKB:A:0 RHEIN:R:9 KOBLN:V:22 BINGN:R:31 NOVEM:R:18 EDFE:A:6",
  [1500, 2500, 2500, 3500, 3500],
];
const IN_STEPS = [VIA_KOBLN[0], [3500, 4500, 4500, 5500, 5500]];
const VIA_GIESN = [
  "EDKB:A:0 SIEGN:R:12 WESTR:W:25 GIESN:V:21 SIERR:R:16 EDFE:A:7",
  [3500, 5500, 5500, 4500, 4500],
];

/** Low hills, with one that is higher after two thirds of the way. */
const HILLS = [
  [0, 197],
  [0.05, 900],
  [0.3, 1400],
  [0.5, 1200],
  [0.6, 2400],
  [0.63, 2900],
  [0.72, 2900],
  [0.75, 1800],
  [0.95, 1000],
  [1, 384],
];

/** A time on the day of the flights. */
const at = (hour, minute) => Date.UTC(2026, 5, 20, hour, minute);

/** An evening with clouds in two layers, one of them for a part of the way. */
const EVENING = {
  dark: [
    { from: 12, to: 34, deep: false },
    { from: 34, to: 500, deep: true },
  ],
  turns: [{ min: 12, at: at(19, 43), rises: false }],
  clouds: [
    { from: 0, to: 0.3, base: 4400, top: 5300 },
    { from: 0.3, to: 0.6, base: 3700, top: 5300 },
    { from: 0.6, to: 1, base: 7600, top: 9900 },
  ],
  zero: [
    [0.15, 6900],
    [0.45, 6600],
    [0.8, 6300],
  ],
};

/** A night with the morning after, where it gets below 0 °C at the ground. */
const MORNING = {
  dark: [
    { from: 0, to: 14, deep: true },
    { from: 14, to: 30, deep: false },
  ],
  turns: [{ min: 30, at: at(3, 17), rises: true }],
  clouds: [{ from: 0, to: 1, base: 384, top: 1500 }],
  zero: [
    [0.2, 1200],
    [0.5, null],
    [0.8, 900],
  ],
};

/** Hills on the way up and on the way down. */
const STEEP = [
  [0, 197],
  [0.04, 1900],
  [0.08, 2300],
  [0.2, 1200],
  [0.8, 1100],
  [0.93, 2600],
  [0.97, 2300],
  [1, 384],
];

/** Flights of every kind the drawing was designed for. */
export const FLIGHTS = {
  vfr: flightOf({
    hills: HILLS,
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: {
      "via SGB": VIA_SGB,
      "via KOBLN": VIA_KOBLN,
      "via GIESN": VIA_GIESN,
    },
  }),
  // Through airspace at some altitudes, and below and above it at others.
  airspace: flightOf({
    hills: HILLS,
    aircraft: ["D-EXXX", "D-EYYY"],
    airspace: [
      { kind: "RMZ", from: 0, to: 0.1, low: 0, high: 1500 },
      { kind: "C", from: 0.05, to: 0.35, low: 5000, high: 10_000 },
      { kind: "CTR", from: 0.45, to: 0.55, low: 0, high: 3000 },
      { kind: "D", from: 0.6, to: 0.9, low: 3600, high: 6500 },
      { kind: "D", from: 0.85, to: 0.95, low: 3000, high: 6500 },
    ],
    routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
  }),
  // Among clouds, into the night, and out of it between hills.
  evening: flightOf({
    hills: HILLS,
    air: EVENING,
    ceilings: [3000, 1500],
    routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
  }),
  // Ice up in the clouds, showers on the way, and lower than it says.
  icy: flightOf({
    unit: "FL",
    hills: HILLS,
    air: { ...EVENING, dark: [] },
    wind: (ft, nm) => Math.round(4 + ft / 300 + nm / 10),
    qnh: 990,
    airspace: [{ kind: "CTR", from: 0.3, to: 0.5, low: 6000, high: 9500 }],
    levels: [3500, 5500, 6500, 7500, 9500],
    weather: (ft) =>
      [
        ft > 9000 && { kind: "thunder", in: [[0.7, 0.85]] },
        ft > 6000 && { kind: "ice", in: [[0.25, 0.5]] },
        ft > 5000 && { kind: "showers", in: [[0.55, 0.65]] },
        ft < 7000 && { kind: "cloud", in: [[0.72, 0.8]] },
      ].filter(Boolean),
    routes: { "via SGB": [VIA_SGB[0], 6500], "via KOBLN": VIA_KOBLN },
  }),
  morning: flightOf({
    hills: STEEP,
    air: MORNING,
    ceilings: [null, 500],
    routes: { "via SGB": VIA_SGB },
  }),
  ifr: flightOf({
    title: "EDDK-EDFM",
    unit: "FL",
    elev: [302, 309],
    usable: 104,
    levels: [5000, 7000, 9000, 11000],
    routes: {
      "via CHRLY": [
        "EDDK:A:0 BRAVO:W:22 CHRLY:W:31 DELTA:W:30 EDFM:A:22",
        9000,
      ],
    },
  }),
  steps: flightOf({
    title: "EDLN-EDQN",
    elev: [125, 994],
    hills: HILLS,
    usable: 110,
    routes: {
      "via MIKE": [
        "EDLN:A:0 KILO:R:6 LIMA:R:14 MIKE:V:21 NOVA:W:28 OSCAR:V:33 " +
          "PAPA:R:24 QUEBEC:R:12 EDQN:A:7",
        [1500, 2500, 2500, 4500, 5500, 5500, 3500, 3500],
      ],
    },
  }),
  // All of its steps can be moved either way, also beside another route.
  moved: flightOf({
    routes: { "via KOBLN": IN_STEPS, "via SGB": VIA_SGB },
    aircraft: ["D-EXXX", "D-EYYY"],
    rates: { "D-EXXX": 180, "D-EYYY": 162 },
    currency: "EUR",
  }),
  beside: flightOf({
    routes: { "via SGB": VIA_SGB, "via KOBLN": IN_STEPS },
    aircraft: ["D-EXXX", "D-EYYY"],
    rates: { "D-EXXX": 180, "D-EYYY": 162 },
    currency: "EUR",
  }),
  // With three questions and the button for a file.
  alone: flightOf({
    routes: { "via KOBLN": IN_STEPS },
    aircraft: ["D-EXXX", "D-EYYY"],
  }),
  long: flightOf({
    title: "EDXA-LOWZ",
    elev: [82, 2470],
    usable: 142,
    levels: [3500, 4500, 5500, 6500, 7500, 8500],
    routes: {
      "via GG07": [
        "EDXA:A:0 AA01:W:18 BB02:V:41 CC03:W:33 DD04:W:12 EE05:V:38 " +
          "FF06:R:9 GG07:W:44 HH08:V:27 II09:W:36 JJ10:R:14 KK11:V:40 " +
          "LL12:W:31 LOWZ:A:22",
        6500,
      ],
    },
  }),
  // Its times are from 94 to 103 minutes.
  hours: flightOf({
    title: "EDKB-EDDC",
    usable: 120,
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: { "via FULDA": ["EDKB:A:0 FULDA:V:80 EDDC:A:105", 4500] },
  }),
  short: flightOf({
    title: "EDKB-EDKX",
    elev: [197, 210],
    levels: [1500, 2500, 3500, 4500, 5500],
    routes: { "via ECHO": ["EDKB:A:0 ECHO:R:7 EDKX:A:11", 2500] },
  }),
  direct: flightOf({
    title: "EDKB-EDLP",
    elev: [197, 699],
    levels: [2500, 3500, 4500, 5500, 6500],
    routes: { direct: ["EDKB:A:0 EDLP:A:73", 3500] },
  }),
  two: flightOf({ routes: { "via KOBLN": VIA_KOBLN, "via SGB": VIA_SGB } }),
  many: flightOf({
    aircraft: ["D-EXXX", "D-EYYY", "D-EZZZ"],
    routes: {
      "via SGB": VIA_SGB,
      "via KOBLN": VIA_KOBLN,
      "via GIESN": VIA_GIESN,
      direct: ["EDKB:A:0 EDFE:A:73", 3500],
    },
  }),
  missing: flightOf({ known: false, routes: { "via SGB": VIA_SGB } }),
  costs: flightOf({
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: {
      "via SGB": VIA_SGB,
      "via KOBLN": VIA_KOBLN,
      "via GIESN": VIA_GIESN,
    },
    rates: { "D-EXXX": 180, "D-EYYY": 162 },
    currency: "EUR",
  }),
};

/** With the flight, more so higher up and on. */
const HELPS = (ft, nm) => Math.round(4 + ft / 300 + nm / 10);
/** Against it, and stronger up there. */
const HINDERS = (ft) => Math.round(-6 - ft / 250);

/** What there is to look at at the airfields, as Choice.marks has it. */
export const MARKS = {
  crosswind: {
    kind: "warning",
    words: ["crosswind at EDFE", "crosswind", "cross"],
  },
  dark: { kind: "known", words: ["lands after sunset", "in the dark", "dark"] },
  short: { kind: "bad", words: ["EDKB too short", "too short", "rwy"] },
};

/** How much more of the wind is with the flight at each hour, kt. */
const HOURLY = [-10, 0, 12, 5];

/**
 * A flight that can leave at four hours, the second as planned, each with a
 * wind of its own and its marks: it has all five questions.
 */
export function leavingAt(marks = []) {
  const [hours, flights] = [[], []];
  for (const [i, more] of HOURLY.entries()) {
    const flight = flightOf({
      wind: (ft, nm) => HELPS(ft, nm) + more,
      aircraft: ["D-EXXX", "D-EYYY"],
      routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
    });
    flights.push(flight);
    hours.push({
      ...flight.choices("altitude", {}).find(({ plan }) => plan),
      id: String(i),
      name: `${13 + i}:00Z`,
      short: `${13 + i}:00`,
      plan: i === 1,
      planned: i === 1,
      marks: marks[i] ?? [],
    });
  }
  const [, flight] = flights;
  return {
    ...flight,
    planned: { ...flight.planned, departure: "1" },
    questions: [...flight.questions, "departure"],
    choices: (question, picks) =>
      question === "departure"
        ? hours
        : flights[Number(picks.departure ?? 1)].choices(question, picks),
  };
}

/** The same in the wind: with it, against it, calm, and too strong. */
export const WINDY = {
  helped: flightOf({
    wind: HELPS,
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: {
      "via SGB": VIA_SGB,
      "via KOBLN": VIA_KOBLN,
      "via GIESN": VIA_GIESN,
    },
  }),
  hindered: flightOf({
    wind: HINDERS,
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: { "via SGB": VIA_SGB, "via GIESN": VIA_GIESN },
  }),
  // It turns on the way, and is no more than a breath low down.
  turns: flightOf({
    wind: (ft, nm) => Math.round((ft / 250) * Math.cos(nm / 25)),
    title: "EDDK-EDFM",
    unit: "FL",
    elev: [302, 309],
    usable: 104,
    levels: [5000, 7000, 9000, 11000],
    routes: {
      "via CHRLY": [
        "EDDK:A:0 BRAVO:W:22 CHRLY:W:31 DELTA:W:30 EDFM:A:22",
        9000,
      ],
    },
  }),
  climbing: flightOf({
    wind: HINDERS,
    title: "EDLN-EDQN",
    elev: [125, 994],
    usable: 130,
    routes: {
      "via MIKE": [
        "EDLN:A:0 KILO:R:6 LIMA:R:14 MIKE:V:21 NOVA:W:28 OSCAR:V:33 " +
          "PAPA:R:24 QUEBEC:R:12 EDQN:A:7",
        [1500, 2500, 2500, 4500, 5500, 5500, 3500, 3500],
      ],
    },
  }),
  // Too strong for some of the altitudes, and for all of them.
  gale: flightOf({
    wind: (ft) => (ft > 5000 ? -130 : -35),
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
  }),
  costly: flightOf({
    wind: (ft) => (ft > 5000 ? -130 : -35),
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
    rates: { "D-EXXX": 180 },
    currency: "GBP",
  }),
  storm: flightOf({ wind: () => -140, routes: { "via SGB": VIA_SGB } }),
  // With all five questions, and something to look at at most hours.
  hourly: leavingAt([
    [MARKS.short, MARKS.crosswind, MARKS.dark],
    [],
    [MARKS.crosswind, MARKS.dark],
    [MARKS.dark],
  ]),
};

/** The points of a long way, each with a name by its number. */
const manyPoints = (
  count,
  nm,
  name = (i) => `P${String(i).padStart(2, "0")}`,
) =>
  Array.from({ length: count }, (_, i) => {
    if (i === 0) {
      return "EDKB:A:0";
    }
    // Legs of many lengths, 0.6 to 1.4 of the usual one.
    const leg = ((nm / (count - 1)) * (1 + 0.4 * Math.sin(i * 2.3))).toFixed(1);
    return i === count - 1
      ? `EDFE:A:${leg}`
      : `${name(i)}:${"RVWT"[i % 4]}:${leg}`;
  }).join(" ");

const { "D-EXXX": DA40, "D-EYYY": C172 } = AIRCRAFT;
const viaSGB = { "via SGB": VIA_SGB };

/** What an aircraft has that is so far beyond a limit from the start on. */
const beyond = (limit, by) => ({
  balance: "outside",
  outside: [{ limit, by, min: 0, left: 60, tanks: false }],
});
const tooFarAft = (by) => beyond("aft", by);
const TOO_FAR_AFT = tooFarAft(116);
const HEAVY = { ...beyond("heavy", 17), takeoffKg: 1167 };

/** A flight of two routes, each with what its loads do to the aircraft. */
const loadedApart = (loads) =>
  flightOf({
    routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
    loads,
  });

/** What a pilot's own files may have, too: each is hard to draw. */
export const EXTREMES = {
  // Costs: four digits and a currency in letters, one without a rate, and
  // hundredths.
  dear: flightOf({
    title: "EDKB-EDDC",
    usable: 40,
    aircraft: ["D-EXXX", "D-EYYY", "D-EZZZ"],
    routes: { "via FULDA": ["EDKB:A:0 FULDA:V:80 EDDC:A:105", 4500] },
    rates: { "D-EXXX": 980, "D-EZZZ": 230 },
    currency: "CHF",
  }),
  // The plan's aircraft without a rate, beside one that has one.
  unrated: flightOf({
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
    rates: { "D-EYYY": 162 },
    currency: "EUR",
  }),
  cheap: flightOf({
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: { "via SGB": VIA_SGB, "via KOBLN": VIA_KOBLN },
    rates: { "D-EXXX": 95, "D-EYYY": 110 },
  }),
  // Points: very many, some at their own altitudes, or without a name.
  points: flightOf({
    usable: 120,
    routes: {
      "via P20": [manyPoints(40, 220), 4500],
      steps: [
        manyPoints(40, 220),
        Array.from({ length: 39 }, (_, i) => 2500 + ((i >> 2) % 4) * 1000),
      ],
    },
  }),
  numbers: flightOf({
    usable: 120,
    routes: { "via 20": [manyPoints(40, 220, (i) => String(i + 1)), 4500] },
  }),
  nameless: flightOf({
    routes: { "My flight": ["Start:W:0 2:W:14 3:W:21 4:W:9 End:W:22", 3500] },
  }),
  numbered: flightOf({
    routes: { "via 3": ["EDKB:A:0 1:W:31 =3:R:6 EDFE:A:37", 4500] },
  }),
  // Lengths: a circuit's, one that only climbs and descends, a long one.
  near: flightOf({
    levels: [1000, 1500, 2000],
    routes: { direct: ["EDKB:A:0 EDKX:A:5", 1500] },
  }),
  never: flightOf({
    levels: [4500, 5500, 6500, 7500],
    routes: { "via ECHO": ["EDKB:A:0 ECHO:R:7 EDKX:A:11", 6500] },
  }),
  far: flightOf({
    usable: 240,
    levels: [4500, 6500, 8500],
    routes: { "via P05": [manyPoints(12, 900), 6500] },
  }),
  // Altitudes: high fields, and up where a level has three figures.
  // One airspace beside another, all through the night and the clouds.
  crowded: flightOf({
    hills: HILLS,
    air: EVENING,
    unit: "FL",
    levels: [5000, 7000, 9000, 11000],
    airspace: ["CTR", "P", "RMZ", "R", "C", "A", "TMZ", "B", "CTR", "D"].map(
      (kind, i) => ({
        ...{ kind, from: i / 10, to: (i + 1.5) / 10 },
        ...{ low: 500 * i, high: 12_000 - 700 * (i % 3) },
      }),
    ),
    routes: { "via SGB": ["EDKB:A:0 SGB:V:31 EDFE:A:43", 9000] },
  }),
  alps: flightOf({
    elev: [5600, 5050],
    hills: [
      [0, 5600],
      [0.1, 8800],
      [0.4, 13200],
      [0.45, 13200],
      [0.8, 7600],
      [1, 5050],
    ],
    levels: [8500, 9500, 10500, 11500],
    routes: { "via P01": [manyPoints(5, 66), 9500] },
  }),
  airway: flightOf({
    unit: "FL",
    elev: [197, 2470],
    levels: [13000, 17000, 21000, 25000],
    hangar: {
      "D-EXXX": {
        ...DA40,
        usable: 320,
        climb: { rate: [1100, 200, 26000], kt: 100, burn: 60 },
        descent: { rate: 900, kt: 170, burn: 30 },
        cruise: { "65 %": [55, thousands(150, 3)] },
      },
    },
    routes: { "via P01": [manyPoints(6, 290), 25000] },
  }),
  // One route in feet and in flight levels, and a choice of both.
  mixed: flightOf({
    routes: { "via SGB": [VIA_SGB[0], [3500, "FL65", "FL65", 4500]] },
  }),
  transition: flightOf({
    unit: "FL",
    levels: [3000, 5000, 7000, 9000],
    routes: { "via SGB": [VIA_SGB[0], 5000] },
  }),
  // Up where the aircraft doesn't get, or only not on a leg so short.
  ceiling: flightOf({
    hangar: { "D-EXXX": { ...DA40, ceiling: 5280 } },
    levels: [2500, 3500, 4500, 5500, 6500],
    routes: { ...viaSGB, high: [VIA_SGB[0], 6500] },
  }),
  unknownSteps: flightOf({
    known: false,
    hills: HILLS,
    routes: { "via KOBLN": IN_STEPS },
  }),
  hop: flightOf({
    routes: {
      "via SGB": [VIA_SGB[0], [2500, 9500, 2500, 2500]],
      "via KOBLN": VIA_KOBLN,
    },
  }),
  // Choices: many of them, and with names of a sentence.
  profiles: flightOf({
    hangar: {
      "D-EXXX": {
        ...DA40,
        cruise: Object.fromEntries(
          [
            "Economy cruise low RPM",
            "2300 RPM 45 %",
            "50 %",
            "55 %",
            "2400 RPM",
            "60 %",
            "65 %",
            "Normal",
            "70 %",
            "75 %",
            "Best power",
            "Max continuous power",
          ].map((name, i) => [name, [11 + i * 1.2, thousands(95 + i * 3, 1)]]),
        ),
      },
    },
    routes: viaSGB,
  }),
  hangar: flightOf({
    aircraft: [
      "D-EXXX",
      "D-EYYY",
      "Club Cessna 172 N Skyhawk II long range",
      "D-EZZZ",
      "Piper Archer TX of a friend",
      "The other one",
    ],
    hangar: {
      "Club Cessna 172 N Skyhawk II long range": {
        ...C172,
        type: "Cessna 172N Skyhawk II with long range tanks",
      },
      "Piper Archer TX of a friend": C172,
      "The other one": DA40,
    },
    routes: viaSGB,
  }),
  routes: flightOf({
    routes: Object.fromEntries(
      [
        "EDKB-EDFE via Siegerland and Dillenburg",
        "via KOBLN",
        "via GIESN",
        "direct",
        "EDKB-EDFE Rhine",
        "north of the hills, for bad weather 2025",
        "via NOVEM",
        "copy (2)",
      ].map((name, i) => [
        name,
        [manyPoints(5 + (i % 3), 70 + i * 4), 4500 - (i % 3) * 1000],
      ]),
    ),
  }),
  one: flightOf({
    levels: [4500],
    hangar: { "D-EXXX": { ...DA40, cruise: { "65 %": DA40.cruise["65 %"] } } },
    routes: viaSGB,
  }),
  // Aircraft: without figures for climb and descent, without fuel enough,
  // too heavy, both, and unknown.
  bare: flightOf({
    aircraft: ["D-EXXX", "D-EYYY"],
    hangar: { "D-EXXX": { ...DA40, climb: null, descent: null } },
    routes: { ...viaSGB, "via KOBLN": VIA_KOBLN },
  }),
  short: flightOf({
    usable: 10,
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: { ...viaSGB, "via KOBLN": VIA_KOBLN },
  }),
  barely: flightOf({ usable: 13.4, routes: viaSGB }),
  scarce: flightOf({ usable: 21, routes: viaSGB }),
  // Lasts, but not with its reserves: from an altitude on, for a weight over
  // the maximum, too, and in a unit with a long name.
  lacking: flightOf({ usable: 24.4, keeps: 11, routes: viaSGB }),
  lackingAndHeavy: flightOf({
    usable: 40,
    keeps: 40,
    aircraft: ["D-EXXX", "D-EYYY"],
    hangar: { "D-EXXX": { ...DA40, takeoffKg: 1162 } },
    routes: viaSGB,
  }),
  lackingGallons: flightOf({
    usable: 40,
    keeps: 38,
    fuelUnit: "IG",
    routes: { ...viaSGB, "via KOBLN": VIA_KOBLN, "via GIESN": VIA_GIESN },
  }),
  // Beside one below the minimum: one whose alternate can't be read, and an
  // aircraft without a reserve, and without its climb.
  unread: flightOf({
    keeps: 14,
    routes: { ...viaSGB, "via KOBLN": VIA_KOBLN, "via GIESN": VIA_GIESN },
    loads: [
      { usable: 26 },
      { usable: 40, uncounted: ["alternate"] },
      { usable: 40, reserve: false },
    ],
  }),
  unset: flightOf({
    usable: 60,
    keeps: 11,
    aircraft: ["D-EXXX", "D-EYYY"],
    hangar: {
      "D-EXXX": DA40,
      "D-EYYY": { ...C172, reserve: false, uncounted: ["climb"] },
    },
    routes: viaSGB,
  }),
  // Nothing left by the takeoff, and nobody knows what there is.
  taxied: flightOf({ usable: -2, routes: viaSGB }),
  untold: flightOf({
    aircraft: ["D-EXXX", "D-EYYY"],
    hangar: { "D-EXXX": { ...DA40, usable: null } },
    routes: viaSGB,
  }),
  heavy: flightOf({
    usable: 2,
    aircraft: ["D-EXXX", "D-EYYY", "D-EZZZ"],
    hangar: { "D-EXXX": { ...DA40, takeoffKg: 1162 } },
    routes: viaSGB,
  }),
  // Counted with an aircraft that isn't the route's own.
  lent: flightOf({
    lent: true,
    aircraft: ["D-EXXX", "D-EYYY"],
    routes: viaSGB,
  }),
  lentOne: flightOf({ lent: true, routes: viaSGB }),
  loaded: flightOf({
    hangar: { "D-EXXX": { ...DA40, takeoffKg: 1162 } },
    routes: viaSGB,
  }),
  // Out of balance, with too much weight, too, and maybe, by the tanks.
  aft: flightOf({
    aircraft: ["D-EXXX", "D-EYYY"],
    hangar: { "D-EXXX": { ...DA40, ...TOO_FAR_AFT } },
    routes: viaSGB,
  }),
  aftOne: flightOf({
    hangar: { "D-EXXX": { ...DA40, ...TOO_FAR_AFT } },
    routes: viaSGB,
  }),
  aftAndHeavy: flightOf({
    usable: 2,
    aircraft: ["D-EXXX", "D-EYYY"],
    hangar: { "D-EXXX": { ...DA40, ...TOO_FAR_AFT, takeoffKg: 1162 } },
    routes: viaSGB,
  }),
  byTanks: flightOf({
    aircraft: ["D-EXXX", "D-EYYY"],
    hangar: { "D-EXXX": { ...DA40, balance: "tanks" } },
    routes: viaSGB,
  }),
  // The same aircraft along two routes, each with other loads: too heavy on
  // one and too far aft on the other, a little and far too far aft, and with
  // tanks whose order decides on both.
  apart: loadedApart([HEAVY, tooFarAft(29)]),
  aftBoth: loadedApart([tooFarAft(2), tooFarAft(29)]),
  aftAndOver: loadedApart([
    { ...tooFarAft(32), takeoffKg: 1205 },
    { ...tooFarAft(32), takeoffKg: 1205 },
  ]),
  aftAlike: loadedApart([tooFarAft(2), tooFarAft(2)]),
  tanksBoth: loadedApart([{ balance: "tanks" }, { balance: "tanks" }]),
  // So low that there is nothing to descend.
  low: flightOf({ routes: { direct: ["EDKB:A:0 EDFE:A:73", 1400] } }),
  unknown: flightOf({
    known: false,
    routes: { ...viaSGB, "via KOBLN": VIA_KOBLN },
  }),
  unknownOne: flightOf({ known: false, levels: [4500], routes: viaSGB }),
  // The units of the fuel.
  ...Object.fromEntries(
    ["USG", "IG", "kg", "lb"].map((fuelUnit) => [
      fuelUnit,
      flightOf({
        fuelUnit,
        aircraft: ["D-EXXX", "D-EYYY"],
        routes: viaSGB,
      }),
    ]),
  ),
};
