/**
 * A simulated flight session: the EFB app's script and the route
 * plugin's, as generated, in one simulated sim on one virtual clock, each
 * on its own timers, asking SkyDemonConnect, a scripted stand-in or the
 * real one, see session.
 *
 * Unlike the unit tests in ../jstest, nothing here calls a script's
 * functions by hand: a scenario says what the pilot and the world do,
 * see pilot.js, and asks what the pilot was shown.
 */
"use strict";

const path = require("node:path");
const { load } = require("../jstest/load.js");
const { Clock, EPOCH_MS } = require("./clock.js");
const { Timeline, Channel, Log, clockText } = require("./timeline.js");
const { Sim, GAME_STATES, STEP_MS, seeded } = require("./sim.js");
const { Scripted } = require("./scripted.js");
const { Monitor } = require("./monitor.js");
const { Pilot } = require("./pilot.js");
const { efb } = require("./efb.js");
const { g1000 } = require("./g1000.js");
const { g3000, g3x } = require("./garmin.js");
const { AIRPORTS, EDAA } = require("./places.js");

// The avionics an aircraft may have, each with the route plugin, by
// their name: see g1000.js for what one is.
const AVIONICS = { G1000: g1000, G3000: g3000, "G3X Touch": g3x };

// The repository's root, which a relative SIMTEST_PACKAGE is taken from.
const ROOT = path.join(__dirname, "..", "..", "..");

// The package whose scripts a session runs: this checkout's, unless
// SIMTEST_PACKAGE names another package folder, e.g. another checkout's
// internal/plugin/package, to see what a scenario says of its scripts. A
// relative path is taken from ROOT, wherever node runs: the first tier's
// runs there, the second tier's in this folder, see sim_test.go.
const PACKAGE = process.env.SIMTEST_PACKAGE
  ? path.join(path.resolve(ROOT, process.env.SIMTEST_PACKAGE), "html_ui")
  : undefined;

// When MSFS has loaded the flight, in seconds of the session: the scripts
// load before, as its instruments do.
const FLIGHT_STARTS_S = 2;

// How long SkyDemonConnect takes to answer a request, in milliseconds.
const ANSWER_MS = 20;

// The origin of the sim's pages, which run the scripts: their requests
// carry it, and SkyDemonConnect lets no other read its answers.
const ORIGIN = "coui://html_ui";

// The headers of an answer that a page of another origin may read
// without the answer exposing them, in lower case, see World.fetch: the
// simple response headers, as the older browser engines have them. Newer
// engines add the length, which SkyDemonConnect exposes for the older
// ones. The simulation goes by the older, so that an answer must go on
// exposing it.
const READABLE = [
  "cache-control",
  "content-language",
  "content-type",
  "expires",
  "last-modified",
  "pragma",
];

const LITRES_PER_GALLON = 3.785411784;

/**
 * Lets the promises that are done run, and those done by them: all of
 * the scripts' work until each waits for a timer or an answer.
 */
function settled() {
  return new Promise((resolve) => setImmediate(resolve));
}

