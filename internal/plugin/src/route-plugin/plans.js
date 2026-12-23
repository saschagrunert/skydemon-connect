  /**
   * A save of a route: its ID and when it was saved, which tell it from the
   * same route saved again, as key.
   * @param {ServerRoute} route
   */
  function saveOf(route) {
    const savedAt = route.savedAt || 0;
    return { id: route.id, savedAt, key: route.id + "@" + savedAt };
  }

  /**
   * What of read, a signature of the FMS's primary flight plan, gives of
   * fms: null where reading the plan throws, as the FMS can't say then
   * either, so that no load that went through is told as failed for it.
   * Logged, by what it reads.
   * @template T
   * @param {(fms: Fms) => T} read
   * @param {Fms} fms
   * @param {string} what
   * @returns {T | null}
   */
  function signed(read, fms, what) {
    try {
      return read(fms);
    } catch (e) {
      console.error("[SkyDemonConnect] " + what + " not read: " + errorText(e));
      return null;
    }
  }

  /**
   * The primary flight plan's legs, by their fixes, to tell a change by,
   * or null where the FMS can't say, also where reading it throws.
   * @param {Fms} fms
   */
  function planSignature(fms) {
    return signed(planLegs, fms, "flight plan's legs");
  }

  /**
   * What of fms's primary flight plan planSignature tells, where reading
   * it doesn't throw.
   * @param {Fms} fms
   */
  function planLegs(fms) {
    const fpl = fms.hasPrimaryFlightPlan() && fms.getPrimaryFlightPlan();
    if (!fpl || typeof fpl.legs !== "function") {
      return null;
    }
    const fixes = [];
    for (const def of fpl.legs()) {
      fixes.push(fixIcaoOf(def.leg || {}));
    }
    return fixes.join(",");
  }

  /**
   * What of the primary flight plan a route loaded makes, which the
   * pilot's procedures and the G1000's own changes in flight leave, as
   * the Garmin FMS of the avionics makes them: { origin, destination,
   * fixes, departureEnd, arrivalStart }, see sameRoute. The origin and
   * destination airports and the fixes of the enroute legs, the route's
   * points, see loadV2, but no departure, arrival or approach, nor the
   * runways, nor the destination's leg, which an approach replaces. Nor
   * the destination as the last enroute leg, which the G1000 adds as an
   * approach is loaded in flight without an arrival, nor the legs of a
   * Direct-To to a leg of it, see DIRECT_TO, nor a hold at one of its
   * points, nor a discontinuity. departureEnd is the fix the departure
   * ends at, arrivalStart the one the arrival, else the approach, starts
   * at, "" without. null where the FMS can't say, also where reading it
   * throws, or the plan has none of these.
   * @param {Fms} fms
   */
  function routeSignature(fms) {
    return signed(routeLegs, fms, "flight plan's route");
  }

  /**
   * What of fms's primary flight plan routeSignature tells, where reading
   * it doesn't throw.
   * @param {Fms} fms
   */
  function routeLegs(fms) {
    const fpl = fms.hasPrimaryFlightPlan() && fms.getPrimaryFlightPlan();
    const types = sdk.FlightPlanSegmentType;
    if (!fpl || typeof fpl.segmentsOfType !== "function" || !types) {
      return null;
    }
    const legsOf = (type) => {
      const out = [];
      for (const segment of type === undefined
        ? []
        : fpl.segmentsOfType(type)) {
        for (const leg of segment.legs) {
          if (!isDiscontinuity(leg) && !(leg.flags & DIRECT_TO)) {
            out.push(leg);
          }
        }
      }
      return out;
    };
    const destination = airportIcaoOf(fpl, "destination");
    const fixes = legsOf(types.Enroute)
      .filter((leg) => !isHold(leg))
      .map((leg) => fixIcaoOf(leg.leg));
    if (destination !== "" && fixes[fixes.length - 1] === destination) {
      fixes.pop();
    }
    const origin = airportIcaoOf(fpl, "origin");
    if (origin === "" && destination === "" && fixes.length === 0) {
      return null;
    }
    const departure = legsOf(types.Departure);
    const arrival = legsOf(types.Arrival);
    const next = arrival.length > 0 ? arrival : legsOf(types.Approach);
    return {
      origin,
      destination,
      fixes,
      departureEnd:
        departure.length > 0
          ? fixIcaoOf(departure[departure.length - 1].leg)
          : "",
      arrivalStart: next.length > 0 ? fixIcaoOf(next[0].leg) : "",
    };
  }

  /**
   * Whether now, a flight plan as routeSignature has it, is still was,
   * the route as loaded: its airports and enroute fixes the same. A
   * departure that ends, or an arrival or approach that starts, at the
   * route's first or last point takes that point's leg, as the FMS
   * removes such a duplicate from the enroute ones: then it may lack
   * there.
   */
  function sameRoute(was, now) {
    if (
      !was ||
      !now ||
      was.origin !== now.origin ||
      was.destination !== now.destination
    ) {
      return false;
    }
    const fixes = was.fixes;
    const first = fixes.length > 0 && fixes[0] === now.departureEnd ? 1 : 0;
    const last =
      fixes.length > 0 && fixes[fixes.length - 1] === now.arrivalStart ? 1 : 0;
    for (const from of first ? [0, 1] : [0]) {
      for (const cut of last ? [0, 1] : [0]) {
        const kept = fixes.slice(from, fixes.length - cut);
        if (
          kept.length === now.fixes.length &&
          kept.every((f, i) => f === now.fixes[i])
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /** Whether a flight plan's leg is a hold, at the fix of the one before. */
  function isHold(leg) {
    const type = leg.leg.type;
    return [LEG.HA, LEG.HF, LEG.HM].some((t) => t !== undefined && t === type);
  }

  /**
   * The ICAO string of a flight plan's origin or destination airport, as
   * which says: newer frameworks may have only its IcaoValue, "" without.
   * @param {FlightPlan} fpl
   */
  function airportIcaoOf(fpl, which) {
    const icao = fpl[which + "Airport"];
    if (typeof icao === "string") {
      return icao;
    }
    const value = fpl[which + "AirportIcao"];
    return value && sdk.ICAO && typeof sdk.ICAO.valueToStringV1 === "function"
      ? sdk.ICAO.valueToStringV1(value)
      : "";
  }

  /**
   * Waits until the flight has started, START_MS at most, failing then.
   */
  async function flightStarted() {
    const G = gameStates();
    if (sdk.GameStateProvider && G && sdk.Wait) {
      await sdk.Wait.awaitSubscribable(
        sdk.GameStateProvider.get(),
        (s) => s === G.ingame,
        true,
        START_MS,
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
      console.error(
        "[SkyDemonConnect] not waited for the G1000's route: " + errorText(e),
      );
    }
  }

  /**
   * Whether the flight plan is being changed, by a batch of changes, here
   * or, as busy says, of another instrument. Not where an older framework
   * has no batches.
   * @param {Fms} fms
   */
  function changing(fms, busy) {
    const fpl = fms.hasPrimaryFlightPlan() && fms.getPrimaryFlightPlan();
    if (!fpl || typeof fpl.getBatchStack !== "function") {
      return false;
    }
    // Undefined without an open batch.
    const batches = fpl.getBatchStack();
    return (!!batches && batches.length > 0) || busy();
  }

  /**
   * Waits while the flight plan is being changed as a whole, e.g. by a
   * route the G1000 loads, or, as busy says, in another instrument, see
   * syncedBatches, for IDLE_MS at most: v2 refuses to load a route
   * meanwhile.
   * @param {Fms} fms
   */
  async function idle(fms, busy = () => false) {
    const until = Date.now() + IDLE_MS;
    while (Date.now() < until) {
      if (!changing(fms, busy)) {
        return;
      }
      await sleep(IDLE_POLL_MS);
    }
  }

  sdk.registerPlugin(SkyDemonConnectRoutePlugin);
})();
