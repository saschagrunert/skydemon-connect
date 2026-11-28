/**
 * SkyDemonConnect's G1000 route plugin.
 *
 * A global plugin for the MFD of Working Title's G1000 NXi, both versions in
 * MSFS 2024: v2 (target AS1000v2_MFD) and v1, the copy of MSFS 2020's
 * (AS1000_MFD). Every few seconds it asks SkyDemonConnect on this PC for the
 * route last saved in SkyDemon, and loads it into the active flight plan: on
 * the ground near its start right away, otherwise, if saved during the
 * flight, after asking.
 *
 * Plain JavaScript on purpose: it uses the avionics framework the G1000
 * already loaded (window.msfssdk, window.garminsdk), so it needs no build.
 */
(function () {
  "use strict";

  const sdk = window.msfssdk;
  const garmin = window.garminsdk;
  if (!sdk || typeof sdk.registerPlugin !== "function" || !sdk.AvionicsPlugin) {
    console.error("[SkyDemonConnect] no avionics framework, plugin not loaded");
    return;
  }

  // SkyDemonConnect writes the ID of this plugin's files here when it
  // installs it, and says when it installed another one since MSFS started.
  const PLUGIN_ID = "@SKYDEMON_CONNECT_PLUGIN_ID@";
  const PLUGIN_HEADER = "Skydemonconnect-Plugin";
  const ROUTE_URL =
    "http://127.0.0.1:49080/route?plugin=" + encodeURIComponent(PLUGIN_ID);
  // The G1000 loads the EFB's route 2 s after the flight has started, which
  // would replace ours: start asking only after that.
  const AFTER_START_MS = 8000;
  const POLL_MS = 3000;
  // Failed connections are costly for the sim's browser engine: ask less
  // often while SkyDemonConnect isn't running.
  const RETRY_MS = 30000;
  const MESSAGE_MS = 12000;
  // A dialog that ends without telling, as v1's may with CLR, asks no more
  // after this: the next route is asked about again.
  const DIALOG_MS = 120000;
  const METERS_PER_NM = 1852;
  // SkyDemon's aerodrome positions and the sim's differ by a few hundred
  // metres.
  const AERODROME_MATCH_M = 1 * METERS_PER_NM;
  // On the ground this close to its start, a route is loaded without asking.
  const NEAR_START_M = 5 * METERS_PER_NM;
  const EARTH_RADIUS_M = 6371008.8;
  const METERS_PER_FT = 0.3048;
  // The destination is reached at circuit altitude: this much above its
  // elevation, rounded up to ROUND_FT.
  const CIRCUIT_FT = 1000;
  const ROUND_FT = 100;
  // The framework's values, should an older one not export its enums.
  const PHASE = sdk.VerticalFlightPhase || {
    Climb: "Climb",
    Descent: "Descent",
  };
  const AT = sdk.AltitudeRestrictionType ? sdk.AltitudeRestrictionType.At : 1;
  const LEG = sdk.LegType || {};

  let messageTimer;

  /** Shows text on the MFD for a few seconds, and logs it. */
  function message(text, isError) {
    (isError ? console.error : console.log)("[SkyDemonConnect] " + text);

    let el = document.getElementById("skydemon-connect-message");
    if (!el) {
      el = document.createElement("div");
      el.id = "skydemon-connect-message";
      el.style.cssText = [
        "position:absolute",
        "left:50%",
        "top:7%",
        "transform:translateX(-50%)",
        "max-width:80%",
        "padding:6px 14px",
        "background:rgba(0,0,0,0.85)",
        "border:2px solid",
        "font-size:22px",
        "font-family:Roboto, sans-serif",
        "text-align:center",
        "z-index:10000",
        "pointer-events:none",
      ].join(";");
      document.body.appendChild(el);
    }

    el.style.borderColor = el.style.color = isError ? "#ffff00" : "#00ffff";
    el.textContent = "SkyDemonConnect: " + text;
    el.style.display = "block";
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      el.style.display = "none";
    }, MESSAGE_MS);
  }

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

  function distanceM(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /** The ident of a facility's ICAO string: type, region (2), airport (4), ident. */
  function ident(fac) {
    return fac.icao.substring(7).trim();
  }

  /** The sim's airport nearest to p within AERODROME_MATCH_M, or null. */
  async function nearestAirport(fms, p) {
    const session = await fms.facLoader.startNearestSearchSession(
      sdk.FacilitySearchType.Airport,
    );
    const found = await session.searchNearest(
      p.lat,
      p.lon,
      AERODROME_MATCH_M,
      5,
    );

    let best = null;
    let bestM = Infinity;
    for (const icao of found.added) {
      const fac = await fms.facLoader.getFacility(
        sdk.FacilityType.Airport,
        icao,
      );
      const m = fac ? distanceM(p.lat, p.lon, fac.lat, fac.lon) : Infinity;
      if (m < bestM) {
        best = fac;
        bestM = m;
      }
    }

    return best;
  }

  /**
   * The route's points with their airports: SkyDemon saves positions only.
   * A first or last point that is an airport becomes the departure or the
   * destination, every other airport a waypoint, every other point a user
   * waypoint at its position.
   */
  async function resolve(fms, route) {
    const legs = [];
    for (const [index, p] of route.points.entries()) {
      legs.push({
        index,
        lat: p.lat,
        lon: p.lon,
        airport: p.aerodrome ? await nearestAirport(fms, p) : null,
        inserted: true,
      });
    }

    const departure = legs[0].airport ? legs.shift().airport : null;
    const destination =
      legs.length > 0 && legs[legs.length - 1].airport
        ? legs.pop().airport
        : null;

    return { departure, destination, legs };
  }

  function altitude(feet) {
    return feet > 0
      ? { __Type: "JS_FlightAltitude", altitude: feet, isFlightLevel: false }
      : null;
  }

  /**
   * v2: hands the route to the loader the G1000 uses for the EFB's Send to
   * Avionics, as a route the EFB could have sent.
   */
  async function loadV2(fms, route, plan) {
    const R = sdk.FlightPlanRouteUtils;

    const r = R.emptyRoute();
    if (plan.departure) {
      r.departureAirport = plan.departure.icaoStruct;
    }
    if (plan.destination) {
      r.destinationAirport = plan.destination.icaoStruct;
    }
    r.cruiseAltitude = altitude(highest(route));
    r.isVfr = !!route.vfr;

    for (const p of plan.legs) {
      const leg = R.emptyEnrouteLeg();
      if (p.airport) {
        leg.fixIcao = p.airport.icaoStruct;
      } else {
        leg.hasLatLon = true;
        leg.lat = p.lat;
        leg.lon = p.lon;
      }
      // The levels per leg become constraints only where they change,
      // after loading: see levelConstraints.
      r.enroute.push(leg);
    }

    const loader = new garmin.GarminPrimaryFlightPlanRouteLoader(fms, {
      userFacilityScope: "NXI", // as the G1000's own, so its map shows them
      userFacilityIdentPrefix: "SKD",
      allowRnpArApproaches: false,
    });

    return loader.loadRoute(r);
  }

  /**
   * v1 has no route loader: builds the plan leg by leg. Returns true, or
   * the number of points the G1000 refused.
   */
  async function loadV1(fms, route, plan) {
    await fms.emptyPrimaryFlightPlan();

    const fpl = fms.getPrimaryFlightPlan();
    if (plan.departure) {
      fms.setOrigin(plan.departure);
    }

    let enroute = -1;
    for (const segment of fpl.segmentsOfType(
      sdk.FlightPlanSegmentType.Enroute,
    )) {
      enroute = segment.segmentIndex;
      break;
    }
    if (enroute < 0) {
      throw new Error("no enroute segment");
    }

    let user = 0;
    let skipped = 0;
    for (const p of plan.legs) {
      let fac = p.airport;
      if (!fac) {
        user++;
        // ICAO string: type, region (2), airport (4), ident (5): SKD01
        // to SKDZZ, in base 36 so that 1295 points fit.
        const icao =
          "U      SKD" + user.toString(36).toUpperCase().padStart(2, "0");
        if (icao.length > 12) {
          throw new Error("more than 1295 points");
        }
        fac = sdk.UserFacilityUtils.createFromLatLon(icao, p.lat, p.lon, true);
        fms.addUserFacility(fac);
      }
      // The inserted leg, undefined if refused.
      if (!fms.insertWaypoint(enroute, fac)) {
        p.inserted = false;
        skipped++;
      }
    }

    if (plan.destination) {
      fms.setDestination(plan.destination);
    }
    await fpl.calculate(0);

    return skipped > 0 ? skipped : true;
  }

  /**
   * The highest level of the route's legs, in feet: its cruise altitude. The
   * route's own only without any, as a leg without its own already has it.
   */
  function highest(route) {
    const max = route.points.reduce(
      (max, p) => Math.max(max, p.levelFt || 0),
      0,
    );
    return max > 0 ? max : route.levelFt || 0;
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
      .filter((m) => typeof m === "number" && isFinite(m));
    // Whole feet: a round elevation in meters comes back a little above it,
    // which would round the circuit altitude up a step.
    return meters.length > 0
      ? Math.round(Math.max(...meters) / METERS_PER_FT)
      : NaN;
  }

  /**
   * The altitude constraints for a route's levels, as a map from the index
   * of the point to { climb, feet }. levels holds, for each point, the level
   * of the leg to it, in feet: 0 for the start, and when there is none.
   * atEnd holds whether that leg reaches its level only by its end.
   *
   * As SkyDemon's profile: a leg's level is reached by the fix where the
   * leg starts, climbing or descending, or by the one where it ends when
   * SkyDemon says so. None at the start: the climb after departure is the
   * pilot's. The destination, an airport at destinationFt or NaN, is
   * reached at circuit altitude when that is below the last leg's level.
   */
  function levelConstraints(levels, atEnd, destinationFt) {
    const out = new Map();
    // The level of the last leg that has one: a leg without one changes
    // nothing.
    let before = 0;
    for (let i = 1; i < levels.length; i++) {
      const level = levels[i];
      if (level <= 0) {
        continue;
      }
      if (before > 0 && level !== before) {
        // Set after the leg before's at the same fix: there, this leg's
        // level is the one to have.
        out.set(atEnd[i] ? i : i - 1, { climb: level > before, feet: level });
      }
      before = level;
    }

    const last = levels.length - 1;
    if (isFinite(destinationFt) && last > 0) {
      const circuit =
        Math.ceil((destinationFt + CIRCUIT_FT) / ROUND_FT) * ROUND_FT;
      // Otherwise a last leg reaching its level by its end keeps it.
      if (circuit < before) {
        out.set(last, { climb: false, feet: circuit });
      }
    }

    return out;
  }

  function isDiscontinuity(leg) {
    const type = leg.leg.type;
    return (
      (LEG.Discontinuity !== undefined && type === LEG.Discontinuity) ||
      (LEG.ThruDiscontinuity !== undefined && type === LEG.ThruDiscontinuity)
    );
  }

  /**
   * Where the route's points are in the loaded plan: for each index of a
   * point, the indices of its segment and leg. Points the G1000 refused
   * have none, nor does any on the way if the plan doesn't match the route.
   */
  function fixes(fpl, route, plan) {
    const out = new Map();

    const enroute = [];
    for (const segment of fpl.segmentsOfType(
      sdk.FlightPlanSegmentType.Enroute,
    )) {
      segment.legs.forEach((leg, i) => {
        if (!isDiscontinuity(leg)) {
          enroute.push({ segment: segment.segmentIndex, leg: i });
        }
      });
    }
    const inserted = plan.legs.filter((p) => p.inserted);
    if (enroute.length === inserted.length) {
      inserted.forEach((p, k) => out.set(p.index, enroute[k]));
    } else {
      console.log(
        "[SkyDemonConnect] " +
          enroute.length +
          " legs for " +
          inserted.length +
          " points: no altitudes on the way",
      );
    }

    // The destination's leg, there without an arrival and approach.
    if (plan.destination) {
      for (const segment of fpl.segmentsOfType(
        sdk.FlightPlanSegmentType.Destination,
      )) {
        if (segment.legs.length > 0) {
          out.set(route.points.length - 1, {
            segment: segment.segmentIndex,
            leg: 0,
          });
        }
        break;
      }
    }

    return out;
  }

  /**
   * Sets the constraints for the route's levels: see levelConstraints.
   * Returns how many it couldn't, with no fix in the plan for them.
   */
  function setLevels(fms, route, plan) {
    const levels = route.points.map((p) => p.levelFt || 0);
    const constraints = levelConstraints(
      levels,
      route.points.map((p) => !!p.levelAtEnd),
      plan.destination ? elevationFt(plan.destination) : NaN,
    );
    const at = fixes(fms.getPrimaryFlightPlan(), route, plan);

    let set = 0;
    for (const [i, c] of constraints) {
      const fix = at.get(i);
      if (!fix) {
        continue;
      }
      fms.setUserConstraintAdvanced(
        fix.segment,
        fix.leg,
        c.climb ? PHASE.Climb : PHASE.Descent,
        AT,
        c.feet * METERS_PER_FT,
        false,
      );
      set++;
    }
    console.log(
      "[SkyDemonConnect] " + set + " of " + constraints.size + " altitudes set",
    );
    return constraints.size - set;
  }

  class SkyDemonConnectRoutePlugin extends sdk.AvionicsPlugin {
    onInstalled() {
      this.version =
        garmin && garmin.GarminPrimaryFlightPlanRouteLoader ? "v2" : "v1";
      // lastId is the route last loaded or asked about, pending the one a
      // dialog asks about.
      this.lastId = null;
      this.pending = null;
      // first: no route seen yet. A route saved before the flight is
      // often an old one, for another airport: only offered near its start.
      this.first = true;
      this.failing = false;
      this.warned = false;
      // retried is the route asked for again after a failed load.
      this.retried = null;
      // loads runs one load after the other: v1's is many steps.
      this.loads = Promise.resolve();
      console.log(
        "[SkyDemonConnect] route plugin installed in the G1000 " + this.version,
      );
      flightStarted().then(() => this.poll());
    }

    async poll() {
      let next = POLL_MS;

      try {
        const resp = await fetch(ROUTE_URL, { cache: "no-store" });
        if (resp.status !== 404 && !resp.ok) {
          throw new Error("HTTP " + resp.status);
        }

        if (this.failing) {
          this.failing = false;
          console.log("[SkyDemonConnect] connected");
        }

        const installed = resp.headers.get(PLUGIN_HEADER);
        if (installed && installed !== PLUGIN_ID && !this.warned) {
          this.warned = true;
          message("updated; restart MSFS to update its plugin as well", true);
        }

        // 404: no route saved yet.
        const route = resp.ok ? await resp.json() : null;
        const first = this.first;
        this.first = false;
        if (route && route.id !== this.lastId) {
          this.lastId = route.id;
          try {
            await this.offer(route, first);
          } catch (e) {
            // Not SkyDemonConnect's fault: say so, and ask again once.
            this.pending = null;
            message(route.name + " not offered: " + e, true);
            this.retry(route);
          }
        }
      } catch (e) {
        next = RETRY_MS;
        if (!this.failing) {
          this.failing = true;
          console.log(
            "[SkyDemonConnect] no route from " + ROUTE_URL + ": " + e,
          );
        }
      }

      setTimeout(() => this.poll(), next);
    }

    /**
     * Loads a new route near its start on the ground. Elsewhere it asks first,
     * unless the route is the one found at the start of the flight.
     */
    async offer(route, first) {
      const onGround = SimVar.GetSimVarValue("SIM ON GROUND", "bool") !== 0;
      const start = route.points[0];
      const fromStart = distanceM(
        SimVar.GetSimVarValue("PLANE LATITUDE", "degrees"),
        SimVar.GetSimVarValue("PLANE LONGITUDE", "degrees"),
        start.lat,
        start.lon,
      );

      if (onGround && fromStart <= NEAR_START_M) {
        // A dialog still open for an older route then loads nothing.
        this.pending = null;
        await this.load(route);
        return;
      }

      if (first) {
        console.log(
          "[SkyDemonConnect] route " +
            route.name +
            " starts " +
            Math.round(fromStart / METERS_PER_NM) +
            " NM away: not offered",
        );
        return;
      }

      // A dialog already open loads the newest route when accepted.
      const asking = this.pending !== null;
      this.pending = route;
      if (asking) {
        return;
      }

      const views = this.binder.viewService;
      if (!views) {
        this.pending = null;
        message("new route " + route.name + " not loaded: no dialog", true);
        return;
      }

      const dialog = views.open("MessageDialog", true).setInput({
        inputString:
          "Load the SkyDemon route " +
          escapeHtml(route.name) +
          "?<br>It replaces the active flight plan.",
        hasRejectButton: true,
        confirmButtonText: "LOAD",
        rejectButtonText: "KEEP",
      });
      // The G1000 has one MessageDialog for all its questions: the handlers
      // go with the first answer, or when it is closed with CLR, which
      // answers nothing, so that they never answer another question and
      // the next route is asked about again.
      const onClose = dialog.onClose;
      // Closing may come before the answer: the answer still counts.
      const closed = () => setTimeout(done, 0);
      let answered = false;
      const done = () => {
        if (answered) {
          return;
        }
        answered = true;
        dialog.onAccept.off(onAccept);
        if (onClose && typeof onClose.off === "function") {
          onClose.off(closed);
        }
        this.pending = null;
      };
      const onAccept = (sender, accept) => {
        const latest = this.pending;
        done();
        if (accept && latest) {
          this.load(latest);
        }
      };
      dialog.onAccept.on(onAccept);
      if (onClose && typeof onClose.on === "function") {
        onClose.on(closed);
      } else {
        setTimeout(done, DIALOG_MS);
      }
    }

    /** Loads route once the loads before it are done, failed or not. */
    load(route) {
      const run = () => this.loadNow(route);
      this.loads = this.loads.then(run, run);
      return this.loads;
    }

    /** Asks for route again at the next poll, once: e.g. the FMS wasn't ready. */
    retry(route) {
      if (this.retried !== route.id && this.lastId === route.id) {
        this.retried = route.id;
        this.lastId = null;
      }
    }

    async loadNow(route) {
      try {
        const fms = this.binder.fms;
        if (!fms || !fms.hasPrimaryFlightPlan()) {
          message("no flight plan to load " + route.name + " into", true);
          this.retry(route);
          return;
        }

        const plan = await resolve(fms, route);
        const name =
          plan.departure && plan.destination
            ? ident(plan.departure) + "-" + ident(plan.destination)
            : route.name;

        const ok =
          this.version === "v2"
            ? await loadV2(fms, route, plan)
            : await loadV1(fms, route, plan);
        if (ok !== true && typeof ok !== "number") {
          message(name + " not loaded: the G1000 refused it", true);
          this.retry(route);
          return;
        }

        // The route without them is still the route.
        const without = [];
        if (typeof ok === "number") {
          without.push(ok + " of its points");
        }
        try {
          const missing = setLevels(fms, route, plan);
          if (missing > 0) {
            without.push(missing + " of its altitudes");
          }
        } catch (e) {
          without.push("its altitudes");
          console.error("[SkyDemonConnect] altitudes not set: " + e);
        }

        // In flight, on to the leg nearest to the aircraft.
        if (
          SimVar.GetSimVarValue("SIM ON GROUND", "bool") === 0 &&
          typeof fms.activateNearestLeg === "function"
        ) {
          fms.activateNearestLeg();
        }

        if (without.length > 0) {
          message(name + " loaded without " + without.join(" and "), true);
        } else {
          message(name + " loaded");
        }
      } catch (e) {
        message(route.name + " not loaded: " + e, true);
        this.retry(route);
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
    }
  }

  /** Waits until the flight has started and the G1000 has loaded the EFB's route. */
  async function flightStarted() {
    if (sdk.GameStateProvider && sdk.GameState && sdk.Wait) {
      await sdk.Wait.awaitSubscribable(
        sdk.GameStateProvider.get(),
        (s) => s === sdk.GameState.ingame,
        true,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, AFTER_START_MS));
  }

  sdk.registerPlugin(SkyDemonConnectRoutePlugin);
})();
