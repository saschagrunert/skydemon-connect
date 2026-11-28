/**
 * SkyDemonConnect's EFB app.
 *
 * Every few seconds it asks SkyDemonConnect on this PC for the route last
 * saved in SkyDemon, and shows it: the aircraft, the legs with their
 * altitudes, tracks and distances, and the fuel and payload planned.
 *
 * It sends the route to the avionics as the EFB's Send to Avionics does,
 * the fallback for avionics without a plugin of their own, such as the
 * GNS 430 and 530 of MSFS 2024: on the ground near its start right away,
 * otherwise, if saved during the flight, when the pilot taps Send. In an
 * aircraft whose G1000 runs SkyDemonConnect's G1000 plugin, which loads
 * routes itself, with their altitudes, it sends nothing.
 *
 * On the ground, Load puts SkyDemon's fuel and payload into the aircraft:
 * the fuel spread over its tanks by their capacity, each payload onto the
 * aircraft's station of the same kind, e.g. the pilot's seat.
 *
 * File on VATSIM asks SkyDemonConnect to open VATSIM's flight plan form,
 * filled in with the route, in the browser on the PC.
 *
 * Plain JavaScript like the G1000 plugin: it uses the avionics framework
 * and the app registry the EFB already loaded (window.msfssdk,
 * window.EFB_API), so it needs no build. The EFB loads it as
 * efb_apps/<name>/<name>.js.
 */
