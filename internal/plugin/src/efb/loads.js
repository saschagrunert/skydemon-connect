  // ---- Fuel and payload: the app's checks ------------------------------

  /**
   * The fuel a route plans for taxiing, in its unit: 0 without.
   * @param {ServerRoute} route
   */
  function taxiFuel(route) {
    return (route.performance && Number(route.performance.taxiFuel)) || 0;
  }

  /**
   * The unusable fuel of a route's aircraft, in its unit, which its fuel
   * planned holds: 0 without.
   * @param {ServerRoute} route
   */
  function unusableFuel(route) {
    return (route.profile && Number(route.profile.fuelUnusable)) || 0;
  }

  /**
   * For how many minutes the fuel left at the destination of route is to
   * last: those of its aircraft's holding time and final reserve in
   * SkyDemon, whole, as the page says them, but never less than RESERVE_MIN,
   * also without any, as from an older SkyDemonConnect.
   * @param {ServerRoute} route
   */
  function reserveMinutes(route) {
    const own = (route.profile && Number(route.profile.reserveMin)) || 0;
    return Math.max(RESERVE_MIN, Math.round(own));
  }

  /**
   * Whether the fuel left at the destination of route, left, in the unit
   * the route shows fuel in, is too little: "sdc-low", red, at or below
   * the unusable fuel, "sdc-warn", amber, below reserveMinutes on top of
   * it at the cruise burn SkyDemon plans with, each with more minutes on
   * top, else "". In the sim's new fuel system left is usable already, as
   * its total is, see the route plugin's usableFuel. Not by the flow now,
   * which would tell less as the pilot throttles back; nothing without a
   * planned burn. planned: left is of SkyDemon's plan, which holds the
   * unusable fuel in every aircraft.
   * @param {number} left
   * @param {ServerRoute} route
   * @param {number} [more]
   * @param {boolean} [planned]
   * @returns {LowFuel}
   */
  function lowFuel(left, route, more = 0, planned = false) {
    const cruise = cruiseAt(route.performance, plannedLevel(route).feet);
    if (!cruise || !(cruise.burn > 0)) {
      return "";
    }
    const unusable =
      !planned && SimVar.GetSimVarValue("NEW FUEL SYSTEM", "bool")
        ? 0
        : unusableFuel(route);
    const least = (minutes) =>
      shownAmount(unusable + (cruise.burn * (minutes + more)) / 60, route);
    if (left <= least(0)) {
      return "sdc-low";
    }
    return left < least(reserveMinutes(route)) ? "sdc-warn" : "";
  }

  /**
   * How long the fuel planned, less the taxi fuel and the unusable fuel,
   * lasts at the cruise burn of the planned level, in seconds: null
   * without a burn or more fuel than those. As VATSIM's form has it, see
   * vatsim.go's endurance, which contract.test.js checks.
   * @param {ServerRoute} route
   */
  function enduranceOf(route) {
    const amount = plannedFuel(route);
    const cruise = cruiseAt(route.performance, plannedLevel(route).feet);
    const left = Number(amount) - taxiFuel(route) - unusableFuel(route);
    if (amount === null || !cruise || !(cruise.burn > 0) || !(left > 0)) {
      return null;
    }
    return (left / cruise.burn) * 3600;
  }

  /**
   * How long left, fuel planned in the unit route shows it in, lasts at the
   * cruise burn of the planned level, but for the unusable fuel, in seconds:
   * null without a burn, or where it is no more than that.
   * @param {number} left
   * @param {ServerRoute} route
   */
  function lastsFor(left, route) {
    const cruise = cruiseAt(route.performance, plannedLevel(route).feet);
    const usable = left - shownAmount(unusableFuel(route), route);
    return cruise && cruise.burn > 0 && usable > 0
      ? (usable / shownAmount(cruise.burn, route)) * 3600
      : null;
  }

  /**
   * Whether SkyDemon's mass or fuel capacity a and the sim's b differ by
   * more than CHECK_TOLERANCE.
   */
  function differ(a, b) {
    return Math.abs(a - b) > CHECK_TOLERANCE * Math.max(a, b);
  }

  /** A mass in kg as text, whole, its thousands grouped: 1,157 kg. */
  function kgText(kg) {
    return thousands(kg) + " kg";
  }

  /**
   * Where SkyDemon's aircraft, the route's, and the sim's differ, as plain
   * text, [] where they agree: the empty weight, the maximum mass and the
   * envelope's highest, and the fuel capacity, each only where both say
   * one. The loading points and stations aren't, as the page's fuel and
   * payload show which go where; nor are lever arms: SkyDemon's and the
   * sim's datums differ.
   * @param {ServerRoute} route
   */
  function aircraftCheck(route) {
    const out = [];
    /** @type {Partial<ServerProfile>} */
    const p = route.profile || {};
    const kg = (name) => SimVar.GetSimVarValue(name, "pounds") / POUNDS_PER_KG;

    const empty = kg("EMPTY WEIGHT");
    const emptyKg = Number(p.emptyKg);
    if (emptyKg > 0 && empty > 0 && differ(emptyKg, empty)) {
      out.push(
        "SkyDemon's empty weight " +
          kgText(emptyKg) +
          ", the sim's " +
          kgText(empty),
      );
    }

    const max = kg("MAX GROSS WEIGHT");
    const maxKg = Number(p.maxKg);
    const envelopeKg = Number(p.envelopeMaxKg);
    const maxDiffers = maxKg > 0 && max > 0 && differ(maxKg, max);
    if (maxDiffers) {
      out.push(
        "SkyDemon's maximum weight " +
          kgText(maxKg) +
          ", the sim's " +
          kgText(max),
      );
    }
    // Unless the maximum mass said as much.
    if (
      envelopeKg > 0 &&
      max > 0 &&
      differ(envelopeKg, max) &&
      !(maxDiffers && !differ(envelopeKg, maxKg))
    ) {
      out.push(
        "SkyDemon's envelope up to " +
          kgText(envelopeKg) +
          ", the sim's maximum weight " +
          kgText(max),
      );
    }

    const fuel = fuelCapacityText(route, p);
    if (fuel) {
      out.push(fuel);
    }
    return out;
  }

  /**
   * Where SkyDemon's fuel capacity, of its profile p, and the sim's tanks
   * differ, as text, else "". They are compared as volumes: fuel by mass by
   * SkyDemon's density of its fuel, both sides, as the sim's fuel weight
   * may be another fuel's, e.g. Jet A's for a diesel. The sim's capacity
   * may count the unusable fuel or not: it agrees anywhere from SkyDemon's
   * usable fuel to all its tanks hold. Fuel in assumed litres, see
   * assumedLitres, isn't compared: it may be kg.
   * @param {ServerRoute} route
   */
  function fuelCapacityText(route, p) {
    const capacity = Number(p.fuelCapacity);
    const byMass = fuelUnitText(route.fuelUnit) === "kg";
    const density = Number(p.fuelKgPerL);
    if (!(capacity > 0) || (byMass && !(density > 0)) || assumedLitres(route)) {
      return "";
    }
    const gallons = simTanks().reduce(
      (sum, group) => group.reduce((s, t) => s + t.capacity, sum),
      0,
    );
    if (!(gallons > 0)) {
      return "";
    }
    // In litres, and SkyDemon's in its unit, as fullTanks has them.
    const toLitres = profileGallons(1, route, NaN) * LITRES_PER_GALLON;
    const litres = gallons * LITRES_PER_GALLON;
    // No more than the capacity, as SkyDemonConnect sends it.
    const usable = capacity - (Number(p.fuelUnusable) || 0);
    if (
      litres >= usable * toLitres * (1 - CHECK_TOLERANCE) &&
      litres <= capacity * toLitres * (1 + CHECK_TOLERANCE)
    ) {
      return "";
    }
    // In the unit the route shows fuel in, the sim's with its gallons.
    const shown = shownUnit(route);
    const sims = gallonsNote(gallons, shown, "");
    return (
      "SkyDemon's fuel capacity " +
      withFuelUnit(
        shownAmountText(capacity, route),
        shown,
        usable < capacity ? [shownAmountText(usable, route) + " usable"] : [],
      ) +
      ", the sim's " +
      withFuelUnit(
        tenthText(shownAmount(litres / toLitres, route)),
        shown,
        sims,
      )
    );
  }

  /**
   * Where the fuel and payload the aircraft holds clearly differ from
   * plan's, route's as safeLoadPlan has it, as plain text, [] where they
   * agree: the fuel in plan's tanks against the fuel planned, up to what
   * they hold, of which up to the taxi fuel planned may be burnt by now,
   * and the payload on plan's stations against SkyDemon's, each told
   * apart as the aircraft check does, see differ. Fuel in assumed litres,
   * see assumedLitres, isn't compared: it may be kg. keptText tells of
   * fuel that differs what there is to say, in gallons held and planned, ""
   * for nothing, where the pilot keeps that aboard, see keptFuelText, null
   * where not.
   * @param {ServerRoute} route
   * @param {(held: number, planned: number) => string | null} [keptText]
   */
  function taxiCheck(route, plan, keptText = () => null) {
    const out = [];
    const fuel = plan.fuel;
    if (fuel && !fuel.assumed) {
      const held = fuel.tanks.reduce(
        (sum, t) => sum + Number(SimVar.GetSimVarValue(t.simvar, "gallons")),
        0,
      );
      const planned = Math.min(fuel.gallons, fuel.capacity);
      const low = Math.max(
        planned - gallonsOf(taxiFuel(route), fuel.unit, fuel.lbsPerGallon),
        0,
      );
      const text = (gallons) =>
        fuelText(gallons, fuel.shown, fuel.lbsPerGallon, false);
      if (
        !(held >= low && held <= planned) &&
        differ(low, held) &&
        differ(planned, held)
      ) {
        const kept = keptText(held, planned);
        if (kept === null || kept !== "") {
          out.push(
            "Fuel " + text(held) + ", planned " + text(planned) + (kept || ""),
          );
        }
      }
    }
    if (plan.stations.length > 0) {
      let planned = 0;
      let held = 0;
      for (const s of plan.stations) {
        planned += s.kg;
        held +=
          Number(
            SimVar.GetSimVarValue(
              "PAYLOAD STATION WEIGHT:" + s.index,
              "pounds",
            ),
          ) / POUNDS_PER_KG;
      }
      if (differ(planned, held)) {
        out.push(
          (out.length > 0 ? "payload " : "Payload ") +
            kgText(held) +
            ", planned " +
            kgText(planned),
        );
      }
    }
    return out;
  }

  /**
   * What there is to say of the fuel kept at a stop, held, in place of what
   * d's route plans, planned, both in gallons: of less, how much is left in
   * still air at the alternate, else the destination, where that is too
   * little, see lowFuel; of more, the mass at takeoff, less the taxi fuel,
   * where it is over the maximum, SkyDemon's or the sim's, the lower. ""
   * for enough and not too much, null where that can't be told: the check
   * then says that it differs, as of any other fuel.
   * @param {RouteDetails} d
   * @param {number} held
   * @param {number} planned
   * @returns {string | null}
   */
  function keptFuelText(d, held, planned) {
    const { route, plan } = d;
    const { shown, lbsPerGallon } = plan.fuel;
    if (held > planned) {
      const mass = totalMass();
      const maxKg = Math.min(
        ...[route.profile && Number(route.profile.maxKg), mass && mass.maxKg]
          .map(Number)
          .filter((kg) => kg > 0),
      );
      if (!mass || !Number.isFinite(maxKg)) {
        return null;
      }
      const taxi = gallonsOf(taxiFuel(route), route.fuelUnit, lbsPerGallon);
      const kg = mass.kg - (taxi * lbsPerGallon) / POUNDS_PER_KG;
      return Math.round(kg) > Math.round(maxKg)
        ? ": " + kgText(kg) + ", over the " + kgText(maxKg) + " allowed"
        : "";
    }
    const to = alternateOf(d);
    const legs = d.legs.legs;
    const end = to ? to.fuel : plannedLeft(d)[legs.length];
    if (legs.length === 0 || end === null || end === undefined) {
      return null;
    }
    const left = end - fuelIn(planned - held, shown, lbsPerGallon);
    if (lowFuel(left, route, 0, true) === "") {
      return "";
    }
    const name = to ? to.name : legs[legs.length - 1].to;
    return left > 0
      ? ": only " +
          withFuelUnit(tenthText(left), shown, []) +
          " left at " +
          name
      : ": not enough to " + name;
  }

  /**
   * What the line of what differs before the takeoff, text, is of, see
   * Sender.taxiText: the fuel, the payload, or the balance.
   * @param {string} text
   */
  function taxiKinds(text) {
    return ["fuel ", "payload ", "balance "].filter((k) =>
      text.toLowerCase().includes(k),
    );
  }

  /**
   * Whether an aircraft that holds plan, a route's as safeLoadPlan has it,
   * holds just what SkyDemon plans, so that the balance planned is its own:
   * all its fuel, not in assumed litres, but for what full tanks don't take
   * of it, see fullTanks, and all its payload, with none of the aircraft's own
   * beside it.
   */
  function loadsWhole(plan) {
    const { fuel, unplaced, others } = plan;
    return (
      !!fuel &&
      !fuel.assumed &&
      (fuel.gallons <= fuel.capacity + FUEL_TOLERANCE_GAL ||
        fullTanks(fuel) ||
        fitsTanks(fuel)) &&
      unplaced.length === 0 &&
      others.length === 0
    );
  }

  /**
   * loadPlan, or nothing to load where the aircraft can't tell, as the page
   * shows it: with differences, where SkyDemon's aircraft and the sim's
   * differ, see aircraftCheck, [] where it can't tell. quiet: failures
   * aren't logged.
   * @param {ServerRoute} route
   * @param {boolean} [quiet]
   */
  function safeLoadPlan(route, quiet) {
    let plan;
    try {
      plan = loadPlan(route);
    } catch (e) {
      if (!quiet) {
        console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
      }
      plan = {
        fuel: null,
        noTanks: false,
        stations: [],
        unplaced: [],
        others: [],
      };
    }
    try {
      plan.differences = aircraftCheck(route);
    } catch (e) {
      if (!quiet) {
        console.error("[SkyDemonConnect] aircraft check: " + errorText(e));
      }
      plan.differences = [];
    }
    return plan;
  }
