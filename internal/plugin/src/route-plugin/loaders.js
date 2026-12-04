  /**
   * v2: hands the route to the loader the avionics, the G1000 unless
   * given, use for the EFB's Send to Avionics, as a route the EFB could
   * have sent: see avionicsOf. Once current says the load no longer
   * counts, as it took too long or a newer load or flight took over, it
   * starts nothing more; once taken says the latter, it leaves the user
   * waypoints to that, else keeps or puts them back. started is told the
   * route loader as it starts, which a load taking too long cancels: see
   * handOff.
   * @param {Fms} fms
   * @param {Avionics} [avionics]
   * @param {(loader: FlightPlanRouteLoader) => void} [started]
   */
  async function loadV2(
    fms,
    route,
    plan,
    current = () => true,
    taken = () => false,
    avionics = g1000Avionics(),
    started = () => {},
  ) {
    const R = sdk.FlightPlanRouteUtils;
    checkUsers(plan);

    const r = R.emptyRoute();
    if (plan.departure) {
      r.departureAirport = plan.departure.icaoStruct;
    }
    if (plan.destination) {
      r.destinationAirport = plan.destination.icaoStruct;
    }
    // The loader reads neither now; they are set as the EFB sets them.
    const cruise = highest(route);
    r.cruiseAltitude = altitude(cruise.feet, cruise.flightLevel);
    r.isVfr = !!route.vfr;

    // The user waypoints are ours, not the loader's, which would name
    // them by a prefix and number alone: see userPrefix. In the scope of
    // the avionics' own, so that their map shows them. They are added
    // before the loader empties the flight plan: those they replace are
    // kept for a load refused, or one that throws.
    const users = userFacilities(fms, plan, avionics.scope);
    const old = [];
    for (const fac of users) {
      old.push(
        await facility(
          fms.facLoader,
          sdk.FacilityType.USR,
          icaoValueOf(fac) || fac.icao,
        ),
      );
    }
    if (!current()) {
      return false;
    }
    let ok = false;
    try {
      for (const fac of users) {
        fms.addUserFacility(fac);
      }
      for (const p of plan.legs) {
        const leg = R.emptyEnrouteLeg();
        leg.fixIcao = (p.fix || p.userFac).icaoStruct;
        // The levels per leg become constraints after loading: see
        // levelConstraints.
        r.enroute.push(leg);
      }

      const loader = avionics.loader(fms);
      started(loader);
      ok = await loader.loadRoute(r);
    } finally {
      if (taken()) {
        noteUsers(users);
      } else if (ok === true) {
        keepLoadedUsers(fms, users, avionics.scope);
      } else {
        putBack(fms, users, old);
      }
    }
    return ok;
  }

  /**
   * Stops the load of loader, a route loader, see loadV2, that took too
   * long, where it can: the framework's loaders have cancelLoad, which
   * ends their load as refused. One without goes on: see LOADER_MS and
   * leftBy.
   * @param {FlightPlanRouteLoader | null} loader
   */
  function cancelLoad(loader) {
    if (!loader || typeof loader.cancelLoad !== "function") {
      return;
    }
    console.log("[SkyDemonConnect] cancelling the load that took too long");
    new Promise((resolve) => resolve(loader.cancelLoad())).catch((e) => {
      console.error("[SkyDemonConnect] load not cancelled: " + errorText(e));
    });
  }

  /**
   * v1 has no route loader: builds the plan leg by leg. Returns true, or
   * the number of points the G1000 refused. current as for loadV2.
   * @param {Fms} fms
   */
  async function loadV1(fms, route, plan, current = () => true) {
    checkUsers(plan);
    await fms.emptyPrimaryFlightPlan();
    if (!current()) {
      return false;
    }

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

    // The flight plan is empty: the user waypoints these replace aren't
    // in it.
    const users = userFacilities(fms, plan, "");
    let skipped = 0;
    let built = false;
    try {
      for (const fac of users) {
        fms.addUserFacility(fac);
      }
      for (const p of plan.legs) {
        // The inserted leg, undefined if refused.
        if (!fms.insertWaypoint(enroute, p.fix || p.userFac)) {
          p.inserted = false;
          skipped++;
        }
      }

      if (plan.destination) {
        fms.setDestination(plan.destination);
      }
      built = true;
    } finally {
      if (built) {
        keepLoadedUsers(fms, users, "");
      } else {
        // Failed midway, the flight plan may hold some of these: none is
        // removed, but they are noted for the next load to remove.
        noteUsers(users);
      }
    }
    await fpl.calculate(0);

    return skipped > 0 ? skipped : true;
  }
