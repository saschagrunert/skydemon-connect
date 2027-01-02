/**
 * Go's part of the page: planner.wasm, which make web builds of cmd/web,
 * loaded once, and its calls. planner.d.ts says what each takes and gives.
 */

/**
 * @import {
 *   Air,
 *   Calls,
 *   Flight,
 *   Ground,
 *   Hours,
 *   HoursArg,
 *   NotamArea,
 *   NotamSpaces,
 *   PartialPicks,
 *   PeakNames,
 *   Plan,
 *   Planner as Calling,
 *   Problem,
 *   RouteMap,
 *   Question,
 *   Choice,
 *   DrawnAir,
 *   Spaces,
 * } from "../planner.d.ts"
 */
/** @import { DrawnFlight, DrawnPicks } from "../draw/types.d.ts" */

import { LoadError, addressOf, loaded, version } from "./load.js";
import { zulu } from "./text.js";

const MINUTE = 60_000;
const WASM = "planner.wasm";
const GO = "wasm_exec.js";

/**
 * Loads planner.wasm and starts it: it runs until the page is gone, and
 * its global, planner, is there from then on. It throws a LoadError where
 * the file doesn't come, or the browser can't run it.
 *
 * @param {(share: number) => void} came called with how much of the file
 *   came, 1 for all of it, also where nobody can tell how much
 * @returns {Promise<Calling>}
 */
export async function startPlanner(came) {
  const [response] = await Promise.all([loaded(WASM), loadGo()]);
  void count(response, came);
  const go = new Go();
  // Not built into the file, which so stays the same one in other versions.
  go.argv = [WASM, version()];
  try {
    const module = await compiled(response);
    const instance = await WebAssembly.instantiate(module, go.importObject);
    // It returns only once Go's main does, which waits for good.
    void go.run(instance);
  } catch (error) {
    // A browser too old for the file, or one that refuses all of its kind,
    // as Safari 15 does under the page's policy. A TypeError is fetch's, of
    // a connection that ended on the way.
    throw new LoadError(
      WASM,
      error instanceof TypeError ? "lost" : "unusable",
      error,
    );
  }
  return globalThis.planner;
}

/**
 * Counts the bytes of the file as they come, of a copy: the browser compiles
 * the answer itself, which it may have kept compiled.
 *
 * @param {Response} response
 * @param {(share: number) => void} came
 */
async function count(response, came) {
  const size = Number(
    document
      .querySelector("meta[name=planner-size]")
      ?.getAttribute("content") ?? 0,
  );
  try {
    const reader = response.clone().body?.getReader();
    let bytes = 0;
    for (;;) {
      const { done = true, value } = (await reader?.read()) ?? {};
      if (done) {
        break;
      }
      bytes += value?.length ?? 0;
      if (size > 0) {
        came(Math.min(bytes / size, 1));
      }
    }
  } catch {
    // Whoever waits for the file is told.
  }
  came(1);
}

/**
 * Loads Go's own script, which makes the global Go. Not by index.html: the
 * page would wait for it, and not start without it.
 */
const loadGo = () =>
  import(addressOf(GO)).catch((error) => {
    throw new LoadError(GO, "lost", error);
  });

/**
 * The file compiled as it comes, but where something on the way made
 * another type of it, which a browser refuses to.
 *
 * @param {Response} response
 */
const compiled = async (response) =>
  response.headers.get("Content-Type") === "application/wasm"
    ? WebAssembly.compileStreaming(response)
    : WebAssembly.compile(await response.arrayBuffer());

/** A call that failed: problem says why, for the page to tell. */
export class CallError extends Error {
  /** @param {Problem} problem */
  constructor(problem) {
    super(problem.code + (problem.detail && ": " + problem.detail));
    this.name = "CallError";
    this.problem = problem;
  }
}

/**
 * Go's calls with their JSON read and written, and the figures, the choices, the
 * ground, the air, the airspace and the map of each flight remembered.
 */