class World {
  /**
   * A session in an aircraft with avionics, the name of one of AVIONICS,
   * null for an aircraft without a route plugin, cold and dark at at, an
   * airport of places.js. server(world), if given, makes the
   * SkyDemonConnect it asks, else the scripted stand-in; token is the
   * one its scripts are installed with, none unless given. seed is what
   * its chance comes of. efbAfter and pluginAfter are when the EFB and
   * the avionics load their scripts, in seconds of the session, both
   * before FLIGHT_STARTS_S. begunInAir says that the scenario puts the
   * aircraft into the air itself, without a takeoff. noDialog is for a
   * G3000 or a G3X Touch that can't ask, see garmin.js.
   */
  constructor(options) {
    const o = Object.assign(
      {
        avionics: "G1000",
        at: EDAA,
        seed: 1,
        efbAfter: 0.3,
        pluginAfter: 0.7,
        begunInAir: false,
        noDialog: false,
      },
      options,
    );
    this.options = o;
    this.begunInAir = o.begunInAir;
    this.clock = new Clock();
    this.timeline = new Timeline(() => this.clock.seconds());
    this.random = seeded(o.seed);
    // What the scripts take for Math: random is the session's.
    this.math = Object.create(Math, {
      random: { value: () => this.random() },
    });
    this.own = this.clock.timers("the session");
    // What a script threw, left unhandled or logged of an error its
    // scenario didn't expect: see Monitor.check.
    this.faults = [];
    // What each script logged, by who: see Log.
    this.logs = new Map();
    this.sim = new Sim(
      this.clock,
      AIRPORTS.map((a) => a.facility),
      o.at,
      (who, what) => this.note(who, what),
    );
    this.server = o.server ? o.server(this) : new Scripted(this.clock);
    this.token = o.token;
    this.monitor = new Monitor(this);
    this.pilot = new Pilot(this);
    this.efb = null;
    this.avionics = null;
    this.skyDemon = { save: (routes, more) => this.save(routes, more) };
    this.skyDemonConnect = {
      quit: () => this.quit(),
      start: () => this.startAgain(),
      restart: () => {
        this.quit();
        this.startAgain();
      },
      pick: (number) => this.pick(number),
      importPlan: (plan) => this.importPlan(plan),
      unreadable: (on = true) => this.unreadable(on),
      // Has an openAIP key, and answers fis, the FIS where the aircraft
      // flies, see routeserver.FISPath: of the scripted stand-in alone.
      fis: (fis) => {
        this.server.fis = fis;
      },
      // Tells text of a SkyDemon that isn't connected, "" once it is: of
      // the scripted stand-in alone.
      notConnected: (text) => {
        this.server.notConnected = text;
      },
      // The cruise measured it was handed, by the scripted stand-in alone.
      measured: () => this.server.measured,
      // Has it know the takeoff and landing distances from now on: the asks
      // for them, by the scripted stand-in alone.
      distances: () => (this.server.distances = []),
      asked: (who) => this.asked(who),
      // What it logged, a line each: of the real one, see served.js.
      log: new Channel(this.timeline, "SkyDemonConnect", false),
    };
    this.msfs = {
      restartFlight: () => this.restartFlight(),
      move: (to) => this.move(to),
      setClock: (seconds) => this.setClock(seconds),
    };
    // What the aircraft holds: read(name) a SimVar's value, keys the key
    // events it got, each [event, value], and fuelLitres() its fuel on
    // board.
    this.cockpit = {
      read: (name) => this.sim.vars[name],
      keys: this.sim.keys,
      fuelLitres: () => this.sim.fuel() * LITRES_PER_GALLON,
    };
    // stepAt: when the aircraft moves on next; running: a step of the
    // pilot's runs.
    this.stepAt = EPOCH_MS + STEP_MS;
    this.running = false;
  }

  /** Notes what who did or said in the timeline. */
  note(who, what) {
    this.timeline.note(who, what);
  }

  /** Notes that the script of who failed: see Monitor.check. */
  fault(who, what) {
    this.note(who, "FAILED: " + what);
    this.faults.push(who + " " + what);
  }

  /**
   * A console for the script of who: what it logs is in its log, see
   * logs, less the "[SkyDemonConnect] " every line starts with, and what
   * it logs with error is an error there, see Log.addError.
   */
  console(who) {
    const log = new Log(this.timeline, who);
    this.logs.set(who, log);
    const line = (args) =>
      args
        .map(String)
        .join(" ")
        .replace(/^\[SkyDemonConnect\] /, "");
    const take = (...args) => log.add(line(args));
    return {
      log: take,
      error: (...args) => log.addError(line(args)),
      warn: take,
      info: take,
      debug: take,
    };
  }

  /**
   * Runs file, a script of the package, for who, e.g. "EFB", as the sim
   * loads it into an instrument: with the sim's globals, timers of the
   * session's clock, and fetch asking the session's SkyDemonConnect, and
   * the globals given besides.
   */
  load(file, who, timers, globals) {
    const random = this.random;
    load(
      file,
      Object.assign(
        {
          console: this.console(who),
          SimVar: this.sim.simVar(who),
          GameState: GAME_STATES,
          Date: this.clock.date(),
          Math: this.math,
          crypto: {
            getRandomValues: (bytes) => {
              for (let i = 0; i < bytes.length; i++) {
                bytes[i] = Math.floor(random() * 256);
              }
              return bytes;
            },
          },
          fetch: (url, init) => this.fetch(who, url, init),
        },
        timers,
        globals,
      ),
      [],
      this.token,
      PACKAGE,
    );
  }

