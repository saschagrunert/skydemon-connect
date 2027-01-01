  // ---- NAV1's course along the GPS's legs --------------------------------

  // A leg of the GPS's counts once it is the same at so many looks in a row,
  // a second apart; NAV1's course goes to it from this high above the ground
  // on. Design values, as all below.
  const LEG_LOOKS = 5;
  const COURSE_AGL_FT = 400;
  // The desired track told is the leg's this near the course between its
  // points, and a true one this near the true course, but not the magnetic
  // one.
  const TOLD_DEG = 5;
  const TOLD_TRUE_DEG = 1;
  // It is steady while within STEADY_DEG, STEADY_LOOKS where the points
  // agree, ALONE_LOOKS without: not on an arc some 12 NM around, which turns
  // it by more, also where it comes in whole degrees.
  const STEADY_DEG = 0.5;
  const STEADY_LOOKS = 8;
  const ALONE_LOOKS = 20;
  // The aircraft flies a course with its track this near, and a leg's line
  // this near it, FLOWN_LOOKS in a row.
  const FLOWN_DEG = 10;
  const FLOWN_OFF_M = 0.5 * METERS_PER_NM;
  const FLOWN_LOOKS = 5;
  // A course the pilot turned this near the leg's is the leg's.
  const OWN_DEG = 3;
  // A leg held at the takeoff leads back where it ends this near the lift-off,
  // also at the far end of a long runway, and began farther off.
  const BACK_M = 3 * METERS_PER_NM;
  // A leg of no such length has no course.
  const LEG_MIN_M = 500;
  // After so many looks without a course for a leg, the log says so.
  const NO_COURSE_LOOKS = 60;
  // The log has at most so many lines a flight of legs whose course wasn't set,
  // as it was there or was left alone: one set has its own.
  const LEGS_LOGGED = 40;
  // The pilot turned the course on so many legs in a row that were to have
  // theirs: it is left alone for the flight.
  const TURNED_LEGS = 2;
  // The CDI is on GPS, or off it, once it is at so many looks in a row.
  const CDI_LOOKS = 3;

  /**
   * The leg of the sim's GPS: the idents of the point before and the next,
   * "" for none, and where they are, null where the sim doesn't tell. A TDS
   * GTN tells both, also of a SID's.
   */
  function gpsLeg() {
    const [prev, next] = ["PREV", "NEXT"].map((which) => {
      const p = {
        lat: Number(SimVar.GetSimVarValue(`GPS WP ${which} LAT`, "degrees")),
        lon: Number(SimVar.GetSimVarValue(`GPS WP ${which} LON`, "degrees")),
      };
      const ident = gpsIdent(
        SimVar.GetSimVarValue(`GPS WP ${which} ID`, "string"),
      );
      return { ident, at: ident && onGlobe(p) ? p : null };
    });
    return { prev: prev.ident, next: next.ident, from: prev.at, to: next.at };
  }

  /**
   * What tells leg, of gpsLeg, from others, "" for none: its idents, and where
   * they are one, as a GTN names each point without a name USR, where it goes.
   * Not of others, whose next point may move, e.g. on a heading.
   * @param {ReturnType<typeof gpsLeg>} leg
   */
  function legKey({ prev, next, to }) {
    const at =
      prev === next && to
        ? " " + to.lat.toFixed(2) + " " + to.lon.toFixed(2)
        : "";
    return next && prev + " to " + next + at;
  }

  /**
   * Whether the GPS goes by the HSI's course, in OBS mode: it is the pilot's
   * then. UNCONFIRMED: that a TDS GTN tells the sim.
   */
  function gpsOnCourse() {
    return !!SimVar.GetSimVarValue("GPS OBS ACTIVE", "bool");
  }

  /**
   * The step of NAV1's course to course, line telling it, see SetupStep.
   * @param {number} course
   * @param {string} line
   * @returns {SetupStep}
   */
  function courseStep(course, line) {
    const what = "NAV1 course " + degreesText(course) + "°";
    return {
      key: "crs1",
      want: course,
      set: keySetter("K:VOR1_SET", "number", course),
      group: "CRS1",
      part: "CRS1",
      label: "CRS1",
      keeper: "NAV radio",
      what,
      text: (v) => setupVarText("crs1", v) + "°",
      line: what + line,
      notTaken: what + " not taken by this aircraft",
    };
  }

  /**
   * Has NAV1's course, which the pilot of an aircraft without a route plugin
   * turns by hand on its HSI, go with the heading bug to the runway lined up
   * on, see along, and in flight to each leg of the GPS's, once, see look. Of
   * the desired track the sim tells, magnetic, as a TDS GTN does, only where
   * it is plausible, see finds. Only while the GPS drives NAV1's indicator,
   * also with NAV1 on a VOR of the route, so that an autopilot that takes the
   * course too gets the leg it flies: UNCONFIRMED in the sim. As the CDI goes
   * to NAV1, a GTN's VLOC, back to that VOR's, see toVor. NAV2's course, of
   * another indicator, stays. By the bug's switch, see HeadingBug.course.
   */
  class CourseFollow {
    /**
     * That of setup's bug from now on, see HeadingBug.course.
     * @param {CockpitSetup} setup
     */
    constructor(setup) {
      this.setup = setup;
      setup.bug.course = this;
      // Set by reset and nextFlight, here too for their types.
      this.line = "";
      this.ground = false;
      this.own = NaN;
      this.seen = NaN;
      this.shownBy = 0;
      this.nav1 = NaN;
      this.ours = NaN;
      /** @type {boolean | null} */
      this.gps = null;
      this.cdiLooks = 0;
      this.toNav = false;
      this.leg = "";
      this.stale = "";
      /** @type {{ lat: number, lon: number } | null} */
      this.lifted = null;
      this.at = "";
      this.looks = 0;
      this.flown = 0;
      this.fits = 0;
      this.steady = 0;
      this.told = NaN;
      this.handed = NaN;
      this.turns = 0;
      this.legNotes = 0;
      this.reset();
    }

    /** Starts over with the sim's flight, see HeadingBug.reset. */
    reset() {
      // line: what it did last, for the page, "" once a set-up set the course
      // since; ground: the aircraft was on the ground since, else the first
      // leg is one under way, whose course may be the pilot's; own: the
      // course as it isn't the pilot's, NaN before, seen: as of the last look,
      // shownBy: see HeadingBug; nav1: NAV1's frequency as last on the
      // ground, NaN before; ours: the course as SkyDemonConnect set it, NaN
      // for none; gps: the CDI is on GPS, null before the first look,
      // cdiLooks: at which it was not where gps has it, toNav: it went to
      // NAV1 since, see toVor.
      this.line = "";
      this.ground = false;
      this.own = NaN;
      this.seen = NaN;
      this.shownBy = 0;
      this.nav1 = NaN;
      this.ours = NaN;
      this.gps = null;
      this.cdiLooks = 0;
      this.toNav = false;
      this.nextFlight();
    }

    /** Starts the next flight, see HeadingBug.nextFlight. */
    nextFlight() {
      // stale: the leg the GPS was on as the aircraft left the ground, "" once
      // it went on to another, and lifted: where that was, null before, see
      // leadsBack. Kept where the next flight is told only in the air, after a
      // stand with the engines running.
      if (onGround()) {
        this.own = NaN;
        this.stale = "";
        this.lifted = null;
      }
      // leg: the one flown, by its idents, "" before; done: its course is set
      // or stays; due: it is the GPS's on that leg, see whyNot, or was as the
      // pilot turned it, null before; turns: on how many such legs in a row
      // the pilot turned it; off: left alone for the flight; notified: the
      // pilot was told that it follows; said: what the log was told of, see
      // says; legNotes: how many of legs alone, see notes; past: the points
      // the GPS's legs led from since the takeoff.
      this.leg = "";
      this.done = false;
      /** @type {boolean | null} */
      this.due = null;
      this.turns = 0;
      this.off = false;
      this.notified = false;
      /** @type {Set<string>} */
      this.said = new Set();
      this.legNotes = 0;
      /** @type {Set<string>} */
      this.past = new Set();
      this.startLeg("", null, NaN);
    }

    /**
     * Notes a leg, key, that may be the next: from, where the aircraft is as
     * it came without a point before it, e.g. a Direct-To, null else;
     * handed, the pilot's course until then, NaN for none.
     * @param {string} key
     * @param {{ lat: number, lon: number } | null} from
     * @param {number} handed
     */
    startLeg(key, from, handed) {
      // looks: at it in a row; steady: at which its desired track,
      // told, stayed; flown and fits: at which the aircraft flew its line, and
      // that track.
      this.at = key;
      this.from = from;
      this.handed = handed;
      this.looks = 0;
      this.steady = 0;
      this.told = NaN;
      this.flown = 0;
      this.fits = 0;
    }

    /**
     * Whether the pilot turned crs, the course now.
     * @param {number} crs
     */
    turned(crs) {
      return !this.shownBy && !sameSetupVar("crs1", crs, this.own);
    }

    /**
     * Notes that SkyDemonConnect sets steps now, see HeadingBug.sets.
     * @param {SetupStep[]} steps
     */
    sets(steps) {
      const step = steps.find((s) => s.key === "crs1");
      if (step) {
        this.own = step.want;
        this.ours = step.want;
        this.shownBy = Date.now() + BUG_SHOWN_MS;
        this.line = "";
      }
    }

    /**
     * Whether NAV1 is on a VOR of the route's, as the set-up tuned them, or on
     * one the pilot tapped on the page: its course is that VOR's while the CDI
     * isn't on GPS.
     */
    onVor() {
      const { applied } = this.setup;
      const now = setupVar("nav1");
      return ["nav1", "nav1s", "nav2", "nav2s"]
        .map((key) => applied && applied.steps.get(key))
        .map((step) => (step ? step.want : NaN))
        .concat(this.setup.tapsOf("nav1s") || [])
        .some((mhz) => sameSetupVar("nav1", now, mhz));
    }

    /**
     * NAV1's step to the runway of m, which the bug goes to, null where its
     * course stays, the log saying why.
     * @param {{ key: string, magnetic: number, of: string }} m
     * @returns {SetupStep | null}
     */
    along(m) {
      const crs = setupVar("crs1");
      if (
        !SimVar.GetSimVarValue("NAV AVAILABLE:1", "bool") ||
        sameSetupVar("crs1", crs, m.magnetic)
      ) {
        return null;
      }
      const receives = ["NAV HAS NAV:1", "NAV HAS LOCALIZER:1"].some(
        (name) => !!SimVar.GetSimVarValue(name, "bool"),
      );
      const why =
        !this.gps && this.onVor()
          ? "NAV1 is on a VOR of the route"
          : this.turned(crs)
            ? setupVarText("crs1", crs) + "° is the pilot's"
            : receives && !this.gps
              ? "the CDI is on NAV1"
              : gpsOnCourse()
                ? "the GPS is in OBS mode"
                : "";
      if (!why) {
        return courseStep(m.magnetic, ", " + m.of);
      }
      if (!this.said.has(m.key + why)) {
        this.said.add(m.key + why);
        setupNote("NAV1 course not set for " + m.of + ": " + why);
      }
      return null;
    }

    /**
     * Looks at the GPS's leg, each second of a flight, after the bug's look,
     * and sets the course to a new one's, once, or to a VOR's, see toVor:
     * returns what to tell, null for nothing. The first leg's of a flight
     * alone is notified; the page has each.
     * @returns {Promise<ArrivalTold | null> | null}
     */
    look() {
      const { bug } = this.setup;
      const crs = setupVar("crs1");
      this.lookCourse(crs, bug.settled);
      this.lookCdi();
      const air = flying();
      if (onGround()) {
        // After a takeoff also the leg it was set to before, whose looks
        // count anew for NO_COURSE_LOOKS.
        this.ground = true;
        this.done = false;
        this.looks = Math.min(this.looks, LEG_LOOKS);
        this.nav1 = setupVar("nav1");
        this.past.clear();
      }
      const leg = gpsLeg();
      const key = legKey(leg);
      if (key) {
        this.lookLeg(key, leg.prev, crs, air);
      }
      if (onGround()) {
        this.stale = this.leg;
        this.lifted = positionKnown() ? planePosition() : this.lifted;
      } else if (this.leg && this.leg !== this.stale) {
        this.stale = "";
      }
      const v = this.values(leg);
      if (air) {
        this.count(v);
        this.past.add(leg.prev);
        this.stale = this.fliesBack(v, leg.to) ? "" : this.stale;
      }
      if (
        !air ||
        this.cdiLooks > 0 ||
        this.off ||
        this.shownBy ||
        !(bug.on && bug.mine && bug.settled) ||
        bug.setting ||
        this.setup.runs() ||
        !positionKnown() ||
        !SimVar.GetSimVarValue("NAV AVAILABLE:1", "bool") ||
        SimVar.GetSimVarValue("PLANE ALT ABOVE GROUND", "feet") < COURSE_AGL_FT
      ) {
        return null;
      }
      const back = this.toVor(crs, leg.to);
      if (back) {
        return this.set(back, crs);
      }
      if (!key || key !== this.leg) {
        return null;
      }
      const not =
        this.whyNot() ||
        (this.leadsBack(leg) ? "it leads back to where you took off" : "");
      const turned = this.turned(crs);
      this.due = turned && this.due !== null ? this.due : !not;
      if (this.done) {
        return null;
      }
      const found = this.finds(v);
      const there =
        !!found && degreesApart(crs, found.magnetic) <= (turned ? OWN_DEG : 1);
      const why =
        not ||
        (turned && !there ? "turned by the pilot" : "") ||
        (!found && this.looks >= NO_COURSE_LOOKS ? "not plausible" : "");
      if (why || !found) {
        if (why) {
          this.says(leg, v, "NAV1 course left alone, " + why);
        }
        return null;
      }
      this.says(leg, v, "NAV1 course follows " + found.by);
      this.done = true;
      const to = ", leg to " + leg.next;
      if (there) {
        this.own = crs;
        this.ours = turned ? NaN : crs;
        this.line = courseStep(Math.round(crs) || 360, to).line;
        this.notes(this.line + ": there already");
        return null;
      }
      return this.set(courseStep(found.magnetic, to), crs);
    }

    /** Notes where the CDI is, see CDI_LOOKS, so that a flicker is none. */
    lookCdi() {
      const gps = !!SimVar.GetSimVarValue("GPS DRIVES NAV1", "bool");
      this.cdiLooks = gps === this.gps ? 0 : this.cdiLooks + 1;
      if (this.gps === null || this.cdiLooks >= CDI_LOOKS) {
        this.toNav = !!this.gps;
        this.gps = gps;
        this.cdiLooks = 0;
      }
    }

    /**
     * NAV1's step back to the course of the route's leg to the VOR it is on,
     * once as the CDI went from GPS to NAV1, also before the takeoff, null for
     * none: not without a set-up since the last landing, whose route it goes
     * by; nor from crs, the course now, unless SkyDemonConnect set it; nor to
     * a VOR passed, by the leg to it or the GPS's; nor from a crs which
     * by to, where the GPS's leg goes, leads to or from the VOR another way
     * than the route's, e.g. Direct-To or on a VOR approach, by which the
     * autopilot may fly on. The leg's is due again then, for the CDI back on
     * GPS.
     * @param {number} crs
     * @param {{ lat: number, lon: number } | null} to
     * @returns {SetupStep | null}
     */
    toVor(crs, to) {
      const went = this.toNav;
      this.toNav = false;
      const { applied } = this.setup;
      if (!went || !applied || !sameSetupVar("crs1", crs, this.ours)) {
        return null;
      }
      const mhz = setupVar("nav1");
      const here = planePosition();
      const vor = applied.vors.find(
        (v) =>
          sameSetupVar("nav1", mhz, v.mhz) &&
          !this.past.has(v.name) &&
          besideLine(v.at, v.course, here).ahead < 0,
      );
      if (!vor || degreesApart(crs, vor.magnetic) < 1) {
        return null;
      }
      const course = crs + simVariation();
      const { ahead, off } = besideLine(vor.at, course, to || here);
      const near = Math.abs(ahead) * Math.tan((TOLD_DEG * Math.PI) / 180);
      if (
        degreesApart(course, vor.course) > TOLD_DEG &&
        off <= Math.max(near, FLOWN_OFF_M)
      ) {
        return null;
      }
      this.done = false;
      return Object.assign(
        courseStep(vor.magnetic, ", leg to the VOR " + vor.name),
        { follows: { key: "nav1", vor: vor.name } },
      );
    }

    /**
     * Notes whose the course, crs, is: see HeadingBug.look.
     * @param {number} crs
     * @param {boolean} settled
     */
    lookCourse(crs, settled) {
      if (this.shownBy) {
        const shows = sameSetupVar("crs1", crs, this.own);
        if (shows || Date.now() >= this.shownBy) {
          this.own = crs;
          this.shownBy = 0;
        }
      } else if (
        isNaN(this.own) ||
        (!settled && !sameSetupVar("crs1", crs, this.seen))
      ) {
        this.own = crs;
      }
      this.seen = crs;
    }

    /**
     * Counts the looks at the leg of key, whose point before is prev, and
     * begins it at LEG_LOOKS: a course the pilot turned stays until the leg
     * after, one turned on the ground through the first.
     * @param {string} key
     * @param {string} prev
     * @param {number} crs
     * @param {boolean} air
     */
    lookLeg(key, prev, crs, air) {
      if (key !== this.at) {
        this.startLeg(
          key,
          air && !prev && positionKnown() ? planePosition() : null,
          this.turned(crs) ? crs : NaN,
        );
      }
      this.looks++;
      if (this.looks < LEG_LOOKS || key === this.leg) {
        return;
      }
      const first = this.leg === "";
      this.leg = key;
      if (!air || first) {
        this.done = air && !this.ground;
        return;
      }
      const turned = !isNaN(this.handed);
      if (!this.due || (this.done && !turned)) {
        this.turns = 0;
      }
      if (turned) {
        this.turns += this.due ? 1 : 0;
        this.own = this.handed;
      }
      this.done = false;
      this.due = null;
      if (this.turns >= TURNED_LEGS && !this.off) {
        this.off = true;
        setupNote(
          "NAV1 course left to the pilot for this flight: turned on " +
            TURNED_LEGS +
            " legs in a row",
        );
      }
    }

    /**
     * What tells the course of leg: told, the desired track the sim tells,
     * NaN for none; line, that between its points, from where it came
     * without one before it, null where they aren't known, see
     * magneticCourse, with from; magnetic, line's to a fraction; hold, it goes
     * back to its point before; and track, the one flown, true, and variation.
     * @param {ReturnType<typeof gpsLeg>} leg
     */
    values(leg) {
      const variation = simVariation();
      const told = heading360(
        Number(SimVar.GetSimVarValue("GPS WP DESIRED TRACK", "degrees")),
      );
      const from = leg.prev ? leg.from : this.from;
      const { to } = leg;
      const length =
        from && to ? distanceM(from.lat, from.lon, to.lat, to.lon) : NaN;
      const line =
        from && to && length >= LEG_MIN_M
          ? Object.assign(
              { from },
              magneticCourse(initialCourse(from, to), variation),
            )
          : null;
      return {
        // 0 is none, also where it is north: the points tell then.
        told: told >= 0.05 ? told : NaN,
        line,
        hold: leg.prev === leg.next || length < LEG_MIN_M,
        magnetic: line ? heading360(line.course - variation) : NaN,
        track: Number(
          SimVar.GetSimVarValue("GPS GROUND TRUE TRACK", "degrees"),
        ),
        variation,
      };
    }

    /**
     * Counts the looks in a row at which v, see values, says the same.
     * @param {ReturnType<CourseFollow["values"]>} v
     */
    count(v) {
      const same = degreesApart(v.told, this.told) <= STEADY_DEG;
      this.steady = same ? this.steady + 1 : v.told >= 0 ? 1 : 0;
      this.told = same ? this.told : v.told;
      const { line, track } = v;
      const flies =
        !!line &&
        degreesApart(track, line.course) <= FLOWN_DEG &&
        besideLine(line.from, line.course, planePosition()).off <= FLOWN_OFF_M;
      this.flown = flies ? this.flown + 1 : 0;
      const fits = degreesApart(track - v.variation, v.told) <= FLOWN_DEG;
      this.fits = fits ? this.fits + 1 : 0;
    }

    /**
     * Whether leg, the one flown, is one the GPS was on before the takeoff,
     * back to the airport left: of the flight before, as the next route isn't
     * loaded yet, or of a touch and go there. Not once the GPS went on to
     * another, as at the end of a round trip, or the aircraft flies it, see
     * fliesBack, nor one that leads away, see BACK_M; without a point before
     * it only one that ends at the airport.
     * @param {ReturnType<typeof gpsLeg>} leg
     */
    leadsBack({ from, to }) {
      const { lifted } = this;
      if (!to || !lifted || !this.stale) {
        return false;
      }
      const m = distanceM(to.lat, to.lon, lifted.lat, lifted.lon);
      return from
        ? m <= BACK_M &&
            m < distanceM(from.lat, from.lon, lifted.lat, lifted.lon)
        : m <= AERODROME_MATCH_M;
    }

    /**
     * Whether the aircraft flies the leg of v, see values, on to to, from
     * farther off than BACK_M: then it comes home on it, which the GPS had all
     * the time.
     * @param {ReturnType<CourseFollow["values"]>} v
     * @param {{ lat: number, lon: number } | null} to
     */
    fliesBack(v, to) {
      const here = planePosition();
      return (
        !!to &&
        Math.max(this.flown, this.fits) >= FLOWN_LOOKS &&
        distanceM(here.lat, here.lon, to.lat, to.lon) > BACK_M &&
        degreesApart(initialCourse(here, to), v.track) <= FLOWN_DEG
      );
    }

    /** Why the course isn't the GPS's now, "" where it is. */
    whyNot() {
      if (!this.gps) {
        return "the CDI isn't on GPS";
      }
      if (gpsOnCourse()) {
        return "the GPS is in OBS mode";
      }
      // Its course is dialled before it is received.
      const mhz = setupVar("nav1");
      if (localizerMhz(mhz) && !sameSetupVar("nav1", mhz, this.nav1)) {
        return "NAV1 was tuned to a localizer in flight";
      }
      return SimVar.GetSimVarValue("NAV HAS LOCALIZER:1", "bool")
        ? "NAV1 receives a localizer"
        : "";
    }

    /**
     * The course of the leg of v, see values, magnetic, in whole degrees, and
     * what it is by, null while none is plausible: the desired track told
     * where it is the one between the points, as a true one taken for what
     * it is; else that, once the aircraft flies it, but not where the one told
     * turns, as along an arc; else the one told, once it was steady and flown
     * for a while, but not in a hold, which flies two.
     * @param {ReturnType<CourseFollow["values"]>} v
     * @returns {{ magnetic: number, by: string } | null}
     */
    finds(v) {
      const { told, line } = v;
      const magnetic = Math.round(told) || 360;
      const steady = this.steady >= STEADY_LOOKS;
      if (line && steady) {
        const off = degreesApart(told, v.magnetic);
        if (
          off > TOLD_TRUE_DEG &&
          degreesApart(told, line.course) <= TOLD_TRUE_DEG
        ) {
          return { magnetic: line.magnetic, by: "it, told as a true one" };
        }
        if (off <= TOLD_DEG) {
          return { magnetic, by: "it as told" };
        }
      }
      if (line && this.flown >= FLOWN_LOOKS && (steady || isNaN(told))) {
        return { magnetic: line.magnetic, by: "the points" };
      }
      return !v.hold && this.steady >= ALONE_LOOKS && this.fits >= FLOWN_LOOKS
        ? { magnetic, by: "it as told and flown" }
        : null;
    }

    /**
     * Tells the log what the sim says of leg, v, see values, and what came of
     * it, each what once a flight; of the legs after it left alone alike, only
     * that. One set is told as it is, see HeadingBug.put.
     * @param {ReturnType<typeof gpsLeg>} leg
     * @param {ReturnType<CourseFollow["values"]>} v
     * @param {string} what
     */
    says(leg, v, what) {
      if (this.said.has(what)) {
        if (!what.includes("follows")) {
          this.notes(what + ", leg to " + leg.next);
        }
        return;
      }
      this.said.add(what);
      this.said.add(what + ", leg to " + leg.next);
      const deg = (/** @type {number} */ d) => d.toFixed(1) + "°";
      setupNote(
        "GPS leg from " +
          (leg.prev || "none") +
          " to " +
          leg.next +
          ": desired track " +
          (v.told >= 0 ? deg(v.told) : "not told") +
          ", by its points " +
          (v.line
            ? deg(v.magnetic) + " magnetic, " + deg(v.line.course) + " true"
            : "not known") +
          ", flown " +
          deg(heading360(v.track - v.variation)) +
          " magnetic: " +
          what,
      );
    }

    /** Tells the log text, of a leg, once a flight, see LEGS_LOGGED. */
    notes(/** @type {string} */ text) {
      if (!this.said.has(text) && this.legNotes < LEGS_LOGGED) {
        this.said.add(text);
        this.legNotes++;
        setupNote(text);
      }
    }

    /**
     * Sets the course by step, from crs, and returns what to tell, null for
     * nothing: the first leg's of a flight, and one not taken, after which it
     * is left alone. Never fails.
     * @param {SetupStep} step
     * @param {number} crs
     * @returns {Promise<ArrivalTold | null>}
     */
    async set(step, crs) {
      if (
        !(await this.setup.bug.put([step], { crs1: crs })) ||
        step.result === ""
      ) {
        return null;
      }
      const ok = step.result !== "not";
      this.line = String(step.shown);
      this.off = this.off || !ok;
      if (ok && (this.notified || step.follows)) {
        return null;
      }
      this.notified = true;
      const line = this.line + (ok ? ": it follows the GPS's legs" : "");
      return { line, summary: line, ok };
    }
  }
