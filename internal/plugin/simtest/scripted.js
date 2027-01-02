/**
 * A scripted stand-in for SkyDemonConnect, for the scenarios that need
 * only what its answers say: the route saved last in SkyDemon, none, no
 * answer at all, or one that can't be read.
 *
 * It answers as internal/routeserver does, as far as the scripts read
 * it, also in what lets a page of the sim's read an answer, see
 * allowing. It serves the newest route whole, so it knows no plan of
 * several routes: those scenarios run against the real route server, see
 * served.js.
 *
 * What it has of the real one is copied by hand: how long the route
 * plugin counts as asking, what it says of an airport's FIS, and the
 * headers that let a page read an answer. The second tier keeps the
 * copies in step: each of its flights compares them with what the real
 * one answers, see Remote.inStep.
 */
"use strict";

const { createHash } = require("node:crypto");
const { URL } = require("node:url");

// How long after its last request the route plugin counts as asking, as
// routeserver.G1000Fresh.
const PLUGIN_FRESH_MS = 20000;

// The avionics by their route plugin's query parameter client, as the
// real one names them to the EFB app, "1" the G1000's, which sends none.
const AVIONICS = { g3000: "G3000", g3x: "G3X Touch" };

// What the real one answers a cockpit set-up that asks for an airport's
// FIS without openAIP, see routeserver.FISPath.
const NO_FIS = "SkyDemonConnect has no FIS of openAIP's";

// The headers of an answer that the real one lets the scripts read: of
// every answer, and of one with the route besides.
const EXPOSED = "Skydemonconnect-Proof, Content-Length";
const ROUTE_EXPOSED =
  "Skydemonconnect-Plugin, Skydemonconnect-G1000, " + EXPOSED;

/**
 * The headers by which the real one lets a page of the sim's, at origin,
 * read an answer and those of its headers exposed names, see
 * routeserver's allowOrigin: none for another origin, whose browser
 * engine then keeps the answer from it.
 */
function allowing(origin, exposed) {
  return String(origin).startsWith("coui://")
    ? {
        Vary: "Origin",
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Expose-Headers": exposed,
      }
    : {};
}

/**
 * The answer to a request to a path the EFB app's page posts to, as
 * routeserver's serveForm gives it, headers being those that let the page
 * read it: whether the page may post, as a browser engine asks before it,
 * and post's to the POST itself, with own, its headers.
 */
function posted(method, headers, own, post) {
  if (method === "OPTIONS") {
    return {
      status: 204,
      headers: Object.assign({}, headers, {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Skydemonconnect-File",
      }),
      body: "",
    };
  }
  return method === "POST" && own["Skydemonconnect-File"] === "1"
    ? post(headers)
    : { status: 403, headers, body: "" };
}

/**
 * route, as planned in SkyDemon, see places.js, as SkyDemonConnect serves
 * it once saved at savedAt, in milliseconds since 1970: with the ID it
 * keeps while its points and levels stay.
 */
function served(route, savedAt) {
  const points = route.points.map((p) => ({
    lat: p.lat,
    lon: p.lon,
    levelFt: route.levelFt,
    aerodrome: p.type === "Aerodrome",
    type: p.type,
  }));
  const id = createHash("sha256")
    .update(JSON.stringify([points, route.levelFt, route.vfr]))
    .digest("hex")
    .slice(0, 16);
  return {
    id,
    name: route.name,
    routeNumber: 1,
    routeCount: 1,
    points,
    savedAt,
    levelFt: route.levelFt,
    vfr: route.vfr,
    loads: route.loads,
    performance: route.performance,
    profile: route.profile,
    alternate:
      route.alternate &&
      Object.assign({ levelFt: route.levelFt }, route.alternate),
    fuelUnit: "L",
    fuelUnitAssumed: route.fuelUnitAssumed,
    fuelShown: "L",
    procedures: route.procedures,
  };
}