  /**
   * fetch for the script of who: SkyDemonConnect's answer, as fetch
   * gives one, ANSWER_MS later, or a failure while it doesn't run.
   *
   * The request is one to another origin than the script's page, ORIGIN,
   * which goes with it, and the sim's browser engine gives a script only
   * what such an answer allows. One that doesn't allow the page's origin
   * fails the request, as if SkyDemonConnect didn't run. Of the others,
   * the script reads the headers the answer exposes, and READABLE.
   *
   * It carries a GET without headers of its own, as for the route or an
   * airport's FIS, and a POST without a body, as of a tap on the EFB
   * app's page: with headers of its own, a browser engine asks
   * SkyDemonConnect first whether it may send them, by a request of its
   * own, see mayPost. Another request, e.g. one with a body, fails the
   * session, see fault, until a scenario needs one and adds it: the
   * scripted stand-in takes a body, of the cruise measured, see
   * Scripted.measured, and the real one, of the page for its window, see
   * Remote.pages, and of the aircraft to make a profile of.
   */
  fetch(who, url, init) {
    const target = String(url).replace(/^[a-z]+:\/\/[^/?]*/, "");
    const method = (init && init.method) || "GET";
    const has = (part) =>
      init && init[part] !== undefined && init[part] !== null;
    const more = []
      .concat(has("headers") ? ["headers of its own"] : [])
      .concat(has("body") ? ["a body"] : []);
    const sent = Object.assign({}, init && init.headers);
    const body = has("body")
      ? (this.server.measured && /^\/(?:measured|distances)\?/.test(target)) ||
        (this.server.pages &&
          /^\/(?:efb-page|aircraft|distances)\?/.test(target))
      : true;
    if (method === "GET" ? more.length > 0 : method !== "POST" || !body) {
      this.fault(
        who,
        "asked with " +
          method +
          " " +
          target +
          (more.length > 0 ? ", with " + more.join(" and ") : "") +
          ", which the simulation doesn't carry yet",
      );
    }
    return new Promise((resolve, reject) => {
      this.own.setTimeout(() => {
        const answer = this.mayPost(who, method, target, sent)
          ? this.server.answer(
              who,
              method,
              target,
              ORIGIN,
              sent,
              has("body") ? init.body : undefined,
            )
          : null;
        this.takeLog();
        if (!answer) {
          reject(new TypeError("Failed to fetch"));
          return;
        }
        const headers = new Map(
          Object.entries(answer.headers).map(([k, v]) => [k.toLowerCase(), v]),
        );
        const allowed = headers.get("access-control-allow-origin");
        if (allowed !== ORIGIN && allowed !== "*") {
          this.note(
            who,
            "isn't given the answer to " +
              method +
              " " +
              target.replace(/\?.*/, "") +
              ": it allows " +
              (allowed === undefined ? "no origin" : JSON.stringify(allowed)) +
              ", not the sim's pages'",
          );
          reject(new TypeError("Failed to fetch"));
          return;
        }
        const exposed = new Set(
          String(headers.get("access-control-expose-headers") || "")
            .toLowerCase()
            .split(",")
            .map((name) => name.trim())
            .concat(READABLE),
        );
        resolve({
          ok: answer.status >= 200 && answer.status < 300,
          status: answer.status,
          headers: {
            get: (name) => {
              const lower = String(name).toLowerCase();
              const value = headers.get(lower);
              return value !== undefined &&
                (exposed.has(lower) || exposed.has("*"))
                ? value
                : null;
            },
          },
          text: () => Promise.resolve(answer.body),
        });
      }, ANSWER_MS);
    });
  }

  /**
   * Whether the sim's browser engine sends the request of who with sent,
   * headers of its own, which it asks SkyDemonConnect first: one that
   * doesn't allow the page's origin, the method and each header fails
   * the request. One without any goes as it is.
   */
  mayPost(who, method, target, sent) {
    const names = Object.keys(sent).map((name) => name.toLowerCase());
    if (method !== "POST" || names.length === 0) {
      return true;
    }
    const answer = this.server.answer(who, "OPTIONS", target, ORIGIN, {
      "Access-Control-Request-Method": method,
      "Access-Control-Request-Headers": names.join(","),
    });
    const listed = (name) =>
      String((answer && answer.headers[name]) || "")
        .toLowerCase()
        .split(",")
        .map((one) => one.trim());
    const may =
      !!answer &&
      answer.status >= 200 &&
      answer.status < 300 &&
      answer.headers["Access-Control-Allow-Origin"] === ORIGIN &&
      listed("Access-Control-Allow-Methods").includes(method.toLowerCase()) &&
      names.every((n) => listed("Access-Control-Allow-Headers").includes(n));
    if (answer && !may) {
      this.note(who, "may not send " + method + " " + target);
    }
    return may;
  }

  /** Notes what SkyDemonConnect logged since, in the timeline and its log. */
  takeLog() {
    for (const line of this.server.takeLog()) {
      this.skyDemonConnect.log.add(line);
    }
  }

