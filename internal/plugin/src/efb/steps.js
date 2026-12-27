  // ---- The steps to a set cockpit ---------------------------------------

  // Why a cockpit set-up doesn't set up that being at the route's start,
  // standing, ends, see CockpitSetup.whyNot: any other reason stays.
  const NOT_AT_START =
    /^Cockpit not set up: (?:not at the route's start|the aircraft is rolling|taxiing)/;

  /**
   * Whether state, what a cockpit set-up does, see Sender.setupState,
   * tells that it waits for the avionics' power, or runs.
   * @param {string} state
   */
  function setsUp(state) {
    return state.includes(SETUP_WAITS_TEXT) || state.includes(SETUP_RUNS_TEXT);
  }

  /**
   * text, what a cockpit set-up says, without its end that says to tap Set
   * up the cockpit now, see SET_UP_FLOWN_TEXT, while the page can't have
   * that button, e.g. taxiing or in flight.
   * @param {string} text
   * @param {boolean} can
   */
  function whereToTap(text, can) {
    return can ? text : text.replace(SET_UP_FLOWN_TEXT, "");
  }

  // The line of a cockpit set-up's state, or of what it did, that tells
  // that it is of an airport alone, and of which, see
  // CockpitSetup.armedLine and airportRoute.
  const AIRPORT_ALONE = /^For ([^,\n]+), without a route: /m;

  /**
   * The steps to a cockpit set up, as the page shows them, see stepsHtml:
   * steps, each with its label and whether it is done, at, the index of
   * the one to do now, short, what to do in a few words, title and text,
   * the same in full, lasted, while the last step is the one to do now,
   * for how many of SETUP_POWER_MS's seconds the avionics have had power,
   * else null, stuck, whether the battery or the avionics have been waited
   * for so long that the aircraft may not tell of its power, away, whether
   * the aircraft isn't at the route's start, airport, the one that is set
   * up alone, "" for a route, and noLoads, why the set-up of a route
   * wouldn't load its fuel and payload now, see loadsHeldUp, "" where it
   * would, or for none to load; again, whether it is to set again what
   * the route changed alone, see CockpitSetup.pending; loads, whether the
   * fuel and payload are all that is left to do, see
   * CockpitSetup.loadLate; early, what became of them while it waits, see
   * Sender.loadsEarly; code, the
   * transponder's now, by which it would set that or not, and coded,
   * whether it won't, whatever that is, see CockpitSetup.transponderDone;
   * back, that the avionics are on again after a landing, for the airport's
   * set-up alone, which has yet to tell so, see SETUP_BACK_MS.
   * @typedef {{ steps: { label: string, done: boolean }[], at: number, short: string, title: string, text: string, lasted: number | null, stuck: boolean, away: boolean, airport: string, noLoads: string, again: boolean, loads: boolean, early: string, code: number, coded: boolean, back?: boolean }} StepsShown
   */

  /**
   * What the steps are told from, see SetupSteps.look: state, what the
   * cockpit set-up does, see Sender.setupState; route, whether a route
   * counts for the flight, from, the name of its start, "" for none,
   * atStart, whether the aircraft is there, moving, whether it taxies
   * there, noLoads, early, code and coded, see StepsShown, and free,
   * whether the engine may as well start first, which loses nothing.
   * @typedef {{ state: string, route: boolean, from: string, atStart: boolean, moving: boolean, noLoads: string, early: string, free: boolean, code: number, coded: boolean }} StepsOf
   */

  /**
   * Tells what a cockpit set-up still waits for, by the aircraft's own
   * signals, see avionicsPowered: only for the page, the set-up itself
   * waits by CockpitSetup.watchPower. A flight at a time.
   */
  class SetupSteps {
    constructor() {
      this.restart();
    }

    /** For a new flight. */
    restart() {
      // busSeen: the avionics' bus or circuit had power in this flight,
      // see avionicsPowered; since, when they got power, by Date.now, 0
      // while they have none, looked, whether that was looked at before:
      // on already as the flight starts, their power has lasted.
      this.busSeen = false;
      /** @type {number} */
      this.since = 0;
      this.looked = false;
      // offSince is when the avionics lost the power they had in this
      // flight, by Date.now, 0 while they have it, or had none yet: see
      // offFor.
      /** @type {number} */
      this.offSince = 0;
      // went is whether they were off since they last had power, not only
      // short of it, see avionicsOff, and back whether they were before
      // the power they have, which came in a turnaround.
      this.went = false;
      this.back = false;
      // waits is the step waited for, and waitsSince since when.
      this.waits = "";
      /** @type {number} */
      this.waitsSince = 0;
    }

    /**
     * Looks at the avionics' power, each second of a flight, turned
     * whether the aircraft stands in a turnaround, see Blocks.ground.
     * @param {boolean} [turned]
     */
    lookPower(turned) {
      this.busSeen = this.busSeen || avionicsBusSeen();
      if (!avionicsPowered(this.busSeen)) {
        if (this.since > 0) {
          this.offSince = Date.now();
        }
        this.since = 0;
        this.went = this.went || avionicsOff();
      } else if (this.since === 0) {
        this.since = this.looked ? Date.now() : Date.now() - SETUP_POWER_MS;
        this.offSince = 0;
        this.back = this.looked && this.went && !!turned;
        this.went = false;
      }
      this.looked = true;
    }

    /**
     * Whether the avionics had power in this flight and have been without
     * for ms: never of an aircraft that doesn't tell. After lookPower.
     * @param {number} ms
     */
    offFor(ms) {
      return this.offSince > 0 && Date.now() - this.offSince >= ms;
    }

    /**
     * The steps of w, null where the set-up waits for none of them: it
     * has another reason, which its state says, or no route and no
     * airport to set up for, or it waits for the next flight, but as the
     * avionics are turned on again. After lookPower.
     * @param {StepsOf} w
     * @returns {StepsShown | null}
     */
    look(w) {
      const nextFlight = w.state.includes(SETUP_NEXT_TEXT);
      const back =
        nextFlight &&
        this.back &&
        this.since > 0 &&
        Date.now() - this.since < SETUP_BACK_MS;
      const waits = back || w.state.includes(SETUP_WAITS_TEXT);
      const runs = w.state.includes(SETUP_RUNS_TEXT);
      const again = w.state.includes(AGAIN_YET_TEXT);
      const loads = w.state.includes(LOADS_YET_TEXT);
      const state = w.state.replace(/^The .*?: (?=Cockpit )/, "");
      const alone = AIRPORT_ALONE.exec(w.state);
      const route = w.route && !alone && !nextFlight;
      const none = !route && !waits && !runs;
      if (
        none ||
        (/^Cockpit (?:not set up|left as it is)/.test(state) &&
          !NOT_AT_START.test(state))
      ) {
        this.waits = "";
        return null;
      }
      const powered = this.since > 0 || runs;
      const steps = [
        {
          label: "Battery",
          done: powered || powerSignal("main bus") >= AP_POWER_V,
        },
        { label: "Avionics", done: powered },
        {
          label: loads && !again ? "Fuel, payload" : "Cockpit set",
          done: false,
        },
      ];
      // The airport's alone, without a route, has the last three. The fuel
      // and payload need no power: a step of their own once they load, but
      // not where something holds them up, which the page says.
      if (route) {
        const early = w.early === "loaded";
        steps.unshift(
          { label: "Route", done: true },
          {
            label: "At its start",
            done: (w.atStart && !w.moving) || waits || runs,
          },
          ...(early || w.early === "loading"
            ? [{ label: "Fuel, payload", done: early }]
            : []),
        );
      }
      // The last is never done here: the set-up then tells what it did.
      const at = steps.findIndex((s) => !s.done);
      const label = steps[at].label;
      const free = label === "Avionics" && w.free && !loads;
      // Off until after the engine start isn't stuck, but from then on.
      const waitsFor = label + (free ? " or the engine" : "");
      if (waitsFor !== this.waits) {
        this.waits = waitsFor;
        this.waitsSince = Date.now();
      }
      // Not on the way to the start, though the avionics are on.
      const lasted =
        at < steps.length - 1
          ? null
          : runs
            ? SETUP_POWER_MS
            : Math.min(Math.max(Date.now() - this.since, 0), SETUP_POWER_MS);
      const away = label === "At its start" && !w.atStart;
      const power = label === "Battery" || label === "Avionics";
      return Object.assign(
        {
          steps,
          at,
          lasted: lasted !== null ? Math.floor(lasted / 1000) : null,
          stuck:
            power && !free && Date.now() - this.waitsSince >= SETUP_SIGNALS_MS,
          away,
          airport: alone ? alone[1] : "",
          // One that sets again loads none but those left out before.
          noLoads: route && !away && (!again || loads) ? w.noLoads : "",
          again,
          loads: loads && !again,
          early: route ? w.early : "",
          code: w.code,
          coded: w.coded,
        },
        back && { back },
        // Loading before the avionics have power.
        label === "Fuel, payload" && at < steps.length - 1
          ? {
              short: LOADS_RUN_TEXT,
              title: LOADS_RUN_TEXT,
              text: "This takes a few seconds and needs no power",
            }
          : whatToDo(
              label,
              { from: w.from, free },
              away,
              lasted,
              runs,
              loads && !again,
            ),
        // Else the engine start, which may come next, leaves them out.
        power && w.noLoads === BRAKE_OFF_WHY && { text: SET_BRAKE_TEXT },
      );
    }
  }

  /**
   * What the page says of the step label, see StepsShown, of w, see
   * StepsOf: away, lasted, runs and loads as SetupSteps.look has them. The
   * avionics may come before the engine start, e.g. for the clearance of an
   * IFR flight, or after it.
   * @param {string} label
   * @param {Pick<StepsOf, "from" | "free">} w
   * @param {boolean} away
   * @param {number | null} lasted
   * @param {boolean} runs
   * @param {boolean} loads
   * @returns {{ short: string, title: string, text: string }}
   */
  function whatToDo(label, { from, free }, away, lasted, runs, loads) {
    if (label === "At its start" && !away) {
      return {
        short: "Stop to have the cockpit set",
        title: "Stop the aircraft",
        text: "The cockpit is set by itself once it stands still here",
      };
    }
    if (label === "At its start") {
      return {
        short: "Not at the route's start",
        title: "Go to " + (from || "the route's start"),
        text: "The cockpit is set by itself once the aircraft stands there",
      };
    }
    if (label === "Battery") {
      return {
        short: "Turn on the battery",
        title: "Turn on the battery",
        text: loads
          ? "The fuel and payload are loaded by themselves once the avionics have power"
          : "The cockpit is set by itself once the avionics have power, before or after the engine start",
      };
    }
    if (free) {
      return {
        short: "Turn on the avionics or start the engine",
        title: "Turn on the avionics",
        text: "Now or after the engine start: the cockpit is set by itself once they have power",
      };
    }
    if (label === "Avionics") {
      return {
        short: "Turn on the avionics",
        title: "Now turn on the avionics",
        text: "The battery is on, but the avionics have no power yet",
      };
    }
    const left = Math.ceil((SETUP_POWER_MS - Number(lasted)) / 1000);
    if (runs || left <= 0) {
      const now = loads
        ? "Loading the fuel and payload"
        : "Setting the cockpit";
      return {
        short: now,
        title: now,
        text: "The avionics have power: this takes a few seconds",
      };
    }
    return {
      short: "Avionics are starting",
      title: "Avionics are starting",
      text:
        (loads
          ? "The fuel and payload are loaded in "
          : "The cockpit is set in ") +
        left +
        (left === 1 ? " second" : " seconds") +
        ", once their power has lasted",
    };
  }
