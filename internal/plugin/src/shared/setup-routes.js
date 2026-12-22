  // ---- shared: setup-routes ----
  /**
   * Whether route starts where was, the route set up, does: that route
   * saved again in SkyDemon, or another from there, e.g. to another
   * destination, for which the cockpit is set again, see
   * CockpitSetup.again. Not the airport alone, see airportRoute.
   * @param {ServerRoute} route
   * @param {ServerRoute | null} was
   */
  function sameStart(route, was) {
    if (!was || airportOnly(route)) {
      return false;
    }
    const a = route.points[0];
    const b = was.points[0];
    return (
      !!a &&
      !!b &&
      Math.abs(a.lat - b.lat) < START_SAME_DEG &&
      Math.abs(a.lon - b.lon) < START_SAME_DEG
    );
  }

  /**
   * How the aircraft stands in a turnaround, by blocks, see Blocks.ground:
   * "parked with the engine stopped", the engines of an aircraft with
   * more; of one whose engines were never seen running, e.g. an electric
   * one or a glider, as Blocks.stillStand takes it.
   * @param {Blocks} blocks
   */
  function turnaroundText(blocks) {
    if (!blocks.ran) {
      return (
        "parked for " +
        PARKED_S +
        " s with the parking brake set, or for " +
        STILL_S / 60 +
        " min"
      );
    }
    const n = simCount("NUMBER OF ENGINES", MAX_ENGINES);
    return "parked with the engine" + (n > 1 ? "s" : "") + " stopped";
  }

  /**
   * Why the cockpit set-up sets up for route in a turnaround, see
   * CockpitSetup.flown, for the log and its state, see armedLine, e.g.
   * "after the landing at EDDP, parked with the engine stopped": at
   * the route's start, by the sim's code of its airport, else its
   * ident, if any, but not for the airport alone, whose name says it;
   * how is how the aircraft stands, see turnaroundText.
   * @param {ServerRoute} route
   * @param {string} how
   */
  function turnaroundWhy(route, how) {
    const at = airportOnly(route)
      ? ""
      : (route.airports || [])[0] || route.points[0].ident || "";
    return "after the landing" + (at ? " at " + at : "") + ", " + how;
  }

  /**
   * Why the cockpit set-up sets up with a tap on the EFB app's Set up the
   * cockpit now, with the sim's UTC of the tap, to the second, which tells
   * one tap's from another's: "set up with a tap at 14:32:10Z".
   */
  function tapWhy() {
    const t = Math.floor(
      Number(SimVar.GetSimVarValue("E:ZULU TIME", "seconds")) || 0,
    );
    const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
    return (
      SET_UP_TAPPED +
      two(Math.floor(t / 3600) % 24) +
      ":" +
      two(Math.floor(t / 60) % 60) +
      ":" +
      two(t % 60) +
      "Z"
    );
  }

  // The ID of the route the cockpit set-up sets up without a route, see
  // airportRoute, before the airport's code: SkyDemonConnect's routes'
  // IDs are hex, never this.
  const AIRPORT_ROUTE = "airport:";

  /**
   * The route the cockpit set-up sets up for where no route counts for
   * the flight, see CockpitSetup.airport: of fac alone, the sim's
   * airport where the aircraft stands, its one point, named e.g. "EDDS,
   * without a route"; VFR, as a flight without a route most likely is,
   * so that COM1's standby, after the field's own frequencies, is its
   * FIS first, see departureCalls; no level, nor loads. Its start is the airport, which the set-up's start
   * test goes by, see whyNot.
   * @returns {ServerRoute}
   */
  function airportRoute(fac) {
    const code = ident(fac);
    return {
      id: AIRPORT_ROUTE + code,
      name: code + ", without a route",
      routeNumber: 0,
      routeCount: 0,
      follows: "",
      points: [
        {
          lat: fac.lat,
          lon: fac.lon,
          levelFt: 0,
          flightLevel: false,
          levelAtEnd: false,
          aerodrome: true,
          type: "Aerodrome",
          ident: code,
        },
      ],
      airports: [code],
      savedAt: 0,
      levelFt: 0,
      flightLevel: false,
      vfr: true,
      aircraft: { name: "", registration: "" },
      loads: [],
      fuelUnit: "",
      fuelShown: "",
      fuelUnitAssumed: false,
      performance: null,
      profile: null,
      cockpitSetup: true,
      cockpitLoads: true,
    };
  }

  /**
   * Whether route is one of airportRoute's, the airport alone, not a
   * route of SkyDemon's.
   * @param {ServerRoute | null | undefined} route
   */
  function airportOnly(route) {
    return !!route && route.id.startsWith(AIRPORT_ROUTE);
  }
  // ---- end shared: setup-routes ----
