/**
 * What a simulated flight session tells, in the order it came: the
 * timeline of all of it, which a failure prints, the channels a scenario
 * asks what the pilot was shown, e.g. the MFD's messages, and each
 * script's log, which knows the errors in it.
 */
"use strict";

// How much of the timeline a failure prints, in seconds, and in lines at
// most: the last minutes, which hold what led to it.
const TAIL_S = 240;
const TAIL_LINES = 400;

// How much of it a failure prints that names a time, e.g. when the MFD
// told what it never should, in seconds around that time: the minutes
// before it, which hold what led to it, and the one after it.
const BEFORE_S = 180;
const AFTER_S = 60;

// How many of a channel's texts a failure lists at most: the last ones.
const LISTED = 20;

/** s seconds of a session as the timeline shows them, e.g. "12:07.5". */
function clockText(s) {
  const tenths = Math.round(s * 10);
  const whole = Math.floor(tenths / 10);
  return (
    String(Math.floor(whole / 60)).padStart(2, "0") +
    ":" +
    String(whole % 60).padStart(2, "0") +
    (tenths % 10 ? "." + (tenths % 10) : "  ")
  );
}

/** Who said what, and when, in a session, see World.note. */
class Timeline {
  /** @param {() => number} seconds the session's time, in seconds */
  constructor(seconds) {
    this.seconds = seconds;
    // { t, who, what }, in order.
    this.entries = [];
  }

  note(who, what) {
    this.entries.push({ t: this.seconds(), who, what });
  }

  /**
   * The entries of the last TAIL_S, TAIL_LINES at most, a line each, for
   * a failure's message.
   */
  tail() {
    const from = this.seconds() - TAIL_S;
    return lines(this.entries.filter((e) => e.t >= from).slice(-TAIL_LINES));
  }

  /**
   * The entries around at, seconds of the session, a line each, for the
   * message of a failure that names that time: those of the BEFORE_S
   * before it and of the AFTER_S after it, TAIL_LINES at most of each.
   */
  around(at) {
    const before = this.entries.filter(
      (e) => e.t >= at - BEFORE_S && e.t <= at,
    );
    const after = this.entries.filter((e) => e.t > at && e.t <= at + AFTER_S);
    return lines(before.slice(-TAIL_LINES).concat(after.slice(0, TAIL_LINES)));
  }

  /** All of it, a line each. */
  all() {
    return lines(this.entries);
  }
}

/** entries of a timeline as text: when, who and what, a line each. */
function lines(entries) {
  return entries
    .map(
      (e) =>
        clockText(e.t) +
        "  " +
        e.who.padEnd(18) +
        " " +
        e.what.replace(/\n/g, "\n" + " ".repeat(28)),
    )
    .join("\n");
}

/**
 * The texts of one place that tells the pilot, or the log, something, in
 * order, e.g. the MFD's messages. A scenario asks them in the order they
 * came: each text found is looked for after the one found before it.
 */
class Channel {
  /**
   * who names the channel in the timeline. whole: a text asked for is the
   * whole text, else a part of it, as of a log's line; prefix, what a
   * whole text may start with besides, e.g. the MFD's "SkyDemonConnect: ".
   */
  constructor(timeline, who, whole, prefix = "") {
    this.timeline = timeline;
    this.who = who;
    this.whole = whole;
    this.prefix = prefix;
    // { t, text }, in order; from: the first one not yet asked past.
    this.texts = [];
    this.from = 0;
  }

  /** Takes text as the channel's next. */
  add(text) {
    this.texts.push({ t: this.timeline.seconds(), text });
    this.timeline.note(this.who, text);
  }

  /** The text told last, "" before any. */
  get last() {
    const n = this.texts.length;
    return n > 0 ? this.texts[n - 1].text : "";
  }

  /** Whether text is what, a string or a RegExp, see the constructor. */
  is(text, what) {
    if (what instanceof RegExp) {
      return what.test(text);
    }
    if (!this.whole) {
      return text.includes(what);
    }
    return text === what || (this.prefix !== "" && text === this.prefix + what);
  }

