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
  // their units and their names in powerSummary, and the general panel's
  // circuit, which only powerSignals and powerSummary tell: it has power
  // with the battery, before the avionics do.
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
    const get = (name, unit) => SimVar.GetSimVarValue(name, unit);
    return (
      get("ELECTRICAL AVIONICS BUS VOLTAGE", "volts") >= AP_POWER_V ||
      !!get("CIRCUIT AVIONICS ON", "bool") ||
      (!busSeen &&
        get("ELECTRICAL MAIN BUS VOLTAGE", "volts") >= AP_POWER_V &&
        !!get("AVIONICS MASTER SWITCH:1", "bool"))
    );
  }

  /**
   * Whether the aircraft's own electrical system fills the avionics bus
   * or circuit: either has power now, the bus 1 V or more.
   */
  function avionicsBusSeen() {
    const get = (name, unit) => SimVar.GetSimVarValue(name, unit);
    return (
      get("ELECTRICAL AVIONICS BUS VOLTAGE", "volts") >= 1 ||
      !!get("CIRCUIT AVIONICS ON", "bool")
    );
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
    const rad = Math.PI / 180;
    const dLon = (b.lon - a.lon) * rad;
    const course = heading360(
      Math.atan2(
        Math.sin(dLon) * Math.cos(b.lat * rad),
        Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
          Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon),
      ) / rad,
    );
    // The sim may give a west variation as one of up to 360, e.g. 357.
    const variation =
      heading360(
        (Number(SimVar.GetSimVarValue("MAGVAR", "degrees")) || 0) + 180,
      ) - 180;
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

  // The VorTypes without a VOR to tune: a DME alone, a TACAN and an ILS.
  const NO_VOR_TYPES = [3, 4, 6];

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
      !NO_VOR_TYPES.includes(fac.type)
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
      Ground: 5,
      Clearance: 7,
    });

  /**
   * The first frequency of airport, a facility of the sim's, of a kind,
   * see FREQUENCY, that the COM radios tune, in MHz: NaN without one,
   * also without the airport's frequencies.
   */
  function airportFrequency(airport, type) {
    for (const f of (airport && airport.frequencies) || []) {
      const mhz = Number(f && f.freqMHz);
      if (f && f.type === type && mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ) {
        return mhz;
      }
    }
    return NaN;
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

  /** How many of a thing of the sim's count, at most max. */
  function simCount(name, max) {
    const n = Math.round(Number(SimVar.GetSimVarValue(name, "number")));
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
   * The fuel and payload the aircraft holds, all tanks and stations
   * together: { gallons, lbs }.
   */
  function loadsHeld() {
    const n = simCount("PAYLOAD STATION COUNT", MAX_STATIONS);
    let lbs = 0;
    for (let i = 1; i <= n; i++) {
      lbs +=
        Number(
          SimVar.GetSimVarValue("PAYLOAD STATION WEIGHT:" + i, "pounds"),
        ) || 0;
    }
    const gallons = Number(
      SimVar.GetSimVarValue("FUEL TOTAL QUANTITY", "gallons"),
    );
    return { gallons: gallons || 0, lbs };
  }

  // The values the cockpit set-up sets, as the sim has them, by their key:
  // the pilot's own since the flight's first poll with power is kept.
  // Read back within tolerance of what was set, a value was taken.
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
    nav1s: {
      name: "NAV STANDBY FREQUENCY:1",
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

  /** The value of SETUP_VARS' key in the sim now. */
  function setupVar(key) {
    const v = SETUP_VARS[key];
    return Number(SimVar.GetSimVarValue(v.name, v.unit));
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
  // 340 or 341. The altitude, the heading and the courses are set in its
  // steps already, and the altimeter within its tolerance.
  /** @type {Record<string, { step: number, near: number }>} */
  const SETUP_STEPS = {
    MHz: { step: 0.025, near: 0.0126 },
    KHz: { step: 1, near: 1 },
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

  /** A value of SETUP_VARS' key as the page says it, e.g. "121.850". */
  function setupVarText(key, value) {
    const unit = SETUP_VARS[key].unit;
    if (unit === "MHz") {
      return value.toFixed(3);
    }
    if (unit === "KHz") {
      return value.toFixed(1);
    }
    if (unit === "degrees") {
      return String(Math.round(heading360(value)) || 360).padStart(3, "0");
    }
    return String(Math.round(value));
  }

  /**
   * What the cockpit set-up tells the pilot of route: summary, one line
   * of what it set and of what the aircraft didn't take, for the MFD, ""
   * where it set nothing and nothing failed; lines, all it did, set or
   * not, with where each value came from, and why one wasn't set, for the
   * EFB app's page and the log; ok while the aircraft took all it set;
   * parts and failed, the summary's, see setupSummary, for the EFB app's
   * page, which has room for all of it; later, what to tell instead once
   * a value it set changed after its read back, see recheck, null where
   * none did: never fails.
   * @typedef {{ summary: string, lines: string[], ok: boolean, route: ServerRoute, parts: [string, string][], failed: string[], later: Promise<SetupTold | null> }} SetupTold
   */

  /**
   * A route for the cockpit set-up, with the sim's facilities of its
   * points: departure, the airport at its first point, null without, and
   * fixes, those of the points after it, null for none.
   * @typedef {{ route: ServerRoute, departure: any, fixes: any[] }} SetupFor
   */

  /**
   * A value the cockpit set-up sets: key, of SETUP_VARS; want, as read
   * back; set, how it is set, e.g. by a key event, see keySetter, which
   * never fails; group, the part of the summary it is in, part what it
   * adds there; label, its name as not taken there; keeper, what of the
   * aircraft holds it, e.g. "radio", for a value that went back, see
   * recheck; line, what the page says once it was taken, notTaken once
   * it wasn't. result: "set", "not" or "" for the pilot's meanwhile,
   * once read back; got, what was read back, shown, the line said of it
   * since, and back, what the aircraft put back, once set again, see
   * recheck.
   * @typedef {{ key: string, want: number, set: () => Promise<void>, group: string, part: string, label: string, keeper: string, line: string, notTaken: string, result?: string, got?: number, shown?: string, back?: number }} SetupStep
   */

  /**
   * What the cockpit set-up told, as one text for SkyDemonConnect: the
   * route plugin's, to hand on to the EFB app, the EFB app's own, for the
   * log: its summary, if any, and its lines, a line each, in their order,
   * whole lines up to SETUP_DONE_MAX characters, those of the fuel and
   * payload first, which the EFB app's Load goes by, then the others up
   * to the first that doesn't fit.
   * @param {SetupTold} told
   */
  function setupDoneText(told) {
    const head = told.summary || "Cockpit set-up";
    let used = head.length;
    /** @type {boolean[]} */
    const keep = told.lines.map(() => false);
    const add = (/** @type {number} */ i) => {
      const n = 1 + told.lines[i].length;
      if (used + n > SETUP_DONE_MAX) {
        return false;
      }
      used += n;
      keep[i] = true;
      return true;
    };
    told.lines.forEach((line, i) => {
      if (/^Fuel /.test(line)) {
        add(i);
      }
    });
    for (let i = 0; i < told.lines.length; i++) {
      if (!/^Fuel /.test(told.lines[i]) && !add(i)) {
        break;
      }
    }
    return [head].concat(told.lines.filter((l, i) => keep[i])).join("\n");
  }

  /**
   * Sets up the cockpit for a route at its start, as the route plugin
   * loads it by itself there, or the EFB app sends it so: the fuel and
   * payload, the COM radios to the departure's ATIS and Delivery or
   * Ground, the NAV and ADF radios' standby to the route's first VORs and
   * NDB, the heading bug and the course selectors to the first leg's
   * course, the altimeter to QNH, and the autopilot's altitude to its
   * level. Once a flight, so
   * that what the pilot sets after it stays, e.g. a clearance, also with
   * a route saved anew; only on the ground at the start, before the
   * aircraft has flown, and while on: the switch on the EFB app's page,
   * which SkyDemonConnect keeps and tells with each answer. A value the
   * pilot set since the flight's first poll with power is left as it is,
   * and so are the fuel and payload changed since the avionics' power
   * lasted, and one whose radio or data is missing, each said in its
   * line. Without power for the avionics yet, as cold and dark, the
   * route waits for it to last, see tick and watchPower. What it set is
   * read back, and once more a while later, see recheck. Each step it
   * takes is in state, which SkyDemonConnect logs as it changes: never
   * one that no longer holds.
   */
  class CockpitSetup {
    constructor() {
      // on: the switch, as SkyDemonConnect's last answer had it. The
      // rest is the flight's, see reset, set here too for their types.
      this.on = true;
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
      this.reset();
    }

    /**
     * Forgets the route waiting, for the avionics' power or another
     * reason, if it is route's, or any with none, and what it waited for,
     * see why, but what was set up. With why, why it is forgotten, e.g.
     * "the flight was left", state says so and the log too, else state
     * goes; park keeps it to be set up again once that ends, see rearm.
     * @param {ServerRoute | null} [route]
     * @param {string} [why]
     * @param {boolean} [park]
     */
    forget(route, why, park) {
      const w = this.waiting;
      if (!w || (route && w.route.id !== route.id)) {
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
     * newest, is it again, nothing set up in this flight and none waits:
     * whether it does, said in the log and state, see armedLine.
     * @param {ServerRoute | null} route
     */
    rearm(route) {
      const p = this.parked;
      if (!p || this.waiting || this.over || !route) {
        return false;
      }
      if (route.id !== p.for.route.id) {
        return false;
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
      return true;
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
      // over: done, tried or given up in this flight. before: the values
      // the pilot's are told by, see values, once the avionics' power
      // was first stable, see watchPower, null until then, kept should
      // they lose it, so that what the pilot set stays; stable: their
      // power lasted, false while they have none; busSeen: the avionics
      // bus or circuit had power, see avionicsPowered; loads: the fuel
      // and payload as the avionics' power lasted, see loadsHeld and
      // watchPower, null until then, taken anew as it lasts again before
      // the set-up ran: an aircraft may restore its own as the flight
      // starts or change them with the power. polls counts the flight's
      // polls; stableTimer is the timer that takes before once the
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
      // generation counts the flights, so that a set-up of the flight
      // before says nothing in this one; parked: a route forgotten for a
      // reason that may end, { for, why }, see forget and rearm, null
      // without, as a new flight sends its route anew; armed is why the
      // route waiting
      // is set up, see armedLine; powered whether the avionics had power
      // at the last look, null before, and power what their power
      // signals said as their key last changed, see powerSummary.
      this.generation++;
      this.parked = null;
      this.armed = "";
      this.powered = null;
      this.power = { text: "", key: "" };
      this.over = false;
      /** @type {Record<string, number> | null} */
      this.before = null;
      this.stable = false;
      this.busSeen = false;
      this.flightStarts();
      /** @type {{ gallons: number, lbs: number } | null} */
      this.loads = null;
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
     * @param {boolean} flew
     * @param {string} [why]
     * @returns {Promise<SetupTold | null>}
     */
    set(route, departure, fixes, current, flew, why) {
      // Once a flight: what the pilot set since stays.
      if (this.over) {
        return Promise.resolve(null);
      }
      this.waiting = { route, departure, fixes };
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
     * @param {boolean} flew
     * @returns {Promise<SetupTold | null>}
     */
    tick(current, flew) {
      this.polls++;
      this.watchPower(this.polls === 1 && this.poweredAtStart);
      return this.attempt(current, flew);
    }

    /**
     * Whether the avionics' power is stable: from the flight's first
     * poll, first, on, as it was on already as the flight started, see
     * poweredAtStart, else once it lasted SETUP_POWER_MS, by a timer.
     * Cold and dark, as they boot, the radios may restore frequencies of
     * their own, which would be taken for the pilot's, or replace what
     * was set: also where they were turned on just before the first
     * poll. The first time, it takes before and loads; power lost waits
     * anew, but keeps before, so that what the pilot set before, e.g.
     * ahead of the engine start, stays, and takes loads anew while the
     * set-up hasn't run. Each change of the power is logged, see
     * notePower.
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
        this.before = this.values();
        this.loads = loadsHeld();
        return true;
      }
      if (this.stableTimer === null) {
        this.stableTimer = setTimeout(() => {
          this.stableTimer = null;
          if (!avionicsPowered(this.busSeen)) {
            return;
          }
          this.stable = true;
          const lasted =
            "[SkyDemonConnect] the avionics' power lasted " +
            SETUP_POWER_MS / 1000 +
            " s";
          if (this.before === null) {
            this.before = this.values();
            this.loads = loadsHeld();
            console.log(
              lasted +
                ": the cockpit's values, fuel and payload now are those the pilot's are told by (" +
                loadsText(this.loads) +
                ")",
            );
          } else if (!this.over) {
            this.loads = loadsHeld();
            console.log(
              lasted +
                " again: the pilot's values stay as told before, the fuel and payload are taken anew (" +
                loadsText(this.loads) +
                ")",
            );
          } else {
            console.log(
              lasted + " again: the pilot's values stay as told before",
            );
          }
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

    /** The values the pilot's are told by: those of SETUP_VARS by key. */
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
     * them, all read back AP_VERIFY_MS later. One read back neither as
     * set nor unchanged the pilot set meanwhile: nothing is said of it.
     * Not while the aircraft taxies, faster than TAXI_OUT_KT, nor away
     * from the route's start, nor while it is off: the route waits then,
     * tried again with each poll, see tick, the reason in state; given up
     * once flown. flew tells whether the aircraft has flown in this
     * flight, current whether the flight it was for still runs.
     * @param {() => boolean} current
     * @param {boolean} flew
     * @returns {Promise<SetupTold | null>}
     */
    async attempt(current, flew) {
      const w = this.waiting;
      if (!w || this.over) {
        return null;
      }
      const generation = this.generation;
      let why = "";
      if (flew) {
        why = "the aircraft has flown";
      } else if (!this.on) {
        why = "it is off";
      } else if (!atStart(w.route)) {
        why = "not at the route's start";
      } else if (groundSpeedKt() > TAXI_OUT_KT) {
        why = "taxiing";
      }
      if (why !== this.why && why) {
        console.log("[SkyDemonConnect] cockpit not set up: " + why);
      }
      this.why = why;
      if (why) {
        this.state = "Cockpit not set up: " + why + this.armedLine(w);
        this.done = false;
        // Tried again with each poll, see tick, should the reason go,
        // e.g. the switch turned on, the aircraft settled at the start
        // as the flight starts or stopped taxiing: not once flown.
        if (flew) {
          this.waiting = null;
        }
        return null;
      }
      if (!this.watchPower()) {
        this.waitForPower();
        return null;
      }
      this.over = true;
      this.waiting = null;
      const started =
        "Cockpit set-up started: the avionics' power lasted, setting up";
      console.log("[SkyDemonConnect] " + started);
      this.state = started + this.armedLine(w);
      this.done = false;
      const now = this.values();
      const before = this.before || now;
      const loads = loadsHeld();

      /** @type {string[]} */
      const skipped = [];
      /** @type {SetupStep[]} */
      const steps = [];
      // A step goes, unless the pilot set another value since: whether it
      // does.
      /** @type {(s: SetupStep, what: string) => boolean} */
      const step = (s, what) => {
        if (!sameSetupVar(s.key, now[s.key], before[s.key])) {
          skipped.push(what + " not set: yours kept");
          return false;
        }
        steps.push(s);
        return true;
      };
      altitudeSteps(w, step, skipped);
      courseSteps(w, step, skipped);
      qnhSteps(step, skipped);
      comSteps(w, step, skipped);
      navaidSteps(w, step, skipped);
      const plan = loadsPlan(w, loads, this.loads || loads, skipped);

      const sends = steps.map((s) => s.set());
      if (plan) {
        sends.push(putLoads(plan));
      }
      await Promise.all(sends);
      await sleep(AP_VERIFY_MS);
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
      for (const s of steps) {
        const got = setupVar(s.key);
        s.got = got;
        if (sameSetupVar(s.key, got, s.want)) {
          s.result = "set";
          s.shown = s.line;
          lines.push(s.line);
        } else if (roundedSetupVar(s.key, got, s.want)) {
          // Rounded by the aircraft to its own steps, the one nearest to
          // what was set, also where it had that one already: taken, as
          // it has it.
          s.result = "set";
          s.shown = s.line + " (taken as " + setupVarText(s.key, got) + ")";
          lines.push(s.shown);
        } else if (sameSetupVar(s.key, got, now[s.key])) {
          s.result = "not";
          failed.push(s.label);
          lines.push(s.notTaken);
          bad.add(s.notTaken);
        } else {
          s.result = "";
          console.log(
            "[SkyDemonConnect] " +
              s.label +
              " set to " +
              got +
              " meanwhile, not " +
              s.want,
          );
        }
      }
      let loaded = false;
      if (plan) {
        const read = loadedParts(plan);
        loaded = read.ok;
        const line =
          (read.ok
            ? "Fuel and payload, SkyDemon's: "
            : "Fuel and payload only partly loaded: ") + read.parts.join("; ");
        lines.push(line);
        if (!read.ok) {
          failed.push("LOAD");
          bad.add(line);
        }
      }
      const all = lines.concat(skipped);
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
      told.later = this.recheck(told, steps, now, loaded, current, generation);
      return told;
    }

    /**
     * Reads each value of steps that told, see attempt, has as set once
     * more, SETUP_RECHECK_MS after its read back, and returns what to tell
     * instead where one changed, null where none did, nor once its
     * flight, of generation, was left, as current tells: an aircraft
     * whose radios boot slower than the avionics' power lasts, e.g. a TDS
     * GTN, may put back its own frequency a moment after the sim's radio
     * took what was set. One back at what it was before, now, which the
     * pilot's are told by too, see attempt's step, is set again, once,
     * while the set-up is on and the aircraft at the route's start, not
     * taxiing, and read once more SETUP_RECHECK_MS later: taken then, its
     * line says so; back again, or not set again, it is not taken, logged
     * as an error. One at another value is the pilot's, kept: neither set
     * nor not taken. The summary and state follow. loaded: the fuel and
     * payload were. Never fails.
     * @param {SetupTold} told
     * @param {SetupStep[]} steps
     * @param {Record<string, number>} now
     * @param {boolean} loaded
     * @param {() => boolean} current
     * @param {number} generation
     * @returns {Promise<SetupTold | null>}
     */
    async recheck(told, steps, now, loaded, current, generation) {
      let left = steps.filter((s) => s.result === "set");
      if (left.length === 0) {
        return null;
      }
      try {
        const lines = told.lines.slice();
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
        for (let round = 1; round <= 2 && left.length > 0; round++) {
          await sleep(SETUP_RECHECK_MS);
          if (generation !== this.generation || !current()) {
            console.log(
              "[SkyDemonConnect] cockpit set-up: not read again, the flight was left",
            );
            return null;
          }
          /** @type {SetupStep[]} */
          const again = [];
          // Set again only as the set-up would set at all, see attempt.
          const not = !this.on
            ? "the set-up is off"
            : !atStart(told.route)
              ? "not at the route's start"
              : groundSpeedKt() > TAXI_OUT_KT
                ? "taxiing"
                : "";
          for (const s of left) {
            const got = setupVar(s.key);
            const text = setupVarText(s.key, got);
            if (
              sameSetupVar(s.key, got, s.want) ||
              sameSetupVar(s.key, got, /** @type {number} */ (s.got)) ||
              roundedSetupVar(s.key, got, s.want)
            ) {
              if (s.back !== undefined) {
                say(
                  s,
                  s.shown +
                    " (set again after the aircraft put back " +
                    setupVarText(s.key, s.back) +
                    ")",
                  false,
                );
              }
            } else if (!sameSetupVar(s.key, got, now[s.key])) {
              s.result = "";
              say(s, s.label + " set to " + text + " since: yours kept", false);
            } else if (s.back === undefined && not) {
              s.result = "not";
              say(
                s,
                s.label +
                  " went back to " +
                  text +
                  " after it was set, not set again: " +
                  not,
                true,
              );
            } else if (s.back === undefined) {
              s.back = got;
              again.push(s);
              console.log(
                "[SkyDemonConnect] cockpit set-up: " +
                  s.label +
                  " went back to " +
                  text +
                  " after it was set: set again",
              );
            } else {
              s.result = "not";
              say(
                s,
                s.label +
                  " went back to " +
                  text +
                  " after it was set, also when set again: the aircraft's " +
                  s.keeper +
                  " keeps its own",
                true,
              );
            }
          }
          await Promise.all(again.map((s) => s.set()));
          left = again;
        }
        if (!changed) {
          return null;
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
          summary: setupSummary(parts, failed),
          lines,
          ok: failed.length === 0,
          route: told.route,
          parts,
          failed,
          later: Promise.resolve(null),
        };
        if (generation === this.generation && this.done) {
          this.state = setupDoneText(later);
        }
        return later;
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
  }

  /**
   * The altimeter to QNH, the sim's sea-level pressure there, by
   * BAROMETRIC, as MSFS's B key sets it, read back from the first
   * altimeter's setting: not without one, nor without the pressure. See
   * CockpitSetup.attempt for step and skipped.
   * @param {(s: SetupStep, what: string) => boolean} step
   * @param {string[]} skipped
   */
  function qnhSteps(step, skipped) {
    const hpa = Number(
      SimVar.GetSimVarValue("SEA LEVEL PRESSURE", "millibars"),
    );
    if (!Number.isFinite(setupVar("qnh")) || !(setupVar("qnh") > 0)) {
      skipped.push("QNH not set: no altimeter in the sim");
      return;
    }
    if (!(hpa > 0)) {
      skipped.push("QNH not set: no sea-level pressure from the sim");
      return;
    }
    const shown = String(Math.round(hpa));
    const what =
      "QNH " + shown + " hPa (" + (hpa * INHG_PER_HPA).toFixed(2) + " inHg)";
    step(
      {
        key: "qnh",
        want: hpa,
        set: keySetter("K:BAROMETRIC", "number", 0),
        group: "QNH",
        part: shown,
        label: "QNH",
        keeper: "altimeter",
        line: "Altimeter set to " + what + ": the sim's sea-level pressure",
        notTaken: "Altimeter " + what + " not taken by this aircraft",
      },
      "QNH",
    );
  }

  /**
   * The autopilot's altitude preselector to the level of a VFR route's
   * first leg, to whole AP_STEP_FT, a flight level as its feet: by the
   * preselector's key event, of index 1 without one, which the Garmin
   * autopilots take as a set, not as a step. Not for an IFR route, nor
   * while an altitude hold is engaged, nor without an autopilot. See
   * CockpitSetup.attempt for step and skipped.
   * @param {SetupFor} w
   * @param {(s: SetupStep, what: string) => boolean} step
   * @param {string[]} skipped
   */
  function altitudeSteps(w, step, skipped) {
    const level = firstLegLevel(w.route);
    let why = "";
    if (!w.route.vfr) {
      // An IFR route's altitudes are ATC's to give, also SkyDemon's
      // IFR+VFR, Mixed, which SkyDemonConnect serves as IFR.
      why = "not a VFR route";
    } else if (!level) {
      why = "no altitude in the route";
    } else if (!SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
      why = "no autopilot";
    } else if (SimVar.GetSimVarValue("AUTOPILOT ALTITUDE LOCK", "bool")) {
      why = "altitude hold on";
    }
    if (why || !level) {
      skipped.push("Autopilot altitude not set: " + why);
      return;
    }
    const feet = Math.round(level.feet / AP_STEP_FT) * AP_STEP_FT;
    const text = levelText(feet, level.flightLevel);
    step(
      {
        key: "alt",
        want: feet,
        set: keySetter("K:AP_ALT_VAR_SET_ENGLISH", "number", feet),
        group: "ALT",
        part: level.flightLevel ? "FL" + Math.round(feet / 100) : String(feet),
        label: "ALT",
        keeper: "autopilot",
        line: "Autopilot altitude " + text + ": the route's first leg",
        notTaken: "Autopilot altitude " + text + " not taken by this aircraft",
      },
      "Autopilot altitude",
    );
  }

  /**
   * The heading bug, with an autopilot, and the course selector of each
   * NAV radio the aircraft has to the first leg's magnetic course. See
   * CockpitSetup.attempt for step and skipped.
   * @param {SetupFor} w
   * @param {(s: SetupStep, what: string) => boolean} step
   * @param {string[]} skipped
   */
  function courseSteps(w, step, skipped) {
    const c = firstLegCourse(w.route);
    if (!c) {
      skipped.push("Heading and course not set: a first leg of no length");
      return;
    }
    const deg = degreesText(c.magnetic) + "°";
    const from =
      "the first leg's magnetic course, " +
      degreesText(c.course) +
      "° true, variation " +
      variationText(c.variation);
    /** @type {(key: string, event: string, label: string, what: string, part: string, keeper: string) => void} */
    const add = (key, event, label, what, part, keeper) => {
      step(
        {
          key,
          want: c.magnetic,
          set: keySetter(event, "number", c.magnetic),
          group: "HDG",
          part,
          label,
          keeper,
          line: what + " " + deg + ": " + from,
          notTaken: what + " " + deg + " not taken by this aircraft",
        },
        what,
      );
    };
    if (SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
      add("hdg", "K:HEADING_BUG_SET", "HDG", "Heading bug", "HDG", "autopilot");
    } else {
      skipped.push("Heading bug not set: no autopilot");
    }
    const navs = [1, 2].filter(
      (n) => !!SimVar.GetSimVarValue("NAV AVAILABLE:" + n, "bool"),
    );
    for (const n of navs) {
      add(
        "crs" + n,
        "K:VOR" + n + "_SET",
        "CRS" + n,
        "NAV" + n + " course",
        "CRS",
        "NAV radio",
      );
    }
    if (navs.length === 0) {
      skipped.push("Course not set: no NAV radio");
    } else if (navs[0] === 2) {
      skipped.push("NAV1 course not set: no NAV1");
    }
  }

  /**
   * COM2's active frequency to the departure's ATIS, COM1's to its
   * Delivery, else its Ground, and COM1's standby to Ground where
   * Delivery goes active: of the sim's airport data, of the airport at
   * the route's first point, an aerodrome. A radio the aircraft lacks is
   * left out. See CockpitSetup.attempt for step and skipped.
   * @param {SetupFor} w
   * @param {(s: SetupStep, what: string) => boolean} step
   * @param {string[]} skipped
   */
  function comSteps(w, step, skipped) {
    const airport = w.departure;
    if (!airport) {
      skipped.push("COM not set: no airport at the route's start in the sim");
      return;
    }
    const of = ident(airport) + "'s, of the sim's airport data";
    /** @type {(key: string, event: string, mhz: number, label: string, what: string, part: string) => boolean} */
    const com = (key, event, mhz, label, what, part) =>
      step(
        {
          key,
          want: mhz,
          set: keySetter(event, "Hz", Math.round(mhz * 1000) * 1000),
          group: "COM",
          part,
          label,
          keeper: "radio",
          line: what + " " + comText(mhz) + ": " + of,
          notTaken: what + " " + comText(mhz) + " not taken by this aircraft",
        },
        what,
      );
    const has = (n) => !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");

    const atis = airportFrequency(airport, FREQUENCY.ATIS);
    if (!has(2)) {
      skipped.push("COM2 not set: no COM2");
    } else if (!(atis > 0)) {
      skipped.push("COM2 not set: no ATIS in the sim's airport data");
    } else {
      com("com2", "K:COM2_RADIO_SET_HZ", atis, "COM2", "COM2 ATIS", "ATIS");
    }

    const delivery = airportFrequency(airport, FREQUENCY.Clearance);
    const ground = airportFrequency(airport, FREQUENCY.Ground);
    if (!has(1)) {
      skipped.push("COM1 not set: no COM1");
    } else if (delivery > 0) {
      const active = com(
        "com1",
        "K:COM_RADIO_SET_HZ",
        delivery,
        "COM1",
        "COM1 Delivery",
        "DEL",
      );
      // Ground on standby, for once cleared.
      if (active && ground > 0) {
        com(
          "com1s",
          "K:COM_STBY_RADIO_SET_HZ",
          ground,
          "COM1 STBY",
          "COM1 standby Ground",
          "",
        );
      }
    } else if (ground > 0) {
      com("com1", "K:COM_RADIO_SET_HZ", ground, "COM1", "COM1 Ground", "GND");
    } else {
      skipped.push(
        "COM1 not set: no Delivery or Ground in the sim's airport data",
      );
    }
  }

  /**
   * NAV1's standby frequency to the route's first VOR, NAV2's to its
   * second, and the ADF's to its first NDB, of each radio the aircraft
   * has. See CockpitSetup.attempt for step and skipped.
   * @param {SetupFor} w
   * @param {(s: SetupStep, what: string) => boolean} step
   * @param {string[]} skipped
   */
  function navaidSteps(w, step, skipped) {
    const { vors, ndbs } = routeNavaids(w.fixes);
    if (vors.length === 0) {
      skipped.push("NAV not set: no VOR on the route");
    }
    vors.slice(0, 2).forEach((fac, i) => {
      const n = i + 1;
      if (!SimVar.GetSimVarValue("NAV AVAILABLE:" + n, "bool")) {
        skipped.push("NAV" + n + " not set: no NAV" + n);
        return;
      }
      const mhz = Math.round(Number(fac.freqMHz) * 100) / 100;
      const what = "NAV" + n + " standby " + navText(mhz) + " " + ident(fac);
      step(
        {
          key: "nav" + n + "s",
          want: mhz,
          set: keySetter(
            "K:NAV" + n + "_STBY_SET_HZ",
            "Hz",
            Math.round(mhz * 100) * 10000,
          ),
          group: "NAV",
          part: ident(fac),
          label: "NAV" + n,
          keeper: "radio",
          line:
            what + ": the route's " + (n === 1 ? "first" : "second") + " VOR",
          notTaken: what + " not taken by this aircraft",
        },
        "NAV" + n + " standby",
      );
    });

    const ndb = ndbs[0];
    if (!ndb) {
      skipped.push("ADF not set: no NDB on the route");
      return;
    }
    if (!SimVar.GetSimVarValue("ADF AVAILABLE:1", "bool")) {
      skipped.push("ADF not set: no ADF");
      return;
    }
    const khz = Math.round(Number(ndb.freqMHz) * 10) / 10;
    const what = "ADF standby " + adfText(khz) + " " + ident(ndb);
    step(
      {
        key: "adfs",
        want: khz,
        set: keySetter("K:ADF_STBY_SET", "number", bcd32(khz * 1000)),
        group: "ADF",
        part: ident(ndb),
        label: "ADF",
        keeper: "radio",
        line: what + ": the route's first NDB",
        notTaken: what + " not taken by this aircraft",
      },
      "ADF standby",
    );
  }

  /**
   * The route's fuel and payload as the EFB app's Load puts them, see
   * loadPlan, null where they aren't loaded, which skipped says: only
   * with the engines off and the parking brake set, in an aircraft with
   * tanks or seats for them, the fuel only of a known unit, and not where
   * the pilot changed what it holds, now, since before, both as loadsHeld
   * has them: since the avionics' power lasted, see
   * CockpitSetup.watchPower, or since what was last put in. Kept, the
   * reason says both, see loadsChange.
   * @param {SetupFor} w
   * @param {{ gallons: number, lbs: number }} now
   * @param {{ gallons: number, lbs: number }} before
   * @param {string[]} skipped
   */
  function loadsPlan(w, now, before, skipped) {
    let why = "";
    /** @type {ReturnType<typeof loadPlan> | null} */
    let plan = null;
    if ((w.route.loads || []).length === 0) {
      why = "none in the route";
    } else if (!enginesOff()) {
      why = "the engines run";
    } else if (!SimVar.GetSimVarValue("BRAKE PARKING POSITION", "bool")) {
      why = "the parking brake is off";
    } else if (
      Math.abs(now.gallons - before.gallons) > FUEL_TOLERANCE_GAL ||
      Math.abs(now.lbs - before.lbs) > PAYLOAD_TOLERANCE_LBS
    ) {
      why = "yours kept (" + loadsChange(now, before) + ")";
    } else {
      try {
        const all = loadPlan(w.route);
        // Fuel in assumed litres may be kg: the payload goes alone.
        const assumed = !!all.fuel && all.fuel.assumed;
        if (assumed) {
          skipped.push("Fuel not loaded: its unit unknown, " + ASSUMED_TEXT);
        }
        plan = assumed
          ? Object.assign({}, all, { fuel: null, noTanks: false })
          : all;
        if (!plan.fuel && plan.stations.length === 0) {
          why = assumed ? "" : "no tanks or seats for SkyDemon's";
          plan = null;
        }
      } catch (e) {
        console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
        why = "the aircraft can't be read";
      }
    }
    if (why) {
      skipped.push("Fuel and payload not loaded: " + why);
      return null;
    }
    return plan;
  }

  /**
   * Sends a key event, at most AP_SET_MS: the sim's SetSimVarValue
   * answers with a promise, also when it refuses or takes long, which is
   * logged. Never fails: what it did is read back.
   */
  function sendKey(event, unit, value) {
    return within(
      Promise.resolve().then(() => SimVar.SetSimVarValue(event, unit, value)),
      AP_SET_MS,
    ).catch((e) => {
      console.error("[SkyDemonConnect] " + event + ": " + errorText(e));
    });
  }

  /**
   * How a SetupStep is set by a key event, see sendKey: a function that
   * sends it, which never fails.
   * @param {string} event
   * @param {string} unit
   * @param {number} value
   * @returns {() => Promise<void>}
   */
  function keySetter(event, unit, value) {
    return () => sendKey(event, unit, value);
  }

  /**
   * The fuel and payload loadsHeld has, as text for the log, e.g. "fuel
   * 60.0 gal, payload 181 lb".
   * @param {{ gallons: number, lbs: number }} held
   */
  function loadsText(held) {
    return (
      "fuel " +
      held.gallons.toFixed(1) +
      " gal, payload " +
      Math.round(held.lbs) +
      " lb"
    );
  }

  /**
   * What changed of the fuel and payload, before and now, as loadsHeld
   * has them, beyond what the aircraft may differ by, e.g. "fuel 75.0
   * gal, was 60.0 gal; payload 192 lb, was 181 lb".
   * @param {{ gallons: number, lbs: number }} now
   * @param {{ gallons: number, lbs: number }} before
   */
  function loadsChange(now, before) {
    const out = [];
    if (Math.abs(now.gallons - before.gallons) > FUEL_TOLERANCE_GAL) {
      out.push(
        "fuel " +
          now.gallons.toFixed(1) +
          " gal, was " +
          before.gallons.toFixed(1) +
          " gal",
      );
    }
    if (Math.abs(now.lbs - before.lbs) > PAYLOAD_TOLERANCE_LBS) {
      out.push(
        "payload " +
          Math.round(now.lbs) +
          " lb, was " +
          Math.round(before.lbs) +
          " lb",
      );
    }
    return out.join("; ");
  }

  /**
   * The summary's parts of the steps set, by their group in the order of
   * the steps, and of the fuel and payload, if loaded: [name, value],
   * e.g. ["ALT", "5500"], ["HDG/CRS", "075"], ["COM", "ATIS/DEL"].
   * @param {SetupStep[]} steps
   * @param {boolean} loaded
   * @returns {[string, string][]}
   */
  function summaryParts(steps, loaded) {
    /** @type {[string, string][]} */
    const out = [];
    const set = steps.filter((s) => s.result === "set");
    const alt = set.find((s) => s.group === "ALT");
    if (alt) {
      out.push(["ALT", alt.part]);
    }
    const course = set.filter((s) => s.group === "HDG");
    if (course.length > 0) {
      const names = course
        .map((s) => s.part)
        .filter((p, i, all) => all.indexOf(p) === i);
      out.push([names.join("/"), degreesText(course[0].want)]);
    }
    const qnh = set.find((s) => s.group === "QNH");
    if (qnh) {
      out.push(["QNH", qnh.part]);
    }
    for (const group of ["COM", "NAV", "ADF"]) {
      const parts = set
        .filter((s) => s.group === group && s.part)
        .map((s) => s.part);
      if (parts.length > 0) {
        out.push([group, parts.join("/")]);
      }
    }
    if (loaded) {
      out.push(["FUEL/PAYLOAD", ""]);
    }
    return out;
  }

  /**
   * The MFD's line of what the cockpit set-up set, its parts as
   * summaryParts has them, and of what the aircraft didn't take, failed,
   * by label: at most SETUP_SUMMARY_MAX characters, the parts shortened
   * one by one as needed, from the last, the radios' and the loads'
   * first, then the heading's and the autopilot's, cut as a last resort;
   * e.g. "Cockpit set: ALT 5500, HDG/CRS 075, COM ATIS/DEL, NAV INN". ""
   * for nothing.
   * @param {[string, string][]} parts
   * @param {string[]} failed
   */
  function setupSummary(parts, failed) {
    if (parts.length === 0 && failed.length === 0) {
      return "";
    }
    const notTaken = failed.length > 0 ? "not taken: " + failed.join(", ") : "";
    /** @param {Set<number>} short the parts shown without their value */
    const text = (short) => {
      const shown = parts.map(([name, value], i) => {
        if (name === "FUEL/PAYLOAD") {
          return short.has(i) ? "LOAD" : name;
        }
        return value && !short.has(i) ? name + " " + value : name;
      });
      if (shown.length === 0) {
        return "Cockpit set-up " + notTaken;
      }
      return (
        "Cockpit set: " + shown.join(", ") + (notTaken ? "; " + notTaken : "")
      );
    };
    // From the last part: the autopilot's and the heading's come first,
    // and what they set matters most.
    const order = parts.map((p, i) => parts.length - 1 - i);
    const short = new Set();
    for (const i of order.concat([-1])) {
      const line = text(short);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
      short.add(i);
    }
    return text(short).slice(0, SETUP_SUMMARY_MAX - 1) + "…";
  }
  // ---- end shared: cockpit ----
