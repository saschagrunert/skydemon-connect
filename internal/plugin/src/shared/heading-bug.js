  // ---- shared: heading-bug ----
  // Lined up for takeoff: the nose within LINED_UP_DEG of a runway's
  // direction, on its width, or where the sim says the aircraft is on one,
  // as add-on scenery may draw it beside the sim's data, this far off, also
  // before its beginning; standing at LINED_UP_LOOKS looks in a row, a second
  // apart, or rolling at TAXI_KT. Design values.
  const LINED_UP_DEG = 10;
  const LINED_UP_OFF_M = 60;
  const LINED_UP_LOOKS = 3;
  // Established on final: this near the approach's course, by the track and
  // beside it, from this far before the final approach fix on, not higher
  // above the ground nor climbing more, at so many looks in a row. Off that
  // final again, so that its next counts: more than OFF_FINAL_DEG or
  // OFF_FINAL_M off, or that far past its ends. Design values.
  const FINAL_DEG = 15;
  const FINAL_OFF_M = 0.5 * METERS_PER_NM;
  const FINAL_BEFORE_M = 5 * METERS_PER_NM;
  const FINAL_AGL_MAX_FT = 5000;
  const FINAL_CLIMB_FPM = 300;
  const FINAL_LOOKS = 5;
  const OFF_FINAL_DEG = 90;
  const OFF_FINAL_M = METERS_PER_NM;
  // The aircraft shows the bug as set at most this much later: what it reads
  // until it does, or then, isn't the pilot's.
  const BUG_SHOWN_MS = AP_VERIFY_MS + 1000;

  /**
   * The runway the aircraft is lined up on, see linedUp: key, the airport's
   * and its own name, which name has alone, and its heading as magneticCourse
   * has it; hand, NAV1's course goes there too, see HeadingBug.course.
   * @typedef {{ key: string, name: string, magnetic: number, course: number, variation: number, hand?: boolean }} LinedUp
   */

  /**
   * The final of the approach loaded in the avionics, see finalOf in
   * approach.js: key tells it from others, name is the approach's; at, its
   * final approach fix, course, its true course from there, lengthM long, and
   * magnetic, as the approach has it; missed, on the missed approach.
   * @typedef {{ key: string, name: string, at: { lat: number, lon: number }, course: number, lengthM: number, magnetic: number, missed: boolean }} ApproachFinal
   */

  /**
   * The runway of fac, the sim's airport, the aircraft is lined up on, null
   * for none: of several the one it is off least, a degree counting as a
   * metre.
   * @param {any} fac
   * @returns {LinedUp | null}
   */
  function linedUp(fac) {
    if (!fac || !onGround() || !positionKnown()) {
      return null;
    }
    const nose = Number(
      SimVar.GetSimVarValue("PLANE HEADING DEGREES TRUE", "degrees"),
    );
    const slack = onRunway() ? LINED_UP_OFF_M : 0;
    /** @type {LinedUp | null} */
    let best = null;
    let least = Infinity;
    for (const { r, name, course, start, off } of runwaySides(
      fac.runways || [],
      planePosition(),
    )) {
      const turn = degreesApart(course, nose);
      if (
        turn <= LINED_UP_DEG &&
        off <= Math.max(Number(r.width) / 2 || 0, slack) &&
        start >= -LINED_UP_OFF_M &&
        start <= r.length &&
        off + turn < least
      ) {
        least = off + turn;
        best = Object.assign(
          { key: ident(fac) + " " + name, name },
          magneticCourse(heading360(course), simVariation()),
        );
      }
    }
    return best;
  }

  /**
   * Whether the sim says the aircraft is on a runway. UNCONFIRMED: that it
   * does on add-on scenery's too.
   */
  function onRunway() {
    return SimVar.GetSimVarValue("ON ANY RUNWAY", "bool") > 0;
  }

  /**
   * The step of the heading bug to course, line telling it, see SetupStep.
   * @param {number} course
   * @param {string} line
   * @returns {SetupStep}
   */
  function headingStep(course, line) {
    const what = "Heading bug " + degreesText(course) + "°";
    return {
      key: "hdg",
      want: course,
      set: keySetter("K:HEADING_BUG_SET", "number", course),
      group: "HDG",
      part: "HDG",
      label: "HDG",
      keeper: "autopilot",
      what,
      text: (v) => setupVarText("hdg", v) + "°",
      line: what + line,
      notTaken: what + " not taken by this aircraft",
    };
  }

  /**
   * What to tell of steps, the bug's and NAV1's course's, or either's, read
   * back: one line for both where they are alike, e.g. "Heading bug and course
   * 019°, runway 02"; null for nothing.
   * @param {SetupStep[]} steps
   * @returns {ArrivalTold | null}
   */
  function bugTold(steps) {
    const told = steps.filter((s) => s.result !== "");
    const [bug, course] = told.map((s) => String(s.shown));
    if (!bug) {
      return null;
    }
    const both = course && bug.replace("Heading bug", "NAV1 course") === course;
    const line = both
      ? bug.replace("Heading bug", "Heading bug and course")
      : bug + (course ? "; " + course : "");
    return { line, summary: line, ok: told.every((s) => s.result !== "not") };
  }

  /**
   * What follows NAV1's course where the pilot turns it by hand, see
   * CourseFollow, the EFB app's.
   * @typedef {{ line: string, reset: () => void, nextFlight: () => void, sets: (steps: SetupStep[]) => void, along: (m: { key: string, magnetic: number, of: string }) => SetupStep | null }} HandCourse
   */

  /**
   * Sets the heading bug at two moments: as the aircraft lined up for
   * takeoff, see atTakeoff, to that runway's heading, and as it is
   * established on the final of the approach loaded, see atFinal, to its
   * course: so that HDG goes on straight ahead there. Once at each, and
   * nothing but the bug, at a takeoff with NAV1's course where the pilot turns
   * that by hand, see course; never while HDG mode flies it. At a takeoff not
   * over a bug the pilot turned on the ground, e.g. to ATC's heading. The takeoff
   * by the one of the EFB app and the route plugin that sets up the cockpit,
   * see mine, the final by the plugin alone, which knows the approach. The
   * set-up owns it, see CockpitSetup, but its switch doesn't turn it off.
   */
  class HeadingBug {
    /** @param {CockpitSetup} setup */
    constructor(setup) {
      this.setup = setup;
      // on: its switch, as SkyDemonConnect's answers have it, off before the
      // first; final: the approach's final now, null for none, a route
      // plugin's.
      this.on = false;
      /** @type {() => ApproachFinal | null} */
      this.final = () => null;
      // course: NAV1's, which the pilot turns by hand, the EFB app's alone,
      // null in a route plugin, whose avionics turn theirs.
      /** @type {HandCourse | null} */
      this.course = null;
      // flight counts the sim's flights; setting: a set not read back yet.
      this.flight = 0;
      this.setting = false;
      // settled: the avionics have had power for SETUP_POWER_MS, see look.
      this.settled = false;
      // Set by reset and nextFlight, here too for their types.
      this.mine = false;
      this.line = "";
      this.powerAt = 0;
      this.shownBy = 0;
      this.own = NaN;
      this.seen = NaN;
      this.looks = 0;
      this.reset();
    }

    /** Starts over with the sim's flight. */
    reset() {
      this.flight++;
      // mine: this script sets up the cockpit now; line: what it did last,
      // for the page, "" once a set-up set the bug since; powerAt: since
      // when the avionics have power, by Date.now, 0 without; shownBy: until
      // when own, the bug last set, may yet show, alike, see BUG_SHOWN_MS, 0
      // once it does.
      this.mine = false;
      this.line = "";
      this.powerAt = 0;
      this.shownBy = 0;
      this.nextFlight();
      if (this.course) {
        this.course.reset();
      }
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      // own: the bug as it isn't the pilot's of the ground, see look, NaN
      // before, seen: as of the last look; takeoff and arrival: the runway
      // and the final done, by their keys, "" for none; at and looks: the
      // moment it is at, alike, and for how many looks in a row; flew: the
      // aircraft flew since, landed: and hasn't left the runway it came down
      // on yet; field: the airport looked up where it is, see airport; said:
      // why it last wasn't set.
      this.own = NaN;
      this.seen = NaN;
      this.takeoff = "";
      this.arrival = "";
      this.at = "";
      this.looks = 0;
      this.flew = false;
      this.landed = false;
      /** @type {{ at: { lat: number, lon: number }, fac: any, tries: number, asks: boolean } | null} */
      this.field = null;
      this.said = "";
      if (this.course) {
        this.course.nextFlight();
      }
    }

    /**
     * The runway of fac the set-up's bug goes to, see linedUp: null for none,
     * or with the switch off.
     * @param {any} fac
     */
    linedUpAt(fac) {
      const runway = this.on ? linedUp(fac) : null;
      return runway && Object.assign(runway, { hand: !!this.course });
    }

    /**
     * Notes that SkyDemonConnect sets steps now: a bug of them isn't the
     * pilot's, and on runway, which the aircraft is lined up on, null for
     * none, the takeoff's is done.
     * @param {SetupStep[]} steps
     * @param {LinedUp | null} [runway]
     */
    sets(steps, runway) {
      const step = steps.find((s) => s.key === "hdg");
      if (step) {
        this.own = step.want;
        this.shownBy = Date.now() + BUG_SHOWN_MS;
        this.line = "";
        this.takeoff = runway ? runway.key : this.takeoff;
      }
      if (this.course) {
        this.course.sets(steps);
      }
    }

    /**
     * Looks at the aircraft, each second of a flight, once the avionics'
     * power lasted SETUP_POWER_MS, and sets the bug where a moment came, see
     * set: null for nothing. A bug that changed on the ground is the
     * pilot's until the takeoff, but not as the avionics start.
     * @returns {Promise<ArrivalTold | null> | null}
     */
    look() {
      const now = Date.now();
      const powered = avionicsPowered(this.setup.busSeen || avionicsBusSeen());
      this.powerAt = powered ? this.powerAt || now : 0;
      const settled = powered && now - this.powerAt >= SETUP_POWER_MS;
      this.settled = settled;
      if (!SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
        return null;
      }
      const bug = setupVar("hdg");
      const ground = onGround();
      if (this.shownBy) {
        // Shown or not taken: from now on, one that changes is the pilot's.
        const shows = sameSetupVar("hdg", bug, this.own);
        if (shows || now >= this.shownBy) {
          this.own = bug;
          this.shownBy = 0;
        }
      } else if (
        !ground ||
        isNaN(this.own) ||
        (!settled && !sameSetupVar("hdg", bug, this.seen))
      ) {
        this.own = bug;
      }
      this.seen = bug;
      if (flying()) {
        this.flew = this.landed = true;
        this.takeoff = "";
        this.field = null;
      }
      const slewed = slewing(readSim);
      const m =
        !settled || slewed || !this.on || !positionKnown()
          ? this.none()
          : ground
            ? this.atTakeoff()
            : this.atFinal();
      return m && !this.shownBy && !this.setting && !this.setup.runs()
        ? this.set(m, bug)
        : null;
    }

    /** At neither moment. */
    none() {
      this.at = "";
      this.looks = 0;
      return null;
    }

    /**
     * Counts the looks in a row at the moment of key.
     * @param {string} key
     */
    counted(key) {
      this.looks = key === this.at ? this.looks + 1 : 1;
      this.at = key;
      return this.looks;
    }

    /**
     * The runway the aircraft is about to take off on, null for none, or one
     * done: lined up on it, see LINED_UP_LOOKS. Not as it lands, touches and
     * goes, or stops and goes, until it left the runway. Backtracked with a
     * stop, the other direction counts anew. While it stands with a set-up
     * waiting, that one sets the bug to the runway's, see linedUpAt.
     */
    atTakeoff() {
      this.arrival = "";
      const kt = groundSpeedKt();
      const rolls = kt >= TAXI_KT;
      const fac = this.mine && this.airport(rolls || onRunway());
      const end = fac ? linedUp(fac) : null;
      if (!end) {
        this.landed = this.landed && (!fac || rolls);
        return this.none();
      }
      const waits = this.setup.on && this.setup.waiting;
      const looks = kt < MOVING_KT ? this.counted(end.key) : 0;
      if (looks === 0) {
        this.none();
      }
      return this.landed ||
        end.key === this.takeoff ||
        !(rolls || (looks >= LINED_UP_LOOKS && !waits))
        ? null
        : { key: end.key, magnetic: end.magnetic, of: "runway " + end.name };
    }

    /**
     * The final of the approach loaded the aircraft is established on, null
     * for none, or one done, see FINAL_LOOKS: by where it flies, not by the
     * avionics' leg, which may still be one before it on radar vectors. Done
     * until it was off that final, see OFF_FINAL_M, or on the missed
     * approach.
     */
    atFinal() {
      const f = this.final();
      if (!f) {
        return this.none();
      }
      const { ahead, off } = besideLine(f.at, f.course, planePosition());
      const turn = degreesApart(
        SimVar.GetSimVarValue("GPS GROUND TRUE TRACK", "degrees"),
        f.course,
      );
      if (
        f.missed ||
        turn > OFF_FINAL_DEG ||
        off > OFF_FINAL_M ||
        ahead < -FINAL_BEFORE_M - OFF_FINAL_M ||
        ahead > f.lengthM + OFF_FINAL_M
      ) {
        this.arrival = "";
        return this.none();
      }
      const on =
        turn <= FINAL_DEG &&
        off <= FINAL_OFF_M &&
        ahead >= -FINAL_BEFORE_M &&
        ahead <= f.lengthM &&
        SimVar.GetSimVarValue("PLANE ALT ABOVE GROUND", "feet") <
          FINAL_AGL_MAX_FT &&
        SimVar.GetSimVarValue("VERTICAL SPEED", "feet per minute") <
          FINAL_CLIMB_FPM;
      if (!on) {
        return this.none();
      }
      return this.counted(f.key) < FINAL_LOOKS || f.key === this.arrival
        ? null
        : {
            key: f.key,
            magnetic: f.magnetic,
            of: "final" + (f.name && " of " + f.name),
          };
    }

    /**
     * The sim's airport where the aircraft is, null while not known: the
     * set-up's departure until it flew, else the nearest, looked up once a
     * place, and only where asks, ARRIVAL_TRIES times at most.
     * @param {boolean} asks
     */
    airport(asks) {
      const { applied } = this.setup;
      const here = planePosition();
      const near = (/** @type {{ lat: number, lon: number }} */ p) =>
        distanceM(p.lat, p.lon, here.lat, here.lon) <= NEAR_START_M;
      if (!this.flew && applied && applied.departure) {
        if (near(applied.departure)) {
          return applied.departure;
        }
      }
      if (!this.field || !near(this.field.at)) {
        this.field = { at: here, fac: null, tries: 0, asks: false };
      }
      const field = this.field;
      const loader = this.setup.facLoader();
      if (asks && loader && !field.asks && field.tries < ARRIVAL_TRIES) {
        field.asks = true;
        field.tries++;
        airportHere(loader, SETUP_LOOKUP_MS, NEAR_START_M, true).then(
          (fac) => {
            // Asked no more, also with none there.
            field.fac = fac;
          },
          (e) => {
            console.error(
              "[SkyDemonConnect] heading bug: no runways: " + errorText(e),
            );
            field.asks = false;
          },
        );
      }
      return field.fac;
    }

    /**
     * Sets the bug, now, to m's, once, but not in HDG mode, which m waits
     * for to end, nor, for a takeoff, over the pilot's, nor where it is there
     * already: why not goes to the log, once. At a takeoff NAV1's course
     * alike, see course, but where the bug is the pilot's. The framework's
     * directors tell the sim of HDG mode, also as the flight director's
     * alone, and of TRK mode alike. UNCONFIRMED: that aircraft with an
     * autopilot of their own do. Returns what to tell, null for nothing.
     * Never fails.
     * @param {{ key: string, magnetic: number, of: string }} m
     * @param {number} now
     * @returns {Promise<ArrivalTold | null>}
     */
    async set(m, now) {
      const takeoff = onGround();
      const step = headingStep(m.magnetic, ", " + m.of);
      const hdg = SimVar.GetSimVarValue("AUTOPILOT HEADING LOCK", "bool");
      const own = takeoff && !sameSetupVar("hdg", now, this.own);
      const why = hdg
        ? "HDG mode is on"
        : own
          ? step.text(now) + " is the pilot's"
          : sameSetupVar("hdg", now, m.magnetic)
            ? "there already"
            : "";
      if (!hdg) {
        this[takeoff ? "takeoff" : "arrival"] = m.key;
      }
      if (why && this.said !== m.key + why) {
        this.said = m.key + why;
        setupNote(step.what + " not set for " + m.of + ": " + why);
      }
      const course =
        takeoff && !hdg && !own && this.course ? this.course.along(m) : null;
      const steps = (why ? [] : [step]).concat(course || []);
      if (
        steps.length === 0 ||
        !(await this.put(steps, { hdg: now, crs1: setupVar("crs1") }))
      ) {
        return null;
      }
      if (step.result) {
        this.line = String(step.shown);
      }
      if (course && this.course && course.result) {
        this.course.line = String(course.shown);
      }
      return bugTold(steps);
    }

    /**
     * Sets steps, the aircraft holding now before, by key: read back, not set
     * again, and left to the pilot from then on: no read again nor set again
     * of the set-up puts its own back. Whether it did, not once the flight
     * was left. Never fails.
     * @param {SetupStep[]} steps
     * @param {Record<string, number>} now
     */
    async put(steps, now) {
      const { flight } = this;
      const live = () => this.flight === flight;
      this.setting = true;
      try {
        const { applied } = this.setup;
        for (const { key } of steps) {
          const was = applied && applied.steps.get(key);
          if (applied && was) {
            applied.steps.set(key, Object.assign({}, was, { result: "kept" }));
          }
        }
        this.sets(steps);
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (!live()) {
          return false;
        }
        readSteps(steps, now, reads);
        for (const s of steps) {
          setupNote(String(s.shown), s.result === "not");
        }
        return true;
      } catch (e) {
        console.error("[SkyDemonConnect] heading bug: " + errorText(e));
        return false;
      } finally {
        this.setting = false;
      }
    }
  }
  // ---- end shared: heading-bug ----