(function () {
  "use strict";

  const sdk = window.msfssdk;
  const efb = window.EFB_API;
  if (!sdk || !sdk.DisplayComponent || !efb || typeof efb.use !== "function") {
    console.error("[SkyDemonConnect] no EFB, app not loaded");
    return;
  }

  // SkyDemonConnect writes the ID of these files here when it installs
  // them, and says when it installed others since MSFS started.
  const PLUGIN_ID = "@SKYDEMON_CONNECT_PLUGIN_ID@";
  const PLUGIN_HEADER = "Skydemonconnect-Plugin";
  // Set while SkyDemonConnect's G1000 plugin asks for routes: in this
  // aircraft then, as only one sim runs.
  const G1000_HEADER = "Skydemonconnect-G1000";
  const ROUTE_URL =
    "http://127.0.0.1:49080/route?client=efb&plugin=" +
    encodeURIComponent(PLUGIN_ID);
  // A POST there, with the header, opens VATSIM's flight plan form, filled
  // in with the route, in the PC's browser. Web pages can't send it.
  const VATSIM_URL = "http://127.0.0.1:49080/vatsim";
  const FILE_HEADER = "Skydemonconnect-File";
  const BASE_URL = "coui://html_ui/efb_ui/efb_apps/SkyDemonConnect";
  // A tank's name, as SkyDemonConnect tells fuel by without the aircraft's
  // tanks (fuelName in flightplan.go): never a seat.
  const TANK_NAME =
    /fuel|tank|avgas|mogas|kraftstoff|treibstoff|carburant|combustible|brandstof/;
  // The G1000 plugin asks for the first time 8 s after the flight has
  // started: the EFB waits longer, so as not to send a route a G1000 is
  // about to load.
  const AFTER_START_MS = 15000;
  const POLL_MS = 3000;
  // Failed connections are costly for the sim's browser engine: ask less
  // often while SkyDemonConnect isn't running.
  const RETRY_MS = 30000;
  // A route whose facilities the sim didn't all find, as a search failed,
  // is looked up again after this, not with every answer, and after twice
  // as long with each failure again, up to LOOKUP_RETRY_MAX_MS.
  const LOOKUP_RETRY_MS = 30000;
  const LOOKUP_RETRY_MAX_MS = 300000;
  const NOTIFY_MS = 8000;
  // How long after loading the fuel and payload they are read back.
  const VERIFY_MS = 1000;
  // How often the live log and the block times look at the aircraft.
  const TICK_MS = 1000;
  // Below this ground speed no times are worked out.
  const MIN_LIVE_KT = 30;
  // Taxiing starts above this ground speed, the aircraft stands below it,
  // for STAND_S to be on blocks.
  const MOVING_KT = 3;
  const STANDING_KT = 1;
  const STAND_S = 5;
  // A takeoff counts once this fast or this high, not when the aircraft
  // only settles as a flight starts: helicopters climb before speeding up.
  const TAKEOFF_KT = 30;
  const TAKEOFF_AGL_FT = 50;
  // How quickly the fuel flow shown follows the engines': per second.
  const FLOW_SMOOTHING = 0.1;
  const SECONDS_PER_DAY = 86400;
  const METERS_PER_NM = 1852;
  // SkyDemon's aerodrome positions and the sim's differ by a few hundred
  // metres.
  const AERODROME_MATCH_M = 1 * METERS_PER_NM;
  // A radio aid's and the sim's position agree closer, and every other
  // point is a waypoint only where it was placed on one: an IFR waypoint,
  // or a VFR reporting point the sim knows, published to the second. As
  // the G1000 plugin does.
  const NAVAID_MATCH_M = 0.25 * METERS_PER_NM;
  const FIX_MATCH_M = 0.1 * METERS_PER_NM;
  // Navaids and waypoints are looked for this far, so that the log tells
  // how far off the nearest one was, to tune the radii above.
  const FIX_SEARCH_M = 0.5 * METERS_PER_NM;
  // Of the navaids and waypoints within their radius the nearest is the
  // point's, unless one of a kind ranked before it is at most this much
  // farther: the sim's VOR and a waypoint on it may differ by a little.
  const FIX_TIE_M = 10;
  // A navaid or waypoint lookup the sim doesn't answer fails after this,
  // rather than hold up every one after it; an airport's after
  // AIRPORT_SEARCH_MS, as the sim may still load its data as a flight
  // starts, and the route can't do without its airports.
  const SEARCH_MS = 10000;
  const AIRPORT_SEARCH_MS = 60000;
  // After this many navaid or waypoint lookups of a route without an
  // answer, its later points aren't looked for.
  const MAX_TIMEOUTS = 2;
  // On the ground this close to its start, a route is sent without asking.
  const NEAR_START_M = 5 * METERS_PER_NM;
  const EARTH_RADIUS_M = 6371008.8;
  const LITRES_PER_GALLON = 3.785411784;
  const POUNDS_PER_KG = 2.20462262;
  // Fuel by mass, without the aircraft's fuel weight: Jet A's.
  const DEFAULT_LBS_PER_GALLON = 6.7;
  // What the aircraft holds may differ from what was set by this little.
  const FUEL_TOLERANCE_GAL = 0.2;
  const PAYLOAD_TOLERANCE_LBS = 1;
  // The tanks of the legacy fuel system in the order they are filled, the
  // mains first, and how many of the modular one's are looked at, which
  // says nothing of their kind.
  const LEGACY_TANKS = [
    ["LEFT MAIN", "RIGHT MAIN", "CENTER", "CENTER2", "CENTER3"],
    ["LEFT AUX", "RIGHT AUX"],
    ["LEFT TIP", "RIGHT TIP"],
    ["EXTERNAL1", "EXTERNAL2"],
  ];
  const MAX_FUELSYSTEM_TANKS = 20;
  // The version of the EFB API this app follows: 1.0.3's App.
  const EFB_API_VERSION = "1.0.3";

  function distanceM(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /**
   * The rhumb line from one point to the next, as SkyDemon's legs are:
   * { nm, track }, the track true, in degrees.
   */
  function rhumbLine(a, b) {
    const rad = Math.PI / 180;
    const phi1 = a.lat * rad;
    const phi2 = b.lat * rad;
    const dPhi = phi2 - phi1;
    let dLambda = (b.lon - a.lon) * rad;
    if (Math.abs(dLambda) > Math.PI) {
      dLambda -= Math.sign(dLambda) * 2 * Math.PI;
    }
    const dPsi = Math.log(
      Math.tan(Math.PI / 4 + phi2 / 2) / Math.tan(Math.PI / 4 + phi1 / 2),
    );
    const q = Math.abs(dPsi) > 1e-12 ? dPhi / dPsi : Math.cos(phi1);
    const m = Math.sqrt(dPhi * dPhi + q * q * dLambda * dLambda);
    const track = (Math.atan2(dLambda, dPsi) / rad + 360) % 360;
    return { nm: (m * EARTH_RADIUS_M) / METERS_PER_NM, track };
  }

  /** A true track as magnetic where the sim knows the variation, 1 to 360. */
  function magnetic(track, lat, lon) {
    let out = track;
    let mag = false;
    if (sdk.MagVar && typeof sdk.MagVar.get === "function") {
      const v = sdk.MagVar.get(lat, lon);
      if (isFinite(v)) {
        out = track - v;
        mag = true;
      }
    }
    const deg = Math.round((out + 360) % 360);
    return { deg: deg === 0 ? 360 : deg, mag };
  }

  /** The ident of a facility's ICAO string: type, region (2), airport (4), ident. */
  function ident(fac) {
    return fac.icao.substring(7).trim();
  }

  /** A position as SkyDemon's user waypoints show: N5122.8 E01156.5. */
  function position(p) {
    const part = (v, pos, neg, digits) => {
      // In tenths of minutes first, so that 59.96' becomes the next degree.
      const tenths = Math.round(Math.abs(v) * 600);
      const deg = Math.floor(tenths / 600);
      const min = ((tenths - deg * 600) / 10).toFixed(1);
      return (
        (v >= 0 ? pos : neg) +
        String(deg).padStart(digits, "0") +
        min.padStart(4, "0")
      );
    };
    return part(p.lat, "N", "S", 2) + " " + part(p.lon, "E", "W", 3);
  }

  function escapeHtml(s) {
    return String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }

  function clock(date) {
    return (
      String(date.getHours()).padStart(2, "0") +
      ":" +
      String(date.getMinutes()).padStart(2, "0")
    );
  }

  // The sim's nearest-facility searches, one for each kind, made once and
  // kept: each search reports only what changed since its last one, so
  // what it found is kept too: { session, found: Set of ICAO strings }.
  // These and the functions down to nearestFix are the G1000 plugin's,
  // with the EFB's facility loader: the two are loaded by different
  // instruments, which share no code.
  const searches = new Map();
  // searching runs them one after the other, a search's found being its
  // last one's. generation counts the failed ones: a lookup still running
  // after it failed by its time keeps the session it starts to itself.
  let searching = Promise.resolve();
  let generation = 0;

  /**
   * The sim's facility of a kind nearest to p within m metres, as
   * { fac, m } with its distance, or null. A lookup the sim doesn't answer
   * fails after limitMs, with timedOut set, so that the ones after it run.
   */
  function nearestFacility(loader, p, searchType, facilityType, m, limitMs) {
    const next = searching.then(() => {
      let timer;
      const late = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          const e = new Error("no answer in " + limitMs / 1000 + " s");
          e.timedOut = true;
          reject(e);
        }, limitMs);
      });
      return Promise.race([
        searchNearest(loader, p, searchType, facilityType, m),
        late,
      ]).then(
        (near) => {
          clearTimeout(timer);
          return near;
        },
        (e) => {
          clearTimeout(timer);
          // A search that failed may be off: the next one starts anew.
          generation++;
          searches.delete(searchType);
          throw e;
        },
      );
    });
    searching = next.catch(() => {});
    return next;
  }

  async function searchNearest(loader, p, searchType, facilityType, m) {
    const started = generation;
    let search = searches.get(searchType);
    if (!search || search.loader !== loader) {
      search = {
        loader,
        session: await loader.startNearestSearchSession(searchType),
        found: new Set(),
      };
      if (started === generation) {
        searches.set(searchType, search);
      }
    }
    const diff = await search.session.searchNearest(p.lat, p.lon, m, 5);
    for (const icao of diff.removed || []) {
      search.found.delete(icao);
    }
    for (const icao of diff.added || []) {
      search.found.add(icao);
    }

    let best = null;
    for (const icao of search.found) {
      const fac = await facility(loader, facilityType, icao);
      const d = fac ? distanceM(p.lat, p.lon, fac.lat, fac.lon) : Infinity;
      if (d <= m && (!best || d < best.m)) {
        best = { fac, m: d };
      }
    }

    return best;
  }

  /**
   * The sim's facility of an ICAO string, null where it has none. Newer
   * loaders say so with tryGetFacility, which throws for other failures
   * only. getFacility, of older ones, throws for both alike: null then
   * for navaids and waypoints, which can do without, but not for an
   * airport, whose lookup fails then.
   */
  function facility(loader, type, icao) {
    if (
      typeof loader.tryGetFacility === "function" &&
      sdk.ICAO &&
      typeof sdk.ICAO.stringV1ToValue === "function"
    ) {
      return loader.tryGetFacility(type, sdk.ICAO.stringV1ToValue(icao));
    }
    return loader.getFacility(type, icao).catch((e) => {
      if (type === sdk.FacilityType.Airport) {
        throw e;
      }
      return null;
    });
  }

  /** The sim's airport nearest to p within AERODROME_MATCH_M, or null. */
  async function nearestAirport(loader, p) {
    const near = await nearestFacility(
      loader,
      p,
      sdk.FacilitySearchType.Airport,
      sdk.FacilityType.Airport,
      AERODROME_MATCH_M,
      AIRPORT_SEARCH_MS,
    );
    return near ? near.fac : null;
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
   * The sim's navaid or waypoint at a point that is no aerodrome, or null:
   * for a radio aid a VOR or NDB within NAVAID_MATCH_M, ranked so; for any
   * other point, e.g. a reporting point, a waypoint, VOR or NDB within
   * FIX_MATCH_M, ranked so. See pickFix.
   *
   * look is what the lookup of the whole route has seen: before, the
   * facility at the point before, the airport or the navaid or waypoint
   * matched, also one left a user waypoint; failed, set when a search
   * failed, and timeouts, how many had no answer, after MAX_TIMEOUTS of
   * which the points
   * after it aren't looked for. A point that matches the same facility as
   * the point before stays a user waypoint, as the avionics would make one
   * leg of the two: a run of points on one fix gives the fix once. It logs
   * which it found, or the nearest one too far off, to tune the radii.
   */
  async function nearestFix(loader, p, index, look) {
    const S = sdk.FacilitySearchType;
    const T = sdk.FacilityType;
    const kinds =
      String(p.type || "").toLowerCase() === "radioaid"
        ? [
            [S.Vor, T.VOR, NAVAID_MATCH_M, "VOR"],
            [S.Ndb, T.NDB, NAVAID_MATCH_M, "NDB"],
          ]
        : [
            [S.Intersection, T.Intersection, FIX_MATCH_M, "waypoint"],
            [S.Vor, T.VOR, FIX_MATCH_M, "VOR"],
            [S.Ndb, T.NDB, FIX_MATCH_M, "NDB"],
          ];
    const what = "[SkyDemonConnect] point " + index + " (" + p.type + "): ";
    const text = (f) =>
      ident(f.fac) + " (" + f.kind + ") at " + Math.round(f.m) + " m";
    const before = look.before;
    look.before = null;
    if (look.timeouts >= MAX_TIMEOUTS) {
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
      look.failed = true;
      if (e && e.timedOut) {
        look.timeouts++;
      }
      console.error(what + "no navaid search: " + e);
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
    if (before && before.icao === fix.fac.icao) {
      console.log(what + text(fix) + ", as the point before: user waypoint");
      return null;
    }
    console.log(what + text(fix));
    return fix.fac;
  }

  /**
   * The sim's facility at each of the route's points, else null, the
   * airport of an aerodrome, else a navaid or waypoint, see nearestFix,
   * and whether a navaid or waypoint search failed: { facs, failed }.
   */
  async function facilitiesOf(loader, route) {
    const look = { before: null, failed: false, timeouts: 0 };
    const facs = [];
    for (const [index, p] of route.points.entries()) {
      const fac = p.aerodrome
        ? await nearestAirport(loader, p)
        : await nearestFix(loader, p, index, look);
      if (p.aerodrome) {
        look.before = fac;
      }
      facs.push(fac);
    }
    return { facs, failed: look.failed };
  }

  /**
   * The highest level of the route's legs, in feet, as the G1000 plugin's:
   * the route's own only without any, as a leg without its own has it.
   */
  function highestLevel(route) {
    const max = route.points.reduce(
      (max, p) => Math.max(max, p.levelFt || 0),
      0,
    );
    return max > 0 ? max : route.levelFt || 0;
  }

  /**
   * The route as the EFB sends routes to the avionics, as the G1000
   * plugin's v2 builds it: SkyDemon saves positions only. A first or last
   * point that is an airport becomes the departure or the destination,
   * every other airport, navaid or waypoint found that one, every other
   * point a user waypoint at its position.
   */
  function avionicsRoute(route, facs) {
    const R = sdk.FlightPlanRouteUtils;
    const r = R.emptyRoute();
    let first = 0;
    let last = route.points.length - 1;
    if (route.points[first].aerodrome && facs[first]) {
      r.departureAirport = facs[first].icaoStruct;
      first++;
    }
    if (last >= first && route.points[last].aerodrome && facs[last]) {
      r.destinationAirport = facs[last].icaoStruct;
      last--;
    }

    const highest = highestLevel(route);
    if (highest > 0) {
      r.cruiseAltitude = {
        __Type: "JS_FlightAltitude",
        altitude: highest,
        isFlightLevel: false,
      };
    }
    r.isVfr = !!route.vfr;

    for (let i = first; i <= last; i++) {
      const leg = R.emptyEnrouteLeg();
      if (facs[i]) {
        leg.fixIcao = facs[i].icaoStruct;
      } else {
        leg.hasLatLon = true;
        leg.lat = route.points[i].lat;
        leg.lon = route.points[i].lon;
      }
      r.enroute.push(leg);
    }

    return r;
  }

  /**
   * The cruise profile's { kt, burn } at a level, between its entries:
   * null without the profile.
   */
  function cruiseAt(perf, levelFt) {
    const e = ((perf && perf.entries) || [])
      .slice()
      .sort((a, b) => a.levelFt - b.levelFt);
    if (e.length === 0) {
      return null;
    }
    if (levelFt <= e[0].levelFt) {
      return e[0];
    }
    for (let i = 1; i < e.length; i++) {
      if (levelFt <= e[i].levelFt) {
        const a = e[i - 1];
        const b = e[i];
        const f = (levelFt - a.levelFt) / (b.levelFt - a.levelFt);
        return {
          kt: a.kt + f * (b.kt - a.kt),
          burn: a.burn + f * (b.burn - a.burn),
        };
      }
    }
    return e[e.length - 1];
  }

  /** The route's planned level: its own, else its highest. */
  function plannedLevel(route) {
    return route.levelFt || highestLevel(route);
  }

  /** The legs as the page lists them, and the total distance. */
  function legsOf(route, facs) {
    const name = (i) => (facs[i] ? ident(facs[i]) : position(route.points[i]));
    const legs = [];
    let nm = 0;
    for (let i = 1; i < route.points.length; i++) {
      const from = route.points[i - 1];
      const to = route.points[i];
      const line = rhumbLine(from, to);
      nm += line.nm;
      const cruise = cruiseAt(route.performance, to.levelFt || 0);
      legs.push({
        to: name(i),
        levelFt: to.levelFt || 0,
        track: magnetic(line.track, from.lat, from.lon),
        nm: line.nm,
        kt: cruise ? cruise.kt : 0,
      });
    }
    return { from: name(0), legs, nm };
  }

  // ---- Fuel and payload --------------------------------------------------

  /** The sim's simvar of a string, "" without one. */
  function simString(name) {
    const v = SimVar.GetSimVarValue(name, "string");
    return typeof v === "string" ? v : "";
  }

  /**
   * The aircraft's fuel tanks with their capacity in gallons, of the fuel
   * system it uses, in groups filled one after the other:
   * [[{ simvar, capacity }]].
   */
  function simTanks() {
    if (SimVar.GetSimVarValue("NEW FUEL SYSTEM", "bool")) {
      const all = [];
      for (let i = 1; i <= MAX_FUELSYSTEM_TANKS; i++) {
        const capacity = SimVar.GetSimVarValue(
          "FUELSYSTEM TANK CAPACITY:" + i,
          "gallons",
        );
        if (capacity > 0) {
          all.push({ simvar: "FUELSYSTEM TANK QUANTITY:" + i, capacity });
        }
      }
      return [all];
    }
    return LEGACY_TANKS.map((group) => {
      const out = [];
      for (const tank of group) {
        const capacity = SimVar.GetSimVarValue(
          "FUEL TANK " + tank + " CAPACITY",
          "gallons",
        );
        if (capacity > 0) {
          out.push({ simvar: "FUEL TANK " + tank + " QUANTITY", capacity });
        }
      }
      return out;
    });
  }

  /**
   * Fuel into groups of tanks, each group full before the next, within a
   * group by the tanks' capacity: [{ simvar, gallons }], every tank.
   */
  function fillTanks(groups, gallons) {
    const out = [];
    let left = gallons;
    for (const group of groups) {
      const capacity = group.reduce((s, t) => s + t.capacity, 0);
      const into = Math.min(left, capacity);
      left -= into;
      for (const t of group) {
        out.push({
          simvar: t.simvar,
          gallons: capacity > 0 ? (into * t.capacity) / capacity : 0,
        });
      }
    }
    return out;
  }

  /** A payload station's name as the sim shows it, from its config's. */
  function stationName(raw) {
    if (
      raw.startsWith("TT:") &&
      typeof Utils !== "undefined" &&
      typeof Utils.Translate === "function"
    ) {
      const t = Utils.Translate(raw);
      if (t && t !== raw) {
        return t;
      }
    }
    const words = raw
      .replace(/^TT:MENU\.PAYLOAD\./i, "")
      .replace(/[._]+/g, " ")
      .trim()
      .toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  /**
   * What kind of seat or hold a name is: pilot, front, rear-left,
   * rear-right, rear, passenger, baggage, or null.
   */
  function kindOf(name) {
    const n = " " + name.toLowerCase().replace(/[._\-:]+/g, " ") + " ";
    if (TANK_NAME.test(n)) {
      return null;
    }
    if (/bag|luggage|cargo|freight|hold|storage|nose cone/.test(n)) {
      return "baggage";
    }
    if (/co ?pilot|first officer|front (right|pass)|right front/.test(n)) {
      return "front";
    }
    if (/pilot|captain/.test(n)) {
      return "pilot";
    }
    const left = /\b(left|l)\b/.test(n);
    const right = /\b(right|r)\b/.test(n);
    if (/rear|row|back|aft|middle|bench/.test(n)) {
      return left ? "rear-left" : right ? "rear-right" : "rear";
    }
    if (/pass|pax|seat|occupant/.test(n)) {
      return "passenger";
    }
    return null;
  }

  /**
   * The row of seats a payload is for, as SkyDemon may plan a row as one:
   * "front" for the pilot and the seat beside, "rear" for the seats behind,
   * else null. A seat of its own isn't one, e.g. "Pilot" or "Row 1 Left".
   */
  function rowOf(name) {
    const n = " " + name.toLowerCase().replace(/[._\-:&+/]+/g, " ") + " ";
    if (
      /fuel|bag|luggage|cargo|freight/.test(n) ||
      /\b(left|l|right|r)\b/.test(n)
    ) {
      return null;
    }
    // The pilot with another: "Pilot & passenger", "Pilot and co-pilot".
    const others = n.replace(/\bpilot\b/, "");
    if (
      (others !== n && /pass|pax|co ?pilot|front/.test(others)) ||
      /\bfront (seats|row|bench|passengers)\b/.test(n)
    ) {
      return "front";
    }
    if (
      /\b(rear|back|aft|middle) (seats|row|bench|passengers)\b/.test(n) ||
      /\brow( \d+)? $|\bbench\b/.test(n)
    ) {
      return "rear";
    }
    return null;
  }

  // The kinds of station each row is split over, one station of each
  // entry: the pilot and the seat beside, else any passenger's; behind,
  // left and right, else two rear ones.
  const ROW_KINDS = {
    front: [["pilot"], ["front", "passenger"]],
    rear: [["rear-left"], ["rear-right"], ["rear"], ["rear"]],
  };

  /**
   * The free stations of a row, one of each of ROW_KINDS: [] if fewer than
   * two, as a row on one station is no row.
   */
  function rowStations(sim, row) {
    const out = [];
    for (const kinds of ROW_KINDS[row]) {
      const s = sim.find(
        (x) =>
          kinds.includes(x.kind) && x.from.length === 0 && !out.includes(x),
      );
      if (s) {
        out.push(s);
      }
    }
    return out.length >= 2 ? out.slice(0, 2) : [];
  }

  // Where each kind goes, best first.
  const KIND_FALLBACK = {
    pilot: ["pilot"],
    front: ["front", "passenger"],
    "rear-left": ["rear-left", "rear", "passenger"],
    "rear-right": ["rear-right", "rear", "passenger"],
    rear: ["rear", "rear-left", "rear-right", "passenger"],
    passenger: ["passenger", "front", "rear", "rear-left", "rear-right"],
    baggage: ["baggage"],
  };

  /**
   * How SkyDemon's fuel and payload go into the aircraft:
   * - fuel: { gallons, capacity, tanks: [{ simvar, gallons }], assumed },
   *   null without fuel planned or tanks, assumed as assumedLitres;
   * - stations: [{ index, name, kg, from: [load names] }];
   * - unplaced: payloads with no station of their kind.
   */
  function loadPlan(route) {
    const loads = route.loads || [];
    const fuelLoads = loads.filter((l) => l.fuel);
    const payloads = loads.filter((l) => !l.fuel);

    let fuel = null;
    if (fuelLoads.length > 0) {
      const amount = fuelLoads.reduce((s, l) => s + l.amount, 0);
      let gallons = amount / LITRES_PER_GALLON;
      if (route.fuelUnit === "kg") {
        const perGallon = SimVar.GetSimVarValue(
          "FUEL WEIGHT PER GALLON",
          "pounds",
        );
        gallons =
          (amount * POUNDS_PER_KG) /
          (perGallon > 0 ? perGallon : DEFAULT_LBS_PER_GALLON);
      }
      const groups = simTanks();
      // No flat(): the sim's engine is ES2017.
      const capacity = groups.reduce(
        (sum, group) => group.reduce((s, t) => s + t.capacity, sum),
        0,
      );
      if (capacity > 0) {
        fuel = {
          gallons,
          capacity,
          tanks: fillTanks(groups, gallons),
          assumed: assumedLitres(route),
        };
      }
    }

    const count = SimVar.GetSimVarValue("PAYLOAD STATION COUNT", "number");
    const sim = [];
    for (let i = 1; i <= count; i++) {
      const raw = simString("PAYLOAD STATION NAME:" + i);
      const name = stationName(raw);
      sim.push({
        index: i,
        name,
        kind: kindOf(raw) || kindOf(name),
        kg: 0,
        from: [],
      });
    }

    const unplaced = [];
    for (const load of payloads) {
      // A row of seats, split evenly over the row's stations.
      const row = rowOf(load.name);
      const seats = row ? rowStations(sim, row) : [];
      if (seats.length > 0) {
        for (const s of seats) {
          s.kg += load.amount / seats.length;
          s.from.push(load.name);
        }
        continue;
      }

      const kind = kindOf(load.name);
      const order = kind ? KIND_FALLBACK[kind] : [];
      // A station of its own first, else one shared.
      let station = null;
      for (const k of order) {
        station = sim.find((s) => s.kind === k && s.from.length === 0);
        if (station) {
          break;
        }
      }
      if (!station) {
        for (const k of order) {
          station = sim.find((s) => s.kind === k);
          if (station) {
            break;
          }
        }
      }
      if (!station) {
        if (load.amount > 0) {
          unplaced.push(load.name);
        }
        continue;
      }
      station.kg += load.amount;
      station.from.push(load.name);
    }

    return {
      fuel,
      stations: sim.filter((s) => s.from.length > 0),
      unplaced,
    };
  }

  /**
   * Whether the fuel is taken as litres for want of the aircraft, which the
   * route only refers to: it may be kg.
   */
  function assumedLitres(route) {
    return !!route.fuelUnitAssumed && route.fuelUnit !== "kg";
  }

  // Said where the fuel unit is a guess.
  const ASSUMED_TEXT =
    "assumed litres: the aircraft is neither in the route nor in SkyDemon's Aircraft folder";

  /** loadPlan, or nothing to load where the aircraft can't tell. */
  function safeLoadPlan(route) {
    try {
      return loadPlan(route);
    } catch (e) {
      console.error("[SkyDemonConnect] fuel and payload: " + e);
      return { fuel: null, stations: [], unplaced: [] };
    }
  }

  function uuid() {
    if (sdk.UUID && typeof sdk.UUID.GenerateUuid === "function") {
      return sdk.UUID.GenerateUuid();
    }
    return "skydemon-connect-" + Date.now() + "-" + Math.random();
  }

  /** Whether a flight runs: the EFB runs in the menus too. */
  function inFlight() {
    if (!sdk.GameStateProvider || !sdk.GameState) {
      return true;
    }
    return sdk.GameStateProvider.get().get() === sdk.GameState.ingame;
  }

  function onGround() {
    return SimVar.GetSimVarValue("SIM ON GROUND", "bool") !== 0;
  }

  /** The sim's UTC, as the rest of the page shows times: 14:32Z. */
  function zuluNow() {
    return zuluText(SimVar.GetSimVarValue("E:ZULU TIME", "seconds"));
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Follows the flight, each tick: where along the route the aircraft is,
   * with what ground speed and fuel, and when its engines started, it left
   * the blocks, took off, landed, stood and stopped its engines. read is
   * SimVar.GetSimVarValue, or one for tests.
   */
  class Tracker {
    constructor(read) {
      this.read = read;
      this.reset();
    }

    /** For a new flight. */
    reset() {
      this.routeId = null;
      // legIndex is the leg flown, by the point it goes to.
      this.legIndex = null;
      this.flow = null;
      // prev is the last tick's { running, onGround }, null before one.
      this.prev = null;
      this.stopSince = null;
      // airborneSince is when the aircraft left the ground last.
      this.airborneSince = null;
      // Times are the sim's UTC in seconds of the day, null until then.
      this.times = {
        engineStart: null,
        offBlocks: null,
        takeoff: null,
        landing: null,
        onBlocks: null,
        engineStop: null,
      };
    }

    /**
     * Looks at the aircraft: returns { live, times }. live is null before
     * the engines run, else { gs, fob, flow, legIndex, at }, at the times
     * and fuel at each point from the leg flown on: { ete, eta, fuel }, the
     * times in seconds, null where not known.
     */
    tick(route) {
      const read = this.read;
      const zulu = read("E:ZULU TIME", "seconds");
      const gs = read("GROUND VELOCITY", "knots");
      const onGround = read("SIM ON GROUND", "bool") !== 0;
      const engines = Math.max(1, read("NUMBER OF ENGINES", "number"));
      let running = false;
      let flow = 0;
      for (let i = 1; i <= engines; i++) {
        running = running || read("ENG COMBUSTION:" + i, "bool") !== 0;
        flow += read("ENG FUEL FLOW GPH:" + i, "gallons per hour");
      }
      this.flow =
        this.flow === null || !running
          ? flow
          : this.flow + FLOW_SMOOTHING * (flow - this.flow);

      const agl = onGround ? 0 : read("PLANE ALT ABOVE GROUND", "feet");
      this.blockTimes(zulu, gs, agl, onGround, running);
      this.prev = { running, onGround };

      if (!running && this.times.takeoff === null) {
        return { live: null, times: this.times };
      }

      const fob = read("FUEL TOTAL QUANTITY", "gallons");
      const live = {
        gs,
        fob,
        flow: this.flow,
        legIndex: null,
        at: [],
      };
      if (route && route.points.length >= 2) {
        this.follow(route);
        live.legIndex = this.legIndex;
        live.at = this.ahead(route, zulu, gs, fob);
      }
      return { live, times: this.times };
    }

    /** Notes the block times as the aircraft changes. */
    blockTimes(zulu, gs, agl, onGround, running) {
      const t = this.times;
      const prev = this.prev;

      if (prev && !prev.running && running && t.engineStart === null) {
        t.engineStart = zulu;
      }
      if (
        onGround &&
        running &&
        gs > MOVING_KT &&
        t.offBlocks === null &&
        t.takeoff === null
      ) {
        t.offBlocks = zulu;
      }

      if (prev && prev.onGround && !onGround) {
        this.airborneSince = zulu;
      }
      if (onGround) {
        this.airborneSince = null;
      } else if (
        this.airborneSince !== null &&
        (gs >= TAKEOFF_KT || agl >= TAKEOFF_AGL_FT)
      ) {
        if (t.takeoff === null) {
          t.takeoff = this.airborneSince;
        }
        // A touch and go, a bounce: the landing is the next one.
        t.landing = null;
        t.onBlocks = null;
        t.engineStop = null;
      }
      if (prev && !prev.onGround && onGround && t.takeoff !== null) {
        t.landing = zulu;
      }

      if (t.landing !== null && onGround) {
        if (gs < STANDING_KT) {
          if (this.stopSince === null) {
            this.stopSince = zulu;
          }
          if (
            t.onBlocks === null &&
            secondsBetween(this.stopSince, zulu) >= STAND_S
          ) {
            t.onBlocks = this.stopSince;
          }
        } else {
          // Only a stop for taxiing.
          this.stopSince = null;
          t.onBlocks = null;
        }
        if (prev && prev.running && !running) {
          t.engineStop = zulu;
        } else if (running) {
          t.engineStop = null;
        }
      }
    }

    /**
     * Finds the leg flown: the nearest one from the last on, and the next
     * once past its end. A route new to it starts at its nearest leg.
     */
    follow(route) {
      if (this.routeId !== route.id) {
        this.routeId = route.id;
        this.legIndex = null;
      }

      const ac = {
        lat: this.read("PLANE LATITUDE", "degrees"),
        lon: this.read("PLANE LONGITUDE", "degrees"),
      };
      const n = route.points.length - 1;
      const from = this.legIndex === null ? 1 : this.legIndex;
      let best = from;
      let bestNm = Infinity;
      for (let i = from; i <= n; i++) {
        const nm = toLeg(ac, route.points[i - 1], route.points[i]).nm;
        if (nm < bestNm - 1e-9) {
          best = i;
          bestNm = nm;
        }
      }
      if (
        best < n &&
        toLeg(ac, route.points[best - 1], route.points[best]).along >= 1
      ) {
        best++;
      }
      this.legIndex = best;
    }

    /** The times and fuel at each point from the leg flown on. */
    ahead(route, zulu, gs, fob) {
      const at = route.points.map(() => null);
      const ac = {
        lat: this.read("PLANE LATITUDE", "degrees"),
        lon: this.read("PLANE LONGITUDE", "degrees"),
      };
      let nm = 0;
      for (let i = this.legIndex; i < route.points.length; i++) {
        nm +=
          i === this.legIndex
            ? rhumbLine(ac, route.points[i]).nm
            : rhumbLine(route.points[i - 1], route.points[i]).nm;
        if (gs < MIN_LIVE_KT) {
          at[i] = { ete: null, eta: null, fuel: null };
          continue;
        }
        const ete = (nm / gs) * 3600;
        at[i] = {
          ete,
          eta: (zulu + ete) % SECONDS_PER_DAY,
          fuel: this.flow > 0 ? fob - (this.flow * ete) / 3600 : null,
        };
      }
      return at;
    }
  }

  /**
   * Where a position is to a leg from a to b, flat over the leg's length:
   * { nm, along }, its distance to the leg and how far along it, 0 at a,
   * 1 at b.
   */
  function toLeg(p, a, b) {
    const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
    const bx = (b.lon - a.lon) * k;
    const by = b.lat - a.lat;
    const px = (p.lon - a.lon) * k;
    const py = p.lat - a.lat;
    const len2 = bx * bx + by * by;
    const along = len2 > 0 ? (px * bx + py * by) / len2 : 1;
    const t = Math.max(0, Math.min(1, along));
    const dx = px - t * bx;
    const dy = py - t * by;
    return { nm: Math.sqrt(dx * dx + dy * dy) * 60, along };
  }

  /** How far the aircraft is from the start of a route, in meters. */
  function distanceFromStart(route) {
    const start = route.points[0];
    return distanceM(
      SimVar.GetSimVarValue("PLANE LATITUDE", "degrees"),
      SimVar.GetSimVarValue("PLANE LONGITUDE", "degrees"),
      start.lat,
      start.lon,
    );
  }

  /** Whether the aircraft is on the ground near the start of a route. */
  function atStart(route) {
    return onGround() && distanceFromStart(route) <= NEAR_START_M;
  }

  /** Seconds from one UTC time of day to another, over midnight too. */
  function secondsBetween(from, to) {
    return (to - from + SECONDS_PER_DAY) % SECONDS_PER_DAY;
  }

  /**
   * Asks SkyDemonConnect for routes, sends them to the avionics and loads
   * their fuel and payload. What it knows is for the app's page.
   */
  class Sender {
    constructor(bus, notifications) {
      this.facLoader = new sdk.FacilityLoader(
        sdk.FacilityRepository.getRepository(bus),
      );
      this.notifications = notifications || null;
      // status says what happened to the route in the avionics.
      this.status = sdk.Subject.create("Waiting for the flight to start");
      this.canSend = sdk.Subject.create(false);
      // sent: whether the newest route went to the avionics.
      this.sent = sdk.Subject.create(false);
      // details: the newest route as the page shows it, null without.
      this.details = sdk.Subject.create(null);
      this.canLoad = sdk.Subject.create(false);
      this.loadStatus = sdk.Subject.create("");
      // canFile: a route to open VATSIM's form with; fileStatus says what
      // happened when it was opened with the route of fileId.
      this.canFile = sdk.Subject.create(false);
      this.fileStatus = sdk.Subject.create("");
      this.fileId = null;
      // live and times: the tracker's, live null when there is nothing.
      this.tracker = new Tracker((name, unit) =>
        SimVar.GetSimVarValue(name, unit),
      );
      this.live = sdk.Subject.create(null);
      this.times = sdk.Subject.create(this.tracker.times);
      this.tracking = false;
      this.timesShown = "";
      // route is the newest route, lastId the one last sent or offered.
      this.route = null;
      this.lastId = null;
      // sentId is the route last sent to the avionics.
      this.sentId = null;
      // resendId is the route sent by itself with positions for navaids
      // and waypoints not found, sent once more when they are.
      this.resendId = null;
      // first: no route seen yet. A route saved before the flight is
      // often an old one, for another airport: only sent near its start.
      this.first = true;
      this.g1000 = false;
      this.failing = false;
      // settleUntil: after SkyDemonConnect was back, a G1000 plugin asks
      // again only within its RETRY_MS; until then no route goes out by
      // itself, so as not to send one the G1000 is about to load.
      this.settleUntil = 0;
      this.warned = false;
      // offered is the permanent notification of a route to send.
      this.offered = null;
      // said is what the page says of the newest route.
      this.said = "";
      // away: no flight runs, or it has only just started.
      this.away = true;
      // facs are the sim's facilities at the newest route's points, by
      // its ID, looked up again from retryAt on if not 0, waitMs after
      // the failure before.
      this.facs = { id: null, found: null, retryAt: 0, waitMs: 0 };
      // shown is the answer the details are of, shownLoads its loads.
      // showAgainAt, if not 0, is when the same answer is shown again, as
      // its lookup failed.
      this.shown = "";
      this.showAgainAt = 0;
      this.shownLoads = "[]";
      // sends and loads run one after the other.
      this.queue = Promise.resolve();
    }

    start() {
      this.poll();
      this.tick();
    }

    /** The tracker, each second of a flight; each flight starts over. */
    tick() {
      try {
        if (!inFlight()) {
          this.tracking = false;
        } else {
          if (!this.tracking) {
            this.tracking = true;
            this.tracker.reset();
          }
          const t = this.tracker.tick(this.route);
          this.live.set(t.live);
          // A copy when they changed, so that a change is one.
          const times = JSON.stringify(t.times);
          if (times !== this.timesShown) {
            this.timesShown = times;
            this.times.set(Object.assign({}, t.times));
          }
        }
      } catch (e) {
        console.error("[SkyDemonConnect] live log: " + e);
      }
      setTimeout(() => this.tick(), TICK_MS);
    }

    async poll() {
      let next = POLL_MS;

      if (!inFlight()) {
        if (!this.away) {
          this.away = true;
          this.withdraw();
          this.canSend.set(false);
          this.canLoad.set(false);
          this.canFile.set(false);
          this.status.set("Waiting for the flight to start");
        }
        setTimeout(() => this.poll(), next);
        return;
      }
      if (this.away) {
        // A new flight: its first route is one saved before it.
        this.away = false;
        this.first = true;
        this.lastId = null;
        this.sentId = null;
        this.resendId = null;
        this.said = "";
        // Its aircraft may be another, with other tanks and stations.
        this.shown = null;
        this.loadStatus.set("");
        await sleep(AFTER_START_MS);
        if (!inFlight()) {
          setTimeout(() => this.poll(), next);
          return;
        }
      }

      try {
        const resp = await fetch(ROUTE_URL, { cache: "no-store" });
        if (resp.status !== 404 && !resp.ok) {
          throw new Error("HTTP " + resp.status);
        }

        if (this.failing) {
          this.failing = false;
          this.settleUntil = Date.now() + RETRY_MS + POLL_MS;
          console.log("[SkyDemonConnect] connected");
        }

        const installed = resp.headers.get(PLUGIN_HEADER);
        if (installed && installed !== PLUGIN_ID && !this.warned) {
          this.warned = true;
          this.notify(
            "SkyDemonConnect was updated: restart MSFS to update its EFB app as well",
            "warning",
          );
        }

        // 404: no route saved yet.
        const route = resp.ok ? await resp.json() : null;
        const g1000 = resp.headers.get(G1000_HEADER) === "1";
        const settling = !g1000 && Date.now() < this.settleUntil;
        const first = this.first;
        if (!settling) {
          this.first = false;
        }
        this.update(route, g1000, first, settling);
      } catch (e) {
        next = RETRY_MS;
        if (!this.failing) {
          this.failing = true;
          this.route = null;
          this.canSend.set(false);
          this.canLoad.set(false);
          this.canFile.set(false);
          this.status.set("SkyDemonConnect isn't running");
          console.log(
            "[SkyDemonConnect] no route from " + ROUTE_URL + ": " + e,
          );
        }
      }

      setTimeout(() => this.poll(), next);
    }

    /**
     * Takes in the answer to a poll: route null without one. While settling
     * a new route is shown, not yet offered.
     */
    update(route, g1000, first, settling) {
      this.route = route;
      this.show(route);
      this.canLoad.set(!!route && (route.loads || []).length > 0 && onGround());
      this.canFile.set(!!route);
      // What VATSIM's form did is of the route it opened with.
      const fileId = route ? route.id : null;
      if (fileId !== this.fileId) {
        this.fileId = fileId;
        this.fileStatus.set("");
      }

      if (g1000) {
        // The G1000 loads this route, and the ones after it.
        if (!this.g1000) {
          this.g1000 = true;
          console.log("[SkyDemonConnect] the G1000 loads the routes");
        }
        this.lastId = route ? route.id : this.lastId;
        this.withdraw();
        this.canSend.set(false);
        this.sent.set(false);
        this.status.set("The G1000 loads SkyDemon's routes in this aircraft");
        return;
      }
      this.g1000 = false;

      if (!route) {
        this.canSend.set(false);
        this.sent.set(false);
        this.status.set("No route saved in SkyDemon yet");
        return;
      }

      this.canSend.set(true);
      this.sent.set(route.id === this.sentId);
      if (route.id === this.lastId) {
        // Again, e.g. after SkyDemonConnect was back, or the G1000 gone.
        this.status.set(this.said || "Not sent to the avionics yet");
        return;
      }
      if (settling) {
        this.withdraw();
        this.status.set("Waiting to see whether a G1000 loads the route");
        return;
      }
      this.lastId = route.id;
      this.offer(route, first);
    }

    /** Shows a route on the page when it changed, also its loads. */
    show(route) {
      const key = route ? JSON.stringify(route) : "";
      const again = this.showAgainAt > 0 && Date.now() >= this.showAgainAt;
      if (key === this.shown && !again) {
        return;
      }
      this.shown = key;
      this.showAgainAt = 0;
      if (!route) {
        this.details.set(null);
        return;
      }

      // What was loaded no longer is what is planned.
      const loads = JSON.stringify(route.loads || []);
      if (loads !== this.shownLoads) {
        this.shownLoads = loads;
        this.loadStatus.set("");
      }

      this.facilitiesFor(route)
        .then(({ facs, failed }) => {
          // Not when a newer answer came meanwhile.
          if (this.shown === key) {
            this.details.set({
              route,
              legs: legsOf(route, facs),
              plan: safeLoadPlan(route),
            });
            if (failed) {
              this.showAgainAt = this.retryAt();
            }
          }
        })
        .catch((e) => {
          if (this.shown === key) {
            this.showAgainAt = this.retryAt();
          }
          console.error("[SkyDemonConnect] route not shown: " + e);
          // Shown again with the next answer, as the lookup is tried again.
          if (this.shown === key) {
            this.shown = null;
          }
        });
    }

    /**
     * The sim's facilities of a route, looked up once per route: see
     * facilitiesOf.
     */
    facilitiesFor(route, fresh) {
      const facs = this.facs;
      const same = facs.id === route.id;
      const again =
        same && facs.retryAt > 0 && (fresh || Date.now() >= facs.retryAt);
      if (!same || again) {
        // A failed lookup is tried again from its retryAt on, or right
        // away when fresh, as for a send: one that failed for an airport
        // fails, one that failed for a navaid or waypoint has user
        // waypoints there meanwhile.
        const tried = {
          id: route.id,
          found: facilitiesOf(this.facLoader, route),
          retryAt: 0,
          waitMs: same ? facs.waitMs : 0,
        };
        this.facs = tried;
        const later = () => {
          tried.waitMs =
            tried.waitMs > 0
              ? Math.min(tried.waitMs * 2, LOOKUP_RETRY_MAX_MS)
              : LOOKUP_RETRY_MS;
          tried.retryAt = Date.now() + tried.waitMs;
        };
        tried.found.then(
          (r) => (r.failed ? later() : this.resend(route)),
          later,
        );
      }
      return this.facs.found;
    }

    /**
     * Sends route once more when it was sent by itself with positions for
     * the navaids and waypoints not found, now found, if it is still the
     * newest and the aircraft still at its start: see offer.
     */
    resend(route) {
      if (this.resendId !== route.id) {
        return;
      }
      this.resendId = null;
      if (
        this.route &&
        this.route.id === route.id &&
        !this.g1000 &&
        atStart(route)
      ) {
        console.log(
          "[SkyDemonConnect] " + route.name + " sent again with its navaids",
        );
        this.send(route, true);
      }
    }

    /** When the newest route's failed lookup is tried again. */
    retryAt() {
      return this.facs.retryAt || Date.now() + LOOKUP_RETRY_MS;
    }

    /**
     * Sends a new route near its start on the ground. Elsewhere it waits
     * for Send, and says so, unless the route is the one found at the
     * start of the flight.
     */
    offer(route, first) {
      this.withdraw();

      const fromStart = distanceFromStart(route);

      if (atStart(route)) {
        this.send(route, true);
        return;
      }

      if (first) {
        this.say(
          "Not sent: it starts " +
            Math.round(fromStart / METERS_PER_NM) +
            " NM away. Tap Send to avionics to send it anyway",
        );
        return;
      }

      this.say(
        "New route, not sent yet: tap Send to avionics to replace the flight plan",
      );
      this.offered = this.notify(
        "New SkyDemon route " +
          route.name +
          ": open SkyDemonConnect and tap Send to avionics to load it",
        "info",
        "SkyDemon route",
      );
    }

    /** Sends the newest route, as the page's Send button does. */
    sendNewest() {
      if (this.route && !this.g1000) {
        this.withdraw();
        // A send of the pilot's needs none by itself after it.
        this.resendId = null;
        this.send(this.route);
      }
    }

    /** Sends a route; auto: by itself, at its start. */
    send(route, auto) {
      this.queue = this.queue.then(() => this.sendNow(route, !!auto));
      return this.queue;
    }

    async sendNow(route, auto) {
      try {
        if (!sdk.FlightPlanRouteManager) {
          throw new Error("this sim's EFB can't send routes");
        }
        const { facs, failed } = await this.facilitiesFor(route, true);
        const manager = await sdk.FlightPlanRouteManager.getManager();
        await manager.sendRouteToAvionics(avionicsRoute(route, facs));
        this.sentId = route.id;
        this.resendId = auto && failed ? route.id : null;
        const newest = this.route && this.route.id === route.id;
        if (newest) {
          this.sent.set(true);
          // Positions for the navaids and waypoints not found: Send
          // again looks them up again.
          this.say(
            "Sent to the avionics at " +
              zuluNow() +
              (failed ? ", some points as positions" : ""),
          );
        }
        this.notify(route.name + " sent to the avionics", "success");
      } catch (e) {
        if (this.route && this.route.id === route.id) {
          this.say("Not sent: " + e);
        }
        this.notify(route.name + " not sent: " + e, "error");
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
    }

    /**
     * Asks SkyDemonConnect to open VATSIM's flight plan form, filled in
     * with the newest route, in the PC's browser: VATSIM has no way to
     * file from here, the pilot logs in there and files.
     */
    async fileOnVatsim() {
      // A result for a route since replaced isn't this one's.
      const id = this.fileId;
      const say = (text) => {
        if (this.fileId === id) {
          this.fileStatus.set(text);
        }
      };
      try {
        const resp = await fetch(VATSIM_URL, {
          method: "POST",
          headers: { [FILE_HEADER]: "1" },
          cache: "no-store",
        });
        if (resp.status === 429) {
          // Being opened, or just opened, by a tap before or the tray.
          const being = (await resp.text()).trim() === "being opened";
          say(
            being
              ? "Being opened in the PC's browser"
              : "Opened a moment ago on the PC; if it didn't come up, try" +
                  " again in a few seconds",
          );
          return;
        }
        if (!resp.ok) {
          // SkyDemonConnect says why, e.g. "no route saved yet".
          const why = (await resp.text()).trim();
          throw new Error(why || "HTTP " + resp.status);
        }
        say(
          "Opened in the PC's browser at " +
            clock(new Date()) +
            ": log in there, check the plan and file it",
        );
      } catch (e) {
        say("Not opened: " + ((e && e.message) || e));
      }
    }

    /** Loads the newest route's fuel and payload, as Load does. */
    loadNewest() {
      const route = this.route;
      if (!route) {
        return this.queue;
      }
      this.queue = this.queue.then(() => this.loadNow(route));
      return this.queue;
    }

    async loadNow(route) {
      if (!onGround()) {
        this.loadStatus.set(
          "Fuel and payload can only be loaded on the ground",
        );
        return;
      }

      try {
        const plan = loadPlan(route);
        if (!plan.fuel && plan.stations.length === 0) {
          this.loadStatus.set(
            "This aircraft has no tanks or seats to load SkyDemon's into",
          );
          return;
        }

        if (plan.fuel) {
          for (const t of plan.fuel.tanks) {
            SimVar.SetSimVarValue(t.simvar, "gallons", t.gallons);
          }
        }
        for (const s of plan.stations) {
          SimVar.SetSimVarValue(
            "PAYLOAD STATION WEIGHT:" + s.index,
            "pounds",
            s.kg * POUNDS_PER_KG,
          );
        }

        await sleep(VERIFY_MS);
        const loaded = loadedText(plan);
        this.loadStatus.set(loaded.text);
        this.notify(
          loaded.ok
            ? "Fuel and payload of " + route.name + " loaded"
            : "Fuel and payload of " + route.name + " only partly loaded",
          loaded.ok ? "success" : "warning",
        );
      } catch (e) {
        this.loadStatus.set("Not loaded: " + e);
        this.notify("Fuel and payload not loaded: " + e, "error");
      }
    }

    /** Says what happened to the newest route. */
    say(text) {
      this.said = text;
      this.status.set(text);
    }

    /**
     * Shows a notification, permanent with a title, and returns it: null
     * without the EFB's notifications.
     */
    notify(text, style, title) {
      (style === "error" || style === "warning" ? console.error : console.log)(
        "[SkyDemonConnect] " + text,
      );
      if (!this.notifications) {
        return null;
      }

      const n = {
        uuid: uuid(),
        type: title ? "permanent" : "temporary",
        createdAt: new Date(),
        delayMs: NOTIFY_MS,
        description: text,
        style,
        icon: BASE_URL + "/icon.svg",
        hide: sdk.Subject.create(false),
      };
      if (title) {
        n.title = title;
        n.viewed = sdk.Subject.create(false);
      }

      try {
        this.notifications.addNotification(n);
      } catch (e) {
        console.error("[SkyDemonConnect] notification: " + e);
        return null;
      }
      return n;
    }

    /** Takes back the notification of a route no longer to be sent. */
    withdraw() {
      const n = this.offered;
      this.offered = null;
      if (n && this.notifications) {
        try {
          this.notifications.deletePermanentNotification(n);
        } catch (e) {
          console.error("[SkyDemonConnect] notification: " + e);
        }
      }
    }
  }

  /**
   * What loading did, read back from the aircraft: { text, ok }. Some
   * aircraft keep their own fuel or payload and take none.
   */
  function loadedText(plan) {
    const out = [];
    let ok = true;

    if (plan.fuel) {
      let held = 0;
      let set = 0;
      for (const t of plan.fuel.tanks) {
        held += SimVar.GetSimVarValue(t.simvar, "gallons");
        set += t.gallons;
      }
      if (Math.abs(held - set) > FUEL_TOLERANCE_GAL) {
        ok = false;
        out.push(
          "the aircraft holds " +
            held.toFixed(1) +
            " gal of fuel, not the " +
            set.toFixed(1) +
            " set: it may manage its fuel itself",
        );
      } else if (plan.fuel.gallons > plan.fuel.capacity + FUEL_TOLERANCE_GAL) {
        ok = false;
        out.push(
          "fuel " +
            set.toFixed(1) +
            " gal, all its tanks hold, not the " +
            plan.fuel.gallons.toFixed(1) +
            " planned",
        );
      } else {
        out.push("fuel " + set.toFixed(1) + " gal");
      }
      if (plan.fuel.assumed) {
        out.push("fuel " + ASSUMED_TEXT);
      }
    }

    const missed = plan.stations.filter(
      (s) =>
        Math.abs(
          SimVar.GetSimVarValue("PAYLOAD STATION WEIGHT:" + s.index, "pounds") -
            s.kg * POUNDS_PER_KG,
        ) > PAYLOAD_TOLERANCE_LBS,
    );
    if (missed.length > 0 || plan.unplaced.length > 0) {
      ok = false;
    }
    if (plan.stations.length > 0) {
      out.push(
        missed.length === 0
          ? "payload on " + plan.stations.length + " stations"
          : "payload not taken by " + missed.map((s) => s.name).join(", "),
      );
    }
    if (plan.unplaced.length > 0) {
      out.push("no seat for " + plan.unplaced.join(", "));
    }

    return {
      text: "Loaded at " + zuluNow() + ": " + out.join("; "),
      ok,
    };
  }

  /** 4300 as 4,300: the sim's browser engine may know no locales. */
  function thousands(v) {
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  /** A weight or volume as SkyDemon shows it: whole, else to a tenth. */
  function amountText(v) {
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
  }

  /** A duration in seconds as 1:05, hours and minutes. */
  function duration(sec) {
    const min = Math.round(sec / 60);
    return Math.floor(min / 60) + ":" + String(min % 60).padStart(2, "0");
  }

  /** A UTC time of day in seconds as 14:32Z. */
  function zuluText(sec) {
    const min = Math.floor(sec / 60) % (SECONDS_PER_DAY / 60);
    return (
      String(Math.floor(min / 60)).padStart(2, "0") +
      ":" +
      String(min % 60).padStart(2, "0") +
      "Z"
    );
  }

  /** A fuel burn per hour, in the route's fuel unit. */
  function burnText(burn, unit) {
    return unit === "kg"
      ? burn.toFixed(1) + " kg/h"
      : burn.toFixed(1) +
          " L/h (" +
          (burn / LITRES_PER_GALLON).toFixed(1) +
          " gal/h)";
  }

  /** The aircraft's performance planned with, as lines of HTML: "" without. */
  function profileHtml(route) {
    const p = route.performance;
    if (!p) {
      return "";
    }
    const unit = route.fuelUnit;
    const lines = [];

    const level = plannedLevel(route);
    const cruise = cruiseAt(p, level);
    if (cruise && cruise.kt > 0) {
      lines.push(
        "Cruise " +
          escapeHtml(p.cruise || "") +
          ": " +
          Math.round(cruise.kt) +
          (p.trueAirspeed ? " kt TAS" : " KIAS") +
          (cruise.burn > 0 ? ", " + burnText(cruise.burn, unit) : "") +
          (level > 0 ? " at " + thousands(level) + " ft" : ""),
      );
    }
    if (p.climbFpm > 0) {
      lines.push(
        "Climb " +
          Math.round(p.climbFpm) +
          " fpm" +
          (p.climbFpmCeiling > 0 && p.ceilingFt > 0
            ? " (" +
              Math.round(p.climbFpmCeiling) +
              " fpm at " +
              thousands(p.ceilingFt) +
              " ft)"
            : "") +
          (p.climbKias > 0 ? " at " + Math.round(p.climbKias) + " KIAS" : "") +
          (p.climbBurn > 0 ? ", " + burnText(p.climbBurn, unit) : ""),
      );
    }
    if (p.descentFpm > 0) {
      lines.push(
        "Descent " +
          Math.round(p.descentFpm) +
          " fpm" +
          (p.descentKias > 0
            ? " at " + Math.round(p.descentKias) + " KIAS"
            : "") +
          (p.descentBurn > 0 ? ", " + burnText(p.descentBurn, unit) : ""),
      );
    }

    return lines.map((l) => '<div class="sdc-dim">' + l + "</div>").join("");
  }

  /** The route's part of the page, as HTML, with the live log in flight. */
  function routeHtml(d, live) {
    const r = d.route;
    const a = r.aircraft || {};
    const about = [
      [a.name, a.registration].filter(Boolean).join(" "),
      r.vfr ? "VFR" : "IFR",
    ].filter(Boolean);
    const flying = !!(live && live.legIndex !== null);
    const empty = "<td></td>";

    let rows =
      '<tr><td class="sdc-to">' +
      escapeHtml(d.legs.from) +
      "</td>" +
      empty.repeat(7) +
      "</tr>";
    d.legs.legs.forEach((leg, n) => {
      const i = n + 1;
      const passed = flying && i < live.legIndex;
      const at = flying ? live.at[i] : null;
      rows +=
        "<tr" +
        (passed ? ' class="sdc-passed"' : "") +
        '><td class="sdc-to">' +
        escapeHtml(leg.to) +
        "</td><td>" +
        (leg.levelFt > 0 ? thousands(leg.levelFt) + " ft" : "") +
        "</td><td>" +
        String(leg.track.deg).padStart(3, "0") +
        (leg.track.mag ? "°" : "°T") +
        "</td><td>" +
        leg.nm.toFixed(0) +
        " NM</td><td>" +
        (leg.kt > 0 ? Math.round(leg.kt) + " kt" : "") +
        "</td><td>" +
        (at && at.ete !== null ? duration(at.ete) : "") +
        "</td><td>" +
        (at && at.eta !== null ? zuluText(at.eta) : "") +
        "</td><td>" +
        (at && at.fuel !== null ? at.fuel.toFixed(1) + " gal" : "") +
        "</td></tr>";
    });

    return (
      '<div class="sdc-title">' +
      escapeHtml(r.name) +
      "</div>" +
      '<div class="sdc-dim">' +
      escapeHtml(about.join(" · ")) +
      "</div>" +
      profileHtml(r) +
      '<table class="sdc-legs"><tr class="sdc-dim"><td></td><td>Altitude</td>' +
      "<td>Track</td><td>Distance</td><td>" +
      (r.performance && !r.performance.trueAirspeed ? "IAS" : "TAS") +
      "</td><td>ETE</td><td>ETA</td><td>Fuel</td></tr>" +
      rows +
      '<tr class="sdc-total"><td></td><td></td><td></td><td>' +
      d.legs.nm.toFixed(0) +
      " NM</td>" +
      empty.repeat(4) +
      "</tr></table>"
    );
  }

  /** What the aircraft does now, as HTML: "" before its engines run. */
  function liveHtml(live) {
    if (!live) {
      return "";
    }
    const parts = [
      "GS " + Math.round(live.gs) + " kt",
      "fuel " +
        live.fob.toFixed(1) +
        " gal (" +
        Math.round(live.fob * LITRES_PER_GALLON) +
        " L) on board",
    ];
    if (live.flow > 0) {
      parts.push(
        live.flow.toFixed(1) +
          " gal/h (" +
          (live.flow * LITRES_PER_GALLON).toFixed(1) +
          " L/h)",
      );
    }
    return parts.join(" · ");
  }

  const TIME_NAMES = [
    ["engineStart", "Engine start"],
    ["offBlocks", "Off blocks"],
    ["takeoff", "Takeoff"],
    ["landing", "Landing"],
    ["onBlocks", "On blocks"],
    ["engineStop", "Engine stop"],
  ];

  /** The block times, as HTML: "" before any. */
  function timesHtml(t) {
    if (!TIME_NAMES.some(([k]) => t[k] !== null)) {
      return "";
    }
    const cell = (v) => "<td>" + (v === null ? "-" : zuluText(v)) + "</td>";
    const span = (from, to) =>
      "<td>" +
      (from !== null && to !== null
        ? duration(secondsBetween(from, to))
        : "-") +
      "</td>";
    return (
      '<table class="sdc-times"><tr class="sdc-dim">' +
      TIME_NAMES.map(([, name]) => "<td>" + name + "</td>").join("") +
      "<td>Flight</td><td>Block</td></tr><tr>" +
      TIME_NAMES.map(([k]) => cell(t[k])).join("") +
      span(t.takeoff, t.landing) +
      span(t.offBlocks, t.onBlocks) +
      "</tr></table>"
    );
  }

  /** The fuel and payload part of the page, as HTML: "" without any. */
  function loadsHtml(d) {
    const r = d.route;
    const loads = r.loads || [];
    if (loads.length === 0) {
      return "";
    }

    const fuel = loads.filter((l) => l.fuel);
    const plan = d.plan;
    let rows = "";
    if (fuel.length > 0) {
      const amount = fuel.reduce((s, l) => s + l.amount, 0);
      const planned =
        r.fuelUnit === "kg"
          ? amountText(amount) + " kg"
          : amountText(amount) +
            " L (" +
            (amount / LITRES_PER_GALLON).toFixed(1) +
            " gal" +
            (assumedLitres(r) ? ", " + ASSUMED_TEXT : "") +
            ")";
      rows +=
        "<tr><td>Fuel</td><td>" +
        planned +
        '</td><td class="sdc-dim">' +
        (plan.fuel
          ? "into " +
            plan.fuel.tanks.filter((t) => t.gallons > 0).length +
            " of " +
            plan.fuel.tanks.length +
            (plan.fuel.tanks.length === 1 ? " tank" : " tanks")
          : "no tanks found") +
        "</td></tr>";
      // At the cruise burn, without what taxiing takes.
      const cruise = cruiseAt(r.performance, plannedLevel(r));
      const taxi = (r.performance && r.performance.taxiFuel) || 0;
      if (cruise && cruise.burn > 0 && amount > taxi) {
        rows +=
          "<tr><td>Endurance</td><td>" +
          duration(((amount - taxi) / cruise.burn) * 3600) +
          ' h</td><td class="sdc-dim">at ' +
          burnText(cruise.burn, r.fuelUnit) +
          (taxi > 0
            ? ", after " + amountText(taxi) + " " + r.fuelUnit + " taxi fuel"
            : "") +
          "</td></tr>";
      }
    }
    for (const l of loads.filter((x) => !x.fuel)) {
      const stations = plan.stations.filter((s) => s.from.includes(l.name));
      rows +=
        "<tr><td>" +
        escapeHtml(l.name) +
        "</td><td>" +
        amountText(l.amount) +
        ' kg</td><td class="sdc-dim">' +
        (stations.length > 0
          ? "→ " + stations.map((s) => escapeHtml(s.name)).join(", ")
          : "no such seat") +
        "</td></tr>";
    }

    return (
      '<div class="sdc-head">Fuel and payload</div>' +
      '<table class="sdc-loads">' +
      rows +
      "</table>"
    );
  }

  const STYLE =
    ".skydemon-connect { display: flex; flex-direction: column; gap: 20px;" +
    " padding: 32px 40px; color: white; font-size: 24px; overflow-y: auto;" +
    " height: 100%; box-sizing: border-box; }" +
    ".skydemon-connect .sdc-title { font-size: 34px; }" +
    ".skydemon-connect .sdc-head { font-size: 28px; margin-top: 8px; }" +
    ".skydemon-connect .sdc-dim { color: #a0a8b8; }" +
    ".skydemon-connect .sdc-card { display: flex; align-items: center;" +
    " gap: 24px; padding: 16px 20px; border-radius: 10px;" +
    " background: rgba(255, 255, 255, 0.08); }" +
    ".skydemon-connect .sdc-dot { width: 18px; height: 18px; flex: none;" +
    " border-radius: 50%; background: #808898; }" +
    ".skydemon-connect .sdc-dot.sent { background: #30c060; }" +
    ".skydemon-connect .sdc-grow { flex: 1; }" +
    ".skydemon-connect .sdc-button { padding: 10px 28px; border-radius: 8px;" +
    " background: #00a0e0; color: white; white-space: nowrap; }" +
    ".skydemon-connect table { border-collapse: collapse; }" +
    ".skydemon-connect td { padding: 4px 24px 4px 0; }" +
    ".skydemon-connect .sdc-legs td:not(:first-child) { text-align: right; }" +
    ".skydemon-connect .sdc-to { font-weight: bold; }" +
    ".skydemon-connect .sdc-total td { border-top: 1px solid #a0a8b8; }" +
    ".skydemon-connect .sdc-passed { color: #6a7282; }" +
    ".skydemon-connect .sdc-times td { padding-right: 20px; }";

  /** The app's page: the route, its state in the avionics, its loads. */
  class SkyDemonConnectView extends sdk.DisplayComponent {
    constructor(props) {
      super(props);
      this.refs = {
        dot: sdk.FSComponent.createRef(),
        send: sdk.FSComponent.createRef(),
        route: sdk.FSComponent.createRef(),
        loads: sdk.FSComponent.createRef(),
        load: sdk.FSComponent.createRef(),
        loadCard: sdk.FSComponent.createRef(),
        file: sdk.FSComponent.createRef(),
        fileCard: sdk.FSComponent.createRef(),
        live: sdk.FSComponent.createRef(),
        times: sdk.FSComponent.createRef(),
      };
      this.subs = [];
    }

    render() {
      const F = sdk.FSComponent;
      const sender = this.props.sender;
      return F.buildComponent(
        "div",
        { class: "skydemon-connect" },
        F.buildComponent("style", null, STYLE),
        F.buildComponent("div", { ref: this.refs.route }, "No route yet"),
        F.buildComponent("div", { ref: this.refs.live, class: "sdc-card" }),
        F.buildComponent("div", { ref: this.refs.times }),
        F.buildComponent(
          "div",
          { class: "sdc-card" },
          F.buildComponent("div", { ref: this.refs.dot, class: "sdc-dot" }),
          F.buildComponent("div", { class: "sdc-grow" }, sender.status),
          F.buildComponent(
            "div",
            { ref: this.refs.send, class: "sdc-button" },
            "Send to avionics",
          ),
        ),
        F.buildComponent("div", { ref: this.refs.loads }),
        F.buildComponent(
          "div",
          { ref: this.refs.loadCard, class: "sdc-card" },
          F.buildComponent("div", { class: "sdc-grow" }, sender.loadStatus),
          F.buildComponent(
            "div",
            { ref: this.refs.load, class: "sdc-button" },
            "Load fuel and payload",
          ),
        ),
        F.buildComponent(
          "div",
          { ref: this.refs.fileCard, class: "sdc-card" },
          F.buildComponent(
            "div",
            { class: "sdc-grow" },
            F.buildComponent(
              "div",
              null,
              "Opens VATSIM's flight plan form, filled in with the route," +
                " in the browser on the PC, not here: in VR, take the" +
                " headset off to file it there.",
            ),
            F.buildComponent("div", { class: "sdc-dim" }, sender.fileStatus),
          ),
          F.buildComponent(
            "div",
            { ref: this.refs.file, class: "sdc-button" },
            "File on VATSIM",
          ),
        ),
      );
    }

    onAfterRender(node) {
      super.onAfterRender(node);

      const sender = this.props.sender;
      const r = this.refs;
      r.send.instance.addEventListener("click", () => sender.sendNewest());
      r.load.instance.addEventListener("click", () => sender.loadNewest());
      r.file.instance.addEventListener("click", () => sender.fileOnVatsim());

      const shown = (el, yes) => {
        el.style.display = yes ? "" : "none";
      };
      this.subs.push(
        sender.canSend.sub((can) => shown(r.send.instance, can), true),
        sender.sent.sub((sent) => {
          r.dot.instance.classList.toggle("sent", sent);
          r.send.instance.textContent = sent
            ? "Send again"
            : "Send to avionics";
        }, true),
        sender.canLoad.sub((can) => shown(r.load.instance, can), true),
        sender.canFile.sub(() => this.showFileCard(), true),
        sender.fileStatus.sub(() => this.showFileCard(), true),
        sender.loadStatus.sub(() => this.showLoadCard(), true),
        sender.canLoad.sub(() => this.showLoadCard(), true),
        sender.details.sub((d) => {
          r.route.instance.innerHTML = d
            ? routeHtml(d, sender.live.get())
            : "No route yet";
          r.loads.instance.innerHTML = d ? loadsHtml(d) : "";
        }, true),
        sender.live.sub((live) => {
          const d = sender.details.get();
          if (d) {
            r.route.instance.innerHTML = routeHtml(d, live);
          }
          const text = liveHtml(live);
          r.live.instance.textContent = text;
          shown(r.live.instance, text !== "");
        }, true),
        sender.times.sub((t) => {
          r.times.instance.innerHTML = timesHtml(t);
        }, true),
      );
    }

    /** The VATSIM card only when it can open the form or says something. */
    showFileCard() {
      const sender = this.props.sender;
      const yes = sender.canFile.get() || sender.fileStatus.get() !== "";
      this.refs.fileCard.instance.style.display = yes ? "" : "none";
      this.refs.file.instance.style.display = sender.canFile.get()
        ? ""
        : "none";
    }

    /** The loading card only when it can load or says something. */
    showLoadCard() {
      const sender = this.props.sender;
      const yes = sender.canLoad.get() || sender.loadStatus.get() !== "";
      this.refs.loadCard.instance.style.display = yes ? "" : "none";
    }

    // The EFB calls these on an app's view.
    onOpen() {}
    onClose() {}
    onResume() {}
    onPause() {}
    onUpdate() {}
    routeGamepadInteractionEvent() {}
    handlePageKeyAction() {}

    destroy() {
      for (const sub of this.subs) {
        sub.destroy();
      }
      super.destroy();
    }
  }

  /**
   * The app, as the EFB API's App: the EFB takes any class that has its
   * members, the API's own being bundled with each app.
   */
  class SkyDemonConnect {
    constructor() {
      this._isInstalled = false;
      this._isReady = false;
      this._favoriteIndex = -1;
      this.available = sdk.Subject.create(true);
      // WARM: the page is made when the EFB starts, shown when opened.
      this.BootMode = 1;
      // SLEEP: kept when left.
      this.SuspendMode = 0;
      this.options = {};
      this.sender = null;
    }

    async _install(props) {
      if (this._isInstalled) {
        throw new Error("App already installed.");
      }
      this._isInstalled = true;
      this.bus = props.bus;
      this._unitsSettingsManager = props.unitsSettingManager;
      this._efbSettingsManager = props.efbSettingsManager;
      this._notificationManager = props.notificationManager;
      this._onboardingManager = props.onboardingManager;
      this._favoriteIndex =
        props.favoriteIndex !== undefined ? props.favoriteIndex : -1;
      this.options = props.options || {};

      this.sender = new Sender(props.bus, props.notificationManager);
      this.sender.start();

      this._isReady = true;
      if (typeof Coherent !== "undefined") {
        Coherent.trigger(
          "EFB_APP_INSTALLED",
          this.name,
          this.internalName,
          EFB_API_VERSION,
          this.getVersion(),
        );
      }
      console.log("[SkyDemonConnect] EFB app installed");
    }

    get name() {
      return "SkyDemonConnect";
    }

    get icon() {
      return BASE_URL + "/icon.svg";
    }

    get internalName() {
      return "SkyDemonConnect";
    }

    get isReady() {
      return this._isReady;
    }

    get unitsSettingsManager() {
      return this._unitsSettingsManager;
    }

    get efbSettingsManager() {
      return this._efbSettingsManager;
    }

    get notificationManager() {
      return this._notificationManager;
    }

    get onboardingManager() {
      return this._onboardingManager;
    }

    get compatibleAircraftModels() {
      return undefined;
    }

    get favoriteIndex() {
      return this._favoriteIndex;
    }

    set favoriteIndex(index) {
      this._favoriteIndex = index;
    }

    getIsSearchable() {
      return this.options.isSearchable !== undefined
        ? this.options.isSearchable
        : true;
    }

    getIsFavoritable() {
      return this.options.isFavoritable !== undefined
        ? this.options.isFavoritable
        : true;
    }

    getVersion() {
      return PLUGIN_ID;
    }

    render() {
      return sdk.FSComponent.buildComponent(SkyDemonConnectView, {
        sender: this.sender,
      });
    }
  }

  efb.use(SkyDemonConnect);
})();
