  // ---- The cruise of the flights before ----------------------------------

  // A cruise measured counts for a route planned at most CRUISE_NEAR_FT above
  // or below it, and not where its speed or its fuel flow is more than
  // CRUISE_LIKE times the one planned, or as much less: that is a route of
  // another aircraft than the one in the sim.
  const CRUISE_NEAR_FT = 2000;
  const CRUISE_LIKE = 1.5;

  /**
   * What was measured of the aircraft in the sim in flights before: its
   * levels, and the fuel's weight, by which its fuel flow is in kg.
   * @typedef {{ levels: MeasuredLevel[], lbsPerGallon: number }} CruiseKept
   */

  /**
   * The cruise measured near the one route is planned at: altFt where, its
   * true airspeed, tas, and its fuel flow, burn, each beside what the profile
   * has there, planTas and planBurn, the burns in the route's fuel unit an
   * hour.
   * @typedef {{ altFt: number, tas: number, burn: number, planTas: number, planBurn: number }} CruiseMeasured
   */

  /**
   * Asks SkyDemonConnect for the cruise it kept of the aircraft in the sim,
   * see LevelKeeper: once for each aircraft, and again once one of this flight
   * is kept. What it answered is in cruise.
   */
  class CruiseBefore extends Asker {
    constructor() {
      super("cruise measured before", "levels");
      /** @type {Subject<CruiseKept | null>} */
      this.cruise = emptySubject();
      // of is the title of the aircraft the cruise is of.
      this.of = "";
    }

    /**
     * Asks for the cruise of the aircraft in the sim where it wasn't yet, of
     * the SkyDemonConnect of version, kept the number of those it took since
     * the app started. Another aircraft's goes at once.
     * @param {string} version
     * @param {number} kept
     */
    follow(version, kept) {
      const title = sentText("TITLE");
      if (title !== this.of) {
        this.of = title;
        this.show(null);
      }
      if (title === "") {
        return;
      }
      const url = MEASURED_URL + "?" + TITLE_PARAM + "=" + queryValue(title);
      this.ask(title + " " + kept, version, url, (said) => {
        // One that can't be told now leaves the one from before.
        if (said) {
          this.show(said.levels);
        }
      });
    }

    /** Has levels shown, null or empty for none, unless they are. */
    show(/** @type {MeasuredLevel[] | null} */ levels) {
      const lbsPerGallon = Number(
        SimVar.GetSimVarValue("FUEL WEIGHT PER GALLON", "pounds"),
      );
      const kept =
        levels && levels.length > 0 ? { levels, lbsPerGallon } : null;
      if (JSON.stringify(kept) !== JSON.stringify(this.cruise.get())) {
        this.cruise.set(kept);
      }
    }
  }

  /**
   * The cruise of kept nearest to the one route is planned at, null without
   * one near it, a cruise profile, or where it is another aircraft's.
   * @param {ServerRoute} route
   * @param {CruiseKept | null} kept
   * @returns {CruiseMeasured | null}
   */
  function cruiseMeasured(route, kept) {
    const perf = route.performance;
    const { feet } = plannedLevel(route);
    const off = (/** @type {MeasuredLevel} */ l) => Math.abs(l.altFt - feet);
    const near = (kept ? kept.levels : [])
      .slice()
      .sort((a, b) => off(a) - off(b))[0];
    if (!perf || !kept || !near || off(near) > CRUISE_NEAR_FT) {
      return null;
    }
    const planned = cruiseAt(perf, near.altFt);
    const planTas = trueAirspeed(perf, planned, near.altFt);
    const planBurn = planned ? planned.burn : 0;
    const unit = route.fuelUnit === "kg" ? "kg" : "L";
    const burn = fuelIn(near.gph, unit, kept.lbsPerGallon);
    const like = (/** @type {number} */ a, /** @type {number} */ b) =>
      a > 0 && b > 0 && a / b <= CRUISE_LIKE && b / a <= CRUISE_LIKE;
    return like(near.kt, planTas) && like(burn, planBurn)
      ? { altFt: near.altFt, tas: near.kt, burn, planTas, planBurn }
      : null;
  }

  /**
   * d as it would go with the cruise measured: its profile is faster or slower,
   * and burns more or less, as much as there, at every level, its climb and its
   * descent as they are. Without the sim, which a window on the PC lacks.
   * @param {RouteDetails} d
   * @param {CruiseMeasured} measured
   * @returns {RouteDetails}
   */
  function withMeasured(d, measured) {
    const fast = measured.tas / measured.planTas;
    const thirst = measured.burn / measured.planBurn;
    const perf = /** @type {ServerPerformance} */ (d.route.performance);
    const entries = (perf.entries || []).map((e) =>
      Object.assign({}, e, { kt: e.kt * fast, burn: e.burn * thirst }),
    );
    const performance = Object.assign({}, perf, { entries });
    const route = Object.assign({}, d.route, { performance });
    const { ways, sec, fuel, path } = legWaysOf(
      route,
      d.legs.fromFt,
      d.legs.toFt,
    );
    const legs = d.legs.legs.map((leg, i) =>
      Object.assign({}, leg, ways[i].way),
    );
    return Object.assign({}, d, {
      route,
      legs: Object.assign({}, d.legs, { legs, sec, fuel, path }),
    });
  }

  /**
   * What the page says of too little fuel at the landing of d with the cruise
   * measured, where the plan has enough or more: "" where not.
   * @param {RouteDetails} d
   * @param {CruiseMeasured | null} measured
   */
  function measuredLow(d, measured) {
    const last = d.legs.legs.length;
    /** @type {(d: RouteDetails) => LowFuel} */
    const lowOf = (d) => {
      const left = plannedLeft(d)[last];
      return left !== null ? lowFuel(left, d.route, 0, true) : "";
    };
    if (!measured || last === 0) {
      return "";
    }
    const low = lowOf(withMeasured(d, measured));
    if (LOW_FUEL.indexOf(low) <= LOW_FUEL.indexOf(lowOf(d))) {
      return "";
    }
    const text = lowFuelText(low, d.route, d.legs.legs[last - 1].to);
    return "With the cruise measured: " + text[0].toLowerCase() + text.slice(1);
  }

  /**
   * The cruise measured beside the one planned, as the HTML of a line below
   * that on the page Plan, in amber where the fuel gets too low by it: "" for
   * none.
   * @param {CruiseMeasured | null} measured
   * @param {ServerRoute} route
   * @param {boolean} low
   */
  function measuredHtml(measured, route, low) {
    if (!measured) {
      return "";
    }
    const { altFt, tas, burn, planTas, planBurn } = measured;
    const text =
      "Measured " +
      Math.round(tas) +
      " kt TAS · " +
      shownAmountText(burn, route) +
      " " +
      fuelUnitText(shownUnit(route)) +
      "/h at " +
      thousands(altFt) +
      " ft; planned " +
      Math.round(planTas) +
      " · " +
      shownAmountText(planBurn, route);
    return low ? '<span class="sdc-warn">' + text + "</span>" : text;
  }
