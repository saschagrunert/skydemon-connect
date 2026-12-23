  /**
   * The legs as the page lists them, with the time and fuel each takes in
   * still air at the profile's true airspeed, kt, null without, and the
   * totals: { from, fromName, fromPos, fromInfo, legs, nm, sec, fuel },
   * the totals' null unless every leg has one, and runways, the
   * destination's, see runwayEnds. Each point is named by its
   * facility, with what facilityInfo shows of it in fromInfo or toInfo,
   * else by its ident in idents, as the G1000 names its user waypoint,
   * with its position in fromPos or toPos, else by its position alone:
   * see facilitiesOf. idents are those of the route's first answer, kept
   * for its ID as the G1000 keeps its own, also when names come later.
   * fromName and toName are openAIP's, GeoNames' or SkyDemon's name of
   * the point in full, as the route has them now, else that of the sim's
   * VOR or NDB it is, see fullName; "" without.
   * @param {ServerRoute} route
   * @param {any[]} facs
   * @param {(string | null)[] | null} [idents]
   */
  function legsOf(route, facs, idents) {
    const user = (i) => (!facs[i] && idents && idents[i]) || null;
    const name = (i) =>
      facs[i] ? ident(facs[i]) : user(i) || position(route.points[i]);
    const pos = (i) => (user(i) ? position(route.points[i]) : "");
    const info = (i) => (facs[i] ? facilityInfo(facs[i]) : "");
    const full = (i) => fullName(route.points[i], facs[i]);
    const legs = [];
    let nm = 0;
    /** @type {number | null} */
    let sec = 0;
    /** @type {number | null} */
    let fuel = 0;
    for (let i = 1; i < route.points.length; i++) {
      const from = route.points[i - 1];
      const to = route.points[i];
      const line = rhumbLine(from, to);
      nm += line.nm;
      const levelFt = to.levelFt || 0;
      const cruise = cruiseAt(route.performance, levelFt);
      const tas = trueAirspeed(route.performance, cruise, levelFt);
      const legSec = tas > 0 ? (line.nm / tas) * 3600 : null;
      const legFuel =
        legSec !== null && cruise.burn > 0
          ? (cruise.burn * legSec) / 3600
          : null;
      sec = sec !== null && legSec !== null ? sec + legSec : null;
      fuel = fuel !== null && legFuel !== null ? fuel + legFuel : null;
      legs.push({
        to: name(i),
        toName: full(i),
        toPos: pos(i),
        toInfo: info(i),
        levelFt,
        flightLevel: !!to.flightLevel,
        track: magnetic(line.track, from.lat, from.lon),
        nm: line.nm,
        kt: tas,
        sec: legSec,
        fuel: legFuel,
      });
    }
    return {
      from: name(0),
      fromName: full(0),
      fromPos: pos(0),
      fromInfo: info(0),
      legs,
      nm,
      sec: legs.length > 0 ? sec : null,
      fuel: legs.length > 0 ? fuel : null,
      runways: runwayEnds(facs[route.points.length - 1]),
    };
  }

  /**
   * The destination of d, a route with a leg: where it is, its name in the
   * pilot log and its airport's code, "" where none is known.
   * @param {RouteDetails} d
   */
  function destinationOf(d) {
    const last = d.route.points.length - 1;
    const at = d.route.points[last];
    const name = d.legs.legs[d.legs.legs.length - 1].to;
    const code = (d.route.airports || [])[last] || at.ident || "";
    return { at, name, code };
  }

  /**
   * A route's point p in full, fac the sim's facility of it, if any: the
   * name SkyDemonConnect gave it, of openAIP, GeoNames or SkyDemon's user
   * waypoints, else that of the sim's VOR or NDB it is, see navaidName,
   * else the sim's ident it is named by, if any; "" without. Of a radio
   * aid at the sim's VOR or NDB, the station's, see navaidFullName, as the
   * cockpit set-up's lines name it: not openAIP's of another station.
   * @param {ServerPoint} p
   */
  function fullName(p, fac) {
    const name = String(p.name || "");
    const sim = p.nameFrom === "sim" ? name : "";
    if (String(p.type || "").toLowerCase() === "radioaid" && navaidOf(fac)) {
      return navaidFullName(p, fac) || sim;
    }
    return (p.nameFrom !== "sim" && name) || navaidName(fac) || name;
  }
