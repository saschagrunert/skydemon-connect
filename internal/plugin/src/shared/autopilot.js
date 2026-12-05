  // ---- shared: autopilot ----
  /**
   * The level of a route's first leg, { feet, flightLevel }, else the
   * route's own, null without either. SkyDemonConnect already gives a
   * leg without a level of its own the route's: this is for one without
   * any.
   * @param {ServerRoute} route
   */
  function firstLegLevel(route) {
    const leg = route.points[1];
    if (leg && leg.levelFt > 0) {
      return { feet: leg.levelFt, flightLevel: !!leg.flightLevel };
    }
    return route.levelFt > 0
      ? { feet: route.levelFt, flightLevel: !!route.flightLevel }
      : null;
  }

  /**
   * Whether the avionics, and with them the autopilot, have power: by
   * their bus's voltage, or the avionics circuit, whichever the
   * aircraft's electrical system has. An autopilot without may drop the
   * key event.
   */
  function avionicsPowered() {
    return (
      SimVar.GetSimVarValue("ELECTRICAL AVIONICS BUS VOLTAGE", "volts") >=
        AP_POWER_V || !!SimVar.GetSimVarValue("CIRCUIT AVIONICS ON", "bool")
    );
  }

  /**
   * What AutopilotAltitude tells the pilot of route: ok once read back
   * as set, not ok as read back unchanged.
   * @typedef {{ text: string, ok: boolean, route: ServerRoute }} AltitudeTold
   */

  /**
   * Sets the autopilot's altitude preselector to the level of a VFR
   * route's first leg, as the route plugin loads the route by itself at
   * its start, or the EFB app sends it so: once a flight, so that what
   * the pilot sets after it stays, e.g. a clearance, also with a route
   * saved anew, and only on the ground at the start, before the aircraft
   * has flown. Not once the pilot set another since the flight's first
   * poll, nor while an altitude hold is engaged, nor in an aircraft
   * without an autopilot. Without power for the avionics yet, as cold
   * and dark, the route waits for it, see tick.
   */
  class AutopilotAltitude {
    constructor() {
      // over: set, tried or given up in this flight. before: the
      // preselector at the flight's first poll with power, null until
      // then. waiting: the route to set it for once the avionics have
      // power, null without; told: a wait for power was logged in this
      // flight.
      this.over = false;
      /** @type {number | null} */
      this.before = null;
      /** @type {ServerRoute | null} */
      this.waiting = null;
      this.told = false;
    }

    /** Starts over, for a new flight. */
    reset() {
      this.over = false;
      this.before = null;
      this.waiting = null;
      this.told = false;
    }

    /**
     * Sets it for route, just loaded or sent, and returns what to tell
     * the pilot, see attempt.
     * @param {ServerRoute} route
     * @param {() => boolean} current
     * @param {boolean} flew
     * @returns {Promise<AltitudeTold | null>}
     */
    set(route, current, flew) {
      this.waiting = route;
      return this.attempt(current, flew);
    }

    /**
     * With each poll of a flight: notes the preselector at the first with
     * power, and sets it for the route waiting for power, if it has
     * come, see attempt.
     * @param {() => boolean} current
     * @param {boolean} flew
     * @returns {Promise<AltitudeTold | null>}
     */
    tick(current, flew) {
      if (this.before === null && avionicsPowered()) {
        this.before = SimVar.GetSimVarValue(AP_ALTITUDE, "feet");
      }
      return this.attempt(current, flew);
    }

    /**
     * Sets it for the route waiting and returns what to tell the pilot,
     * null for nothing. Read back neither as set nor unchanged, the pilot
     * set another meanwhile: nothing. flew tells whether the aircraft has
     * flown in this flight, current whether the flight it was for still
     * runs, as the read back comes AP_VERIFY_MS later. It sets it as MSFS's standard input
     * does, the key event of the preselector, of index 1 without one,
     * which the Garmin autopilots take as a set, not as a step.
     * @param {() => boolean} current
     * @param {boolean} flew
     * @returns {Promise<AltitudeTold | null>}
     */
    async attempt(current, flew) {
      const route = this.waiting;
      if (!route || this.over) {
        return null;
      }
      const level = firstLegLevel(route);
      const why = level ? this.whyNot(route, flew) : "no altitude";
      if (!level || why) {
        console.log("[SkyDemonConnect] autopilot altitude not set: " + why);
        this.waiting = null;
        return null;
      }
      if (!avionicsPowered()) {
        if (!this.told) {
          this.told = true;
          console.log(
            "[SkyDemonConnect] autopilot altitude waits for the avionics' power",
          );
        }
        return null;
      }
      this.over = true;
      const start = SimVar.GetSimVarValue(AP_ALTITUDE, "feet");
      if (this.before === null) {
        this.before = start;
      }
      if (start !== this.before) {
        console.log(
          "[SkyDemonConnect] autopilot altitude not set: the pilot's, " +
            start +
            " ft",
        );
        return null;
      }
      if (SimVar.GetSimVarValue("AUTOPILOT ALTITUDE LOCK", "bool")) {
        console.log(
          "[SkyDemonConnect] autopilot altitude not set: altitude hold on",
        );
        return null;
      }

      const feet = Math.round(level.feet / AP_STEP_FT) * AP_STEP_FT;
      const text = levelText(feet, level.flightLevel);
      // The sim's SetSimVarValue answers with a promise, also when it
      // refuses or takes long: read back all the same.
      try {
        await within(
          Promise.resolve().then(() =>
            SimVar.SetSimVarValue("K:AP_ALT_VAR_SET_ENGLISH", "number", feet),
          ),
          AP_SET_MS,
        );
      } catch (e) {
        console.error("[SkyDemonConnect] autopilot altitude: " + errorText(e));
      }
      await sleep(AP_VERIFY_MS);
      if (!current()) {
        return null;
      }
      const now = SimVar.GetSimVarValue(AP_ALTITUDE, "feet");
      if (Math.abs(now - feet) < AP_STEP_FT / 2) {
        return {
          text: "Autopilot altitude set to " + text + " (route's first leg)",
          ok: true,
          route,
        };
      }
      if (now !== start) {
        console.log(
          "[SkyDemonConnect] autopilot altitude set to " +
            now +
            " ft meanwhile, not " +
            feet,
        );
        return null;
      }
      console.error(
        "[SkyDemonConnect] autopilot altitude not taken: " + now + " ft",
      );
      return {
        text: "Autopilot altitude " + text + " not taken by this aircraft",
        ok: false,
        route,
      };
    }

    /**
     * Why it isn't set for route, "" for nothing, once the avionics have
     * power; flew: the aircraft has flown in this flight. An aircraft
     * without an autopilot is given up on for the flight.
     * @param {ServerRoute} route
     * @param {boolean} flew
     */
    whyNot(route, flew) {
      if (!route.vfr) {
        // An IFR route's altitudes are ATC's to give, also SkyDemon's
        // IFR+VFR, Mixed, which SkyDemonConnect serves as IFR.
        return "not a VFR route";
      }
      if (flew || !atStart(route)) {
        return "not at the start before a flight";
      }
      if (!SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
        this.over = true;
        return "none";
      }
      return "";
    }
  }
  // ---- end shared: autopilot ----
