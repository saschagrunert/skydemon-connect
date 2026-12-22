/**
 * What holds in every simulated flight, checked each second of it: see
 * Monitor.check. A scenario needn't ask for any of it, and one that
 * breaks fails the session with its timeline. So does a session that
 * ends without the monitor having seen what it watches, see Monitor.end:
 * a check that reads a line of a log, or a field of a script, would pass
 * for nothing once the line or the field has another name.
 */
"use strict";

const scripts = require("./adapter.js");
const { distanceNm } = require("./sim.js");

// The block times in the order they come in a flight. The engine's stop
// isn't one of them: a pilot may stop it while still rolling.
const ORDER = ["engineStart", "offBlocks", "takeoff", "landing", "onBlocks"];

// How long the EFB app and the route plugin may disagree on whether the
// newest route counts, in seconds: each decides with its own answer, and
// they ask every three seconds, not at the same time.
const AGREE_S = 10;

// How long after SkyDemonConnect didn't answer the two needn't agree, in
// seconds. They ask only every 30 s while it is down, and the EFB app
// then waits another 43 s, see its settleUntil, before it decides
// anything by itself.
const SETTLE_S = 90;

// How long after the pilot set the sim's clock the scripts' block times
// may not have moved with it yet, in seconds: each looks every second.
const FOLLOW_S = 2;

const DAY_MS = 86400000;

// What a line a script logs as any other, not as an error, holds of an
// error the engine threw, which the script caught and told on: one of
// the engine's own names or texts, or a stack.
const UNCAUGHT = new RegExp(
  [
    "\\b(Type|Reference|Range|Syntax)Error\\b",
    "is not a function",
    "is not defined",
    "is not iterable",
    "is not a constructor",
    "Cannot (read|set) (property|properties)",
    "(undefined|null) is not",
    "Maximum call stack",
    "\\n\\s+at .+:\\d+:\\d+",
  ].join("|"),
);

// What each script logs as a cockpit set-up starts to set the cockpit,
// and what the pilot is shown once one set it, on the MFD and on the EFB
// app's page: not of what a route saved again sets again, which starts
// with no such line.
const SETUP_STARTED = "Cockpit set-up started";
const SETUP_SHOWN = {
  mfd: /^SkyDemonConnect: Cockpit set: /,
  page: /^Cockpit set \d\d:\d\dZ/,
};

// How long both scripts may have the same route, in seconds, before each
// must have decided once whether it counts: far longer than either
// takes, see AGREE_S.
const DECIDED_S = 30;

// How far the aircraft may be from where it was a second before, on the
// ground, in NM, before MSFS must have moved it, e.g. by its airport
// selection: rolling at 100 kt, it gets 0.03 NM far.
const MOVED_NM = 1;

// How long the aircraft must have been off the ground, in seconds,
// before each script must have noted a takeoff: longer than the few
// seconds either takes to tell one.
const FLOWN_S = 10;

class Monitor {
  /**
   * A monitor of world, a session. adapter is what it asks the scripts
   * by, see adapter.js, unless a test gives its own.
   */
  constructor(world, adapter = scripts) {
    this.world = world;
    this.adapter = adapter;
    // seen: how many log lines of each script were looked at.
    this.seen = new Map();
    // disagreeing: since when the two scripts disagree, in seconds, null
    // while they don't; quietUntil: until when they needn't agree.
    // clockSetAt is when the pilot last set the sim's clock, in seconds.
    this.disagreeing = null;
    this.quietUntil = 0;
    this.clockSetAt = -Infinity;
    // What went to the avionics, and which set-ups started, since the
    // pilot last gave occasion for one, see occasion: each a line of the
    // timeline. inAir: the loads and sends seen off the ground.
    this.routes = [];
    this.setups = [];
    this.counted = { loads: 0, sends: 0, inAir: 0 };
    // asked: the pilot answered LOAD, or tapped Send to avionics, and
    // nothing was loaded or sent since.
    this.asked = false;
    // tapped: the pilot tapped Set up the cockpit now since the set-ups
    // were last counted from none, which may follow one of a load tapped
    // right before or after it: see occasion.
    this.tapped = false;
    // Whether the aircraft was on the ground at the last check, and
    // where it was, { lat, lon }, null before one: see stand.
    this.wasOnGround = true;
    this.wasAt = null;
    // What the monitor saw of what it watches, see end: started, the
    // scripts a set-up start was seen of; compared, for how many seconds
    // the two had the same route, and decided, which of them then said
    // once whether it counts; flown, for how many seconds the aircraft
    // was off the ground, and tookOff, whose block times had a takeoff.
    this.saw = {
      started: new Set(),
      compared: 0,
      decided: new Set(),
      flown: 0,
      tookOff: new Set(),
    };
  }

  /**
   * Notes that the pilot gave occasion for a route to go to the avionics,
   * or for a set-up, once more where the aircraft stands: a route saved
   * in SkyDemon, a flight MSFS started or restarted, or, asked, the
   * pilot's own LOAD or tap on Send to avionics or Load in the G1000; or,
   * tapped, a tap on Set up the cockpit now, for a set-up alone.
   */
  occasion(asked, tapped) {
    if (!tapped) {
      this.routes = [];
    }
    this.setups = [];
    this.asked = this.asked || !!asked;
    this.tapped = !!tapped || (this.tapped && !!asked);
  }

