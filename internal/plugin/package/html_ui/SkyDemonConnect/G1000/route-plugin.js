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
  // The first request comes this long after the flight has started. The EFB
  // app waits longer for it, to tell that a G1000 loads the routes.
  const AFTER_START_MS = 8000;
  // The G1000 loads the EFB's route by itself, which would replace ours: v2
  // does 2 s after the flight has started and the sim's route manager is
  // there, whichever comes last, and holds the flight plan from then until
  // it is done. Ours waits this long after both, and no longer than
  // MANAGER_MS for the manager, without which v2 loads none.
  const OWN_LOAD_MS = 5000;
  const MANAGER_MS = 30000;
  // A route loaded while the flight plan is being changed is refused: a
  // load waits this long at most for it, looking every IDLE_POLL_MS.
  const IDLE_MS = 30000;
  const IDLE_POLL_MS = 250;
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
  // The G1000 marks an altitude invalid that needs a descent steeper than
  // 6 degrees from the one before. Less here, as its distances differ a
  // little from the route's.
  const MAX_DESCENT_DEG = 5;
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
      // The levels per leg become constraints after loading: see
      // levelConstraints.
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
   * The altitude each point of a route is crossed at, in feet, 0 without
   * one. levels holds, for each point, the level of the leg to it: 0 for
   * the start, and when there is none. atEnd holds whether that leg changes
   * to its level only after its start, not by it.
   *
   * As SkyDemon's profile: a point is crossed at the level of the leg from
   * it, climbing or descending to it before, or at the level of the leg to
   * it when SkyDemon changes only after the point. The destination, an
   * airport at destinationFt or NaN, is crossed at circuit altitude when
   * that is below the last leg's level, else at none: nothing climbs to it.
   */
  function crossings(levels, atEnd, destinationFt) {
    const last = levels.length - 1;
    const out = levels.map(() => 0);
    // The level flown: a leg without one keeps the one before.
    let level = 0;
    for (let i = 1; i <= last; i++) {
      level = levels[i] > 0 ? levels[i] : level;
      const next = i < last && levels[i + 1] > 0 ? levels[i + 1] : level;
      out[i] = next !== level && !atEnd[i + 1] ? next : level;
    }

    if (isFinite(destinationFt) && last > 0) {
      const circuit =
        Math.ceil((destinationFt + CIRCUIT_FT) / ROUND_FT) * ROUND_FT;
      out[last] = circuit < level ? circuit : 0;
    }

    return out;
  }

  /**
   * The altitude constraints for a route's levels, as a map from the index
   * of the point to { climb, feet }, and how many altitudes were dropped:
   * see crossings for the arguments. along holds, for each point, the
   * distance from the start along the route, in meters.
   *
   * The G1000's VNAV plans one descent, and shows its altitudes only: one
   * above the one before it would be marked invalid. So the descent starts
   * at the top, the last point reached climbing, which gets its altitude,
   * as does each point after it that is crossed lower than the one before.
   * The points before the top get climb constraints, which the G1000 keeps
   * without showing or flying them: their rows stay empty rather than
   * show the altitude of the top. One below an earlier one would be marked
   * invalid as well, and is dropped.
   *
   * The top gets none when the next lower altitude is too close for a
   * descent from it, e.g. the circuit altitude of a destination right
   * after the last waypoint: that one would be marked invalid, and VNAV
   * would plan no descent at all. Without, it plans one through the top.
   */
  function levelConstraints(levels, atEnd, destinationFt, along) {
    const at = crossings(levels, atEnd, destinationFt);
    const out = new Map();
    let dropped = 0;

    let top = 0;
    let before = 0;
    at.forEach((feet, i) => {
      if (feet > 0) {
        top = feet > before ? i : top;
        before = feet;
      }
    });
    if (top === 0) {
      return { constraints: out, dropped };
    }

    before = 0;
    for (let i = 1; i < top; i++) {
      if (at[i] <= 0) {
        continue;
      }
      if (at[i] >= before) {
        out.set(i, { climb: true, feet: at[i] });
        before = at[i];
      } else if (at[i] !== at[i - 1]) {
        // Counted once where it starts, not at each point it holds for.
        dropped++;
      }
    }

    // The first altitude below the top, if any, and whether a descent
    // from the top reaches it.
    const lower = at.findIndex((feet, i) => i > top && feet > 0);
    const reachable =
      lower < 0 ||
      (at[top] - at[lower]) * METERS_PER_FT <=
        Math.tan((MAX_DESCENT_DEG * Math.PI) / 180) *
          (along[lower] - along[top]);
    if (reachable) {
      out.set(top, { climb: false, feet: at[top] });
    }

    before = at[top];
    for (let i = top + 1; i < at.length; i++) {
      if (at[i] > 0 && at[i] < before) {
        out.set(i, { climb: false, feet: at[i] });
        before = at[i];
      }
    }

    return { constraints: out, dropped };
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
   * Returns how many are missing, with no fix in the plan for them, and
   * how many were dropped.
   */
  function setLevels(fms, route, plan) {
    const levels = route.points.map((p) => p.levelFt || 0);
    // The distance of each point from the start, along the route.
    let meters = 0;
    const along = route.points.map((p, i) => {
      const from = route.points[Math.max(0, i - 1)];
      meters += distanceM(from.lat, from.lon, p.lat, p.lon);
      return meters;
    });
    const { constraints, dropped } = levelConstraints(
      levels,
      route.points.map((p) => !!p.levelAtEnd),
      plan.destination ? elevationFt(plan.destination) : NaN,
      along,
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
    return { missing: constraints.size - set, dropped };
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
      // ownLoaded is done once the G1000 has loaded its own route.
      this.ownLoaded = ownRouteLoaded(this.version);
      console.log(
        "[SkyDemonConnect] route plugin installed in the G1000 " + this.version,
      );
      flightStarted()
        .then(() => sleep(AFTER_START_MS))
        .then(() => this.poll());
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
      const fromStart = distanceFromStart(route);

      if (atStart(route)) {
        // A dialog still open for an older route then loads nothing. Not
        // waited for: the G1000 keeps asking meanwhile, which tells the
        // EFB app that it loads the routes.
        this.pending = null;
        this.load(route, true);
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

      this.ask(route);
    }

    /** Asks whether to load route, which replaces the active flight plan. */
    ask(route) {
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

    /**
     * Loads route once the loads before it are done, failed or not.
     * unasked: without having asked, as the aircraft is at its start.
     */
    load(route, unasked) {
      const run = () => this.loadNow(route, !!unasked);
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

    async loadNow(route, unasked) {
      try {
        await this.ownLoaded;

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

        await idle(fms);
        // The waits may have taken a while. A newer route seen meanwhile
        // is loaded or asked about itself; off the ground or away from the
        // start by now, the flight plan isn't replaced without asking.
        if (unasked && route.id !== this.lastId) {
          return;
        }
        if (unasked && !atStart(route)) {
          this.ask(route);
          return;
        }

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
          const { missing, dropped } = setLevels(fms, route, plan);
          if (missing > 0) {
            without.push(missing + " of its altitudes");
          }
          if (dropped > 0) {
            without.push(dropped + " of its altitudes before the last climb");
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
    return (
      SimVar.GetSimVarValue("SIM ON GROUND", "bool") !== 0 &&
      distanceFromStart(route) <= NEAR_START_M
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Waits until the flight has started. */
  async function flightStarted() {
    if (sdk.GameStateProvider && sdk.GameState && sdk.Wait) {
      await sdk.Wait.awaitSubscribable(
        sdk.GameStateProvider.get(),
        (s) => s === sdk.GameState.ingame,
        true,
      );
    }
  }

  /**
   * Waits until the G1000 is done with the route it loads by itself when
   * the flight starts, the EFB's, which would replace one loaded before it:
   * see OWN_LOAD_MS. v1 has loaded its own by the first request. Never
   * fails: every load waits for it.
   */
  async function ownRouteLoaded(version) {
    try {
      await flightStarted();

      const managers = sdk.FlightPlanRouteManager;
      if (
        version !== "v2" ||
        !managers ||
        typeof managers.getManager !== "function"
      ) {
        await sleep(AFTER_START_MS);
        return;
      }

      // The manager the G1000 waits for as well: it is one per instrument.
      await Promise.race([
        Promise.resolve(managers.getManager()).catch(() => {}),
        sleep(MANAGER_MS),
      ]);
      await sleep(OWN_LOAD_MS);
    } catch (e) {
      console.error("[SkyDemonConnect] not waited for the G1000's route: " + e);
    }
  }

  /**
   * Waits while the flight plan is being changed as a whole, e.g. by a
   * route the G1000 loads, for IDLE_MS at most: v2 refuses to load a route
   * meanwhile.
   */
  async function idle(fms) {
    const until = Date.now() + IDLE_MS;
    while (Date.now() < until) {
      const fpl = fms.hasPrimaryFlightPlan() && fms.getPrimaryFlightPlan();
      if (!fpl || typeof fpl.getBatchStack !== "function") {
        return;
      }
      // Undefined without an open batch.
      const batches = fpl.getBatchStack();
      if (!batches || batches.length === 0) {
        return;
      }
      await sleep(IDLE_POLL_MS);
    }
  }

  sdk.registerPlugin(SkyDemonConnectRoutePlugin);
})();