  /** How many of the texts so far are what. */
  count(what) {
    return this.texts.filter((e) => this.is(e.text, what)).length;
  }

  /**
   * Fails unless a text since the one found last is what. That text is
   * the one found last from then on.
   */
  told(what) {
    for (let i = this.from; i < this.texts.length; i++) {
      if (this.is(this.texts[i].text, what)) {
        this.from = i + 1;
        return;
      }
    }
    throw new Error(
      this.who +
        " didn't tell " +
        this.show(what) +
        this.since() +
        ". It told:\n" +
        this.listed(this.from),
    );
  }

  /**
   * Fails if a text since the one found last is what: with when it was
   * told, see toldAt.
   */
  toldNoMore(what) {
    const found = this.texts.find(
      (e, i) => i >= this.from && this.is(e.text, what),
    );
    if (found) {
      throw toldAt(
        found.t,
        this.who +
          " told " +
          this.show(what) +
          " at " +
          clockText(found.t).trim() +
          this.since() +
          ". It told:\n" +
          this.listed(this.from),
      );
    }
  }

  /** Fails if any text so far is what: with when it was told, see toldAt. */
  never(what) {
    const found = this.texts.find((e) => this.is(e.text, what));
    if (found) {
      throw toldAt(
        found.t,
        this.who +
          " told " +
          this.show(what) +
          " at " +
          clockText(found.t).trim() +
          ", which it never should",
      );
    }
  }

  show(what) {
    return what instanceof RegExp ? String(what) : JSON.stringify(what);
  }

  since() {
    const before = this.from > 0 ? this.texts[this.from - 1] : null;
    return before ? " after " + clockText(before.t).trim() : "";
  }

  /** The texts from the one of index from on, the last LISTED of them. */
  listed(from) {
    const texts = this.texts.slice(from);
    const lines = texts
      .slice(-LISTED)
      .map((e) => "  " + clockText(e.t) + " " + e.text);
    if (texts.length > LISTED) {
      lines.unshift("  … and " + (texts.length - LISTED) + " before");
    }
    return lines.length > 0 ? lines.join("\n") : "  nothing";
  }
}

/**
 * An error of message for a text told at t, seconds of the session, that
 * shouldn't have been: its toldAt is that time, around which the session
 * then tells its timeline, see World.explain, not its last minutes.
 */
function toldAt(t, message) {
  const e = new Error(message);
  e.toldAt = t;
  // Where the scenario asked, not where this was made.
  Error.captureStackTrace(e, toldAt);
  return e;
}

/**
 * The lines a script logs, see World.console: a channel that knows which
 * of them the script logged as errors, by console.error. Such a line
 * fails the session, see Monitor.logs, unless its scenario said before
 * that it expects it, see expectError.
 */
class Log extends Channel {
  /** who is whose script logs, e.g. "EFB". */
  constructor(timeline, who) {
    super(timeline, who + " log", false);
    this.script = who;
    // What the scenario expects of errors, each { what, met }: met, that
    // an error line was it.
    this.expected = [];
  }

  /**
   * Takes text as the log's next line, one logged as an error: the
   * timeline tells it as the script's error.
   */
  addError(text) {
    this.texts.push({ t: this.timeline.seconds(), text, error: true });
    this.timeline.note(this.script + " error", text);
  }

  /**
   * Says that the session expects the script to log an error that is
   * what, see Channel.is, from now on, once or more often: say so before
   * the step it comes in. A session that ends without one fails too, see
   * unmet.
   */
  expectError(what) {
    this.expected.push({ what, met: false });
  }

  /**
   * As expectError, of an error that needn't come, e.g. in a random
   * flight.
   */
  mayError(what) {
    this.expected.push({ what, met: true });
  }

  /** Whether text, a line logged as an error, is one the scenario expects. */
  expects(text) {
    const found = this.expected.filter((e) => this.is(text, e.what));
    for (const e of found) {
      e.met = true;
    }
    return found.length > 0;
  }

  /** The errors the scenario expects that weren't logged, as show has them. */
  unmet() {
    return this.expected.filter((e) => !e.met).map((e) => this.show(e.what));
  }
}

module.exports = { Timeline, Channel, Log, clockText };