/**
 * Which runway of field, one of routeserver.DistancesAsk's, is taken, as far
 * as distances.taken goes: { why, ends }, ends field's with it first, each with
 * the wind along it as headKt, null without a wind.
 */
function takenOf({ ends, wind, pick, planned }) {
  const all = ends.map((end) => {
    const along = wind ? ((wind.deg - end.course) * Math.PI) / 180 : null;
    const headKt = wind && Math.round(wind.kt * Math.cos(along));
    return Object.assign({}, end, { headKt, crossKt: wind && 0 });
  });
  const named = (name) => all.find((end) => end.name === name);
  const best = all.slice().sort((a, b) => b.headKt - a.headKt)[0];
  const [why, first] = named(pick)
    ? ["picked", named(pick)]
    : named(planned)
      ? ["planned", named(planned)]
      : best && best.headKt > 0
        ? ["wind", best]
        : ["", all[0]];
  return {
    why,
    ends: all.length > 0 ? [first, ...all.filter((e) => e !== first)] : [],
  };
}

/**
 * An answer to ask, routeserver.DistancesAsk's, as far as the page needs it
 * to show its fields: of an aircraft with a handbook, that needs half a metre
 * for each kilogram on every runway.
 */
function distancesFor(ask) {
  const own = { takeoffM: 0, landingM: 0 };
  const by = "By a handbook";
  const sums = (field) => {
    if (!field) {
      return field;
    }
    const { why, ends } = takenOf(field);
    return {
      why,
      ends: ends.map((end) => endFor(end, Math.round(field.kg / 2))),
      assumed: [],
      by,
      source: "A handbook",
      reason: ends.length === 0 ? "No runway known" : "",
    };
  };
  return {
    known: { by, maxKg: 0, book: own, own },
    from: sums(ask.from),
    to: sums(ask.to),
    alternate: sums(ask.alternate),
  };
}

/** distances.EndSums of end, which the ask has, of which needM are needed. */
function endFor(end, needM) {
  const { name, own, surface, lengthM, thresholdM, headKt, crossKt } = end;
  const availableM = lengthM - thresholdM;
  return {
    name,
    own,
    surface,
    about: surface,
    lengthM,
    thresholdM,
    availableM,
    headKt,
    crossKt,
    needM,
    coolM: 0,
    rollM: 200,
    advisedM: needM + 100,
    leftM: availableM - needM,
    verdict: "ok",
    reason: "",
    steps: null,
  };
}

class Scripted {
  /** @param {{ now: number }} clock the session's */
  constructor(clock) {
    this.clock = clock;
    // up: it runs. route: the route it serves, null for none, with reason
    // why, "" for none saved yet.
    // unreadable: its answers with the route can't be read, see garble.
    // simFlight: the flight the sim runs, as it counts them. fis: its
    // answer with openAIP's FIS where the aircraft flies, null without a
    // key. cockpitSetup: the switch Cockpit set-up, on or off, cockpitNext
    // that of the next frequency, cockpitBug the heading bug's,
    // cockpitRefuel that of the fuel at a stop.
    // notConnected: what it tells of a SkyDemon that isn't connected.
    this.up = true;
    this.route = null;
    this.reason = "";
    this.unreadable = false;
    this.simFlight = 1;
    this.fis = null;
    this.cockpitSetup = true;
    this.cockpitNext = true;
    this.cockpitBug = true;
    this.cockpitRefuel = true;
    this.notConnected = "";
    // The cruise measured it was handed, each aircraft.Measured's JSON.
    this.measured = [];
    // The asks for the takeoff and landing distances, each
    // routeserver.DistancesAsk's JSON, null while it doesn't know them, as
    // an older one: see World's skyDemonConnect.distances.
    this.distances = null;
    // What it would log of the scripts' own errors, each once: those
    // among the notes, by who asked, and why one didn't start.
    this.errors = [];
    // What the route plugin told with its last request, which the EFB
    // app's answers hand on while it asks: when, the route it failed to
    // load for good, what its cockpit set-up did or does, and, as loads,
    // how the answers name its avionics.
    this.plugin = { at: -Infinity, failed: "", done: "", state: "" };
    // What the pilot tapped for the route plugin on the EFB app's page,
    // until it takes it: see tapped.
    this.wants = {};
    // What each client was last answered: the ID of the route, "" for
    // none, by "EFB" or the avionics' name, see monitor.js, and how
    // often each asked for the route, see World.asked.
    this.answered = new Map();
    this.asks = new Map();
  }

