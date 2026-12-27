  // ---- shared: setup-vars ----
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
   * Which COWS DA40 the aircraft is, "NG" or "XLS", see COWS_DA40_TITLE:
   * "" for any other. read as simCount's.
   * @param {(name: string, unit: string) => any} read
   */
  function cowsDa40(read) {
    const m = COWS_DA40_TITLE.exec(String(read("TITLE", "string")));
    return m ? m[1].toUpperCase() : "";
  }

  /**
   * Whether engine i, from 1, runs. In the COWS DA40 NG the sim's flag was
   * seen to say no for minutes with the engine running, and yes with it
   * stopped: there its RPM tells, but the flag between the two, and where
   * the sim's own RPM says that this aircraft doesn't keep that L:var.
   * UNCONFIRMED in the sim: that its engine stopped has none there either;
   * else the flag tells, as elsewhere. read as simCount's.
   * @param {number} i
   * @param {(name: string, unit: string) => any} read
   */
  function engineRuns(i, read) {
    const flag = !!read("ENG COMBUSTION:" + i, "bool");
    if (cowsDa40(read) !== "NG") {
      return flag;
    }
    const rpm = Number(read(COWS_NG_RPM, "number"));
    const sims = Number(read("GENERAL ENG RPM:" + i, "rpm"));
    return rpm > RUNNING_RPM || (flag && Math.max(rpm, sims) >= STOPPED_RPM);
  }

  /**
   * Whether the aircraft's engines all stand still, at least the first
   * looked at, as the live log does.
   */
  function enginesOff() {
    const n = Math.max(1, simCount("NUMBER OF ENGINES", MAX_ENGINES));
    for (let i = 1; i <= n; i++) {
      if (engineRuns(i, (name, unit) => SimVar.GetSimVarValue(name, unit))) {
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
    // Its four digits as a number, e.g. 7000.
    xpdr: { name: "TRANSPONDER CODE:1", unit: "number", tolerance: 0.5 },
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

  // What the pilot tapped on the EFB app's page into a standby, by key, in
  // MHz, each 0 without one since the last set-up began to set: last, and
  // before it, active, on the radio's active as the last was tapped, as
  // the pilot had flipped it there. The radio holds no other tapped since,
  // however it is flipped. L:vars, which the avionics' route plugin reads
  // too, whose set-up reads its radios again, see CockpitSetup.takeOwn.
  /** @type {Record<string, { last: string, active: string }>} */
  const TAPPED_VARS = {
    com1s: {
      last: "L:SKYDEMONCONNECT_TAPPED_COM1",
      active: "L:SKYDEMONCONNECT_TAPPED_COM1_ACTIVE",
    },
    com2s: {
      last: "L:SKYDEMONCONNECT_TAPPED_COM2",
      active: "L:SKYDEMONCONNECT_TAPPED_COM2_ACTIVE",
    },
    nav1s: {
      last: "L:SKYDEMONCONNECT_TAPPED_NAV1",
      active: "L:SKYDEMONCONNECT_TAPPED_NAV1_ACTIVE",
    },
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
   * Whether got, of the radio of SETUP_VARS' key, is one of taps, what the
   * pilot tapped, also as the aircraft rounded it.
   * @param {string} key
   * @param {number | undefined} got
   * @param {number[]} taps
   */
  function isTapped(key, got, taps) {
    return (
      got !== undefined &&
      taps.some(
        (v) => sameSetupVar(key, got, v) || roundedSetupVar(key, got, v),
      )
    );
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
    if (key === "xpdr") {
      return codeText(value);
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
  // ---- end shared: setup-vars ----
