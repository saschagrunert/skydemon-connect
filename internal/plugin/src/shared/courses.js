  // ---- shared: courses ----
  /**
   * The level of a route's first leg, { feet, flightLevel }, else the
   * route's own, null without either. SkyDemonConnect already gives a
   * leg without a level of its own the route's: this is for one without
   * any.
   * @param {ServerRoute} route
   */
  function firstLegLevel(route) {
    const leg = route.points[1];
    if (leg && leg.levelFt > 0) {
      return { feet: leg.levelFt, flightLevel: !!leg.flightLevel };
    }
    return route.levelFt > 0
      ? { feet: route.levelFt, flightLevel: !!route.flightLevel }
      : null;
  }

  /** deg as a heading from 0 up to 360. */
  function heading360(deg) {
    return ((deg % 360) + 360) % 360;
  }

  /**
   * The course of a route's first leg, as the heading bug and the course
   * selectors take it: { magnetic, course, variation }, magnetic in whole
   * degrees, 1 to 360, course the leg's true one, the initial one of its
   * great circle, and variation the sim's magnetic variation where the
   * aircraft is, at the route's start, east positive, as the framework's
   * MagVar has it, from -180 to 180. null for a leg of no length.
   * @param {ServerRoute} route
   */
  function firstLegCourse(route) {
    const a = route.points[0];
    const b = route.points[1];
    if (!a || !b || distanceM(a.lat, a.lon, b.lat, b.lon) < 1) {
      return null;
    }
    return magneticCourse(initialCourse(a, b), simVariation());
  }

  /**
   * The sim's magnetic variation where the aircraft is, east positive,
   * from -180 to 180.
   */
  function simVariation() {
    // The sim may give a west variation as one of up to 360, e.g. 357.
    return (
      heading360(
        (Number(SimVar.GetSimVarValue("MAGVAR", "degrees")) || 0) + 180,
      ) - 180
    );
  }

  /**
   * The course of the leg of w's route to fac, a VOR of w.fixes, as a
   * NAV radio's course selector takes it to fly it to the VOR: as
   * firstLegCourse's, course the course in to the VOR, that at the VOR
   * of the great circle from the point before, and variation the
   * station's declination, else the framework's MagVar at the VOR, else
   * the sim's where the aircraft is. null for a leg of no length, or a
   * VOR not on the route.
   * @param {SetupFor} w
   * @param {any} fac
   */
  function vorLegCourse(w, fac) {
    const at = w.fixes.indexOf(fac);
    const a = at >= 0 ? w.route.points[at] : undefined;
    const b = at >= 0 ? w.route.points[at + 1] : undefined;
    return a && b ? courseToVor(a, b, fac) : null;
  }

  /**
   * vorLegCourse of the leg from a to b, where fac is.
   * @param {{ lat: number, lon: number }} a
   * @param {{ lat: number, lon: number }} b
   * @param {any} fac
   */
  function courseToVor(a, b, fac) {
    if (distanceM(a.lat, a.lon, b.lat, b.lon) < 1) {
      return null;
    }
    // The station's own declination, which its radials go by, west
    // positive as WT's FacilityUtils.getMagVar takes it, maybe of up to
    // 360; else the framework's variation there; else the sim's.
    const own =
      typeof fac.magneticVariation === "number" ? fac.magneticVariation : NaN;
    const v = Number.isFinite(own)
      ? -own
      : sdk.MagVar && typeof sdk.MagVar.get === "function"
        ? Number(sdk.MagVar.get(b.lat, b.lon))
        : NaN;
    const variation = Number.isFinite(v)
      ? heading360(v + 180) - 180
      : simVariation();
    return magneticCourse(heading360(initialCourse(b, a) + 180), variation);
  }

  /**
   * A VOR and the leg to it, see vorLegs.
   * @typedef {{ mhz: number, name: string, at: { lat: number, lon: number }, course: number, magnetic: number }} VorLeg
   */

  /**
   * The VORs of w's route, in its order, for NAV1's course back to one, see
   * CourseFollow.toVor: each its frequency, ident and place, with the course,
   * true, and magnetic of the leg to it, see vorLegCourse; without one of no
   * such leg.
   * @param {SetupFor} w
   */
  function vorLegs(w) {
    /** @type {VorLeg[]} */
    const legs = [];
    for (const fac of routeNavaids(w.fixes).vors) {
      const to = vorLegCourse(w, fac);
      if (to) {
        const { course, magnetic } = to;
        const at = w.route.points[w.fixes.indexOf(fac) + 1];
        const mhz = vorMhz(fac);
        const name = ident(fac);
        legs.push({ mhz, name, at, course, magnetic });
      }
    }
    return legs;
  }

  /** The initial true course of the great circle from a to b, 0 to 360. */
  function initialCourse(a, b) {
    const rad = Math.PI / 180;
    const dLon = (b.lon - a.lon) * rad;
    return heading360(
      Math.atan2(
        Math.sin(dLon) * Math.cos(b.lat * rad),
        Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
          Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon),
      ) / rad,
    );
  }

  /**
   * course, true, with variation, east positive, as firstLegCourse gives
   * them: { magnetic, course, variation }.
   */
  function magneticCourse(course, variation) {
    const magnetic = Math.round(heading360(course - variation)) || 360;
    return { magnetic, course, variation };
  }

  /** A heading in whole degrees as the avionics show it: 075. */
  function degreesText(deg) {
    return String(Math.round(deg)).padStart(3, "0");
  }

  /** A magnetic variation, east positive, as text: 3° E, 2° W, 0°. */
  function variationText(deg) {
    const n = Math.round(Math.abs(deg));
    return n === 0 ? "0°" : n + "° " + (deg > 0 ? "E" : "W");
  }
  // ---- end shared: courses ----
