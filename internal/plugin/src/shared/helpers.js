  // ---- shared: helpers ----
  // The route plugin and the EFB app share these, as the requests and
  // facilities, see internal/plugin/src.

  /** s as text of HTML, its markup characters escaped. */
  function escapeHtml(s) {
    return String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * The sim's game states: the framework doesn't export them, the sim has
   * them as a global, e.g. GameState.ingame. Undefined without either.
   */
  function gameStates() {
    if (sdk.GameState) {
      return sdk.GameState;
    }
    return typeof GameState !== "undefined" ? GameState : undefined;
  }

  /** The game states G of no flight: the main menu, loading and briefing. */
  function awayStates(G) {
    return [G.mainmenu, G.loading, G.briefing].filter((s) => s !== undefined);
  }

  /**
   * Whether a flight runs: not in one of awayStates, as the EFB runs in
   * the menus too. Any other state, e.g. none, as the EFB's page may
   * have, or should a pause be one, keeps the flight going, as does a sim
   * whose state can't be told.
   */
  function inFlight() {
    const G = gameStates();
    const state = sdk.GameStateProvider && G && sdk.GameStateProvider.get();
    if (!state || typeof state.get !== "function") {
      return true;
    }
    return !awayStates(G).includes(state.get());
  }

  function onGround() {
    return SimVar.GetSimVarValue("SIM ON GROUND", "bool") !== 0;
  }

  /** How far the aircraft is from the start of a route, in meters. */
  function distanceFromStart(route) {
    const start = route.points[0];
    return distanceM(
      SimVar.GetSimVarValue("PLANE LATITUDE", "degrees"),
      SimVar.GetSimVarValue("PLANE LONGITUDE", "degrees"),
      start.lat,
      start.lon,
    );
  }

  /** Whether the aircraft is on the ground near the start of a route. */
  function atStart(route) {
    return onGround() && distanceFromStart(route) <= NEAR_START_M;
  }

  /**
   * The highest level of the route's legs: its cruise altitude, as
   * { feet, flightLevel }. The route's own only without any, as a leg
   * without its own already has it.
   */
  function highest(route) {
    let top = null;
    for (const p of route.points) {
      if ((p.levelFt || 0) > (top ? top.levelFt : 0)) {
        top = p;
      }
    }
    return top
      ? { feet: top.levelFt, flightLevel: !!top.flightLevel }
      : { feet: route.levelFt || 0, flightLevel: !!route.flightLevel };
  }

  /**
   * An altitude for the avionics, null without: feet, or as a flight level
   * with flightLevel, which the avionics take as a level, e.g. 55 for FL55,
   * not as feet.
   * @returns {FlightPlanRouteAltitude | null}
   */
  function altitude(feet, flightLevel) {
    if (!(feet > 0)) {
      return null;
    }
    return flightLevel
      ? {
          __Type: "JS_FlightAltitude",
          altitude: Math.round(feet / 100),
          isFlightLevel: true,
        }
      : { __Type: "JS_FlightAltitude", altitude: feet, isFlightLevel: false };
  }

  /**
   * An airport's elevation in feet, or NaN: the highest of its own and its
   * runways', as older facilities have none of their own, and one missing
   * may be 0.
   */
  function elevationFt(airport) {
    const meters = (airport.runways || [])
      .map((rwy) => rwy.elevation)
      .concat(airport.altitude)
      .filter((m) => Number.isFinite(m));
    // Whole feet: a round elevation in meters comes back a little above it,
    // which would round the circuit altitude up a step.
    return meters.length > 0
      ? Math.round(Math.max(...meters) / METERS_PER_FT)
      : NaN;
  }
  // ---- end shared: helpers ----
