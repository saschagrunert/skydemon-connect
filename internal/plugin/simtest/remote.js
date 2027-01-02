/**
 * The real SkyDemonConnect of the simulation's second tier: the route
 * server and the flight tracker of the Go test that started this
 * process, see sim_test.go, asked over its standard input and output.
 *
 * Each request is one line of JSON on the standard output, with the
 * session's time, and each answer one line on the standard input. The
 * Go side moves its own clock on to that time before it does what is
 * asked, so both have the same time. The answer is waited for before
 * anything else happens here, so nothing moves in between.
 */
"use strict";

const fs = require("node:fs");
const { Scripted, PLUGIN_FRESH_MS } = require("./scripted.js");

// The chunks the answers are read in, and how long a read that has none
// yet waits before the next, in milliseconds, should the standard input
// not block.
const CHUNK = 65536;
const AGAIN_MS = 1;

// The headers by which an answer lets a page of another origin read it,
// and those of its headers it exposes, see World.fetch.
const ALLOWING = [
  "Vary",
  "Access-Control-Allow-Origin",
  "Access-Control-Expose-Headers",
];

// And those by which it lets that page send a POST with a header of its
// own, see World.mayPost.
const ALLOWING_POST = [
  "Access-Control-Allow-Methods",
  "Access-Control-Allow-Headers",
];

class Remote {
  /**
   * SkyDemonConnect, started on clock, the session's, with token, the
   * one it installed with the scripts.
   */
  constructor(clock, token) {
    this.clock = clock;
    this.token = token;
    this.up = false;
    // As Scripted's.
    this.answered = new Map();
    this.asks = new Map();
    // A scripted stand-in, asked what the real one is, and for how long
    // the real one counts the route plugin as asking, in milliseconds,
    // as its start tells: see inStep.
    this.standIn = new Scripted(clock);
    // pages are the lengths of what the EFB app handed over for its page's
    // window in the PC's browser.
    this.pages = [];
    this.pluginFreshMs = 0;
    // What of the standard input is read but not yet taken, and the
    // lines SkyDemonConnect logged that the session hasn't taken yet.
    this.read = "";
    this.lines = [];
    this.buffer = Buffer.alloc(CHUNK);
    this.sleeper = new Int32Array(new SharedArrayBuffer(4));
    this.start();
  }

  /**
   * Asks the Go side to do what, with the values of more, at the
   * session's time, and returns its answer. What SkyDemonConnect logged
   * meanwhile is kept for takeLog.
   */
  ask(what, more) {
    const request = Object.assign({ at: this.clock.now, op: what }, more);
    fs.writeSync(1, JSON.stringify(request) + "\n");
    const reply = JSON.parse(this.line());
    if (reply.error) {
      throw new Error("the Go side failed to " + what + ": " + reply.error);
    }
    this.lines.push(...(reply.log || []));
    return reply;
  }

  /** The next line of the standard input, waited for. */
  line() {
    for (;;) {
      const end = this.read.indexOf("\n");
      if (end >= 0) {
        const line = this.read.slice(0, end);
        this.read = this.read.slice(end + 1);
        return line;
      }
      let n;
      try {
        n = fs.readSync(0, this.buffer, 0, CHUNK, null);
      } catch (e) {
        // A standard input that doesn't block has nothing yet.
        if (e.code !== "EAGAIN") {
          throw e;
        }
        Atomics.wait(this.sleeper, 0, 0, AGAIN_MS);
        continue;
      }
      if (n === 0) {
        throw new Error("the Go side closed its end");
      }
      this.read += this.buffer.toString("utf8", 0, n);
    }
  }

  /**
   * Saves routes, a plan of one or more, as SkyDemon does, ago seconds
   * ago, as the file of name in its Routes folder.
   */
  save(routes, ago, name) {
    this.ask("save", { file: name, ago, routes });
  }

  /**
   * Imports SimBrief's plan, a route.
   */
  importPlan(plan) {
    this.ask("import", { routes: [plan] });
  }

  /**
   * SimBrief's latest plan from now on, a route, which the EFB app
   * imports.
   */
  latestPlan(plan) {
    this.ask("plan", { routes: [plan] });
  }

  /** SkyDemonConnect has a list of the whole world's airports now. */
  wholeWorld() {
    this.ask("world");
  }

  /**
   * Picks the route numbered number of the newest file to be handed out,
   * as the pilot does in the tray.
   */
  pick(number) {
    this.ask("pick", { number });
  }

  stop() {
    this.up = false;
    this.ask("stop");
  }

  start() {
    this.pluginFreshMs = this.ask("start", { token: this.token }).pluginFreshMs;
    this.up = true;
  }

