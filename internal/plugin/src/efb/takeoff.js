  // ---- The takeoff in stars ----------------------------------------------

  // What is kept of a takeoff, see TakeoffWatch: ROLL_LOOKS looks of its roll
  // at most, from the last one at ROLL_KT or less on, and those in the air up
  // to TRACK_FT above the ground, for TRACK_S at most. The centre line counts
  // from CENTRE_KT on, once lined up. The nose is up from NOSE_DEG on above
  // where it was at the lowest in the roll.
  const ROLL_KT = 10;
  const ROLL_LOOKS = 300;
  const TRACK_FT = 500;
  const TRACK_S = 180;
  const CENTRE_KT = 30;
  const NOSE_DEG = 2;
  // What costs a star: to rotate or lift off by more than EARLY_KT slower than
  // the handbook's slowest, two by more than VERY_EARLY_KT; to rotate by more
  // than LATE_KT faster than its fastest, or lift off by LATE_OFF_KT, as the
  // aircraft gains speed between the two; to sink by SANK_FT before it is
  // SANK_BELOW_FT up; and a track off the runway's by more than ASIDE_DEG for
  // three looks, about what 14 kt of crosswind do to one at 80 kt that isn't
  // held against it, two by more than AWAY_DEG.
  const EARLY_KT = 5;
  const VERY_EARLY_KT = 10;
  const LATE_KT = 10;
  const LATE_OFF_KT = 15;
  const SANK_FT = 10;
  const SANK_BELOW_FT = 100;
  const ASIDE_DEG = 10;
  const AWAY_DEG = 20;
  const ASIDE_LOOKS = 3;

  /**
   * The aircraft at its takeoff: sec when, see Look, where, ft its altitude,
   * true, agl its height above the ground, kt and track over the ground, kias
   * its airspeed indicated, nose how far up its nose points, in degrees, and
   * down whether it is on the ground.
   * @typedef {{ sec: number, lat: number, lon: number, ft: number, agl: number, kt: number, track: number, kias: number, nose: number, down: boolean }} TakeoffLook
   */

  /**
   * What the aircraft needs for the takeoff, as told last, see
   * FieldLooks.leaving: the handbook's speeds to rotate at, and what it needs
   * on the runways of the start.
   * @typedef {{ rotates: DistancesRotate[], ends: Pick<Spot, "airport" | "end">[] }} Leaving
   */

  /**
   * A takeoff as it is flown: its looks, from the roll on, done once all are
   * there, whether the flaps were set as it lifted off, the wind then, see
   * Landing, and what it needed.
   * @typedef {{ looks: TakeoffLook[], done: boolean, flaps: boolean, cross: number | null, head: number | null, needs: Leaving }} TakeoffRun
   */

  /**
   * How a takeoff went, for the page: 1 to 5 stars, what it was, e.g. "Settled
   * back once", more of it, a part each, and spot its runway, whose m is how far
   * the aircraft rolled and right how far beside the centre line it was at
   * most, its end what there was from where it began to.
   * @typedef {Judged & { more: string[], spot: Spot }} TakenOff
   */

  /**
   * Watches the aircraft for its takeoffs, a look each second: run is the one
   * under way, or the last one, null for none. By slew, or as it stops again
   * before it was TAKEOFF_AGL_FT up, there was none. leaves is asked for the
   * wind and what the aircraft needs, as it lifts off.
   */
  class TakeoffWatch {
    /**
     * @param {(name: string, unit: string) => any} read
     * @param {() => Pick<TakeoffRun, "cross" | "head" | "needs">} leaves
     */
    constructor(read, leaves) {
      this.read = read;
      this.leaves = leaves;
      /** @type {TakeoffLook[]} */
      this.roll = [];
      /** @type {TakeoffRun | null} */
      this.run = null;
      // How long the aircraft stood still in the air, see WayIn.
      this.stood = 0;
    }

    /**
     * Looks at the aircraft, sec since the app began to look.
     * @param {number} sec
     * @param {boolean} onGround
     */
    look(sec, onGround) {
      const { read } = this;
      const run = this.run && !this.run.done ? this.run : null;
      if (slewing(read)) {
        this.roll = [];
        this.run = run ? null : this.run;
        return;
      }
      const now = this.now(sec - this.stood, onGround);
      const { looks } = run || { looks: this.roll };
      const last = looks[looks.length - 1];
      // An active pause isn't counted.
      if (last && !onGround && last.lat === now.lat && last.lon === now.lon) {
        this.stood += now.sec - last.sec;
        return;
      }
      if (last && now.sec === last.sec) {
        return;
      }
      if (run && !onGround) {
        this.up(run, now);
      } else if (run && !run.looks.some((l) => l.agl >= TAKEOFF_AGL_FT)) {
        run.looks.push(now);
        if (now.kt <= CENTRE_KT) {
          this.run = null;
          this.roll = [now];
        }
      } else if (onGround) {
        if (run) {
          run.done = true;
        }
        this.roll = now.kt <= ROLL_KT ? [now] : this.roll.concat(now);
        this.roll = this.roll.slice(-ROLL_LOOKS);
      } else if (this.roll.length > 0) {
        const flaps = read("FLAPS HANDLE INDEX", "number") > 0;
        this.run = Object.assign(
          { looks: this.roll, done: false, flaps },
          this.leaves(),
        );
        this.roll = [];
        this.up(this.run, now);
      }
    }

    /** Adds now, a look in the air, to run. */
    up(/** @type {TakeoffRun} */ run, /** @type {TakeoffLook} */ now) {
      run.looks.push(now);
      const off = run.looks.find((l) => !l.down) || now;
      run.done = now.agl >= TRACK_FT || now.sec - off.sec >= TRACK_S;
    }

    /**
     * The aircraft as it is, its pitch below 0 with the nose up, as seen in
     * the sim.
     * @param {number} sec
     * @param {boolean} down
     * @returns {TakeoffLook}
     */
    now(sec, down) {
      const num = (/** @type {string} */ name, /** @type {string} */ unit) =>
        Number(this.read(name, unit));
      return {
        sec,
        lat: num("PLANE LATITUDE", "degrees"),
        lon: num("PLANE LONGITUDE", "degrees"),
        ft: num("PLANE ALTITUDE", "feet"),
        agl: down ? 0 : num("PLANE ALT ABOVE GROUND", "feet"),
        kt: num("GROUND VELOCITY", "knots"),
        track: num("GPS GROUND TRUE TRACK", "degrees"),
        kias: num("AIRSPEED INDICATED", "knots"),
        nose: 0 - num("PLANE PITCH DEGREES", "degrees"),
        down,
      };
    }
  }

  /**
   * How the takeoff run went, by the runways of the airport there, which
   * airport looks up: null where it isn't told, from no runway known, or of a
   * helicopter or a glider, which is towed. Logs what was found. Never fails.
   * @param {(name: string, unit: string) => any} read
   * @param {(at: { lat: number, lon: number }) => Promise<any>} airport
   * @param {TakeoffRun} run
   * @returns {Promise<TakenOff | null>}
   */
  async function takeoffOf(read, airport, run) {
    if (
      helicopter(read) ||
      !(Number(read("NUMBER OF ENGINES", "number")) > 0)
    ) {
      return null;
    }
    /** @type {TakenOff | null} */
    let taken = null;
    let found = "from no runway known";
    try {
      const at = run.looks[offIndex(run.looks) - 1];
      const fac = at && (await airport(at));
      const runways = (fac && fac.runways) || [];
      const spot = at ? runwayAt(runways, at, at.track) : null;
      // Of twins by a name the one it is on, see approachTo.
      const [side] = runwaySides(runways, at)
        .filter((s) => !!spot && s.name === spot.end.name)
        .sort((a, b) => a.off - b.off);
      if (spot && side) {
        spot.airport = ident(fac);
        taken = judgedTakeoff(run, spot, side);
        found =
          taken.stars +
          " stars: " +
          [taken.text].concat(taken.more).join(", ") +
          "; " +
          Math.round(spot.m) +
          " m rolled, up to " +
          Math.abs(spot.right).toFixed(1) +
          " m " +
          (spot.right < 0 ? "left" : "right") +
          " of the centre line; flaps " +
          (run.flaps ? "set" : "up") +
          ", nose " +
          noseText(run.looks);
      }
    } catch (e) {
      found = "its airport not found: " + errorText(e);
    }
    const from = taken
      ? "RWY " + taken.spot.end.name + " of " + taken.spot.airport + ": "
      : "";
    const text = "takeoff: " + from + found;
    console.log("[SkyDemonConnect] " + text);
    keepNotes([text], false);
    return taken;
  }

  /** The nose and the airspeed of the looks around the lift-off, for the log. */
  function noseText(/** @type {TakeoffLook[]} */ looks) {
    const off = offIndex(looks);
    return looks
      .slice(Math.max(0, off - 5), off + 1)
      .map((l) => l.nose.toFixed(1) + "\u00b0 at " + Math.round(l.kias))
      .join(", ");
  }

  /**
   * Which of looks is the first in the air for two of them, so not as the sim's
   * ground flag drops for a moment, see BOUNCE_S: the first in the air at all
   * where none is, their number for none.
   * @param {TakeoffLook[]} looks
   */
  function offIndex(looks) {
    const isUp = (/** @type {number} */ i) => !!looks[i] && !looks[i].down;
    const lasting = looks.findIndex((_, i) => isUp(i) && isUp(i + 1));
    const first = lasting < 0 ? looks.findIndex((l) => !l.down) : lasting;
    return first < 0 ? looks.length : first;
  }

  /**
   * The takeoff run from the runway of side, judged, by its figures as the page
   * shows them: spot is where it lifted off there, and becomes TakenOff's.
   * @param {TakeoffRun} run
   * @param {Spot} spot
   * @param {ReturnType<typeof runwaySides>[0]} side
   * @returns {TakenOff}
   */
  function judgedTakeoff(run, spot, { r, course }) {
    const { looks, needs } = run;
    const centre = { lat: r.latitude, lon: r.longitude };
    const along = (/** @type {TakeoffLook} */ l) =>
      besideLine(centre, course, l).ahead + r.length / 2;
    const aside = (/** @type {TakeoffLook} */ l) =>
      besideLine(centre, course + 90, l).ahead;
    const off = offIndex(looks);
    // The last lift-off, after it settled back.
    const last = looks.reduce((at, l, i) => (l.down ? i + 1 : at), off);

    // From where it was lined up: standing it has no track.
    let from = off - 1;
    while (
      from > 0 &&
      Math.abs(aside(looks[from - 1])) <= RUNWAY_OFF_M &&
      (looks[from - 1].kt <= ROLL_KT ||
        degreesApart(looks[from - 1].track, course) <= RUNWAY_TRACK_DEG)
    ) {
      from--;
    }
    const began = Math.max(0, along(looks[from]));
    const mid = (/** @type {(l: TakeoffLook) => number} */ of) =>
      looks[last] ? (of(looks[last - 1]) + of(looks[last])) / 2 : NaN;
    spot.m = Math.max(0, mid(along) - began);
    const rolled = looks
      .slice(from, last)
      .filter((l) => l.down && l.kt >= CENTRE_KT);
    spot.right = rolled.reduce((most, l) => {
      const right = aside(l);
      return Math.abs(right) > Math.abs(most) ? right : most;
    }, 0);
    const same = needs.ends.find(
      (n) => n.airport === spot.airport && n.end.name === spot.end.name,
    );
    const { lengthM } = spot.end;
    const availableM = Math.floor((lengthM - began) / 10) * 10;
    spot.end = Object.assign({}, spot.end, same && same.end, {
      lengthM,
      availableM: began < TOLD_M ? lengthM : availableM,
    });

    let stars = 5;
    /** @type {string[]} */
    const text = [];
    const costs = (/** @type {number} */ less, /** @type {string} */ why) => {
      stars -= less;
      text.push(why);
    };
    if (offCentre(spot)) {
      costs(1, "well " + (spot.right < 0 ? "left" : "right") + " of centre");
    }
    const speeds = speedsOf(looks, from, off);
    const book = needs.rotates.find((b) => b.flaps === run.flaps) || null;
    const wrong = book && offSpeed(speeds, book, softGround(spot.end.surface));
    if (wrong) {
      costs(wrong.less, wrong.how);
    }
    const settled = settledTimes(looks.slice(off));
    if (settled > 0) {
      const times = ["once", "twice"][settled - 1] || settled + " times";
      costs(1, "settled back " + times);
    }
    if (hasSunk(looks.slice(last))) {
      costs(1, "sank after the lift-off");
    }
    const turned = Math.round(
      asideMost(
        looks
          .slice(last)
          .filter((l) => l.agl < TRACK_FT)
          .map((l) => heading360(l.track - course + 180) - 180),
      ),
    );
    if (Math.abs(turned) > ASIDE_DEG) {
      costs(
        Math.abs(turned) > AWAY_DEG ? 2 : 1,
        Math.abs(turned) +
          "\u00b0 " +
          (turned < 0 ? "left" : "right") +
          " of the runway's track",
      );
    }
    if (text.length === 0) {
      text.push(book ? "Straight, on speed" : "Straight");
    }
    text[0] = text[0][0].toUpperCase() + text[0].slice(1);
    return {
      stars: Math.max(1, stars),
      text: text.join(", "),
      more: speedNotes(speeds, book).concat(windNotes(run)),
      spot,
    };
  }

  /**
   * The airspeeds indicated of a takeoff, whole: as the nose came up, null where
   * that isn't seen, and at the lift-off, null where the sim has none.
   * @typedef {{ rotated: number | null, off: number | null }} TakeoffSpeeds
   */

  /**
   * Those of looks, whose roll is from from to off, the first in the air: the
   * nose came up where it last passed NOSE_DEG above its lowest in the roll,
   * between two looks in proportion, as a second makes some 3 kt.
   * @param {TakeoffLook[]} looks
   * @param {number} from
   * @param {number} off
   * @returns {TakeoffSpeeds}
   */
  function speedsOf(looks, from, off) {
    const [before, after] = [looks[off - 1], looks[off]];
    const kias = after ? (before.kias + after.kias) / 2 : NaN;
    if (!(kias > 0)) {
      return { rotated: null, off: null };
    }
    const fast = looks.slice(from, off).filter((l) => l.kt >= CENTRE_KT);
    const up = Math.min(...fast.map((l) => l.nose)) + NOSE_DEG;
    let i = off;
    while (i > from && looks[i - 1].nose >= up) {
      i--;
    }
    if (i === from || !(looks[i].nose >= up)) {
      return { rotated: null, off: Math.round(kias) };
    }
    const [a, b] = [looks[i - 1], looks[i]];
    const share = (up - a.nose) / (b.nose - a.nose);
    const rotated = Math.min(kias, a.kias + share * (b.kias - a.kias));
    return { rotated: Math.round(rotated), off: Math.round(kias) };
  }

  /**
   * How speeds are off book's, and how many stars that costs, null for none:
   * too slow first, as that is the worse. On soft ground the nose comes up early
   * as it should, so only the lift-off counts there.
   * @param {TakeoffSpeeds} speeds
   * @param {DistancesRotate} book
   * @param {boolean} soft
   */
  function offSpeed({ rotated, off }, book, soft) {
    if (off === null) {
      return null;
    }
    const nose = soft || rotated === null ? off : rotated;
    const what = nose === off ? "lifted off " : "rotated ";
    const early = book.fromKt - nose;
    if (early > EARLY_KT) {
      const less = early > VERY_EARLY_KT ? 2 : 1;
      return { less, how: what + early + " kt early" };
    }
    if (rotated !== null && !soft && rotated - book.toKt > LATE_KT) {
      return { less: 1, how: "rotated " + (rotated - book.toKt) + " kt late" };
    }
    return off - book.toKt > LATE_OFF_KT
      ? { less: 1, how: "lifted off " + (off - book.toKt) + " kt late" }
      : null;
  }

  /** How often the aircraft came down again in looks, after two in the air. */
  function settledTimes(/** @type {TakeoffLook[]} */ looks) {
    return looks.filter(
      (l, i) => i > 1 && l.down && !looks[i - 1].down && !looks[i - 2].down,
    ).length;
  }

  /** Whether the aircraft sank in looks, in the air, see SANK_FT. */
  function hasSunk(/** @type {TakeoffLook[]} */ looks) {
    let top = -Infinity;
    for (const { ft } of looks) {
      top = Math.max(top, ft);
      if (top - ft >= SANK_FT) {
        return true;
      }
      if (ft - looks[0].ft >= SANK_BELOW_FT) {
        return false;
      }
    }
    return false;
  }

  /**
   * The most of degs, off a track, below 0 left of it, that ASIDE_LOOKS in a row
   * were on one side: 0 for none.
   * @param {number[]} degs
   */
  function asideMost(degs) {
    let most = 0;
    for (const sign of [1, -1]) {
      for (let i = 0; i + ASIDE_LOOKS <= degs.length; i++) {
        const some = degs.slice(i, i + ASIDE_LOOKS).map((deg) => sign * deg);
        const least = Math.min(...some);
        if (least > Math.abs(most)) {
          most = sign * least;
        }
      }
    }
    return most;
  }

  /**
   * A handbook's speeds, from its slowest to its fastest, e.g. "59" and
   * "50\u201360".
   * @param {{ fromKt: number, toKt: number }} book
   */
  function rangeText({ fromKt, toKt }) {
    return fromKt + (toKt > fromKt ? "\u2013" + toKt : "");
  }

  /**
   * speeds as the page has them, and the handbook's, book, null for none.
   * @param {TakeoffSpeeds} speeds
   * @param {DistancesRotate | null} book
   */
  function speedNotes({ rotated, off }, book) {
    if (off === null) {
      return [];
    }
    const notes =
      rotated === null
        ? ["off at " + off + " KIAS"]
        : ["rotated at " + rotated + " KIAS", "off at " + off];
    if (book) {
      notes.push("handbook " + rangeText(book));
    }
    return notes;
  }
