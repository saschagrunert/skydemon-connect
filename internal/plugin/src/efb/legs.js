  /**
   * The legs as the page lists them, with the time and fuel each takes in
   * still air, null without: in cruise at the profile's true airspeed, kt,
   * and in the climb and the descent as far as SkyDemon has figures of
   * them, see levelChanges. cruiseSec is what all of it would take in
   * cruise, and climbSec what climbing takes more.
   * The totals are { from, fromName, fromPos, fromInfo, legs, nm, sec, fuel },
   * their time and fuel null unless every leg has one, with the fields'
   * elevations counted with, see Fields, and path, its line seen from the side,
   * see pathOf. Each point is named by its facility, with what facilityInfo
   * shows of it in fromInfo or toInfo, else by its ident in idents, as the
   * G1000 names its user waypoint, with its position in fromPos or toPos, else
   * by its position alone:
   * see facilitiesOf. idents are those of the route's first answer, kept
   * for its ID as the G1000 keeps its own, also when names come later.
   * fromName and toName are openAIP's, GeoNames' or SkyDemon's name of
   * the point in full, as the route has them now, else that of the sim's
   * VOR or NDB it is, see fullName; "" without.
   * @param {ServerRoute} route
   * @param {any[]} facs
   * @param {(string | null)[] | null} [idents]
   * @param {Fields} [fields] those of facs without
   */
  function legsOf(route, facs, idents, fields) {
    const user = (i) => (!facs[i] && idents && idents[i]) || null;
    const name = (i) =>
      facs[i] ? ident(facs[i]) : user(i) || position(route.points[i]);
    const pos = (i) => (user(i) ? position(route.points[i]) : "");
    const info = (i) =>
      facs[i] ? facilityInfo(facs[i], i === 0, !!route.vfr) : "";
    const full = (i) => fullName(route.points[i], facs[i]);
    const { points } = route;
    const elevation = (i) => (facs[i] ? elevationFt(facs[i]) : NaN);
    const ends = [elevation(0), elevation(points.length - 1)];
    const { fromFt, toFt, fromKnown, toKnown } = fields || {
      fromFt: ends[0] || 0,
      toFt: ends[1] || 0,
      fromKnown: Number.isFinite(ends[0]),
      toKnown: Number.isFinite(ends[1]),
    };
    const { ways, sec, fuel, path } = legWaysOf(route, fromFt, toFt);
    const legs = ways.map(({ line, way }, i) => {
      const from = points[i];
      return Object.assign(
        {
          to: name(i + 1),
          toName: full(i + 1),
          toPos: pos(i + 1),
          toInfo: info(i + 1),
          track: magnetic(line.track, from.lat, from.lon),
        },
        way,
      );
    });
    return {
      from: name(0),
      fromName: full(0),
      fromPos: pos(0),
      fromInfo: info(0),
      legs,
      nm: ways.reduce((nm, { line }) => nm + line.nm, 0),
      sec: legs.length > 0 ? sec : null,
      fuel: legs.length > 0 ? fuel : null,
      fromFt,
      toFt,
      fromKnown: !!fromKnown,
      toKnown: !!toKnown,
      path,
    };
  }

  /**
   * The ways of route's legs, flown in still air from fromFt to toFt, the
   * fields' elevations: each leg's line over the ground, and what legsOf lists
   * of it but names and the track, which takes the sim; their time and fuel
   * together, null unless every leg has one, and the path, see pathOf.
   * @param {ServerRoute} route
   * @param {number} fromFt
   * @param {number} toFt
   */
  function legWaysOf({ points, performance: perf }, fromFt, toFt) {
    const lines = points.slice(1).map((to, i) => rhumbLine(points[i], to));
    const slopes = slopesOf(perf);
    const levels = levelsOf(slopes, points, { fromFt, toFt });
    const changes = levelChanges(
      slopes,
      lines.map(({ nm }, i) => ({
        nm,
        levelFt: levels[i],
        atStart: points[i + 1].levelAtEnd,
      })),
      fromFt,
      toFt + CLEAR_FT,
    );
    const tasAt = (levelFt) =>
      trueAirspeed(perf, cruiseAt(perf, levelFt), levelFt);
    /** @type {number | null} */
    let sec = 0;
    /** @type {number | null} */
    let fuel = 0;
    /** @type {(number | null)[]} */
    const levelSecs = [];
    const ways = lines.map((line, i) => {
      const to = points[i + 1];
      const { heldFt, up, down } = changes[i];
      const cruise = cruiseAt(perf, heldFt);
      const tas = tasAt(heldFt);
      const inCruise = (way) => (tas > 0 ? (way / tas) * 3600 : null);
      const level = inCruise(Math.max(0, line.nm - up.nm - down.nm));
      levelSecs.push(level);
      const legSec = level !== null ? level + up.sec + down.sec : null;
      const legFuel =
        level !== null && cruise.burn > 0
          ? (cruise.burn * level) / 3600 + up.fuel + down.fuel
          : null;
      sec = sec !== null && legSec !== null ? sec + legSec : null;
      fuel = fuel !== null && legFuel !== null ? fuel + legFuel : null;
      const way = {
        levelFt: to.levelFt || 0,
        flightLevel: !!to.flightLevel,
        nm: line.nm,
        kt: tasAt(levels[i]),
        sec: legSec,
        fuel: legFuel,
        cruiseSec: inCruise(line.nm),
        climbSec: up.sec - (inCruise(up.nm) || 0),
      };
      return { line, way };
    });
    const path = pathOf(
      slopes,
      changes,
      lines.map((line) => line.nm),
      levelSecs,
      fromFt,
    );
    return { ways, sec, fuel, path };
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
