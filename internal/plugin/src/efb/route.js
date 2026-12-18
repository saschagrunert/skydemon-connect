  // The fields of SkyDemonConnect's answer that are of the answer, not of
  // the route, which change from answer to answer, e.g. what the route
  // plugin's set-up says while it waits for the avionics' power: see
  // routeKey.
  const ANSWER_FIELDS = [
    "cockpitSetup",
    "cockpitSetupDone",
    "cockpitSetupState",
    "simbriefImported",
    "notices",
    "simFlight",
    "gdl90Weather",
    "alternates",
    "formRoutes",
    "formRevision",
    "version",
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
   * Whether the route's planned level is a flight level.
   * @param {ServerRoute} route
   */
  function plannedFlightLevel(route) {
    return route.levelFt > 0 ? !!route.flightLevel : highest(route).flightLevel;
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

  // The framework's frequency types, should an older one not export them.
  const FREQ = sdk.FacilityFrequencyType || {
    ATIS: 1,
    Multicom: 2,
    Unicom: 3,
    CTAF: 4,
    Tower: 6,
    FSS: 11,
  };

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
    const tower = freqs.find((f) => f.type === FREQ.Tower);
    if (tower) {
      return "TWR " + comText(tower.freqMHz);
    }
    /** @type {[(x: any) => boolean, string][]} */
    const kinds = [
      [
        (x) =>
          !!radio &&
          x.type === FREQ.FSS &&
          String(x.name || "") === radio.name &&
          x.freqMHz === radio.mhz,
        "RADIO",
      ],
      [(x) => x.type === FREQ.CTAF, "CTAF"],
      [(x) => x.type === FREQ.Unicom, "UNICOM"],
      [(x) => x.type === FREQ.Multicom, "MULTICOM"],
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
   * EDMK's Radio "RADIO 124.005", and ATIS frequencies and its
   * elevation, "" for any other.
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
    const atis = freqs.find((f) => f.type === FREQ.ATIS);
    const elevation = elevationFt(fac);
    return [
      towerText(freqs, fieldFss(fac)),
      atis ? "ATIS " + comText(atis.freqMHz) : "",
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
   * What the page says of the newest route as no route for this flight,
   * see startsElsewhere, by its name, e.g. "No route for this flight:
   * your newest, EDDS-EDDP, starts 120 NM away". With from, where the
   * aircraft took off, decided so after a stand on blocks, how far from
   * there it starts, as the MFD says it, e.g. "…, 40 NM from takeoff",
   * see startText.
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
   * How far away route starts, e.g. "starts 120 NM away", or, with from,
   * where the aircraft took off, how far from there, as that decided it,
   * not from where the aircraft is, which may be near the route's start
   * by then, e.g. "40 NM from takeoff".
   * @param {ServerRoute} route
   * @param {{ lat: number, lon: number } | null} [from]
   */
  function startText(route, from) {
    if (!from) {
      return "starts " + nmText(distanceFromStart(route)) + " NM away";
    }
    const start = route.points[0];
    return (
      nmText(distanceM(from.lat, from.lon, start.lat, start.lon)) +
      " NM from takeoff"
    );
  }

  /**
   * What the page says as SkyDemonConnect answers without a route: why,
   * reason, where it says, else that none was saved yet. Also where a
   * route plugin loads the routes, as it has none to load either.
   * @param {string} reason
   */
  function noRouteYetText(reason) {
    return reason
      ? "SkyDemonConnect: " + reason
      : "No SkyDemon route on this PC yet: save one in SkyDemon on the PC";
  }
