  // ---- shared: setup-steps ----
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
  // ---- end shared: setup-steps ----