  /**
   * Saves routes, one as planned in SkyDemon, see places.js, or a plan of
   * several, as SkyDemon saves them in one file: now, or more.ago seconds
   * ago, in the file more.file names, else the first route's name.
   */
  save(routes, more) {
    const plan = [].concat(routes);
    const o = Object.assign({ ago: 0, file: plan[0].name }, more);
    this.note(
      "SkyDemon",
      "saves " +
        o.file +
        ": " +
        plan.map((r) => r.name).join(", ") +
        (o.ago ? ", " + o.ago + " s ago" : ""),
    );
    this.server.save(plan, o.ago, o.file);
    this.takeLog();
    this.monitor.occasion();
  }

  /**
   * Runs the session until who, "EFB" or the avionics' name, got its next
   * answer of SkyDemonConnect's with the route, a minute at most.
   */
  async asked(who) {
    const asks = () => this.server.asks.get(who) || 0;
    const before = asks();
    for (let n = 0; asks() === before; n++) {
      if (n >= 600) {
        throw new Error(who + " didn't ask SkyDemonConnect for a minute");
      }
      await this.run(STEP_MS / 1000);
    }
  }

  /**
   * SkyDemonConnect's answers with the route can't be read from now on,
   * as those of a version the scripts don't know, or, not on, are as
   * they should be again: of the scripted stand-in alone.
   */
  unreadable(on) {
    this.note(
      "SkyDemonConnect",
      on ? "answers what can't be read" : "answers as it should again",
    );
    this.server.garble(on);
  }

  /** SkyDemonConnect quits. */
  quit() {
    this.note("SkyDemonConnect", "quits");
    this.server.stop();
    this.monitor.unsettled();
  }

  /**
   * SkyDemonConnect starts again: what it knew of the flight is gone. It
   * connects to the sim as it starts, so it knows where the aircraft is
   * before the scripts ask it next.
   */
  startAgain() {
    this.note("SkyDemonConnect", "starts");
    this.server.start();
    this.server.aircraft(this.sim);
    this.takeLog();
    this.monitor.unsettled();
  }

  /**
   * The pilot picks route number of the newest file in the tray's Route
   * for the avionics: of the real SkyDemonConnect alone, see served.js.
   */
  pick(number) {
    this.note("pilot", "picks route " + number + " in the tray");
    this.server.pick(number);
    this.takeLog();
    this.monitor.occasion();
  }

  /**
   * The pilot imports SimBrief's plan, a route as of places.js, as
   * SimBrief.flightplan: of the real SkyDemonConnect alone, see served.js.
   */
  importPlan(plan) {
    this.note("pilot", "imports SimBrief's plan " + plan.name);
    this.server.importPlan(plan);
    this.takeLog();
    this.monitor.occasion();
  }

  /**
   * MSFS restarts the flight, as from its pause menu: the aircraft is
   * back where the session started, cold and dark, and the instruments
   * go on running.
   */
  restartFlight() {
    this.note("MSFS", "restarts the flight");
    this.sim.restart(this.options.at);
    this.server.flightRestarted();
    this.takeLog();
    this.monitor.occasion();
  }

  /**
   * The EFB loads anew within the flight, its app with it, which keeps
   * nothing of its own: a page opened before is of the app gone.
   */
  reloadEfb() {
    this.note("MSFS", "loads the EFB anew");
    const { clock, efb: gone } = this;
    clock.waiting = clock.waiting.filter((t) => t.owner !== gone.name);
    this.efb = efb(this);
    this.monitor.occasion();
  }

  /**
   * MSFS moves the aircraft to to, { lat, lon }, e.g. an airport, within
   * the flight, as its airport selection does: it stands there as it
   * stood, and the instruments go on running. Where it stands now is
   * another stand, which the monitor sees by itself, see Monitor.stand.
   */
  move(to) {
    this.note("MSFS", "moves the aircraft" + (to.code ? " to " + to.code : ""));
    this.sim.moveTo(to);
  }

  /**
   * The pilot sets the sim's time of day on by seconds, or back, as in
   * MSFS's weather and time settings: the sim's UTC alone moves, not the
   * sim's time, UNCONFIRMED in the sim, and the flight goes on.
   */
  setClock(seconds) {
    this.note(
      "pilot",
      "sets the sim's clock " +
        (seconds < 0 ? "back" : "on") +
        " by " +
        Math.abs(seconds) +
        " s",
    );
    this.clock.setBy += seconds;
    this.monitor.clockSet();
  }