export class Planner {
  /** The figures by what they are asked with, and for which minute, see plan. */
  #plans = { minute: 0, by: /** @type {Map<string, Plan>} */ (new Map()) };
  /** The choices by flight, question and the other picks, see choices. */
  #choices = /** @type {Map<string, Choice[]>} */ (new Map());
  /** The ground by flight and route, see ground. */
  #ground = /** @type {Map<string, Ground>} */ (new Map());
  /** The names of its mountains likewise, see peaks. */
  #peaks = /** @type {Map<string, PeakNames>} */ (new Map());
  /** The map by flight and shape, see map. */
  #maps = /** @type {Map<string, RouteMap>} */ (new Map());
  /** The night and the clouds by flight and picks, see air. */
  #airs = /** @type {Map<string, DrawnAir>} */ (new Map());
  /** The departures to compare by what they are asked with, see hours. */
  #hours = /** @type {Map<string, { hours: Hours, until: number }>} */ (
    new Map()
  );
  /** How often the same departures had other figures or marks since. */
  hoursAnew = 0;
  /** The airspace by flight and picks, see spaces. */
  #spaces = /** @type {Map<string, Spaces>} */ (new Map());
  /** Those of areas of NOTAMs, each with the areas they are of. */
  #notams =
    /** @type {Map<string, { areas: NotamArea[], found: NotamSpaces }>} */ (
      new Map()
    );
  /** The pilot's own as Go has them, but for the powers, as JSON. */
  #mine = "";

  /** @param {Pick<Calling, "call">} go */
  constructor(go) {
    this.go = go;
  }

  /**
   * Answers a call, one of Calls, with bytes for one that reads a file. It
   * throws a CallError where that fails.
   *
   * @template {keyof Calls} N
   * @param {N} name
   * @param {Calls[N]["arg"]} arg
   * @param {Uint8Array} [bytes]
   * @returns {Calls[N]["answer"]}
   */
  ask(name, arg, bytes) {
    return this.make(name, arg, bytes).answer;
  }

  /**
   * As ask, of a call that also makes a file: its content is bytes.
   *
   * @template {keyof Calls} N
   * @param {N} name
   * @param {Calls[N]["arg"]} arg
   * @param {Uint8Array} [bytes]
   * @returns {{ answer: Calls[N]["answer"], bytes: Uint8Array }}
   */
  make(name, arg, bytes) {
    const raw = this.go.call(name, JSON.stringify(arg), bytes);
    const answer = JSON.parse(raw.json);
    if (answer.error) {
      throw new CallError(answer.error);
    }
    // Any file may bring something for them, e.g. the ground.
    if (bytes || CHANGING.has(name)) {
      this.#plans.by.clear();
    }
    if (CHANGING.has(name) && !(name === "mine" && this.#isMine(arg))) {
      this.#choices.clear();
      this.#ground.clear();
      this.#peaks.clear();
      this.#maps.clear();
      this.#airs.clear();
      this.#spaces.clear();
      this.#notams.clear();
    } else if (name === "terrain") {
      this.#ground.clear();
      this.#peaks.clear();
      this.#maps.clear();
      this.#spaces.clear();
      this.#notams.clear();
    } else if (name === "airspace") {
      this.#spaces.clear();
    } else if (name === "peaks") {
      this.#peaks.clear();
    }
    if (name === "report" || name === "mine") {
      // Most reports change none of them, nor does most of the pilot's own: the
      // lists stay the same ones then.
      for (const kept of this.#hours.values()) {
        kept.until = -Infinity;
      }
    } else if (CHANGING.has(name)) {
      this.#hours.clear();
    }
    return { answer, bytes: raw.bytes ?? new Uint8Array() };
  }

  /**
   * Notes the pilot's own, and says whether no choice changes with them: not
   * with the powers, which are for the next SimBrief plan. The drawing would
   * make all its rows anew under the finger that picks one.
   *
   * @param {object} arg
   */
  #isMine(arg) {
    const before = this.#mine;
    this.#mine = JSON.stringify({ ...arg, powers: [] });
    return this.#mine === before;
  }

  /**
   * The figures of a flight as picked: the same ones for the same picks within a
   * minute, until what is open changes. The page's parts ask for them each by
   * itself, those of the trip's other flights too.
   *
   * @param {Calls["plan"]["arg"]} arg
   */
  plan(arg) {
    const { now, ...asked } = arg;
    const minute = Math.floor(now / MINUTE);
    if (this.#plans.minute !== minute) {
      this.#plans = { minute, by: new Map() };
    }
    const key = JSON.stringify(asked);
    let plan = this.#plans.by.get(key);
    if (!plan) {
      plan = this.ask("plan", arg);
      this.#plans.by.set(key, plan);
    }
    return plan;
  }

  /**
   * The rows of a question of a flight, the other picks kept: the same
   * list for the same picks until what is open changes, as the drawing
   * tells rows apart by what they are, not by what is in them.
   *
   * @param {Flight} flight
   * @param {Question} question
   * @param {PartialPicks} picks
   * @param {Air | null} [air] the wind, null for still air
   */
  choices(flight, question, picks, air = null) {
    const beside = picksBeside(flight, question, picks);
    const key = JSON.stringify([
      flight.id,
      question,
      ...beside,
      air?.winds,
      air?.departure,
    ]);
    let list = this.#choices.get(key);
    if (!list) {
      list = this.ask("choices", {
        flight: flight.id,
        question,
        picks,
        air,
      }).choices;
      this.#choices.set(key, list);
    }
    return list;
  }

  /**
   * The ground along the route picked, kept as the choices are.
   *
   * @param {Flight} flight
   * @param {PartialPicks} picks
   */
  ground(flight, picks) {
    const key = routeKey(flight, picks);
    let ground = this.#ground.get(key);
    if (!ground) {
      ground = this.ask("ground", { flight: flight.id, picks });
      this.#ground.set(key, ground);
    }
    return ground;
  }

  /**
   * What the high ground along the route picked is called, likewise.
   *
   * @param {Flight} flight
   * @param {PartialPicks} picks
   */
  peaks(flight, picks) {
    const key = routeKey(flight, picks);
    let peaks = this.#peaks.get(key);
    if (!peaks) {
      peaks = this.ask("peakNames", { flight: flight.id, picks });
      this.#peaks.set(key, peaks);
    }
    return peaks;
  }

  /**
   * The map of a flight's routes, kept as the choices are.
   *
   * @param {Flight} flight
   * @param {number} aspect how wide it is by its height
   * @param {number} [times] as MapArg has it
   */
  map(flight, aspect, times = 1) {
    const key = JSON.stringify([flight.id, aspect, times]);
    let map = this.#maps.get(key);
    if (!map) {
      map = this.ask("map", { flight: flight.id, aspect, times });
      this.#maps.set(key, map);
    }
    return map;
  }

  /**
   * The night and the clouds on the way picked, kept as the choices are.
   *
   * @param {Flight} flight
   * @param {PartialPicks} picks
   * @param {number} minutes
   * @param {Air | null} air
   */
  air(flight, picks, minutes, air) {
    const all = QUESTIONS.map((one) => picks[one] ?? flight.planned[one]);
    const key = JSON.stringify([
      flight.id,
      minutes,
      ...all,
      air?.winds,
      air?.departure,
    ]);
    let drawn = this.#airs.get(key);
    if (!drawn) {
      drawn = this.ask("drawnAir", { flight: flight.id, picks, air, minutes });
      this.#airs.set(key, drawn);
    }
    return drawn;
  }

  /**
   * The departures to compare, kept as the choices are until the next of them
   * is past, or another report or limit of the pilot's is here.
   *
   * @param {Omit<HoursArg, "now">} arg
   * @returns {Hours}
   */
  hours(arg) {
    const now = Date.now();
    const key = JSON.stringify(arg);
    const before = this.#hours.get(key);
    if (before && now <= before.until) {
      return before.hours;
    }
    let hours = this.ask("hours", { ...arg, now });
    if (before && JSON.stringify(before.hours) === JSON.stringify(hours)) {
      ({ hours } = before);
    } else if (before) {
      this.hoursAnew++;
    }
    const ahead = hours.choices.map(({ id }) => Number(id));
    const until = Math.min(...ahead.filter((time) => time >= now));
    this.#hours.set(key, { hours, until });
    return hours;
  }

  /**
   * The airspace on the way picked, kept as the choices are.
   *
   * @param {Flight} flight
   * @param {PartialPicks} picks
   * @param {Air | null} air
   */
  spaces(flight, picks, air) {
    const key = spacesKey(flight, picks, air);
    let spaces = this.#spaces.get(key);
    if (!spaces) {
      spaces = this.ask("spaces", { flight: flight.id, picks, air });
      this.#spaces.set(key, spaces);
    }
    return spaces;
  }

  /**
   * Where the way picked goes through areas of NOTAMs, kept as long as these
   * are the same.
   *
   * @param {Flight} flight
   * @param {PartialPicks} picks
   * @param {Air | null} air
   * @param {NotamArea[]} areas
   */
  notamSpaces(flight, picks, air, areas) {
    const key = spacesKey(flight, picks, air);
    const kept = this.#notams.get(key);
    if (kept?.areas === areas) {
      return kept.found;
    }
    const arg = { flight: flight.id, picks, air, areas };
    const found = this.ask("notamSpaces", arg);
    this.#notams.set(key, { areas, found });
    return found;
  }

  /**
   * A flight as the drawing takes it: with its choices, its ground and its air,
   * but for the ceilings and the NOTAMs, which the page knows, and the
   * departures to compare, see hours.js.
   *
   * @param {Flight} flight
   * @param {Air | null} air
   * @param {string} currency see App.currency
   * @returns {DrawnFlight}
   */
  drawn(flight, air, currency) {
    return {
      ...flight,
      windOf: air && zulu(air.departure),
      currency,
      choices: (question, picks) =>
        question === "departure"
          ? []
          : this.choices(flight, question, ownPicks(picks), airAt(air, picks)),
      ground: (picks) => this.ground(flight, ownPicks(picks)),
      air: (picks, minutes) =>
        this.air(flight, ownPicks(picks), minutes, airAt(air, picks)),
      spaces: (picks) =>
        this.spaces(flight, ownPicks(picks), airAt(air, picks)),
      notams: () => [],
      ceilings: () => [null, null],
    };
  }
}

