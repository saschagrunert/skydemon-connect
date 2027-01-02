/**
 * The simulated sim of a flight session: one aircraft, its SimVars, the
 * sim's airports and its game state, which the EFB app and the route
 * plugin share, as they do in MSFS.
 *
 * It is a stand-in. It moves an aircraft as a pilot's steps say, see
 * pilot.js, and takes the key events and the loads the scripts send. It
 * knows nothing of MSFS that the repository's unit tests don't assume
 * too, so it finds what goes wrong between the scripts and SkyDemonConnect
 * and in their timing, not a wrong belief about the sim.
 */
"use strict";

const { cockpitKeys } = require("../jstest/load.js");
const { simLoader, C172 } = require("../jstest/efb-helpers.js");
const { summedTanks } = require("../jstest/efb-cockpit-helpers.js");

// The sim's game states, as its GameState global has them.
const GAME_STATES = { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 };

const METERS_PER_NM = 1852;
const EARTH_RADIUS_M = 6371008.8;
const RAD = Math.PI / 180;

// How long one step of the aircraft is, in milliseconds: a pilot's
// steps last multiples of it.
const STEP_MS = 100;

// The tanks of the aircraft, a Cessna's two mains, by their SimVars.
const TANKS = ["FUEL TANK LEFT MAIN QUANTITY", "FUEL TANK RIGHT MAIN QUANTITY"];

/** How far apart a and b, each { lat, lon }, are, in NM. */
function distanceNm(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return (2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h))) / METERS_PER_NM;
}

/** The true course from a to b, each { lat, lon }, in degrees. */
function courseTo(a, b) {
  const dLon = (b.lon - a.lon) * RAD;
  const y = Math.sin(dLon) * Math.cos(b.lat * RAD);
  const x =
    Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) -
    Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Where nm along the true course from p, { lat, lon }, is. */
function along(p, course, nm) {
  const m = nm * METERS_PER_NM;
  return {
    lat: p.lat + (m * Math.cos(course * RAD)) / EARTH_RADIUS_M / RAD,
    lon:
      p.lon +
      (m * Math.sin(course * RAD)) /
        (EARTH_RADIUS_M * Math.cos(p.lat * RAD)) /
        RAD,
  };
}