  /**
   * Notes that the avionics emptied their flight plan as their power went
   * off, see garmin.js: a route may go there once more, but the cockpit
   * isn't to be set up again.
   */
  emptied() {
    this.atOneStand();
    this.routes = [];
  }

  /** Notes that SkyDemonConnect doesn't answer, or only just does again. */
  unsettled() {
    this.quietUntil = this.world.clock.seconds() + SETTLE_S;
    this.disagreeing = null;
  }

  /** Notes that the pilot set the sim's clock, see World.setClock. */
  clockSet() {
    this.clockSetAt = this.world.clock.seconds();
  }

  /**
   * Checks what holds in every flight, and throws at the first that
   * doesn't:
   *
   *  1. Neither script threw, left a promise's failure unhandled, logged
   *     an error its scenario didn't expect, see Log.expectError, or
   *     logged an error of the engine's as any other line.
   *  2. The block times of each are in the order of a flight, and none is
   *     from before the session started, also over midnight and once the
   *     pilot set the sim's clock.
   *  3. Once both decided whether the newest route counts for the
   *     flight, they agree, but for the seconds one poll takes.
   *  4. At one stand, a route goes to the avionics once, loaded by the
   *     route plugin or sent by the EFB app, and the cockpit is set up
   *     once, unless the pilot gave occasion for more, see occasion, or
   *     the avionics emptied their flight plan, see emptied. A
   *     stand ends where the aircraft leaves the ground, or where MSFS
   *     moves it, see stand.
   *  5. In the air, nothing goes to the avionics without the pilot's
   *     LOAD or tap.
   */
  check() {
    this.stand();
    this.logs();
    const faults = this.world.faults;
    if (faults.length > 0) {
      throw new Error("a script failed: " + faults.join("; "));
    }
    this.blockTimes();
    this.agreement();
    this.atOneStand();
  }

  /**
   * Notes where the aircraft left its stand, for the fourth check. Off
   * the ground, its next landing is another stand. So is where it stands
   * once MSFS moved it on the ground, e.g. by its airport selection:
   * farther within a second than an aircraft rolls, see MOVED_NM. What
   * the scripts did since the last check counts for where the aircraft
   * is now.
   */
  stand() {
    const sim = this.world.sim;
    const onGround = sim.onGround();
    const at = sim.position();
    const moved =
      onGround && this.wasAt !== null && distanceNm(this.wasAt, at) > MOVED_NM;
    if (this.wasOnGround && (!onGround || moved)) {
      this.routes = [];
      this.setups = [];
      this.tapped = false;
    }
    this.wasOnGround = onGround;
    this.wasAt = at;
  }

  /** Looks at the lines the scripts logged since the last check. */
  logs() {
    for (const [who, log] of this.world.logs) {
      const from = this.seen.get(who) || 0;
      this.seen.set(who, log.texts.length);
      for (const { text, error } of log.texts.slice(from)) {
        if (error && !log.expects(text)) {
          this.world.fault(
            who,
            "logged an error its scenario doesn't expect: " +
              JSON.stringify(text),
          );
        } else if (!error && UNCAUGHT.test(text)) {
          this.world.fault(who, "logged " + JSON.stringify(text));
        }
        if (text.startsWith(SETUP_STARTED)) {
          this.setups.push(who + " set-up");
          this.saw.started.add(who);
        }
      }
    }
  }

  /** The block times of each script that runs, each [whose, times]. */
  times() {
    const w = this.world;
    const all = [];
    if (w.efb) {
      all.push(["the EFB app's", w.efb.times()]);
    }
    if (w.avionics) {
      all.push([
        "the route plugin's",
        this.adapter.pluginTimes(w.avionics.plugin),
      ]);
    }
    return all;
  }

  blockTimes() {
    const clock = this.world.clock;
    if (!this.world.sim.onGround()) {
      this.saw.flown++;
    }
    const followed = clock.seconds() - this.clockSetAt >= FOLLOW_S;
    // How long ago a time of day was, in milliseconds.
    const ago = (at) =>
      ((Math.round((clock.zulu() - at) * 1000) % DAY_MS) + DAY_MS) % DAY_MS;
    for (const [whose, times] of this.times()) {
      for (const name of ORDER) {
        if (times[name] !== null && typeof times[name] !== "number") {
          throw new Error(
            whose +
              " block times have no " +
              name +
              ", which the monitor reads: " +
              JSON.stringify(times),
          );
        }
      }
      if (times.takeoff !== null) {
        this.saw.tookOff.add(whose);
      }
      const set = followed ? ORDER.filter((name) => times[name] !== null) : [];
      for (const name of set) {
        if (ago(times[name]) > clock.seconds() * 1000) {
          throw new Error(
            whose +
              " block times have for " +
              name +
              " a time from before the session started: " +
              JSON.stringify(times),
          );
        }
      }
      for (let i = 1; i < set.length; i++) {
        if (ago(times[set[i]]) > ago(times[set[i - 1]])) {
          throw new Error(
            whose +
              " block times are out of order, " +
              set[i] +
              " before " +
              set[i - 1] +
              ": " +
              JSON.stringify(times),
          );
        }
      }
    }
  }

