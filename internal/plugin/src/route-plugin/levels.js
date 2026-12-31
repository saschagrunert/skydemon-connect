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
   * The leg whose level point i is crossed at, by the index of the point it
   * goes to: see crossings for that and for the arguments.
   */
  function crossedBy(levels, atEnd, i) {
    if (i + 1 < levels.length && levels[i + 1] > 0 && !atEnd[i + 1]) {
      return i + 1;
    }
    let leg = i;
    while (leg > 0 && !(levels[leg] > 0)) {
      leg--;
    }
    return leg;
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
   * A point of the descent gets none when the next lower altitude is too
   * close for a descent from it, e.g. the top with the circuit altitude of
   * a destination right after the last waypoint: that one would be marked
   * invalid, and VNAV would plan no descent at all. Without, it plans one
   * through that point. The one before it is then checked the same way.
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

    // The descent: the top and each lower altitude after it, and the
    // points of it that keep their constraint so far.
    const slope = Math.tan((MAX_DESCENT_DEG * Math.PI) / 180);
    const descent = [];
    before = Infinity;
    for (let i = top; i < at.length; i++) {
      if (!(at[i] > 0 && at[i] < before)) {
        continue;
      }
      while (descent.length > 0) {
        const j = descent[descent.length - 1];
        if ((at[j] - at[i]) * METERS_PER_FT <= slope * (along[i] - along[j])) {
          break;
        }
        out.delete(j);
        descent.pop();
      }
      out.set(i, { climb: false, feet: at[i] });
      descent.push(i);
      before = at[i];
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
   * @param {FlightPlan} fpl
   * @param {ServerRoute} route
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
   * @param {Fms} fms
   * @param {ServerRoute} route
   */
  function setLevels(fms, route, plan) {
    const levels = route.points.map((p) => p.levelFt || 0);
    const atEnd = route.points.map((p) => !!p.levelAtEnd);
    // The distance of each point from the start, along the route.
    let meters = 0;
    const along = route.points.map((p, i) => {
      const from = route.points[Math.max(0, i - 1)];
      meters += distanceM(from.lat, from.lon, p.lat, p.lon);
      return meters;
    });
    const { constraints, dropped } = levelConstraints(
      levels,
      atEnd,
      plan.destination ? elevationFt(plan.destination) : NaN,
      along,
    );
    const at = fixes(fms.getPrimaryFlightPlan(), route, plan);

    // setUserConstraintAdvanced returns nothing to count by: it throws
    // only for an altitude that is no number.
    let set = 0;
    for (const [i, c] of constraints) {
      const fix = at.get(i);
      if (!fix) {
        continue;
      }
      // An altitude is a flight level where its leg's is one, though another
      // leg may have as many feet; the destination's circuit altitude is none.
      const circuit = !!plan.destination && i === route.points.length - 1;
      const leg = route.points[crossedBy(levels, atEnd, i)];
      fms.setUserConstraintAdvanced(
        fix.segment,
        fix.leg,
        c.climb ? PHASE.Climb : PHASE.Descent,
        AT,
        c.feet * METERS_PER_FT,
        !circuit && !!leg.flightLevel,
      );
      set++;
    }
    console.log(
      "[SkyDemonConnect] " + set + " of " + constraints.size + " altitudes set",
    );
    return { missing: constraints.size - set, dropped };
  }