/**
 * A generator of numbers from 0 up to 1, the same ones for the same seed:
 * what a session takes for chance, see World.
 */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Sim {
  /**
   * A sim whose aircraft stands cold and dark at at, { lat, lon }, with
   * the airports given, on clock. noted(who, what) gets what the scripts
   * send it, for the session's timeline.
   */
  constructor(clock, airports, at, noted) {
    this.clock = clock;
    this.noted = noted;
    // The facilities of the sim's searches, see simLoader.
    this.facilities = airports;
    // The METARs the sim has, by the code of the airport asked for, e.g.
    // a station's nearby.
    this.metars = {};
    this.state = GAME_STATES.loading;
    this.stateSubs = [];
    // climb is the height above the ground the aircraft climbs or
    // descends to, in feet, at fpm.
    this.climb = { toFt: 0, fpm: 0 };
    this.vars = this.aircraft(at);
    // What the aircraft holds as a flight starts, to start one again:
    // its values, not those worked out of them or of the clock.
    this.fresh = {};
    for (const [name, d] of Object.entries(
      Object.getOwnPropertyDescriptors(this.vars),
    )) {
      if ("value" in d) {
        this.fresh[name] = d.value;
      }
    }
    // The key events of the cockpit set-up, as the sim takes them.
    this.keys = cockpitKeys(this.vars).all;
  }

  /**
   * Starts the flight again, as MSFS does: the aircraft is as it was at
   * first, cold and dark at at.
   */
  restart(at) {
    Object.assign(this.vars, this.fresh, {
      "PLANE LATITUDE": at.lat,
      "PLANE LONGITUDE": at.lon,
    });
    this.climb = { toFt: 0, fpm: 0 };
  }

  /**
   * Puts the aircraft at at, { lat, lon }, as it is: MSFS's doing, e.g.
   * by its airport selection.
   */
  moveTo(at) {
    this.vars["PLANE LATITUDE"] = at.lat;
    this.vars["PLANE LONGITUDE"] = at.lon;
  }

  /** The SimVars of the aircraft, cold and dark at at. */
  aircraft(at) {
    const clock = this.clock;
    const vars = Object.assign({}, C172, {
      TITLE: "Cessna Skyhawk G1000",
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": 0,
      "ENG FUEL FLOW GPH:1": 0,
      "SIM ON GROUND": 1,
      "GROUND VELOCITY": 0,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE ALTITUDE": 500,
      "VERTICAL SPEED": 0,
      "PLANE LATITUDE": at.lat,
      "PLANE LONGITUDE": at.lon,
      "GPS GROUND TRUE TRACK": 0,
      // The variation is 3° east wherever the aircraft is: a magnetic
      // course is three degrees less than the true one, which shows
      // where one is taken for the other.
      MAGVAR: 3,
      "GPS WP PREV ID": "",
      "GPS WP NEXT ID": "",
      "BRAKE PARKING POSITION": 1,
      "ON ANY RUNWAY": 0,
      "ELECTRICAL MAIN BUS VOLTAGE": 0,
      "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
      "AVIONICS MASTER SWITCH:1": 0,
      "CIRCUIT AVIONICS ON": 0,
      "CIRCUIT GENERAL PANEL ON": 0,
      "AUTOPILOT AVAILABLE": 1,
      "NAV AVAILABLE:1": 1,
      "NAV AVAILABLE:2": 1,
      "INDICATED ALTITUDE": 500,
      "COM AVAILABLE:1": 1,
      "COM AVAILABLE:2": 1,
      "COM ACTIVE FREQUENCY:1": 118,
      "COM STANDBY FREQUENCY:1": 118,
      "COM ACTIVE FREQUENCY:2": 118,
      "COM STANDBY FREQUENCY:2": 118,
      "COM RECEIVE EX1:1": 1,
      "COM RECEIVE EX1:2": 0,
      "TRANSPONDER AVAILABLE": 1,
      "TRANSPONDER CODE:1": 2200,
      "SEA LEVEL PRESSURE": 1013,
      "KOHLSMAN SETTING MB:1": 1013,
      "PAYLOAD STATION WEIGHT:1": 170,
      "PAYLOAD STATION WEIGHT:2": 0,
      "PAYLOAD STATION WEIGHT:3": 0,
      "PAYLOAD STATION WEIGHT:4": 0,
    });
    // 15 gallons in each tank, of 20.
    summedTanks(vars, 15);
    // Its clock in seconds since the year 1.
    Object.defineProperty(vars, "E:ABSOLUTE TIME", {
      get: () => clock.now / 1000 + clock.setBy + 62135596800,
      enumerable: true,
    });
    Object.defineProperty(vars, "E:ZULU TIME", {
      enumerable: true,
      get: () => clock.zulu(),
    });
    Object.defineProperty(vars, "E:SIMULATION TIME", {
      enumerable: true,
      get: () => clock.seconds(),
    });
    return vars;
  }

  /**
   * The sim's SimVar for the script of who, e.g. "EFB": it reads the
   * aircraft's values, 0 for one it has none of, and takes what the
   * script sets, noted, answering with a promise as the sim does.
   */
  simVar(who) {
    const vars = this.vars;
    return {
      GetSimVarValue: (name) => (name in vars ? vars[name] : 0),
      SetSimVarValue: (name, unit, value) => {
        this.noted(who, "sets " + name + " to " + value);
        vars[name] = value;
        return Promise.resolve();
      },
    };
  }

  /** The sim's facility loader: its airports, with the METARs of metars. */
  loader() {
    return Object.assign(simLoader(this), {
      getMetar: (code) => {
        const text = this.metars[code];
        return Promise.resolve(text && { icao: code, metarString: text });
      },
    });
  }

  /**
   * The sim's game state for a script, as the framework's
   * GameStateProvider gives it: get, and sub, which calls its handler at
   * each change, and at once if asked.
   */
  gameState() {
    return {
      get: () => this.state,
      sub: (handler, now) => {
        this.stateSubs.push(handler);
        if (now) {
          handler(this.state);
        }
        return { destroy: () => {} };
      },
    };
  }

  /** Changes the game state to state, one of GAME_STATES', and tells. */
  setState(state) {
    this.state = state;
    for (const handler of this.stateSubs.slice()) {
      handler(state);
    }
  }

  /** Where the aircraft is: { lat, lon }. */
  position() {
    return {
      lat: this.vars["PLANE LATITUDE"],
      lon: this.vars["PLANE LONGITUDE"],
    };
  }

  /** Whether the aircraft is on the ground. */
  onGround() {
    return this.vars["SIM ON GROUND"] !== 0;
  }

  /** Whether the aircraft's engine runs. */
  running() {
    return this.vars["ENG COMBUSTION:1"] !== 0;
  }

  /** The fuel on board, all tanks together, in gallons. */
  fuel() {
    return this.vars["FUEL TOTAL QUANTITY"];
  }

  /**
   * Moves the aircraft on by one step, STEP_MS: along its track at its
   * ground speed, towards the height it climbs or descends to, and burns
   * the fuel its engine's flow takes, from both tanks alike.
   */
  step() {
    const v = this.vars;
    const hours = STEP_MS / 3600000;
    const gs = v["GROUND VELOCITY"];
    if (gs > 0) {
      const to = along(this.position(), v["GPS GROUND TRUE TRACK"], gs * hours);
      v["PLANE LATITUDE"] = to.lat;
      v["PLANE LONGITUDE"] = to.lon;
    }
    if (!this.onGround()) {
      const agl = v["PLANE ALT ABOVE GROUND"];
      const by = (this.climb.fpm * STEP_MS) / 60000;
      const left = this.climb.toFt - agl;
      v["PLANE ALT ABOVE GROUND"] =
        Math.abs(left) <= by ? this.climb.toFt : agl + Math.sign(left) * by;
      v["VERTICAL SPEED"] =
        ((v["PLANE ALT ABOVE GROUND"] - agl) * 60000) / STEP_MS;
      v["PLANE ALTITUDE"] = 500 + v["PLANE ALT ABOVE GROUND"];
      v["INDICATED ALTITUDE"] = v["PLANE ALTITUDE"];
      v["AIRSPEED TRUE"] = gs;
    } else {
      v["VERTICAL SPEED"] = 0;
    }
    // With unlimited fuel, the engines run on without taking any.
    const burnt = v["UNLIMITED FUEL"]
      ? 0
      : (v["ENG FUEL FLOW GPH:1"] * hours) / TANKS.length;
    for (const tank of TANKS) {
      v[tank] = Math.max(0, v[tank] - burnt);
    }
  }
}

module.exports = {
  Sim,
  GAME_STATES,
  STEP_MS,
  distanceNm,
  courseTo,
  along,
  seeded,
};
