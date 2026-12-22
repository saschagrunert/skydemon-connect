/**
 * The clock of a simulated flight session.
 *
 * The sim, the EFB app, the route plugin and SkyDemonConnect share one
 * virtual time. Their timers fire on it, in order, as the session runs:
 * see world.js. No real time passes, so an hour of flight takes as long
 * as the scripts' own work in it.
 */
"use strict";

// When a session starts, in milliseconds since 1970: 2000-01-01 00:00
// UTC. A testing/synctest bubble of Go starts at that time too, so the
// Go side of the simulation's second tier has the same clock.
const EPOCH_MS = Date.UTC(2000, 0, 1);

// The most timers that may fire without the time moving on. A script
// that sets a timer of no delay again and again would hang the session.
const MAX_AT_ONCE = 10000;

class Clock {
  constructor() {
    this.now = EPOCH_MS;
    // The timers waiting: { id, set, at, every, owner, fn }, set counting
    // them as they were set. They are few, so the next one is found by
    // looking at all of them.
    this.waiting = [];
    this.sets = 0;
    // atOnce counts the timers fired since the time last moved on.
    this.atOnce = 0;
    this.firedAt = EPOCH_MS;
    // setBy: how much the sim's UTC was set, in seconds, see zulu.
    this.setBy = 0;
  }

  /** The seconds since the session started. */
  seconds() {
    return (this.now - EPOCH_MS) / 1000;
  }

  /**
   * The sim's UTC, in seconds of the day, as its E:ZULU TIME tells it:
   * the clock's, but for how much the pilot set it, see setBy.
   */
  zulu() {
    const ms = this.now + Math.round(this.setBy * 1000);
    return (((ms % 86400000) + 86400000) % 86400000) / 1000;
  }

  /**
   * setTimeout, setInterval and their clears on this clock, for owner,
   * e.g. "EFB": a timer's owner is told when its callback throws.
   */
  timers(owner) {
    const set = (fn, ms, repeat, args) => {
      const delay = Math.max(0, Number(ms) || 0);
      const id = ++this.sets;
      this.waiting.push({
        id,
        set: id,
        at: this.now + delay,
        every: repeat ? Math.max(1, delay) : 0,
        owner,
        fn: () => fn(...args),
      });
      return id;
    };
    const clear = (id) => {
      const i = this.waiting.findIndex((t) => t.id === id);
      if (i >= 0) {
        this.waiting.splice(i, 1);
      }
    };
    return {
      setTimeout: (fn, ms, ...args) => set(fn, ms, false, args),
      clearTimeout: clear,
      setInterval: (fn, ms, ...args) => set(fn, ms, true, args),
      clearInterval: clear,
    };
  }

  /**
   * A Date whose now, and whose date made without arguments, are this
   * clock's.
   */
  date() {
    const clock = this;
    return class SimDate extends Date {
      constructor(...args) {
        if (args.length === 0) {
          super(clock.now);
        } else {
          super(...args);
        }
      }

      static now() {
        return clock.now;
      }
    };
  }

  /**
   * The timer that fires next, null without one: the earliest, and of
   * those of the same time the one set first.
   */
  next() {
    let first = null;
    for (const t of this.waiting) {
      if (
        !first ||
        t.at < first.at ||
        (t.at === first.at && t.set < first.set)
      ) {
        first = t;
      }
    }
    return first;
  }

  /**
   * Takes timer, the next one, off the waiting ones, or sets it again if
   * it repeats, moves the time on to it, and returns its callback to
   * call.
   */
  take(timer) {
    const due = timer.at;
    if (timer.every) {
      timer.at = due + timer.every;
      // As one set anew, after those waiting for the same time.
      timer.set = ++this.sets;
    } else {
      this.waiting.splice(this.waiting.indexOf(timer), 1);
    }
    this.moveTo(Math.max(this.now, due));
    if (this.firedAt !== this.now) {
      this.firedAt = this.now;
      this.atOnce = 0;
    }
    if (++this.atOnce > MAX_AT_ONCE) {
      throw new Error(
        "more than " +
          MAX_AT_ONCE +
          " timers fired at " +
          this.seconds() +
          " s without the time moving on, the last one " +
          timer.owner +
          "'s",
      );
    }
    return timer.fn;
  }

  /** Moves the time on to ms, never back. */
  moveTo(ms) {
    if (ms < this.now) {
      throw new Error(
        "the clock would go back, from " + this.now + " to " + ms,
      );
    }
    this.now = ms;
  }
}

module.exports = { Clock, EPOCH_MS };