  /**
   * Starts the session: the EFB and the avionics load their scripts,
   * then MSFS starts the flight.
   */
  async start() {
    const o = this.options;
    const loads = [[o.efbAfter, () => (this.efb = efb(this))]];
    if (o.avionics) {
      loads.push([
        o.pluginAfter,
        () => (this.avionics = AVIONICS[o.avionics](this)),
      ]);
    }
    for (const [after, start] of loads.sort((a, b) => a[0] - b[0])) {
      await this.run(after - this.clock.seconds());
      start();
    }
    await this.run(FLIGHT_STARTS_S - this.clock.seconds());
    this.note("MSFS", "the flight starts");
    this.sim.setState(GAME_STATES.ingame);
    this.monitor.occasion();
  }

  /**
   * Runs the session for seconds of its time, a multiple of the
   * aircraft's step: the aircraft moves on each step, see Sim.step, and
   * the timers due fire in their order, each with all that follows of it
   * before the next. Each whole second, SkyDemonConnect is told where
   * the aircraft is, and the monitor checks, see Monitor.check.
   */
  async run(seconds) {
    if (this.running) {
      throw new Error(
        "a step before this one still runs: is its await missing?",
      );
    }
    this.running = true;
    try {
      const clock = this.clock;
      const end = clock.now + Math.round(seconds * 1000);
      await settled();
      for (;;) {
        const timer = clock.next();
        const due = timer ? timer.at : Infinity;
        if (Math.min(due, this.stepAt) > end) {
          break;
        }
        if (this.stepAt <= due) {
          clock.moveTo(this.stepAt);
          this.stepAt += STEP_MS;
          this.step();
        } else {
          const fn = clock.take(timer);
          try {
            fn();
          } catch (e) {
            this.fault(
              timer.owner,
              "threw from a timer: " + ((e && e.stack) || e),
            );
          }
          await settled();
        }
      }
      clock.moveTo(end);
    } finally {
      this.running = false;
    }
  }

  /** One step of the aircraft, and, each whole second, the checks. */
  step() {
    this.sim.step();
    if ((this.clock.now - EPOCH_MS) % 1000 !== 0) {
      return;
    }
    this.server.aircraft(this.sim);
    this.takeLog();
    this.monitor.check();
  }

  /**
   * Ends the session: SkyDemonConnect's last lines, a last check, and
   * whether the monitor saw what it watches, see Monitor.end.
   */
  finish() {
    this.takeLog();
    this.monitor.check();
    this.monitor.end();
  }

  /**
   * e, what failed the session, with the timeline of its last minutes,
   * so that it can be read without a debugger: those that led to a
   * broken invariant, or to the step a scenario failed at. Of a failure
   * that names when something was told that shouldn't have been, see
   * Channel.never, it is the timeline of the minutes around that time
   * instead: a scenario mostly asks once the flight is over.
   */
  explain(e) {
    const text = e instanceof Error ? e.message : String(e);
    const at =
      e instanceof Error && typeof e.toldAt === "number" ? e.toldAt : null;
    const out = new Error(
      text.replace(/\s+$/, "") +
        (at === null
          ? "\n\nThe session's last minutes, at " +
            this.clock.seconds() +
            " s (minutes:seconds, who, what):\n" +
            this.timeline.tail()
          : "\n\nThe session's minutes around " +
            clockText(at).trim() +
            " (minutes:seconds, who, what):\n" +
            this.timeline.around(at)),
    );
    // Where e failed, not where this was made.
    if (e instanceof Error && e.stack) {
      const frames = e.stack.split("\n").filter((l) => /^\s+at /.test(l));
      out.stack = out.message + "\n" + frames.join("\n");
    }
    return out;
  }
}

/**
 * Flies a session: body(world) is the scenario, what the pilot and the
 * world do and what the pilot is then shown, see World for options. It
 * fails as body does, or as an invariant breaks, see Monitor.check, with
 * the session's timeline.
 */
async function session(options, body) {
  const world = new World(options);
  const unhandled = (reason) =>
    world.fault(
      "a script",
      "left a promise's failure unhandled: " +
        ((reason && reason.stack) || reason),
    );
  // Only the session listens while it flies: node's test runner listens
  // too, and would fail the test at once with the failure alone, where
  // the monitor's next check fails it with the timeline.
  const others = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", unhandled);
  try {
    await world.start();
    await body(world);
    await settled();
    world.finish();
  } catch (e) {
    throw world.explain(e);
  } finally {
    process.removeListener("unhandledRejection", unhandled);
    for (const listener of others) {
      process.on("unhandledRejection", listener);
    }
    world.server.close();
    if (process.env.SIMTEST_TIMELINE) {
      process.stderr.write(world.timeline.all() + "\n\n");
    }
  }
}

module.exports = { World, session };
