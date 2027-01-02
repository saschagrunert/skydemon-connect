/**
 * The states of the EFB app's page that the screenshots show, with the
 * made-up aircraft and route they show: see render.js, which renders
 * each state, by its name here, at each of its widths, into
 * docs/images/efb/<name>-<width>.png.
 *
 * Each state has the widths it is rendered at, of render.js's SIZES, the
 * SimVars it starts with, see harness.js, the key events and SimVars its
 * aircraft ignores and the errors the app logs by design, if any, e.g. a
 * warning's notification, and a set-up that puts into the app's Sender
 * what its polls would have, and runs the rest as the app does: the legs
 * and the fuel and payload of the route, the cockpit set-up at the start,
 * by its key events, the tracker's block times and live log tick by tick
 * as the aircraft moves, and the check before takeoff. The docs show some;
 * the others are there for what goes wrong and for long names to be seen
 * before a pilot does: render.js fails where no state shows a part of the
 * page.
 */
"use strict";

(function () {
  const LBS_PER_KG = 2.20462262;
  const LITRES_PER_GALLON = 3.785411784;
  /** Seconds of the day, as the sim's Zulu time has them. */
  const zulu = (h, m) => h * 3600 + m * 60;

  // At Bonn-Hangelar, EDKB, the route's start.
  const START = { lat: 50.7684, lon: 7.1631 };

  // A Cessna 172 of the legacy fuel system, as SkyDemon's aircraft of the
  // route has it, with an autopilot, two COM and two NAV radios, a
  // transponder and no ADF, its altimeter at standard, powered, its engine
  // off and its parking brake set, at the start at 14:32Z, with a little
  // fuel and its default pilot, a QNH of 1018 hPa.
  const AIRCRAFT = {
    "FUEL TANK LEFT MAIN CAPACITY": 26,
    "FUEL TANK RIGHT MAIN CAPACITY": 26,
    "FUEL TANK LEFT MAIN QUANTITY": 5,
    "FUEL TANK RIGHT MAIN QUANTITY": 5,
    "FUEL TOTAL QUANTITY": 10,
    "FUEL WEIGHT PER GALLON": 6,
    "PAYLOAD STATION COUNT": 4,
    "PAYLOAD STATION NAME:1": "Pilot",
    "PAYLOAD STATION NAME:2": "Front Passenger",
    "PAYLOAD STATION NAME:3": "Rear Passengers",
    "PAYLOAD STATION NAME:4": "Baggage",
    "PAYLOAD STATION WEIGHT:1": 170,
    "PLANE ALTITUDE": 200,
    "EMPTY WEIGHT": 767 * LBS_PER_KG,
    "MAX GROSS WEIGHT": 1111 * LBS_PER_KG,
    "NUMBER OF ENGINES": 1,
    "ELECTRICAL AVIONICS BUS VOLTAGE": 28,
    "AUTOPILOT AVAILABLE": 1,
    "COM AVAILABLE:1": 1,
    "COM AVAILABLE:2": 1,
    "NAV AVAILABLE:1": 1,
    "NAV AVAILABLE:2": 1,
    "TRANSPONDER AVAILABLE": 1,
    "TRANSPONDER CODE:1": 2200,
    "COM ACTIVE FREQUENCY:1": 121.5,
    "NAV ACTIVE FREQUENCY:1": 110.5,
    "KOHLSMAN SETTING MB:1": 1013.25,
    "SEA LEVEL PRESSURE": 1018.4,
    "BRAKE PARKING POSITION": 1,
    // 3° east, as the framework's MagVar has it, see harness.js.
    MAGVAR: 3,
    "AMBIENT WIND DIRECTION": 250,
    "AMBIENT WIND VELOCITY": 14,
    "PLANE HEADING DEGREES TRUE": 285,
    "E:ZULU TIME": zulu(14, 32),
    "SIM ON GROUND": 1,
    "PLANE LATITUDE": START.lat,
    "PLANE LONGITUDE": START.lon,
  };

  // The shortest day, on which the sun sets at the destination at 15:26Z.
  const SOLSTICE = {
    "E:ABSOLUTE TIME": Date.UTC(2026, 11, 21, 14) / 1000 + 62135596800,
  };

  // The tablet's app area, in portrait, the width of most images.
  const TABLET = [936];

  // 5.6 NM north of the start, before the flight.
  const AWAY = { "PLANE LATITUDE": 50.86, "PLANE LONGITUDE": 7.14 };

  // The first of a round trip's two routes, EDKB to EDFE and back, as
  // SkyDemon saves a plan with a landing: the page Plan offers both.
  const ROUTE = {
    id: "r",
    name: "EDKB-EDFE",
    routeNumber: 1,
    routeCount: 2,
    formRoutes: [
      { number: 1, name: "EDKB-EDFE" },
      { number: 2, name: "EDFE-EDKB" },
    ],
    savedAt: 1,
    fuelUnit: "L",
    fuelShown: "L",
    levelFt: 4500,
    flightLevel: false,
    vfr: true,
    aircraft: { name: "Test Trainer 172", registration: "D-EXXX" },
    points: [
      Object.assign({ aerodrome: true, type: "Aerodrome" }, START, {
        name: "BONN-HANGELAR",
      }),
      {
        lat: 50.7,
        lon: 7.3,
        levelFt: 2500,
        type: "ReportingPoint",
        name: "ECHO",
      },
      {
        lat: 50.45,
        lon: 7.8,
        levelFt: 4500,
        type: "RadioAid",
        name: "SIEGBURG",
      },
      {
        lat: 50.05,
        lon: 8.55,
        levelFt: 3500,
        type: "ReportingPoint",
        name: "NOVEMBER",
      },
      {
        lat: 49.9608,
        lon: 8.6436,
        aerodrome: true,
        type: "Aerodrome",
        name: "FRANKFURT-EGELSBACH",
      },
    ],
    alternate: { code: "EDFZ", lat: 49.9683, lon: 8.1472, levelFt: 3500 },
    loads: [
      { name: "Fuel", fuel: true, amount: 140 },
      { name: "Pilot", fuel: false, amount: 85 },
      { name: "Front Passenger", fuel: false, amount: 72 },
      { name: "Baggage", fuel: false, amount: 15 },
    ],
    performance: {
      cruise: "Normal",
      trueAirspeed: true,
      taxiFuel: 3,
      entries: [
        { levelFt: 0, kt: 110, burn: 32 },
        { levelFt: 8000, kt: 118, burn: 30 },
      ],
      climbFpm: 700,
      climbKias: 75,
      climbBurn: 44,
      descentFpm: 500,
      descentKias: 105,
      descentBurn: 24,
    },
    profile: {
      emptyKg: 767,
      maxKg: 1111,
      envelopeMaxKg: 1111,
      fuelCapacity: 200,
      fuelUnusable: 11,
      fuelKgPerL: 0.72,
    },
  };

  // The sim's facilities at the route's points, with made-up frequencies:
  // the airports and the VOR; the reporting points are user waypoints,
  // named as the G1000 names them.
  const FACILITIES = [
    {
      icao: "A      EDKB ",
      lat: START.lat,
      lon: START.lon,
      altitude: 60.96,
      runways: [{ elevation: 60.96 }],
      frequencies: [{ type: 4, freqMHz: 122.605, name: "Hangelar Info" }],
    },
    null,
    { icao: "VED    SGB  ", freqMHz: 117.2, lat: 50.45, lon: 7.8 },
    null,
    {
      icao: "A      EDFE ",
      lat: 49.9608,
      lon: 8.6436,
      altitude: 117.04,
      runways: [
        {
          elevation: 117.04,
          designation: "8-26",
          direction: 84,
          length: 1400,
          surface: 4,
        },
      ],
      frequencies: [
        { type: 6, freqMHz: 129.105, name: "EGELSBACH TOWER" },
        { type: 5, freqMHz: 121.755, name: "GROUND" },
        { type: 1, freqMHz: 126.105, name: "ATIS" },
      ],
    },
  ];
  const IDENTS = [null, "ECHO", null, "NOVEM", null];

  // Its alternate, with made-up frequencies.
  const EDFZ = {
    icao: "A      EDFZ ",
    lat: ROUTE.alternate.lat,
    lon: ROUTE.alternate.lon,
    altitude: 231.65,
    runways: [],
    frequencies: [
      { type: 6, freqMHz: 122.93, name: "MAINZ TOWER" },
      { type: 1, freqMHz: 127.255, name: "ATIS" },
    ],
  };

  // Cologne/Bonn, EDDK, where AWAY is, with made-up frequencies: where
  // the aircraft stands before the flight, for the cockpit set-up
  // without a route.
  const EDDK = {
    icao: "A      EDDK ",
    lat: 50.8659,
    lon: 7.1427,
    altitude: 91.44,
    runways: [{ elevation: 91.44 }],
    frequencies: [
      { type: 1, freqMHz: 119.025, name: "ATIS" },
      { type: 7, freqMHz: 121.855, name: "DELIVERY" },
      { type: 5, freqMHz: 121.73, name: "GROUND" },
      { type: 6, freqMHz: 124.975, name: "TOWER" },
    ],
  };

  // What SkyDemonConnect answers for ROUTE's fields, made up, as the package
  // distances has it, see its Sums: the runway of EDKB by the wind of
  // EDDK's METAR, that of EDFE, and two of EDFZ, one of grass.
  const BY = "By the Test Trainer 172's handbook, revision 5";
  const SOURCE = "Test Trainer 172 Handbook, 2008, revision 5";
  /** A runway without a figure, reason why. */
  const without = (name, about, lengthM, headKt, crossKt, reason) => ({
    name,
    own: false,
    surface: about.split(",")[0],
    about,
    ground: about.slice(0, about.lastIndexOf(", ")),
    slope: about
      .slice(about.lastIndexOf(", ") + 2)
      .replace("slope not known", ""),
    lengthM,
    thresholdM: 0,
    availableM: lengthM,
    headKt,
    crossKt,
    needM: 0,
    coolM: 0,
    rollM: 0,
    advisedM: 0,
    leftM: 0,
    verdict: "none",
    reason,
    steps: null,
  });
  const TAILWIND = "Tailwind beyond the handbook";
  /** end, a runway of without, with what is needed, with less left out. */
  const needed = (end, [needM, rollM, advisedM], steps, less = 0) => {
    const availableM = end.lengthM - less;
    const leftM = availableM - needM;
    return Object.assign({}, end, {
      availableM,
      needM,
      rollM,
      advisedM,
      leftM,
      verdict: leftM < 0 ? "short" : advisedM > availableM ? "tight" : "ok",
      reason: "",
      steps: steps.map(([text, m, total]) => ({ text, m, total: !!total })),
    });
  };
  const sums = (why, ends, assumed = []) => ({
    why,
    ends,
    assumed,
    by: BY,
    source: SOURCE,
    reason: "",
  });
  const RWY_11 = without("11", "asphalt, 0.3 % up", 800, -7, 10, TAILWIND);
  const START_STEPS = [
    [
      "Handbook, flaps T/O: 1,040 kg, 12 °C, 71 ft pressure altitude",
      496,
      true,
    ],
    ["Headwind 7 kt, half of it", -19],
  ];
  /** Runway 29 of EDKB, state, e.g. ", wet", what is on it. */
  const rwy29 = (state) =>
    without("29", "asphalt" + state + ", 0.3 % down", 800, 7, -10, "");
  const TAKEOFF = sums("wind", [
    needed(
      rwy29(""),
      [480, 260, 640],
      [
        ...START_STEPS,
        ["To clear 50 ft, 260 m of it on the ground", 480, true],
        ["Advised, 1.33 times that", 640, true],
      ],
    ),
    RWY_11,
  ]);
  const IN_WATER = sums("wind", [
    needed(
      rwy29(", water or slush"),
      [620, 330, 830],
      [
        ...START_STEPS,
        ["Water or slush, 30 %, a general figure", 143],
        ["To clear 50 ft, 330 m of it on the ground", 620, true],
        ["Advised, 1.33 times that", 830, true],
      ],
    ),
    RWY_11,
  ]);
  const RWY_25R = needed(
    without("25R", "asphalt, 0.6 % down", 1000, 13, -1, ""),
    [560, 220, 810],
    [
      [
        "Handbook, flaps LDG: 1,010 kg, 14 °C, 396 ft pressure altitude",
        654,
        true,
      ],
      ["Headwind 13 kt, half of it", -120],
      ["Slope 0.6 % down", 16],
      ["Added: a reading of the chart may be off", 6],
      ["From 50 ft, 220 m of it on the ground", 560, true],
      ["Advised, 1.43 times that", 810, true],
    ],
  );
  const RWY_25L = needed(
    without("25L", "grass, 0.6 % down", 600, 13, -1, ""),
    [610, 270, 880],
    [],
  );
  const OTHERS = [
    without("07L", "asphalt, 0.6 % up", 1000, -13, 1, TAILWIND),
    without("07R", "grass, 0.6 % up", 600, -13, 1, TAILWIND),
  ];
  /** Runway 26 of EDFE, in wind from ahead and across, in knots. */
  const rwy26 = (headKt, crossKt) =>
    needed(
      without("26", "asphalt, 0.2 % down", 1400, headKt, crossKt, ""),
      [580, 230, 830],
      [],
    );
  /** What the landing at EDFE needs in that wind. */
  const landing = (headKt, crossKt) =>
    sums("wind", [
      rwy26(headKt, crossKt),
      without("08", "asphalt, 0.2 % up", 1400, -headKt, -crossKt, TAILWIND),
    ]);
  // By EDDF's METAR, as at EDFZ, and by EDFE's own, see arriving.
  const LANDING = landing(13, -2);
  const OWN_LANDING = landing(9, -3);
  // The same with an approach to 08 loaded, in less wind, see approach.
  const AGAINST = sums("planned", [
    needed(
      without("08", "asphalt, 0.2 % up", 1400, -7, 2, ""),
      [790, 330, 1130],
      [],
    ),
    rwy26(7, -2),
  ]);
  const ALTERNATE = sums("wind", [RWY_25R, RWY_25L, ...OTHERS]);
  // A grass strip too short, a landing over a displaced threshold, and a
  // runway far longer than needed.
  const SHORT_STRIP = sums("wind", [
    needed(
      without("29", "grass, wet, 0.8 % up", 600, 3, -6, ""),
      [690, 400, 920],
      [],
    ),
  ]);
  const DISPLACED = sums("wind", [
    Object.assign(
      needed(
        without("26", "asphalt, 0.2 % down", 1130, 13, -2, ""),
        [580, 230, 830],
        [],
      ),
      { lengthM: 1400, thresholdM: 270 },
    ),
  ]);
  const LONG = sums("wind", [
    needed(
      without("24", "asphalt, level", 3800, 13, -1, ""),
      [560, 220, 810],
      [],
    ),
  ]);
  const KNOWN = {
    by: BY,
    maxKg: 1111,
    book: { takeoffM: 650, landingM: 750 },
    own: { takeoffM: 0, landingM: 0 },
  };
  const FINAL = { setting: "flaps LDG", fromKt: 62, toKt: 62 };
  const EDDK_AIR = "Wind, temperature and QNH of METAR EDDK, 6 NM";

  /**
   * What the page shows of ROUTE's fields, by SkyDemonConnect's answer: all
   * as it comes, but for answer, and rows, what was asked with, by its
   * place.
   */
  function withFields({ sender }, answer = {}, rows = {}) {
    const looks = sender.fieldLooks;
    looks.start(sender.route.id, sender.flight);
    looks.d = sender.details.get();
    looks.live = sender.live.get();
    looks.place(0, FACILITIES[0], "EDKB");
    looks.place(1, FACILITIES[4], "EDFE");
    looks.place(2, EDFZ, "EDFZ");
    looks.told = {
      answer: Object.assign(
        {
          known: KNOWN,
          from: TAKEOFF,
          to: LANDING,
          alternate: ALTERNATE,
          rotates: [
            { flaps: true, setting: "flaps T/O", fromKt: 50, toKt: 58 },
            { flaps: false, setting: "", fromKt: 50, toKt: 58 },
          ],
          finals: { to: FINAL, alternate: FINAL },
          crossLimitKt: 12,
        },
        answer,
      ),
      rows: [
        { name: "EDKB", op: "takeoff", note: EDDK_AIR },
        { name: "EDFE", op: "landing", note: "" },
        {
          name: "EDFZ",
          op: "alternate",
          note: "Wind, temperature and QNH of METAR EDDF, 17 NM",
        },
      ].map((row, i) =>
        Object.assign({ state: "dry", why: "", lessM: 0 }, row, rows[i]),
      ),
    };
    looks.tell();
  }

  /**
   * route as the newest, shown on the page with its legs, the sim's
   * facilities at its points, facs, looked up.
   */
  function withRoute({ sender, get }, route = ROUTE, facs = FACILITIES) {
    const known = route === DRAWN ? DRAWN_IDENTS : IDENTS;
    const idents = facs === FACILITIES ? known : facs.map(() => null);
    sender.away = false;
    sender.flight = 1;
    // Asked before, so that the status line offers what it can do.
    sender.firstAsk = false;
    sender.route = route;
    sender.facs = Object.assign(get("noFacilities")(), {
      id: route.id,
      result: { facs, idents, failed: 0 },
    });
    sender.details.set({
      route,
      legs: get("legsOf")(route, facs, idents),
      plan: get("safeLoadPlan")(route),
    });
    sender.files.takeIn(route);
    sender.canSend.set(true);
    // As SkyDemonConnect's answers tell it: one, not the build's, so that
    // the images stay the same.
    sender.connectVersion.set("v0.9.1-31-gbcaddc6");
    if (route.id === ROUTE.id) {
      withFields({ sender });
    } else {
      sender.fieldLooks.start(route.id, sender.flight);
    }
  }

  /** Has live tell the one METAR of kept the page shows, as the tick does. */
  function withMetar({ sender, get }, live, kept = METARS) {
    const looks = sender.fieldLooks;
    sender.weather.kept = kept;
    live.metar = looks.metar(sender.details.get(), live);
    looks.live = live;
    get("favourRunway")(live, looks.favourable(live.metar));
  }

  /**
   * The route sent at its start, now, and the cockpit set up for it, as
   * the app does, after its first poll with power.
   */
  async function sentAtStart(app, route = ROUTE) {
    const { sender, get } = app;
    withRoute(app, route);
    sender.lastId = ROUTE.id;
    sender.sentId = ROUTE.id;
    sender.sent.set(true);
    sender.say("Handed to the avionics at " + get("zuluNow")());
    sender.setup.tick(() => true, false);
    await sender.setUp(route, FACILITIES, sender.flight);
  }

  // The sim's METARs near the route, made up, as the app keeps them for
  // the page Flight's nearest, see SimWeather.keep: Cologne/Bonn's, near
  // the start, and Frankfurt's, near the third leg.
  const METARS = [
    {
      ident: "EDDK",
      name: "KOLN/BONN",
      text: "EDDK 151420Z 24012KT 9999 FEW035 SCT045 12/06 Q1018 NOSIG",
      lat: 50.8659,
      lon: 7.1427,
    },
    {
      ident: "EDDF",
      name: "FRANKFURT/MAIN",
      text: "EDDF 151450Z 25013KT CAVOK 14/05 Q1018 NOSIG",
      lat: 50.0333,
      lon: 8.5706,
    },
  ];

  // The FIS of openAIP's sector on the third leg, made up, as
  // SkyDemonConnect answers it, see FlightFis.
  const FIS = { mhz: 123.525, name: "LANGEN INFORMATION" };

  /**
   * Takes the SimVars of each step, a tick of a second or more apart, and
   * ticks the app's tracker with them, then shows its live log, with the
   * nearest of METARS, FIS in flight, and block times, as the Sender's
   * tick does, and the pilot log by its flownLog: of next's route then,
   * shown with the facilities facs, where given.
   */
  function track(app, steps, next = null) {
    const { sender, values } = app;
    let t = null;
    // Along the route shown, none without one.
    const d = sender.details.get();
    for (const step of steps) {
      Object.assign(values, step);
      t = sender.tracker.tick(
        d && d.route,
        d && [d.legs.from].concat(d.legs.legs.map((l) => l.to)),
        (now) => d && sender.flownLog(d, now),
        d && d.legs,
      );
      sender.measured.tick(sender.tracker, d);
      sender.flightsFlown.look(d, t.log, t.live);
    }
    if (next) {
      withRoute(app, next.route, next.facs);
      t = sender.tracker.tick(next.route);
    }
    sender.tracking = true;
    t.live.fis = values["SIM ON GROUND"] ? null : FIS;
    t.live.sun = sender.watch.sun.look(d, t.live, values["E:ZULU TIME"], 1);
    sender.procedures.set(sender.planHeard().procedures);
    sender.log.set(t.log);
    sender.times.set(Object.assign({}, t.times));
    sender.flightsFlown.look(d, t.log, t.live);
    sender.taxiing.look();
    withMetar(app, t.live);
    sender.live.set(t.live);
    sender.fieldLooks.tell();
  }

  // The engine started at 14:35Z, the aircraft off blocks at 14:37Z, and
  // a tick each second of the minute it taxied since.
  const TAXI_OUT = [
    { "E:ZULU TIME": zulu(14, 34) },
    {
      "E:ZULU TIME": zulu(14, 35),
      "ENG COMBUSTION:1": 1,
      "ENG FUEL FLOW GPH:1": 2.5,
    },
  ].concat(
    Array.from({ length: 61 }, (_, s) => ({
      "E:ZULU TIME": zulu(14, 37) + s,
      "GROUND VELOCITY": 8,
    })),
  );

  // With the battery and the avionics off, as an aircraft cold and dark.
  const COLD = Object.assign({}, AIRCRAFT, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
  });

  /**
   * On the way in with METARS and the destination's own METAR too, of text, its
   * runway needs as answer has it, that of an approach loaded in wind, if given.
   */
  function withOwnMetar(app, text, answer, wind) {
    const { sender, get } = app;
    const { at } = get("destinationOf")(sender.details.get());
    const { lat, lon } = at;
    const live = Object.assign({}, sender.live.get());
    const own = { ident: "EDFE", name: "EGELSBACH", text, lat, lon };
    withMetar(app, live, METARS.concat(own));
    sender.live.set(live);
    // As the app tells it with the answer.
    const against = wind
      ? get("againstWind")(answer.to, get("runwayEnds")(FACILITIES[4]), wind)
      : "";
    withFields(app, answer, { 1: { against } });
  }

  /**
   * At the route's start, the route handed to the avionics, the cockpit
   * set-up waiting for their power, the fuel and payload loaded meanwhile,
   * with the SimVars later, which come then, and seconds after.
   */
  async function waiting(app, later, seconds) {
    const { sender, get, values } = app;
    withRoute(app);
    sender.lastId = ROUTE.id;
    sender.sentId = ROUTE.id;
    sender.sent.set(true);
    sender.say("Handed to the avionics at " + get("zuluNow")());
    sender.setup.tick(() => true, false);
    await sender.setUp(ROUTE, FACILITIES, sender.flight);
    await sender.setup.loadsLanded();
    // As the next poll.
    await sender.setUp(ROUTE, FACILITIES, sender.flight);
    sender.refreshPage();
    Object.assign(values, later);
    sender.refreshPage();
    // Their power as of then, as the clock is paused, see render.js.
    if (sender.setupSteps.since > 0) {
      sender.setupSteps.since = Date.now() - seconds * 1000;
    }
    sender.refreshPage();
  }

  /**
   * The flight's ticks from the takeoff at the start at 14:45Z at 112 kt
   * on: a minute after it, still near the start, as the app notes the
   * start's time once the aircraft flies; at each point, a second after
   * it, and each second of the 4 minutes up to two thirds of the third leg,
   * at the leg's altitude, with the fuel burnt at 8.4 gal/h, the track the
   * leg's, as true as the sim has it.
   */
  function flightSteps(get) {
    const pts = ROUTE.points;
    const takeoff = zulu(14, 45);
    const kt = 112;
    /** Where between a and b, at f of the way. */
    const between = (a, b, f) => ({
      lat: a.lat + (b.lat - a.lat) * f,
      lon: a.lon + (b.lon - a.lon) * f,
    });
    /** The tick at p, s seconds after the takeoff, on leg i. */
    const at = (p, s, i) => ({
      "E:ZULU TIME": Math.round(takeoff + s),
      "PLANE LATITUDE": p.lat,
      "PLANE LONGITUDE": p.lon,
      "GPS GROUND TRUE TRACK": get("rhumbLine")(pts[i - 1], pts[i]).track,
      "SIM ON GROUND": 0,
      "GROUND VELOCITY": kt,
      "AIRSPEED TRUE": 115,
      "PLANE ALT ABOVE GROUND": 3000,
      "PLANE ALTITUDE": pts[i].levelFt,
      "ENG FUEL FLOW GPH:1": 8.4,
      "FUEL TOTAL QUANTITY": 36.2 - (8.4 * s) / 3600,
    });
    const nm = (i) => get("rhumbLine")(pts[i - 1], pts[i]).nm;
    const steps = [
      Object.assign(at(pts[0], 0, 1), {
        "PLANE ALT ABOVE GROUND": 60,
        "GROUND VELOCITY": 65,
      }),
      Object.assign(
        at(between(pts[0], pts[1], (60 * kt) / 3600 / nm(1)), 60, 1),
        { "PLANE ALT ABOVE GROUND": 800 },
      ),
    ];
    let s = 0;
    for (let i = 1; i <= 2; i++) {
      s += (nm(i) / kt) * 3600;
      steps.push(at(pts[i], s, i));
      steps.push(at(between(pts[i], pts[i + 1], 0.01), s + 1, i + 1));
    }
    const leg = (nm(3) / kt) * 3600;
    for (let t = 240; t >= 0; t--) {
      const f = 2 / 3 - t / leg;
      steps.push(at(between(pts[2], pts[3], f), s + (2 / 3) * leg - t, 3));
    }
    return steps;
  }

  /**
   * The whole flight's ticks, each a second after the other, from the taxi
   * out, see TAXI_OUT, and the takeoff at 14:45Z, see rollSteps, on along legs,
   * each { to, altFt, kt, head, gph, gps }: to where, at which altitude, how
   * fast through the air
   * and how much slower over the ground, 116 kt and 0 unless given, what it
   * burns, 8 gal/h, and the GPS's waypoints, [previous, next]. It climbs at 84 kt and 650 ft/min. A leg { fpm, kias,
   * past, right, bounced } is a landing, with its rate of descent and speed,
   * past metres on from there as the sim notes it, right metres right of the
   * centre line, where bounced after a softer touch and a bounce, off again but
   * for the last; then it taxies in for two minutes and stops, the engine
   * running, unless a last leg is { off: true }; with { air: true } it ends in the air. A leg { final,
   * course, nm, kt } is the straight way down to the threshold final, from nm
   * before it, see finalTo: d metres before it the aircraft is high(d) metres
   * over it and right(d) right of its centre line, and says(d, h, right) is what
   * the sim says there.
   */
  function wholeFlightSteps(get, legs) {
    const steps = [];
    let zuluNow = zulu(14, 38);
    let fuel = 140 / LITRES_PER_GALLON - 0.1;
    let at = START;
    let track = 0;
    let alt = GROUND_FT;
    /** One second on, burning gph. */
    const second = (gph, values) => {
      fuel -= gph / 3600;
      steps.push(
        Object.assign(
          {
            "E:ZULU TIME": zuluNow++,
            "ENG FUEL FLOW GPH:1": gph,
            "FUEL TOTAL QUANTITY": fuel,
          },
          values,
        ),
      );
    };
    const seconds = (sec, gph, values) => {
      for (let s = 0; s < sec; s++) {
        second(gph, values);
      }
    };
    const down = (kt, more) =>
      Object.assign(
        {
          "SIM ON GROUND": 1,
          "GROUND VELOCITY": kt,
          "AIRSPEED TRUE": 0,
          "PLANE ALTITUDE": GROUND_FT,
          "PLANE ALT ABOVE GROUND": 0,
          "VERTICAL SPEED": 0,
        },
        more,
      );
    const last = legs[legs.length - 1];
    // Only the flight's summary tells of it.
    const roll = last.air ? [] : rollSteps();
    seconds(420 - roll.length, 2.5, {});
    for (const values of roll) {
      second(11.6, down(values["GROUND VELOCITY"], values));
      at = { lat: values["PLANE LATITUDE"], lon: values["PLANE LONGITUDE"] };
    }
    if (roll.length > 0) {
      // Straight on to 500 ft.
      legs = [{ to: onward(at, 290, 2000), altFt: GROUND_FT + 510 }, ...legs];
    }
    for (const leg of legs.filter((l) => !l.off && !l.air)) {
      if (leg.fpm) {
        const kias = { "AIRSPEED INDICATED": leg.kias };
        second(3, Object.assign({ "PLANE ALT ABOVE GROUND": 8 }, kias));
        const touch = (sec, fpm, past) => {
          const { lat, lon } = onward(
            onward(at, track, past),
            track + 90,
            leg.right,
          );
          const noted = {
            "PLANE LATITUDE": lat,
            "PLANE LONGITUDE": lon,
            "PLANE TOUCHDOWN NORMAL VELOCITY": fpm / 60,
            "PLANE TOUCHDOWN LATITUDE": lat,
            "PLANE TOUCHDOWN LONGITUDE": lon,
          };
          seconds(sec, 3, down(50, noted));
        };
        if (leg.bounced) {
          touch(1, leg.fpm / 2, leg.past);
          seconds(2, 3, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 6 });
        }
        touch(12, leg.fpm, leg.past + (leg.bounced ? 80 : 0));
        alt = GROUND_FT;
        continue;
      }
      if (leg.final) {
        const { course, kt, high, right, says } = leg;
        track = course;
        at = leg.final;
        for (let d = leg.nm * 1852; d > 0; d -= (kt * 1852) / 3600) {
          const { lat, lon } = onward(
            onward(at, course + 180, d),
            course + 90,
            right(d),
          );
          second(4, {
            ...says(d, high(d), right(d)),
            "PLANE LATITUDE": lat,
            "PLANE LONGITUDE": lon,
            "GPS GROUND TRUE TRACK": track,
            "GROUND VELOCITY": kt,
            "AIRSPEED INDICATED": kt - 2,
            "FLAPS HANDLE PERCENT": 1,
            "PLANE ALTITUDE": GROUND_FT + high(d) / 0.3048,
            "PLANE ALT ABOVE GROUND": high(d) / 0.3048,
          });
        }
        continue;
      }
      const from = at;
      const { nm, track: course } = get("rhumbLine")(from, leg.to);
      track = course;
      for (let gone = 0; gone < nm;) {
        const climbs = leg.altFt - alt > 20;
        const fpm = climbs ? 650 : alt - leg.altFt > 20 ? -600 : 0;
        alt = fpm === 0 ? leg.altFt : alt + fpm / 60;
        const kt = climbs ? 84 : leg.kt || 116;
        const gs = kt - (leg.head || 0);
        gone = Math.min(nm, gone + gs / 3600);
        at = {
          lat: from.lat + ((leg.to.lat - from.lat) * gone) / nm,
          lon: from.lon + ((leg.to.lon - from.lon) * gone) / nm,
        };
        const [prev, next] = leg.gps || ["", ""];
        second(climbs ? 11.6 : leg.gph || 8, {
          "GPS WP PREV ID": prev,
          "GPS WP NEXT ID": next,
          "PLANE LATITUDE": at.lat,
          "PLANE LONGITUDE": at.lon,
          "GPS GROUND TRUE TRACK": track,
          "SIM ON GROUND": 0,
          "GROUND VELOCITY": gs,
          "AIRSPEED TRUE": kt,
          "AIRSPEED INDICATED": kt * 0.92,
          "VERTICAL SPEED": fpm,
          "PLANE ALT ABOVE GROUND": Math.max(60, alt - GROUND_FT),
          "INDICATED ALTITUDE": alt,
          "PLANE ALTITUDE": alt,
        });
      }
    }
    if (last.air) {
      return steps;
    }
    seconds(130, 2.5, down(8));
    seconds(10, 2.5, down(0));
    if (last.off) {
      seconds(10, 0, { "ENG COMBUSTION:1": 0, "BRAKE PARKING POSITION": 1 });
    }
    return steps;
  }

  // How high the ground is everywhere, in feet.
  const GROUND_FT = 200;

  /**
   * The aircraft's roll along runway 29 of START, see LANDED_ON, each second,
   * 2.6 kt faster: a bit left of its centre line, the nose up from 55 kt on.
   */
  const rollSteps = () => {
    const steps = [];
    let m = 0;
    for (let kt = 0; kt < 61; kt += 2.6) {
      m += (kt * 1852) / 3600;
      const p = onward(onward(START, 290, m), 200, swell(1.6, 150, 70)(m));
      steps.push({
        "PLANE LATITUDE": p.lat,
        "PLANE LONGITUDE": p.lon,
        "GPS GROUND TRUE TRACK": 290,
        "GROUND VELOCITY": kt,
        "AIRSPEED INDICATED": kt + 3,
        "PLANE PITCH DEGREES": kt < 52 ? -1 : 51 - kt,
      });
    }
    return steps;
  };

  /** m metres from p along the true course. */
  const onward = (p, course, m) => {
    const rad = Math.PI / 180;
    const deg = m / 60 / 1852;
    return {
      lat: p.lat + deg * Math.cos(course * rad),
      lon: p.lon + (deg * Math.sin(course * rad)) / Math.cos(p.lat * rad),
    };
  };

  /**
   * An airport's runway of m metres, width wide, as the sim has it, whose
   * second end is at p, on course.
   */
  const runwayFrom = (p, designation, course, m, width) => {
    const middle = onward(p, course, m / 2);
    return {
      designation,
      direction: course - 180,
      latitude: middle.lat,
      longitude: middle.lon,
      length: m,
      width,
      surface: 4,
      primaryThresholdLength: 0,
      secondaryThresholdLength: 0,
    };
  };

  /** f of the way from a to b, off it by lat and lon degrees. */
  const beside = (a, b, f, lat, lon) => ({
    lat: a.lat + (b.lat - a.lat) * f + lat,
    lon: a.lon + (b.lon - a.lon) * f + lon,
  });

  const tan = (/** @type {number} */ deg) => Math.tan((deg * Math.PI) / 180);
  // A swell of by around d metres before the threshold, wide metres long.
  const swell = (/** @type {number} */ by, at, wide) => (d) =>
    by * Math.exp(-Math.pow((d - at) / wide, 2));

  /**
   * The way to the runway whose threshold is p, on course, from nm before it:
   * there, then down a path of deg that aims from metres past the threshold, by
   * off(d) higher and right(d) to the right.
   */
  const finalTo = (p, course, nm, deg, from, more = {}) => {
    const { off = () => 0, right = () => 0, says = () => ({}) } = more;
    const high = (d) => (d + from) * tan(deg) + off(d);
    const to = onward(
      onward(p, course + 180, nm * 1852),
      course + 90,
      right(nm * 1852),
    );
    const altFt = GROUND_FT + high(nm * 1852) / 0.3048;
    return [
      { to, altFt, kt: 85 },
      { final: p, course, nm, kt: 68, high, right, says },
    ];
  };

  const [, ECHO, SGB, NOVEMBER, EDFE] = ROUTE.points;

  // The ILS to EDFE's runway 26, made up, as NAV2 receives it.
  const ILS_26 = {
    freqMHz: 110.3,
    hasGlideslope: true,
    glideslopeAngle: 3,
    localizerCourse: 257,
    localizerWidth: 5,
    magvar: 3,
  };
  const onILS = (d, h, right) => ({
    "NAV ACTIVE FREQUENCY:2": 110.3,
    "AUTOPILOT NAV SELECTED": 2,
    "NAV HAS LOCALIZER:2": 1,
    "NAV HAS GLIDE SLOPE:2": 1,
    "NAV RADIAL ERROR:2": (Math.atan(right / (d + 1700)) * 180) / Math.PI,
    "NAV GLIDE SLOPE ERROR:2": (Math.atan(h / (d + 286)) * 180) / Math.PI - 3,
  });
  // Flown by hand: high as the glideslope came in, then on it.
  const ILS_FLOWN = finalTo(EDFE, 260, 6, 3, 286, {
    off: (d) =>
      swell(74, 9200, 1300)(d) -
      swell(9, 5200, 900)(d) +
      swell(5, 3000, 700)(d),
    right: (d) => swell(130, 9000, 1500)(d) - swell(70, 5600, 1200)(d),
    says: onILS,
  });

  // The flight to EDFE: against the wind, around on the third leg and to
  // the runway, in cruise at kt burning gph.
  const toEDFE = (kt, gph) => [
    { to: ECHO, altFt: 2500, head: 4 },
    { to: SGB, altFt: 4500, head: 14, kt, gph },
    {
      to: beside(SGB, NOVEMBER, 0.5, 0.11, 0.08),
      altFt: 4500,
      head: 11,
      kt,
      gph,
    },
    { to: NOVEMBER, altFt: 3500, head: 11 },
    { to: beside(EDFE, EDFE, 0, 0.03, 0.02), altFt: 1500, kt: 100, head: 2 },
    ...finalTo(EDFE, 260, 1.8, 3.4, 20, {
      off: (d) => swell(9, 3200, 500)(d) - swell(3, 1700, 400)(d),
    }),
    { fpm: 160, kias: 58, past: 280, right: -2 },
  ];

  // A circuit at the start, each with its landing, down a path of deg, by
  // off(d) higher.
  const circuit = (fpm, kias, past, right, bounced, deg, off) => [
    { to: beside(START, START, 0, 0.02, -0.03), altFt: 1000 },
    { to: beside(START, START, 0, 0.012, 0.06), altFt: 1000, kt: 95 },
    ...finalTo(START, 290, 1.6, deg, 80, { off }),
    { fpm, kias, past, right, bounced },
  ];

  // The airports where both land, with their runway.
  const LANDED_ON = [
    [FACILITIES[0], runwayFrom(START, "11-29", 290, 800, 20)],
    [
      FACILITIES[4],
      Object.assign(runwayFrom(EDFE, "8-26", 260, 1400, 30), {
        secondaryILSFrequency: ILS_26,
      }),
    ],
  ].map(([fac, runway]) => Object.assign({}, fac, { runways: [runway] }));

  /**
   * The flight along legs, landed and stopped, see wholeFlightSteps, with
   * the next route then, see track.
   */
  function landed(app, legs, next = null) {
    const { sender, get, values } = app;
    values["FUEL TOTAL QUANTITY"] = 140 / LITRES_PER_GALLON;
    values["BRAKE PARKING POSITION"] = 0;
    // Nothing is handed over: no SkyDemonConnect runs here.
    sender.measured.keeper.keep = () => {};
    sender.measured.airport = ({ lat }) =>
      Promise.resolve(LANDED_ON.find((fac) => Math.abs(fac.lat - lat) < 0.1));
    track(app, TAXI_OUT.concat(wholeFlightSteps(get, legs)), next);
    sender.seen = { flew: true, at: null };
    // As its set-up sees the landing.
    sender.setup.landing = 1;
  }

  // The file's second route, back, which SkyDemonConnect hands out as the
  // aircraft landed at its start.
  const BACK = Object.assign({}, ROUTE, {
    id: "r2",
    name: "EDFE-EDKB",
    routeNumber: 2,
    follows: "r",
    points: [EDFE, Object.assign({}, SGB), ROUTE.points[0]],
    alternate: { code: "EDKV", lat: 50.4056, lon: 6.5289, levelFt: 4500 },
    loads: ROUTE.loads.map((l) =>
      l.fuel ? Object.assign({}, l, { amount: 120 }) : l,
    ),
  });

  /**
   * In the air on the third leg, the route sent and the cockpit set up at
   * its start, the fuel and payload loaded.
   */
  async function flying(app) {
    const { sender, get, values } = app;
    await sentAtStart(app);
    values["BRAKE PARKING POSITION"] = 0;
    track(app, TAXI_OUT.concat(flightSteps(get)));
    sender.seen = { flew: true, at: null };
    sender.showCanLoad();
    sender.refreshPage();
  }

  /**
   * After a flight to EDFE, with a route from there next: one that began in
   * the air unless setUp, so that no cockpit was set up yet.
   */
  async function landedAtStop(app, setUp = true) {
    const { sender } = app;
    if (setUp) {
      await sentAtStart(app);
    } else {
      withRoute(app, ROUTE);
    }
    landed(app, toEDFE(116, 8), {
      route: BACK,
      facs: [FACILITIES[4], FACILITIES[2], FACILITIES[0]],
    });
    sender.lastId = BACK.id;
    sender.sentId = BACK.id;
    sender.say("Handed to the avionics at 15:34Z");
    sender.showCanLoad();
    sender.refreshPage();
  }

  /** The flight in the air along legs, see wholeFlightSteps, of route. */
  async function flyingAlong(app, legs, route = ROUTE) {
    const { sender, get, values } = app;
    await sentAtStart(app, route);
    values["BRAKE PARKING POSITION"] = 0;
    values["FUEL TOTAL QUANTITY"] = 140 / LITRES_PER_GALLON;
    const steps = wholeFlightSteps(get, legs.concat({ air: true }));
    track(app, TAXI_OUT.concat(steps));
    sender.seen = { flew: true, at: null };
    sender.showCanLoad();
    sender.refreshPage();
  }

  // An ILS from the east to EDFE, made up, loaded in the G1000 at NOVEMBER:
  // its points, and what the route plugin tells of it, see approachText there.
  const TAGIL = { lat: 50.02, lon: 8.9 };
  const OSPAK = { lat: 49.99, lon: 8.79 };
  const ILS =
    "_49.9900_8.7900_ILS_110.30_IFSW_257_3.0" +
    "_80_FRANK_TAGIL.257.R.10m.400_EDFE_26_ILS 26";

  /**
   * In the air on that ILS, flying to its point to along legs, with the CDI on
   * GPS, its frequency on NAV1 and the minimums set.
   */
  async function flyingILS(app, to, phase, legs) {
    const { sender, get, values } = app;
    Object.assign(values, {
      "GPS DRIVES NAV1": 1,
      "AUTOPILOT NAV SELECTED": 1,
      "L:WT_MINIMUMS_MODE": 1,
      "DECISION ALTITUDE MSL": 640,
    });
    sender.planTold = Object.assign(
      {
        text:
          ROUTE.id +
          "~" +
          to +
          "~~4_ILS 26~0-3~.TAGIL_50.0200_8.9000~.OSPAK_49.9900_8.7900" +
          "~4_49.9620_8.6500",
        at: Date.now(),
      },
      get("proceduresApart")(ROUTE.id + "~~~4o300_5a200~" + phase + ILS),
    );
    await flyingAlong(app, toEDFE().slice(0, 4).concat(legs));
    // Tapped, and flip-flopped to the active.
    sender.setup.takeOwn("nav1s", 110.3);
    values["NAV ACTIVE FREQUENCY:1"] = 110.3;
    // As each second.
    for (let look = 0; look < 3; look++) {
      sender.lookAtApproach(sender.planHeard().approach);
    }
  }

  // What the page says of a route saved during the flight, away from its
  // start, as Sender.offer says it.
  const OFFERED = "New route: not in the avionics yet";

  // With less fuel than planned, its parking brake off: a set-up loads none.
  const LESS_FUEL = {
    "BRAKE PARKING POSITION": 0,
    "FUEL TANK LEFT MAIN QUANTITY": 40 / LITRES_PER_GALLON,
    "FUEL TANK RIGHT MAIN QUANTITY": 40 / LITRES_PER_GALLON,
    "FUEL TOTAL QUANTITY": 80 / LITRES_PER_GALLON,
    "PAYLOAD STATION WEIGHT:1": 85 * LBS_PER_KG,
    "PAYLOAD STATION WEIGHT:2": 72 * LBS_PER_KG,
    "PAYLOAD STATION WEIGHT:4": 15 * LBS_PER_KG,
  };

  // Said once SkyDemonConnect no longer answers.
  const NO_ANSWER =
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS";

  /** route saved during the flight, away from its start, see OFFERED. */
  function offered(app, route = ROUTE, facs = FACILITIES) {
    const { sender } = app;
    withRoute(app, route, facs);
    sender.lastId = ROUTE.id;
    sender.say(OFFERED);
    // As Sender.offer leaves it: the cockpit set-up waits for the start.
    sender.waiting = { start: true };
    sender.showCanLoad();
    sender.refreshPage();
  }

  // A route of many short legs, planned without a climb or a descent.
  const MANY = [
    ["ECHO", 50.7, 7.3, 2500],
    ["LINZ", 50.57, 7.28, 2500],
    ["NEUWI", 50.43, 7.46, 2500],
    ["KOBEL", 50.35, 7.6, 3500],
    ["RHENS", 50.27, 7.64, 3500],
    ["BOPPA", 50.23, 7.59, 3500],
    ["GOARS", 50.15, 7.72, 3500],
    ["LORCH", 50.05, 7.8, 5500],
    ["BINGE", 49.96, 7.9, 5500],
    ["KREUZ", 49.84, 7.87, 5500],
    ["ALZEY", 49.75, 8.12, 5500],
    ["WORMS", 49.63, 8.36, 5500],
    ["NOVEM", 49.85, 8.7, 3500],
  ];
  const WINDING = Object.assign({}, ROUTE, {
    routeCount: 1,
    formRoutes: undefined,
    points: [ROUTE.points[0]].concat(
      MANY.map(([, lat, lon, levelFt]) => ({
        lat,
        lon,
        levelFt,
        type: "ReportingPoint",
      })),
      ROUTE.points[4],
    ),
    performance: Object.assign({}, ROUTE.performance, {
      climbFpm: 0,
      descentFpm: 0,
    }),
  });

  // ROUTE as SimBrief's plan for IFR, imported, of which it is all of the
  // file.
  const IMPORTED = Object.assign({}, ROUTE, {
    routeCount: 1,
    formRoutes: undefined,
    vfr: false,
    procedures: {
      sid: "TESTA1N",
      sidVia: "TESTU",
      sidTo: "TESTA",
      runway: "29",
      star: "TESTO2B",
      via: "TESTO",
      starTo: "TESTE",
      arrivalRunway: "26",
    },
  });

  // The same with the points of its SID and its STAR, made up, whose ends are
  // the route's: for avionics that tell no flight plan.
  const TESTU = { lat: 50.76, lon: 7.09 };
  const XX512 = { lat: 50.69, lon: 7.14 };
  const XX524 = { lat: 50, lon: 8.7 };
  const TESTE = { lat: 49.97, lon: 8.8 };
  /** points, by ident, as SkyDemonConnect tells them. */
  const wayText = (points) =>
    Object.entries(points)
      .map(([ident, p]) => `.${ident}_${p.lat.toFixed(4)}_${p.lon.toFixed(4)}`)
      .join("~");
  const DRAWN = Object.assign({}, IMPORTED, {
    points: ROUTE.points.map((p) =>
      p === ECHO || p === NOVEMBER ? Object.assign({}, p, { name: "" }) : p,
    ),
    procedures: Object.assign({}, IMPORTED.procedures, {
      sidPoints: wayText({ TESTU, XX512, TESTA: ECHO }),
      starPoints: wayText({ TESTO: NOVEMBER, XX524, TESTE }),
    }),
  });
  const DRAWN_IDENTS = [null, "TESTA", null, "TESTO", null];

  // Its SID and its STAR loaded in the avionics, their points made up, the
  // STAR that of another AIRAC cycle, as the route plugin tells them.
  const PROCEDURES_TOLD = {
    text:
      IMPORTED.id +
      "~1~~~0~.TESTU_50.7600_7.0900~.TESTA_50.7300_7.2000~1-3" +
      "~.TESTO_50.0000_8.7000~.TESTE_49.9700_8.8000~4",
    procedures:
      IMPORTED.id +
      "~1_2_TESTA1N_TESTA_29~6_7_TESTO3B_TESTO_26" +
      "~1o100_2b300-200ku210_6b400-300ku250_7a250",
  };

  // A file of several routes with names as long as they get, and MSFS's
  // airfield missing where one ends.
  const LONG_ROUTES = [
    "Bad Neuenahr-Ahrweiler - Aschaffenburg-Großostheim",
    "Aschaffenburg-Großostheim - Rothenburg ob der Tauber",
    "Rothenburg ob der Tauber - Donaueschingen-Villingen",
    "Donaueschingen-Villingen - Bad Neuenahr-Ahrweiler",
  ];
  const LONG_ROUTE = Object.assign({}, ROUTE, {
    name: LONG_ROUTES[0],
    routeCount: LONG_ROUTES.length,
    formRoutes: LONG_ROUTES.map((name, i) => ({ number: i + 1, name })),
    noAirfield:
      "MSFS has no airfield at the destination of route 1," +
      " the nearest is EDFC, 5.2 NM",
    points: ROUTE.points.map((p, i) =>
      Object.assign({}, p, {
        name: [
          "BAD NEUENAHR-AHRWEILER",
          "AUTOBAHNKREUZ BAD NEUENAHR",
          "SIEGBURG",
          "SCHLOSS JOHANNISBERG BEI GEISENHEIM",
          "ASCHAFFENBURG-GROSSOSTHEIM",
        ][i],
      }),
    ),
  });

  // What SkyDemonConnect made of an aircraft, see aircraft.Result, made up.
  const CREATED = {
    file: "D-EXXX.aircraft",
    folder: "C:\\Users\\Pilot\\Documents\\SkyDemonConnect\\Aircraft",
    skydemonFolder: "C:\\Users\\Pilot\\Documents\\SkyDemon\\Aircraft",
    handbook: [
      "every lever arm, all 0, and the envelope, empty: weight and balance means nothing until they are in",
      "the climb, descent and cruise performance, for the placeholders",
      "the equipment, PBN codes and Mode S address",
    ],
    fromSim: [
      "registration D-EXXX",
      "ICAO type C172",
      "2 tanks, 200.6 L",
      'cruise speed 124 kt true, as the profile "MSFS"',
    ],
    fromSimBrief: null,
    measured: [],
    defaults: ["taxi fuel 1 gal, landing fuel 0 gal"],
    simBrief: "no SimBrief user is set in the tray's Settings",
  };

  // The tanks of an aircraft that keeps the fuel it has, see loadedParts.
  const OWN_FUEL = [
    "FUEL TANK LEFT MAIN QUANTITY",
    "FUEL TANK RIGHT MAIN QUANTITY",
  ];

  /** ROUTE with litres of fuel and loads, each its name and kg. */
  function loaded(litres, loads) {
    return Object.assign({}, ROUTE, {
      loads: [{ name: "Fuel", fuel: true, amount: litres }].concat(
        Object.keys(loads).map((name) => ({
          name,
          fuel: false,
          amount: loads[name],
        })),
      ),
    });
  }

  // The two aircraft of the balances, see balancetest: the trainer is ROUTE's,
  // and a larger tourer.
  const TRAINER = loaded(140, {
    Pilot: 85,
    "Front Passenger": 72,
    Baggage: 15,
  });
  const HEAVY = loaded(140, {
    Pilot: 85,
    "Front Passenger": 80,
    "Rear Passengers": 105,
    Baggage: 15,
  });
  const TOURER = {
    aircraft: { name: "Test Tourer 36", registration: "D-EXXA" },
    profile: Object.assign({}, ROUTE.profile, {
      emptyKg: 1060,
      maxKg: 1655,
      envelopeMaxKg: 1655,
      fuelCapacity: 280,
      fuelUnusable: 0,
    }),
    performance: Object.assign({}, ROUTE.performance, {
      taxiFuel: 0,
      entries: [
        { levelFt: 0, kt: 148, burn: 61 },
        { levelFt: 8000, kt: 158, burn: 61 },
      ],
      climbKias: 105,
      climbBurn: 70,
      descentKias: 140,
      descentBurn: 50,
    }),
  };
  const TOURER_VARS = Object.assign({}, AIRCRAFT, AWAY, {
    "FUEL TANK LEFT MAIN CAPACITY": 37,
    "FUEL TANK RIGHT MAIN CAPACITY": 37,
    "EMPTY WEIGHT": 1060 * LBS_PER_KG,
    "MAX GROSS WEIGHT": 1655 * LBS_PER_KG,
  });
  const LATER = Object.assign(
    loaded(263.9, {
      Pilot: 90,
      "Front Passenger": 80,
      "Rear Passengers": 150,
      Baggage: 80,
    }),
    TOURER,
  );

  // A flight of 3 h 25 min, to Cannes, which burns the fuel ahead of the baggage.
  const SOUTH = Object.assign(
    loaded(263.9, {
      Pilot: 90,
      "Front Passenger": 80,
      "Rear Passengers": 140,
      Baggage: 88,
    }),
    TOURER,
    {
      name: "EDKB-LFMD",
      routeCount: 1,
      formRoutes: undefined,
      alternate: undefined,
      levelFt: 6500,
      points: [ROUTE.points[0]].concat(
        [
          ["NANCY", 48.69, 6.22, 6500],
          ["DOLE", 47.04, 5.43, 6500],
          ["VALEN", 44.92, 4.97, 7500],
          ["MARTI", 43.45, 5.22, 5500],
        ].map(([name, lat, lon, levelFt]) => ({
          name,
          lat,
          lon,
          levelFt,
          type: "ReportingPoint",
        })),
        {
          lat: 43.5464,
          lon: 6.9542,
          aerodrome: true,
          type: "Aerodrome",
          name: "CANNES MANDELIEU",
        },
      ),
    },
  );
  const SOUTH_FACILITIES = [FACILITIES[0]].concat(
    SOUTH.points
      .slice(1, -1)
      .map(({ name, lat, lon }) => ({ icao: "W      " + name, lat, lon })),
    {
      icao: "A      LFMD ",
      lat: 43.5464,
      lon: 6.9542,
      altitude: 3.96,
      runways: [{ elevation: 3.96 }],
      frequencies: [],
    },
  );

  /**
   * route offered, with its balance as SkyDemonConnect answers it: that of
   * balance.golden.json of the name, see render.js. The answer for the fields
   * is of the trainer within its limits alone.
   */
  function balanced(app, name, route, facs) {
    offered(app, route, facs);
    if (route !== TRAINER) {
      app.sender.fieldLooks.start("", app.sender.flight);
    }
    const answer = window.balanceAnswers[name];
    app.sender.balance.set({ id: route.id, answer });
  }

  window.screenshotStates = {
    // Before the flight: saved during it, away from its start, so not
    // sent yet; the cockpit set-up waits for the start.
    plan: {
      widths: [936, 1280],
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup: offered,
    },
    // The same with what the route is planned with and where the fuel and
    // payload go, below a tap, and the takeoff's runway in water, with the
    // pilot's own distances, one just changed.
    "plan-expanded": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup(app) {
        const { view } = app;
        offered(app);
        withFields(
          app,
          { from: IN_WATER },
          { 0: { state: "water", why: "picked" } },
        );
        app.sender.fieldLooks.own = { takeoffM: 660, landingM: 0 };
        app.sender.fieldLooks.tell();
        // As measured in a flight before.
        app.sender.cruiseKept.set({
          levels: [{ altFt: 4500, kt: 109, gph: 9.1, minutes: 24 }],
          lbsPerGallon: 6,
        });
        view.toggle("about");
        view.toggle("fuel");
        view.toggle("own");
        view.openField = 0;
        view.showFields();
      },
    },
    // A route of many legs without figures of the climb and the descent: its
    // altitudes are steps.
    winding: {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup: (app) =>
        offered(
          app,
          WINDING,
          [FACILITIES[0]].concat(
            MANY.map(([ident, lat, lon]) => ({
              icao: "W      " + ident,
              lat,
              lon,
            })),
            FACILITIES[4],
          ),
        ),
    },
    // The balance as planned: outside from some time on, also in two columns,
    // too heavy all along, and outside only with less fuel than is left.
    "balance-leaves": {
      widths: [936, 1280],
      simVars: TOURER_VARS,
      setup: (app) => balanced(app, "leaves", SOUTH, SOUTH_FACILITIES),
    },
    "balance-heavy": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup: (app) => balanced(app, "heavy", HEAVY),
    },
    "balance-later": {
      widths: TABLET,
      simVars: TOURER_VARS,
      setup: (app) => balanced(app, "later", LATER),
    },
    // Inside, with its table, below a tap, also in two columns, above the
    // runways.
    "balance-open": {
      widths: [936, 1280],
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup(app) {
        balanced(app, "inside", TRAINER);
        app.view.toggle("balance");
      },
    },
    // At the start, cold and dark; then with the battery on; then the
    // avionics, for three seconds.
    battery: {
      widths: TABLET,
      simVars: COLD,
      setup: (app) => waiting(app, {}, 0),
    },
    avionics: {
      widths: TABLET,
      simVars: COLD,
      setup: (app) => waiting(app, { "ELECTRICAL MAIN BUS VOLTAGE": 24 }, 0),
    },
    starting: {
      widths: TABLET,
      simVars: COLD,
      setup: (app) =>
        waiting(
          app,
          {
            "ELECTRICAL MAIN BUS VOLTAGE": 24,
            "ELECTRICAL AVIONICS BUS VOLTAGE": 24,
          },
          3,
        ),
    },
    // The route sent and the cockpit set up at its start.
    cockpit: {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await sentAtStart(app);
        app.sender.refreshPage();
      },
    },
    // The same in the air, opened with a tap, the heading bug set to the
    // runway since, with all the set-up did, and its switches.
    "cockpit-expanded": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await flying(app);
        app.sender.bugSaid.set("Heading bug 110°, runway 11");
        app.view.pick("cockpit");
        app.view.toggle("setup");
        app.view.toggle("tools");
      },
    },
    // At the start with two of the switches off: the fuel and payload are the
    // pilot's to load.
    "switched-off": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const { sender } = app;
        sender.loadsSwitch.on.set(false);
        sender.setup.loadsOn = false;
        sender.nextSwitch.on.set(false);
        await sentAtStart(app);
        sender.showCanLoad();
        sender.refreshPage();
      },
    },
    // In the air on the third leg, after the route was sent and the
    // cockpit set up at its start, the destination's frequencies open by
    // themselves and its ATIS tapped, also in a wide window, on a day whose
    // sun sets soon after the landing.
    flight: {
      widths: [936, 1280],
      simVars: Object.assign({}, AIRCRAFT, SOLSTICE),
      async setup(app) {
        await flying(app);
        // As Tuner says it.
        app.sender.tuned.set({
          of: "atis 126.105",
          text: "COM2 standby 126.105",
          warn: false,
        });
      },
    },
    // The same with no usable fuel left at the destination, which the status
    // line says, as on every page.
    "low-fuel": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await flying(app);
        const at = app.values["E:ZULU TIME"];
        track(
          app,
          Array.from({ length: 70 }, (_, i) => ({
            "E:ZULU TIME": at + i,
            "FUEL TOTAL QUANTITY": 13 / LITRES_PER_GALLON,
          })),
        );
        app.sender.refreshPage();
      },
    },
    // The same with a METAR of the destination's own.
    arriving: {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await flying(app);
        // The alternate's grass runway, picked, is too short.
        withOwnMetar(app, "EDFE 151450Z 24010KT 9999 SCT045 14/05 Q1018", {
          to: OWN_LANDING,
          alternate: sums("picked", [RWY_25L, RWY_25R, ...OTHERS]),
        });
      },
    },
    // The same in worse weather: too much crosswind, low clouds, and the
    // altimeter not yet at the QNH there.
    weather: {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await flying(app);
        const { sender, get, values } = app;
        withOwnMetar(app, "EDFE 151450Z 18014KT 3000 BR BKN008 14/13 Q1021", {
          to: sums("wind", [
            needed(
              without("26", "asphalt, wet, 0.2 % down", 1400, 1, -14, ""),
              [760, 310, 1090],
              [],
            ),
            without("08", "asphalt, wet, 0.2 % up", 1400, -1, 14, TAILWIND),
          ]),
        });
        const live = Object.assign({}, sender.live.get());
        // For this alone: the set-up would tell of it, too.
        const set = values["KOHLSMAN SETTING MB:1"];
        values["KOHLSMAN SETTING MB:1"] = 1015;
        live.metar.warns = get("metarWarnings")(
          sender.fieldLooks,
          sender.details.get(),
          live.metar,
        );
        values["KOHLSMAN SETTING MB:1"] = set;
        sender.live.set(live);
      },
    },
    // The same flight above the altitude planned: it descends earlier.
    above: {
      widths: TABLET,
      simVars: AIRCRAFT,
      setup: (app) =>
        flyingAlong(app, [
          { to: ECHO, altFt: 2500, head: 4 },
          { to: SGB, altFt: 4500, head: 14 },
          {
            to: beside(SGB, NOVEMBER, 0.4, 0, 0),
            altFt: 4500,
            head: 11,
          },
        ]),
    },
    // The same flight on the last leg, on the way to the alternate: that
    // is the next point.
    diverted: {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const turned = beside(NOVEMBER, EDFE, 0.4, 0, 0);
        const near = beside(turned, ROUTE.alternate, 0.7, 0, 0);
        await flyingAlong(app, [
          { to: ECHO, altFt: 2500, head: 4 },
          { to: SGB, altFt: 4500, head: 14 },
          { to: NOVEMBER, altFt: 3500, head: 11 },
          { to: turned, altFt: 3500, head: 4 },
          { to: near, altFt: 3500, head: 14 },
        ]);
      },
    },
    // The same flight, with an approach with a hold loaded in the G1000,
    // made up as its points are: the pilot log follows the avionics, and the
    // landing's runway is the approach's, against the wind.
    approach: {
      widths: [936, 1280],
      simVars: AIRCRAFT,
      async setup(app) {
        app.sender.planTold = {
          text:
            ROUTE.id +
            "~3~~4_RNAV GPS 08 LPV~0-3~.TAGIL_49.9300_8.3600_h~.OSPAK_49.9450_8.5000" +
            "~4_49.9600_8.6300",
          procedures: ROUTE.id + "~~~4o300ku210_5o200",
          at: Date.now(),
        };
        await flying(app);
        withOwnMetar(
          app,
          "EDFE 151450Z 24007KT 9999 SCT045 14/05 Q1018",
          { to: AGAINST },
          { deg: 240, kt: 7 },
        );
      },
    },
    // An ILS loaded, on the way to its first point: its card.
    ils: {
      widths: [936, 1280],
      simVars: AIRCRAFT,
      setup: (app) =>
        flyingILS(app, 4, "na", [
          { to: beside(NOVEMBER, TAGIL, 0.5, 0, 0), altFt: 3500, head: 3 },
        ]),
    },
    // The same ahead of its final approach fix, the CDI on GPS still.
    "ils-warn": {
      widths: TABLET,
      simVars: AIRCRAFT,
      setup: (app) =>
        flyingILS(app, 5, "nf", [
          { to: TAGIL, altFt: 3000, head: 3 },
          { to: beside(TAGIL, OSPAK, 0.7, 0, 0), altFt: 2000, kt: 95 },
        ]),
    },
    // The same way in with avionics that tell of no approach, e.g. a GTN: the
    // ILS that NAV1's standby is on.
    "ils-radio": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const { sender, get, values } = app;
        await flyingAlong(
          app,
          toEDFE()
            .slice(0, 4)
            .concat([
              { to: TAGIL, altFt: 3000, head: 3 },
              { to: beside(TAGIL, OSPAK, 0.7, 0, 0), altFt: 2000, kt: 95 },
            ]),
        );
        withFields(app);
        sender.fieldLooks.place(1, LANDED_ON[1], "EDFE");
        values["NAV STANDBY FREQUENCY:1"] = 110.3;
        sender.radios.set(get("radiosNow")());
        sender.lookAtApproach("");
      },
    },
    // Taxiing to an IFR flight, its SID and its STAR loaded in the avionics:
    // each named in the pilot log, above its points.
    procedures: {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const { sender, values } = app;
        await sentAtStart(app, IMPORTED);
        values["BRAKE PARKING POSITION"] = 0;
        values["FUEL TOTAL QUANTITY"] = 140 / LITRES_PER_GALLON;
        sender.planTold = Object.assign({ at: Date.now() }, PROCEDURES_TOLD);
        track(app, TAXI_OUT);
        sender.refreshPage();
      },
    },
    // The same with avionics that tell no flight plan, e.g. a GTN: the SID and
    // the STAR of SimBrief's plan, the GPS on its way to the SID's first point.
    "procedures-simbrief": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const { sender, values } = app;
        await sentAtStart(app, DRAWN);
        values["BRAKE PARKING POSITION"] = 0;
        values["FUEL TOTAL QUANTITY"] = 140 / LITRES_PER_GALLON;
        values["GPS WP PREV ID"] = "RW29";
        values["GPS WP NEXT ID"] = "TESTU";
        sender.planLog.way.alone = true;
        track(app, TAXI_OUT);
        sender.refreshPage();
      },
    },
    // The same flight past the STAR's first point, from which the GPS flies
    // another one.
    "procedures-other": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        app.sender.planLog.way.alone = true;
        const testi = { lat: 49.98, lon: 8.45 };
        await flyingAlong(
          app,
          [
            { to: TESTU, altFt: 2000, gps: ["RW29", "TESTU"] },
            { to: XX512, altFt: 2500, gps: ["TESTU", "XX512"] },
            { to: ECHO, altFt: 3000, head: 4, gps: ["XX512", "TESTA"] },
            { to: SGB, altFt: 4500, head: 14, gps: ["TESTA", "SGB"] },
            { to: NOVEMBER, altFt: 3500, head: 11, gps: ["SGB", "TESTO"] },
            {
              to: beside(NOVEMBER, testi, 0.4, 0, 0),
              altFt: 3000,
              head: 8,
              gps: ["TESTO", "TESTI"],
            },
          ],
          DRAWN,
        );
      },
    },
    // The first flight's page Plan: below what SimBrief planned what the
    // avionics have.
    "procedures-plan": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await sentAtStart(app, IMPORTED);
        app.sender.procedures.set(PROCEDURES_TOLD.procedures);
        app.view.pick("plan");
        app.sender.refreshPage();
      },
    },
    // As approach, in an aircraft that burns from one tank at a time, on its
    // left one for long: time to change.
    tanks: {
      widths: [1280],
      simVars: AIRCRAFT,
      errors: ["[SkyDemonConnect] Change tanks: left 51.7, right 69.3 L"],
      async setup(app) {
        const { sender, values } = app;
        await flying(app);
        let tanks = "";
        for (let s = 0; s <= 65; s++) {
          const left = 13.8 - (8.4 * s) / 3600;
          Object.assign(values, {
            "E:SIMULATION TIME": s,
            "FUEL LEFT QUANTITY": left,
            "FUEL TANK LEFT MAIN QUANTITY": left,
            "FUEL RIGHT QUANTITY": 18.3,
            "FUEL TANK RIGHT MAIN QUANTITY": 18.3,
          });
          tanks = sender.watch.tanks.look(sender.tracker, 1, "L", 6);
        }
        sender.live.set(Object.assign({}, sender.live.get(), { tanks }));
      },
    },
    // At the destination, the engine running still: the flight summed up,
    // and the file's next route from there, sent, with what to do for it,
    // above its pilot log.
    landed: {
      widths: [936, 1280],
      simVars: AIRCRAFT,
      setup: (app) => landedAtStop(app),
    },
    // The same after a flight that began in the air, the engine still running:
    // the cockpit isn't set, which a tap does.
    "landed-cockpit": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await landedAtStop(app, false);
        app.view.pick("cockpit");
      },
    },
    // The same down an ILS, firmly landed after a bounce: what each costs.
    "landed-ils": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        await sentAtStart(app);
        landed(app, [
          ...toEDFE(116, 8).slice(0, 4),
          ...ILS_FLOWN,
          { fpm: 270, kias: 62, past: 420, right: 4, bounced: true },
        ]);
        app.sender.refreshPage();
      },
    },
    // The same after the last landing, the engine stopped, flown at another of
    // SkyDemon's cruise profiles than planned with, the points of the route
    // unfolded: in US gallons, whose heads are the widest.
    "landed-expanded": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const { sender, view } = app;
        const performance = Object.assign({}, ROUTE.performance, {
          cruise: "65 % (23/2300)",
          others: [
            ["55 % (21/2100)", 104, 26.4],
            ["75 % (25/2500)", 121, 35],
          ].map(([cruise, kt, burn]) => ({
            cruise,
            trueAirspeed: true,
            entries: [{ levelFt: 0, kt, burn }],
          })),
        });
        const route = Object.assign({}, ROUTE, {
          fuelShown: "USG",
          performance,
        });
        await sentAtStart(app, route);
        landed(app, toEDFE(126, 9.4).concat({ off: true }));
        sender.sent.set(false);
        sender.say(
          "EDKB-EDFE flown. For the next flight, save its route in SkyDemon",
        );
        sender.refreshPage();
        view.toggle("points");
      },
    },
    // At the stop, the engine started for the way back: a tap looks back at
    // the flight there, whose pilot log has no more than its summary.
    "looked-back": {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const { sender, view } = app;
        await sentAtStart(app);
        landed(app, toEDFE(116, 8).concat({ off: true }), {
          route: BACK,
          facs: [FACILITIES[4], FACILITIES[2], FACILITIES[0]],
        });
        track(app, [
          { "E:ZULU TIME": zulu(16, 30), "ENG COMBUSTION:1": 1 },
          { "E:ZULU TIME": zulu(16, 30) + 1 },
        ]);
        sender.refreshPage();
        view.pick("flight");
        view.lookAt(1);
      },
    },
    // After four circuits without a route.
    circuits: {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, {
        "TOTAL WEIGHT": 767 * LBS_PER_KG + 10 * 6 + 170,
      }),
      setup(app) {
        const { sender, get } = app;
        sender.away = false;
        sender.flight = 1;
        // As the sim's search would find it.
        const info = get("facilityInfo")(FACILITIES[0]);
        sender.airports.look = (took) => took("EDKB", "BONN-HANGELAR", info);
        sender.update(null, false, false, "");
        landed(app, [
          ...circuit(240, 62, 110, 1, false, 3.6, swell(-22, 1500, 500)),
          ...circuit(190, 60, 230, 3, true, 3.8, swell(24, 2700, 500)),
          ...circuit(310, 54, 60, -8, false, 3.5, swell(-34, 1100, 500)),
          ...circuit(130, 57, 280, -1.4, false, 3.7, swell(4, 1900, 500)),
        ]);
        sender.airports.nameLanding();
        sender.refreshPage();
        sender.aircraft.set(get("ownLoads")());
      },
    },
    // Taxiing out at the start with 80 L of fuel, as the set-up loaded
    // none, the parking brake being off, nor set NAV1's active, which
    // this aircraft ignores: the check before takeoff of the fuel and
    // payload it holds.
    taxi: {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, LESS_FUEL),
      ignored: ["K:NAV1_RADIO_SET_HZ"],
      errors: [
        "[SkyDemonConnect] cockpit set-up: NAV1 117.20 SGB (SIEGBURG) not taken by this aircraft",
        "[SkyDemonConnect] Before takeoff: fuel 80.0 L, planned 140.0 L",
      ],
      async setup(app) {
        const { sender } = app;
        await sentAtStart(app);
        track(app, TAXI_OUT);
        // In the rain, from an intersection.
        withFields(
          app,
          {
            from: sums(
              "wind",
              [needed(rwy29(", wet"), [480, 260, 640], [], 250), RWY_11],
              ["wet not counted for the takeoff: no figure for it"],
            ),
          },
          { 0: { state: "wet", why: "rain", lessM: 250 } },
        );
        sender.showCanLoad();
        sender.checkTaxi();
        sender.refreshPage();
      },
    },
    // Taxiing out with less fuel than planned, as the route was saved anew
    // after the set-up, which left the transponder's code as it was.
    "taxi-new-route": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, LESS_FUEL, {
        "TRANSPONDER CODE:1": 4512,
      }),
      errors: [
        "[SkyDemonConnect] Before takeoff: fuel 80.0 L, planned 140.0 L",
      ],
      async setup(app) {
        const { sender, view } = app;
        await sentAtStart(app);
        track(app, TAXI_OUT);
        sender.checkTaxi();
        sender.sent.set(false);
        sender.sentId = "before";
        offered(app);
        sender.waiting = null;
        sender.say("New route: the avionics still have the old one");
        sender.refreshPage();
        view.pick("cockpit");
      },
    },
    // The same, then without SkyDemonConnect, which had opened the form of a
    // flight plan.
    "no-answer": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, LESS_FUEL),
      errors: [
        "[SkyDemonConnect] Before takeoff: fuel 80.0 L, planned 140.0 L",
      ],
      async setup(app) {
        const { sender, view } = app;
        await sentAtStart(app);
        track(app, TAXI_OUT);
        sender.checkTaxi();
        sender.files.say(
          "VATSIM: opened in your usual browser at 14:20Z; log in there," +
            " check the plan and file it",
          "ok",
        );
        sender.failing = NO_ANSWER;
        sender.route = null;
        sender.canSend.set(false);
        sender.canLoad.set(false);
        sender.canFile.set(false);
        sender.sent.set(false);
        sender.say(NO_ANSWER);
        sender.refreshPage();
        view.pick("plan");
      },
    },
    // Taxiing out too, all as planned, but SkyDemon not connected.
    "not-connected": {
      widths: [1280],
      simVars: Object.assign({}, AIRCRAFT, {
        "FUEL TOTAL QUANTITY": 140 / LITRES_PER_GALLON,
      }),
      async setup(app) {
        const { sender } = app;
        await sentAtStart(app);
        track(app, TAXI_OUT);
        sender.skyDemonStatus.set(
          "SkyDemon isn't connected: Go Flying, Connect to X-Plane",
        );
        sender.refreshPage();
      },
    },
    // At the flight's start on the ground at EDDK, the newest route,
    // saved before it, starting 5.6 NM away: no route for this flight,
    // named by EDDK in the pilot log, the cockpit set up for EDDK alone,
    // the aircraft's own fuel and weight.
    "no-route": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY, {
        "TOTAL WEIGHT": 767 * LBS_PER_KG + 10 * 6 + 170,
      }),
      async setup(app) {
        const { sender, get } = app;
        withRoute(app);
        // Nothing is asked of a route that doesn't count.
        sender.fieldLooks.start("", sender.flight);
        sender.lastId = ROUTE.id;
        sender.decidedFor = ROUTE.id;
        sender.elsewhere = ROUTE.id;
        sender.airports.from = "EDDK";
        sender.waiting = { start: true, savedBefore: true };
        sender.say(sender.notSentText(ROUTE));
        sender.setup.tick(() => true, false);
        await sender.saySetup(
          sender.setup.set(
            get("airportRoute")(EDDK),
            EDDK,
            [],
            () => true,
            false,
            "your newest route starts 5.6 NM away",
          ),
        );
        sender.showCanLoad();
        sender.refreshPage();
        sender.aircraft.set(get("ownLoads")());
      },
    },
    // Import latest SimBrief plan, which asks whether to replace the one
    // the pilot changed.
    "import-asks": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      async setup(app) {
        const { sender } = app;
        offered(app);
        sender.importer.post = () =>
          Promise.resolve({
            text:
              "SimBrief's plan EDKB-EDFE is already imported as SimBrief.flightplan," +
              " and you changed it in SkyDemon since (e.g. fuel or payload)." +
              " Replace it with SimBrief's plan?",
            brief: "You changed the imported plan in SkyDemon. Replace it?",
            ask: "q",
          });
        await sender.importSimBrief();
      },
    },
    // The plan imported, for IFR with a SID and a STAR, opened in SkyDemon.
    "import-saved": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      async setup(app) {
        const { sender } = app;
        offered(app, IMPORTED);
        const answers = [
          {
            text:
              "Saved SimBrief's plan EDKB-EDFE, made 5 minutes ago, as" +
              " SimBrief.flightplan in SkyDemon's Routes folder: open it in" +
              " SkyDemon. It is now the route the avionics and the EFB app" +
              " get.\n\nSID TESTA1N via TESTU to TESTA (runway 29)," +
              " STAR TESTO2B via TESTO to TESTE.\nNo aircraft of its" +
              " registration in SkyDemon: pick the aircraft in SkyDemon.",
            brief:
              "SimBrief EDKB-EDFE imported, made 5 minutes ago.\nNo aircraft" +
              " of its registration in SkyDemon: pick the aircraft in SkyDemon.",
            opens: true,
          },
          {
            text: "Handed to SkyDemon on the PC: its window may be behind MSFS.",
          },
        ];
        sender.importer.post = () => Promise.resolve(answers.shift());
        await sender.importSimBrief();
        await sender.openInSkyDemon();
        // An aircraft without figures, on the runways SimBrief planned.
        const none = (why, ends) =>
          Object.assign(sums(why, ends), {
            by: "",
            source: "",
            reason: "No distances known for a Test Trainer 172: enter your own",
          });
        withFields(app, {
          known: Object.assign({}, KNOWN, {
            by: "",
            book: { takeoffM: 0, landingM: 0 },
          }),
          from: none("planned", [rwy29(""), RWY_11]),
          to: none("planned", [
            without("26", "asphalt, 0.2 % down", 1400, 9, -4, ""),
          ]),
          alternate: none(
            "wind",
            [RWY_25R, ...OTHERS].map((r) =>
              Object.assign({}, r, {
                verdict: "none",
                steps: null,
                reason: "",
              }),
            ),
          ),
        });
      },
    },
    // The runways drawn as the other states don't have them.
    runways: {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup(app) {
        offered(app);
        withFields(
          app,
          { from: SHORT_STRIP, to: DISPLACED, alternate: LONG },
          { 0: { state: "wet", why: "rain" } },
        );
      },
    },
    // A file of four routes with long names, another than the one handed
    // out picked, and an import from SimBrief that failed.
    "file-routes": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup(app) {
        const { sender } = app;
        offered(app, LONG_ROUTE);
        // Runways MSFS says little of, the air not known, and none at all.
        const EARTH = without(
          "29",
          "surface not known, as grass, slope not known",
          550,
          null,
          null,
          "",
        );
        withFields(app, {
          from: sums(
            "longest",
            [
              Object.assign(
                needed(
                  Object.assign(EARTH, { surface: "" }),
                  [560, 0, 750],
                  [],
                ),
                { coolM: 490 },
              ),
            ],
            [
              "wind not known, none counted",
              "temperature not known, 15 to 30 °C counted",
              "pressure not known, 1013 hPa counted",
            ],
          ),
          to: null,
          alternate: Object.assign(sums("", []), {
            reason: "No runway known",
          }),
        });
        sender.pickFileRoute(3);
        sender.importer.say(
          "Couldn't reach SimBrief: check the internet connection, then try again.",
          "warn",
        );
      },
    },
    // The route SkyDemon had open, saved over the plan imported since.
    "saved-over": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, AWAY),
      setup: (app) =>
        offered(
          app,
          Object.assign({}, ROUTE, {
            savedOver:
              "SkyDemon saved EDKB-EDFE over your SimBrief plan EDKB-EDLN." +
              " Close it in SkyDemon, then import again.",
          }),
        ),
    },
    // Load, of which an aircraft that keeps its own fuel took the payload
    // alone, its mass above the maximum, then found as it taxies out.
    "load-partly": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, {
        "TOTAL WEIGHT": 1129 * LBS_PER_KG,
      }),
      ignored: OWN_FUEL,
      errors: [
        "[SkyDemonConnect] Fuel and payload of EDKB-EDFE only partly loaded",
        "[SkyDemonConnect] Before takeoff: fuel 37.9 L, planned 140.0 L",
      ],
      async setup(app) {
        const { sender, view, values } = app;
        withRoute(app);
        sender.showCanLoad();
        await sender.loadNewest();
        values["BRAKE PARKING POSITION"] = 0;
        track(app, TAXI_OUT);
        sender.checkTaxi();
        sender.refreshPage();
        view.pick("plan");
      },
    },
    // At the start, a set-up without the fuel and payload, as the parking
    // brake is off: why, beside Load.
    "not-loaded": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, { "BRAKE PARKING POSITION": 0 }),
      async setup(app) {
        const { sender } = app;
        await sentAtStart(app);
        sender.showCanLoad();
        sender.refreshPage();
      },
    },
    // At the start, a set-up of which the aircraft took little, without
    // its fuel and payload, as the parking brake is off, of which it then
    // takes the payload alone, and a switch SkyDemonConnect didn't turn.
    "setup-not-taken": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, { "BRAKE PARKING POSITION": 0 }),
      ignored: OWN_FUEL.concat([
        "K:NAV1_RADIO_SET_HZ",
        "K:COM_RADIO_SET_HZ",
        "K:1:XPNDR_SET",
        "K:HEADING_BUG_SET",
      ]),
      errors: [
        "[SkyDemonConnect] cockpit set-up: Heading bug 125° not taken by this aircraft",
        "[SkyDemonConnect] cockpit set-up: COM1 CTAF 122.605 not taken by this aircraft",
        "[SkyDemonConnect] cockpit set-up: NAV1 117.20 SGB (SIEGBURG) not taken by this aircraft",
        "[SkyDemonConnect] cockpit set-up: Transponder 7000 not taken by this aircraft",
        "[SkyDemonConnect] Fuel and payload of EDKB-EDFE only partly loaded",
      ],
      async setup(app) {
        const { sender } = app;
        await sentAtStart(app);
        sender.showCanLoad();
        await sender.loadNewest();
        sender.setupSwitch.status.set(
          "Not changed (SkyDemonConnect didn't answer)",
        );
        sender.refreshPage();
      },
    },
    // Create SkyDemon aircraft, with what it made.
    created: {
      widths: TABLET,
      simVars: AIRCRAFT,
      async setup(app) {
        const { sender, view } = app;
        await sentAtStart(app);
        sender.creator.result.set(CREATED);
        sender.creator.say("Created on the PC at 14:32Z", "ok");
        sender.refreshPage();
        view.toggle("tools");
      },
    },
    // SkyDemon routes off in SkyDemonConnect's tray: its answer says so.
    "routes-off": {
      widths: TABLET,
      simVars: Object.assign({}, AIRCRAFT, {
        "TOTAL WEIGHT": 767 * LBS_PER_KG + 10 * 6 + 170,
      }),
      setup({ sender, get }) {
        sender.away = false;
        sender.flight = 1;
        // A flight without a route: named by EDKB, where the aircraft
        // stands, as the sim's search would find it, with the aircraft's
        // own fuel and weight; no cockpit set-up with SkyDemon routes off.
        sender.airports.look = (took) => took("EDKB");
        sender.update(
          null,
          false,
          false,
          "SkyDemon routes are off: tick them in Settings and restart",
        );
        sender.refreshPage();
        sender.aircraft.set(get("ownLoads")());
      },
    },
  };
})();
