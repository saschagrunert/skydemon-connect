  // A point of the route within this of the user waypoint a Direct-To
  // went to is that point still: SkyDemon saves one not moved unchanged.
  const DIRECT_TO_M = 100;

  /**
   * The Direct-To active in fms before a load, which empties the flight
   * plan and ends it, for keepDirectTo, null without: { icao, course, at,
   * again, offRoute }. icao is its target's ICAO string. course is the one
   * the pilot set, magnetic, undefined without. at is where a user waypoint
   * of ours is, null for any other target: each load names ours anew.
   * again is how often the flight plan comes to the target once more after
   * it. offRoute says that it goes to a point not in the flight plan, by a
   * flight plan of its own, which v2's route loader deletes. An older
   * framework that doesn't flag its legs, see DIRECT_TO, tells none. One
   * flown past its target counts as none, see flownPast: made anew, it
   * would turn back there. ownFirst says that the avionics, the G3X Touch,
   * make one themselves to a flight plan's only point, so to the first of
   * each load, active until flown past: one there without a course, of a
   * plan with more points, isn't taken as the pilot's, or the load would
   * turn back to the departure.
   * @param {Fms} fms
   * @param {boolean} [ownFirst]
   */
  function directToOf(fms, ownFirst) {
    const planner = fms.flightPlanner;
    if (!planner || typeof planner.getActiveFlightPlan !== "function") {
      return null;
    }
    try {
      const fpl = planner.getActiveFlightPlan();
      const legs = [...fpl.legs()];
      const active = legs[fpl.activeLateralLeg];
      const icao = active ? fixIcaoOf(active.leg) : "";
      if (icao === "" || !(active.flags & DIRECT_TO)) {
        return null;
      }
      const course = directToCourse(active.leg);
      // Its legs come right after its target's.
      const first =
        legs.findIndex((def) => def.flags & DIRECT_TO) === 1 &&
        fpl.activeLateralLeg < legs.length - 1;
      if (
        (ownFirst && first && course === undefined) ||
        flownPast(active, course)
      ) {
        return null;
      }
      const user = loadedUsers.get(icao);
      // One of ours has a name of its own each time the route comes there.
      const same = (def) => {
        const other = loadedUsers.get(fixIcaoOf(def.leg));
        return user && other
          ? distanceM(other.lat, other.lon, user.lat, user.lon) <= DIRECT_TO_M
          : fixIcaoOf(def.leg) === icao;
      };
      return {
        icao,
        course,
        at: user ? { lat: user.lat, lon: user.lon } : null,
        again: legs
          .slice(fpl.activeLateralLeg + 1)
          .filter((def) => !isHold(def) && same(def)).length,
        offRoute: planner.activePlanIndex !== PRIMARY_PLAN,
      };
    } catch (e) {
      console.error("[SkyDemonConnect] Direct-To not read: " + errorText(e));
      return null;
    }
  }

  /**
   * The course to the fix of leg, a Direct-To's active one, that the pilot
   * set, magnetic, undefined without: OBS mode's while that is on, which a
   * load ends, and of which the avionics make a Direct-To on its course as
   * it ends otherwise; else the Direct-To's own.
   */
  function directToCourse(leg) {
    if (SimVar.GetSimVarValue("GPS OBS ACTIVE", "Bool")) {
      return SimVar.GetSimVarValue("GPS OBS VALUE", "degrees") || 360;
    }
    return leg.type === LEG.CF ? leg.course : undefined;
  }

  /**
   * Whether the aircraft is past the end of def, the active leg of a
   * Direct-To on course, see directToCourse: that is behind, seen along
   * the course, or without along the last part of the leg's path as the
   * avionics calculated it. With no leg after it, they fly on straight and
   * keep it active. Not without a path.
   */
  function flownPast(def, course) {
    const { endLat, endLon, flightPath } = def.calculated || {};
    const last = (flightPath || []).slice(-1)[0];
    if (!last || typeof endLat !== "number" || typeof endLon !== "number") {
      return false;
    }
    const end = { lat: endLat, lon: endLon };
    const along =
      course === undefined
        ? initialCourse({ lat: last.startLat, lon: last.startLon }, end)
        : course + simVariation();
    const off = heading360(initialCourse(planePosition(), end) - along);
    return off > 90 && off < 270;
  }

  /**
   * Makes direct, the Direct-To directToOf found before the load of plan,
   * see resolve, into fms, active again, and returns whether it did: not
   * without one, nor where its point is gone from the route, but for one
   * off the route, whose point never was in it. Without a course it starts
   * anew from where the aircraft is. The avionics are to steer to no other
   * leg before: this runs in the same turn of the script as the end of the
   * load, in which the route loader activated the nearest leg, while their
   * LNAV steers, and tells the other instruments, only with the next
   * frame. By the avionics' source, UNCONFIRMED in the sim. Never fails.
   * @param {Fms} fms
   * @param {ReturnType<typeof directToOf>} direct
   */
  function keepDirectTo(fms, direct, plan) {
    if (!direct) {
      return false;
    }
    try {
      const at = directToTarget(fms, direct, plan);
      if (at) {
        directToLeg(fms, at.segment, at.leg, direct.course);
        return true;
      }
      // One of ours the route doesn't have anymore is gone.
      if (!direct.offRoute || direct.at) {
        return false;
      }
      fms.createDirectToRandom(direct.icao, direct.course);
      return true;
    } catch (e) {
      console.error("[SkyDemonConnect] Direct-To not kept: " + errorText(e));
      return false;
    }
  }

  /**
   * Where direct's target, see directToOf, is in the flight plan of fms,
   * plan loaded into it: the indices of its segment and leg, undefined
   * without. Of a point the route comes to more than once, the one with as
   * many after it as before the load, else the first.
   * @param {Fms} fms
   */
  function directToTarget(fms, direct, plan) {
    const icaos = direct.at
      ? plan.legs
          .filter(
            (p) =>
              distanceM(p.lat, p.lon, direct.at.lat, direct.at.lon) <=
              DIRECT_TO_M,
          )
          .map((p) => icaoOf(p.fix || p.userFac))
      : [direct.icao];
    const found = [];
    for (const segment of fms.getPrimaryFlightPlan().segments()) {
      segment.legs.forEach((def, leg) => {
        if (!(def.flags & DIRECT_TO) && icaos.includes(fixIcaoOf(def.leg))) {
          found.push({ segment: segment.segmentIndex, leg });
        }
      });
    }
    return found[Math.max(0, found.length - 1 - direct.again)];
  }

  /**
   * Has fms fly direct to a leg of its flight plan, on course, undefined
   * for none. Without advanced VNAV, as in the G1000, it would start a
   * vertical Direct-To with it a moment later, which deletes the altitudes
   * before its own and changes the descent, unlike a load: so it does as
   * with advanced VNAV, where it doesn't.
   * @param {Fms} fms
   * @param {number} segment
   * @param {number} leg
   * @param {number | undefined} course
   */
  function directToLeg(fms, segment, leg, course) {
    const vnav = /** @type {{ isAdvancedVnav: boolean }} */ (fms);
    const advanced = vnav.isAdvancedVnav;
    vnav.isAdvancedVnav = true;
    try {
      fms.createDirectToExisting(segment, leg, course);
    } finally {
      vnav.isAdvancedVnav = advanced;
    }
  }
