  // The fields of SkyDemonConnect's answer that are of the answer, not of
  // the route, which change from answer to answer, e.g. what the route
  // plugin's set-up says while it waits for the avionics' power: see
  // routeKey.
  const ANSWER_FIELDS = [
    "cockpitSetup",
    "cockpitLoads",
    "cockpitSetupDone",
    "cockpitSetupRun",
    "cockpitSetupPlan",
    "cockpitSetupState",
    "avionicsPlan",
    "routeState",
    "routeText",
    "routeChosen",
    "notices",
    "simFlight",
    "gdl90Weather",
    "wanted",
    "alternates",
    "formRoutes",
    "formRevision",
    "version",
    "window",
    "notConnected",
  ];

  /**
   * What tells route from another as the page shows it: route without
   * ANSWER_FIELDS, as JSON, "" for none. Copied by JSON, which reads
   * every key, not by listing them, as the contract's test has it.
   * @param {ServerRoute | null} route
   */
  function routeKey(route) {
    if (!route) {
      return "";
    }
    /** @type {Record<string, unknown>} */
    const own = JSON.parse(JSON.stringify(route));
    for (const field of ANSWER_FIELDS) {
      delete own[field];
    }
    return JSON.stringify(own);
  }

  /**
   * The highest level of the route's legs, in feet: see highest.
   * @param {ServerRoute} route
   */
  function highestLevel(route) {
    return highest(route).feet;
  }

  /**
   * The route as the EFB sends routes to the avionics, as the G1000
   * plugin's v2 builds it: SkyDemon saves positions only. A first or last
   * point that is an airport becomes the departure or the destination,
   * every other airport, navaid or waypoint found that one, every other
   * point a position, named by its ident in idents as the G1000's user
   * waypoint is, for avionics that name theirs by it: see facilitiesOf.
   * @param {ServerRoute} route
   */
  function avionicsRoute(route, facs, idents) {
    const R = sdk.FlightPlanRouteUtils;
    let first = 0;
    let last = route.points.length - 1;
    let departure = null;
    let destination = null;
    if (route.points[first].aerodrome && facs[first]) {
      departure = facs[first];
      first++;
    }
    if (last >= first && route.points[last].aerodrome && facs[last]) {
      destination = facs[last];
      last--;
    }
    const r = routeHeader(route, departure, destination);

    for (let i = first; i <= last; i++) {
      const leg = R.emptyEnrouteLeg();
      if (facs[i]) {
        leg.fixIcao = facs[i].icaoStruct;
      } else {
        leg.hasLatLon = true;
        leg.lat = route.points[i].lat;
        leg.lon = route.points[i].lon;
        leg.name = (idents && idents[i]) || "";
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

  /**
   * The route's planned level: its own, else its highest.
   * @param {ServerRoute} route
   */
  function plannedLevel(route) {
    return route.levelFt || highestLevel(route);
  }

  /**
   * What the levels of the route's legs are, from the lowest to the highest,
   * e.g. "FL60 to FL80", or the one they have, also where the route's own is
   * another; without any the route's planned level, "" for none.
   * @param {ServerRoute} route
   */
  function levelsText(route) {
    const legs = route.points
      .slice(1)
      .filter((p) => p.levelFt > 0)
      .sort((a, b) => a.levelFt - b.levelFt)
      .map((p) => levelText(p.levelFt, !!p.flightLevel));
    const top = legs[legs.length - 1];
    if (top) {
      return top === legs[0] ? top : legs[0] + " to " + top;
    }
    const level = plannedLevel(route);
    return level > 0 ? levelText(level, plannedFlightLevel(route)) : "";
  }

  /**
   * Whether the route's planned level is a flight level.
   * @param {ServerRoute} route
   */
  function plannedFlightLevel(route) {
    return route.levelFt > 0 ? !!route.flightLevel : highest(route).flightLevel;
  }

  /**
   * The alternate of route as one more point after its last, at its level,
   * else the route's: null without one, as from an older SkyDemonConnect,
   * and at the route's end itself, e.g. as the pilot log ends there after a
   * Direct-To to it.
   * @param {ServerRoute} route
   */
  function alternatePoint(route) {
    const a = route.alternate;
    const end = route.points[route.points.length - 1];
    if (!a || distanceM(end.lat, end.lon, a.lat, a.lon) <= AERODROME_MATCH_M) {
      return null;
    }
    const levelFt = a.levelFt || plannedLevel(route);
    return {
      code: a.code,
      lat: a.lat,
      lon: a.lon,
      levelFt,
      flightLevel: false,
      levelAtEnd: false,
      aerodrome: true,
      type: "Aerodrome",
    };
  }

  /**
   * The true airspeed of a cruise at a level: the profile's, or its
   * indicated one made true, see TAS_PER_FOOT. 0 without.
   */
  function trueAirspeed(perf, cruise, levelFt) {
    if (!cruise || !(cruise.kt > 0)) {
      return 0;
    }
    return perf.trueAirspeed
      ? cruise.kt
      : cruise.kt * (1 + TAS_PER_FOOT * Math.max(levelFt, 0));
  }

  /**
   * An airport's frequency of a pilot log: its tower's as TWR, else the
   * one for an aerodrome without, radio, its Radio as the cockpit set-up
   * tunes it, only without a CTAF or Unicom of its own, see fieldFss,
   * else its CTAF, else its Unicom, else its Multicom, by its name AFIS
   * or RADIO, else by its kind, e.g. CTAF, a Radio's RADIO: "" without.
   * @param {any[]} freqs
   * @param {{ mhz: number, name: string } | null} radio
   */
  function towerText(freqs, radio) {
    const tower = freqs.find((f) => f.type === FREQUENCY.Tower);
    if (tower) {
      return "TWR " + comText(tower.freqMHz);
    }
    /** @type {[(x: any) => boolean, string][]} */
    const kinds = [
      [
        (x) =>
          !!radio &&
          x.type === FREQUENCY.FSS &&
          String(x.name || "") === radio.name &&
          x.freqMHz === radio.mhz,
        "RADIO",
      ],
      [(x) => x.type === FREQUENCY.CTAF, "CTAF"],
      [(x) => x.type === FREQUENCY.Unicom, "UNICOM"],
      [(x) => x.type === FREQUENCY.Multicom, "MULTICOM"],
    ];
    for (const [is, kind] of kinds) {
      const f = freqs.find(is);
      if (f) {
        const name = String(f.name || "").toUpperCase();
        const label = /AFIS|INFO/.test(name)
          ? "AFIS"
          : /RADIO/.test(name)
            ? "RADIO"
            : kind;
        return label + " " + comText(f.freqMHz);
      }
    }
    return "";
  }

  /**
   * What a pilot log shows of a facility below its ident: a VOR's or an
   * NDB's frequency, an airport's tower or AFIS, see towerText, e.g.
   * EDMK's Radio "RADIO 124.005", and its ATIS, else AWOS, else ASOS,
   * frequencies and its elevation, "" for any other.
   */
  function facilityInfo(fac) {
    const value = icaoValueOf(fac);
    const kind = value ? value.type : fac.icao.charAt(0);
    if (kind === "V" && fac.freqMHz > 0) {
      return navText(fac.freqMHz);
    }
    // An NDB's is in kHz, whatever its name says.
    if (kind === "N" && fac.freqMHz > 0) {
      return Math.round(fac.freqMHz * 10) / 10 + " kHz";
    }
    if (kind !== "A") {
      return "";
    }
    // Each by its published channel, see publishedChannel: EDAQ's Tower
    // 135.150 as its FSS's 135.155.
    const all = (fac.frequencies || []).filter(
      (f) => f && typeof f.freqMHz === "number" && f.freqMHz > 0,
    );
    const values = all.map((f) => f.freqMHz);
    const freqs = all.map((f) =>
      Object.assign({}, f, { freqMHz: publishedChannel(f.freqMHz, values) }),
    );
    // Its recorded weather, as the cockpit set-up tunes it on COM2.
    /** @type {[number, string][]} */
    const kinds = [
      [FREQUENCY.ATIS, "ATIS"],
      [FREQUENCY.AWOS, "AWOS"],
      [FREQUENCY.ASOS, "ASOS"],
    ];
    const weather = kinds
      .map(([type, kind]) => {
        const f = freqs.find((x) => x.type === type);
        return f ? kind + " " + comText(f.freqMHz) : "";
      })
      .find(Boolean);
    const elevation = elevationFt(fac);
    return [
      towerText(freqs, fieldFss(fac)),
      weather,
      Number.isFinite(elevation) ? thousands(elevation) + " ft" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /**
   * A route's name in the app's messages, see routeName, by facs, the
   * sim's facilities at its points, see facilitiesOf: DEP-DEST where its
   * first and last point are aerodromes the sim has.
   * @param {ServerRoute} route
   */
  function routeNameOf(route, facs) {
    const last = route.points.length - 1;
    return last > 0 &&
      route.points[0].aerodrome &&
      route.points[last].aerodrome &&
      facs
      ? routeName(route, facs[0], facs[last])
      : route.name;
  }

  /**
   * What the page says of a route saved before the flight, away from its
   * start.
   * @param {ServerRoute} route
   */
  function awayText(route) {
    return (
      "Not sent: it starts " + nmText(distanceFromStart(route)) + " NM away"
    );
  }

  /**
   * How far away route starts, for the page and the log, e.g.
   * "starts 120 NM away", or, with from, see startNm, "starts 40 NM from
   * where you took off". The MFD's line has only room for less.
   * @param {ServerRoute} route
   * @param {{ lat: number, lon: number } | null} [from]
   */
  function startText(route, from) {
    return (
      "starts " +
      startNm(route, from) +
      " NM " +
      (from ? "from where you took off" : "away")
    );
  }

  /**
   * What the page says of the newest route as no route for this flight,
   * see startsElsewhere, by its name, e.g. "No route for this flight:
   * your newest, EDDS-EDDP, starts 120 NM away". With from, where the
   * aircraft took off, decided so after a stand on blocks, how far from
   * there it starts, see startText.
   * @param {ServerRoute} route
   * @param {string} name
   * @param {{ lat: number, lon: number } | null} [from]
   */
  function noRouteText(route, name, from) {
    return (
      "No route for this flight: your newest, " +
      name +
      ", " +
      startText(route, from)
    );
  }

  /**
   * What the page says of the newest route, by its name, once it was flown
   * and the aircraft stands at its end in the turnaround, in place of
   * noRouteText.
   * @param {string} name
   */
  function flownText(name) {
    return name + " flown. For the next flight, save its route in SkyDemon";
  }

  /**
   * What the page says of the newest route, by its name, as the aircraft
   * stands at its destination, not at its start, not flown there: as if
   * the two were swapped, see Sender.swapped. True of one flown there
   * another evening too, which can't be told apart.
   * @param {string} name
   */
  function swappedText(name) {
    return (
      name +
      " ends here. To fly it from here, reverse it in SkyDemon and save it"
    );
  }

  /**
   * What the page says as SkyDemonConnect answers without a route: why,
   * reason, where it says, else that none was saved yet. Also where a
   * route plugin loads the routes, as it has none to load either. Of
   * routes turned off, in the page's own words: SkyDemonConnect's are as
   * short as the MFD's line needs them.
   * @param {string} reason
   */
  function noRouteYetText(reason) {
    if (noneKind(reason) === "off") {
      return (
        "SkyDemon routes are off: " +
        (reason.endsWith("-no-route")
          ? "SkyDemonConnect was started with -no-route"
          : "tick them in SkyDemonConnect's Settings, then restart it")
      );
    }
    return reason
      ? "SkyDemonConnect: " + reason
      : "No SkyDemon route on this PC yet: save one in SkyDemon on the PC";
  }