/**
 * The picks of the drawing as the Go part takes them: the departure is none.
 *
 * @param {DrawnPicks} picks
 * @returns {PartialPicks}
 */
export function ownPicks(picks) {
  const own = { ...picks };
  delete own.departure;
  return own;
}

/**
 * The same air at the departure picked.
 *
 * @param {Air | null} air
 * @param {DrawnPicks} picks
 * @returns {Air | null}
 */
export const airAt = (air, { departure }) =>
  air && departure !== undefined
    ? { winds: air.winds, departure: Number(departure) }
    : air;

/**
 * What the ground on the way depends on.
 *
 * @param {Flight} flight
 * @param {PartialPicks} picks
 */
const routeKey = (flight, picks) =>
  JSON.stringify([flight.id, picks.route ?? flight.planned.route]);

/**
 * What the airspace on the way depends on.
 *
 * @param {Flight} flight
 * @param {PartialPicks} picks
 * @param {Air | null} air
 */
const spacesKey = (flight, picks, air) =>
  JSON.stringify([
    flight.id,
    ...QUESTIONS.map((one) => picks[one] ?? flight.planned[one]),
    air?.winds,
    air?.departure,
  ]);

/** The questions, in the order of the drawing. */
export const QUESTIONS = /** @type {const} */ ([
  "altitude",
  "power",
  "route",
  "aircraft",
]);

/**
 * What is picked of the other questions, in their order, which is all the
 * choices of one depend on: its own pick doesn't matter, nor whether one as
 * planned is said or left out.
 *
 * @param {Flight} flight
 * @param {Question} question
 * @param {PartialPicks} picks
 */
const picksBeside = ({ planned }, question, picks) => [
  ...QUESTIONS.filter((other) => other !== question).map(
    (other) => picks[other] ?? planned[other],
  ),
  picks.loads ?? null,
];

/** The calls after which flights and choices are others. */
const CHANGING = new Set([
  "open",
  "close",
  "keep",
  "restore",
  "restoreBackup",
  "forget",
  "remember",
  "mine",
  "airports",
  "towns",
  "simbriefAnswer",
  "winds",
  "fieldWinds",
]);
