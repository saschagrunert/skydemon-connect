  // ---- The approach in stars ---------------------------------------------

  // What is kept of the way in, see WayIn: looks up to WAY_FT above the ground,
  // WAY_LOOKS of them. The final is the last of it that goes to the runway, up
  // to WAY_TURN_DEG off its direction, by eye EYE_TURN_DEG, without a gap over
  // WAY_GAP_S or a jump, e.g. of the aircraft moved: see finalOf. A turn onto it
  // that goes too far has PASS_LOOKS at most within EYE_TURN_DEG on its way.
  const WAY_FT = 5000;
  const WAY_LOOKS = 1200;
  const WAY_GAP_S = 5;
  const WAY_TURN_DEG = 45;
  const WAY_TOP_M = 15;
  const PASS_LOOKS = 15;
  const EYE_TURN_DEG = 20;
  // The heights over the threshold, in metres, from which an approach counts at
  // the latest, by its instruments and by eye, above which it has to begin
  // then, by eye above EYE_LATE_M where the aircraft turned onto it below that,
  // as from a circuit; and to which its two sides count, where the flare begins
  // or nears.
  const M_PER_FT = METERS_PER_FT;
  const GATE_M = 1000 * M_PER_FT;
  const EYE_GATE_M = 500 * M_PER_FT;
  const EYE_LATE_M = 200 * M_PER_FT;
  const EYE_NM = 3;
  const SIDE_TO_M = 200 * M_PER_FT;
  const PATH_TO_M = 100 * M_PER_FT;
  const EYE_TO_M = 75 * M_PER_FT;
  // A dot is half of a needle's full deflection: of a glidepath, in degrees, by
  // eye wider, from the next light of a PAPI but one to the other, and at least
  // EYE_DOT_M high; and of a localizer the sim tells no width of, COURSE_M at
  // the threshold, seen from BEYOND_M past the runway's end.
  const PATH_DOT = 0.35;
  const EYE_DOT = 0.5;
  const EYE_DOT_M = 15 * M_PER_FT;
  const COURSE_M = 350 * M_PER_FT;
  const BEYOND_M = 300;
  // Off by these dots for more than MOST of the time costs a star, two and, for
  // MUCH of it, three: see lessFor. The last 1,000 ft count twice, and so does
  // by eye what is low. FULL_S of a full deflection cost two, below 1,000 ft
  // three. A side has to be off for PEAK_S to be told.
  const NEAR_DOTS = 0.5;
  const WIDE_DOTS = 1;
  const FULL_DOTS = 2;
  const MOST = 0.1;
  const MUCH = 1 / 3;
  const FULL_S = 5;
  const PEAK_S = 3;
  // What a glidepath may be: its angle, in degrees, and how high it is over the
  // threshold, in metres; one not told is PATH_OVER_M high there. An ILS's
  // needle may lead in higher where the sim has its station too high, as at
  // some on a slope, up to PATH_TOP_M: 200 ft, from where it would lead over
  // the runway, no more to it, see byILS. By eye it is from EYE_DEG[0] to
  // EYE_DEG[1], and aims at the threshold or past it, up to the marks painted
  // for that, see aimM.
  const PATH_DEG = [2, 6.5];
  const PATH_HIGH_M = [3, 35];
  const PATH_OVER_M = 15;
  const PATH_TOP_M = 200 * M_PER_FT;
  const EYE_DEG = [2.7, 6];
  // A needle is believed where it draws a straight way to the runway, within
  // STRAIGHT_DOTS for STRAIGHT of the time: past the threshold by at most
  // BESIDE_M, and ASKEW_DEG off the runway. Where the angle is told it has to be
  // that, to half a dot, PATH_LIKE_DEG and COURSE_LIKE_DEG: one that hardly
  // moves, e.g. in another unit, draws the way flown itself. Two ways bent by
  // less than BENT_DOTS on average are as straight, see needleWay.
  const STRAIGHT_DOTS = 0.25;
  const BENT_DOTS = 0.01;
  const STRAIGHT = 0.9;
  const BESIDE_M = 60;
  const ASKEW_DEG = 16;
  const PATH_LIKE_DEG = 0.2;
  const COURSE_LIKE_DEG = 0.6;
  // The speed on final is the mean from PATH_TO_M down to SPEED_TO_M over the
  // threshold, from where the handbook's distance counts, with the flaps down
  // by FLAPS_DOWN of their way. It costs a star more than SPEED_OFF_KT off the
  // handbook's, two more than SPEED_SLOW_KT slower or SPEED_FAST_KT faster.
  // Faster by half of the headwind, up to SPEED_WIND_KT, is as it should be:
  // handbooks ask for more in a strong wind, without a figure. Design values.
  const SPEED_TO_M = 50 * M_PER_FT;
  const FLAPS_DOWN = 0.99;
  const SPEED_OFF_KT = 5;
  const SPEED_SLOW_KT = 10;
  const SPEED_FAST_KT = 15;
  const SPEED_WIND_KT = 10;
  // How often the navigation has to be there while on final, and how many
  // points of the way are drawn at most.
  const HEARD = 0.9;
  const DRAWN_MAX = 60;

  /**
   * What a NAV radio receives: mhz the frequency it is on, loc and gs how far
   * its needles say the aircraft is off a localizer and its glideslope, in
   * degrees, null without.
   * @typedef {{ mhz: number, loc: number | null, gs: number | null }} NavSeen
   */

  /**
   * The aircraft on its way in: sec when, see Look, where, ft its altitude,
   * true, kt and track over the ground, kias its airspeed indicated and flaps
   * how far their handle is down, 0 to 1; navs what the NAV radios receive, on
   * the one the CDI is on, 0 for GPS, null where not known; next the GPS's next
   * point, xtk and up how far it says the aircraft is off its track and its
   * glidepath, in metres, up null without one, and deg that one's angle.
   * @typedef {{ sec: number, lat: number, lon: number, ft: number, kt: number, track: number, kias: number, flaps: number, navs: NavSeen[], on: number | null, next: string, xtk: number, up: number | null, deg: number }} WayLook
   */

  /**
   * A look on final: d how far before the threshold, off how far to the right
   * of the centre line, and h how high over the threshold, in metres.
   * @typedef {{ d: number, off: number, h: number, sec: number, look: WayLook }} OnFinal
   */

  /**
   * A straight way to a runway: at how far to the right of its centre line, or
   * how high, it is at the threshold, in metres, and by how much more each
   * metre before that.
   * @typedef {{ at: number, by: number }} StraightWay
   */

  /**
   * What the way flown is measured by, in dots: a straight way seen from from
   * metres past the threshold, dot degrees wide, and at least least metres. Of
   * one with also, another, whatever is between the two is on it.
   * @typedef {StraightWay & { from: number, dot: number, least: number }} OneBeam
   * @typedef {OneBeam & { also?: OneBeam }} Beam
   */

  /**
   * How an approach went, for the page: 1 to 5 stars, what it was, e.g. "ILS
   * 26, a bit high at first", more of it, a part each, and for its drawing the
   * way flown, each [d, h, off], see OnFinal, in whole metres, the glidepath and
   * the localizer or the course, null by eye.
   * @typedef {{ stars: number, text: string, more: string[], way: number[][], path: Beam, course: Beam | null }} Approached
   */

  /**
   * Keeps the way in as it is flown, a look each second in the air, for
   * approachFlown to judge once the aircraft touched down: nothing of it is
   * worked out before. By slew it starts over.
   */
  class WayIn {
    /** @param {(name: string, unit: string) => any} read */
    constructor(read) {
      this.read = read;
      /** @type {WayLook[]} */
      this.looks = [];
      // How long the aircraft stood still in the air, in seconds, when it was
      // looked at last, and whether on the ground then.
      this.stood = 0;
      this.sec = 0;
      this.down = false;
    }

    /**
     * Looks at the aircraft, in the air or not, sec since the app began to
     * look, next the GPS's next point.
     * @param {number} sec
     * @param {boolean} onGround
     * @param {string} next
     */
    look(sec, onGround, next) {
      const { read } = this;
      const slews = slewing(read);
      // Off the ground again is another way in.
      if (slews || (this.down && !onGround)) {
        this.looks = [];
      }
      this.sec = sec;
      this.down = onGround;
      const { looks } = this;
      if (
        slews ||
        onGround ||
        !(read("PLANE ALT ABOVE GROUND", "feet") <= WAY_FT)
      ) {
        return;
      }
      const now = this.now(sec - this.stood, next);
      const last = looks[looks.length - 1];
      // An active pause isn't counted.
      if (last && last.lat === now.lat && last.lon === now.lon) {
        this.stood += now.sec - last.sec;
        return;
      }
      // Nor is the sim's clock where it goes back a little, see secondsBetween.
      if (last && now.sec === last.sec) {
        return;
      }
      looks.push(now);
      if (looks.length > WAY_LOOKS) {
        looks.shift();
      }
    }

    /**
     * The aircraft as it is. UNCONFIRMED in the sim: which way the needles count
     * and that they are in degrees, and metres of the GPS's, so needleWay
     * believes none that draws no way to the runway; that add-on avionics, e.g.
     * TDS's, tune the sim's NAV radios and tell its GPS their next point; and
     * that the flaps' handle is at all of its way with those for the landing.
     * @param {number} sec
     * @param {string} next
     * @returns {WayLook}
     */
    now(sec, next) {
      const { read } = this;
      const num = (/** @type {string} */ name, /** @type {string} */ unit) =>
        Number(read(name, unit));
      const nav = num("AUTOPILOT NAV SELECTED", "number");
      return {
        sec,
        lat: num("PLANE LATITUDE", "degrees"),
        lon: num("PLANE LONGITUDE", "degrees"),
        ft: num("PLANE ALTITUDE", "feet"),
        kt: num("GROUND VELOCITY", "knots"),
        track: num("GPS GROUND TRUE TRACK", "degrees"),
        kias: num("AIRSPEED INDICATED", "knots"),
        flaps: num("FLAPS HANDLE PERCENT", "percent over 100"),
        navs: [1, 2].map((n) => {
          const said = (
            /** @type {string} */ has,
            /** @type {string} */ name,
          ) =>
            num(has + ":" + n, "bool") > 0
              ? num(name + ":" + n, "degrees")
              : null;
          return {
            mhz: num("NAV ACTIVE FREQUENCY:" + n, "MHz"),
            loc: said("NAV HAS LOCALIZER", "NAV RADIAL ERROR"),
            gs: said("NAV HAS GLIDE SLOPE", "NAV GLIDE SLOPE ERROR"),
          };
        }),
        on:
          num("GPS DRIVES NAV1", "bool") > 0
            ? 0
            : nav === 1 || nav === 2
              ? nav
              : null,
        next,
        xtk: num("GPS WP CROSS TRK", "meters"),
        up:
          num("GPS HAS GLIDEPATH", "bool") > 0
            ? num("GPS VERTICAL ERROR", "meters")
            : null,
        deg: num("GPS VERTICAL ANGLE", "degrees"),
      };
    }

    /**
     * The way in to a touchdown now, none where its end wasn't seen, e.g. by a
     * page asleep, how high the ground is there, and head, the wind from ahead
     * there, null for not known.
     * @param {number | null} [head]
     */
    taken(head = null) {
      const { read } = this;
      const last = this.looks[this.looks.length - 1];
      const seen = last && this.sec - this.stood - last.sec <= WAY_GAP_S;
      const looks = seen ? this.looks : [];
      const ground =
        Number(read("PLANE ALTITUDE", "feet")) -
        Number(read("PLANE ALT ABOVE GROUND", "feet"));
      return { looks: looks.slice(), ground, head };
    }
  }

  /**
   * The final of looks to the runway of side, see runwaySides, where the
   * aircraft touched down at spot, the ground there ground ft high: back from
   * there as long as it flew towards it, but not before it was highest, which is
   * its climb where the whole flight goes there. One all below 500 ft begins
   * within WAY_TOP_M of that: a circuit's altitude is held to some metres.
   * @param {ReturnType<WayIn["taken"]>} taken
   * @param {ReturnType<typeof runwaySides>[0]} side
   * @param {Spot} spot
   * @returns {OnFinal[]}
   */
  function finalOf({ looks, ground }, { r, i, course }, spot) {
    const centre = { lat: r.latitude, lon: r.longitude };
    const up = ((riseOf(r) || 0) * (i === 0 ? 1 : -1) * spot.m) / 100;
    const threshold = spot.end.thresholdM - r.length / 2;
    /** @type {OnFinal[]} */
    const way = [];
    for (let k = looks.length - 1; k >= 0; k--) {
      const look = looks[k];
      const after = way[way.length - 1];
      const now = {
        d: threshold - besideLine(centre, course, look).ahead,
        off: besideLine(centre, course + 90, look).ahead,
        h: (look.ft - ground) * M_PER_FT + up,
        sec: look.sec,
        look,
      };
      if (
        !Number.isFinite(now.d + now.off + now.h + look.track) ||
        degreesApart(look.track, course) > WAY_TURN_DEG ||
        (after && !leadsTo(now, after))
      ) {
        break;
      }
      way.push(now);
    }
    const top = way.reduce((most, p) => Math.max(most, p.h), -Infinity);
    return way.reverse().slice(
      Math.max(
        0,
        way.findIndex((p) => p.h >= top - (top < EYE_GATE_M ? WAY_TOP_M : 0)),
      ),
    );
  }

  /** Whether the aircraft flew from a to b, the next look, by its speed. */
  function leadsTo(/** @type {OnFinal} */ a, /** @type {OnFinal} */ b) {
    const sec = b.sec - a.sec;
    const far = Math.sqrt(Math.pow(a.d - b.d, 2) + Math.pow(a.off - b.off, 2));
    const flew = (a.look.kt / KT_PER_MPS) * sec;
    return (
      sec > 0 && sec <= WAY_GAP_S && a.d > b.d - 5 && far <= 1.5 * flew + 50
    );
  }

  /**
   * How many dots p is off beam, the way at v metres there: to the right, or
   * high, above 0. To a tenth, so that rounding costs nothing.
   * @param {Beam} beam
   * @param {{ d: number }} p
   * @param {number} v
   */
  function dotsOff(beam, p, v) {
    const off = (/** @type {OneBeam} */ b) =>
      Math.round(((v - wayAt(b, p.d)) / dotM(b, p.d)) * 10) / 10;
    const one = off(beam);
    const two = beam.also ? off(beam.also) : one;
    return one * two <= 0 ? 0 : Math.abs(two) < Math.abs(one) ? two : one;
  }

  /** beam and the other one it goes to, see Beam. */
  function beamsOf(/** @type {Beam} */ beam) {
    return beam.also ? [beam, beam.also] : [beam];
  }

  /** Where way is, d metres before the threshold. */
  function wayAt(/** @type {StraightWay} */ way, /** @type {number} */ d) {
    return way.at + way.by * d;
  }

  /** How many metres a dot of beam is, d metres before the threshold. */
  function dotM(/** @type {OneBeam} */ beam, /** @type {number} */ d) {
    const far = Math.max(0, d + beam.from);
    return Math.max(beam.least, far * Math.tan((beam.dot * Math.PI) / 180), 1);
  }

  /** deg as metres each metre. */
  function perMetre(/** @type {number} */ deg) {
    return Math.tan((deg * Math.PI) / 180);
  }

  /**
   * The way a needle draws, that says the aircraft was at places, each [d, v],
   * said off it, in the unit times makes metres of there: null unless it is
   * straight, see STRAIGHT_DOTS, and moved at all. The sign doesn't matter: the
   * wrong one doubles each wobble of the aircraft's, so the one that draws the
   * way clearly straighter is right, else, for one as far off all the way, the
   * one nearer beam, the way expected.
   * @param {OnFinal[]} way
   * @param {(p: OnFinal) => number} place
   * @param {(p: OnFinal) => number | null} said
   * @param {Beam} beam
   * @returns {StraightWay | null}
   */
  function needleWay(way, place, said, beam) {
    const says = way.map((p) => Number(said(p)));
    if (!(Math.max(...says) - Math.min(...says) > 0)) {
      return null;
    }
    /** @type {{ line: StraightWay, bent: number, apart: number } | null} */
    let best = null;
    for (const sign of [1, -1]) {
      const drawn = way.map((p, i) => [p.d, place(p) - sign * says[i]]);
      const line = lineThrough(drawn);
      const off = drawn.map(
        ([d, v]) => Math.abs(v - wayAt(line, d)) / dotM(beam, d),
      );
      const near = off.filter((dots) => dots <= STRAIGHT_DOTS).length;
      const bent = off.reduce((a, b) => a + b, 0) / off.length + BENT_DOTS;
      const apart = Math.abs(wayAt(line, way[0].d) - wayAt(beam, way[0].d));
      if (
        near >= STRAIGHT * way.length &&
        (!best ||
          2 * bent < best.bent ||
          (bent < 2 * best.bent && apart < best.apart))
      ) {
        best = { line, bent, apart };
      }
    }
    return best && best.line;
  }

  /**
   * The straight line nearest points, each [d, v].
   * @param {number[][]} points
   * @returns {StraightWay}
   */
  function lineThrough(points) {
    const mean = (/** @type {number} */ k) =>
      points.reduce((sum, p) => sum + p[k], 0) / points.length;
    const [d, v] = [mean(0), mean(1)];
    const sum = (/** @type {(p: number[]) => number} */ of) =>
      points.reduce((all, p) => all + of(p), 0);
    const by =
      sum((p) => (p[0] - d) * (p[1] - v)) /
      (sum((p) => Math.pow(p[0] - d, 2)) || 1);
    return { at: v - by * d, by };
  }

  /**
   * Whether way is a glidepath to a runway, as steep as told, null for not told,
   * and over its threshold no higher than top, in metres.
   * @param {StraightWay | null} way
   * @param {StraightWay | null} [told]
   * @param {number} [top]
   */
  function isPath(way, told = null, top = PATH_HIGH_M[1]) {
    const [least, most] = PATH_DEG.map(perMetre);
    return (
      !!way &&
      way.by >= least &&
      way.by <= most &&
      (!told || Math.abs(way.by - told.by) <= perMetre(PATH_LIKE_DEG)) &&
      way.at >= PATH_HIGH_M[0] &&
      way.at <= top
    );
  }

  /**
   * Whether way is a localizer's, or a course, to a runway, up to askew degrees
   * off it.
   * @param {StraightWay | null} way
   * @param {number} [askew]
   */
  function isCourse(way, askew = ASKEW_DEG) {
    return (
      !!way &&
      Math.abs(way.at) <= BESIDE_M &&
      Math.abs(way.by) <= perMetre(askew)
    );
  }

  /** way as a glidepath's beam, from where it meets the ground. */
  function pathBeam(/** @type {StraightWay} */ way) {
    const from = way.at / way.by;
    return { at: way.at, by: way.by, from, dot: PATH_DOT, least: 0 };
  }

  /**
   * The beam of a localizer along the centre line of end, as wide as ils tells,
   * the sim's of it, null without.
   * @param {RunwayDrawn} end
   * @param {any} ils
   * @returns {Beam}
   */
  function courseBeam(end, ils) {
    const from = end.lengthM - end.thresholdM + BEYOND_M;
    const wide = ils ? Number(ils.localizerWidth) : NaN;
    const full =
      wide >= 2.5 && wide <= 6.5
        ? wide / 2
        : (Math.atan(COURSE_M / from) * 180) / Math.PI;
    const dot = Math.max(1.25, Math.min(full, 3)) / FULL_DOTS;
    return { at: 0, by: 0, from, dot, least: 0 };
  }

  /**
   * How the approach along way to the runway of side went, by the first that
   * holds: an ILS received on a NAV radio, a GPS approach, by eye. null where
   * it can't be told. found takes what was found, for the log.
   * @param {OnFinal[]} way
   * @param {ReturnType<typeof runwaySides>[0]} side
   * @param {RunwayDrawn} end
   * @param {string[]} found
   * @returns {Approached | null}
   */
  function approachFlown(way, side, end, found) {
    return (
      byILS(way, side, end, found) ||
      byGPS(way, side, end, found) ||
      byEye(way, side, end)
    );
  }

  /**
   * That of an ILS to end: received, both its needles, while on final, on a NAV
   * radio, the CDI's first, on its frequency, or with needles that lead there.
   * The CDI on GPS is no ILS's where the GPS leads to the runway. Its two ways
   * are those its needles draw, else those the sim's data tell. A needle as
   * steep as the data have it but too high, see PATH_TOP_M, is right too: then
   * all from the path of the data up to it counts as on it.
   * @param {OnFinal[]} way
   * @param {ReturnType<typeof runwaySides>[0]} side
   * @param {RunwayDrawn} end
   * @param {string[]} found
   */
  function byILS(way, { r, i, course }, end, found) {
    const has = [r.primaryILSFrequency, r.secondaryILSFrequency][i];
    const ils = has && has.freqMHz > 0 ? has : null;
    const wide = courseBeam(end, ils);
    const mid = way[Math.floor(way.length / 2)];
    const on = mid ? mid.look.on : null;
    const told = ils ? dataWays(ils, r, course, end) : null;
    const usual = { at: PATH_OVER_M, by: perMetre(3) };
    for (const n of on === 2 ? [1, 0] : [0, 1]) {
      const seen = (/** @type {OnFinal} */ p) => p.look.navs[n];
      const heard = (/** @type {OnFinal} */ p) =>
        seen(p).loc !== null && seen(p).gs !== null;
      const from = way.slice(Math.max(0, way.findIndex(heard)));
      const got = from.filter((p) => p.h > SIDE_TO_M);
      if (
        got.length === 0 ||
        got.filter(heard).length < HEARD * got.length ||
        (on === 0 && leadsGPS(way, end))
      ) {
        continue;
      }
      const all = got.filter(heard);
      const tuned =
        !!ils && Math.abs(seen(all[0]).mhz - ils.freqMHz) < FREQ_TOLERANCE_MHZ;
      const lines = [
        needleWay(
          all,
          (p) => p.off,
          (p) => perMetre(Number(seen(p).loc)) * (p.d + wide.from),
          wide,
        ),
        needleWay(
          all,
          (p) => p.h,
          (p) => perMetre(Number(seen(p).gs)) * (p.d + BEYOND_M),
          pathBeam((told && told.path) || usual),
        ),
      ];
      const good = [
        isCourse(
          lines[0],
          told && told.line ? told.off + COURSE_LIKE_DEG : ASKEW_DEG,
        ),
        isPath(lines[1], told && told.path),
      ];
      const high =
        tuned &&
        !good[1] &&
        !!told &&
        !!told.path &&
        isPath(lines[1], told.path, PATH_TOP_M);
      found.push(
        "NAV" +
          (n + 1) +
          " " +
          seen(all[0]).mhz.toFixed(2) +
          (tuned ? ", its ILS" : ", not its ILS") +
          ", localizer needle " +
          wayText(lines[0], good[0], false) +
          ", glideslope needle " +
          wayText(lines[1], good[1] || high, true) +
          (high ? ", too high: from the usual path up to it is right" : ""),
      );
      if (!tuned && !(good[0] && good[1])) {
        continue;
      }
      const line = good[0] ? lines[0] : told && told.line;
      const path = good[1] ? lines[1] : told && told.path;
      const also = high && lines[1] ? { also: pathBeam(lines[1]) } : {};
      const flown =
        line &&
        path &&
        byBeams(
          from,
          Object.assign({}, wide, line),
          Object.assign(pathBeam(path), also),
          ["ILS " + end.name, "localizer", "glideslope"],
        );
      if (flown) {
        return flown;
      }
    }
    return null;
  }

  /**
   * The localizer and the glideslope of ils, by the sim's data, to the end of r
   * flown at course: the runway's centre line, null for one offset, as its
   * place isn't told, and the angle from where the glideslope's transmitter
   * stands, null without one; off how many degrees it is off the runway's.
   * @param {any} ils
   * @param {any} r
   * @param {number} course
   * @param {RunwayDrawn} end
   * @returns {{ line: StraightWay | null, path: StraightWay | null, off: number }}
   */
  function dataWays(ils, r, course, end) {
    // UNCONFIRMED in the sim: magnetic, as its SDK has it, and the variation's
    // sign, so whichever is the runway's.
    const [of, by] = [Number(ils.localizerCourse), Number(ils.magvar) || 0];
    const off = Math.min(
      ...[of, of + by, of - by].map((c) => degreesApart(c, course)),
    );
    const centre = { lat: r.latitude, lon: r.longitude };
    const at = { lat: ils.glideslopeLat, lon: ils.glideslopeLon };
    const past =
      besideLine(centre, course, at).ahead + r.length / 2 - end.thresholdM;
    const deg = perMetre(Number(ils.glideslopeAngle));
    const stands = { at: past * deg, by: deg };
    const path =
      [stands, { at: PATH_OVER_M, by: deg }].find((w) => isPath(w)) || null;
    return {
      line: off <= 1.5 ? { at: 0, by: 0 } : null,
      path: ils.hasGlideslope ? path : null,
      off,
    };
  }

  /** Whether the GPS led to the threshold of end in the last 1,000 ft of way. */
  function leadsGPS(
    /** @type {OnFinal[]} */ way,
    /** @type {RunwayDrawn} */ end,
  ) {
    const last = way.filter((p) => p.h <= GATE_M && p.h >= SIDE_TO_M);
    const to = last.filter((p) => p.look.next === "RW" + end.name);
    return last.length > 0 && to.length >= last.length / 2;
  }

  /**
   * That of a GPS approach to end, whose next point is the runway's: along the
   * track and the glidepath the GPS's needles draw, else along the runway's
   * centre line and the angle the GPS tells, else down the aircraft's own steady
   * path, see steadyPath, as nobody knows which was asked for.
   * @param {OnFinal[]} way
   * @param {ReturnType<typeof runwaySides>[0]} side
   * @param {RunwayDrawn} end
   * @param {string[]} found
   */
  function byGPS(way, { r, i }, end, found) {
    if (!leadsGPS(way, end)) {
      return null;
    }
    const ils = [r.primaryILSFrequency, r.secondaryILSFrequency][i];
    const wide = courseBeam(end, ils && ils.freqMHz > 0 ? ils : null);
    const got = way.filter(
      (p) => p.h > SIDE_TO_M && p.look.next === "RW" + end.name,
    );
    const guided = got.filter((p) => p.look.up !== null);
    const { deg } = got[got.length - 1].look;
    const told = { at: PATH_OVER_M, by: perMetre(deg) };
    const usual = { at: PATH_OVER_M, by: perMetre(3) };
    const lines = [
      needleWay(
        got,
        (p) => p.off,
        (p) => p.look.xtk,
        wide,
      ),
      guided.length >= HEARD * got.length
        ? needleWay(
            guided,
            (p) => p.h,
            (p) => p.look.up,
            pathBeam(isPath(told) ? told : usual),
          )
        : null,
    ];
    const good = [
      isCourse(lines[0]),
      isPath(lines[1], isPath(told) ? told : null),
    ];
    found.push(
      "GPS to RW" +
        end.name +
        ", track needle " +
        wayText(lines[0], good[0], false) +
        ", glidepath needle " +
        wayText(lines[1], good[1], true),
    );
    const path = good[1]
      ? lines[1]
      : guided.length > 0 && isPath(told)
        ? told
        : null;
    const line = Object.assign({}, wide, good[0] && lines[0]);
    const names = ["GPS approach " + end.name, "course", "glidepath"];
    if (path) {
      return byBeams(way, line, pathBeam(path), names);
    }
    const own = steadyPath(
      way.filter((p) => p.h >= EYE_TO_M && p.h <= 2 * GATE_M),
      end,
    );
    return own && byBeams(way, line, own, [names[0], names[1], "descent"]);
  }

  /**
   * way, a needle's, for the log, ok whether it is believed.
   * @param {StraightWay | null} way
   * @param {boolean} ok
   * @param {boolean} path
   */
  function wayText(way, ok, path) {
    return way
      ? ((Math.atan(way.by) * 180) / Math.PI).toFixed(1) +
          "\u00b0, " +
          Math.round(way.at) +
          (path ? " m over" : " m beside") +
          " the threshold" +
          (ok ? "" : ", not taken")
      : "none";
  }

  /**
   * How the approach along way went, by its course and path, names what it was
   * and what those are called: from where the aircraft was within a dot of
   * both, established, from 1,000 ft over the threshold at the latest, above
   * which it was on final already. null where neither needle was off its stop
   * at 500 ft or higher: it was flown another way then.
   * @param {OnFinal[]} way
   * @param {Beam} course
   * @param {Beam} path
   * @param {string[]} names
   * @returns {Approached | null}
   */
  function byBeams(way, course, path, [name, side, down]) {
    const sides = (/** @type {OnFinal} */ p) => dotsOff(course, p, p.off);
    const heights = (/** @type {OnFinal} */ p) => dotsOff(path, p, p.h);
    const within = (/** @type {number} */ dots) =>
      way.findIndex(
        (p) =>
          Math.max(Math.abs(sides(p)), Math.abs(heights(p))) <= dots &&
          p.h >= EYE_GATE_M,
      );
    const begun = within(WIDE_DOTS);
    const gate = way.findIndex((p) => p.h < GATE_M);
    if (gate < 1 || within(FULL_DOTS - 0.1) < 0) {
      return null;
    }
    const flown = way.slice(begun < 0 ? gate : Math.min(begun, gate));
    const weight = (/** @type {OnFinal} */ p) => (p.h < GATE_M ? 2 : 1);
    const parts = [
      flownBeside(flown, sides, weight, SIDE_TO_M, ["right", "left"]),
      flownBeside(
        flown,
        heights,
        weight,
        PATH_TO_M,
        ["high", "low"],
        path.dot === EYE_DOT,
      ),
    ];
    const worse = parts[1].less >= parts[0].less ? parts[1] : parts[0];
    return {
      stars: Math.max(1, 5 - worse.less),
      text: name + ", " + (worse.less > 0 ? worse.how : "on the path"),
      more: [side + " " + parts[0].far, down + " " + parts[1].far],
      way: drawnWay(flown, way),
      path,
      course,
    };
  }

  /**
   * That by eye to end, down the one steady path nearest the way flown, see
   * steadyPath: from where the aircraft was within a dot of it, from 500 ft
   * over the threshold at the latest, within EYE_NM, or as far as a flat one
   * was that low; all of one it turned onto lower, as from a circuit. null for
   * one from below 200 ft, not seen from 500 ft or that turn on, or left and
   * joined again that low.
   * @param {OnFinal[]} final
   * @param {ReturnType<typeof runwaySides>[0]} side
   * @param {RunwayDrawn} end
   * @returns {Approached | null}
   */
  function byEye(final, { course }, end) {
    let from = final.length;
    while (
      from > 0 &&
      (final[from - 1].d <= EYE_NM * METERS_PER_NM ||
        (from < final.length && final[from].h < EYE_GATE_M)) &&
      degreesApart(final[from - 1].look.track, course) <= EYE_TURN_DEG
    ) {
      from--;
    }
    const way = final.slice(from);
    const gate = way.findIndex((p) => p.h < EYE_GATE_M);
    const isTurnedOnto =
      from > 0 &&
      final
        .slice(0, from)
        .filter((p) => degreesApart(p.look.track, course) <= EYE_TURN_DEG)
        .length <= PASS_LOOKS;
    const path =
      gate > 0 || (gate === 0 && isTurnedOnto && way[0].h >= EYE_LATE_M)
        ? steadyPath(
            way.filter((p) => p.h >= EYE_TO_M),
            end,
          )
        : null;
    if (!path) {
      return null;
    }
    const heights = (/** @type {OnFinal} */ p) => dotsOff(path, p, p.h);
    const begun = way.findIndex((p) => Math.abs(heights(p)) <= WIDE_DOTS);
    const flown = way.slice(begun < 0 ? gate : Math.min(begun, gate));
    const weight = (/** @type {OnFinal} */ p) => (heights(p) < 0 ? 2 : 1);
    const { less, how, far } = flownBeside(
      flown,
      heights,
      weight,
      EYE_TO_M,
      ["high", "low"],
      true,
    );
    const own = ownWay(
      flown.filter((p) => p.h >= EYE_TO_M),
      path,
    );
    const steep = !!own && own.by > path.by;
    const deg = degText(own || path);
    const aim = own ? own.at / own.by : path.from;
    const ft = Math.round(flown[0].h / M_PER_FT / 100) * 100;
    return {
      stars: Math.max(1, 5 - less),
      text:
        "By eye, " +
        (less === 0
          ? "steady " + deg + (aim <= 50 ? " to the threshold" : "")
          : own
            ? (steep ? "steep at " : "flat at ") + deg
            : how),
      // Nothing steep is off one side of the path alone.
      more: (less > 0 && steep
        ? []
        : [(less === 0 ? "descent " : own ? "" : deg + " path ") + far]
      ).concat("from " + thousands(ft) + " ft"),
      way: drawnWay(flown, final),
      path,
      course: null,
    };
  }

  /**
   * The straight way flown by eye was itself, where that is flatter or steeper
   * than path, as flat or steep as EYE_DEG has any, null for none: its angle is
   * then told.
   * @param {OnFinal[]} flown
   * @param {Beam} path
   */
  function ownWay(flown, path) {
    const own = lineThrough(flown.map((p) => [p.d, p.h]));
    const off = (/** @type {OnFinal} */ p) =>
      Math.abs(p.h - wayAt(own, p.d)) / dotM(path, p.d);
    const [least, most] = [EYE_DEG[0] + 0.01, EYE_DEG[1] - 0.01].map(perMetre);
    // By as much as its angle shows.
    const isPast =
      (path.by < least && own.by < perMetre(EYE_DEG[0] - 0.05)) ||
      (path.by > most && own.by > perMetre(EYE_DEG[1] + 0.05));
    return isPast &&
      flown.filter((p) => off(p) > NEAR_DOTS).length <= MOST * flown.length
      ? own
      : null;
  }

  /** The angle of path, e.g. "3.4\u00b0". */
  function degText(/** @type {StraightWay} */ path) {
    return ((Math.atan(path.by) * 180) / Math.PI).toFixed(1) + "\u00b0";
  }

  /**
   * How far past its threshold the way down to end may aim by eye, in metres:
   * the marks painted there for it, by the runway's length, where a PAPI's path
   * ends too. The sim's data the EFB reads have no PAPI.
   * @param {RunwayDrawn} end
   */
  function aimM({ availableM: m }) {
    return m < 800 ? 150 : m < 1200 ? 250 : m < 2400 ? 300 : 400;
  }

  /**
   * The steady path to end nearest way, by eye: of all from the threshold to
   * aimM past it and as steep as EYE_DEG, that with the least dots off, those
   * over one no more, so that the way to it doesn't bend it. null without a way.
   * @param {OnFinal[]} way
   * @param {RunwayDrawn} end
   * @returns {Beam | null}
   */
  function steadyPath(way, end) {
    /** @type {Beam | null} */
    let best = null;
    let least = Infinity;
    for (let from = 0; way.length > 0 && from <= aimM(end); from += 25) {
      for (let deg = EYE_DEG[0]; deg <= EYE_DEG[1] + 0.01; deg += 0.1) {
        const by = perMetre(deg);
        const beam = {
          at: from * by,
          by,
          from,
          dot: EYE_DOT,
          least: EYE_DOT_M,
        };
        const sum = way.reduce((all, p) => {
          const off = Math.abs(p.h - wayAt(beam, p.d)) / dotM(beam, p.d);
          return all + Math.min(off, WIDE_DOTS) * (p.h < EYE_GATE_M ? 2 : 1);
        }, 0);
        if (sum < least) {
          least = sum;
          best = beam;
        }
      }
    }
    return best;
  }

  /**
   * How flown went beside a beam, off which off tells the dots, to lowest: how
   * many stars it costs, see lessFor, how, in words of the names of its sides,
   * above and below 0, e.g. "a bit high at first", and how far off at most, e.g.
   * "up to 1.4 dots high", by eye in degrees, as no needle showed dots.
   * @param {OnFinal[]} flown
   * @param {(p: OnFinal) => number} off
   * @param {(p: OnFinal) => number} weight
   * @param {number} lowest
   * @param {string[]} sides
   * @param {boolean} [byDeg]
   */
  function flownBeside(flown, off, weight, lowest, sides, byDeg = false) {
    /** @type {Beside[]} */
    const all = [];
    flown.forEach((p, i) => {
      if (p.h >= lowest) {
        const next = flown[i + 1];
        const sec = next ? next.sec - p.sec : 1;
        all.push({ sec, weight: weight(p), off: off(p), h: p.h });
      }
    });
    const less = lessFor(all);
    const { how, signs } = howFlown(all, sides);
    // Of what cost a star, that side is told.
    const most = mostOff(all, less > 0 ? signs : [1, -1]);
    return {
      less,
      how,
      far: farText(Math.abs(most), sides[most < 0 ? 1 : 0], byDeg),
    };
  }

  /**
   * How far off dots is, on side, see flownBeside.
   * @param {number} dots
   * @param {string} side
   * @param {boolean} byDeg
   */
  function farText(dots, side, byDeg) {
    if (dots <= WIDE_DOTS) {
      const near = dots <= NEAR_DOTS;
      return (
        "within " +
        (byDeg
          ? near
            ? "\u00bc\u00b0"
            : "\u00bd\u00b0"
          : near
            ? "\u00bd dot"
            : "1 dot")
      );
    }
    if (byDeg) {
      return "up to " + (dots * EYE_DOT).toFixed(1) + "\u00b0 " + side;
    }
    return dots >= FULL_DOTS
      ? "up to full deflection " + side
      : "up to " + dots.toFixed(1) + " dots " + side;
  }

  /**
   * A look beside a beam: sec how long it stands for, weight how much it
   * counts, off its dots off, and h how high.
   * @typedef {{ sec: number, weight: number, off: number, h: number }} Beside
   */

  /**
   * How many stars all costs: none within half a dot for nine tenths of the
   * time, one within a dot, else two, and three beyond that for more than a
   * third of it. A full deflection for FULL_S costs two, below 1,000 ft three,
   * and four with that third.
   * @param {Beside[]} all
   */
  function lessFor(all) {
    const share = (/** @type {number} */ dots) => {
      const sum = (/** @type {Beside[]} */ of) =>
        of.reduce((s, b) => s + b.sec * b.weight, 0);
      return sum(all.filter((b) => Math.abs(b.off) > dots)) / (sum(all) || 1);
    };
    const wide = share(WIDE_DOTS);
    const less =
      wide > MUCH ? 3 : wide > MOST ? 2 : share(NEAR_DOTS) > MOST ? 1 : 0;
    let [full, low, sec] = [0, 0, 0];
    for (const b of all) {
      sec = Math.abs(b.off) >= FULL_DOTS ? sec + b.sec : 0;
      full = Math.max(full, sec);
      low = b.h < GATE_M ? Math.max(low, sec) : low;
    }
    return low >= FULL_S
      ? Math.max(3, wide > MUCH ? 4 : 0)
      : Math.max(less, full >= FULL_S ? 2 : 0);
  }

  /**
   * The most dots off, for PEAK_S on one side, of all, the sides signs has: 0
   * for none.
   * @param {Beside[]} all
   * @param {number[]} signs
   */
  function mostOff(all, signs) {
    let most = 0;
    for (const sign of signs) {
      for (let i = 0; i + PEAK_S <= all.length; i++) {
        const least = Math.min(
          ...all.slice(i, i + PEAK_S).map((b) => sign * b.off),
        );
        if (least > Math.abs(most)) {
          most = sign * least;
        }
      }
    }
    return most;
  }

  /**
   * How all went that cost a star, in words, and on which sides, 1 above 0 and
   * -1 below: where most of it was, by what is off over half a dot, in thirds of
   * the looks, and by its two sides.
   * @param {Beside[]} all
   * @param {string[]} sides
   */
  function howFlown(all, [above, below]) {
    const parts = [0, 0, 0];
    const by = [0, 0];
    const partOf = (/** @type {number} */ i) =>
      Math.floor((3 * i) / all.length);
    all.forEach((b, i) => {
      const over = Math.max(0, Math.abs(b.off) - NEAR_DOTS) * b.sec * b.weight;
      parts[partOf(i)] += over;
      by[b.off < 0 ? 1 : 0] += over;
    });
    const sum = by[0] + by[1];
    const upright = above === "high";
    if (Math.min(...by) > sum / 3) {
      const how = upright ? "up and down" : "from side to side";
      return { how, signs: [1, -1] };
    }
    const most = Math.max(...parts);
    const part = most > sum / 2 ? parts.indexOf(most) : -1;
    const signs = [by[0] >= by[1] ? 1 : -1];
    const there = all.filter((_, i) => part < 0 || partOf(i) === part);
    const dots = Math.abs(mostOff(there, signs));
    return {
      how:
        (dots >= FULL_DOTS
          ? upright
            ? "very "
            : "far "
          : dots > 1.5
            ? ""
            : "a bit ") +
        (signs[0] > 0 ? above : below) +
        (part < 0 ? "" : [" at first", " in the middle", " at the end"][part]),
      signs,
    };
  }

  /**
   * The airspeed indicated at the end of way, whole, see SPEED_TO_M, and
   * whether all of the flaps were down: null where it isn't known.
   * @param {OnFinal[]} way
   */
  function finalSpeed(way) {
    const last = way.filter((p) => p.h <= PATH_TO_M && p.h >= SPEED_TO_M);
    const sum = last.reduce((all, p) => all + p.look.kias, 0);
    return sum > 0
      ? {
          kias: Math.round(sum / last.length),
          down: last.every((p) => p.look.flaps >= FLAPS_DOWN),
        }
      : null;
  }

  /**
   * flown with its speed, null for not known, told, and judged by book, the
   * handbook's, null for none, with head kt of wind from ahead: with other
   * flaps than that has there is nothing to judge it by.
   * @param {Approached} flown
   * @param {ReturnType<typeof finalSpeed>} speed
   * @param {DistancesFinal | null} book
   * @param {number | null} head
   * @returns {Approached}
   */
  function withSpeed(flown, speed, book, head) {
    if (!speed) {
      return flown;
    }
    const { kias, down } = speed;
    const more = flown.more.concat("final " + kias + " KIAS");
    if (!book || !down) {
      return Object.assign({}, flown, { more });
    }
    const slow = book.fromKt - kias;
    const fast = kias - book.toKt;
    const wind = Math.min(
      Math.max(0, Math.round((head || 0) / 2)),
      SPEED_WIND_KT,
    );
    const less =
      slow > SPEED_SLOW_KT || fast - wind > SPEED_FAST_KT
        ? 2
        : slow > SPEED_OFF_KT || fast - wind > SPEED_OFF_KT
          ? 1
          : 0;
    const how = slow > 0 ? slow + " kt slow" : fast + " kt fast";
    return Object.assign({}, flown, {
      stars: Math.max(1, flown.stars - less),
      text: flown.text + (less > 0 ? ", " + how : ""),
      more: more.concat("handbook " + rangeText(book)),
    });
  }

  /**
   * flown for its drawing, and on to the touchdown by way, see Approached: at
   * most DRAWN_MAX points of it.
   * @param {OnFinal[]} flown
   * @param {OnFinal[]} way
   */
  function drawnWay(flown, way) {
    const all = way.slice(way.indexOf(flown[0]));
    const every = Math.ceil(all.length / DRAWN_MAX);
    return all
      .filter((_, i) => (all.length - 1 - i) % every === 0)
      .map((p) => [p.d, p.h, p.off].map(Math.round));
  }

  /**
   * How the approach taken to the touchdown at spot, on one of runways, went,
   * null where it isn't told: on water, or of a helicopter, see Spot.zoned, or a
   * glider, whose finals are steep by its spoilers. Logs what was found, once a
   * landing. book is the handbook's speed for it, null for none.
   * @param {(name: string, unit: string) => any} read
   * @param {ReturnType<WayIn["taken"]>} taken
   * @param {any[]} runways
   * @param {Spot} spot
   * @param {{ lat: number, lon: number }} at
   * @param {DistancesFinal | null} [book]
   * @returns {Approached | null}
   */
  function approachTo(read, taken, runways, spot, at, book = null) {
    // The one runwayAt found: of twins by a name the one it is on.
    const [side] = runwaySides(runways, at)
      .filter((s) => s.name === spot.end.name)
      .sort((a, b) => a.off - b.off);
    if (
      !side ||
      !spot.zoned ||
      !(Number(read("NUMBER OF ENGINES", "number")) > 0)
    ) {
      return null;
    }
    const way = finalOf(taken, side, spot);
    /** @type {string[]} */
    const found = [];
    const by =
      way.length > 0 ? approachFlown(way, side, spot.end, found) : null;
    const speed = finalSpeed(way);
    const flown = by && withSpeed(by, speed, book, taken.head);
    const text =
      "approach to RWY " +
      spot.end.name +
      ": " +
      (way.length > 0
        ? "straight from " +
          Math.round(way[0].h / M_PER_FT) +
          " ft, " +
          (way[0].d / METERS_PER_NM).toFixed(1) +
          " NM"
        : "no final seen") +
      "; " +
      found.concat("").join("; ") +
      (flown
        ? flown.stars +
          " stars: " +
          [flown.text].concat(flown.more).join(", ") +
          (speed && !speed.down ? ", not all of the flaps" : "")
        : "not judged");
    console.log("[SkyDemonConnect] " + text);
    keepNotes([text], false);
    return flown;
  }
