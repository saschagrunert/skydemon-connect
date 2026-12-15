  // ---- shared: cockpit ----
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

  // The SimVars that tell the avionics' power, see avionicsPowered, with
  // their units and their names in powerSummary, which powerSignal reads
  // them by, and the general panel's circuit, which only powerSignals and
  // powerSummary tell: it has power with the battery, before the avionics
  // do.
  const POWER_SIGNALS = [
    ["ELECTRICAL AVIONICS BUS VOLTAGE", "volts", "avionics bus"],
    ["CIRCUIT AVIONICS ON", "bool", "avionics circuit"],
    ["ELECTRICAL MAIN BUS VOLTAGE", "volts", "main bus"],
    ["AVIONICS MASTER SWITCH:1", "bool", "avionics master"],
    ["CIRCUIT GENERAL PANEL ON", "bool", "general panel"],
  ];

  // What counts as the avionics' power, see avionicsPowered, for the log.
  const POWER_RULE =
    "powered from the avionics bus at " +
    AP_POWER_V +
    " V, the avionics circuit on, or, where neither had power yet, the main bus at " +
    AP_POWER_V +
    " V with the avionics master switch on";

  /**
   * Whether the avionics, and with them the autopilot and the radios,
   * have power: by their bus's voltage, or the avionics circuit,
   * whichever the aircraft's electrical system has, else by the main
   * bus's voltage with the avionics master switch on, for an aircraft
   * whose own electrical system fills neither, as far as seen: not once
   * either had power in this flight, busSeen, see avionicsBusSeen, e.g.
   * as its avionics bus is off by a switch or breaker of its own.
   * Without, they may drop the key events.
   * @param {boolean} busSeen
   */
  function avionicsPowered(busSeen) {
    return (
      powerSignal("avionics bus") >= AP_POWER_V ||
      !!powerSignal("avionics circuit") ||
      (!busSeen &&
        powerSignal("main bus") >= AP_POWER_V &&
        !!powerSignal("avionics master"))
    );
  }

  /**
   * Whether the aircraft's own electrical system fills the avionics bus
   * or circuit: either has power now, the bus 1 V or more.
   */
  function avionicsBusSeen() {
    return (
      powerSignal("avionics bus") >= 1 || !!powerSignal("avionics circuit")
    );
  }

  /**
   * The SimVar of POWER_SIGNALS named label there, in its unit, now: a
   * switch or circuit 1 while on. NaN where the sim gives none.
   * @param {string} label
   */
  function powerSignal(label) {
    for (const [name, unit, l] of POWER_SIGNALS) {
      if (l === label) {
        return Number(SimVar.GetSimVarValue(name, unit));
      }
    }
    return NaN;
  }

  /**
   * What the SimVars of POWER_SIGNALS say, as text for the log, e.g.
   * "ELECTRICAL AVIONICS BUS VOLTAGE 0 V, CIRCUIT AVIONICS ON 0, …":
   * what an aircraft whose avionics never count as powered fills.
   */
  function powerSignals() {
    return POWER_SIGNALS.map(([name, unit]) => {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      const shown = Number.isFinite(v) ? String(Math.round(v * 10) / 10) : "?";
      return name + " " + shown + (unit === "volts" ? " V" : "");
    }).join(", ");
  }

  /**
   * What the SimVars of POWER_SIGNALS say, short, for the page and the
   * log while the cockpit set-up waits for the avionics' power: a
   * voltage in whole volts, a switch or circuit on or off, e.g.
   * "avionics bus 0 V, avionics circuit off, main bus 24 V, …"; and key,
   * which changes only as a voltage reaches 1 V or AP_POWER_V, or falls
   * below, or a switch or circuit turns, so that a voltage wavering by a
   * little says nothing new: { text, key }.
   */
  function powerSummary() {
    const text = [];
    let key = "";
    for (const [name, unit, label] of POWER_SIGNALS) {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      if (!Number.isFinite(v)) {
        text.push(label + " ?");
        key += "?";
      } else if (unit === "volts") {
        text.push(label + " " + Math.round(v) + " V");
        key += v >= AP_POWER_V ? "2" : v >= 1 ? "1" : "0";
      } else {
        text.push(label + (v ? " on" : " off"));
        key += v ? "1" : "0";
      }
    }
    return { text: text.join(", "), key };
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
    if (!a || !b || distanceM(a.lat, a.lon, b.lat, b.lon) < 1) {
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

  /**
   * The ICAO type of a facility, by its IcaoValue, else by its ICAO
   * string's first character: "V" for a VOR, "N" for an NDB, "A" for an
   * airport.
   */
  function icaoType(fac) {
    const v = icaoValueOf(fac);
    return v ? String(v.type) : String((fac && fac.icao) || "").charAt(0);
  }

  // The VorTypes without a VOR to tune, by what they are: a DME alone, a
  // TACAN and an ILS.
  const NO_VOR_TYPES = new Map([
    [3, "a DME"],
    [4, "a TACAN"],
    [6, "an ILS"],
  ]);

  /**
   * Whether fac, the facility of a route's point, is a VOR the NAV radios
   * tune, on a frequency of theirs.
   */
  function tunableVor(fac) {
    const f = fac ? Number(fac.freqMHz) : NaN;
    return (
      icaoType(fac) === "V" &&
      f >= NAV_MIN_MHZ &&
      f < NAV_MAX_MHZ &&
      !NO_VOR_TYPES.has(fac.type)
    );
  }

  /**
   * Why the route's point p, its nth, a radio aid, gives the NAV radios
   * no VOR, fac the sim's facility of it, null for none, e.g. as the
   * sim's search found no VOR or NDB there, or didn't answer: "point 12
   * RDG: " and "loaded as a user waypoint", "a TACAN, no VOR", "no
   * frequency" or "frequency 114700, not a NAV one", as read, to 3
   * decimals; "" for a VOR to tune,
   * or an NDB, which is the ADF's. n counts from 1, as SkyDemonConnect's
   * log and the plugin's own do, see nearestFix, from the departure. The
   * point is named by the sim's ident, else by its own for the avionics,
   * ServerPoint's ident, if any: its name comes with it, or not at all.
   * @param {ServerPoint} p
   */
  function vorMiss(p, n, fac) {
    const type = fac ? icaoType(fac) : "U";
    if (type === "N" || tunableVor(fac)) {
      return "";
    }
    const id = type === "V" ? ident(fac) : p.ident;
    const point = "point " + n + (id ? " " + id : "") + ": ";
    if (!fac) {
      return point + "loaded as a user waypoint";
    }
    // A radio aid's facility is a VOR or an NDB: another type would be
    // icaoType's misreading of it, said as the type it read.
    if (type !== "V") {
      return point + "no VOR (ICAO type " + JSON.stringify(type) + ")";
    }
    if (NO_VOR_TYPES.has(fac.type)) {
      return point + NO_VOR_TYPES.get(fac.type) + ", no VOR";
    }
    const f = Number(fac.freqMHz);
    return Number.isFinite(f) && f > 0
      ? point + "frequency " + Number(f.toFixed(3)) + ", not a NAV one"
      : point + "no frequency";
  }

  // How many radio aids noVorText tells of, the line kept short: the
  // set-up's text for SkyDemonConnect ends at the first line that
  // doesn't fit, see setupDoneText.
  const NO_VOR_MAX = 2;

  /**
   * Why route has no VOR the NAV radios tune, fixes the sim's facilities
   * of its points after the first, see SetupFor: why each of its radio
   * aids after the first gives none, see vorMiss, up to NO_VOR_MAX of
   * them, and how many more, else "no VOR on the route".
   * @param {ServerRoute} route
   * @param {any[]} fixes
   */
  function noVorText(route, fixes) {
    const why = [];
    route.points.forEach((p, i) => {
      // The route plugin's fixes end before an airport at the end.
      if (i === 0 || i > fixes.length || !isRadioAid(p)) {
        return;
      }
      const miss = vorMiss(p, i + 1, fixes[i - 1]);
      if (miss) {
        why.push(miss);
      }
    });
    if (why.length === 0) {
      return "no VOR on the route";
    }
    const more = why.length - NO_VOR_MAX;
    return (
      why.slice(0, NO_VOR_MAX).join("; ") +
      (more > 0 ? "; and " + count(more, "more radio aid") : "")
    );
  }

  /**
   * Whether fac, the facility of a route's point, is an NDB the ADF
   * tunes: an NDB's freqMHz is in kHz.
   */
  function tunableNdb(fac) {
    const f = fac ? Number(fac.freqMHz) : NaN;
    return icaoType(fac) === "N" && f >= ADF_MIN_KHZ && f <= ADF_MAX_KHZ;
  }

  /**
   * The VORs and NDBs of fixes, the facilities of a route's points after
   * the first, null for none, in their order, each once: { vors, ndbs }.
   */
  function routeNavaids(fixes) {
    const vors = [];
    const ndbs = [];
    const seen = new Set();
    for (const fac of fixes) {
      const kind = tunableVor(fac) ? vors : tunableNdb(fac) ? ndbs : null;
      if (kind && !seen.has(icaoOf(fac))) {
        seen.add(icaoOf(fac));
        kind.push(fac);
      }
    }
    return { vors, ndbs };
  }

  // The kinds of an airport's frequencies, FacilityFrequencyType's,
  // should an older framework not export them.
  const FREQUENCY =
    sdk.FacilityFrequencyType ||
    /** @type {typeof sdk.FacilityFrequencyType} */ ({
      ATIS: 1,
      Unicom: 3,
      CTAF: 4,
      Ground: 5,
      Tower: 6,
      Clearance: 7,
      Approach: 8,
      Departure: 9,
      Center: 10,
      FSS: 11,
      AWOS: 12,
      ASOS: 13,
    });

  /**
   * The frequency in MHz that mhz, a COM radio's value, tunes, by how
   * 8.33 kHz channels are named: in each block of 25 kHz, from B, the
   * 25 kHz channel B and the 8.33 kHz channels B+5, B+10 and B+15 tune
   * B, B, B+8.33 and B+16.67, e.g. 135.155 tunes 135.150, 132.130
   * 132.125 and 135.160 135.1583. Any other value, e.g. B+20, which
   * names no channel, tunes itself.
   * @param {number} mhz
   */
  function comFrequency(mhz) {
    const khz = Math.round(mhz * 1000);
    const off = khz % 25;
    const tunes = [0, 0, 25 / 3, 50 / 3][off / 5];
    return Math.abs(mhz * 1000 - khz) < 0.01 && tunes !== undefined
      ? (khz - off + tunes) / 1000
      : mhz;
  }

  /**
   * Whether a and b, COM radios' values, are the same frequency: they
   * tune the same, see comFrequency, e.g. 135.150 and the 8.33 kHz
   * channel 135.155, but not 135.160.
   * @param {number} a
   * @param {number} b
   */
  function sameComFrequency(a, b) {
    return Math.abs(comFrequency(a) - comFrequency(b)) < COM_SAME_MHZ;
  }

  /**
   * Whether mhz, a COM radio's value, is on the 25 kHz grid: one of 8.33
   * kHz spacing is not, e.g. 135.155 or 135.160.
   * @param {number} mhz
   */
  function onComGrid(mhz) {
    return Math.abs(mhz * 40 - Math.round(mhz * 40)) < 0.0004;
  }

  /**
   * The value of mhz, one of an airport's frequencies, of all, the
   * values of all of them, as the station publishes it: where the sim's
   * data lists it twice, on the 25 kHz grid and as an 8.33 kHz channel
   * of the same frequency, see sameComFrequency, as at EDAQ its Tower
   * 135.150 and its FSS 135.155, the channel's, 135.155; else mhz.
   * @param {number} mhz
   * @param {number[]} all
   */
  function publishedChannel(mhz, all) {
    const channel = onComGrid(mhz)
      ? all.find((m) => !onComGrid(m) && sameComFrequency(m, mhz))
      : undefined;
    return channel === undefined ? mhz : channel;
  }

  /**
   * The frequencies of airport, a facility of the sim's, of a kind, see
   * FREQUENCY, of any without type, that the COM radios tune, in the
   * sim's order: { mhz, name, type }, name the sim's, e.g. "ATIS DEP",
   * "" without; none without the airport's frequencies. mhz is the
   * published channel, see publishedChannel, of those the radios tune:
   * EDAQ's Tower 135.150 is 135.155.
   * @param {any} airport
   * @param {number} [type]
   */
  function airportFrequencies(airport, type) {
    /** @type {{ mhz: number, name: string, type: number }[]} */
    const all = [];
    for (const f of (airport && airport.frequencies) || []) {
      const mhz = Number(f && f.freqMHz);
      if (f && mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ) {
        all.push({ mhz, name: String(f.name || ""), type: f.type });
      }
    }
    const values = all.map((f) => f.mhz);
    return all
      .filter((f) => type === undefined || f.type === type)
      .map((f) => Object.assign(f, { mhz: publishedChannel(f.mhz, values) }));
  }

  /**
   * The first frequency of airport of a kind, see airportFrequencies, in
   * MHz: NaN without one.
   */
  function airportFrequency(airport, type) {
    const f = airportFrequencies(airport, type)[0];
    return f ? f.mhz : NaN;
  }

  /**
   * What the sim's data has of airport's frequencies, for the log: e.g.
   * "EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground
   * APRON 121.705, Tower TOWER N 118.705", each by its kind as
   * FacilityFrequencyType names it, the sim's name, if any, and its
   * frequency, of all the COM radios tune, in the sim's order, at most
   * FREQS_MAX characters, those that don't fit counted, e.g. "and 4
   * more"; without any, e.g. "EDXY has no COM frequencies in the sim";
   * "" without airport. It tells what the set-up picks from, see
   * departureCalls and departureAtis.
   */
  function frequencyList(airport) {
    const kinds = /** @type {Record<string, unknown>} */ (
      /** @type {unknown} */ (FREQUENCY)
    );
    /** @type {string[]} */
    const all = [];
    for (const f of (airport && airport.frequencies) || []) {
      const mhz = Number(f && f.freqMHz);
      if (!f || !(mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ)) {
        continue;
      }
      const kind =
        Object.keys(kinds).find((k) => kinds[k] === f.type) || "type " + f.type;
      const name = String(f.name || "").trim();
      all.push(kind + (name ? " " + name : "") + " " + comText(mhz));
    }
    if (!airport) {
      return "";
    }
    if (all.length === 0) {
      return ident(airport) + " has no COM frequencies in the sim";
    }
    const head = ident(airport) + "'s frequencies in the sim: ";
    // Room for the count of those left out, e.g. ", and 99 more".
    const room = FREQS_MAX - 16;
    let text = head;
    let n = 0;
    for (const f of all) {
      const next = text + (n > 0 ? ", " : "") + f;
      if (next.length > room) {
        break;
      }
      text = next;
      n++;
    }
    return n < all.length ? text + ", and " + (all.length - n) + " more" : text;
  }

  /** A COM frequency as the radios show it: 121.855. */
  function comText(mhz) {
    return mhz.toFixed(3);
  }

  /** A NAV frequency as the radios show it: 115.00. */
  function navText(mhz) {
    return mhz.toFixed(2);
  }

  /** An ADF frequency in kHz as the radios show it: 340, or 340.5. */
  function adfText(khz) {
    return Number.isInteger(khz) ? String(khz) : khz.toFixed(1);
  }

  /** n, whole, as BCD32, its decimal digits as hex digits. */
  function bcd32(n) {
    return parseInt(String(Math.round(n)), 16);
  }

  /**
   * How many of a thing of the sim's count, at most max, 0 for none or
   * one the sim can't tell: a loop over them ends however many it says.
   * read is SimVar.GetSimVarValue, or the Tracker's.
   * @param {string} name
   * @param {number} max
   * @param {(name: string, unit: string) => any} [read]
   */
  function simCount(name, max, read) {
    const v = read
      ? read(name, "number")
      : SimVar.GetSimVarValue(name, "number");
    const n = Math.round(Number(v));
    return n > 0 ? Math.min(n, max) : 0;
  }

  /**
   * Whether the aircraft's engines all stand still, at least the first
   * looked at, as the live log does.
   */
  function enginesOff() {
    const n = Math.max(1, simCount("NUMBER OF ENGINES", MAX_ENGINES));
    for (let i = 1; i <= n; i++) {
      if (SimVar.GetSimVarValue("ENG COMBUSTION:" + i, "bool")) {
        return false;
      }
    }
    return true;
  }

  /**
   * The fuel and payload the aircraft holds: all tanks together, and the
   * payload of each station and all together, see LoadsHeld.
   * @returns {LoadsHeld}
   */
  function loadsHeld() {
    const n = simCount("PAYLOAD STATION COUNT", MAX_STATIONS);
    /** @type {number[]} */
    const stations = [];
    for (let i = 1; i <= n; i++) {
      stations.push(
        Number(
          SimVar.GetSimVarValue("PAYLOAD STATION WEIGHT:" + i, "pounds"),
        ) || 0,
      );
    }
    const lbs = stations.reduce((a, b) => a + b, 0);
    return { gallons: fuelTotal(), lbs, stations };
  }

  /** The fuel the aircraft holds, all tanks together, in gallons, now. */
  function fuelTotal() {
    return Number(SimVar.GetSimVarValue("FUEL TOTAL QUANTITY", "gallons")) || 0;
  }

  /**
   * The sim's time, in seconds, which stands still while it is paused and
   * runs with its rate; NaN where it can't be read.
   */
  function simTime() {
    return Number(SimVar.GetSimVarValue("E:SIMULATION TIME", "seconds"));
  }

  // The values the cockpit set-up sets, as the sim has them, by their key.
  // Read back within tolerance of what was set, a value was taken. Of a
  // bool: fallback, the SimVar read where name's can't be. A COM radio's
  // receive is its audio panel's button, COM RECEIVE EX1: the mic on a
  // radio needn't turn its button on, so one transmitting with its button
  // off reads off, as a GMA 340 reads it. Where EX1 can't be read, it is
  // COM RECEIVE, which reads on also while the radio transmits: there,
  // the mic's radio reads on.
  const SETUP_VARS = {
    alt: { name: AP_ALTITUDE, unit: "feet", tolerance: AP_STEP_FT / 2 },
    hdg: {
      name: "AUTOPILOT HEADING LOCK DIR:1",
      unit: "degrees",
      tolerance: 0.5,
    },
    crs1: { name: "NAV OBS:1", unit: "degrees", tolerance: 0.5 },
    crs2: { name: "NAV OBS:2", unit: "degrees", tolerance: 0.5 },
    com1: {
      name: "COM ACTIVE FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com1s: {
      name: "COM STANDBY FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com2: {
      name: "COM ACTIVE FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com2s: {
      name: "COM STANDBY FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    com1rx: {
      name: "COM RECEIVE EX1:1",
      fallback: "COM RECEIVE:1",
      unit: "bool",
      tolerance: 0.5,
    },
    com2rx: {
      name: "COM RECEIVE EX1:2",
      fallback: "COM RECEIVE:2",
      unit: "bool",
      tolerance: 0.5,
    },
    nav1: {
      name: "NAV ACTIVE FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    nav1s: {
      name: "NAV STANDBY FREQUENCY:1",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    nav2: {
      name: "NAV ACTIVE FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    nav2s: {
      name: "NAV STANDBY FREQUENCY:2",
      unit: "MHz",
      tolerance: FREQ_TOLERANCE_MHZ,
    },
    adfs: {
      name: "ADF STANDBY FREQUENCY:1",
      unit: "KHz",
      tolerance: ADF_TOLERANCE_KHZ,
    },
    qnh: {
      name: "KOHLSMAN SETTING MB:1",
      unit: "millibars",
      tolerance: QNH_TOLERANCE_HPA,
    },
  };

  // The other side of a radio of SETUP_VARS' key, its standby of an
  // active, its active of a standby: a key of SETUP_VARS, else the
  // SimVar, in the key's unit.
  const RADIO_SIDES = {
    com1: "com1s",
    com1s: "com1",
    com2: "com2s",
    com2s: "com2",
    nav1: "nav1s",
    nav1s: "nav1",
    nav2: "nav2s",
    nav2s: "nav2",
    adfs: "ADF ACTIVE FREQUENCY:1",
  };

  /**
   * The value of the other side of the radio of SETUP_VARS' key now, see
   * RADIO_SIDES, in the key's unit; undefined for a key of none.
   * @param {string} key
   * @returns {number | undefined}
   */
  function radioSide(key) {
    /** @type {string | undefined} */
    const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[key];
    if (!side) {
      return undefined;
    }
    return side in SETUP_VARS
      ? setupVar(side)
      : Number(SimVar.GetSimVarValue(side, SETUP_VARS[key].unit));
  }

  /**
   * How the cockpit set-up waits to read back what it set, its steps,
   * see SetupStep, and its load: a function that waits for p, a set, and
   * then AP_VERIFY_MS, after its own set ended, not after the slowest's,
   * e.g. the autopilot's altitude's steps, see altitudeSet, so that a
   * radio is read before a GTN still booting puts back its own, which
   * the recheck then tells, and a load ends whatever the steps take, see
   * CockpitSetup.inFlight. Sets that end within AP_READ_JOIN_MS of a
   * wait's start, shorter than the wait, share it. Fails as p does,
   * without the wait.
   * @returns {<T>(p: Promise<T>) => Promise<T>}
   */
  function readBacks() {
    /** @type {{ at: number, done: Promise<unknown> } | null} */
    let wait = null;
    return async (p) => {
      const v = await p;
      const at = Date.now();
      if (!wait || at - wait.at > AP_READ_JOIN_MS) {
        wait = { at, done: sleep(AP_VERIFY_MS) };
      }
      await wait.done;
      return v;
    };
  }

  /**
   * Sets steps, see SetupStep, each by its set while live, and reads each
   * back after its own, by after, see readBacks: what each read, its
   * value and its radio's other side, see radioSide, in their order. Each
   * fails as its set does.
   * @param {SetupStep[]} steps
   * @param {() => boolean} live
   * @param {ReturnType<typeof readBacks>} after
   * @returns {Promise<{ got: number, side: number | undefined }>[]}
   */
  function setAndRead(steps, live, after) {
    return steps.map((s) =>
      after(s.set(live)).then(() => ({
        got: setupVar(s.key),
        side: radioSide(s.key),
      })),
    );
  }

  /** The value of SETUP_VARS' key in the sim now. */
  function setupVar(key) {
    /** @type {{ name: string, unit: string, fallback?: string }} */
    const v = SETUP_VARS[key];
    let got = SimVar.GetSimVarValue(v.name, v.unit);
    if (v.fallback && (got === null || got === undefined || isNaN(got))) {
      got = SimVar.GetSimVarValue(v.fallback, v.unit);
    }
    return Number(got);
  }

  /**
   * Whether a and b, values of SETUP_VARS' key, are the same, closer than
   * its tolerance: an angle also across 360.
   */
  function sameSetupVar(key, a, b) {
    const v = SETUP_VARS[key];
    const d = Math.abs(a - b);
    return (v.unit === "degrees" ? Math.min(d, 360 - d) : d) < v.tolerance;
  }

  // The coarser steps, by unit, an aircraft may round a frequency to, and
  // how far that may be off what was set: a radio of 25 kHz channels takes
  // an 8.33 kHz one's 121.855 as 121.850, an ADF of whole kHz 340.5 as
  // 340 or 341, an altimeter of whole hPa 29.93 inHg, 1013.56 hPa, as
  // 1013 or 1014. The altitude, the heading and the courses are set in its steps
  // already.
  /** @type {Record<string, { step: number, near: number }>} */
  const SETUP_STEPS = {
    MHz: { step: 0.025, near: 0.0126 },
    KHz: { step: 1, near: 1 },
    millibars: { step: 1, near: 1 },
  };

  /**
   * Whether got, read back of SETUP_VARS' key, is want rounded by the
   * aircraft to its coarser steps, see SETUP_STEPS: on one, and the one
   * nearest want, which itself is off them. A value off those steps,
   * e.g. one 8.33 kHz channel on, is the pilot's, and one a step away
   * from want, on them, not taken.
   * @param {string} key
   * @param {number} got
   * @param {number} want
   */
  function roundedSetupVar(key, got, want) {
    const s = SETUP_STEPS[SETUP_VARS[key].unit];
    if (!s || Math.abs(got - want) >= s.near) {
      return false;
    }
    const onStep = (/** @type {number} */ v) =>
      Math.abs(v / s.step - Math.round(v / s.step)) < 0.01;
    return onStep(got) && !onStep(want);
  }

  /**
   * A value of SETUP_VARS' key as the page says it, e.g. "121.850", a
   * NAV radio's "115.00".
   */
  function setupVarText(key, value) {
    const unit = SETUP_VARS[key].unit;
    if (unit === "MHz") {
      // A NAV frequency as the NAV lines say it, see navText.
      return value.toFixed(/^nav/.test(key) ? 2 : 3);
    }
    if (unit === "KHz") {
      return value.toFixed(1);
    }
    if (unit === "degrees") {
      return String(Math.round(heading360(value)) || 360).padStart(3, "0");
    }
    if (unit === "bool") {
      return value ? "on" : "off";
    }
    return String(Math.round(value));
  }
  /**
   * A value of step s as the page says it, see setupVarText: the QNH's by
   * its own text, in the unit it is told in, e.g. "29.92 inHg".
   * @param {SetupStep} s
   * @param {number} value
   */
  function stepText(s, value) {
    return s.key === "qnh" ? s.text(value) : setupVarText(s.key, value);
  }

  /**
   * What the cockpit set-up tells the pilot of route: summary, one line
   * of what it set and of what the aircraft didn't take, for the MFD, ""
   * where it set nothing and nothing failed; lines, all it did, set or
   * not, with where each value came from, and why one wasn't set, for the
   * EFB app's page and the log; ok while the aircraft took all it set;
   * parts and failed, the summary's, see setupSummary, for the EFB app's
   * page, which has room for all of it; later, what to tell instead once
   * a value it set changed after its read back, or one not taken at first
   * was set again, see recheck, null where none did: never fails. Its
   * own later is what the set-up's late read again tells after it.
   * again: it set again what the route, saved again in SkyDemon,
   * changed, see CockpitSetup.again; sim, where all its summary names,
   * set or not taken, is of the COM radios, whose frequencies the sim's
   * airport data changed, see simOnly.
   * @typedef {{ summary: string, lines: string[], ok: boolean, route: ServerRoute, parts: [string, string][], failed: string[], later: Promise<SetupTold | null>, again?: boolean, sim?: boolean }} SetupTold
   */

  /**
   * What the cockpit set-up, or a set again, last put in the aircraft:
   * its steps, by key, as read back, the airport at its start; before,
   * the values of SETUP_VARS right before the set-up, by key.
   * @typedef {{ steps: Map<string, SetupStep>, departure: any, vfr: boolean, before: Record<string, number> }} SetupApplied
   */

  /**
   * Whether route is was, the route set up, saved again in SkyDemon,
   * changed or not: the same file's same route, from the same start, see
   * CockpitSetup.again. Its ID changes with its points and level.
   * @param {ServerRoute} route
   * @param {ServerRoute | null} was
   */
  function savedAgain(route, was) {
    if (!was) {
      return false;
    }
    const a = route.points[0];
    const b = was.points[0];
    return (
      route.name === was.name &&
      route.routeNumber === was.routeNumber &&
      (route.savedAt || 0) !== (was.savedAt || 0) &&
      !!a &&
      !!b &&
      Math.abs(a.lat - b.lat) < START_SAME_DEG &&
      Math.abs(a.lon - b.lon) < START_SAME_DEG
    );
  }

  /**
   * Whether the aircraft has flown, as the cockpit set-up takes it, see
   * CockpitSetup.flown: false before it has flown in the flight, and again
   * from a turnaround on, until it flies again; on the ground after a
   * landing before the turnaround, why the set-up waits; else true.
   * @typedef {boolean | string} SetupFlew
   */

  /**
   * How the aircraft stands in a turnaround, by blocks, see Blocks.ground:
   * "on blocks with the engine stopped", the engines of an aircraft with
   * more; of one whose engines were never seen running, e.g. an electric
   * one or a glider, as Blocks.stillStand takes it.
   * @param {Blocks} blocks
   */
  function turnaroundText(blocks) {
    if (!blocks.ran) {
      return (
        "on blocks for " +
        PARKED_S +
        " s with the parking brake set, or for " +
        STILL_S / 60 +
        " min"
      );
    }
    const n = simCount("NUMBER OF ENGINES", MAX_ENGINES);
    return "on blocks with the engine" + (n > 1 ? "s" : "") + " stopped";
  }

  /**
   * Why the cockpit set-up sets up for route in a turnaround, see
   * CockpitSetup.flown, for the log and its state, see armedLine, e.g.
   * "after the landing at EDDP, on blocks with the engine stopped": at
   * the route's start, by the sim's code of its airport, else its
   * ident, if any; how is how the aircraft stands, see turnaroundText.
   * @param {ServerRoute} route
   * @param {string} how
   */
  function turnaroundWhy(route, how) {
    const at = (route.airports || [])[0] || route.points[0].ident || "";
    return "after the landing" + (at ? " at " + at : "") + ", " + how;
  }

  // The ID of the route the cockpit set-up sets up without a route, see
  // airportRoute, before the airport's code: SkyDemonConnect's routes'
  // IDs are hex, never this.
  const AIRPORT_ROUTE = "airport:";

  /**
   * The route the cockpit set-up sets up for where no route counts for
   * the flight, see CockpitSetup.airport: of fac alone, the sim's
   * airport where the aircraft stands, its one point, named e.g. "EDDS,
   * without a route"; VFR, as a flight without a route most likely is,
   * so that COM1's standby, after the field's own frequencies, is its
   * FIS first, see departureCalls; no level, nor loads. Its start is the airport, which the set-up's start
   * test goes by, see whyNot.
   * @returns {ServerRoute}
   */
  function airportRoute(fac) {
    const code = ident(fac);
    return {
      id: AIRPORT_ROUTE + code,
      name: code + ", without a route",
      routeNumber: 0,
      routeCount: 0,
      follows: "",
      points: [
        {
          lat: fac.lat,
          lon: fac.lon,
          levelFt: 0,
          flightLevel: false,
          levelAtEnd: false,
          aerodrome: true,
          type: "Aerodrome",
          ident: code,
        },
      ],
      airports: [code],
      savedAt: 0,
      levelFt: 0,
      flightLevel: false,
      vfr: true,
      aircraft: { name: "", registration: "" },
      loads: [],
      fuelUnit: "",
      fuelShown: "",
      fuelUnitAssumed: false,
      performance: null,
      profile: null,
      cockpitSetup: true,
    };
  }

  /**
   * Whether route is one of airportRoute's, the airport alone, not a
   * route of SkyDemon's.
   * @param {ServerRoute | null | undefined} route
   */
  function airportOnly(route) {
    return !!route && route.id.startsWith(AIRPORT_ROUTE);
  }

  /**
   * A route for the cockpit set-up, with the sim's facilities of its
   * points: departure, the airport at its first point, null without, and
   * fixes, those of the points after it, null for none; noDeparture, why
   * a route that starts at an aerodrome has no departure, once looked up
   * again, see CockpitSetup.withDeparture; renew, of a route sent with a
   * tap on Send after a set-up in the flight, see CockpitSetup.anew;
   * plugin, sent with a tap after a route plugin's set-up while the app
   * had no record of the fuel and payload, see CockpitSetup.loads;
   * turned, its set-up's why tells of the turnaround it sets up in, see
   * turnaroundWhy; tapped, sent with a tap on Send, see anew;
   * afterAirport, a route's after a set-up of the airport alone, see set;
   * fis, the departure's FIS of openAIP's, see CockpitSetup.withFis,
   * null for none.
   * @typedef {{ route: ServerRoute, departure: any, fixes: any[], noDeparture?: string, renew?: SetupRenew, plugin?: boolean, turned?: boolean, tapped?: boolean, afterAirport?: boolean, fis?: { mhz: number, what: string, part: string, name: string, from: string } | null }} SetupFor
   */

  /**
   * A cockpit set-up to start over with a tap on Send, see
   * CockpitSetup.anew: told, that its wait for the avionics' power was
   * logged.
   * @typedef {{ told?: boolean }} SetupRenew
   */

  /**
   * The fuel and payload the aircraft holds, see loadsHeld: gallons, all
   * tanks together, lbs, all stations together, and stations, the
   * payload of each, by its index.
   * @typedef {{ gallons: number, lbs: number, stations: number[] }} LoadsHeld
   */

  /**
   * The fuel and payload the app followed since it last set up or loaded
   * them, see CockpitSetup.loads: as it left them, the fuel less what
   * burnt since, see CockpitSetup.lookLoads; ran, the engines ran at the
   * last look; at, the sim time of the last look, in seconds; own, what
   * the pilot changed, null for nothing: now, what the aircraft held as
   * it was first seen, was, the record then, or now null where a route
   * plugin's set-up left no record of them.
   * @typedef {LoadsHeld & { ran: boolean, at: number, own: { now: LoadsHeld | null, was: LoadsHeld | null } | null }} LoadsRecord
   */

  /**
   * The avionics' fuel totalizer, which the cockpit set-up sets once it
   * loaded the fuel, see CockpitSetup.totalizer: name, of the avionics,
   * e.g. "G1000"; gallons(), the fuel on board as the avionics count it,
   * e.g. all of it or the usable, in US gallons, which what names, e.g.
   * "the usable fuel on board"; set(gallons), sets its fuel remaining,
   * and returns what it set, e.g. "fuel totalizer", or the G3000's
   * "fuel totalizer and fuel on board".
   * @typedef {{ name: string, gallons: () => number, what: string, set: (gallons: number) => string }} FuelTotalizer
   */

  /**
   * A value the cockpit set-up sets: key, of SETUP_VARS; want, as read
   * back; set, how it is set, e.g. by a key event, see keySetter, which
   * never fails; group, the part of the summary it is in, part what it
   * adds there; label, its name as not taken there; keeper, what of the
   * aircraft holds it, e.g. "radio", for a value that went back, see
   * recheck; what, the value as the lines name it, e.g. "COM1 Delivery
   * 121.730", text, how they say a value of it, e.g. "121.730"; line,
   * what the page says once it was taken, notTaken once it wasn't.
   * result: "set", "not" or "" for changed meanwhile, once read back,
   * see readStep; got, what was read back, shown, the line said of it
   * since, and back, what the aircraft put back, or held as one not
   * taken at first, once set again, see recheck; byKnob: a KAS 297B's
   * knob clicked to set it, stepped: its key event's steps moved it but
   * stopped short, near: the nearest its steps reach, taken as want, see
   * altitudeSet, or the sim's sea-level pressure of the QNH's, see
   * qnhSteps, and inHg, the QNH told in inHg, unselected: the avionics'
   * altitude select still not initialised after it, see altitudeNudged.
   * Of the set-up, see attempt:
   * held, what the aircraft held right before the flight's first set-up
   * of it, see CockpitSetup.ownHeld; of it and of a set again, see
   * CockpitSetup.again, side, what the other side of its radio held at
   * the read back, see radioSide, which the late read again tells the
   * aircraft's own and the pilot's flip by, see recheckPass, and a set
   * again a fresh side's change by.
   * @typedef {{ key: string, want: number, set: (live: () => boolean) => Promise<unknown>, group: string, part: string, label: string, keeper: string, what: string, text: (v: number) => string, line: string, notTaken: string, result?: string, got?: number, shown?: string, back?: number, byKnob?: boolean, stepped?: boolean, near?: number, inHg?: boolean, unselected?: boolean, held?: number, side?: number, follows?: { key: string, vor: string } }} SetupStep
   */

  /**
   * Sets up the cockpit for a route at its start, as the route plugin
   * loads it by itself there, or the EFB app sends it so: the fuel and
   * payload, the COM radios to the departure's ATIS and the frequencies
   * the pilot calls first there, see comSteps, the NAV radios to the
   * route's first VORs, see navaidSteps, the ADF's standby to its first
   * NDB, the heading bug to the first leg's course, the course selectors
   * to the course in to their VORs, see courseSteps, the altimeter to
   * QNH, and the autopilot's altitude to its level. Once a flight, so
   * that what the pilot sets after it stays, e.g. a clearance, also with
   * a route saved anew, but anew once the pilot sends the route with a
   * tap, see anew; only on the ground at the start, before the
   * aircraft has flown, or in a turnaround after a landing, on blocks
   * with every engine stopped, which starts it over, see flown, and
   * while on: the switch on the EFB app's page,
   * which SkyDemonConnect keeps and tells with each answer. Each value
   * is set whatever the aircraft held, also one the pilot set before,
   * e.g. while the route waited for the switch, the start or the end of
   * a taxi, or in a flight started with the avionics on: in the seconds
   * after the avionics' power came, the aircraft changes its own as it
   * boots, e.g. a GTN restoring its frequencies, which can't be told
   * from the pilot's. One whose radio or data is missing is left out,
   * said in its line. Without power for the
   * avionics yet, as cold and dark, the route waits for it to last, see
   * tick and watchPower. What it set is read back, and twice more a
   * while later, see recheck, each of which sets again, once, what didn't
   * stay or wasn't taken: one the pilot sets after the last stays. Each
   * step it takes is in state, which SkyDemonConnect logs as it changes:
   * never one that no longer holds. The fuel loaded sets the avionics'
   * fuel totalizer too, where it has one, see setTotalizer.
   */
  class CockpitSetup {
    /**
     * @param {() => FacilityLoader | null} [facLoader] the sim's facility
     * loader, null without one yet, to look the departure up again by:
     * see withDeparture.
     */
    constructor(facLoader) {
      this.facLoader = facLoader || (() => null);
      // fisAt: openAIP's FIS at an airport, see openaipFis, a test's.
      this.fisAt = openaipFis;
      // on: the switch, as SkyDemonConnect's last answer had it. The
      // rest is the flight's, see reset, set here too for their types.
      this.on = true;
      // looking: a set-up looks for its departure, see setUp.
      this.looking = false;
      /** @type {{ for: SetupFor, why: string } | null} */
      this.parked = null;
      this.generation = 0;
      this.polls = 0;
      this.waitedAt = 0;
      this.signals = "";
      this.state = "";
      this.done = false;
      this.why = "";
      this.armed = "";
      /** @type {boolean | null} */
      this.powered = null;
      this.stable = false;
      this.busSeen = false;
      this.poweredAtStart = false;
      this.power = { text: "", key: "" };
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.stableTimer = null;
      /** @type {SetupFor | null} */
      this.waiting = null;
      /** @type {{ w: SetupFor, current: () => boolean } | null} */
      this.againFor = null;
      this.againSeq = 0;
      /** @type {{ id: string, renew: SetupRenew, anew: boolean, plugin: boolean } | null} */
      this.tap = null;
      /** @type {SetupFor | null} */
      this.lookingAnew = null;
      // onNotAnew: told why a set-up to start over with a tap gave up,
      // see giveUp, e.g. "taxiing"; the EFB app's Sender notifies.
      /** @type {(why: string) => void} */
      this.onNotAnew = (why) =>
        console.log("[SkyDemonConnect] Cockpit not set up anew: " + why);
      // loading: the EFB app's load running, with Load or a load again,
      // until its read back ended, null without, also in a route plugin:
      // a set-up waits for it, and the record isn't followed meanwhile,
      // see loadsLanded and lookLoads.
      /** @type {() => Promise<unknown> | null} */
      this.loading = () => null;
      // totalizer: the avionics' fuel totalizer, null without, as in the
      // EFB app, see setTotalizer; a route plugin gives its avionics'.
      /** @type {() => FuelTotalizer | null} */
      this.totalizer = () => null;
      // altInitialized: whether the avionics' altitude select is
      // initialised, see altitudeSet, null where that can't be told, as
      // in the EFB app; a route plugin gives its avionics'.
      /** @type {() => boolean | null} */
      this.altInitialized = () => null;
      /** @type {{ done: Promise<unknown>, end: () => void } | null} */
      this.putting = null;
      this.reset();
    }

    /**
     * Forgets the route waiting, for the avionics' power or another
     * reason, if it is route's, or any with none, and what it waited for,
     * see why, but what was set up; a set again waiting, see againFor,
     * too, if it is route's, or any with none. With why, why it is forgotten, e.g.
     * "the flight was left", state says so and the log too, else state
     * goes; park keeps it to be set up again once that ends, see rearm,
     * but not one sent with a tap to start over a set-up it would keep,
     * see keepsEarlier: that one gives up, see giveUp, as nothing checks
     * the aircraft meanwhile.
     * @param {ServerRoute | null} [route]
     * @param {string} [why]
     * @param {boolean} [park]
     */
    forget(route, why, park) {
      // A set again waiting is forgotten too: another route may take
      // over. One queued or running only gives up for another route, see
      // set, as each route comes here first, also one saved again.
      const a = this.againFor;
      if (a && (!route || a.w.route.id === route.id)) {
        this.againFor = null;
      }
      const w = this.waiting;
      if (!w || (route && w.route.id !== route.id)) {
        return;
      }
      if (park && why && w.renew && this.keepsEarlier()) {
        this.parked = null;
        this.giveUp(w, why);
        return;
      }
      this.waiting = null;
      this.why = "";
      this.parked = park && why ? { for: w, why } : null;
      if (why) {
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            " forgotten: " +
            why +
            (park ? "; armed again once it is the route again" : ""),
        );
      }
      if (!this.done) {
        this.state = why
          ? "Cockpit set-up forgot " + w.route.name + ": " + why
          : "";
      }
    }

    /**
     * Sets up again for the route parked, see forget, once route, the
     * newest, is it again, nothing set up in this flight, or it was sent
     * with a tap on Send to start over, see anew, and none waits:
     * said in the log and state, see armedLine. Only the EFB app calls
     * it, see its Sender.keepSetup.
     * @param {ServerRoute | null} route
     */
    rearm(route) {
      const p = this.parked;
      if (!p || this.waiting || (this.routeRan() && !p.for.renew) || !route) {
        return;
      }
      if (route.id !== p.for.route.id) {
        return;
      }
      this.parked = null;
      this.waiting = Object.assign({}, p.for, { route });
      this.armed = "armed again after " + p.why;
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          route.name +
          ": " +
          this.armed,
      );
    }

    /**
     * The line of state that tells the route waiting and why it is set
     * up, e.g. "For SimBrief EDSB-EDDS: sent by itself at its start", ""
     * without.
     * @param {SetupFor | null} w
     */
    armedLine(w) {
      return w && this.armed ? "\nFor " + w.route.name + ": " + this.armed : "";
    }

    /** Starts over, for a new flight. */
    reset() {
      // over: done, tried or given up in this flight. stable: the
      // avionics' power lasted, see watchPower, false while they have
      // none; busSeen: the avionics bus or circuit had power, see
      // avionicsPowered; loads: the fuel and payload the app followed
      // since it last set up or loaded them in this flight, see
      // LoadsRecord, null before: taken by a set-up that loads none
      // where there is none yet, and at the end of each load, see
      // takeLoads, followed by lookLoads. polls counts the
      // flight's polls; stableTimer is the timer that tells once the
      // avionics' power lasted, null without. waiting: the route to
      // set up for once the avionics have power, null without; told: a
      // wait for power was logged in this flight, since waitedAt, by
      // Date.now, and signals: its power signals, see powerSignals, as
      // logged after SETUP_SIGNALS_MS, "" before.
      // state: what it does or did, as text, its first line a summary,
      // for the page and SkyDemonConnect's log, "" before it waits or
      // tells anything, see attempt; done: that state is what it set up,
      // see setupDoneText, not why it waits or didn't; why: why the route
      // waiting isn't set up now, e.g. "taxiing", "" while it waits for
      // the avionics' power or none waits.
      // generation counts the flights, and the set-ups started over, see
      // startOver, so that a set-up of the flight before, or one started over,
      // says nothing more; parked: a route forgotten for a
      // reason that may end, { for, why }, see forget and rearm, null
      // without, as a new flight sends its route anew; armed is why the
      // route waiting is set up, see armedLine; powered whether the
      // avionics had power at the last look, null before, and power what
      // their power signals said as their key last changed, see
      // powerSummary.
      // applied: what the set-up, or a set again, last put in the
      // aircraft, null before; setupRoute: the route set up, or saved
      // again since, null before; againFor: a set again waiting for the
      // set-up to have run, the switch, the start or the end of a taxi,
      // null without, againWhy what it last waited for; againRun: the
      // set again running, which the next waits for; againSeq counts
      // the flights and the routes that took over, see forgetAgain, so
      // that a set again queued or running then gives up. See again.
      // latest: what the set-up, or a set again, last told, see attempt,
      // null before: only its recheck tells, see recheck.
      // freqs: the departure's frequencies in the sim, as the set-up
      // looked them up, see frequencyList, for SkyDemonConnect's log, ""
      // before.
      /** @type {SetupApplied | null} */
      this.applied = null;
      /** @type {SetupTold | null} */
      this.latest = null;
      this.freqs = "";
      /** @type {ServerRoute | null} */
      this.setupRoute = null;
      /** @type {{ w: SetupFor, current: () => boolean } | null} */
      this.againFor = null;
      this.againWhy = "";
      /** @type {Promise<unknown>} */
      this.againRun = Promise.resolve();
      this.againSeq = (this.againSeq || 0) + 1;
      this.generation++;
      this.looking = false;
      this.parked = null;
      this.armed = "";
      // landing: the landing, as Blocks counts them, the set-up started
      // over after, see flown, 0 before one; turnedAt: the landing whose
      // turnaround it took, see flown, and rearmedAt the one whose newest
      // route was looked at, see rearms, 0 before; legFrom: where the leg
      // flown to that landing began, the first takeoff of Blocks.takeoffs
      // from legStart on, none for a flight started in the air, see
      // flewFrom; legStart, the next leg's first; turnText: how the
      // aircraft stands in the turnaround, see turnaroundText, as of the
      // last look after a landing, "" before.
      this.landing = 0;
      /** @type {string} */
      this.turnText = "";
      this.turnedAt = 0;
      this.rearmedAt = 0;
      /** @type {{ lat: number, lon: number }[]} */
      this.legFrom = [];
      /** @type {number} */
      this.legStart = 0;
      this.powered = null;
      this.power = { text: "", key: "" };
      this.over = false;
      this.stable = false;
      this.busSeen = false;
      this.flightStarts();
      /** @type {LoadsRecord | null} */
      this.loads = null;
      // putting: the set-up's load in flight, from its sends until its
      // read back ended, see putLoadsIn, with done, which resolves then,
      // and end, which resolves it, null without: the record isn't
      // followed meanwhile, and a set-up waits for it, see loadsLanded.
      // One of the flight before ends at once.
      if (this.putting) {
        this.putting.end();
      }
      /** @type {{ done: Promise<unknown>, end: () => void } | null} */
      this.putting = null;
      // tap: the tap on Send to take in by the next set of its route,
      // see anew, null without; lookingAnew: the route waiting whose
      // set-up to start over looks for its departure, see setUp, null
      // without.
      this.tap = null;
      this.lookingAnew = null;
      // ownHeld: what the aircraft held, by key, right before the
      // flight's first set-up that set it, never replaced, also not by a
      // set-up started over, see startOver; ownBack: the values it put back,
      // or held as one not taken at first, after it was set, by key, all
      // the flight's: the late read again tells the aircraft's own by
      // them, see recheckPass.
      /** @type {Map<string, number>} */
      this.ownHeld = new Map();
      /** @type {Map<string, number[]>} */
      this.ownBack = new Map();
      this.polls = 0;
      this.unpowered();
      /** @type {SetupFor | null} */
      this.waiting = null;
      this.told = false;
      this.waitedAt = 0;
      this.signals = "";
      this.state = "";
      this.done = false;
      this.why = "";
      // arrivals: the destinations whose arrival presets were taken on in
      // this flight, by arrivalKey, arrivalFails how often each failed,
      // and arrivalFor the ID of the route they were last asked for, the
      // newest, "" before: see arrive.
      /** @type {Set<string>} */
      this.arrivals = new Set();
      /** @type {Map<string, number>} */
      this.arrivalFails = new Map();
      this.arrivalFor = "";
      // airportAt: the landing, as landing counts them, 0 for the
      // flight's start, whose turnaround the airport where the aircraft
      // stands was looked for in, to set up without a route, see airport,
      // -1 for none yet; turnLooked: the landing whose turnaround was
      // looked at, see turnaroundNew, 0 before.
      this.airportAt = -1;
      this.turnLooked = 0;
    }

    /**
     * Whether the aircraft stands in a turnaround not looked at yet, see
     * flown, by blocks: true once a turnaround, at its first call there,
     * so that the caller decides then whether a route counts at the
     * stand, see airport. Call it after flown.
     * @param {Blocks} blocks
     */
    turnaroundNew(blocks) {
      const g = blocks.ground;
      if (
        !g ||
        this.landing === 0 ||
        g.landing !== this.landing ||
        this.turnedAt !== g.landing ||
        this.turnLooked === g.landing
      ) {
        return false;
      }
      this.turnLooked = g.landing;
      return true;
    }

    /**
     * Starts the set-up over as the aircraft moved on the ground, without
     * having flown, farther than NEAR_START_M from where the caller last
     * decided which route counts, e.g. as MSFS put it at another airport
     * within the flight: where a set-up ran, as after a landing, see
     * afterLanding, so that the new place sets up once, as at a start;
     * else a route's set-up waiting waits on as usual, but one of the
     * airport alone, of the place left, is forgotten. Either way the
     * airport where the aircraft stands now may set up without a route,
     * see airport. Returns whether it started over.
     */
    moved() {
      this.airportAt = -1;
      if (this.over) {
        this.afterLanding();
        return true;
      }
      if (this.waiting && airportOnly(this.waiting.route)) {
        this.forget(this.waiting.route, "the aircraft moved");
      }
      return false;
    }

    /**
     * Whether a route's set-up ran in this flight, see over: not one of
     * the airport alone, see airportRoute, after which a route still sets
     * up, see set.
     */
    routeRan() {
      return this.over && !airportOnly(this.setupRoute);
    }

    /**
     * Whether airport would look for the airport where the aircraft
     * stands now, by flew and tapped as there: so that a caller asks
     * only then.
     * @param {SetupFlew} flew
     * @param {boolean} [tapped]
     */
    airportDue(flew, tapped) {
      return (
        flew === false &&
        !this.looking &&
        onGround() &&
        positionKnown() &&
        (!!tapped ||
          (!this.over && !this.waiting && this.airportAt !== this.landing))
      );
    }

    /**
     * Sets up the cockpit without a route, as no route counts for the
     * flight, e.g. the newest starts elsewhere, see startsElsewhere, or
     * none was saved: for the airport where the aircraft stands, see
     * airportHere and airportRoute, its QNH and COM radios, as a route's
     * set-up sets them at its departure, see attempt, nothing of a
     * route's. Once at the flight's start on the ground before the
     * aircraft has flown, as flew tells, see flown, and once in each
     * turnaround, or after a move on the ground, see moved; not once a
     * set-up ran or waits there; tapped, with a tap on the EFB app's
     * Send, anew, see anew, also after one. It waits, sets, reads back and
     * reads again as a route's set-up does, see set; why tells why, for
     * the log and state, see armedLine. Without an airport there, state
     * says so. Returns what to tell, see attempt.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @param {string} why
     * @param {boolean} [tapped]
     * @returns {Promise<SetupTold | null>}
     */
    async airport(current, flew, why, tapped) {
      const loader = this.facLoader();
      if (!this.airportDue(flew, tapped) || !loader) {
        return null;
      }
      this.airportAt = this.landing;
      const generation = this.generation;
      const radius = NEAR_START_M / METERS_PER_NM + " NM";
      let fac = null;
      let how = "none within " + radius + " of the aircraft";
      try {
        fac = await airportHere(loader, SETUP_LOOKUP_MS);
      } catch (e) {
        how = "no answer to a search within " + radius + ": " + errorText(e);
      }
      if (generation !== this.generation || !current()) {
        return null;
      }
      if (!fac) {
        const not = "Cockpit not set up: no airport where the aircraft stands";
        console.log("[SkyDemonConnect] " + not + ", " + how);
        if (!this.done && !this.waiting) {
          this.state = not + "\nWithout a route: " + how;
        }
        return null;
      }
      const route = airportRoute(fac);
      if (tapped) {
        this.anew(route, false, !!this.over);
      }
      return this.set(route, fac, [], current, flew, why);
    }

    /**
     * Takes in a tap on Send of route, see the EFB app's Sender.sendNow,
     * for its next set, see set: its fuel and payload load by the record
     * as it is then, see loads and loadsPlan, nothing of them taken at
     * the tap. With plugin, tapped after a route plugin's set-up while
     * the app has no record, they don't load, see setUp. With ran, as a
     * set-up ran in this flight, the app's own or a route plugin's, that
     * set-up starts over, but only once it can set: see setUp and
     * startOver. Until then what was set up stays, also its read again,
     * and, should the aircraft taxi, be away from the route's start, have
     * flown or the set-up be turned off before, it stays for good: see
     * giveUp.
     * @param {ServerRoute} route
     * @param {boolean} plugin
     * @param {boolean} ran
     */
    anew(route, plugin, ran) {
      const w = this.waiting;
      const earlier = (this.tap && this.tap.renew) || (w && w.renew);
      this.tap = {
        id: route.id,
        renew: earlier || {},
        anew: ran,
        plugin: plugin || !!(this.tap && this.tap.plugin) || !!(w && w.plugin),
      };
    }

    /**
     * Whether the aircraft has flown, as the set-up takes it, see
     * SetupFlew, by seen, the flight as flightSeen tells it, and blocks,
     * its block times, see Blocks: a turnaround, on blocks after a
     * landing with every engine stopped, is a new start, as the flight's
     * is, until the aircraft flies again: the newest route sets up then
     * at its start, by the same rules, once. Each landing after the
     * aircraft has flown starts the set-up over, once, see afterLanding,
     * as the aircraft slowed after it to taxiing, see Landed.stayed, not
     * at a touch and go or a bounce, which flies on as before, so that a
     * route that comes on the ground after it, e.g. the next of a plan
     * with several landings, sent or loaded as the aircraft taxies in,
     * waits for the turnaround, see setUp. Called with each poll, and as
     * a route comes, before the set-up is told whether it flew.
     * @param {FlightSeen} seen
     * @param {Blocks} blocks
     * @returns {SetupFlew}
     */
    flown(seen, blocks) {
      if (!seen.flew) {
        return false;
      }
      const g = blocks.ground;
      if (!g || !g.stayed) {
        return true;
      }
      if (g.landing !== this.landing) {
        this.landing = g.landing;
        this.afterLanding();
      }
      this.turnText = turnaroundText(blocks);
      // The leg ends at the turnaround: a takeoff after it is the next's.
      if (this.turnedAt !== g.landing) {
        this.legFrom = blocks.takeoffs.slice(this.legStart, this.legStart + 1);
      }
      if (!g.turned) {
        return "after the landing, until " + this.turnText;
      }
      if (this.turnedAt !== g.landing) {
        this.turnedAt = g.landing;
        this.legStart = blocks.takeoffs.length;
      }
      return false;
    }

    /**
     * Whether route starts where the leg flown to the landing began, its
     * first takeoff, see legFrom, within TOOK_OFF_M, e.g. a circuit's,
     * or the route back to the departure after a touch and go at the
     * destination: the leg flown, which no turnaround sets up again,
     * whether or not it was set up at its start. Not the next route from
     * an airfield near the departure, e.g. after a hop of a few NM.
     * @param {ServerRoute} route
     */
    flewFrom(route) {
      const start = route.points[0];
      return this.legFrom.some(
        (p) => distanceM(p.lat, p.lon, start.lat, start.lon) <= TOOK_OFF_M,
      );
    }

    /**
     * Whether the set-up started over after a landing, see flown, and the
     * aircraft is still on the ground since, by blocks, see Blocks.ground,
     * with nothing set up since: what it said or did before is of the
     * route flown. Not in flight after a touch and go.
     * @param {Blocks} blocks
     */
    startedOver(blocks) {
      const g = blocks.ground;
      return (
        !!g && this.landing > 0 && g.landing === this.landing && !this.over
      );
    }

    /**
     * Whether route, the newest, is to be set up now in the turnaround,
     * see flown, by blocks, though it came before it, e.g. saved in
     * SkyDemon in flight for the next leg, or given up as the aircraft
     * flew once more after a landing: at its start, not one from where
     * the leg flown began, see flewFrom, where nothing was set up since
     * and none waits, nor busy, the caller about to set it up itself. Looked at
     * once a turnaround, see turnedAt, the first time a route is there to
     * look at.
     * @param {Blocks} blocks
     * @param {ServerRoute | null} route
     * @param {boolean} busy
     */
    rearms(blocks, route, busy) {
      const g = blocks.ground;
      if (
        !route ||
        !g ||
        g.landing !== this.landing ||
        this.turnedAt !== g.landing ||
        this.rearmedAt === g.landing
      ) {
        return false;
      }
      this.rearmedAt = g.landing;
      return (
        !busy &&
        !this.over &&
        !this.waiting &&
        !this.flewFrom(route) &&
        atStart(route)
      );
    }

    /**
     * Starts the set-up over after a landing, see flown, for the next
     * route, as at the flight's start: what was set up, or set again,
     * what waited, was parked or tapped, and what the aircraft held as its
     * own, see ownHeld, are forgotten, as by reset, as the avionics may
     * boot anew in the turnaround; a set-up of the flight before, or its
     * read again, gives up, see generation. The record of the fuel and
     * payload, see loads, is taken anew of what the aircraft holds, see
     * takeLoads, as for a new leg, so that a change of the pilot's in the
     * leg before, e.g. of the payload before its takeoff, doesn't hold
     * the next leg's load back, but one after the landing, e.g. a refuel
     * at the stand, does; not while a load is in flight, whose end takes
     * it. The avionics' power as watched and the arrival presets stay the
     * flight's. Nothing waits for the route just flown.
     */
    afterLanding() {
      if (this.loads && !this.inFlight()) {
        this.takeLoads();
      }
      this.generation++;
      this.over = false;
      this.looking = false;
      this.lookingAnew = null;
      this.applied = null;
      this.setupRoute = null;
      this.forgetAgain();
      this.againWhy = "";
      this.waiting = null;
      this.parked = null;
      this.tap = null;
      this.armed = "";
      this.ownHeld = new Map();
      this.ownBack = new Map();
      this.told = false;
      this.waitedAt = 0;
      this.signals = "";
      this.state = "";
      this.done = false;
      this.why = "";
    }

    /**
     * Starts the set-up over in this flight for a route sent with a tap
     * on Send, see anew, right before it sets, see setUp: what was set
     * up, or set again, is forgotten, as by reset, so that it sets
     * everything again, as at the route's start; one running, or its read
     * again, gives up, as does one looking for its departure, which may
     * have been the flight's first. The fuel and payload load by the
     * record, see loads, which stays.
     * The avionics' power as watched, the arrival presets, and what the
     * aircraft holds as its own, see ownHeld and ownBack, stay the
     * flight's.
     */
    startOver() {
      this.generation++;
      this.looking = false;
      this.applied = null;
      this.latest = null;
      this.againFor = null;
      this.againWhy = "";
    }

    /**
     * Takes what the aircraft holds as the record of the fuel and
     * payload, see loads, nothing of it the pilot's, and returns it.
     * @returns {LoadsRecord}
     */
    takeLoads() {
      /** @type {LoadsRecord} */
      const r = Object.assign(loadsHeld(), {
        ran: !enginesOff(),
        at: simTime(),
        own: null,
      });
      this.loads = r;
      return r;
    }

    /**
     * Whether a load is in flight, see putting and loading, until its
     * read back ended.
     */
    inFlight() {
      return !!this.putting || !!this.loading();
    }

    /**
     * Marks the set-up's load in flight, see putting, as it sends it, and
     * returns what ends it once its read back ended, or where it was
     * started over before: the record is then what the aircraft holds,
     * see takeLoads, whatever it took, but not in a flight after it.
     * @returns {() => void}
     */
    putLoadsIn() {
      /** @type {() => void} */
      let end = () => {};
      const done = new Promise((resolve) => {
        end = () => resolve(undefined);
      });
      const p = { done, end };
      this.putting = p;
      return () => {
        if (this.putting === p) {
          this.putting = null;
          this.takeLoads();
        }
        p.end();
      };
    }

    /**
     * Waits for the loads in flight, see inFlight, at most SET_MS and
     * AP_VERIFY_MS, null for none: whether one still runs then.
     * @returns {Promise<boolean> | null}
     */
    loadsLanded() {
      /** @type {Promise<unknown>[]} */
      const waits = [];
      if (this.putting) {
        waits.push(this.putting.done);
      }
      const loading = this.loading();
      if (loading) {
        waits.push(loading.catch(() => {}));
      }
      if (waits.length === 0) {
        return null;
      }
      /** @type {any} */
      let timer = null;
      const out = new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), SET_MS + AP_VERIFY_MS);
      });
      return Promise.race([Promise.all(waits).then(() => false), out]).then(
        (late) => {
          clearTimeout(timer);
          return !!late && this.inFlight();
        },
      );
    }

    /**
     * Follows the record of the fuel and payload, see loads, with what
     * the aircraft holds now, also while the pilot's change is marked:
     * not without one, nor while a load is in flight, see inFlight. A
     * payload changed at any station, fuel added, or fuel gone with the
     * engines off at the look before faster than LOADS_BURN_GAL_MIN a
     * minute of sim time, is the pilot's, marked once, see LoadsRecord;
     * fuel gone with the engines running at the look before, or slower
     * with them off, as an APU burns it, burnt: the record follows it.
     * Stations added or gone are the aircraft's, taken as they are.
     */
    lookLoads() {
      const r = this.loads;
      if (!r || this.inFlight()) {
        return;
      }
      const now = loadsHeld();
      const running = !enginesOff();
      const at = simTime();
      const mark = () => {
        if (!r.own) {
          r.own = {
            now,
            was: { gallons: r.gallons, lbs: r.lbs, stations: r.stations },
          };
        }
      };
      // The stations both have: the pilot's where changed. Others, added
      // or gone, e.g. as the aircraft changed its layout, the aircraft's,
      // taken as they are.
      const shared = Math.min(now.stations.length, r.stations.length);
      for (let i = 0; i < shared; i++) {
        if (Math.abs(now.stations[i] - r.stations[i]) > PAYLOAD_TOLERANCE_LBS) {
          mark();
        }
      }
      if (now.stations.length !== r.stations.length) {
        r.stations = r.stations
          .slice(0, shared)
          .concat(now.stations.slice(shared));
        r.lbs = r.stations.reduce((a, b) => a + b, 0);
      }
      // Fuel gone since the look before: with the engines running then,
      // burnt, followed; else only as much as an APU burns in the sim
      // time since, also where they started meanwhile, the rest carried
      // to the next look: more than the tolerance is the pilot's.
      const gone = r.gallons - now.gallons;
      if (gone < -FUEL_TOLERANCE_GAL) {
        mark();
      } else if (gone > 0 && r.ran) {
        r.gallons = now.gallons;
      } else if (gone > 0) {
        const minutes =
          Number.isFinite(at) && Number.isFinite(r.at)
            ? Math.max(0, at - r.at) / 60
            : 0;
        r.gallons -= Math.min(gone, LOADS_BURN_GAL_MIN * minutes);
        if (r.gallons - now.gallons > FUEL_TOLERANCE_GAL) {
          mark();
        }
      }
      r.ran = running;
      r.at = at;
    }

    /**
     * Whether a set-up to start over with a tap, see anew, has one before
     * it to keep, should it not get to set, see giveUp: the app's own,
     * which set up in this flight, see applied, or, where that never
     * started, a route plugin's. Not while the app's own sets and has set
     * nothing yet: the tap's then sets up as at the start.
     */
    keepsEarlier() {
      return !!this.applied || !this.over;
    }

    /**
     * Gives up the set-up of w, the route waiting, to start over with a
     * tap on Send, see anew, as why, e.g. "taxiing", says: what was set up
     * stays, and so does state; onNotAnew is told, unless silent, as a
     * tap after it told why already.
     * @param {SetupFor} w
     * @param {string} why
     * @param {boolean} [silent]
     */
    giveUp(w, why, silent) {
      if (this.waiting === w) {
        this.waiting = null;
      }
      this.why = "";
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          w.route.name +
          " not started over: " +
          why +
          "; what was set up stays",
      );
      if (!silent) {
        this.onNotAnew(why);
      }
    }

    /**
     * Logs once that w, the route waiting, sent with a tap on Send after
     * a set-up, waits for the avionics' power to start over, see setUp:
     * state still tells what was set up.
     * @param {SetupFor} w
     */
    waitAnew(w) {
      const r = w.renew;
      if (r && !r.told) {
        r.told = true;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            " waits for the avionics' power to start over; what was set up stays until then",
        );
      }
    }

    /**
     * w, the route waiting, sent with a tap on Send, see anew, with its
     * departure, see withDeparture, and returns it, once it is still the
     * route waiting and can set: else null. Looked up before the set-up
     * starts over, see startOver, so that what was set up stays should
     * the aircraft taxi meanwhile, see giveUp: where nothing was set up
     * yet, it waits as at the start, see setUp. A tap meanwhile takes
     * its place.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @returns {Promise<SetupFor | null>}
     */
    async lookAnew(w, current) {
      this.lookingAnew = w;
      const found = await this.withDeparture(w);
      // A load in flight ends first, before what was set up is
      // forgotten, see loadsLanded: should the aircraft taxi meanwhile,
      // it stays, as below.
      const waited = this.loadsLanded();
      const stillLoads = waited ? await waited : false;
      if (this.lookingAnew === w) {
        this.lookingAnew = null;
      }
      // Forgotten meanwhile, which forget logs, or the flight left.
      if (this.waiting !== w || !current()) {
        if (this.waiting && this.waiting.renew && current()) {
          this.supersededLog(w);
        }
        return null;
      }
      const keep = !!w.renew && this.keepsEarlier();
      const late = this.whyNot(
        w.route,
        keep ? "the set-up is off" : "it is off",
      );
      if (late && keep) {
        this.giveUp(w, late);
        return null;
      }
      if (late) {
        console.log(
          "[SkyDemonConnect] cockpit not set up: " +
            late +
            ", as it looked for the departure; it set nothing, so it tries again",
        );
        this.why = late;
        this.state = "Cockpit not set up: " + late + this.armedLine(w);
        this.done = false;
        return null;
      }
      if (stillLoads) {
        this.loadsLateLog();
      }
      return found;
    }

    /** Logs that a set-up loads none, as a load still runs after its wait. */
    loadsLateLog() {
      console.log(
        "[SkyDemonConnect] cockpit set-up: a load still runs after " +
          (SET_MS + AP_VERIFY_MS) / 1000 +
          " s, so it loads none",
      );
    }

    /**
     * Notes whether the avionics have power as the flight starts, see
     * watchPower: still on at its first poll, they weren't just turned
     * on. With reset, and again by a route plugin, whose first flight's
     * reset comes as the instrument loads, before the flight starts.
     */
    flightStarts() {
      this.poweredAtStart =
        typeof SimVar !== "undefined" && avionicsPowered(false);
    }

    /**
     * Sets up for route, just loaded or sent, with the sim's facilities
     * of its points, see SetupFor, and returns what to tell the pilot,
     * see attempt.
     * @param {ServerRoute} route
     * @param {any} departure
     * @param {any[]} fixes
     * why tells why it is set up, e.g. "sent by itself at its start",
     * which the log and state say, see armedLine.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @param {string} [why]
     * @returns {Promise<SetupTold | null>}
     */
    set(route, departure, fixes, current, flew, why) {
      // Sent with a tap on Send, see anew: of another route, the tap is
      // forgotten.
      const tap = this.tap && this.tap.id === route.id ? this.tap : null;
      this.tap = null;
      // None set up in this flight yet: as at the start.
      const renew = tap && tap.anew ? tap.renew : null;
      const plugin = !!tap && tap.plugin;
      // Once a flight: what the pilot set since stays, but what the
      // route, saved again, changed, see again, and all with a tap. While
      // a set-up looks for its departure, it gives way to this one: see
      // setUp.
      // After a set-up of the airport alone, see airport, a route sets
      // up as at the start, but what the pilot changed since stays, see
      // keepOwn.
      const afterAirport =
        this.over && airportOnly(this.setupRoute) && !airportOnly(route);
      if (this.over && !this.looking && !renew && !afterAirport) {
        if (this.setupRoute && route.id === this.setupRoute.id) {
          // The same route again, e.g. sent once more: what waits stays.
          return Promise.resolve(null);
        }
        if (!savedAgain(route, this.setupRoute)) {
          // Another route: a set again waiting is not of it.
          this.forgetAgain();
          return Promise.resolve(null);
        }
        this.setupRoute = route;
        this.againFor = { w: { route, departure, fixes }, current };
        return this.tryAgain(flew);
      }
      /** @type {SetupFor} */
      const w = renew
        ? { route, departure, fixes, renew }
        : { route, departure, fixes };
      if (plugin) {
        w.plugin = true;
      }
      if (tap) {
        w.tapped = true;
      }
      if (afterAirport && !renew) {
        w.afterAirport = true;
      }
      this.waiting = w;
      this.parked = null;
      this.armed = why || "";
      if (why) {
        console.log(
          "[SkyDemonConnect] cockpit set-up for " + route.name + ": " + why,
        );
      }
      return this.attempt(current, flew);
    }

    /**
     * With each poll of a flight: watches the avionics' power, see
     * watchPower, and sets up for the route waiting for it, if it has
     * come, see attempt.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    tick(current, flew) {
      this.polls++;
      this.watchPower(this.polls === 1 && this.poweredAtStart);
      return this.attempt(current, flew).then(
        (told) => told || this.tryAgain(flew),
      );
    }

    /**
     * Forgets the set again waiting, see againFor, and has one queued or
     * running give up, see againSeq: another route took over, see set.
     */
    forgetAgain() {
      this.againFor = null;
      this.againSeq++;
    }

    /**
     * Sets again for the route saved again waiting, see againFor, once
     * the set-up has run, the switch is on and the aircraft at the
     * route's start, not taxiing, as the set-up waits, see whyNot, after
     * the set again running, if any; given up once flown. With each
     * poll, see tick, and as the route comes, see set. Returns what to
     * tell, see again.
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    tryAgain(flew) {
      const p = this.againFor;
      if (!p) {
        return Promise.resolve(null);
      }
      const what =
        "[SkyDemonConnect] cockpit set-up for " +
        p.w.route.name +
        ", saved again in SkyDemon: ";
      if (flew === true) {
        this.againFor = null;
        console.log(what + "not set again, the aircraft has flown");
        return Promise.resolve(null);
      }
      const why = !this.applied
        ? "the set-up hasn't run yet"
        : this.whyNot(p.w.route, "it is off");
      if (why) {
        if (why !== this.againWhy) {
          this.againWhy = why;
          console.log(what + "waits, " + why);
        }
        return Promise.resolve(null);
      }
      this.againFor = null;
      this.againWhy = "";
      const seq = this.againSeq;
      const run = this.againRun.then(() => this.again(p.w, p.current, seq));
      this.againRun = run;
      return run;
    }

    /**
     * Whether the avionics' power is stable: from the flight's first
     * poll, first, on, as it was on already as the flight started, see
     * poweredAtStart, else once it lasted SETUP_POWER_MS, by a timer.
     * Cold and dark, as they boot, the radios may restore frequencies of
     * their own over what was set: also where they were turned on just
     * before the first poll. Power lost waits anew. Each change of the
     * power is logged, see notePower.
     * @param {boolean} [first]
     */
    watchPower(first) {
      if (!this.notePower()) {
        this.unpowered();
        this.stable = false;
        return false;
      }
      if (this.stable) {
        return true;
      }
      if (first) {
        this.stable = true;
        return true;
      }
      if (this.stableTimer === null) {
        this.stableTimer = setTimeout(() => {
          this.stableTimer = null;
          if (!avionicsPowered(this.busSeen)) {
            return;
          }
          this.stable = true;
          console.log(
            "[SkyDemonConnect] the avionics' power lasted " +
              SETUP_POWER_MS / 1000 +
              " s",
          );
        }, SETUP_POWER_MS);
      }
      return false;
    }

    /**
     * Notes whether the avionics have power now, see avionicsPowered, and
     * returns it: logged, with the power signals, see powerSummary, as it
     * changes, and as first seen in a flight; power, kept, as the signals'
     * key changes.
     */
    notePower() {
      this.busSeen = this.busSeen || avionicsBusSeen();
      const powered = avionicsPowered(this.busSeen);
      const now = powerSummary();
      if (now.key !== this.power.key) {
        this.power = now;
      }
      if (powered !== this.powered) {
        this.powered = powered;
        console.log(
          "[SkyDemonConnect] the avionics' power is " +
            (powered ? "on" : "off") +
            ": " +
            this.power.text,
        );
      }
      return powered;
    }

    /** Forgets the avionics' power: see watchPower. */
    unpowered() {
      if (this.stableTimer !== null) {
        clearTimeout(this.stableTimer);
        this.stableTimer = null;
      }
    }

    /** The values of SETUP_VARS by key, in the sim now. */
    values() {
      /** @type {Record<string, number>} */
      const out = {};
      for (const key of Object.keys(SETUP_VARS)) {
        out[key] = setupVar(key);
      }
      return out;
    }

    /**
     * Sets up for the route waiting and returns what to tell the pilot,
     * null for nothing: each value by its key event, as MSFS's standard
     * input sets it, the fuel and payload as the EFB app's Load puts
     * them, whatever the aircraft held, all read back AP_VERIFY_MS later.
     * One read back neither as set nor unchanged was changed meanwhile,
     * see readStep: its line says so, and the recheck sets it again, as
     * one not taken, see recheck.
     * Not while the aircraft taxies, faster than TAXI_OUT_KT, nor away
     * from the route's start, nor while it is off: the route waits then,
     * tried again with each poll, see tick, the reason in state, also on
     * the ground after a landing until the turnaround; given up once
     * flown. flew tells whether the aircraft has flown in this flight, see
     * SetupFlew, current whether the flight it was for still runs.
     * One that fails says so in state, in the flight it was for, and
     * rejects: it isn't left saying it sets up.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async attempt(current, flew) {
      const generation = this.generation;
      try {
        return await this.setUp(current, flew);
      } catch (e) {
        if (generation === this.generation) {
          this.state = "Cockpit not set up: " + errorText(e);
          this.done = false;
        }
        throw e;
      }
    }

    /**
     * attempt, without its failure said.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async setUp(current, flew) {
      const w = this.waiting;
      // Once a flight, but a tap's, see anew, while it doesn't look for
      // its departure yet.
      if (
        !w ||
        (this.over && !w.renew && !w.afterAirport) ||
        this.lookingAnew === w
      ) {
        return null;
      }
      // After a landing, why it waits for the turnaround, see flown, once
      // nothing else holds it up; never for a route from where the leg
      // flown began, see flewFrom, but with a tap.
      const untilTurnaround = typeof flew === "string" ? flew : "";
      const flownFrom =
        this.landing > 0 && !w.tapped && !w.renew && this.flewFrom(w.route)
          ? "it starts where the aircraft took off"
          : "";
      // A tap's after a set-up waits only for the avionics' power: else
      // what was set up stays.
      const keep = !!w.renew && this.keepsEarlier();
      if (keep) {
        const not =
          flew === true
            ? "the aircraft has flown"
            : this.whyNot(w.route, "the set-up is off") || untilTurnaround;
        if (not) {
          this.giveUp(w, not);
          return null;
        }
      }
      const why =
        flew === true
          ? "the aircraft has flown"
          : flownFrom || this.whyNot(w.route, "it is off") || untilTurnaround;
      if (why !== this.why && why) {
        console.log("[SkyDemonConnect] cockpit not set up: " + why);
      }
      this.why = why;
      if (why) {
        this.state = "Cockpit not set up: " + why + this.armedLine(w);
        this.done = false;
        // Tried again with each poll, see tick, should the reason go,
        // e.g. the switch turned on, the aircraft settled at the start
        // as the flight starts or stopped taxiing, or stood on blocks
        // after a landing with every engine stopped: not once flown.
        if (flew === true || flownFrom) {
          this.waiting = null;
        }
        return null;
      }
      // In a turnaround, see flown: said once, also while it waits for
      // the avionics' power.
      if (this.landing > 0 && !w.turned && !w.renew) {
        w.turned = true;
        const turned = turnaroundWhy(w.route, this.turnText);
        this.armed = turned;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            ": " +
            turned,
        );
      }
      if (!this.watchPower()) {
        if (keep) {
          this.waitAnew(w);
        } else {
          this.waitForPower();
        }
        return null;
      }
      /** @type {SetupFor | null} */
      let found = null;
      // Taken now: a set-up that gives way meanwhile drops it, see below.
      const renew = w.renew;
      if (renew) {
        // What was set up stays until it can set, see startOver.
        found = await this.lookAnew(w, current);
        if (!found) {
          return null;
        }
        this.startOver();
      }
      const generation = this.generation;
      this.over = true;
      this.waiting = null;
      this.setupRoute = w.route;
      const started =
        "Cockpit set-up started: the avionics' power lasted, setting up";
      console.log("[SkyDemonConnect] " + started);
      this.state = started + this.armedLine(w);
      this.done = false;
      if (!found) {
        // Set meanwhile, a newer route waits instead, see set.
        this.looking = true;
        found = await this.withDeparture(w);
        // A load in flight ends first: the app's Load or load again, or
        // the load of a set-up before, see putting, as it still looks, so
        // that a tap meanwhile takes over as below. What the aircraft
        // holds then is what it compares with, see lookLoads. A tap's
        // waits before it starts over, see lookAnew.
        const waited = this.loadsLanded();
        const stillLoads = waited ? await waited : false;
        // A flight left meanwhile reset it, and its next set-up may look.
        if (generation === this.generation) {
          this.looking = false;
        } else if (current()) {
          // Started over meanwhile, see startOver: the set-up after sets.
          this.supersededLog(w);
          return null;
        }
        if (!current()) {
          this.aborted(w, generation, true);
          return null;
        }
        // The lookup may have taken a while: not once the set-up was
        // turned off, the aircraft left the start or taxies, or a route
        // came, e.g. the same, sent again once its points were found.
        // Set meanwhile, see set, though cleared above.
        const again = /** @type {SetupFor | null} */ (this.waiting);
        if (again && again.renew) {
          // Sent with a tap meanwhile: that one sets, see startOver, as
          // the flight's first, as this one set nothing.
          this.supersededLog(w);
          this.over = false;
          delete again.renew;
          return null;
        }
        let late = this.whyNot(w.route, "it is off");
        if (again) {
          late =
            again.route.id === w.route.id
              ? "the route came again"
              : "a newer route came";
        }
        if (late) {
          this.stopped(w, generation, late);
          return null;
        }
        if (stillLoads) {
          this.loadsLateLog();
        }
      }
      // What the aircraft held right before: a value read back as it was
      // is not taken, see recheck too.
      const now = this.values();

      /** @type {string[]} */
      const skipped = [];
      /** @type {SetupStep[]} */
      const steps = [];
      // The airport alone, see airport: its QNH and COM radios, nothing
      // of a route's.
      const alone = airportOnly(w.route);
      if (alone) {
        skipped.push(
          "Autopilot altitude, heading bug, courses, NAV and ADF not set, fuel and payload not loaded: no route",
        );
      } else {
        altitudeSteps(found, steps, skipped, () => this.altInitialized());
        courseSteps(found, steps, skipped);
      }
      qnhSteps(found, steps, skipped);
      // What the set-up picks the radios' frequencies from, for the log.
      this.freqs = frequencyList(found.departure);
      comSteps(found, steps, skipped);
      if (!alone) {
        navaidSteps(found, steps, skipped);
      }
      // What the pilot changed since the set-up of the airport alone.
      const own = w.afterAirport
        ? this.keepOwn(steps, now)
        : { lines: [], steps: [] };
      /** @type {ReturnType<typeof loadsPlan>} */
      let plan = null;
      // Tapped after a route plugin's set-up, with no record: what the
      // aircraft holds is the pilot's, see LoadsRecord.
      if (w.plugin && !this.loads) {
        this.takeLoads().own = { now: null, was: null };
      }
      this.lookLoads();
      // The airport alone has nothing to load.
      if (!alone && this.inFlight()) {
        // Its own read back would see these as the pilot's change.
        skipped.push("Fuel and payload not loaded: " + LOAD_RUNS_WHY);
      } else if (!alone) {
        plan = loadsPlan(found, this.loads, skipped);
      }
      // The flight's first set-up that loads none: what the aircraft
      // holds is the record from now on, also with the engines running;
      // not mid-load, whose end takes it. Not the airport's alone, which
      // has nothing of them: the route's after it takes it.
      if (!alone && !plan && !this.loads && !this.inFlight()) {
        this.takeLoads();
      }

      // What the aircraft held right before the flight's first set-up of
      // each, see ownHeld: of a set-up started over, the one before's.
      for (const s of steps) {
        if (!this.ownHeld.has(s.key)) {
          this.ownHeld.set(s.key, now[s.key]);
        }
        s.held = this.ownHeld.get(s.key);
      }

      // The set-up runs while its flight does: once it started, a route
      // that comes isn't set up in this flight, see set.
      const live = () => generation === this.generation && current();
      // Each read back after its own set, see readBacks.
      const after = readBacks();
      const reading = setAndRead(steps, live, after);
      /** @type {Promise<unknown>[]} */
      const sends = reading.slice();
      /** @type {(() => void) | null} */
      let landed = null;
      /** @type {{ line: ReturnType<typeof loadedLine> | null }} */
      const loadBack = { line: null };
      if (plan) {
        const end = this.putLoadsIn();
        landed = end;
        sends.push(
          after(putLoads(plan))
            .then(end, (e) => {
              end();
              throw e;
            })
            .then(() => {
              loadBack.line = loadedLine(plan);
            }),
        );
      }
      /** @type {{ got: number, side: number | undefined }[]} */
      let reads;
      try {
        await Promise.all(sends);
        reads = await Promise.all(reading);
        // Also with nothing to read back: a flight left meanwhile, as the
        // sim may be out of it for a moment, may have read the aircraft
        // as having nothing to set, so it tries again, see aborted.
        if (sends.length === 0) {
          await sleep(AP_VERIFY_MS);
        }
      } finally {
        // Its load ended, also where started over meanwhile or failed:
        // what the aircraft holds is the record, see takeLoads.
        if (landed) {
          landed();
        }
      }
      // Started over meanwhile, see startOver: the set-up after tells.
      if (generation !== this.generation && current()) {
        this.supersededLog(w);
        return null;
      }
      if (!current()) {
        this.aborted(w, generation, sends.length === 0);
        return null;
      }

      /** @type {string[]} */
      const lines = [];
      /** @type {string[]} */
      const failed = [];
      // The lines of what the aircraft didn't take, logged as errors.
      const bad = new Set();
      for (const [i, s] of steps.entries()) {
        const r = reads[i];
        const line = readStep(s, now, r.got);
        s.side = r.side;
        if (s.result === "not") {
          failed.push(s.label);
          bad.add(line);
        }
        if (line) {
          lines.push(line);
        }
      }
      const load = loadBack.line;
      if (load) {
        lines.push(load.line);
        if (!load.ok) {
          failed.push("LOAD");
          bad.add(load.line);
        }
      }
      // Only of fuel loaded and taken, with each load of a set-up, not of
      // a set again nor of a read again, which load none.
      const totalizer =
        plan && load && load.fuel ? this.setTotalizer(plan) : null;
      if (totalizer) {
        lines.push(totalizer.line);
        if (!totalizer.ok) {
          bad.add(totalizer.line);
        }
      }
      const loaded = !!load && load.ok;
      // For the airport alone, which and why first, e.g. "For EDDS,
      // without a route: your newest route starts 120 NM away".
      const head = alone && this.armed ? [this.armedLine(w).slice(1)] : [];
      const all = head.concat(lines, own.lines, skipped);
      for (const line of all) {
        console[bad.has(line) ? "error" : "log"](
          "[SkyDemonConnect] cockpit set-up: " + line,
        );
      }
      const parts = summaryParts(steps, loaded);
      /** @type {SetupTold} */
      const told = {
        summary: setupSummary(parts, failed),
        lines: all,
        ok: failed.length === 0,
        route: w.route,
        parts,
        failed,
        later: Promise.resolve(null),
      };
      this.state = setupDoneText(told);
      this.done = true;
      this.latest = told;
      this.applied = {
        steps: new Map(steps.concat(own.steps).map((st) => [st.key, st])),
        departure: found.departure,
        vfr: !!w.route.vfr,
        before: now,
      };
      told.later = this.recheck(told, steps, loaded, current, generation, true);
      return told;
    }

    /**
     * Takes out of steps, a route's set-up's after a set-up of the airport
     * alone, see set, those the pilot changed since that set-up, of what
     * applied has of it: what the aircraft holds now, now, then stays, as
     * a route saved again keeps it, see again, and so does one it didn't
     * take, which the aircraft may have changed itself. Not one that holds
     * what the route's sets already, nor one the airport's didn't set,
     * which is the route's own. Returns their lines, e.g. "COM1 121.900
     * stays, not set to 121.855: you changed it after the set-up", and
     * their steps, as kept, see again, for applied.
     * @param {SetupStep[]} steps
     * @param {Record<string, number>} now
     * @returns {{ lines: string[], steps: SetupStep[] }}
     */
    keepOwn(steps, now) {
      /** @type {{ lines: string[], steps: SetupStep[] }} */
      const out = { lines: [], steps: [] };
      const a = this.applied;
      if (!a) {
        return out;
      }
      for (const st of steps.slice()) {
        const was = a.steps.get(st.key);
        if (
          !was ||
          sameSetupVar(st.key, now[st.key], st.want) ||
          (was.result !== "kept" &&
            (stillSet(was, now[st.key]) || takenLine(was, now[st.key])))
        ) {
          continue;
        }
        steps.splice(steps.indexOf(st), 1);
        out.lines.push(
          st.label +
            " " +
            stepText(st, now[st.key]) +
            " stays, not set to " +
            stepText(st, st.want) +
            (was.result === "set"
              ? ": you changed it after the set-up"
              : ": changed after the set-up"),
        );
        out.steps.push(Object.assign({}, was, { result: "kept" }));
      }
      return out;
    }

    /**
     * Sets the avionics' fuel totalizer, see totalizer, to the fuel on
     * board as they count it, read now, once the set-up loaded plan's
     * fuel and read it back as taken, also where the tanks held it
     * already: it may count otherwise, e.g. the G1000's took a drop of a
     * load before for fuel used, or kept the flight before's. Returns its
     * line, in the unit the route shows fuel in, as the fuel's line, e.g.
     * { line: "G1000 fuel totalizer set to 66.0 gal: the fuel on board",
     * ok: true }, or "G3000 …: the usable fuel on board", or, not ok, why
     * it wasn't set, logged as an error; null for nothing, without such
     * avionics. Its failure to set is said, not thrown.
     * @param {NonNullable<ReturnType<typeof loadPlan>>} plan
     * @returns {{ line: string, ok: boolean } | null}
     */
    setTotalizer(plan) {
      const fuel = plan.fuel;
      const t = fuel ? this.totalizer() : null;
      if (!t || !fuel) {
        return null;
      }
      try {
        const now = t.gallons();
        const set = t.set(now);
        return {
          line:
            t.name +
            " " +
            set +
            " set to " +
            fuelText(now, fuel.shown, fuel.lbsPerGallon, true) +
            ": " +
            t.what,
          ok: true,
        };
      } catch (e) {
        return {
          line: t.name + " fuel totalizer not set: " + errorText(e),
          ok: false,
        };
      }
    }

    /**
     * Sets again, by itself, what w's route, the route set up saved again
     * in SkyDemon at its start, see savedAgain, changed of what the
     * set-up put in the aircraft, see applied: the autopilot's altitude
     * of a new level, the heading and courses of a new first leg, the
     * NAV radios of new VORs, the ADF's standby of a new first NDB, and
     * a NAV radio's course of a new VOR or leg to it, with the radio on
     * that VOR; the NAV sides of VORs the route lost stay, and so does a
     * course to one with its radio still on it; not QNH, nor the
     * fuel and payload, which the EFB app loads again, see its
     * Sender.resync; nor the COM frequencies of a departure found only
     * since, but those its airport's data in the sim changed, or the
     * route's rules, VFR or not, see departureCalls, with a radio's other
     * side the set-up didn't set. Also one the aircraft
     * didn't take. Only where the aircraft still holds what was put in,
     * or, of one not taken, what was last read, see stillSet: a value
     * the pilot changed since, after the set-up, stays for the flight,
     * which its line says once. Run by tryAgain, as the set-up would set
     * at all; read back, and once more a while later, see recheck, which
     * leaves what this set, or kept, to it. Once for each save. Returns
     * what to tell, null for nothing, e.g. nothing changed, the flight
     * left, or another route took over, see forgetAgain. Never fails.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @param {number} seq againSeq as it was queued: forgotten since, it
     * gives up.
     * @returns {Promise<SetupTold | null>}
     */
    async again(w, current, seq) {
      const generation = this.generation;
      const what =
        "[SkyDemonConnect] cockpit set-up for " +
        w.route.name +
        ", saved again in SkyDemon: ";
      try {
        const a = this.applied;
        if (
          !a ||
          seq !== this.againSeq ||
          generation !== this.generation ||
          !current()
        ) {
          return null;
        }
        const found = await this.withDeparture(
          Object.assign({}, w, { departure: w.departure || a.departure }),
        );
        if (
          seq !== this.againSeq ||
          generation !== this.generation ||
          !current() ||
          !this.applied
        ) {
          return null;
        }
        // The lookup may have taken a while: the aircraft may taxi now,
        // or the switch be off. Given up then, as the pilot moves on.
        const not = this.whyNot(w.route, "it is off");
        if (not) {
          console.log(what + "not set again, " + not);
          return null;
        }
        const applied = this.applied;
        const now = this.values();
        /** @type {string[]} */
        const skipped = [];
        /** @type {SetupStep[]} */
        const all = [];
        altitudeSteps(found, all, skipped, () => this.altInitialized());
        courseSteps(found, all, skipped);
        // Without the departure at the set-up, which set only guard of
        // its frequencies, see frequencySteps, they stay as they are: one
        // found since is no change in SkyDemon.
        comSteps(
          applied.departure
            ? found
            : Object.assign({}, found, { departure: null, noDeparture: "" }),
          all,
          skipped,
        );
        navaidSteps(found, all, skipped);
        // The COM frequencies changed in the sim's airport data, as the
        // route saved again starts where it did, see savedAgain, at the
        // same airport; but COM1's standby in SkyDemon where its rules
        // changed, VFR or not, which order it, see departureCalls.
        const rules = !!w.route.vfr !== applied.vfr;
        applied.vfr = !!w.route.vfr;
        /** @type {(st: SetupStep) => void} */
        const changed = (st) => {
          const by =
            st.group === "COM" && !(rules && st.key === "com1s")
              ? ", changed in the sim"
              : ", changed in SkyDemon";
          st.line += by;
          st.notTaken += by;
        };
        // Whether the aircraft holds what st sets already, any step's,
        // e.g. a radio the pilot flipped: as set, not said to stay. Also
        // rounded, see roundedSetupVar, but only by a radio seen to
        // round: one whose step of either side, of the set-up or a set
        // again, read back what was set rounded so; one of 8.33 kHz
        // channels holds the pilot's 121.850 as theirs, not as 121.855.
        /** @type {(st: SetupStep) => boolean} */
        const already = (st) =>
          sameSetupVar(st.key, now[st.key], st.want) ||
          (roundedSetupVar(st.key, now[st.key], st.want) &&
            [
              st.key,
              /** @type {Record<string, string>} */ (RADIO_SIDES)[st.key],
            ]
              .map((k) => applied.steps.get(k || ""))
              .some(
                (w) =>
                  !!w &&
                  w.got !== undefined &&
                  roundedSetupVar(w.key, w.got, w.want),
              ));
        /** @type {SetupStep[]} */
        const steps = [];
        /** @type {SetupStep[]} */
        const fresh = [];
        /** @type {string[]} */
        const kept = [];
        // As before this set again, not of a side kept here.
        const had = new Map(applied.steps);
        for (const st of all) {
          const was = applied.steps.get(st.key);
          if (!was) {
            fresh.push(st);
            continue;
          }
          // Also one not taken, or changed meanwhile, see readStep: the
          // recheck leaves it to this one, which sets the new value.
          if (
            was.result === "kept" ||
            sameSetupVar(st.key, st.want, was.want)
          ) {
            continue;
          }
          if (!stillSet(was, now[st.key]) && !already(st)) {
            // One the aircraft never took may have been changed by it,
            // e.g. a GTN still booting, not by the pilot: said neutrally.
            kept.push(
              st.label +
                " " +
                stepText(st, now[st.key]) +
                " stays, not set to " +
                stepText(st, st.want) +
                (was.result === "set"
                  ? ": you changed it after the set-up"
                  : ": changed after the set-up"),
            );
            // The pilot's for the flight: neither a set again after this
            // one nor the set-up's read again sets it, see recheck.
            applied.steps.set(
              st.key,
              Object.assign({}, was, { result: "kept" }),
            );
            continue;
          }
          // A course to a VOR the route no longer has, see courseSteps,
          // stays while its radio is still on that VOR.
          const radio = was.follows && !st.follows && had.get(was.follows.key);
          if (
            was.follows &&
            radio &&
            sameSetupVar(radio.key, now[radio.key], radio.want) &&
            !already(st)
          ) {
            kept.push(
              st.label +
                " " +
                stepText(st, now[st.key]) +
                " stays: " +
                radio.label +
                " still on " +
                was.follows.vor +
                ", no " +
                NTH_VOR[Number(radio.key.charAt(3)) - 1] +
                " VOR on the route now",
            );
            continue;
          }
          changed(st);
          steps.push(st);
        }
        // The NAV radios' sides of VORs the route no longer has stay as
        // they are, said once.
        const gone = Array.from(had.values())
          .filter(
            (st) => st.group === "NAV" && !all.some((a) => a.key === st.key),
          )
          .map((st) => st.label);
        if (gone.length > 0) {
          kept.push(
            gone.slice(0, -1).join(", ") +
              (gone.length > 1 ? " and " : "") +
              gone[gone.length - 1] +
              (gone.length > 1
                ? " stay as they are: their VORs no longer on the route"
                : " stays as it is: its VOR no longer on the route"),
          );
        }
        // A radio's side the set-up didn't set goes in with its other
        // side set again, e.g. COM2's standby to guard as an ATIS came on
        // its active, where it still reads as at that side's last read
        // back, see attempt and below, or already as wanted: else changed
        // since, maybe by the pilot, which stays. A NAV side goes in by
        // itself, a VOR the route has now, e.g. NAV2's of a route of one
        // VOR saved with three: where its radio's other side was set, as
        // it read then, else as right before the set-up.
        const setAgain = new Map(steps.map((st) => [st.key, st]));
        for (const st of fresh) {
          const side =
            /** @type {Record<string, string>} */ (RADIO_SIDES)[st.key] || "";
          const nav = st.group === "NAV";
          const was = (setAgain.has(side) || nav) && had.get(side);
          /** @type {number | undefined} */
          let held;
          if (was) {
            held = was.side;
          } else if (nav) {
            held = applied.before[st.key];
          } else {
            continue;
          }
          if (
            (held === undefined || !sameSetupVar(st.key, now[st.key], held)) &&
            !already(st)
          ) {
            kept.push(
              st.label +
                " " +
                stepText(st, now[st.key]) +
                " stays, not set to " +
                stepText(st, st.want) +
                ": changed after the set-up",
            );
            applied.steps.set(
              st.key,
              Object.assign({}, st, { result: "kept" }),
            );
            continue;
          }
          changed(st);
          steps.push(st);
        }
        // A NAV radio's course to its VOR, see courseSteps, only where
        // the radio is on that VOR, set again or already: else it stays
        // as it is, for the VOR the radio has.
        const on = (/** @type {string} */ key) =>
          all.some(
            (st) =>
              st.key === key &&
              (steps.includes(st) || sameSetupVar(key, now[key], st.want)),
          );
        for (const st of steps.slice()) {
          if (st.follows && !on(st.follows.key) && !already(st)) {
            steps.splice(steps.indexOf(st), 1);
            kept.push(
              st.label +
                " " +
                stepText(st, now[st.key]) +
                " stays, not set to " +
                stepText(st, st.want) +
                ": " +
                st.follows.key.toUpperCase() +
                " isn't on " +
                st.follows.vor,
            );
          }
        }
        if (steps.length === 0 && kept.length === 0) {
          console.log(what + "nothing it set up changed");
          return null;
        }
        // What a set again after this one compares with, and what the
        // recheck of the set-up before leaves alone, see recheck.
        for (const st of steps) {
          applied.steps.set(st.key, st);
        }
        const live = () =>
          seq === this.againSeq && generation === this.generation && current();
        // Each read back after its own set, see readBacks.
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        /** @type {string[]} */
        const lines = [];
        /** @type {string[]} */
        const failed = [];
        for (const [i, st] of steps.entries()) {
          const line = readStep(st, now, reads[i].got);
          // What a fresh side of a set again after this one compares
          // with, as attempt's.
          st.side = reads[i].side;
          if (st.result === "not") {
            failed.push(st.label);
          }
          if (line) {
            lines.push(line);
          }
          if (line) {
            console[st.result === "not" ? "error" : "log"](
              "[SkyDemonConnect] cockpit set-up: " + line,
            );
          }
        }
        for (const line of kept) {
          lines.push(line);
          console.log("[SkyDemonConnect] cockpit set-up: " + line);
        }
        const parts = summaryParts(steps, false);
        /** @type {SetupTold} */
        const told = {
          summary: setupSummary(parts, failed, true),
          lines,
          ok: failed.length === 0,
          route: w.route,
          parts,
          failed,
          later: Promise.resolve(null),
          again: true,
          sim: simOnly(parts, failed, lines),
        };
        this.state = setupDoneText(told);
        this.done = true;
        this.latest = told;
        told.later = this.recheck(told, steps, false, current, generation);
        return told;
      } catch (e) {
        console.error(what + "not set again: " + errorText(e));
        return null;
      }
    }

    /**
     * w, with the airport at its route's start looked up again where it
     * has none though the route starts at an aerodrome, see airportAgain:
     * the lookup as the route came may have found none as the sim still
     * loaded the flight. How it was found is logged; without, why not is
     * in noDeparture, for the line of the COM radios. At most
     * SETUP_LOOKUP_MS, without a facility loader not at all. With the
     * departure's FIS of openAIP's, see withFis. Never fails.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async withDeparture(w) {
      return this.withFis(await this.departureAgain(w));
    }

    /**
     * w, with fis, its departure's FIS of openAIP's, see openaipFis,
     * where it would go on COM1's standby, see wantsOpenaipFis, of an
     * aircraft with a COM1, null for none; else, or with fis asked for
     * already, w as it is. At most FIS_MS. Never fails.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async withFis(w) {
      if (
        !w.departure ||
        w.fis !== undefined ||
        !SimVar.GetSimVarValue("COM AVAILABLE:1", "bool") ||
        !wantsOpenaipFis(w.departure, !!w.route.vfr)
      ) {
        return w;
      }
      return Object.assign({}, w, { fis: await this.fisAt(w.departure) });
    }

    /**
     * withDeparture, without the FIS.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async departureAgain(w) {
      const p = w.route.points[0];
      if (w.departure || !p || !p.aerodrome) {
        return w;
      }
      const loader = this.facLoader();
      if (!loader) {
        return w;
      }
      const found = await airportAgain(
        loader,
        p,
        (w.route.airports || [])[0],
        SETUP_LOOKUP_MS,
      );
      const what =
        "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, ";
      if (!found.fac) {
        console.log(what + "nor now: " + found.how);
        return Object.assign({}, w, { noDeparture: found.how });
      }
      console.log(what + ident(found.fac) + " found now, " + found.how);
      return Object.assign({}, w, { departure: found.fac });
    }

    /**
     * Why the cockpit isn't set up for route now, as attempt and recheck
     * tell it, "" where it is: not while the set-up is off, which off
     * says, nor away from the route's start, nor while the aircraft
     * taxies, faster than TAXI_OUT_KT.
     * @param {ServerRoute} route
     * @param {string} off
     */
    whyNot(route, off) {
      if (!this.on) {
        return off;
      }
      if (!atStart(route)) {
        return "not at the route's start";
      }
      return groundSpeedKt() > TAXI_OUT_KT ? "taxiing" : "";
    }

    /**
     * Reads each value of steps that told, see attempt, has as set once
     * more, SETUP_RECHECK_MS after its read back, and returns what to tell
     * instead where one changed, null where none did, nor once its
     * flight was left, as current tells, or the set-up started over, see
     * startOver, as generation tells: an aircraft
     * whose radios boot slower than the avionics' power lasts, e.g. a TDS
     * GTN, may put back its own frequency a moment after the sim's radio
     * took what was set, also another than it held before, e.g. one it
     * stored. How, see recheckPass. With late, as for the set-up, not a
     * set again, each frequency taken by then is read once more about
     * SETUP_LATE_RECHECK_MS after the read back, see recheckPass, as a
     * GTN may finish booting only after the first: what that tells is
     * the later of what this returns, or, where the first told nothing,
     * what it returns. None after it. loaded: the fuel and payload were.
     * Never fails.
     * @param {SetupTold} told
     * @param {SetupStep[]} steps
     * @param {boolean} loaded
     * @param {() => boolean} current
     * @param {number} generation
     * @param {boolean} [late]
     * @returns {Promise<SetupTold | null>}
     */
    async recheck(told, steps, loaded, current, generation, late) {
      const first = await this.recheckPass(
        told,
        told,
        steps,
        false,
        loaded,
        current,
        generation,
        SETUP_RECHECK_MS,
      );
      if (!first || !late) {
        return first && first.later;
      }
      /** @type {(base: SetupTold) => Promise<SetupTold | null>} */
      const lastly = (base) =>
        this.recheckPass(
          told,
          base,
          steps,
          true,
          loaded,
          current,
          generation,
          Math.max(0, SETUP_LATE_RECHECK_MS - first.waited),
        ).then((r) => r && r.later);
      if (first.later) {
        first.later.later = lastly(first.later);
        return first.later;
      }
      return lastly(told);
    }

    /**
     * A read again of recheck, wait after the last, of each value of
     * steps that told has as set, and, but late, of each not taken at
     * the read back, or changed meanwhile, see readStep. Late, it reads
     * only the radios' frequencies, which a booting GTN puts back, and
     * sets again only one back at the aircraft's own, what it held right
     * before the set-up or put back since: that far after the set-up,
     * another may be the pilot's, as is a radio flipped, whose sides
     * swapped what was set, or held; both are left alone, only logged,
     * and so is one not set again, e.g. taxiing. Else, any value no
     * longer as set is set again, once, while the set-up is on and the
     * aircraft at the route's start, not taxiing, and read once more
     * SETUP_RECHECK_MS later: taken then, its line says so; changed
     * again, or not set again, it is not taken, logged as an error:
     * within the seconds of the set-up, the aircraft's own can't be told
     * from the pilot's. So is, by the same rules, each value not taken at
     * the read back, or changed meanwhile, e.g. by a GTN still booting:
     * as set by now, it is taken; else set again, once, and read once
     * more: taken then, its line says so; else it is not taken, its
     * notTaken line, or where the KAS 297B's knob left it between, a line
     * saying so. Not set again, its line stays. One a set again set
     * since, see again, is left to it. The summary and state follow, of
     * base's lines, what was told last, unless a set again told since
     * told, see latest: then what this did is only logged. Returns later,
     * what to tell instead, null for nothing, and waited, how long it
     * waited; null once the flight was left or the set-up started over,
     * see startOver, or where there is nothing to read. Never fails.
     * @param {SetupTold} told
     * @param {SetupTold} base
     * @param {SetupStep[]} steps
     * @param {boolean} late
     * @param {boolean} loaded
     * @param {() => boolean} current
     * @param {number} generation
     * @param {number} wait
     * @returns {Promise<{ later: SetupTold | null, waited: number } | null>}
     */
    async recheckPass(
      told,
      base,
      steps,
      late,
      loaded,
      current,
      generation,
      wait,
    ) {
      const set = steps.filter(
        (s) =>
          s.result === "set" &&
          (!late || ["MHz", "KHz"].includes(SETUP_VARS[s.key].unit)),
      );
      // Not taken at the read back, or changed meanwhile, see readStep.
      const missed = late
        ? []
        : steps.filter((s) => s.result === "not" || s.result === "");
      if (set.length === 0 && missed.length === 0) {
        return null;
      }
      try {
        const lines = base.lines.slice();
        let changed = false;
        /** @type {(s: SetupStep, line: string, bad: boolean) => void} */
        const say = (s, line, bad) => {
          changed = true;
          const i = lines.indexOf(/** @type {string} */ (s.shown));
          if (i >= 0) {
            lines[i] = line;
          } else {
            lines.push(line);
          }
          s.shown = line;
          console[bad ? "error" : "log"](
            "[SkyDemonConnect] cockpit set-up: " + line,
          );
        };
        // Whether the flight is still the one set up, and the set-up not
        // started over, logged where not.
        const still = () => {
          if (generation === this.generation && current()) {
            return true;
          }
          // A set-up started over, see startOver, in the same flight.
          console.log(
            "[SkyDemonConnect] cockpit set-up: not read again" +
              (current() ? ": set up anew" : ", the flight was left"),
          );
          return false;
        };
        // Set since by a set again, see again: its own, not this one's.
        /** @type {(s: SetupStep) => boolean} */
        const replaced = (s) =>
          !!this.applied && this.applied.steps.get(s.key) !== s;
        // Whether s's radio holds what was set, but flipped: the other
        // side holds what s set, also as the aircraft rounded it, see
        // stillSet, and s what was there: where the set-up, or a set
        // again since, set that side too, what it set, else what that
        // side held at the read back, see attempt, which it must have
        // changed from since. The pilot's, as a GTN restoring its own
        // doesn't.
        /** @type {(s: SetupStep) => boolean} */
        const flipped = (s) => {
          const there = radioSide(s.key);
          if (there === undefined || !stillSet(s, there)) {
            return false;
          }
          /** @type {string} */
          const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[
            s.key
          ];
          const other =
            (this.applied && this.applied.steps.get(side)) ||
            steps.find((st) => st.key === side);
          if (other) {
            return stillSet(other, setupVar(s.key));
          }
          return (
            s.side !== undefined &&
            !sameSetupVar(s.key, there, s.side) &&
            sameSetupVar(s.key, setupVar(s.key), s.side)
          );
        };
        // Whether got, of s, is the aircraft's own: what it held right
        // before the flight's first set-up, see held, or what it put back,
        // or held as one not taken at first, in the flight, see ownBack;
        // else, that far after the set-up, maybe the pilot's.
        /** @type {(s: SetupStep, got: number) => boolean} */
        const own = (s, got) =>
          (s.held !== undefined && sameSetupVar(s.key, got, s.held)) ||
          (this.ownBack.get(s.key) || []).some((v) =>
            sameSetupVar(s.key, got, v),
          );
        /** @type {(s: SetupStep, got: number) => void} */
        const putBack = (s, got) => {
          s.back = got;
          this.ownBack.set(s.key, (this.ownBack.get(s.key) || []).concat(got));
        };

        await sleep(wait);
        let waited = wait;
        if (!still()) {
          return null;
        }
        /** @type {SetupStep[]} */
        const again = [];
        // Set again only as the set-up would set at all, see attempt.
        const not = this.whyNot(told.route, "the set-up is off");
        for (const s of set) {
          const got = setupVar(s.key);
          if (replaced(s) || stillSet(s, got)) {
            continue;
          }
          const text = stepText(s, got);
          if (late && flipped(s)) {
            console.log(
              "[SkyDemonConnect] cockpit set-up: " +
                s.label +
                " at " +
                text +
                ", flipped after it was set: left as the pilot's",
            );
            continue;
          }
          if (late && !own(s, got)) {
            // Neither the aircraft's before nor one it put back: maybe
            // the pilot's, tuned since, so not set again, nor said.
            console.log(
              "[SkyDemonConnect] cockpit set-up: " +
                s.label +
                " changed to " +
                text +
                " after it was set, not set again: not the aircraft's own, maybe the pilot's",
            );
            continue;
          }
          if (not && late) {
            // As the pilot may have changed it: not said as not taken.
            console.log(
              "[SkyDemonConnect] cockpit set-up: " +
                s.label +
                " went back to " +
                text +
                " after it was set, not set again: " +
                not,
            );
            continue;
          }
          const taken = not && takenLine(s, got);
          if (taken) {
            // As taken, if not as read back, e.g. the sim's pressure of
            // the pilot's B key, where the QNH is that rounded down.
            s.got = got;
            say(s, taken, false);
            continue;
          }
          if (not) {
            s.result = "not";
            // What a set again compares with, see again.
            s.got = got;
            say(
              s,
              s.label +
                " went back to " +
                text +
                " after it was set, not set again: " +
                not +
                heldNote(s),
              true,
            );
            continue;
          }
          putBack(s, got);
          again.push(s);
          console.log(
            "[SkyDemonConnect] cockpit set-up: " +
              s.label +
              " went back to " +
              text +
              " after it was set: set again",
          );
        }
        for (const s of missed) {
          if (replaced(s)) {
            continue;
          }
          const got = setupVar(s.key);
          const taken = takenLine(s, got);
          if (taken) {
            // Shown late, as the aircraft took it slowly.
            s.result = "set";
            s.got = got;
            say(s, taken, false);
            continue;
          }
          console.log(
            "[SkyDemonConnect] cockpit set-up: " +
              s.label +
              " at " +
              stepText(s, got) +
              ", not taken at first: " +
              (not ? "not set again, " + not : "set again"),
          );
          if (!not) {
            putBack(s, got);
            again.push(s);
          }
        }

        if (again.length > 0) {
          // Not once a set again took it over, e.g. the KAS 297B's knob
          // still turning. How long it took counts as waited, in whole
          // seconds as the sleeps go, so that the late read again comes
          // about SETUP_LATE_RECHECK_MS after the read back.
          const setAt = Date.now();
          await Promise.all(
            again.map((s) =>
              s.set(
                () =>
                  !replaced(s) && generation === this.generation && current(),
              ),
            ),
          );
          waited += Math.floor((Date.now() - setAt) / 1000) * 1000;
          await sleep(SETUP_RECHECK_MS);
          waited += SETUP_RECHECK_MS;
          if (!still()) {
            return null;
          }
          for (const s of again) {
            if (replaced(s)) {
              continue;
            }
            const got = setupVar(s.key);
            if (missed.includes(s)) {
              const taken = takenLine(s, got);
              if (taken) {
                s.result = "set";
                s.got = got;
                say(
                  s,
                  taken +
                    " (set again after the aircraft didn't take it at first)" +
                    (s.byKnob && !taken.includes(KAS_BY_KNOB)
                      ? KAS_BY_KNOB
                      : ""),
                  false,
                );
              } else if (
                (s.byKnob || s.stepped) &&
                !sameSetupVar(s.key, got, /** @type {number} */ (s.back))
              ) {
                // Left between by the knob, or the key event's steps: not
                // taken, see readStep.
                s.result = "not";
                s.got = got;
                say(
                  s,
                  s.label +
                    " not taken at first; set again, " +
                    (s.byKnob
                      ? "the KAS 297B's knob left it at "
                      : "its key event's steps left it at ") +
                    stepText(s, got) +
                    ": not taken" +
                    heldNote(s),
                  true,
                );
              } else {
                s.result = "not";
                s.got = got;
                // Said once, as at the read back, where it was not taken,
                // with or without heldNote's after it.
                if (!(s.shown || "").startsWith(s.notTaken)) {
                  say(s, s.notTaken + heldNote(s), true);
                }
              }
              continue;
            }
            const back = stepText(s, /** @type {number} */ (s.back));
            const now = takenLine(s, got);
            if (now || stillSet(s, got)) {
              // Of the last set again only, e.g. the first read again's.
              // As the aircraft took it now, e.g. rounded, see takenLine,
              // not as shown before, e.g. changed meanwhile: also in the
              // summary.
              s.got = got;
              const shown = now || s.line;
              say(
                s,
                shown +
                  " (set again after the aircraft put back " +
                  back +
                  ")" +
                  (s.byKnob && !shown.includes(KAS_BY_KNOB) ? KAS_BY_KNOB : ""),
                false,
              );
            } else if (
              (s.byKnob || s.stepped) &&
              !sameSetupVar(s.key, got, /** @type {number} */ (s.back))
            ) {
              // Left between by the knob, or the key event's steps: not
              // taken, see readStep.
              s.result = "not";
              s.got = got;
              say(
                s,
                s.label +
                  " went back to " +
                  back +
                  " after it was set; set again, " +
                  (s.byKnob
                    ? "the KAS 297B's knob left it at "
                    : "its key event's steps left it at ") +
                  stepText(s, got) +
                  ": not taken" +
                  heldNote(s),
                true,
              );
            } else {
              s.result = "not";
              s.got = got;
              say(
                s,
                s.label +
                  " went back to " +
                  stepText(s, got) +
                  " after it was set, also when set again: the aircraft's " +
                  s.keeper +
                  " keeps its own" +
                  heldNote(s),
                true,
              );
            }
          }
        }
        if (!changed) {
          return { later: null, waited };
        }
        if (this.latest !== told) {
          // A set again told since: its summary and state stand, not
          // this one's, of values it replaced.
          console.log(
            "[SkyDemonConnect] cockpit set-up: read again, not shown: set again since",
          );
          return { later: null, waited };
        }
        const parts = summaryParts(steps, loaded);
        // In the steps' order, as attempt has them, the fuel and payload's
        // last.
        const failed = steps
          .filter((s) => s.result === "not")
          .map((s) => s.label)
          .concat(told.failed.includes("LOAD") ? ["LOAD"] : []);
        /** @type {SetupTold} */
        const later = {
          summary: setupSummary(parts, failed, told.again),
          lines,
          ok: failed.length === 0,
          route: told.route,
          parts,
          failed,
          later: Promise.resolve(null),
          again: told.again,
          sim: simOnly(parts, failed, lines),
        };
        if (generation === this.generation && this.done) {
          this.state = setupDoneText(later);
        }
        return { later, waited };
      } catch (e) {
        console.error(
          "[SkyDemonConnect] cockpit set-up: not read again: " + errorText(e),
        );
        return null;
      }
    }

    /**
     * Notes that a set-up for w was left before its read back, as its
     * flight was, see attempt, the flight's generation: logged, and in
     * state while that flight runs. Where it set nothing, none, it waits
     * again in that flight, tried with the next poll, see tick; else not,
     * so that nothing is set twice. A new flight sets up anew.
     * @param {SetupFor} w
     * @param {number} generation
     * @param {boolean} none
     */
    aborted(w, generation, none) {
      const same = generation === this.generation;
      const again = same && none && !this.waiting;
      const text =
        "Cockpit set-up aborted: the flight was left before it read back" +
        (again ? "; it set nothing, so it tries again" : "");
      console.log("[SkyDemonConnect] " + text);
      if (!same) {
        return;
      }
      this.state = text + this.armedLine(w);
      this.done = false;
      if (again) {
        this.over = false;
        this.waiting = w;
      }
    }

    /**
     * Notes that a set-up for w stopped as it looked for its departure,
     * see setUp, why saying why, e.g. "taxiing" or "a newer route came",
     * in the flight of generation: logged, and in state. It set nothing,
     * so it waits again, tried with the next poll, see tick, or the newer
     * route does.
     * @param {SetupFor} w
     * @param {number} generation
     * @param {string} why
     */
    stopped(w, generation, why) {
      if (generation !== this.generation) {
        return;
      }
      this.over = false;
      if (!this.waiting) {
        this.waiting = w;
      }
      this.why = why;
      console.log(
        "[SkyDemonConnect] cockpit not set up: " +
          why +
          ", as it looked for the departure; it set nothing, so it tries again",
      );
      this.state = "Cockpit not set up: " + why + this.armedLine(this.waiting);
      this.done = false;
    }

    /**
     * Logs that the set-up for w gave way, as it started over meanwhile,
     * see startOver, or is about to, as sent with a tap: the set-up after
     * it sets and tells.
     * @param {SetupFor} w
     */
    supersededLog(w) {
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          w.route.name +
          " gave way: it started over",
      );
    }

    /**
     * Notes that it waits for the avionics' power, see attempt, or, with
     * power, for it to last, in state with the power signals, see
     * powerSummary: logged once a flight, and once more with the power
     * signals, see powerSignals, after SETUP_SIGNALS_MS.
     */
    waitForPower() {
      const waits = "Cockpit set-up waits for the avionics' power";
      if (!this.told) {
        this.told = true;
        this.waitedAt = Date.now();
        console.log("[SkyDemonConnect] " + waits);
      } else if (
        this.signals === "" &&
        Date.now() - this.waitedAt >= SETUP_SIGNALS_MS
      ) {
        this.signals =
          "Power after " +
          SETUP_SIGNALS_MS / 1000 +
          " s: " +
          powerSignals() +
          "; " +
          POWER_RULE;
        console.log("[SkyDemonConnect] " + waits + ": " + this.signals);
      }
      this.state =
        (this.powered ? waits + " to last" : waits) +
        this.armedLine(this.waiting) +
        "\nPower: " +
        this.power.text +
        (this.signals ? "\n" + this.signals : "");
      this.done = false;
    }

    /**
     * Presets the COM radios' standby for the arrival at route's
     * destination, its last point, an aerodrome, a few minutes before it:
     * COM1's to the first frequency called inbound, COM2's to the ATIS,
     * see arrivalSteps, never an active frequency, nor one the COM
     * radios hold already, an active or a standby, which it tells; tells
     * the destination's QNH of the sim's METAR there, if the framework
     * gives one, never set. In flight, as the aircraft comes within
     * ARRIVAL_PRESET_NM of it and nearer it than the route's departure,
     * so not right after takeoff, never for a circuit, a destination
     * within AERODROME_MATCH_M of the departure; while the set-up is on,
     * once a destination in a flight, see arrivals: a route saved again
     * in flight with another destination presets it in turn. The
     * destination is looked up as the departure is, by its code, then by
     * a search, see airportAgain; none found, nothing is preset. Where
     * its data in the sim has nothing to call, nor a FIS, openAIP's FIS
     * is asked for, see openaipFis. One that
     * didn't get to set, as the switch was turned off, the aircraft
     * landed, the flight was left or a newer route came meanwhile, see
     * arrivalFor, tries again with a later poll, and so does one whose
     * lookup failed, ARRIVAL_TRIES times at most. Once it set, never
     * again. What it set is read back AP_VERIFY_MS later, taken or not,
     * but not set again; said only in the flight it was for. Its line,
     * e.g. "Arrival EDDP: COM1 standby Approach 120.855,
     * COM2 standby ATIS 126.405, QNH 1012", is logged and goes into
     * state, see withArrival. With each poll, of the route
     * SkyDemonConnect serves, the newest, by the one of the EFB app and
     * the route plugin that sets up the cockpit; current tells whether
     * the flight it was for still runs. Returns what to tell, null for
     * nothing. Never fails.
     * @param {ServerRoute} route
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async arrive(route, current) {
      this.arrivalFor = route.id;
      const last = route.points.length - 1;
      const dest = route.points[last];
      if (
        !this.on ||
        last < 1 ||
        !dest.aerodrome ||
        onGround() ||
        !positionKnown()
      ) {
        return null;
      }
      // Not right after takeoff: nearer the destination than the
      // departure, and never on a circuit, back at the departure.
      const at = planePosition();
      const start = route.points[0];
      const toDest = distanceM(at.lat, at.lon, dest.lat, dest.lon);
      if (
        toDest > ARRIVAL_PRESET_NM * METERS_PER_NM ||
        toDest >= distanceM(at.lat, at.lon, start.lat, start.lon) ||
        distanceM(start.lat, start.lon, dest.lat, dest.lon) <= AERODROME_MATCH_M
      ) {
        return null;
      }
      const code = (route.airports || [])[last] || undefined;
      const key = arrivalKey(dest);
      const loader = this.facLoader();
      // The flight's, as a new flight has its own: see reset.
      const arrivals = this.arrivals;
      const fails = this.arrivalFails;
      if (arrivals.has(key) || !loader) {
        return null;
      }
      arrivals.add(key);
      const generation = this.generation;
      const live = () =>
        generation === this.generation &&
        this.arrivalFor === route.id &&
        current();
      const what = "[SkyDemonConnect] arrival presets for " + route.name + ": ";
      let sent = false;
      // Not preset, why, for a later poll to try again; failed, as a
      // lookup failed, ARRIVAL_TRIES times at most.
      const again = (/** @type {string} */ why, failed = false) => {
        const n = (fails.get(key) || 0) + (failed ? 1 : 0);
        fails.set(key, n);
        if (n >= ARRIVAL_TRIES) {
          console.error(
            what + "not preset, " + why + ": not tried again after " + n,
          );
          return null;
        }
        arrivals.delete(key);
        console.log(what + "not preset, " + why + ": tried again");
        return null;
      };
      try {
        const found = await airportAgain(loader, dest, code, SETUP_LOOKUP_MS);
        if (!live()) {
          return again("the flight was left or a newer route came");
        }
        if (!found.fac) {
          const why =
            "no airport at the route's destination in the sim: " + found.how;
          // One the sim didn't answer for may yet be found.
          if (/no answer/.test(found.how)) {
            return again(why, true);
          }
          console.log(what + why);
          return null;
        }
        const name = ident(found.fac);
        console.log(what + frequencyList(found.fac));
        // openAIP's FIS only where the airport has none of its own, nor
        // another to call, see arrivalCall.
        const fis =
          SimVar.GetSimVarValue("COM AVAILABLE:1", "bool") &&
          !arrivalCall(found.fac, null)
            ? await this.fisAt(found.fac)
            : null;
        const qnh = metarQnh(await destinationMetar(loader, found.fac));
        // The lookups may have taken a while.
        if (!live()) {
          return again("the flight was left or a newer route came");
        }
        if (!this.on || onGround()) {
          return again(!this.on ? "the set-up is off" : "on the ground");
        }
        const now = this.values();
        /** @type {SetupStep[]} */
        const steps = [];
        /** @type {string[]} */
        const skipped = [];
        const items = arrivalSteps(found.fac, steps, skipped, now, fis);
        const tuned = /** @type {ArrivalTuned[]} */ (
          items.map((i) => i.tuned).filter(Boolean)
        );
        for (const line of skipped) {
          console.log(what + line);
        }
        if (steps.length === 0 && tuned.length === 0 && !(qnh > 0)) {
          console.log(what + name + ": nothing to preset");
          return null;
        }
        // Set from here on, never again: said in its flight only.
        sent = true;
        // Each read back after its own set, see readBacks.
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        const lines = new Map(
          steps.map((s, i) => [s, readStep(s, now, reads[i].got)]),
        );
        // In the arrival's order, COM1's call first.
        const parts = items.map((i) =>
          i.step ? String(lines.get(i.step)) : String(i.tuned && i.tuned.line),
        );
        if (qnh > 0) {
          parts.push("QNH " + qnh);
        }
        // As the set-up counts them: one changed meanwhile isn't "not".
        const ok = !steps.some((s) => s.result === "not");
        const line = "Arrival " + name + ": " + parts.join(", ");
        console[ok ? "log" : "error"](
          "[SkyDemonConnect] cockpit set-up: " + line,
        );
        this.state = withArrival(
          this.state.split("\n"),
          line,
          SETUP_DONE_MAX,
        ).join("\n");
        return { line, summary: arrivalSummary(name, steps, tuned, qnh), ok };
      } catch (e) {
        if (sent) {
          console.error(what + "not said: " + errorText(e));
          return null;
        }
        return again(errorText(e), true);
      }
    }
  }

  /**
   * What the arrival presets tell, see CockpitSetup.arrive: line, all of
   * it, for the EFB's notification, the page and the log; summary, for
   * the MFD, see arrivalSummary; ok where the aircraft took all it set,
   * as the set-up counts it, see readStep.
   * @typedef {{ line: string, summary: string, ok: boolean }} ArrivalTold
   */

  /**
   * What keys a route's destination, its last point p, for the arrival
   * presets once a destination: its position alone, never the sim's
   * code of it, which SkyDemonConnect may serve with one answer and not
   * with another, e.g. before MSFS gave it its airports.
   * @param {ServerPoint} p
   */
  function arrivalKey(p) {
    return p.lat.toFixed(3) + "," + p.lon.toFixed(3);
  }

  /**
   * The sim's METAR at airport, by loader's getMetar, within SEARCH_MS:
   * null where the framework has none, or gives none, which is logged.
   * Never fails.
   * @param {FacilityLoader} loader
   * @param {any} airport
   */
  async function destinationMetar(loader, airport) {
    if (typeof loader.getMetar !== "function") {
      return null;
    }
    try {
      const metar = await within(
        Promise.resolve().then(() => loader.getMetar(airport)),
        SEARCH_MS,
      );
      return metar || null;
    } catch (e) {
      console.error(
        "[SkyDemonConnect] no METAR of " + ident(airport) + ": " + errorText(e),
      );
      return null;
    }
  }
  // ---- end shared: cockpit ----
