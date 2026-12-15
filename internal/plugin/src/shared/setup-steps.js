  // ---- shared: setup-steps ----
  /**
   * The altimeter to QNH, the sim's sea-level pressure, which has the
   * altimeter read the field's elevation in the sim, rounded down, as
   * ICAO rounds a QNH, in the unit the departure, w's, gives it in, see
   * qnhInHg: to whole hPa, or to 0.01 inHg. Set by qnhSet to exactly
   * that, in sixteenths of a hPa, so that the display, the read back and
   * the line show the same: a display of the other unit shows its
   * nearest. Read back from the first altimeter's setting: not without
   * one, nor without the pressure, nor outside QNH_MIN_HPA to
   * QNH_MAX_HPA. An altimeter left on STD, see stdHeld, is read back as
   * not taken: WT's G3000 with its baro preselect takes BAROMETRIC as
   * the preselected QNH and stays on STD; heldNote's line says so. See
   * CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function qnhSteps(w, steps, skipped) {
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
    const inHg = qnhInHg(w);
    // Rounded down, a hair below a step, as the sim's value may read,
    // as that step: in inHg by more, as the sim's hPa of one inHg and
    // HPA_PER_INHG differ in the 5th decimal.
    const qnh = inHg
      ? Math.floor((hpa / HPA_PER_INHG) * 100 + 0.05) / 100
      : Math.floor(hpa + 0.001);
    const unit = inHg ? " inHg" : " hPa";
    const shown = inHg ? qnh.toFixed(2) : String(qnh);
    // In hPa, as the altimeter's setting is read.
    const set = inHg ? qnh * HPA_PER_INHG : qnh;
    if (set < QNH_MIN_HPA || set > QNH_MAX_HPA) {
      skipped.push(
        "QNH not set: the sim's sea-level pressure of " +
          shown +
          unit +
          " is out of range",
      );
      return;
    }
    // In sixteenths of a hPa, as KOHLSMAN_SET takes it.
    const raw = Math.round(set * 16);
    // In the unit it is given in alone, also in the lines and the summary.
    const what = "QNH " + shown + unit;
    steps.push({
      key: "qnh",
      want: raw / 16,
      set: (live) => qnhSet(raw, hpa, live),
      // As BAROMETRIC sets it, where the aircraft takes no KOHLSMAN_SET.
      near: hpa,
      inHg,
      group: "QNH",
      part: shown,
      label: "QNH",
      keeper: "altimeter",
      what: "Altimeter " + what,
      // Read back, as the avionics show it, to the nearest.
      text: (v) => qnhNumber(v, inHg) + unit,
      line: "Altimeter set to " + what + ": the sim's sea-level pressure",
      notTaken: "Altimeter " + what + " not taken by this aircraft",
    });
  }

  /**
   * Whether the QNH at the start of w's route is given in inHg, see
   * INHG_PREFIXES: by the ICAO code of its departure, or, where the sim
   * hasn't found it, of the route's own for it, else, of an ident that
   * isn't one, e.g. a US field's "1G4", by the departure's region in the
   * sim, and without one, as the sim may have for an airport, UNCONFIRMED,
   * by its place, see INHG_AREAS. Of no airport, in hPa.
   * @param {SetupFor} w
   */
  function qnhInHg(w) {
    const fac = w.departure;
    const start = w.route.points[0];
    if (!fac && !(start && start.aerodrome)) {
      return false;
    }
    const code = fac
      ? ident(fac)
      : (w.route.airports || [])[0] || start.ident || "";
    const of = /^[A-Z]{4}$/.test(code)
      ? code
      : String((fac && fac.region) || "").trim();
    if (of) {
      return INHG_PREFIXES.some((p) => of.startsWith(p));
    }
    const { lat, lon } = fac || start;
    return INHG_AREAS.some(
      ([south, north, west, east]) =>
        lat >= south && lat <= north && lon >= west && lon <= east,
    );
  }

  /**
   * hpa, a QNH in hPa, as an altimeter shows it, to the nearest: in inHg
   * to 0.01, e.g. "29.92", else in whole hPa, e.g. "1013".
   * @param {number} hpa
   * @param {boolean} inHg
   */
  function qnhNumber(hpa, inHg) {
    return inHg ? (hpa / HPA_PER_INHG).toFixed(2) : String(Math.round(hpa));
  }

  /**
   * Sets the first altimeter to raw, in sixteenths of a hPa, see
   * qnhSteps: by BAROMETRIC, as MSFS's B key, which takes an altimeter off
   * STD where the aircraft does, e.g. WT's G1000 NXi below 18,000 ft, and
   * sets it to the sim's sea-level pressure, hpa, then by KOHLSMAN_SET to
   * raw itself, as WT's G1000 NXi sets its own, then the other altimeters,
   * see qnhOthers. Not where BAROMETRIC was refused; without an answer in
   * time, which the sim may have taken, while live. Nor KOHLSMAN_SET
   * while the altimeter is on STD, see baroStd, BARO_WAIT_MS after
   * BAROMETRIC: WT's G3000 would pass it, of no altimeter's index, to the
   * sim's altimeter on STD. With its baro
   * preselect, it keeps BAROMETRIC as the preselected setting instead,
   * which is set to raw then, in BARO_PRESELECT_VAR, as WT's G3000 sets
   * it of a KOHLSMAN_SET on STD: the first PFD's, of the first
   * altimeter, not a second PFD's. Nothing after the wait once live
   * tells the set-up ended, e.g. started over. Never fails, see sendKey.
   * @param {number} raw
   * @param {number} hpa
   * @param {() => boolean} live
   * @returns {Promise<boolean | "late">}
   */
  async function qnhSet(raw, hpa, live) {
    const sent = await sendKey("K:BAROMETRIC", "number", 0);
    if (!sent || (sent === "late" && !live())) {
      return sent;
    }
    let std = baroStd(hpa);
    if (std) {
      await sleep(BARO_WAIT_MS);
      if (!live()) {
        return false;
      }
      std = baroStd(hpa);
    }
    const set = await sendKey(
      std ? BARO_PRESELECT_VAR : "K:KOHLSMAN_SET",
      "number",
      raw,
    );
    await qnhOthers(raw, hpa, live, std);
    return set;
  }

  /**
   * Sets the altimeters but the first, e.g. a second PFD's or the standby
   * one, to raw, see qnhSet, where they hold hpa, as BAROMETRIC set them,
   * BARO_WAIT_MS later, for the sim to have what it set: as KOHLSMAN_SET,
   * sent without an altimeter's index, set only the first, which the SDK
   * doesn't tell, UNCONFIRMED in the sim, or, with std, as the first is on
   * STD, wasn't sent. Each by a KOHLSMAN_SET of its index, see triggerKey.
   * Not where the first didn't take it and holds hpa too, so that all
   * show the same, nor one that holds another setting, the pilot's, or is
   * on STD. Never fails.
   * @param {number} raw
   * @param {number} hpa
   * @param {() => boolean} live
   * @param {boolean} std
   */
  async function qnhOthers(raw, hpa, live, std) {
    if (!ALTIMETERS.some((n) => altimeterHpa(n) > 0)) {
      return;
    }
    await sleep(BARO_WAIT_MS);
    const left = (/** @type {number} */ n) => {
      const held = altimeterHpa(n);
      return (
        sameSetupVar("qnh", held, hpa) && !sameSetupVar("qnh", held, raw / 16)
      );
    };
    if (!live() || (!std && left(1))) {
      return;
    }
    await Promise.all(
      ALTIMETERS.filter((n) => left(n) && !baroStd(hpa, n)).map((n) =>
        triggerKey("KOHLSMAN_SET", raw, n),
      ),
    );
  }

  /** The setting of altimeter n, from 1, in hPa. */
  function altimeterHpa(n) {
    return Number(
      SimVar.GetSimVarValue("KOHLSMAN SETTING MB:" + n, "millibars"),
    );
  }

  /**
   * Whether altimeter n, the first without, is on STD: by BARO_STD_VARS,
   * the L:vars MSFS's own gauges and WT's G3000 keep it in, with the
   * altimeter at STD_HPA, so that the L:var left on by another aircraft,
   * which MSFS keeps until it restarts, doesn't count where this one is
   * off it: nor where it is nearer hpa, the sim's sea-level pressure,
   * which BAROMETRIC set it to. The G1000 NXi keeps its own, and takes
   * BAROMETRIC below 18,000 ft off STD, by WT's source, UNCONFIRMED in
   * the sim.
   * @param {number} hpa
   * @param {number} [n]
   */
  function baroStd(hpa, n) {
    const held = altimeterHpa(n || 1);
    return (
      !!Number(SimVar.GetSimVarValue(BARO_STD_VARS[(n || 1) - 1], "bool")) &&
      sameSetupVar("qnh", held, STD_HPA) &&
      Math.abs(held - STD_HPA) <= Math.abs(held - hpa)
    );
  }

  /**
   * Whether step s is the QNH's and the first altimeter is on STD, see
   * qnhSteps and baroStd, not at s's QNH: not where the QNH reads as
   * STD_HPA in its unit, e.g. 1013 hPa, 1013.25 hPa rounded down, or
   * 29.92 inHg, which the altimeter on STD shows, see takenLine.
   * @param {SetupStep} s
   */
  function stdHeld(s) {
    return qnhOnStd(s) && s.text(s.want) !== s.text(STD_HPA);
  }

  /**
   * Whether step s is the QNH's and the first altimeter is on STD.
   * @param {SetupStep} s
   */
  function qnhOnStd(s) {
    return s.key === "qnh" && baroStd(/** @type {number} */ (s.near));
  }

  /**
   * The autopilot's altitude preselector to the level of a VFR route's
   * first leg, or to an IFR route's filed level, the route's own, to
   * whole AP_STEP_FT, a flight level as its feet: by the preselector's
   * key event, of index 1 without one, which most autopilots take as a
   * set, some as a step towards it, sent again then, else by a KAS
   * 297B's knob, see altitudeSet.
   * Not while an altitude hold is engaged, nor without an autopilot. See
   * CockpitSetup.attempt for steps and skipped, and altitudeSet for
   * initialized.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   * @param {() => boolean | null} initialized
   */
  function altitudeSteps(w, steps, skipped, initialized) {
    // An IFR route, also SkyDemon's IFR+VFR, Mixed, which SkyDemonConnect
    // serves as IFR, is filed at the route's level, its cruise, whatever
    // its first leg: its legs at that level say "MSL", which
    // SkyDemonConnect serves as the route's. ATC may clear lower at
    // first; the pilot sets that after the set-up.
    const filed = !w.route.vfr && w.route.levelFt > 0;
    const level = filed
      ? { feet: w.route.levelFt, flightLevel: !!w.route.flightLevel }
      : firstLegLevel(w.route);
    let why = "";
    if (!level) {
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
    /** @type {SetupStep} */
    const step = {
      key: "alt",
      want: feet,
      set: (live) => altitudeSet(step, live, initialized),
      group: "ALT",
      part: level.flightLevel ? "FL" + Math.round(feet / 100) : String(feet),
      label: "ALT",
      keeper: "autopilot",
      what: "Autopilot altitude " + text,
      text: (v) => levelText(v, level.flightLevel),
      line:
        "Autopilot altitude " +
        text +
        (filed ? ": the route's filed level" : ": the route's first leg"),
      notTaken: "Autopilot altitude " + text + " not taken by this aircraft",
    };
    steps.push(step);
  }

  /**
   * Sets the altitude preselector to step's want by its key event, read
   * back at once and, where not as set, ALT_READS times more, ALT_WAIT_MS
   * apart, see altitudeRead. One that moved it, but not to want, as an
   * autopilot that takes the key event as one step towards it does, see
   * AP_ALT_EVENT, its first maybe away from want, gets it again, and so
   * on; one that didn't move it once more, as a key event the aircraft
   * dropped may. It stops as set; once live doesn't tell the set-up
   * still runs; at a key event refused or without an answer, see
   * sendKey; at a second in a row that didn't move it; and after as many
   * as the thousands between want and what the first left, and
   * ALT_SETS_MORE more, ALT_SETS_MAX at most. Back at a value it had, as
   * steps coarser than want's tolerance go back and forth around it,
   * e.g. the G1000 NXi's of 50 m, it stops at the nearer of the last
   * two, sent once more where it isn't there, which marks step near,
   * taken as the aircraft has it, see takenLine; where those two aren't
   * either side of want, it stops short. One that stopped short of want
   * after it moved it, but for the set-up's end, marks step stepped,
   * read back as not taken, see readStep and CockpitSetup.recheck. Logs
   * what it sent where it sent more than one, or stopped after a move,
   * as an error where it stopped short. Where the key event left the
   * preselector as it was, the knob of Black Square's Bonanza's KAS 297B,
   * which doesn't take it, see kasKnob, while the aircraft is that
   * Bonanza, see kasOn. A knob that may have clicked marks step byKnob,
   * so that one that left it between, neither as it was nor as wanted,
   * is read back as not taken, see readStep and CockpitSetup.recheck;
   * only one that changed the preselector, as first set, is told in
   * step's lines. The knob stops once live doesn't tell the set-up still
   * runs. Where initialized tells that the avionics' altitude select
   * isn't initialised yet, see CockpitSetup.altInitialized, and the
   * preselector holds want already, WT's AltitudeSelectManager would
   * ignore the key event and stay so, showing no altitude: it is sent
   * want + AP_STEP_FT first, which one that takes a set as a step takes
   * as one from the indicated altitude, read back as each is, then want
   * as above, and its state is read back after, see altitudeNudged.
   * Never fails: what it did is read back.
   * @param {SetupStep} step
   * @param {() => boolean} live
   * @param {() => boolean | null} initialized
   */
  async function altitudeSet(step, live, initialized) {
    // Of this set only: set again, see recheck, the key event may take.
    step.byKnob = false;
    step.near = undefined;
    step.unselected = false;
    const held = setupVar("alt");
    const nudge =
      live() && initialized() === false && sameSetupVar("alt", held, step.want);
    if (nudge) {
      await sendKey(AP_ALT_EVENT, "number", step.want + AP_STEP_FT);
      // Read back, also so that the next comes after a step's lock.
      await altitudeRead(held, step.want + AP_STEP_FT, live);
      altitudeNudgeLog(held, step.want + AP_STEP_FT);
    }
    // After the nudge, which the log says first, the steps from there.
    const from = setupVar("alt");
    // What each key event that moved it left, to tell one it had.
    /** @type {number[]} */
    const seen = [];
    let sends = 0;
    let moves = 0;
    let still = 0;
    let most = 0;
    let why = "";
    let note = "";
    let ended = false;
    let knob = NaN;
    for (;;) {
      const before = setupVar("alt");
      const took = await sendKey(AP_ALT_EVENT, "number", step.want);
      sends++;
      const now = await altitudeRead(before, step.want, live);
      if (sameSetupVar("alt", now, step.want)) {
        break;
      }
      if (sends === 1) {
        const gap = Math.abs(step.want - now);
        most = Math.min(
          ALT_SETS_MAX,
          (Number.isFinite(gap) ? Math.ceil(gap / 1000) : 0) + ALT_SETS_MORE,
        );
      }
      // Not a value read as none, NaN.
      const moved = Number.isFinite(now) && !sameSetupVar("alt", now, before);
      const back = moved && seen.some((v) => sameSetupVar("alt", v, now));
      const last = seen[seen.length - 1];
      if (moved) {
        moves++;
        still = 0;
        seen.push(now);
      } else if (Number.isFinite(now) && live() && kasOn()) {
        knob = now;
        break;
      }
      if (!live()) {
        ended = true;
        why = "stopped, the set-up ended";
      } else if (took === "late") {
        why = "stopped, one got no answer";
      } else if (!took) {
        why = "stopped, one was refused";
      } else if (!moved && ++still > 1) {
        why = "stopped, 2 in a row didn't move it";
      } else if (back) {
        const near =
          Math.abs(last - step.want) < Math.abs(now - step.want) ? last : now;
        if ((last - step.want) * (now - step.want) < 0) {
          if (!sameSetupVar("alt", near, now)) {
            await sendKey(AP_ALT_EVENT, "number", step.want);
            sends++;
            await altitudeRead(now, step.want, live);
          }
          if (sameSetupVar("alt", setupVar("alt"), near)) {
            step.near = near;
            note = "the nearest of its steps to " + step.want;
            break;
          }
        }
        why = "stopped, it went back and forth";
      } else if (sends >= most) {
        why = "stopped, " + most + " sent";
      }
      if (why) {
        break;
      }
    }
    // Short but for the set-up's end, e.g. a tap's set-up taking over.
    const short = !!why && !ended;
    step.stepped = short && moves > 0;
    if (sends > 1 || (why && moves > 0)) {
      altitudeLog(from, sends, moves, why || note, short);
    }
    if (Number.isFinite(knob)) {
      await altitudeKnob(step, knob, live);
    }
    if (nudge) {
      await altitudeNudged(step, live, initialized);
    }
  }

  /**
   * Logs that altitudeSet sent sent first, as the avionics' altitude
   * select wasn't initialised at held, e.g. "ALT 3000 not initialised by
   * the avionics: sent 3100 first, ALT now 700".
   * @param {number} held
   * @param {number} sent
   */
  function altitudeNudgeLog(held, sent) {
    setupNote(
      "ALT " +
        Math.round(held) +
        " not initialised by the avionics: sent " +
        sent +
        " first, ALT now " +
        Math.round(setupVar("alt")),
    );
  }

  /**
   * Reads back whether the avionics' altitude select is initialised
   * after altitudeSet sent want + AP_STEP_FT, then want: once more
   * ALT_WAIT_MS later where not yet, as another of the avionics'
   * instruments may hold it and tell it a moment later. One still not
   * initialised marks step unselected, read back as not taken, see
   * readStep: the PFD shows no altitude, and the autopilot arms no
   * altitude capture. Logs it, as an error where so, e.g. "ALT 3000,
   * initialised by the avionics now".
   * @param {SetupStep} step
   * @param {() => boolean} live
   * @param {() => boolean | null} initialized
   */
  async function altitudeNudged(step, live, initialized) {
    if (initialized() === false && live()) {
      await sleep(ALT_WAIT_MS);
    }
    step.unselected = initialized() === false;
    setupNote(
      "ALT " +
        Math.round(setupVar("alt")) +
        (step.unselected
          ? ", still not initialised by the avionics"
          : ", initialised by the avionics now"),
      step.unselected,
    );
  }

  /**
   * The preselector, read at once after its key event, and, where neither
   * as want nor moved from before, ALT_READS times more, ALT_WAIT_MS
   * apart, see altitudeSet: once moved, not at once, so that the next key
   * event comes no sooner. Not once live doesn't tell the set-up still
   * runs.
   * @param {number} before
   * @param {number} want
   * @param {() => boolean} live
   */
  async function altitudeRead(before, want, live) {
    let now = setupVar("alt");
    for (
      let i = 0;
      i < ALT_READS && !sameSetupVar("alt", now, want) && live();
      i++
    ) {
      await sleep(ALT_WAIT_MS);
      now = setupVar("alt");
      if (!sameSetupVar("alt", now, before)) {
        break;
      }
    }
    return now;
  }

  /**
   * Logs what altitudeSet sent, of the preselector at from first, sends
   * key events, moves of which moved it, and why it stopped, as an error
   * where short, e.g. "ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 11 x,
   * ALT now 4500".
   * @param {number} from
   * @param {number} sends
   * @param {number} moves
   * @param {string} why
   * @param {boolean} short
   */
  function altitudeLog(from, sends, moves, why, short) {
    setupNote(
      "ALT " +
        Math.round(from) +
        (moves > 0 ? " stepped by " : " unchanged by ") +
        AP_ALT_EVENT +
        ": " +
        sends +
        " x, ALT now " +
        Math.round(setupVar("alt")) +
        (why ? ": " + why : ""),
      short,
    );
  }

  /**
   * Sets the altitude preselector to step's want by the KAS 297B's knob,
   * from now, which the key event left as it was, see altitudeSet.
   * @param {SetupStep} step
   * @param {number} now
   * @param {() => boolean} live
   */
  async function altitudeKnob(step, now, live) {
    step.byKnob = (await kasKnob(now, step.want, live)) > 0;
    // Once read back, recheck says what it set again: see it.
    if (
      step.byKnob &&
      step.result === undefined &&
      !sameSetupVar("alt", setupVar("alt"), now) &&
      !step.line.endsWith(KAS_BY_KNOB)
    ) {
      step.line += KAS_BY_KNOB;
      step.notTaken += KAS_BY_KNOB;
    }
  }

  /**
   * What the aircraft holds of its autopilot's altitude, for the log,
   * see heldNote: the indicated altitude, the preselectors of index 1 to
   * 3, the slot the autopilot uses, and whether it and its altitude hold
   * are on. One that takes the key event as a step, e.g. the C182T's
   * G1000 NXi, which stepped to 700 ft of 4,500, is sent it again, see
   * altitudeSet; why another didn't take it, or changed what it set, is
   * UNCONFIRMED: these tell it.
   */
  function altitudeHeld() {
    const number = (name, unit) => {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      return Number.isFinite(v) ? String(Math.round(v)) : "none";
    };
    const feet = (name) => number(name, "feet") + " ft";
    const on = (name) => (SimVar.GetSimVarValue(name, "bool") ? "on" : "off");
    // The preselectors of the other indexes, as AP_ALTITUDE's is named.
    const other = (/** @type {number} */ i) =>
      AP_ALTITUDE.replace(/\d+$/, String(i));
    return (
      "indicated altitude " +
      feet("INDICATED ALTITUDE") +
      ", " +
      AP_ALTITUDE +
      " " +
      feet(AP_ALTITUDE) +
      ", :2 " +
      feet(other(2)) +
      ", :3 " +
      feet(other(3)) +
      ", slot " +
      number("AUTOPILOT ALTITUDE SLOT INDEX", "number") +
      ", autopilot " +
      on("AUTOPILOT MASTER") +
      ", altitude hold " +
      on("AUTOPILOT ALTITUDE LOCK")
    );
  }

  /**
   * What the line of step s adds where it wasn't taken, or changed
   * meanwhile: for the autopilot's altitude, ALT_UNSELECTED in
   * parentheses where the avionics' altitude select is still not
   * initialised, see altitudeNudged; for the QNH, QNH_STD in
   * parentheses where the altimeter is on STD, see stdHeld; else "". For
   * the autopilot's altitude, logs what the aircraft holds of it, see
   * altitudeHeld and setupNote, as an error where not taken, e.g. "ALT
   * 4500, the aircraft holds: indicated altitude 1203 ft, ...": the line
   * stays short.
   * @param {SetupStep} s
   */
  function heldNote(s) {
    if (s.key === "qnh") {
      return stdHeld(s) ? " (" + QNH_STD + ")" : "";
    }
    if (s.key !== "alt") {
      return "";
    }
    setupNote(
      "ALT " + Math.round(s.want) + ", the aircraft holds: " + altitudeHeld(),
      s.result === "not",
    );
    return s.unselected ? " (" + ALT_UNSELECTED + ")" : "";
  }

  // What heldNote adds of an altitude select still not initialised, see
  // altitudeNudged.
  const ALT_UNSELECTED = "no altitude selected on the avionics";

  // What heldNote adds of an altimeter on STD, see stdHeld.
  const QNH_STD = "the altimeter is on STD";

  /**
   * Whether the KAS 297B's knob is acted on: the aircraft is Black
   * Square's Bonanza, by its TITLE, see KAS_TITLE, the KAS 297B's circuit
   * on, its self-test off.
   */
  function kasOn() {
    return (
      KAS_TITLE.every((re) => re.test(simString("TITLE"))) &&
      !!SimVar.GetSimVarValue(KAS_CIRCUIT, "bool") &&
      !SimVar.GetSimVarValue(KAS_TEST, "bool")
    );
  }

  /**
   * Turns the KAS 297B's knob from the altitude selected, from, to to,
   * both in feet, by the aircraft's H events: the outer knob in 1000 ft,
   * the inner in 100 ft, the hundreds within the thousand from has, so
   * that none crosses a thousand, whether the selector carries it or
   * not. The thousands are read back first, ALT_WAIT_MS after their last
   * click, the hundreds turned only where the selector moved by them: one
   * that keeps its selection elsewhere gets no more. Stops once live
   * doesn't tell the set-up still runs, and at a click without an
   * answer, see sendKey: each after it would wait as long, and the read
   * back of all the set-up set with it. Logs what it sent and what the
   * selector then has. None where it would take more than KAS_MAX_TURNS
   * clicks. Returns the clicks it may have made: those the sim answered,
   * and one without an answer in time, which it may still take. Never
   * fails.
   * @param {number} from
   * @param {number} to
   * @param {() => boolean} live
   */
  async function kasKnob(from, to, live) {
    const a = Math.round(from / AP_STEP_FT) * AP_STEP_FT;
    const b = Math.round(to / AP_STEP_FT) * AP_STEP_FT;
    const thousands = Math.floor(b / 1000) - Math.floor(a / 1000);
    const hundreds = Math.round(
      (b - Math.floor(b / 1000) * 1000 - (a - Math.floor(a / 1000) * 1000)) /
        100,
    );
    /** @type {[string, number][]} */
    const turns = [
      ["1000", thousands],
      ["100", hundreds],
    ];
    const sent = [];
    if (Math.abs(thousands) + Math.abs(hundreds) > KAS_MAX_TURNS) {
      kasLog(
        "knob not turned from " +
          a +
          " to " +
          b +
          ": more than " +
          KAS_MAX_TURNS +
          " clicks",
        true,
      );
      return 0;
    }
    let why = "";
    let clicks = 0;
    for (const [size, n] of turns) {
      if (n === 0) {
        continue;
      }
      const event = "H:kas297b_" + size + (n > 0 ? "_INC" : "_DEC");
      let i = 0;
      while (i < Math.abs(n) && !why) {
        if (!live()) {
          why = "stopped, the set-up ended";
        } else {
          const took = await sendKey(event, "number", 0);
          if (took === "late") {
            clicks++;
            why = "stopped, a click got no answer";
          } else if (!took) {
            why = "stopped, a click was refused";
          }
        }
        if (!why) {
          i++;
          await sleep(KAS_TURN_MS);
        }
      }
      sent.push(i + " x " + event);
      clicks += i;
      if (why) {
        break;
      }
      if (size !== "1000") {
        continue;
      }
      // As slow to show as the key event may be, see altitudeSet.
      await sleep(ALT_WAIT_MS);
      if (!sameSetupVar("alt", setupVar("alt"), a + n * 1000)) {
        why =
          "the selector didn't move by " + n * 1000 + " ft: no hundreds turned";
        break;
      }
    }
    kasLog(
      "ALT " +
        Math.round(from) +
        " unchanged by " +
        AP_ALT_EVENT +
        ", its knob turned " +
        sent.join(", ") +
        (why ? ", " + why : "") +
        ": ALT now " +
        Math.round(setupVar("alt")),
      why !== "",
    );
    return clicks;
  }

  /** Logs text of the KAS 297B's knob, as an error with bad. */
  function kasLog(text, bad) {
    setupNote("KAS 297B: " + text, bad);
  }

  /**
   * The heading bug, with an autopilot, to the first leg's magnetic
   * course, and the course selector of each NAV radio the aircraft has
   * to the course in to the VOR its active tunes, see navaidSteps, NAV1's
   * the route's first, NAV2's its second, on the leg to it, see
   * vorLegCourse, else to the first leg's: in the summary as CRS1 or
   * CRS2 where it differs from that, see summaryParts. See
   * CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function courseSteps(w, steps, skipped) {
    const c = firstLegCourse(w.route);
    if (!c) {
      skipped.push("Heading and course not set: a first leg of no length");
      return;
    }
    /** @type {(key: string, event: string, label: string, what: string, part: string, keeper: string, course: NonNullable<typeof c>, leg: string) => SetupStep} */
    const add = (key, event, label, what, part, keeper, course, leg) => {
      const deg = degreesText(course.magnetic) + "°";
      const own = course.magnetic !== c.magnetic;
      /** @type {SetupStep} */
      const step = {
        key,
        want: course.magnetic,
        set: keySetter(event, "number", course.magnetic),
        group: own ? label : "HDG",
        part: own ? label : part,
        label,
        keeper,
        what: what + " " + deg,
        text: (v) => setupVarText(key, v) + "°",
        line:
          what +
          " " +
          deg +
          ": " +
          leg +
          " magnetic course, " +
          degreesText(course.course) +
          "° true, variation " +
          variationText(course.variation),
        notTaken: what + " " + deg + " not taken by this aircraft",
      };
      steps.push(step);
      return step;
    };
    const first = "the first leg's";
    if (SimVar.GetSimVarValue("AUTOPILOT AVAILABLE", "bool")) {
      add(
        "hdg",
        "K:HEADING_BUG_SET",
        "HDG",
        "Heading bug",
        "HDG",
        "autopilot",
        c,
        first,
      );
    } else {
      skipped.push("Heading bug not set: no autopilot");
    }
    const navs = [1, 2].filter(
      (n) => !!SimVar.GetSimVarValue("NAV AVAILABLE:" + n, "bool"),
    );
    const { vors } = routeNavaids(w.fixes);
    for (const n of navs) {
      const vor = vors[n - 1];
      const to = vor ? vorLegCourse(w, vor) : null;
      const step = add(
        "crs" + n,
        "K:VOR" + n + "_SET",
        "CRS" + n,
        "NAV" + n + " course",
        "CRS",
        "NAV radio",
        to || c,
        to ? "the leg to " + ident(vor) + "'s" : first,
      );
      // Set again only with its radio on that VOR, see again.
      if (to) {
        step.follows = { key: "nav" + n, vor: ident(vor) };
      }
    }
    if (navs.length === 0) {
      skipped.push("Course not set: no NAV radio");
    } else if (navs[0] === 2) {
      skipped.push("NAV1 course not set: no NAV1");
    }
  }

  /**
   * The COM radios' frequencies, see frequencySteps, then each radio's
   * receive on, also without a departure, so that the pilot hears both:
   * by COM1_RECEIVE_SELECT and COM2_RECEIVE_SELECT, sent only where it
   * reads off, also on the mic's radio, read as an audio panel's
   * buttons, see SETUP_VARS, and read back so. A receive is never turned
   * off, nor the transmitter changed: that stays the pilot's. A radio
   * the aircraft lacks is left out. See CockpitSetup.attempt for steps
   * and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function comSteps(w, steps, skipped) {
    frequencySteps(w, steps, skipped);
    for (const n of [1, 2]) {
      if (!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool")) {
        continue;
      }
      const key = "com" + n + "rx";
      const what = "COM" + n + " receive on";
      steps.push({
        key,
        want: 1,
        // Only where it reads off, as a GMA 340's button sends it: an
        // aircraft may take the event as a toggle. On already, it is
        // taken as it is, see readStep.
        set: () =>
          sameSetupVar(key, setupVar(key), 1)
            ? Promise.resolve(true)
            : sendKey("K:COM" + n + "_RECEIVE_SELECT", "number", 1),
        group: "COM",
        part: "",
        label: "COM" + n + " RX",
        keeper: "audio panel",
        what,
        text: (v) => setupVarText(key, v),
        line: what,
        notTaken: what + " not taken by this aircraft",
      });
    }
  }

  /**
   * COM2 to the departure's ATIS, its standby to another of a different
   * frequency, see departureAtis, else to the guard frequency, GUARD_MHZ;
   * COM1 to the first frequency the pilot calls there, its standby to
   * the next, see departureCalls: of the sim's airport data, of the
   * airport at the route's first point, an aerodrome, else none, skipped
   * saying why, see SetupFor.noDeparture. Without an ATIS, or without
   * that airport, COM2's active goes to guard instead, its standby
   * stays as it is, also where it reads guard already. COM1's standby
   * without a next stays as it is. A radio the aircraft lacks is left
   * out. See CockpitSetup.attempt for steps and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function frequencySteps(w, steps, skipped) {
    const airport = w.departure;
    if (!airport) {
      skipped.push(
        "COM frequencies of the departure not set: no airport at the route's start in the sim" +
          (w.noDeparture ? ": " + w.noDeparture : ""),
      );
    }
    const of = airport ? ident(airport) + "'s, of the sim's airport data" : "";
    // from: where the frequency came from, as its line says it, "" for
    // none of the airport's data.
    /** @type {(key: string, event: string, mhz: number, label: string, what: string, part: string, from?: string) => void} */
    const com = (key, event, mhz, label, what, part, from = of) => {
      steps.push({
        key,
        want: mhz,
        set: keySetter(event, "Hz", Math.round(mhz * 1000) * 1000),
        group: "COM",
        part,
        label,
        keeper: "radio",
        what: what + " " + comText(mhz),
        text: comText,
        line: what + " " + comText(mhz) + (from ? ": " + from : ""),
        notTaken: what + " " + comText(mhz) + " not taken by this aircraft",
      });
    };
    const has = (n) => !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");

    // A standby has no part in the summary, which stays short.
    const atis = airport ? departureAtis(airport) : null;
    if (!has(2)) {
      skipped.push("COM2 not set: no COM2");
    } else if (!atis) {
      // Without an ATIS to listen to, guard on the active, which the
      // pilot hears, not of the airport's data: the standby stays.
      com(
        "com2",
        "K:COM2_RADIO_SET_HZ",
        GUARD_MHZ,
        "COM2",
        "COM2 guard",
        "GUARD",
        "",
      );
      if (airport) {
        skipped.push("COM2 standby not set: no ATIS in the sim's airport data");
      }
    } else {
      const a = atis.active;
      com(
        "com2",
        "K:COM2_RADIO_SET_HZ",
        a.mhz,
        "COM2",
        "COM2 " + a.what,
        "ATIS",
      );
      // Without a second ATIS, guard: not of the airport's data.
      const s = atis.standby;
      com(
        "com2s",
        "K:COM2_STBY_RADIO_SET_HZ",
        s ? s.mhz : GUARD_MHZ,
        "COM2 STBY",
        "COM2 standby " + (s ? s.what : "guard"),
        "",
        s ? of : "",
      );
    }

    if (!airport) {
      return;
    }
    const calls = departureCalls(airport, !!w.route.vfr, w.fis || null);
    // A FIS or the field's FSS by its name, e.g. "EPZG's POZNAN
    // INFORMATION, of the sim's airport data", or openAIP's FIS, with
    // openAIP's credit, e.g. "MUENCHEN INFORMATION, of openAIP
    // (www.openaip.net), CC BY-NC 4.0".
    const named = (/** @type {{ name: string, from?: string }} */ f) => {
      if (f.from === OPENAIP) {
        return (f.name ? f.name + ", " : "") + OPENAIP_CREDIT;
      }
      return f.name
        ? ident(airport) + "'s " + f.name + ", of the sim's airport data"
        : of;
    };
    if (!has(1)) {
      skipped.push("COM1 not set: no COM1");
    } else if (!calls) {
      skipped.push(
        "COM1 not set: no Delivery, Ground, Tower, CTAF or Unicom in the sim's airport data",
      );
    } else {
      const a = calls.active;
      com(
        "com1",
        "K:COM_RADIO_SET_HZ",
        a.mhz,
        "COM1",
        "COM1 " + a.what,
        a.part,
        named(a),
      );
      const b = calls.standby;
      if (b) {
        com(
          "com1s",
          "K:COM_STBY_RADIO_SET_HZ",
          b.mhz,
          "COM1 STBY",
          "COM1 standby " + b.what,
          "",
          named(b),
        );
      }
    }
  }

  /**
   * The flight information service of airport, its FIS, for COM1's
   * standby, see departureCalls: each of its frequencies the COM radios
   * tune, see airportFrequencies, in the sim's order, named with the
   * whole word "INFORMATION", e.g. EPZG's Unicom "POZNAN INFORMATION",
   * but a recorded one, an ATIS, AWOS or ASOS, or of the kind FSS, but a
   * US one named "RADIO", e.g. "MCALESTER RADIO", which isn't a FIS:
   * { mhz, what, part, name }, name the sim's, "" without. A field's own
   * station named "INFO", e.g. "Ingolstadt Info", isn't one; a UK one
   * named "INFORMATION", e.g. "WELLESBOURNE INFORMATION", is, so that
   * where it is the active the next is tried, e.g. "LONDON INFORMATION".
   * Nor is the field's Radio, see fieldFss, nor, at a field without a
   * Tower, an FSS named after the field but not as an FIR's, see fssRank
   * and fisNamed, also beside its CTAF; beside a Tower it isn't the
   * field's own.
   * @param {any} airport
   */
  function fisFrequencies(airport) {
    const own = fieldFss(airport);
    const tower = airportFrequency(airport, FREQUENCY.Tower) > 0;
    return airportFrequencies(airport)
      .filter(
        (f) =>
          isFis(f) &&
          !(own && f.mhz === own.mhz && f.name === own.name) &&
          (tower || fisNamed(airport, f) || fssRank(airport, f) === 0),
      )
      .map((f) => ({ mhz: f.mhz, what: "FIS", part: "", name: f.name.trim() }));
  }

  // Where a FIS came from that isn't of the sim's airport data, see
  // openaipFis, and how a line says it, with openAIP's credit, as the
  // pilot log's names have it, and an arrival's, as one of its parts.
  const OPENAIP = "openAIP";
  const OPENAIP_CREDIT = "of openAIP (www.openaip.net), CC BY-NC 4.0";
  const OPENAIP_PART = "of openAIP (www.openaip.net, CC BY-NC 4.0)";

  /**
   * The FIS of openAIP's at airport, the sim's facility, as
   * SkyDemonConnect tells it, see FIS_URL, by the airport's position and
   * code: { mhz, what, part, name, from }, what "FIS", part "", name the
   * FIS's, e.g. "MUENCHEN INFORMATION", else its sector's, from OPENAIP;
   * null without one, as with openAIP off or without a key in
   * SkyDemonConnect, without an answer within FIS_MS, or one that isn't
   * SkyDemonConnect's, as from an older one: logged, with why.
   * Never fails.
   * @param {any} airport
   * @returns {Promise<{ mhz: number, what: string, part: string, name: string, from: string } | null>}
   */
  async function openaipFis(airport) {
    const code = ident(airport);
    const what = "[SkyDemonConnect] FIS of " + code + " of openAIP: ";
    const lat = Number(airport.lat);
    const lon = Number(airport.lon);
    if (!isFinite(lat) || !isFinite(lon)) {
      return null;
    }
    try {
      const asked = await fetchProven(
        FIS_URL +
          "?lat=" +
          lat.toFixed(5) +
          "&lon=" +
          lon.toFixed(5) +
          "&icao=" +
          queryValue(code),
        undefined,
        FIS_MS,
      );
      if (!asked.proven || !asked.resp.ok) {
        console.log(
          what +
            "none, HTTP " +
            asked.resp.status +
            (asked.proven ? "" : " without SkyDemonConnect's proof"),
        );
        return null;
      }
      const v = JSON.parse(asked.body) || {};
      const mhz = Number(v.mhz);
      if (!(mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ)) {
        console.log(what + "none, " + (textOf(v.reason) || "none told"));
        return null;
      }
      const name = (textOf(v.name) || textOf(v.sector)).trim();
      console.log(what + comText(mhz) + (name ? " " + name : ""));
      return { mhz, what: "FIS", part: "", name, from: OPENAIP };
    } catch (e) {
      console.log(what + "none, " + errorText(e));
      return null;
    }
  }

  /**
   * Whether a FIS of openAIP's would go on COM1's standby at airport, see
   * departureCalls, of a VFR route, vfr: at one whose own data in the
   * sim has no FIS but on COM1's active, see fisFrequencies, where it
   * would be the next called once out of the zone, so that it is asked
   * for only then.
   * @param {any} airport
   * @param {boolean} vfr
   */
  function wantsOpenaipFis(airport, vfr) {
    // A stand-in of no frequency, which none is the same as.
    const probe = { mhz: NaN, what: "FIS", part: "", name: "", from: OPENAIP };
    const calls = departureCalls(airport, vfr, probe);
    return !!calls && calls.standby === probe;
  }

  // The words of a station's name that tell its kind, not its place, see
  // fssRank: "KEMPTEN RADIO" is Kempten's.
  const STATION_WORDS = ["RADIO", "INFO", "INFORMATION", "AFIS", "FIS"];

  // Words of an airport's name that don't tell its place, see nameRank.
  const FIELD_WORDS = [
    "AERODROME",
    "AERODROMO",
    "AEROPORT",
    "AEROPORTO",
    "AEROPUERTO",
    "AIRFIELD",
    "AIRPARK",
    "AIRPORT",
    "FIELD",
    "FLUGHAFEN",
    "FLUGPLATZ",
    "INTERNATIONAL",
    "INTL",
    "MUNICIPAL",
    "REGIONAL",
  ];

  /**
   * The words of text, upper case, of letters and digits, the letters
   * without their accents, e.g. "MUNCHEN" of "München", also of one
   * decomposed, or with umlauts spelt out, e.g. "MUENCHEN"; ß is SS, Æ
   * AE, Ł L, Ø O and Đ D.
   * @param {string} text
   * @param {boolean} umlauts
   */
  function textWords(text, umlauts) {
    let upper = text.normalize("NFC").toUpperCase();
    if (umlauts) {
      upper = upper.replace(/Ä/g, "AE").replace(/Ö/g, "OE").replace(/Ü/g, "UE");
    }
    return upper
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/Æ/g, "AE")
      .replace(/Ł/g, "L")
      .replace(/Ø/g, "O")
      .replace(/Đ/g, "D")
      .split(/[^A-Z0-9]+/)
      .filter((w) => !!w);
  }

  /**
   * The start of the ICAO code of airport's country, e.g. "ED", by its
   * region in the sim, without one by its ident, "" without either.
   * @param {any} airport
   */
  function countryOf(airport) {
    return (
      String(airport.region || "").trim() ||
      (airport.icaoStruct || airport.icao ? ident(airport) : "")
    ).toUpperCase();
  }

  /**
   * Whether f, a station of airport, is named as an FIR's FIS may be,
   * after the FIR's city, e.g. "PRAHA INFORMATION": with the word
   * INFORMATION or FIS, or INFO, e.g. France's "LYON INFO", but not AFIS,
   * an aerodrome's always. Not at a German field, whose own "Info" is,
   * nor at a UK one, whose own AFIS is an "Information", as only London's
   * and Scottish are an FIR's there. A Canadian "RADIO" is too, e.g. the
   * flight information centre's "EDMONTON RADIO".
   * @param {any} airport
   * @param {{ name: string }} f
   */
  function fisNamed(airport, f) {
    const country = countryOf(airport);
    const words = textWords(f.name, false);
    const has = (/** @type {string[]} */ ...any) =>
      words.some((w) => any.includes(w));
    if (/^EG/.test(country)) {
      return has("INFORMATION", "INFO", "FIS") && has("LONDON", "SCOTTISH");
    }
    return (
      has("INFORMATION", "FIS") ||
      (has("INFO") && !/^E[DT]/.test(country)) ||
      (has("RADIO") && /^C/.test(country))
    );
  }

  /**
   * Whether airport is a US field, where an FSS is Flight Service,
   * whatever its name, never the field's own: by its region, the sim's,
   * K, P, TJ or TI, e.g. "K4", "PA" or "TJ" of Puerto Rico; without one by
   * its ident, of 4 characters and the same letters, e.g. KMLC or TJSJ. A
   * US field's ident of 3 characters, the FAA's, e.g. "K3A", is one
   * only by its region: without, it could be any country's.
   * @param {any} airport
   */
  function usField(airport) {
    const region = String(airport.region || "").trim();
    if (region) {
      return /^([KP]|T[JI])/i.test(region);
    }
    const id = airport.icaoStruct || airport.icao ? ident(airport) : "";
    return /^([KP][A-Z0-9]{3}|T[JI][A-Z0-9]{2})$/.test(id);
  }

  /**
   * How well f, of airportFrequencies, an FSS of airport, is named after
   * it, as the field's own station, see fieldFss and nameRank: 0 for not,
   * as at a US field, see usField.
   * @param {any} airport
   * @param {{ name: string, type: number }} f
   */
  function fssRank(airport, f) {
    return f.type !== FREQUENCY.FSS || usField(airport)
      ? 0
      : nameRank(airport, f);
  }

  /**
   * How well f, a station of airport, is named after it: 0 for not, else
   * from 1, the best. Named after it, the words of its name, see
   * textWords, but single letters, e.g. of "A/G", and those of its kind,
   * STATION_WORDS, are all words of the airport's name, but FIELD_WORDS,
   * or of its city, as the sim's facility has them, see simText, with or
   * without umlauts, and at least one. One named as an FIR's, see
   * fisNamed, is by the name only, and of a name of several words by one
   * after the first, which may be the FIR's city, whatever the sim has as
   * the field's: e.g. "LETNANY INFORMATION" at PRAHA LETNANY, but not
   * "PRAHA INFORMATION", nor "LONDON INFORMATION" at Elstree, in London.
   * E.g. "KEMPTEN" at EDMK, "KEMPTEN-DURACH", the field's "Kempten Radio"
   * as MSFS has it, or "INGOLSTADT INFO". One named as an FIR's ranks
   * after one that isn't, then by a word after the first, one that isn't
   * the city's before another. A name or city that is a key of the sim's
   * texts counts only where the sim's Utils translates it, which it may
   * not in the EFB app's instrument.
   * @param {any} airport
   * @param {{ name: string }} f
   */
  function nameRank(airport, f) {
    const plain = textWords(f.name, false);
    const umlauts = textWords(f.name, true);
    const fis = fisNamed(airport, f);
    // The words of text in both spellings, each in order.
    const spelt = (/** @type {string} */ text) =>
      [false, true].map((u) =>
        textWords(text, u).filter(
          (w) => w.length > 1 && !FIELD_WORDS.includes(w),
        ),
      );
    const names = spelt(simText(airport.name));
    const name = new Set(names[0].concat(names[1]));
    const first = names.map((n) => n[0]);
    const later = new Set([...name].filter((w) => !first.includes(w)));
    // The city alone, not its state after it, whose words are many
    // fields', e.g. "Alma, Quebec": each may be a key of the sim's texts,
    // as may both in one.
    const town = simText(String(airport.city || "").split(",")[0]);
    const cities = spelt(town.split(",")[0]);
    const city = new Set(cities[0].concat(cities[1]));
    // Both spellings of each word, at the same place of either.
    const words = plain
      .map((w, i) => [w, umlauts[i]])
      .filter(([w]) => w.length > 1 && !STATION_WORDS.includes(w));
    const some = (/** @type {(w: string) => boolean} */ is) =>
      words.some((pair) => pair.some(is));
    if (
      words.length === 0 ||
      !words.every((pair) =>
        pair.some((w) => name.has(w) || (!fis && city.has(w))),
      ) ||
      (fis && names[0].length > 1 && !some((w) => later.has(w)))
    ) {
      return 0;
    }
    const place = some((w) => later.has(w) && !city.has(w))
      ? 1
      : some((w) => later.has(w))
        ? 2
        : 3;
    return (fis ? 3 : 0) + place;
  }

  /**
   * The FSS of airport that is the field's own station, its Radio, for
   * COM1 as its CTAF or Unicom would be, see departureCalls and
   * arrivalCall, and for a pilot log, see facilityInfo: at a field
   * without a Tower, CTAF or Unicom, but one that is a FIS not named
   * after the field, see isFis and nameRank, e.g. a Unicom "LANGEN
   * INFORMATION", of the FSS of airportFrequencies named after it, see
   * fssRank, the best, the first of those. It goes before such a CTAF or
   * Unicom, which is the FIS behind it, see fisFrequencies. One of
   * another name, e.g. "LANGEN INFORMATION", stays a FIS, see isFis.
   * { mhz, name, type }, of airportFrequencies; null without.
   * @param {any} airport
   */
  function fieldFss(airport) {
    if (
      airportFrequency(airport, FREQUENCY.Tower) > 0 ||
      [FREQUENCY.CTAF, FREQUENCY.Unicom].some((type) =>
        airportFrequencies(airport, type).some(
          (f) => !isFis(f) || nameRank(airport, f) > 0,
        ),
      )
    ) {
      return null;
    }
    /** @type {{ mhz: number, name: string, type: number } | null} */
    let best = null;
    let bestRank = 0;
    for (const f of airportFrequencies(airport, FREQUENCY.FSS)) {
      const rank = fssRank(airport, f);
      if (rank > 0 && (!best || rank < bestRank)) {
        best = f;
        bestRank = rank;
      }
    }
    return best;
  }

  /**
   * Whether f, of airportFrequencies, is a FIS, see fisFrequencies.
   * @param {{ name: string, type: number }} f
   */
  function isFis(f) {
    const word = (/** @type {string} */ w) =>
      new RegExp("(^|[^A-Z])" + w + "([^A-Z]|$)").test(f.name.toUpperCase());
    return word("INFORMATION")
      ? ![FREQUENCY.ATIS, FREQUENCY.AWOS, FREQUENCY.ASOS].includes(f.type)
      : f.type === FREQUENCY.FSS && !word("RADIO");
  }

  /**
   * The kind of an ATIS by name, the sim's, by whole words: "departure",
   * e.g. "ATIS DEP" or "DEPARTURES ATIS", "arrival", e.g. "ARR ATIS",
   * "" for neither, e.g. "ATIS"; one of both, e.g. "ARR/DEP ATIS", is
   * first's.
   * @param {string} name
   * @param {"departure" | "arrival"} first
   */
  function atisKind(name, first) {
    const n = name.toUpperCase();
    const dep = /(^|[^A-Z])DEP(ARTURES?)?([^A-Z]|$)/.test(n);
    const arr = /(^|[^A-Z])ARR(IVALS?)?([^A-Z]|$)/.test(n);
    if (dep && arr) {
      return first;
    }
    return dep ? "departure" : arr ? "arrival" : "";
  }

  /**
   * The ATIS of airport for COM2, of airportFrequencies: { active,
   * standby }, each { mhz, what }, what as the lines say it, e.g.
   * "departure ATIS"; null without one. active is its departure ATIS,
   * else the first not named an arrival's, else its arrival ATIS;
   * standby another ATIS of a different frequency, see
   * sameComFrequency, its arrival ATIS first, then one of neither, then
   * another departure ATIS, null without. Which is which only the sim's
   * name of each tells, e.g. "ATIS DEP", "DEPARTURES ATIS" or "ARR
   * ATIS", by whole words: a name of neither, e.g. "ATIS", is neither.
   */
  function departureAtis(airport) {
    const all = airportFrequencies(airport, FREQUENCY.ATIS).map((f) => {
      const kind = atisKind(f.name, "departure");
      return { mhz: f.mhz, kind, what: kind ? kind + " ATIS" : "ATIS" };
    });
    /** @type {(list: typeof all, kinds: string[]) => (typeof all)[0] | null} */
    const pick = (list, kinds) => {
      for (const kind of kinds) {
        const f = list.find((x) => x.kind === kind);
        if (f) {
          return f;
        }
      }
      return null;
    };
    const active = pick(all, ["departure", "", "arrival"]);
    if (!active) {
      return null;
    }
    const others = all.filter((f) => !sameComFrequency(f.mhz, active.mhz));
    return { active, standby: pick(others, ["arrival", "", "departure"]) };
  }

  /**
   * The frequencies of airport the pilot calls first as they leave it,
   * for COM1: { active, standby }, each { mhz, what, part, name }, what
   * as the lines say it, part as the summary does, name the sim's of a
   * FIS or of the field's FSS, see fisFrequencies and fieldFss, else "";
   * null without one to go active. In the order called, each the first
   * of its kind: its Delivery, its Apron, its Ground, its Tower, else, at
   * a field without one, its CTAF, else its Unicom, else its FSS named
   * after it, its "Radio". active is the first of them; standby the
   * first of another frequency, see sameComFrequency, of those after
   * it, then, at an airport with a Tower, CTAF, Unicom or Radio only,
   * of a VFR route, vfr, of its FIS, each in the sim's order, its
   * Approach, its Departure radar and its Center, else of its Departure
   * radar, its Approach, its Center and its FIS, then of its CTAF, then
   * of its Unicom, as at EPZG, a Tower with POZNAN INFORMATION, a FIS,
   * for the area beyond it; null without. Its FIS is openaip, of
   * openAIP's, see openaipFis, where its own data in the sim has none, as
   * at EDMK, whose FSS KEMPTEN is its Radio, or none but on the active's
   * frequency, null without. An Apron, as
   * at EDDM or EDDB, is a Ground the sim names so, e.g. "APRON" or
   * "MUNCHEN APRON", by whole words, but not also Ground, e.g.
   * "GROUND/APRON", which is the Ground: called before the Ground, as it
   * hands over to it. A US
   * "RAMP" isn't one: ramp control is the airport's, not ATC's, and
   * rarely a GA pilot's first call.
   */
  function departureCalls(airport, vfr, openaip) {
    /** @type {(kinds: [number, string, string?][]) => { mhz: number, what: string, part: string, name: string, from?: string } | undefined} */
    const first = (kinds) =>
      kinds
        .map(([type, what, part]) => ({
          mhz: airportFrequency(airport, type),
          what,
          part: part || "",
          name: "",
        }))
        .find((f) => f.mhz > 0);
    /** @type {[number, string, string][]} */
    const fields = [
      [FREQUENCY.Tower, "Tower", "TWR"],
      [FREQUENCY.CTAF, "CTAF", "CTAF"],
      [FREQUENCY.Unicom, "Unicom", "UNICOM"],
    ];
    // The field's own station: its Tower, else of its CTAFs and then
    // Unicoms the first that isn't a FIS, e.g. "XYZ RADIO" listed after
    // "POZNAN INFORMATION", which goes on standby, else the first, e.g.
    // a UK AFIS's "WELLESBOURNE INFORMATION"; without any, or where each
    // is another's FIS, its FSS named after it, e.g. EDMK's "KEMPTEN", as
    // the sim's data has a German field's "Radio" or "Info", see
    // fieldFss.
    /** @type {{ mhz: number, name: string, type: number, what: string, part: string }[]} */
    const own = [];
    for (const [type, what, part] of fields.slice(1)) {
      for (const f of airportFrequencies(airport, type)) {
        own.push(Object.assign({}, f, { what, part }));
      }
    }
    const station = own.find((f) => !isFis(f)) || own[0];
    const fss = fieldFss(airport);
    const field =
      first(fields.slice(0, 1)) ||
      (fss && {
        mhz: fss.mhz,
        what: "Radio",
        part: "RADIO",
        name: fss.name.trim(),
      }) ||
      (station && {
        mhz: station.mhz,
        what: station.what,
        part: station.part,
        name: "",
      });
    const grounds = airportFrequencies(airport, FREQUENCY.Ground);
    const isApron = (/** @type {{ name: string }} */ f) => {
      const name = f.name.toUpperCase();
      return (
        /(^|[^A-Z])APRON([^A-Z]|$)/.test(name) &&
        !/(^|[^A-Z])GROUND([^A-Z]|$)/.test(name)
      );
    };
    const apron = grounds.find(isApron);
    const ground = grounds.find((f) => !isApron(f));
    const calls = [
      first([[FREQUENCY.Clearance, "Delivery", "DEL"]]),
      apron && { mhz: apron.mhz, what: "Apron", part: "APRON", name: "" },
      ground && { mhz: ground.mhz, what: "Ground", part: "GND", name: "" },
      field,
    ].filter((f) => !!f);
    const active = calls[0];
    if (!active) {
      return null;
    }
    const next = calls.slice(1);
    // Who the pilot calls once out of the zone, at an airport with a
    // Tower, CTAF, Unicom or Radio only: VFR, the FIS first; else the
    // radar; then, behind the Tower, the CTAF or Unicom, or behind the
    // one the other.
    if (field) {
      const dep = first([[FREQUENCY.Departure, "Departure"]]);
      const app = first([[FREQUENCY.Approach, "Approach"]]);
      const center = first([[FREQUENCY.Center, "Center"]]);
      // The sim's FIS on the active's frequency, e.g. a UK AFIS named
      // INFORMATION, isn't one to go on standby.
      const own = fisFrequencies(airport).filter(
        (f) => !sameComFrequency(f.mhz, active.mhz),
      );
      const fis = own.length > 0 ? own : openaip ? [openaip] : [];
      for (const after of (vfr
        ? [...fis, app, dep, center]
        : [dep, app, center, ...fis]
      ).concat(fields.slice(1).map((f) => first([f])))) {
        if (after) {
          next.push(after);
        }
      }
    }
    // Delivery on Ground's frequency, or Ground on the Tower's, is one:
    // the next of another. So is an Apron on the Ground's, and EDAQ's
    // FSS OPPIN 135.155 beside its Tower 135.150, the same frequency.
    const standby = next.find((f) => !sameComFrequency(f.mhz, active.mhz));
    return { active, standby: standby || null };
  }

  // Each side of the NAV radios the set-up tunes, leapfrogging the
  // route's VORs: [radio, standby, which VOR, from 0], NAV1 to the first
  // and on standby the second, which NAV2 has active, its standby the
  // third, so that a flip-flop of NAV1 tunes the next.
  /** @type {[number, boolean, number][]} */
  const NAV_SIDES = [
    [1, false, 0],
    [1, true, 1],
    [2, false, 1],
    [2, true, 2],
  ];

  // The VORs of the route by their order, as the NAV lines say it.
  const NTH_VOR = ["first", "second", "third"];

  /**
   * The NAV radios to the route's first VORs, see NAV_SIDES: NAV1's
   * active frequency to its first VOR, its standby to its second, NAV2's
   * active to its second, its standby to its third; and the ADF's
   * standby to its first NDB, of each radio the aircraft has. A side
   * without a VOR, of fewer, stays as it is, which skipped says, e.g.
   * "NAV1 standby and NAV2 not set: no second VOR on the route". The
   * summary has the actives' idents. See CockpitSetup.attempt for steps
   * and skipped.
   * @param {SetupFor} w
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   */
  function navaidSteps(w, steps, skipped) {
    const { vors, ndbs } = routeNavaids(w.fixes);
    if (vors.length === 0) {
      skipped.push("NAV not set: " + noVorText(w.route, w.fixes));
    } else {
      // The sides without a VOR, by which VOR they lack.
      /** @type {Map<number, string[]>} */
      const without = new Map();
      for (const [n, standby, i] of NAV_SIDES) {
        if (!SimVar.GetSimVarValue("NAV AVAILABLE:" + n, "bool")) {
          if (!standby) {
            skipped.push("NAV" + n + " not set: no NAV" + n);
          }
          continue;
        }
        const name = "NAV" + n + (standby ? " standby" : "");
        const fac = vors[i];
        if (!fac) {
          // A standby whose active has none goes unsaid, as its radio.
          if (!standby || vors[i - 1]) {
            without.set(i, (without.get(i) || []).concat(name));
          }
          continue;
        }
        const mhz = Math.round(Number(fac.freqMHz) * 100) / 100;
        const what = name + " " + navText(mhz) + " " + navaidText(w, fac);
        steps.push({
          key: "nav" + n + (standby ? "s" : ""),
          want: mhz,
          set: keySetter(
            "K:NAV" + n + (standby ? "_STBY_SET_HZ" : "_RADIO_SET_HZ"),
            "Hz",
            Math.round(mhz * 100) * 10000,
          ),
          group: "NAV",
          // A standby has no part in the summary, which stays short.
          part: standby ? "" : ident(fac),
          label: "NAV" + n + (standby ? " STBY" : ""),
          keeper: "radio",
          what,
          text: navText,
          line: what + ": the route's " + NTH_VOR[i] + " VOR",
          notTaken: what + " not taken by this aircraft",
        });
      }
      for (const [i, names] of without) {
        skipped.push(
          names.join(" and ") +
            " not set: no " +
            NTH_VOR[i] +
            " VOR on the route",
        );
      }
    }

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
    const what = "ADF standby " + adfText(khz) + " " + navaidText(w, ndb);
    steps.push({
      key: "adfs",
      want: khz,
      set: keySetter("K:ADF_STBY_SET", "number", bcd32(khz * 1000)),
      group: "ADF",
      part: ident(ndb),
      label: "ADF",
      keeper: "radio",
      what,
      text: adfText,
      line: what + ": the route's first NDB",
      notTaken: what + " not taken by this aircraft",
    });
  }

  /**
   * Why the fuel and payload of a record the pilot changed, see
   * LoadsRecord, stay: where a route plugin's set-up left none, so; else
   * the change, as it shows now, or as it was first seen, see loadsChange.
   * @param {LoadsRecord} record
   * @param {ServerRoute} route
   */
  function ownWhy(record, route) {
    const own = record.own;
    if (!own || !own.now) {
      return NO_RECORD_WHY;
    }
    const change =
      loadsChange(loadsHeld(), record, route) ||
      (own.was ? loadsChange(own.now, own.was, route) : "") ||
      "payload moved between stations";
    return "you changed them since (" + change + ")";
  }

  /**
   * The route's fuel and payload as the EFB app's Load puts them, see
   * loadPlan, null where they aren't loaded, which skipped says: only
   * with the engines off and the parking brake set, in an aircraft with
   * tanks or seats for them, the fuel only of a known unit; with record,
   * the app's of this flight, see CockpitSetup.loads, not where the pilot
   * changed them since, see ownWhy.
   * @param {SetupFor} w
   * @param {LoadsRecord | null} record
   * @param {string[]} skipped
   */
  function loadsPlan(w, record, skipped) {
    let why = "";
    /** @type {ReturnType<typeof loadPlan> | null} */
    let plan = null;
    if ((w.route.loads || []).length === 0) {
      why = "none in the route";
    } else if (!enginesOff()) {
      why = "the engines run";
    } else if (!SimVar.GetSimVarValue("BRAKE PARKING POSITION", "bool")) {
      why = "the parking brake is off";
    } else if (record && record.own) {
      why = ownWhy(record, w.route);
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
   * Sends a key event, at most AP_SET_MS, and tells whether the sim took
   * it: true, false where it refused, "late" without an answer in time,
   * which it may still take. Its SetSimVarValue answers with a promise,
   * also when it refuses or takes long, which is logged. Never fails:
   * what it did is read back.
   * @returns {Promise<boolean | "late">}
   */
  function sendKey(event, unit, value) {
    return within(
      Promise.resolve().then(() => SimVar.SetSimVarValue(event, unit, value)),
      AP_SET_MS,
    ).then(
      () => true,
      (e) => {
        console.error("[SkyDemonConnect] " + event + ": " + errorText(e));
        return e && e.timedOut ? "late" : false;
      },
    );
  }

  // Once the sim takes key events of triggerKey.
  /** @type {Promise<void> | null} */
  let keyEvents = null;

  /**
   * Sends a key event of two values, value and index, e.g. an altimeter's,
   * which SetSimVarValue can't send: as WT's KeyEventManager does, whose
   * view listener it needs, made once, but not past the avionics' own
   * handling of it. At most AP_SET_MS. Never fails, as sendKey:
   * UNCONFIRMED in the sim.
   * @param {string} event
   * @param {number} value
   * @param {number} index
   */
  function triggerKey(event, value, index) {
    keyEvents =
      keyEvents ||
      new Promise((resolve) => {
        RegisterViewListener("JS_LISTENER_KEYEVENT", () => resolve());
      });
    return within(
      keyEvents.then(() =>
        Coherent.call("TRIGGER_KEY_EVENT", event, false, value, index, 0),
      ),
      AP_SET_MS,
    ).then(
      () => true,
      (e) => {
        console.error(
          "[SkyDemonConnect] " + event + " of " + index + ": " + errorText(e),
        );
        return false;
      },
    );
  }

  /**
   * How a SetupStep is set by a key event, see sendKey: a function that
   * sends it, which never fails.
   * @param {string} event
   * @param {string} unit
   * @param {number} value
   * @returns {() => Promise<boolean | "late">}
   */
  function keySetter(event, unit, value) {
    return () => sendKey(event, unit, value);
  }

  /**
   * Reads step s back, see CockpitSetup.setUp, before being what the
   * aircraft held right before the set-up, by key, and returns the line
   * to tell of it. s.got: the value read; s.result: "set", also where the
   * aircraft rounded it to its own steps, see takenLine; "not" where it
   * is as before, or where a KAS 297B's knob turned it, or the key
   * event's steps moved it, but not to want, see altitudeSet, or left
   * the avionics' altitude select not initialised, see altitudeNudged,
   * or the QNH's with the altimeter on STD, see stdHeld; else "",
   * changed meanwhile, e.g. by a GTN that booted and put back a
   * frequency it stored, its line saying so. s.shown is the line, with
   * heldNote's after it where not taken, or changed meanwhile. Each not
   * set is set again by the recheck, see CockpitSetup.recheck. got, what
   * was read, see readBacks, else what the aircraft holds now.
   * @param {SetupStep} s
   * @param {Record<string, number>} before
   * @param {number} [got]
   */
  function readStep(s, before, got) {
    if (got === undefined) {
      got = setupVar(s.key);
    }
    s.got = got;
    const taken = takenLine(s, got);
    if (taken) {
      s.result = "set";
    } else if (
      s.byKnob ||
      s.stepped ||
      s.unselected ||
      stdHeld(s) ||
      sameSetupVar(s.key, got, before[s.key])
    ) {
      s.result = "not";
    } else {
      s.result = "";
    }
    s.shown =
      taken ||
      (s.result === "not" ? s.notTaken : meanwhileLine(s, got)) + heldNote(s);
    return s.shown;
  }

  /**
   * The line of step s, see readStep, where got, the value read, is as
   * set: also where the aircraft rounded it to its own steps, the one
   * nearest to what was set, then as it has it, e.g. "COM1 Delivery
   * 121.855: EDDP's, of the sim's airport data (taken as 121.850)", or
   * an autopilot's altitude its steps went back and forth around, at the
   * nearer of them, see altitudeSet; "" where it isn't, where the
   * avionics' altitude select isn't initialised, see altitudeNudged, or
   * where the altimeter is on STD, see stdHeld; one on STD whose QNH
   * reads as the standard pressure is as set. Also where the aircraft had
   * that one already: taken, as it has it.
   * @param {SetupStep} s
   * @param {number} got
   */
  function takenLine(s, got) {
    if (s.unselected || stdHeld(s)) {
      return "";
    }
    if (sameSetupVar(s.key, got, s.want) || qnhShown(s, got) || qnhOnStd(s)) {
      return s.line;
    }
    if (
      roundedSetupVar(s.key, got, s.want) ||
      (s.near !== undefined &&
        (sameSetupVar(s.key, got, s.near) ||
          roundedSetupVar(s.key, got, s.near)))
    ) {
      // Shown as set, e.g. a QNH of the sim's pressure in the same hPa.
      return stepText(s, got) === stepText(s, s.want)
        ? s.line
        : s.line + " (taken as " + stepText(s, got) + ")";
    }
    return "";
  }

  /**
   * Whether step s is the QNH's and got, an altimeter's setting, shows it
   * as told, e.g. of one that keeps 0.01 inHg rounded down.
   * @param {SetupStep} s
   * @param {number} got
   */
  function qnhShown(s, got) {
    return s.key === "qnh" && s.text(got) === s.text(s.want);
  }

  /**
   * The line of step s, see readStep, changed meanwhile to got, neither
   * as set nor as before, e.g. "COM1 Delivery 121.730: changed to
   * 121.900 meanwhile": within the set-up's seconds, the aircraft's own,
   * e.g. a frequency a GTN stored, can't be told from the pilot's.
   * @param {SetupStep} s
   * @param {number} got
   */
  function meanwhileLine(s, got) {
    return s.what + ": changed to " + s.text(got) + " meanwhile";
  }

  /**
   * Whether got, a value of step s read again, see CockpitSetup.recheck,
   * is still as set: as wanted, as read back, or rounded by the aircraft
   * to its own steps, see readStep.
   * @param {SetupStep} s
   * @param {number} got
   */
  function stillSet(s, got) {
    return (
      sameSetupVar(s.key, got, s.want) ||
      sameSetupVar(s.key, got, /** @type {number} */ (s.got)) ||
      roundedSetupVar(s.key, got, s.want) ||
      qnhShown(s, got)
    );
  }

  /**
   * What the set-up says of plan's fuel and payload, put in and read
   * back, see loadedParts: { line, ok, fuel }, ok where all of it was
   * taken, fuel where its fuel was.
   * @param {ReturnType<typeof loadPlan>} plan
   */
  function loadedLine(plan) {
    const read = loadedParts(plan);
    const line =
      (read.ok
        ? "Fuel and payload, SkyDemon's: "
        : "Fuel and payload only partly loaded: ") + read.parts.join("; ");
    return { line, ok: read.ok, fuel: read.fuel };
  }

  /**
   * What changed of the fuel and payload, before and now, as loadsHeld
   * has them, beyond what the aircraft may differ by, the fuel in the unit
   * route shows it in, see shownUnit, e.g. "fuel 75.0 gal, was 60.0 gal;
   * payload 192 lb, was 181 lb"; "" for nothing.
   * @param {{ gallons: number, lbs: number }} now
   * @param {{ gallons: number, lbs: number }} before
   * @param {ServerRoute} route
   */
  function loadsChange(now, before, route) {
    const out = [];
    if (Math.abs(now.gallons - before.gallons) > FUEL_TOLERANCE_GAL) {
      const unit = shownUnit(route);
      const lbsPerGallon =
        unit === "kg" || unit === "lb"
          ? SimVar.GetSimVarValue("FUEL WEIGHT PER GALLON", "pounds")
          : 0;
      out.push(
        "fuel " +
          fuelText(now.gallons, unit, lbsPerGallon, false) +
          ", was " +
          fuelText(before.gallons, unit, lbsPerGallon, false),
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
   * the steps, COM1's before COM2's, and of the fuel and payload, if
   * loaded: [name, value], e.g. ["ALT", "5500"], ["HDG/CRS", "075"],
   * ["CRS2", "120"], a NAV radio's own course, see courseSteps, ["COM",
   * "DEL/ATIS"], ["NAV", "INN/LEG"], the NAV radios' actives.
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
    // A NAV radio's own course, to its VOR, see courseSteps: the other
    // radio's then by its label, e.g. "HDG/CRS2" beside CRS1's.
    const own = set.filter((s) => /^CRS\d$/.test(s.group));
    if (course.length > 0) {
      const names = course
        .map((s) => (own.length > 0 && s.part === "CRS" ? s.label : s.part))
        .filter((p, i, all) => all.indexOf(p) === i);
      out.push([names.join("/"), degreesText(course[0].want)]);
    }
    for (const s of own) {
      out.push([s.part, degreesText(s.want)]);
    }
    const qnh = set.find((s) => s.group === "QNH");
    if (qnh) {
      // What the altimeter holds, as it shows it, e.g. one that took
      // BAROMETRIC alone.
      out.push([
        "QNH",
        qnh.got === undefined ? qnh.part : qnhNumber(qnh.got, !!qnh.inHg),
      ]);
    }
    // COM1's part first, as the pilot reads the radios, though COM2 is
    // set first, see frequencySteps: by radio, else in step order.
    /** @param {SetupStep} s */
    const radio = (s) => (s.group === "COM" ? Number(s.key.charAt(3)) : 0);
    for (const group of ["COM", "NAV", "ADF"]) {
      const parts = set
        .filter((s) => s.group === group && s.part)
        .map((s, i) => ({ s, i }))
        .sort((a, b) => radio(a.s) - radio(b.s) || a.i - b.i)
        .map(({ s }) => s.part);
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
   * Whether a set again's summary, of parts, see summaryParts, and
   * failed, by label, names something, and all of it of the COM radios,
   * whose frequencies the sim's airport data changed, as none of its
   * lines says it changed in SkyDemon, e.g. COM1's standby as the
   * route's rules did: its status line says so, the EFB app's of a
   * route plugin's by its MFD's line and lines the same, see
   * pluginSetupText.
   * @param {[string, string][]} parts
   * @param {string[]} failed
   * @param {string[]} lines
   */
  function simOnly(parts, failed, lines) {
    const names = parts.map(([name]) => name).concat(failed);
    return (
      names.length > 0 &&
      names.every((n) => /^COM/.test(n)) &&
      !lines.some((l) => l.includes(", changed in SkyDemon"))
    );
  }

  /**
   * The MFD's line of what the cockpit set-up set, its parts as
   * summaryParts has them, and of what the aircraft didn't take, failed,
   * by label: at most SETUP_SUMMARY_MAX characters, the parts shortened
   * one by one as needed, from the last, the radios' and the loads'
   * first, then the heading's and the autopilot's, then left out from the
   * last, "…" in their place, so that what wasn't taken is named; where
   * that is too long even without them, the line of all the parts
   * shortened is cut, as a last resort;
   * e.g. "Cockpit set: ALT 5500, HDG/CRS 075, COM DEL/ATIS, NAV INN". ""
   * for nothing. With again, of a set again, see CockpitSetup.again,
   * e.g. "Cockpit set again: ALT FL110", or "Cockpit set again; not
   * taken: ALT", or "Cockpit set again: nothing set" for nothing. A NAV
   * radio's own course, e.g. CRS2, which the EFB app's status line has,
   * isn't on it, but where it is all that was set.
   * @param {[string, string][]} all
   * @param {string[]} failed
   * @param {boolean} [again]
   */
  function setupSummary(all, failed, again) {
    const others = all.filter(([name]) => !/^CRS\d$/.test(name));
    const parts = others.length > 0 ? others : all;
    if (parts.length === 0 && failed.length === 0) {
      // A set again that kept only the pilot's values: its lines say so.
      return again ? "Cockpit set again: nothing set" : "";
    }
    const notTaken = failed.length > 0 ? "not taken: " + failed.join(", ") : "";
    const head = again ? "Cockpit set again" : "Cockpit set";
    /**
     * @param {Set<number>} short the parts shown without their value
     * @param {number} n how many of them are shown, "…" for the others
     */
    const text = (short, n) => {
      const shown = parts.slice(0, n).map(([name, value], i) => {
        if (name === "FUEL/PAYLOAD") {
          return short.has(i) ? "LOAD" : name;
        }
        return value && !short.has(i) ? name + " " + value : name;
      });
      if (n < parts.length) {
        shown.push("…");
      }
      if (shown.length === 0) {
        return again ? head + "; " + notTaken : "Cockpit set-up " + notTaken;
      }
      return head + ": " + shown.join(", ") + (notTaken ? "; " + notTaken : "");
    };
    // From the last part: the autopilot's and the heading's come first,
    // and what they set matters most.
    const order = parts.map((p, i) => parts.length - 1 - i);
    const short = new Set();
    for (const i of order.concat([-1])) {
      const line = text(short, parts.length);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
      short.add(i);
    }
    // Then the parts from the last, so that what wasn't taken stays.
    for (let n = parts.length - 1; n >= 0; n--) {
      const line = text(short, n);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
    }
    return text(short, parts.length).slice(0, SETUP_SUMMARY_MAX - 1) + "…";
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

  /**
   * The COM radios' standby for the arrival at airport, the route's
   * destination in the sim, see CockpitSetup.arrive: COM1's to the first
   * frequency called inbound, see arrivalCall, COM2's to its ATIS for
   * arrivals, see arrivalAtis. Only standby: the active frequencies stay
   * as they are, for the pilot to flip-flop. A radio the aircraft lacks,
   * or the airport's frequency of it, is left out, which skipped says.
   * One the COM radios hold already, an active or a standby, see
   * comTuned, by now, what the aircraft holds, is left out too, told as
   * tuned, see ArrivalTuned, e.g. after ATC handed the aircraft to the
   * Approach; and a standby that holds the other of the two, also of a
   * radio the aircraft lacks, is never set, so that what the pilot set
   * for the next call stays: the one for it goes on the other radio's
   * standby then, whose own is tuned,
   * e.g. the ATIS on COM1's with the Approach on COM2's, else it is
   * left out, which skipped says. Returns the arrival's parts, COM1's
   * call first, each a step, pushed to steps, or tuned; a step's line is
   * the arrival's part of it, e.g. "COM1 standby Approach 120.855". The
   * call is openaip, openAIP's FIS, see openaipFis, where the airport's
   * data in the sim has neither a call nor a FIS, null without.
   * @param {any} airport
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   * @param {Record<string, number>} now
   * @param {{ mhz: number } | null} [openaip]
   * @returns {{ step?: SetupStep, tuned?: ArrivalTuned }[]}
   */
  function arrivalSteps(airport, steps, skipped, now, openaip) {
    const has = (/** @type {number} */ n) =>
      !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");
    /** @type {{ n: number, f: { mhz: number, what: string, part: string, of?: string } }[]} */
    const wants = [];
    const call = arrivalCall(airport, openaip || null);
    const atis = arrivalAtis(airport);
    // Both, also for a radio the aircraft lacks, as a standby that holds
    // either stays; the ATIS once, where it is the call's frequency too.
    const both = [call, atis].filter(
      (f, i) => f && !(i === 1 && call && sameComFrequency(f.mhz, call.mhz)),
    );
    if (!has(1)) {
      skipped.push("COM1 standby not preset: no COM1");
    } else if (!call) {
      skipped.push(
        "COM1 standby not preset: no Approach, Tower, CTAF, Unicom or FIS in the sim's airport data, nor openAIP's FIS",
      );
    } else {
      wants.push({ n: 1, f: call });
    }
    if (!has(2)) {
      skipped.push("COM2 standby not preset: no COM2");
    } else if (!atis) {
      skipped.push(
        "COM2 standby not preset: no ATIS in the sim's airport data",
      );
    } else if (both.includes(atis)) {
      wants.push({ n: 2, f: atis });
    } else {
      skipped.push(
        "COM2 standby not preset: the ATIS is on the call's frequency",
      );
    }
    // The one of both radio n's standby holds, if any.
    const holds = (/** @type {number} */ n) => {
      const got = Number(now["com" + n + "s"]);
      return has(n) && got > 0
        ? both.find((f) => !!f && sameComFrequency(got, f.mhz))
        : undefined;
    };
    /** @type {{ step?: SetupStep, tuned?: ArrivalTuned }[]} */
    const items = [];
    for (const { n, f } of wants) {
      // A FIS's lines say where it came from, with openAIP's credit.
      const from = f.of ? " " + f.of : "";
      const on = comTuned(f.mhz, now, has);
      if (on) {
        // As the radio shows it, where that differs, e.g. a 25 kHz
        // radio's 120.850 for the channel 120.855.
        const as =
          Math.abs(on.got - f.mhz) < COM_SAME_MHZ
            ? ""
            : " (as " + comText(on.got) + ")";
        items.push({
          tuned: {
            line:
              f.what +
              " " +
              comText(f.mhz) +
              from +
              " on " +
              on.radio +
              " already" +
              as,
            part: f.part,
            mhz: f.mhz,
          },
        });
        continue;
      }
      const held = holds(n);
      const other = 3 - n;
      const to = !held ? n : has(other) && !holds(other) ? other : 0;
      if (held && !to) {
        skipped.push(
          "COM" +
            n +
            " standby not preset with " +
            f.what +
            " " +
            comText(f.mhz) +
            from +
            ": it holds the " +
            held.what +
            " " +
            comText(held.mhz),
        );
        continue;
      }
      const what = "COM" + to + " standby " + f.what + " " + comText(f.mhz);
      const step = {
        key: "com" + to + "s",
        want: f.mhz,
        set: keySetter(
          to === 1 ? "K:COM_STBY_RADIO_SET_HZ" : "K:COM2_STBY_RADIO_SET_HZ",
          "Hz",
          Math.round(f.mhz * 1000) * 1000,
        ),
        group: "ARR",
        part: f.part,
        label: "COM" + to + " STBY",
        keeper: "radio",
        what,
        text: comText,
        line: what + from,
        notTaken: what + " not taken by this aircraft",
      };
      steps.push(step);
      items.push({ step });
    }
    return items;
  }

  /**
   * Where mhz, an arrival frequency, is on the COM radios already, by
   * now, what the aircraft holds, see CockpitSetup.values: { radio, got },
   * radio "COM1" or "COM2", an active, before "COM1 standby" or "COM2
   * standby", got what it holds, the same frequency, see
   * sameComFrequency, e.g. 135.150 for the channel 135.155; null where
   * none holds it. Only a radio the aircraft has, by has.
   * @param {number} mhz
   * @param {Record<string, number>} now
   * @param {(n: number) => boolean} has
   */
  function comTuned(mhz, now, has) {
    for (const [key, n, side] of /** @type {[string, number, string][]} */ ([
      ["com1", 1, ""],
      ["com2", 2, ""],
      ["com1s", 1, " standby"],
      ["com2s", 2, " standby"],
    ])) {
      const got = Number(now[key]);
      if (has(n) && got > 0 && sameComFrequency(got, mhz)) {
        return { radio: "COM" + n + side, got };
      }
    }
    return null;
  }

  /**
   * An arrival frequency the COM radios hold already, see arrivalSteps:
   * line, as the arrival's line says it, e.g. "Approach 120.855 on COM1
   * already", or "Approach 120.855 on COM2 already (as 120.850)"; part,
   * as the MFD's line names it, e.g. "APP", and mhz, see arrivalSummary.
   * @typedef {{ line: string, part: string, mhz: number }} ArrivalTuned
   */

  /**
   * The frequency of airport the pilot calls first inbound, for COM1's
   * standby: its Approach, the arrival radar, else its Tower, else its
   * CTAF, else its Unicom, the first of its kind of airportFrequencies,
   * else, or where each of those is another's FIS, its FSS named after
   * it, its "Radio", see fieldFss, else its FIS, see fisFrequencies, the
   * first, else openaip, openAIP's, see openaipFis, null for none:
   * { mhz, what, part, of }, what as the lines say it, part as the MFD's
   * line does, of, of a FIS, where it came from, as its line says it,
   * e.g. "of the sim's airport data"; null without.
   * @param {any} airport
   * @param {{ mhz: number } | null} [openaip]
   */
  function arrivalCall(airport, openaip) {
    const fss = fieldFss(airport);
    for (const [type, what, part] of [
      [FREQUENCY.Approach, "Approach", "APP"],
      [FREQUENCY.Tower, "Tower", "TWR"],
      [FREQUENCY.CTAF, "CTAF", "CTAF"],
      [FREQUENCY.Unicom, "Unicom", "UNICOM"],
    ]) {
      // A CTAF or Unicom beside the field's FSS is a FIS.
      if (fss && type !== FREQUENCY.Approach) {
        break;
      }
      const mhz = airportFrequency(airport, /** @type {number} */ (type));
      if (mhz > 0) {
        return { mhz, what: String(what), part: String(part) };
      }
    }
    if (fss) {
      return { mhz: fss.mhz, what: "Radio", part: "RADIO" };
    }
    const own = fisFrequencies(airport)[0];
    if (own) {
      return {
        mhz: own.mhz,
        what: "FIS",
        part: "FIS",
        of: "of the sim's airport data",
      };
    }
    return openaip
      ? { mhz: openaip.mhz, what: "FIS", part: "FIS", of: OPENAIP_PART }
      : null;
  }

  /**
   * The ATIS of airport for arrivals, for COM2's standby, of
   * airportFrequencies: one the sim names an arrival's, else one of
   * neither, else a departure's, each the first, see atisKind, one of
   * both, e.g. "ARR/DEP ATIS", an arrival's: { mhz, what, part }, what
   * as the lines say it, e.g. "arrival ATIS"; null without one.
   */
  function arrivalAtis(airport) {
    const all = airportFrequencies(airport, FREQUENCY.ATIS).map((f) => {
      const kind = atisKind(f.name, "arrival");
      return { mhz: f.mhz, kind, what: kind ? kind + " ATIS" : "ATIS" };
    });
    for (const kind of ["arrival", "", "departure"]) {
      const f = all.find((x) => x.kind === kind);
      if (f) {
        return { mhz: f.mhz, what: f.what, part: "ATIS" };
      }
    }
    return null;
  }

  /**
   * The destination's QNH in whole hPa of metar, the sim's METAR there,
   * see FacilityLoader.getMetar: its altimeter setting in hPa, else in
   * inHg; NaN without either, or without metar.
   * @param {{ altimeterQ?: number, altimeterA?: number } | null | undefined} metar
   */
  function metarQnh(metar) {
    const q = Number(metar && metar.altimeterQ);
    if (q > 0) {
      return Math.round(q);
    }
    const a = Number(metar && metar.altimeterA);
    return a > 0 ? Math.round(a * HPA_PER_INHG) : NaN;
  }

  /**
   * The MFD's line of the arrival presets at the airport named name, of
   * steps, read back, see readStep, tuned, the frequencies the COM
   * radios held already, see arrivalSteps, and qnh, the destination's,
   * NaN for none: e.g. "Arrival EDDP: STBY APP 120.855, ATIS 126.405,
   * QNH 1012", "Arrival EDDP: STBY ATIS 126.405, TUNED APP 120.855", or
   * "Arrival EDDP: STBY APP 120.855; not taken: COM2 STBY"; at most
   * SETUP_SUMMARY_MAX characters, without the frequencies tuned already,
   * then without any, where it would be longer, cut as a last resort.
   * @param {string} name
   * @param {SetupStep[]} steps
   * @param {ArrivalTuned[]} tuned
   * @param {number} qnh
   */
  function arrivalSummary(name, steps, tuned, qnh) {
    const set = steps.filter((s) => s.result === "set");
    // As the set-up counts them: one changed meanwhile isn't "not".
    const failed = steps.filter((s) => s.result === "not").map((s) => s.label);
    /**
     * @param {boolean} full with the frequencies set
     * @param {boolean} fullTuned with those tuned already
     */
    const text = (full, fullTuned) => {
      const parts = set.map((s) =>
        full ? s.part + " " + s.text(s.want) : s.part,
      );
      const held = tuned.map((t) =>
        fullTuned ? t.part + " " + comText(t.mhz) : t.part,
      );
      const all = (parts.length > 0 ? ["STBY " + parts.join(", ")] : [])
        .concat(held.length > 0 ? ["TUNED " + held.join(", ")] : [])
        .concat(qnh > 0 ? ["QNH " + qnh] : []);
      return (
        "Arrival " +
        name +
        (all.length > 0 ? ": " + all.join(", ") : "") +
        (failed.length > 0 ? "; not taken: " + failed.join(", ") : "")
      );
    };
    // Those tuned already lose theirs first: the pilot has them.
    for (const [full, fullTuned] of [
      [true, true],
      [true, false],
      [false, false],
    ]) {
      const line = text(full, fullTuned);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
    }
    return text(false, false).slice(0, SETUP_SUMMARY_MAX - 1) + "…";
  }

  /**
   * Calls fn with each read again of told that told something, see
   * CockpitSetup.recheck, in turn as each comes, with the one before it,
   * as the route plugin and the EFB app say them. A failure of fn is
   * logged, after what, not left unhandled, and the read again after it
   * still comes.
   * @param {SetupTold} told
   * @param {(later: SetupTold, was: SetupTold) => void} fn
   * @param {string} what
   */
  function eachLater(told, fn, what) {
    /** @type {(was: SetupTold) => void} */
    const follow = (was) => {
      was.later
        .then((later) => {
          if (!later) {
            return;
          }
          follow(later);
          fn(later, was);
        })
        .catch((e) => {
          console.error("[SkyDemonConnect] " + what + ": " + errorText(e));
        });
    };
    follow(told);
  }

  /**
   * lines, of what a cockpit set-up does or did, with line, of the
   * arrival presets, see CockpitSetup.arrive, last, in place of one
   * before: without empty lines. With max, as one text, see
   * setupDoneText, at most max characters, the lines before it left out
   * from the last but the first, the summary.
   * @param {string[]} lines
   * @param {string} line
   * @param {number} [max]
   */
  function withArrival(lines, line, max) {
    const out = lines.filter((l) => l !== "" && !l.startsWith("Arrival "));
    const size = () => out.join("\n").length + 1 + line.length;
    while (max && out.length > 1 && size() > max) {
      out.pop();
    }
    return out.concat([line]);
  }

  // What the cockpit set-up logged of how it set the cockpit that hasn't
  // gone to SkyDemonConnect yet, a line each, oldest first: see
  // setupNote.
  /** @type {string[]} */
  const setupNotes = [];

  /**
   * Logs text, of how the cockpit set-up set the cockpit, as an error
   * with bad, e.g. how it stepped the autopilot's altitude, and keeps it
   * for SkyDemonConnect's log, see takeNotes, which the instrument's
   * console, MSFS's developer mode's, has else only.
   * @param {string} text
   * @param {boolean} [bad]
   */
  function setupNote(text, bad) {
    console[bad ? "error" : "log"]("[SkyDemonConnect] cockpit set-up: " + text);
    keepNotes([text], false);
  }

  /**
   * The notes kept for SkyDemonConnect, see setupNote, as they go with a
   * request, and kept no more: see keepNotes for one that wasn't
   * answered.
   */
  function takeNotes() {
    return setupNotes.splice(0, setupNotes.length);
  }

  /**
   * Keeps notes for SkyDemonConnect, before those kept with first, else
   * after them: in all, the newest whole lines of at most SETUP_NOTES_MAX
   * characters, a line each, see notesQuery, one longer cut short.
   * @param {string[]} notes
   * @param {boolean} first
   */
  function keepNotes(notes, first) {
    const cut = notes.map((n) => n.slice(0, SETUP_NOTES_MAX));
    if (first) {
      setupNotes.unshift(...cut);
    } else {
      setupNotes.push(...cut);
    }
    while (setupNotes.join("\n").length > SETUP_NOTES_MAX) {
      setupNotes.shift();
    }
  }

  /**
   * The query parameter of notes, see takeNotes, which SkyDemonConnect
   * logs a line each: "" for none.
   * @param {string[]} notes
   */
  function notesQuery(notes) {
    return notes.length > 0 ? "&notes=" + queryValue(notes.join("\n")) : "";
  }
  // ---- end shared: setup-steps ----
