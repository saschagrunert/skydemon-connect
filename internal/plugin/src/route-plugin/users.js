  /**
   * The route's points with the sim's facilities at them: SkyDemon saves
   * positions only. A first or last point that is an airport becomes the
   * departure or the destination, every other airport, navaid or waypoint
   * found that one, every other point a user waypoint at its position,
   * with the ident user and name, the openAIP, GeoNames or SkyDemon name
   * it came of, else null, by the points' names in names, else their own:
   * see facilitiesOf. A failed navaid or waypoint search leaves user
   * waypoints.
   * @param {Fms} fms
   * @param {ServerRoute} route
   */
  async function resolve(fms, route, names) {
    const { facs, idents, named, failed } = await facilitiesOf(
      fms.facLoader,
      route,
      names,
    );
    const given = names || pointNames(route);
    const legs = route.points.map((p, index) => ({
      index,
      lat: p.lat,
      lon: p.lon,
      airport: p.aerodrome ? facs[index] : null,
      fix: facs[index],
      user: idents[index],
      // The name its ident came of: should a Direct-To still go to that
      // ident, the digit goes after the name, see userFacilities.
      name: named[index] ? given[index] : null,
      inserted: true,
    }));

    const first = legs[0].airport ? legs.shift() : undefined;
    const departure = first ? first.airport : null;
    const last =
      legs.length > 0 && legs[legs.length - 1].airport ? legs.pop() : undefined;
    const destination = last ? last.airport : null;

    return { departure, destination, legs, failed };
  }

  // The region of the ICAO strings of our user waypoints, which the
  // G1000's own leave empty: a pilot's WPT01 is another facility than
  // ours, never replaced or removed by a load.
  const USER_REGION = "SD";

  // The user waypoints the route last loaded added, by ICAO string: see
  // keepUsers.
  const loadedUsers = new Map();

  /**
   * The ICAO string of a user waypoint of ours: type, region (2), airport
   * (4), ident (5), the region USER_REGION, the airport field holding
   * scope, which the G1000's map filters its user waypoints by.
   */
  function userIcao(scope, user) {
    return "U" + USER_REGION + scope.padEnd(4) + user.padEnd(5);
  }

  // Whether createFromLatLon takes an IcaoValue: null until tried. SDK
  // 2.0.5 has ICAO.value, but its createFromLatLon takes a string only.
  /** @type {boolean | null} */
  let valueUsers = null;

  /**
   * The temporary user facility of user in scope at lat, lon: made of
   * userIcao as an IcaoValue where the framework makes them, see
   * icaoValueOf, else of its string, which newer frameworks deprecate.
   * One whose createFromLatLon throws on a value, or makes a facility of
   * another ICAO of it, takes the string from then on.
   */
  function userFacility(scope, user, lat, lon) {
    const U = sdk.UserFacilityUtils;
    if (
      valueUsers !== false &&
      sdk.ICAO &&
      typeof sdk.ICAO.value === "function"
    ) {
      try {
        const fac = U.createFromLatLon(
          sdk.ICAO.value("U", USER_REGION, scope, user),
          lat,
          lon,
          true,
        );
        const made = icaoValueOf(fac);
        if (made && made.ident === user && made.airport === scope) {
          valueUsers = true;
          return fac;
        }
        valueUsers = false;
      } catch (e) {
        valueUsers = false;
        console.log(
          "[SkyDemonConnect] user waypoints by their ICAO strings: " +
            errorText(e),
        );
      }
    }
    return U.createFromLatLon(userIcao(scope, user), lat, lon, true);
  }

  /**
   * Throws unless each leg without a fix has a user waypoint's ident: see
   * MAX_USER.
   */
  function checkUsers(plan) {
    if (plan.legs.some((p) => !p.fix && !p.user)) {
      const e = pilotError("too many points");
      e.tooMany = true;
      throw e;
    }
  }

  /**
   * The ICAO strings of the fixes of the Direct-To flight plan.
   * @param {Fms} fms
   */
  function directToIcaos(fms) {
    const out = new Set();
    if (
      typeof fms.hasDirectToFlightPlan === "function" &&
      fms.hasDirectToFlightPlan()
    ) {
      for (const leg of fms.getDirectToFlightPlan().legs()) {
        out.add(fixIcaoOf(leg.leg));
      }
    }
    return out;
  }

  /**
   * The ICAO string of a flight plan leg's fix: newer frameworks may have
   * only its fixIcaoStruct, "" where neither says.
   */
  function fixIcaoOf(leg) {
    if (typeof leg.fixIcao === "string" && leg.fixIcao !== "") {
      return leg.fixIcao;
    }
    return leg.fixIcaoStruct &&
      sdk.ICAO &&
      typeof sdk.ICAO.valueToStringV1 === "function"
      ? sdk.ICAO.valueToStringV1(leg.fixIcaoStruct)
      : "";
  }

  /**
   * The user waypoint of each leg without a fix, named user, also as the
   * leg's userFac, for fms.addUserFacility. Each load names them anew
   * from 01: one of an earlier load is replaced, no longer in the flight
   * plan once the new route is, and those it doesn't reuse are removed,
   * see keepUsers. One the Direct-To flight plan still goes to is left
   * alone, as the v2 loader does its own: the leg gets the next number of
   * its kind free instead, which the EFB's pilot log doesn't show, or one
   * named by openAIP, GeoNames or SkyDemon its name with a digit added,
   * see namedIdent.
   * @param {Fms} fms
   */
  function userFacilities(fms, plan, scope) {
    const inUse = directToIcaos(fms);
    const taken = new Set(plan.legs.map((p) => p.user));
    const used = {
      has: (id) => taken.has(id) || inUse.has(userIcao(scope, id)),
    };
    const free = (prefix) => {
      for (let n = 1; n <= MAX_USER; n++) {
        const user = prefix + userNumber(n);
        if (!taken.has(user) && !inUse.has(userIcao(scope, user))) {
          return user;
        }
      }
      throw new Error("more than " + MAX_USER + " points of one kind");
    };
    return plan.legs
      .filter((p) => !p.fix)
      .map((p) => {
        if (inUse.has(userIcao(scope, p.user))) {
          p.user = p.name
            ? namedIdent(p.name, used) || free("WPT")
            : free(p.user.slice(0, -2));
          taken.add(p.user);
        }
        p.userFac = userFacility(scope, p.user, p.lat, p.lon);
        return p.userFac;
      });
  }

  /**
   * Notes users as the user waypoints of the route just loaded, and
   * removes the other ones of ours in scope, so that the map shows no
   * earlier route's: those of the facility repository, which may have
   * some of another instrument's, and of the route loaded before, for a
   * repository that can't be gone through. Not those the Direct-To flight
   * plan still goes to.
   * @param {Fms} fms
   */
  function keepUsers(fms, users, scope) {
    const keep = directToIcaos(fms);
    for (const fac of users) {
      keep.add(icaoOf(fac));
    }
    const ours = new Map(loadedUsers);
    // The G3X's FMS has its bus too, which its typings declare private:
    // without one, the user waypoints loaded before are all there is.
    const repo =
      sdk.FacilityRepository && fms.bus
        ? sdk.FacilityRepository.getRepository(fms.bus)
        : null;
    if (repo && typeof repo.forEach === "function") {
      repo.forEach(
        (fac) => {
          const icao = icaoOf(fac);
          if (icao.substring(1, 7) === USER_REGION + scope.padEnd(4)) {
            ours.set(icao, fac);
          }
        },
        [sdk.FacilityType.USR],
      );
    }
    for (const [icao, fac] of ours) {
      if (!keep.has(icao) && typeof fms.removeUserFacility === "function") {
        fms.removeUserFacility(fac);
      }
    }
    loadedUsers.clear();
    for (const fac of users) {
      loadedUsers.set(icaoOf(fac), fac);
    }
    // One kept only for the Direct-To is still ours to remove with a
    // later load, also where the repository can't be gone through.
    for (const [icao, fac] of ours) {
      if (keep.has(icao) && !loadedUsers.has(icao)) {
        loadedUsers.set(icao, fac);
      }
    }
  }

  /**
   * keepUsers for a route that loaded: should it throw, the route is
   * still loaded, and users are noted for the next load to remove.
   * @param {Fms} fms
   */
  function keepLoadedUsers(fms, users, scope) {
    try {
      keepUsers(fms, users, scope);
    } catch (e) {
      noteUsers(users);
      console.error(
        "[SkyDemonConnect] old user waypoints not removed: " + errorText(e),
      );
    }
  }

  /** Notes users for the next load to remove, unless it reuses them. */
  function noteUsers(users) {
    for (const fac of users) {
      loadedUsers.set(icaoOf(fac), fac);
    }
  }

  /**
   * Puts back the earlier route's user waypoints in old that those of
   * users replaced, and removes those of users that replaced none, null
   * in old: for a load that failed, refused or thrown. Refused before it
   * started, the flight plan stays and may have them. The loader also
   * fails when it is cancelled or throws after it emptied the flight
   * plan: that is then empty or holds part of the route, whose user
   * waypoints are gone or back where the earlier route had them, until
   * the route is tried again, see failed.
   * @param {Fms} fms
   */
  function putBack(fms, users, old) {
    users.forEach((fac, i) => {
      if (old[i]) {
        fms.addUserFacility(old[i]);
      } else if (typeof fms.removeUserFacility === "function") {
        fms.removeUserFacility(fac);
      }
    });
  }
