  // ---- shared: facilities ----
  // The route plugin and the EFB app share these, down to facilitiesOf,
  // each with its own facility loader: the two are loaded by different
  // instruments, which share no code, and so each script has a copy, made
  // of the same file, see internal/plugin/src.

  /** The distance between two positions in meters, on a great circle. */
  function distanceM(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  // Newer frameworks give a facility's ICAO as an IcaoValue, its
  // icaoStruct, and deprecate its V1 string, icao: type, region (2),
  // airport (4), ident (5). The scripts take the value where there is one,
  // and the string of older frameworks else.

  /**
   * fac's IcaoValue, null without one, as of an older framework: a value
   * is the sim's, of its type JS_ICAO.
   * @returns {import("@microsoft/msfs-sdk").IcaoValue | null}
   */
  function icaoValueOf(fac) {
    const v = fac && fac.icaoStruct;
    return v && v.__Type === "JS_ICAO" ? v : null;
  }

  // Whether icaoOf logged a value without a V1 string: once is enough.
  let icaoFailed = false;

  /**
   * fac's V1 ICAO string, which keys it, also in the avionics' own lists:
   * of its IcaoValue where it has one and the framework can tell it, else
   * its icao, also where the value has none, e.g. of an airport ident of
   * more than 4 characters, for which valueToStringV1 throws.
   */
  function icaoOf(fac) {
    const v = icaoValueOf(fac);
    if (v && sdk.ICAO && typeof sdk.ICAO.valueToStringV1 === "function") {
      try {
        return sdk.ICAO.valueToStringV1(v);
      } catch (e) {
        if (!icaoFailed) {
          icaoFailed = true;
          console.log(
            "[SkyDemonConnect] an ICAO by its string: " + errorText(e),
          );
        }
        return fac.icao;
      }
    }
    return fac.icao;
  }

  /** The ident of a facility: see icaoValueOf. */
  function ident(fac) {
    const v = icaoValueOf(fac);
    return v ? v.ident.trim() : fac.icao.substring(7).trim();
  }

  /** What keys icao, an ICAO string or an IcaoValue, in a search's found. */
  function icaoKey(icao) {
    return typeof icao === "string"
      ? icao
      : [icao.type, icao.region, icao.airport, icao.ident].join("|");
  }

  /**
   * Whether loader's searches give IcaoValues, as newer frameworks have
   * them in place of the V1 strings they deprecate, with tryGetFacility
   * to look them up: see facility.
   * @param {FacilityLoader} loader
   */
  function searchesValues(loader) {
    return (
      typeof loader.startNearestSearchSessionWithIcaoStructs === "function" &&
      typeof loader.tryGetFacility === "function"
    );
  }

  /**
   * What facilitiesOf found of a route's points.
   * @typedef {{ facs: any[], idents: (string | null)[], named: boolean[], failed: number }} FacilitiesFound
   */

  /**
   * A facility of the sim's found near a position, and how far it is, in
   * metres.
   * @typedef {{ fac: any, m: number }} Near
   */

  // The sim's nearest-facility searches, one for each kind, made once and
  // kept: each search reports only what changed since its last one, so
  // what it found is kept too: { session, found }, found the ICAOs, ICAO
  // strings or IcaoValues, see searchesValues, by icaoKey.
  /** @type {Map<unknown, { loader: FacilityLoader, session: NearestSearchSession, found: Map<string, unknown> }>} */
  const searches = new Map();
  // searchQueue runs them one after the other, a search's found being
  // its last one's. searchGeneration counts the failed ones: a lookup
  // still running after it failed by its time keeps the session it starts
  // to itself.
  let searchQueue = Promise.resolve();
  let searchGeneration = 0;

  /**
   * The sim's facility of a kind nearest to p within m metres, as
   * { fac, m } with its distance, or null. A lookup the sim doesn't answer
   * fails after limitMs, with timedOut set, so that the ones after it run:
   * see within; one still queued at end, by Date.now, if given, isn't
   * started, as none waits for it, see nearestAirport. fresh: in a new
   * session, which the searches after it keep, and field: among the
   * airports with a runway first, see searchNearest.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @param {number} [end]
   * @param {boolean} [field]
   * @returns {Promise<Near | null>}
   */
  function nearestFacility(
    loader,
    p,
    searchType,
    facilityType,
    m,
    limitMs,
    fresh,
    end,
    field,
  ) {
    const next = searchQueue.then(() => {
      const left =
        end === undefined ? limitMs : Math.min(limitMs, end - Date.now());
      if (left <= 0) {
        throw new Error("not searched, its time was up");
      }
      return within(
        searchNearest(loader, p, searchType, facilityType, m, fresh, field),
        left,
      ).catch((e) => {
        // A search that failed may be off: the next one starts anew.
        searchGeneration++;
        searches.delete(searchType);
        throw e;
      });
    });
    searchQueue = next.catch(() => {});
    return next;
  }

  // The intersection types a search finds: those of the Garmin SDK's map
  // waypoints, RNAV ones among them, e.g. ADMUM, and VFR ones, e.g. the
  // VFR reporting points the sim knows, which a search without a filter
  // left out. Not the Vor and NDB types: those are the twins of each VOR
  // and NDB, which would take the place of the navaid itself.
  const INTERSECTION_TYPES = [
    "None",
    "Named",
    "Unnamed",
    "Offroute",
    "IAF",
    "FAF",
    "RNAV",
    "VFR",
  ];

  /** The bits of the values that names have in values, an SDK's enum. */
  function flagsOf(values, names) {
    let mask = 0;
    for (const name of names) {
      if (typeof values[name] === "number") {
        mask |= 1 << values[name];
      }
    }
    return mask;
  }

  // Whether a filter that failed was logged: once is enough.
  let filterFailed = false;

  /**
   * Lets an intersection search session find the INTERSECTION_TYPES the
   * SDK names, terminal waypoints too. A session without the filter, of
   * an older SDK, or whose filter throws, searches without one.
   */
  function allIntersections(session) {
    const types = sdk.IntersectionType;
    if (!types || typeof session.setIntersectionFilter !== "function") {
      return;
    }
    try {
      session.setIntersectionFilter(flagsOf(types, INTERSECTION_TYPES), true);
    } catch (e) {
      if (!filterFailed) {
        filterFailed = true;
        console.error(
          "[SkyDemonConnect] no waypoint filter, RNAV and VFR waypoints " +
            "may be missed: " +
            errorText(e),
        );
      }
    }
  }

  // The VOR classes and types a search finds: those of the SDK's own
  // filter, NearestVorSearchSession.Defaults, and Unknown, which it leaves
  // out, so that a radio aid on a VOR of either isn't left a user
  // waypoint; the SDK sets no filter on a new session, so what the sim's
  // search finds without one it doesn't say. Not an ILS or a VOT, which
  // is no radio aid of SkyDemon's. A DME alone and a TACAN, as before:
  // the cockpit set-up says why it doesn't tune them, see vorMiss.
  const VOR_CLASSES = ["Unknown", "Terminal", "LowAlt", "HighAlt"];
  const VOR_TYPES = ["Unknown", "VOR", "VORDME", "DME", "TACAN", "VORTAC"];

  // Whether a VOR filter that failed was logged: once is enough.
  let vorFilterFailed = false;

  /**
   * Lets a VOR search session find the VOR_CLASSES and VOR_TYPES the SDK
   * names. A session without the filter, of an older SDK, or whose filter
   * throws, searches without one.
   */
  function allVors(session) {
    const classes = sdk.VorClass;
    const types = sdk.VorType;
    if (!classes || !types || typeof session.setVorFilter !== "function") {
      return;
    }
    try {
      session.setVorFilter(
        flagsOf(classes, VOR_CLASSES),
        flagsOf(types, VOR_TYPES),
      );
    } catch (e) {
      if (!vorFilterFailed) {
        vorFilterFailed = true;
        console.error(
          "[SkyDemonConnect] no VOR filter, VORs of an unknown class or " +
            "type may be missed: " +
            errorText(e),
        );
      }
    }
  }

  /**
   * The search of nearestFacility, in the sim's session for searchType,
   * which is kept for the searches after it; fresh, in a new one, as the
   * one kept may answer nothing new where it should, e.g. right after
   * the sim loaded a flight. The one it replaces is never released, as
   * the framework has no way to: a fresh one is started once per attempt
   * of the cockpit set-up at most, see airportAgain. field: among the
   * airports with a runway first, for where the aircraft is, as a
   * heliport may lie nearer to it than the airport's own position.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @param {boolean} [field]
   * @returns {Promise<Near | null>}
   */
  async function searchNearest(
    loader,
    p,
    searchType,
    facilityType,
    m,
    fresh,
    field,
  ) {
    const started = searchGeneration;
    let search = fresh ? undefined : searches.get(searchType);
    if (!search || search.loader !== loader) {
      search = {
        loader,
        session: await (searchesValues(loader)
          ? loader.startNearestSearchSessionWithIcaoStructs(searchType)
          : loader.startNearestSearchSession(searchType)),
        found: new Map(),
      };
      if (searchType === sdk.FacilitySearchType.Intersection) {
        allIntersections(search.session);
      } else if (searchType === sdk.FacilitySearchType.Vor) {
        allVors(search.session);
      }
      if (started === searchGeneration) {
        searches.set(searchType, search);
      }
    }
    const diff = await search.session.searchNearest(p.lat, p.lon, m, 5);
    for (const icao of diff.removed || []) {
      search.found.delete(icaoKey(icao));
    }
    for (const icao of diff.added || []) {
      search.found.set(icaoKey(icao), icao);
    }

    /** @type {Near[]} */
    const near = [];
    for (const icao of search.found.values()) {
      const fac = await facility(loader, facilityType, icao);
      const d = fac ? distanceM(p.lat, p.lon, fac.lat, fac.lon) : Infinity;
      if (d <= m) {
        near.push({ fac, m: d });
      }
    }
    near.sort((a, b) => a.m - b.m);
    const fields = near.filter(
      (n) => field && (n.fac.runways || []).length > 0,
    );
    return onAirfield(fields, facilityType) || onAirfield(near, facilityType);
  }

  // An airport's code that SkyDemonConnect takes, as position.IsIdent
  // does: 1 to 9 letters and digits. A heliport's such as DE-0123 next
  // to an airport leaves the airport the match, as in the GTN's plan.
  const AIRPORT_IDENT = /^[A-Z0-9]{1,9}$/;

  /**
   * Whether fac, of facilityType, may be matched: any but an airport, and
   * an airport of AIRPORT_IDENT.
   */
  function matchable(fac, facilityType) {
    return (
      facilityType !== sdk.FacilityType.Airport ||
      AIRPORT_IDENT.test(ident(fac))
    );
  }

  /**
   * The first of near, facilities of facilityType, nearest first, that may
   * be matched, unless the nearest of all, e.g. a heliport's DE-0123, may
   * not and it is farther than HELIPAD_M from that: a helipad on an
   * airfield is the airfield, a hospital's pad near it isn't, as
   * position.NearestAirport has it. null for none.
   * @param {Near[]} near
   * @returns {Near | null}
   */
  function onAirfield(near, facilityType) {
    const best = near.find((n) => matchable(n.fac, facilityType));
    if (!best) {
      return null;
    }
    const { lat, lon } = near[0].fac;
    return distanceM(lat, lon, best.fac.lat, best.fac.lon) <= HELIPAD_M
      ? best
      : null;
  }

  /**
   * The sim's facility of an ICAO, an ICAO string or an IcaoValue, null
   * where it has none. Newer loaders say so with tryGetFacility, which
   * throws for other failures only, and takes an IcaoValue. getFacility,
   * of older ones, takes a string and throws for both alike: null then
   * for navaids and waypoints, which can do without, but not for an
   * airport, whose lookup fails then. flags, if given, are the data of
   * an airport to load, see AirportFacilityDataFlags, of tryGetFacility
   * only: all by default.
   * @param {FacilityLoader} loader
   * @param {number} [flags]
   */
  function facility(loader, type, icao, flags) {
    const ICAO = sdk.ICAO;
    if (typeof loader.tryGetFacility === "function") {
      if (typeof icao !== "string") {
        return loader.tryGetFacility(type, icao, flags);
      }
      if (ICAO && typeof ICAO.stringV1ToValue === "function") {
        return loader.tryGetFacility(type, ICAO.stringV1ToValue(icao), flags);
      }
    }
    // A value, of a loader without tryGetFacility, by its string, which
    // a framework without ICAO can't tell: none then, as one not found.
    let text = icao;
    if (typeof icao !== "string") {
      text =
        ICAO && typeof ICAO.valueToStringV1 === "function"
          ? ICAO.valueToStringV1(icao)
          : null;
    }
    const found =
      text === null
        ? Promise.reject(new Error("no ICAO string of " + icaoKey(icao)))
        : loader.getFacility(type, text);
    return found.catch((e) => {
      if (type === sdk.FacilityType.Airport) {
        throw e;
      }
      return null;
    });
  }

  /**
   * The sim's airport nearest to p within AERODROME_MATCH_M whose code is
   * of AIRPORT_IDENT, or null; fresh: searched in a new session, see
   * searchNearest. Fails after AIRPORT_SEARCH_MS without an answer, or
   * after limitMs, if given, from now, the time the searches before it
   * take counted too: not started once that is up.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {boolean} [fresh]
   * @param {number} [limitMs]
   */
  async function nearestAirport(loader, p, fresh, limitMs) {
    const end = limitMs === undefined ? undefined : Date.now() + limitMs;
    const search = nearestFacility(
      loader,
      p,
      sdk.FacilitySearchType.Airport,
      sdk.FacilityType.Airport,
      AERODROME_MATCH_M,
      AIRPORT_SEARCH_MS,
      fresh,
      end,
    );
    // Failed by its limit, the time the search left counted too: said as
    // the limit, whichever timer came first.
    const near = await (limitMs === undefined
      ? search
      : within(search, limitMs).catch((e) => {
          if (!e || !e.timedOut) {
            throw e;
          }
          const late = new Error("no answer in " + limitMs / 1000 + " s");
          late.timedOut = true;
          throw late;
        }));
    return near ? near.fac : null;
  }

  /**
   * The sim's airport where the aircraft stands, for the cockpit set-up
   * without a route, see CockpitSetup.airport: nearest to it within m,
   * NEAR_START_M by default, the start test's radius, see nearStart, of a
   * code of AIRPORT_IDENT, as nearestAirport finds the airport at a
   * route's start, but among those with a runway first, in a new search
   * session unless kept, which the EFB app's names of a flight without a
   * route search in, see FlightAirports.nameFrom; null without. Nearest to at
   * instead, where given, e.g. where the aircraft lifted off. Fails after
   * limitMs without an answer.
   * @param {FacilityLoader} loader
   * @param {number} limitMs
   * @param {number} [m]
   * @param {boolean} [kept]
   * @param {{ lat: number, lon: number }} [at]
   */
  async function airportHere(
    loader,
    limitMs,
    m = NEAR_START_M,
    kept = false,
    at = planePosition(),
  ) {
    const near = await nearestFacility(
      loader,
      at,
      sdk.FacilitySearchType.Airport,
      sdk.FacilityType.Airport,
      m,
      limitMs,
      !kept,
      undefined,
      true,
    );
    return near ? near.fac : null;
  }

  /**
   * The ICAO of the sim's airport of code, as facility takes it: an
   * IcaoValue where the framework makes them, else its V1 string. An
   * airport's has neither region nor airport.
   */
  function airportIcao(code) {
    const ICAO = sdk.ICAO;
    return ICAO && typeof ICAO.value === "function"
      ? ICAO.value("A", "", "", code)
      : "A" + " ".repeat(6) + code.padEnd(5);
  }

  /**
   * The sim's airport of code, the one SkyDemonConnect found among the
   * sim's airports at p, an aerodrome, see ServerRoute.airports, where it
   * lies within AERODROME_MATCH_M of p, else null, also without a code:
   * for where nearestAirport found none, as its search may right after
   * the sim loaded a flight. Fails after limitMs without an answer,
   * SEARCH_MS by default.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {string | undefined} code
   * @param {number} [limitMs]
   */
  async function airportByCode(loader, p, code, limitMs = SEARCH_MS) {
    if (typeof code !== "string" || !AIRPORT_IDENT.test(code)) {
      return null;
    }
    const fac = await within(
      // An older loader's way of saying it has none: see facility.
      facility(loader, sdk.FacilityType.Airport, airportIcao(code)).catch(
        () => null,
      ),
      limitMs,
    );
    return fac &&
      ident(fac) === code &&
      distanceM(p.lat, p.lon, fac.lat, fac.lon) <= AERODROME_MATCH_M
      ? fac
      : null;
  }

  /**
   * The sim's airport at p, an aerodrome, see nearestAirport, else the
   * one of code, its code, see airportByCode. One whose lookup by its
   * code got no answer counts in look.failed, as a navaid whose search
   * failed: the sim may still load its data, and the route is looked up
   * again. One the sim says it has no airport of the code for is none,
   * as one without a code, e.g. a glider site: SkyDemonConnect's list
   * may be one kept from before, e.g. with an add-on's airport since
   * removed. Logged where the search found none, as point n, its number
   * on the route from 1, as SkyDemonConnect's log counts them.
   * @param {FacilityLoader} loader
   * @param {ServerPoint} p
   * @param {string | undefined} code
   * @param {number} n
   */
  async function airportAt(loader, p, code, n, look) {
    const near = await nearestAirport(loader, p);
    if (near || !code) {
      return near;
    }
    const what =
      "[SkyDemonConnect] point " +
      n +
      " (" +
      p.type +
      "): no airport within " +
      AERODROME_MATCH_M / METERS_PER_NM +
      " NM by the sim's search, ";
    try {
      const fac = await airportByCode(loader, p, code);
      if (fac) {
        console.log(what + ident(fac) + " by its code");
        return fac;
      }
      console.log(what + "nor " + code + " by its code");
    } catch (e) {
      console.error(
        what + "no answer for " + code + " by its code: " + errorText(e),
      );
      if (e && e.timedOut) {
        look.failed++;
      }
    }
    return null;
  }

  /**
   * The sim's airport at p, an aerodrome, looked up again, as the lookup
   * as its route came found none, e.g. as the sim still loaded the
   * flight: by code, its code, if any, see airportByCode, else by a
   * search in a new session, see nearestAirport, both within about
   * limitMs in all, so that a lookup that takes long still says which
   * got no answer. As { fac, how }, how saying how it was found, else why
   * none was, e.g. "none within 1 NM of it, nor EDDP by its code". Never
   * fails.
   * @param {FacilityLoader} loader
   * @param {{ lat: number, lon: number }} p
   * @param {string | undefined} code
   * @param {number} limitMs
   * @returns {Promise<{ fac: any, how: string }>}
   */
  async function airportAgain(loader, p, code, limitMs) {
    const end = Date.now() + limitMs;
    const radius = AERODROME_MATCH_M / METERS_PER_NM + " NM";
    let byCode = code ? ", nor " + code + " by its code" : "";
    try {
      const fac = await airportByCode(
        loader,
        p,
        code,
        Math.min(SEARCH_MS, limitMs),
      );
      if (fac) {
        return { fac, how: "by its code" };
      }
    } catch (e) {
      byCode = ", nor an answer for " + code + " by its code: " + errorText(e);
    }
    let near = "none within " + radius + " of it";
    try {
      const fac = await nearestAirport(
        loader,
        p,
        true,
        // In whole seconds, as its failure says them, at least one.
        Math.max(1, Math.floor((end - Date.now()) / 1000)) * 1000,
      );
      if (fac) {
        return { fac, how: "by a search within " + radius };
      }
    } catch (e) {
      near = "no answer to a search within " + radius + ": " + errorText(e);
    }
    return { fac: null, how: near + byCode };
  }

  /**
   * The lookups that failed, by a key of each, e.g. an ICAO: those the sim
   * didn't answer, e.g. as it still loaded, not those it has nothing for.
   * One is due again LOOKUP_AGAIN_MS later, LOOKUP_TRIES times in all.
   */
  class LookupTries {
    constructor() {
      /** @type {Map<string, { n: number, at: number }>} */
      this.failed = new Map();
    }

    /**
     * Whether the lookup of key may start, now or again.
     * @param {string} key
     */
    due(key) {
      const last = this.failed.get(key);
      return (
        !last ||
        (last.n < LOOKUP_TRIES && Date.now() - last.at >= LOOKUP_AGAIN_MS)
      );
    }

    /**
     * Counts that the lookup of key failed.
     * @param {string} key
     */
    fail(key) {
      const last = this.failed.get(key);
      this.failed.set(key, { n: last ? last.n + 1 : 1, at: Date.now() });
    }
  }

  /**
   * The navaid or waypoint a point is, of those found near it, each
   * { m, rank, within }: the nearest within its own radius, unless one
   * ranked before it is at most FIX_TIE_M farther. null without one
   * within.
   */
  function pickFix(found) {
    const within = found.filter((f) => f.within);
    if (within.length === 0) {
      return null;
    }
    const nearest = Math.min(...within.map((f) => f.m));
    return within
      .filter((f) => f.m <= nearest + FIX_TIE_M)
      .sort((a, b) => a.rank - b.rank || a.m - b.m)[0];
  }

  /**
   * Whether the route's point p is a radio aid, a VOR or NDB in SkyDemon.
   * @param {ServerPoint} p
   */
  function isRadioAid(p) {
    return String(p.type || "").toLowerCase() === "radioaid";
  }

  // SkyDemon's kinds of point that are the pilot's own: a town, and one
  // of the pilot's user waypoints in SkyDemon, which its route file has
  // by position alone. They are never matched to the sim's facilities,
  // see nearestFix, and stay user waypoints of their own kind.
  const OWN_TYPES = new Set(["town", "userwaypoint"]);

  /**
   * The sim's navaid or waypoint at a point that is no aerodrome, or null:
   * for a radio aid a VOR or NDB within NAVAID_MATCH_M, ranked so; for any
   * other point, e.g. a reporting point, a waypoint, VOR or NDB within
   * FIX_MATCH_M, ranked so. See pickFix. A point of OWN_TYPES, e.g. a
   * town, is never looked for: it stays the pilot's point, a user waypoint
   * at its position, whatever the sim has there.
   *
   * look is what the lookup of the whole route has seen: before, the
   * facility at the point before, the airport or the navaid or waypoint
   * matched, also one left a user waypoint; failed, how many points have
   * none as a search failed, also those not looked for, and timeouts, how
   * many had no answer, after MAX_TIMEOUTS of which the points after it
   * aren't looked for. A point that matches the same facility as the
   * point before stays a user waypoint, as the avionics would make one leg
   * of the two, and sets same: a run of points on one fix gives the fix
   * once. It logs which it found, or the nearest one too far off, to tune
   * the radii, as point n, see airportAt.
   * @param {FacilityLoader} loader
   * @param {ServerPoint} p
   * @param {number} n
   */
  async function nearestFix(loader, p, n, look) {
    const what = "[SkyDemonConnect] point " + n + " (" + p.type + "): ";
    const before = look.before;
    look.before = null;
    if (OWN_TYPES.has(String(p.type || "").toLowerCase())) {
      console.log(what + "the pilot's own, not looked for: user waypoint");
      return null;
    }
    const S = sdk.FacilitySearchType;
    const T = sdk.FacilityType;
    /** @type {[unknown, unknown, number, string][]} */
    const kinds = isRadioAid(p)
      ? [
          [S.Vor, T.VOR, NAVAID_MATCH_M, "VOR"],
          [S.Ndb, T.NDB, NAVAID_MATCH_M, "NDB"],
        ]
      : [
          [S.Intersection, T.Intersection, FIX_MATCH_M, "waypoint"],
          [S.Vor, T.VOR, FIX_MATCH_M, "VOR"],
          [S.Ndb, T.NDB, FIX_MATCH_M, "NDB"],
        ];
    const text = (f) =>
      ident(f.fac) + " (" + f.kind + ") at " + Math.round(f.m) + " m";
    if (look.timeouts >= MAX_TIMEOUTS) {
      look.failed++;
      console.log(what + "not looked for, the sim's navigation data is off");
      return null;
    }

    const found = [];
    try {
      for (const [rank, [search, type, m, kind]] of kinds.entries()) {
        const near = await nearestFacility(
          loader,
          p,
          search,
          type,
          FIX_SEARCH_M,
          SEARCH_MS,
        );
        if (near) {
          found.push({
            fac: near.fac,
            m: near.m,
            kind,
            rank,
            within: near.m <= m,
          });
        }
      }
    } catch (e) {
      look.failed++;
      if (e && e.timedOut) {
        look.timeouts++;
      }
      console.error(what + "no navaid search: " + errorText(e));
      return null;
    }

    const fix = pickFix(found);
    if (!fix) {
      const miss = found.sort((a, b) => a.m - b.m)[0];
      console.log(
        what +
          "no navaid or waypoint" +
          (miss
            ? ", the nearest " + text(miss)
            : " within " + FIX_SEARCH_M + " m"),
      );
      return null;
    }
    look.before = fix.fac;
    if (before && icaoOf(before) === icaoOf(fix.fac)) {
      look.same = true;
      console.log(what + text(fix) + ", as the point before: user waypoint");
      return null;
    }
    console.log(what + text(fix));
    return fix.fac;
  }

  // SkyDemon's route file names no points, it has only their position and
  // what each is. One the sim has no facility for becomes a user waypoint
  // named by that: a prefix of its kind and a number of two characters,
  // counted by kind along the route, so that the ident fits the ICAO
  // string's five. VRP is a reporting point, AD an aerodrome the sim has
  // no airport for, e.g. a glider site, NAV a radio aid it has no VOR or
  // NDB for, TWN a point SkyDemon has on a town, USR one of the pilot's
  // own user waypoints in SkyDemon not named from its Waypoints folder,
  // WPT any other point, and one on the same facility as the point
  // before: see nearestFix.
  const USER_PREFIXES = {
    reportingpoint: "VRP",
    radioaid: "NAV",
    town: "TWN",
    userwaypoint: "USR",
  };
  const USER_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  // 01 to 99, then the 1196 pairs of base 36 digits with a letter: as
  // many of each kind as the 1295 of two base 36 digits.
  const MAX_USER = 99 + 10 * 26 + 26 * 36;

  /**
   * The prefix of a point's user waypoint, see USER_PREFIXES; same: it is
   * on the facility of the point before.
   */
  function userPrefix(p, same) {
    if (same) {
      return "WPT";
    }
    if (p.aerodrome) {
      return "AD";
    }
    return USER_PREFIXES[String(p.type || "").toLowerCase()] || "WPT";
  }

  /**
   * The number of the nth user waypoint of a kind, from 1: 01 to 99, then
   * the pairs of base 36 digits with a letter in order, 0A to 0Z, 1A to
   * 9Z, A0 to ZZ, which no decimal one is. null after MAX_USER.
   */
  function userNumber(n) {
    if (n <= 99) {
      return String(n).padStart(2, "0");
    }
    if (n > MAX_USER) {
      return null;
    }
    // 26 with a letter last for each decimal digit first, then 36 each.
    const k = n - 100;
    const first =
      k < 260 ? Math.floor(k / 26) : 10 + Math.floor((k - 260) / 36);
    const last = k < 260 ? 10 + (k % 26) : (k - 260) % 36;
    return USER_DIGITS[first] + USER_DIGITS[last];
  }

  // An ident SkyDemonConnect made from openAIP's name of the point,
  // GeoNames' of a town, or the pilot's of a user waypoint in SkyDemon,
  // see docs/names.md, as the ICAO string's five characters take it.
  const NAMED_IDENT = /^[A-Z0-9]{1,5}$/;

  /**
   * The ident of a user waypoint of a point that openAIP, GeoNames for a
   * town, or SkyDemon's user waypoints for one of them, names ident: it,
   * unless used already, else it with a digit 2 to 9 added, cut to five
   * characters, e.g. E2; null when none is free or ident is none. An
   * ident with a digit gets none added: TOW12 would become TOW13, which
   * reads as another point, TOWER 13, and AUT2A AUT22.
   */
  function namedIdent(ident, used) {
    if (typeof ident !== "string" || !NAMED_IDENT.test(ident)) {
      return null;
    }
    if (!used.has(ident)) {
      return ident;
    }
    if (/[0-9]/.test(ident)) {
      return null;
    }
    for (let d = 2; d <= 9; d++) {
      const id = ident.substring(0, 4) + d;
      if (!used.has(id)) {
        return id;
      }
    }
    return null;
  }

  /**
   * The idents of the user waypoints of a route's points with a prefix,
   * see userPrefix, that the name of each in names gives, see namedIdent,
   * else null: unique. Each point's own ident goes first, the digits
   * after, so that one added never takes another point's own: ECHO,
   * ECHO and ECHO 2 are E, E3 and E2, not E, E2 and E22. The .pln's
   * namedIdents in pln.go does the same, as user-idents.json checks.
   */
  function namedIdents(prefixes, names) {
    const used = new Set();
    const ids = prefixes.map(() => null);
    for (const own of [true, false]) {
      prefixes.forEach((prefix, i) => {
        if (!prefix || !names || ids[i]) {
          return;
        }
        const id = namedIdent(names[i], used);
        if (id && (!own || id === names[i])) {
          ids[i] = id;
          used.add(id);
        }
      });
    }
    return ids;
  }

  /**
   * The idents of the user waypoints of a route's points by the prefix of
   * each, see userPrefix, null for a point without one: the ident of its
   * name in names, see namedIdents, else numbered by kind along the route,
   * past those taken. Unique; null for one of a kind after MAX_USER. As
   * { idents, named }, named whether a name gave each.
   */
  function userIdents(prefixes, names) {
    const named = namedIdents(prefixes, names);
    const used = new Set(named.filter(Boolean));
    const counts = new Map();
    const idents = prefixes.map((prefix, i) => {
      if (!prefix || named[i]) {
        return named[i];
      }
      let n = counts.get(prefix) || 0;
      let id;
      do {
        n++;
        const number = userNumber(n);
        id = number === null ? null : prefix + number;
      } while (id !== null && used.has(id));
      counts.set(prefix, n);
      return id;
    });
    return { idents, named: named.map(Boolean) };
  }

  /**
   * The sim's facility at each of the route's points, else null: the
   * airport of an aerodrome, else a navaid or waypoint, see nearestFix;
   * the ident of the user waypoint of each without, see userIdents, by
   * the points' names in names, else their own; whether a name gave it,
   * see namedIdents; and how many points have none as a navaid or
   * waypoint search failed, or an airport SkyDemonConnect has wasn't
   * found, see airportAt: { facs, idents, named, failed }.
   * @param {FacilityLoader} loader
   * @param {ServerRoute} route
   * @param {(string | undefined)[] | null} [names]
   * @returns {Promise<FacilitiesFound>}
   */
  async function facilitiesOf(loader, route, names) {
    const look = { before: null, same: false, failed: 0, timeouts: 0 };
    const codes = route.airports || [];
    const facs = [];
    const prefixes = [];
    for (const [index, p] of route.points.entries()) {
      look.same = false;
      const fac = p.aerodrome
        ? await airportAt(loader, p, codes[index], index + 1, look)
        : await nearestFix(loader, p, index + 1, look);
      if (p.aerodrome) {
        look.before = fac;
      }
      facs.push(fac);
      prefixes.push(fac ? null : userPrefix(p, look.same));
    }
    const { idents, named } = userIdents(prefixes, names || pointNames(route));
    return { facs, idents, named, failed: look.failed };
  }

  /**
   * The names of a route's points, which name their user waypoints, see
   * namedIdent. Names may come after the route's first answer without
   * making it another route: its user waypoints keep the idents of the
   * names it first came with.
   * @param {ServerRoute} route
   */
  function pointNames(route) {
    return route.points.map((p) => p.ident);
  }
  // ---- end shared: facilities ----