  /** Saves routes, a plan of one route, in SkyDemon, ago seconds ago. */
  save(routes, ago) {
    if (routes.length !== 1) {
      throw new Error(
        "the stand-in for SkyDemonConnect serves one route, not a plan of " +
          routes.length +
          ": see served.js",
      );
    }
    this.route = served(routes[0], this.clock.now - Math.round(ago * 1000));
  }

  /** SkyDemonConnect quits, or starts again: the stand-in keeps nothing. */
  stop() {
    this.up = false;
  }

  start() {
    this.up = true;
    this.plugin = { at: -Infinity, failed: "", done: "", state: "" };
    this.wants = {};
  }

  /**
   * Makes its answers with the route such that they can't be read, as
   * those of a version the scripts don't know, or, not on, as they
   * should be again.
   */
  garble(on) {
    this.unreadable = on;
  }

  /** MSFS restarted the flight: the next one, as SkyDemonConnect counts. */
  flightRestarted() {
    this.simFlight++;
  }

  /** Nothing to tell the stand-in of the aircraft. */
  aircraft() {}

  /**
   * Answers the request of who, "EFB" or the avionics' name, from a page
   * at origin, for target, a path with its query, with headers of its
   * own and body: { status, headers, body }, null while it doesn't run.
   */
  answer(who, method, target, origin, own = {}, body = "") {
    if (!this.up) {
      return null;
    }
    const url = new URL(target, "http://127.0.0.1:49080");
    const query = url.searchParams;
    if (url.pathname === "/fis") {
      return json(
        200,
        allowing(origin, EXPOSED),
        (query.has("alt") && this.fis) || { reason: NO_FIS },
      );
    }
    if (url.pathname === "/balance" && method === "GET") {
      return json(200, allowing(origin, EXPOSED), {
        balance: null,
        missing: "",
      });
    }
    if (url.pathname === "/script-error" && method === "GET") {
      this.errors.push(query.get("script") + ": " + query.get("error"));
      return { status: 204, headers: allowing(origin, EXPOSED), body: "" };
    }
    if (url.pathname === "/ask-plugin") {
      return posted(method, allowing(origin, EXPOSED), own, (headers) =>
        this.tapped(query, headers),
      );
    }
    if (url.pathname === "/measured" && method === "GET") {
      const title = query.get("title");
      const kept = this.measured.filter((m) => m.title === title).slice(-1)[0];
      return json(
        200,
        allowing(origin, EXPOSED),
        kept || { title, levels: [] },
      );
    }
    if (url.pathname === "/measured") {
      return posted(method, allowing(origin, EXPOSED), own, (headers) => {
        this.measured.push(JSON.parse(body));
        return { status: 204, headers, body: "" };
      });
    }
    if (url.pathname === "/distances" && this.distances) {
      return posted(method, allowing(origin, EXPOSED), own, (headers) => {
        const ask = JSON.parse(body);
        this.distances.push(ask);
        return json(200, headers, distancesFor(ask));
      });
    }
    if (url.pathname !== "/route" || method !== "GET") {
      return { status: 404, headers: {}, body: "" };
    }
    for (const note of (query.get("notes") || "").split("\n")) {
      if (note.startsWith("error: ")) {
        this.errors.push(who + ": " + note.slice("error: ".length));
      }
    }
    const headers = allowing(origin, ROUTE_EXPOSED);
    const more = {
      cockpitSetup: this.cockpitSetup,
      cockpitNext: this.cockpitNext,
      cockpitBug: this.cockpitBug,
      cockpitRefuel: this.cockpitRefuel,
      simFlight: this.simFlight,
      version: "v0.0.0-sim",
      notConnected: this.notConnected,
    };
    const route = this.route;
    if (query.get("client") !== "efb") {
      this.plugin = {
        at: this.clock.now,
        loads: AVIONICS[query.get("client")] || "1",
        failed: query.get("failed") || "",
        done: query.get("setup") || "",
        run: Number(query.get("setupRun")),
        plan: Number(query.get("setupPlan")),
        state: query.get("setupState") || "",
        bug: query.get("bugSet") || "",
        flown: query.get("plan") || "",
        procedures: query.get("procedures") || "",
        routeOf: query.get("routeOf") || "",
        routeState: query.get("routeState") || "",
        routeText: query.get("routeText") || "",
        routeChosen: query.get("routeChosen") === "1",
      };
      for (const what of ["load", "setup"]) {
        if (this.wants[what] && !more.wanted) {
          more.wanted = this.wants[what];
          delete this.wants[what];
        }
      }
    } else if (this.clock.now - this.plugin.at < PLUGIN_FRESH_MS) {
      if (route && route.id === this.plugin.routeOf) {
        more.routeState = this.plugin.routeState;
        more.routeText = this.plugin.routeText;
        more.routeChosen = this.plugin.routeChosen;
      }
      if (!(route && route.id === this.plugin.failed)) {
        headers["Skydemonconnect-G1000"] = this.plugin.loads;
        if (this.plugin.done) {
          more.cockpitSetupDone = this.plugin.done;
          more.cockpitSetupRun = this.plugin.run;
        }
        if (this.plugin.plan) {
          more.cockpitSetupPlan = this.plugin.plan;
        }
        if (this.plugin.state) {
          more.cockpitSetupState = this.plugin.state;
        }
        if (this.plugin.bug) {
          more.cockpitBugDone = this.plugin.bug;
        }
        if (this.plugin.flown) {
          more.avionicsPlan = this.plugin.flown;
        }
        if (this.plugin.procedures) {
          more.avionicsProcedures = this.plugin.procedures;
        }
      }
    }
    this.answered.set(who, route && !this.unreadable ? route.id : "");
    this.asks.set(who, (this.asks.get(who) || 0) + 1);
    if (this.unreadable) {
      return { status: 200, headers, body: "not a route" };
    }
    return route
      ? json(200, headers, Object.assign({}, route, more))
      : json(404, headers, Object.assign({ reason: this.reason }, more));
  }

  /**
   * Answers a tap on the EFB app's page for the route plugin, as
   * routeserver's askPlugin does, headers being those that let the page
   * read it: 204, once noted for the plugin's next request, a load before
   * a set-up, or 409 without a plugin or for another route.
   */
  tapped(query, headers) {
    const what = query.get("do");
    const id = query.get("id") || "";
    if (
      this.clock.now - this.plugin.at >= PLUGIN_FRESH_MS ||
      (what === "load" && !(this.route && this.route.id === id))
    ) {
      return { status: 409, headers, body: "not asked" };
    }
    this.wants[what] = what === "load" ? { do: what, route: id } : { do: what };
    return { status: 204, headers, body: "" };
  }

  /** The lines logged since they were last taken: the stand-in logs none. */
  takeLog() {
    return [];
  }

  /** Nothing to end. */
  close() {}
}

/** An answer of status with headers and value as its JSON. */
function json(status, headers, value) {
  return { status, headers, body: JSON.stringify(value) + "\n" };
}

module.exports = { Scripted, PLUGIN_FRESH_MS };