  agreement() {
    const w = this.world;
    const now = w.clock.seconds();
    if (!w.server.up) {
      this.unsettled();
    }
    if (!w.efb || !w.avionics || now < this.quietUntil) {
      this.disagreeing = null;
      return;
    }
    const id = w.server.answered.get(w.efb.name);
    if (!id || id !== w.server.answered.get(w.avionics.name)) {
      this.disagreeing = null;
      return;
    }
    const efb = this.adapter.efbCounts(w.efb.app, id);
    const plugin = this.adapter.pluginCounts(w.avionics.plugin, id);
    this.saw.compared++;
    if (efb !== null) {
      this.saw.decided.add("the EFB app");
    }
    if (plugin !== null) {
      this.saw.decided.add("the route plugin");
    }
    if (efb === null || plugin === null || efb === plugin) {
      this.disagreeing = null;
      return;
    }
    if (this.disagreeing === null) {
      this.disagreeing = now;
    }
    if (now - this.disagreeing > AGREE_S) {
      const says = (counts) => (counts ? "it counts" : "it doesn't");
      throw new Error(
        "the EFB app and the route plugin disagree for more than " +
          AGREE_S +
          " s on whether the newest route counts for the flight: the EFB app says " +
          says(efb) +
          ", the route plugin says " +
          says(plugin),
      );
    }
  }

  atOneStand() {
    const w = this.world;
    const loads = w.avionics ? w.avionics.loads : 0;
    const sends = w.efb ? w.efb.sent.length : 0;
    for (let n = this.counted.loads; n < loads; n++) {
      this.routes.push("loaded by the " + w.avionics.name);
    }
    for (let n = this.counted.sends; n < sends; n++) {
      this.routes.push("sent by the EFB app");
    }
    const inAir =
      (w.avionics ? w.avionics.inAir : 0) + (w.efb ? w.efb.inAir : 0);
    const took = loads + sends - this.counted.loads - this.counted.sends;
    if (inAir > this.counted.inAir && !this.asked) {
      throw new Error(
        "a route went to the avionics in the air without the pilot's LOAD or tap",
      );
    }
    if (took > 0) {
      this.asked = false;
    }
    this.counted = { loads, sends, inAir };

    if (this.routes.length > 1) {
      throw new Error(
        "a route went to the avionics " +
          this.routes.length +
          " times at one stand, without the pilot's doing: " +
          this.routes.join(", then "),
      );
    }
    if (this.setups.length > (this.tapped ? 2 : 1)) {
      throw new Error(
        "the cockpit was set up " +
          this.setups.length +
          " times at one stand, without the pilot's doing: " +
          this.setups.join(", then "),
      );
    }
  }

  /**
   * Ends the session's checks, and throws unless the monitor saw what
   * it watches where there was something to see:
   *
   *  - each error the scenario said it expects, see Log.expectError;
   *  - a takeoff in the block times of each script, of an aircraft that
   *    flew, but in a flight begun in the air, see World;
   *  - of each script, once, whether the newest route counts, where both
   *    had the same one for a while;
   *  - the start of a set-up in the log of each script that showed the
   *    pilot one done.
   */
  end() {
    const w = this.world;
    for (const [who, log] of w.logs) {
      const unmet = log.unmet();
      if (unmet.length > 0) {
        throw new Error(
          "the scenario expects " +
            who +
            " to log an error it didn't log: " +
            unmet.join(", "),
        );
      }
    }
    const unseen = (what) =>
      new Error(
        "the monitor saw no " +
          what +
          ": can it still see what it watches? See monitor.js and adapter.js",
      );
    if (this.saw.flown >= FLOWN_S && !w.begunInAir) {
      for (const [whose] of this.times()) {
        if (!this.saw.tookOff.has(whose)) {
          throw unseen(
            "takeoff in " +
              whose +
              " block times, in " +
              this.saw.flown +
              " s off the ground",
          );
        }
      }
    }
    if (this.saw.compared >= DECIDED_S) {
      for (const who of ["the EFB app", "the route plugin"]) {
        if (!this.saw.decided.has(who)) {
          throw unseen(
            "decision of " +
              who +
              "'s on whether the newest route counts, in " +
              this.saw.compared +
              " s in which both had the same",
          );
        }
      }
    }
    const shown = [];
    if (w.avionics && w.avionics.mfd.count(SETUP_SHOWN.mfd) > 0) {
      shown.push(w.avionics.name);
    }
    if (w.efb && w.efb.setup.count(SETUP_SHOWN.page) > 0) {
      shown.push(w.efb.name);
    }
    for (const who of shown) {
      if (!this.saw.started.has(who)) {
        throw unseen(
          "line " +
            JSON.stringify(SETUP_STARTED) +
            " in the " +
            who +
            "'s log, though it showed the pilot a set-up done",
        );
      }
    }
  }
}

module.exports = { Monitor };