  flightRestarted() {
    this.ask("flight");
  }

  /** The real one answers as it does: see Scripted.garble. */
  garble() {
    throw new Error(
      "only the scripted stand-in for SkyDemonConnect answers what can't be read",
    );
  }

  /** Tells where the aircraft of sim is, as the sim tells SkyDemonConnect. */
  aircraft(sim) {
    const v = sim.vars;
    this.ask("aircraft", {
      lat: v["PLANE LATITUDE"],
      lon: v["PLANE LONGITUDE"],
      altFt: v["PLANE ALTITUDE"],
      knots: v["GROUND VELOCITY"],
      track: v["GPS GROUND TRUE TRACK"],
      onGround: sim.onGround(),
    });
  }

  /**
   * What the page's window in the PC's browser is told as it asks, as its
   * page.js does: { news, page }, page "" for none; null while
   * SkyDemonConnect doesn't run.
   */
  look() {
    const { refused, headers, body } = this.ask("look");
    return refused
      ? null
      : { news: headers["Skydemonconnect-News"], page: body || "" };
  }

  /**
   * Sends tap, a tap on the page in that window, as WindowSender has it,
   * named id, as its page.js does; tapped tells how SkyDemonConnect
   * answered it, 0 while it hasn't.
   */
  tap(id, tap) {
    this.ask("tap", {
      id,
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:49081",
        "Skydemonconnect-Window": "1",
      },
      body: JSON.stringify(Object.assign({ id }, tap)),
    });
  }

  tapped(id) {
    return this.ask("tapped", { id }).status || 0;
  }

  /**
   * Answers the request of who for target, see Scripted.answer: null
   * while SkyDemonConnect doesn't run.
   */
  answer(who, method, target, origin, headers = {}, body = "") {
    const reply = this.ask("http", { method, target, origin, headers, body });
    if (body !== "" && target.startsWith("/efb-page?")) {
      this.pages.push(body.length);
    }
    if (reply.refused) {
      return null;
    }
    if (target.startsWith("/route?")) {
      this.answered.set(who, routeId(reply));
      this.asks.set(who, (this.asks.get(who) || 0) + 1);
    }
    this.inStep(who, method, target, origin, reply);
    return {
      status: reply.status,
      headers: reply.headers || {},
      body: reply.body || "",
    };
  }

  /**
   * Fails unless the scripted stand-in is in step with the real one in
   * what it copies of it by hand, see scripted.js, as reply, the real
   * one's answer to the request of who, tells: how long the route plugin
   * counts as asking, the headers by which an answer for the route or an
   * airport's FIS lets a page read it, or have the route plugin asked with
   * a tap, and what it says of a FIS, where
   * the real one answers a request for one. The first tier flies against
   * the copies alone, and nothing else would tell that the real one has
   * changed.
   */
  inStep(who, method, target, origin, reply) {
    const path = target.replace(/\?.*/, "");
    const differs = (what, real, copy) => {
      if (real !== copy) {
        throw new Error(
          "the stand-in for SkyDemonConnect has " +
            what +
            " as " +
            JSON.stringify(copy) +
            ", the real one as " +
            JSON.stringify(real) +
            ": bring scripted.js in step with internal/routeserver",
        );
      }
    };
    differs(
      "how long the route plugin counts as asking, in milliseconds,",
      this.pluginFreshMs,
      PLUGIN_FRESH_MS,
    );
    const tap = method === "OPTIONS" && path === "/ask-plugin";
    if (!tap && (method !== "GET" || (path !== "/route" && path !== "/fis"))) {
      return;
    }
    const copy = this.standIn.answer(who, method, target, origin);
    for (const name of ALLOWING.concat(tap ? ALLOWING_POST : [])) {
      differs(
        "the header " + name + " of an answer to " + path,
        reply.headers[name],
        copy.headers[name],
      );
    }
    // Not what the real one says of a request it refuses, e.g. one
    // without a position: the stand-in answers any.
    if (path === "/fis" && reply.status === 200) {
      differs("an answer to " + path, reply.body, copy.body);
    }
  }

  takeLog() {
    const lines = this.lines;
    this.lines = [];
    return lines;
  }

  /** Nothing to end here: the process that started this one ends it. */
  close() {}
}

/**
 * The ID of the route of reply, an answer to a request for it, "" for
 * none.
 */
function routeId(reply) {
  if (reply.status !== 200) {
    return "";
  }
  try {
    return String(JSON.parse(reply.body).id || "");
  } catch {
    return "";
  }
}

module.exports = { Remote };
