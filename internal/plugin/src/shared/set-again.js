  // ---- shared: set-again ----
  /**
   * What a set again, see CockpitSetup.again, decides from and decided:
   * applied, what the set-up, or a set again, last put in the aircraft;
   * had, its steps as before this set again, not of a side kept here; now,
   * what the aircraft holds, by key, and held, the same but for what the
   * avionics changed as they started, see CockpitSetup.asBooted; tapped,
   * whether that is what the pilot tapped there, see
   * CockpitSetup.holdsTap; all, the steps of the route as it is now;
   * rules, its rules changed, VFR or not; level, the route before had an
   * altitude; steps, those to set again; kept, the lines of what stays;
   * said, what stays of the route's changes, by step key, see sayStays.
   * @typedef {{ applied: SetupApplied, had: Map<string, SetupStep>, now: Record<string, number>, held: Record<string, number>, tapped: (key: string) => boolean, all: SetupStep[], rules: boolean, level: boolean, steps: SetupStep[], kept: string[], said: Map<string, string> }} SetAgain
   */

  /**
   * Decides what a set again sets, and what stays, see SetAgain, for
   * found, the route as it is now with its departure, by applied, whose
   * rules are the route's from now on, and which keeps what stays as the
   * pilot's, now, held and tapped. See altitudeSet for initialized.
   * @param {SetupFor} found
   * @param {SetupApplied} applied
   * @param {Record<string, number>} now
   * @param {Record<string, number>} held
   * @param {() => boolean | null} initialized
   * @param {(key: string) => boolean} tapped
   * @returns {SetAgain}
   */
  function decideAgain(found, applied, now, held, initialized, tapped) {
    const all = stepsAgain(found, applied, initialized);
    // The COM frequencies changed in the sim's airport data, as the route
    // starts where the one set up did, see sameStart, at the same airport;
    // but COM1's with the route where its rules changed, VFR or not,
    // which order them, see departureCalls.
    const vfr = !!found.route.vfr;
    const rules = vfr !== applied.vfr;
    applied.vfr = vfr;
    const level = applied.level;
    applied.level = !!firstLegLevel(found.route);
    applied.vors = vorLegs(found);
    /** @type {SetAgain} */
    const a = {
      applied,
      had: new Map(applied.steps),
      now,
      held,
      tapped,
      all,
      rules,
      level,
      steps: [],
      kept: [],
      said: new Map(),
    };
    const fresh = changedAgain(a);
    goneAgain(a);
    lostAgain(a, found.route);
    freshAgain(a, fresh);
    coursesAgain(a);
    // A later save says what stays only where that changed; a stay that
    // ended and comes back is said again.
    applied.told = a.said;
    return a;
  }

  /**
   * Notes that what step key sets stays for fact, e.g. "on SPR", as the
   * route changed, and says so with line, in a's kept, but
   * not where the set again before said it of the same: a save that
   * changes nothing the set-up uses then sets nothing, see
   * CockpitSetup.again.
   * @param {SetAgain} a
   * @param {string} key
   * @param {string} fact
   * @param {string} line
   */
  function sayStays(a, key, fact, line) {
    a.said.set(key, fact);
    if (a.applied.told.get(key) !== fact) {
      a.kept.push(line);
    }
  }

  /**
   * The steps of found, the route as it is now, see decideAgain, as the
   * set-up's, but the QNH's, and guard alone of the COM radios' where
   * applied has no departure.
   * @param {SetupFor} found
   * @param {SetupApplied} applied
   * @param {() => boolean | null} initialized
   */
  function stepsAgain(found, applied, initialized) {
    /** @type {string[]} */
    const skipped = [];
    /** @type {SetupStep[]} */
    const all = [];
    altitudeSteps(found, all, skipped, initialized);
    courseSteps(found, all, skipped);
    // Without the departure at the set-up, which set only guard of its
    // frequencies, see frequencySteps, they stay as they are: one found
    // since is no change in SkyDemon.
    comSteps(
      applied.departure
        ? found
        : Object.assign({}, found, { departure: null, noDeparture: "" }),
      all,
      skipped,
    );
    navaidSteps(found, all, skipped);
    return all;
  }

  /**
   * Has a set st again, its lines saying where it changed.
   * @param {SetAgain} a
   * @param {SetupStep} st
   */
  function setStepAgain(a, st) {
    const by =
      st.group === "COM" && !(a.rules && ["com1", "com1s"].includes(st.key))
        ? ", changed in the sim"
        : CHANGED_WITH_ROUTE;
    st.line += by;
    st.notTaken += by;
    a.steps.push(st);
  }

  /**
   * Whether the aircraft holds what st sets already, any step's, e.g. a
   * radio the pilot flipped: as set, not said to stay. Also rounded, see
   * roundedSetupVar, but only by a radio seen to round: one whose step of
   * either side, of the set-up or a set again, read back what was set
   * rounded so; one of 8.33 kHz channels holds the pilot's 121.850 as
   * theirs, not as 121.855.
   * @param {SetAgain} a
   * @param {SetupStep} st
   */
  function heldAlready(a, st) {
    return (
      sameSetupVar(st.key, a.now[st.key], st.want) ||
      (roundedSetupVar(st.key, a.now[st.key], st.want) &&
        [st.key, /** @type {Record<string, string>} */ (RADIO_SIDES)[st.key]]
          .map((k) => a.applied.steps.get(k || ""))
          .some(
            (w) =>
              !!w &&
              w.got !== undefined &&
              roundedSetupVar(w.key, w.got, w.want),
          ))
    );
  }

  /**
   * Whether the pilot left key alone: is tells what it was left at, which
   * the aircraft holds now, also as the avionics put it back over the
   * pilot's as they started, or held before they changed it, see SetAgain.
   * @param {SetAgain} a
   * @param {string} key
   * @param {(value: number) => boolean} is
   */
  function untouched(a, key, is) {
    return is(a.now[key]) || is(a.held[key]);
  }

  /**
   * The line of st, not set as what the aircraft holds, held, stays, why
   * saying why, e.g. "COM1 121.900 stays, not set to 121.855: you changed
   * it after the set-up".
   * @param {SetupStep} st
   * @param {number} held
   * @param {string} why
   */
  function staysLine(st, held, why) {
    return (
      st.label +
      " " +
      stepText(st, held) +
      " stays, not set to " +
      stepText(st, st.want) +
      ": " +
      why
    );
  }

  /**
   * Why a value changed since was, the step that set it, stays, for
   * staysLine. One the aircraft never took may have been changed by it,
   * e.g. a GTN still booting, not by the pilot: said neutrally. Without
   * was, one the pilot tapped, see CockpitSetup.holdsTap.
   * @param {SetupStep} [was]
   */
  function changedSince(was) {
    return !was || was.result === "set"
      ? "you changed it after the set-up"
      : "changed after the set-up";
  }

  /**
   * Has a set again each step applied has with another value, but one the
   * pilot changed since, or a course whose radio is still on the VOR the
   * route lost, which stay. Returns the steps applied has none of, for
   * freshAgain.
   * @param {SetAgain} a
   */
  function changedAgain(a) {
    /** @type {SetupStep[]} */
    const fresh = [];
    const { applied, had, now } = a;
    for (const st of a.all) {
      const was = applied.steps.get(st.key);
      if (!was) {
        fresh.push(st);
        continue;
      }
      // Also one not taken, or changed meanwhile, see readStep: the
      // recheck leaves it to this one, which sets the new value.
      if (was.result === "kept" || sameSetupVar(st.key, st.want, was.want)) {
        continue;
      }
      const tapped = a.tapped(st.key);
      const still = untouched(a, st.key, (v) => stillSet(was, v));
      if ((tapped || !still) && !heldAlready(a, st)) {
        a.kept.push(
          staysLine(st, now[st.key], changedSince(tapped ? undefined : was)),
        );
        // The pilot's for the flight: neither a set again after this one
        // nor the set-up's read again sets it, see recheck.
        applied.steps.set(st.key, Object.assign({}, was, { result: "kept" }));
        continue;
      }
      // A course to a VOR the route no longer has, see courseSteps, stays
      // while its radio is still on that VOR.
      const radio = was.follows && !st.follows && had.get(was.follows.key);
      if (
        was.follows &&
        radio &&
        !st.byGps &&
        sameSetupVar(radio.key, now[radio.key], radio.want) &&
        !heldAlready(a, st)
      ) {
        sayStays(
          a,
          st.key,
          "on " + was.follows.vor,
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
      setStepAgain(a, st);
    }
    return fresh;
  }

  /**
   * The NAV radios' sides of VORs the route no longer has stay as they
   * are, said once, in a's kept: not again by later saves, see sayStays.
   * @param {SetAgain} a
   */
  function goneAgain(a) {
    const gone = Array.from(a.had.values())
      .filter(
        (st) => st.group === "NAV" && !a.all.some((s) => s.key === st.key),
      )
      .filter((st) => {
        const told = a.applied.told.get(st.key) === "gone";
        a.said.set(st.key, "gone");
        return !told;
      })
      .map((st) => st.label);
    if (gone.length > 0) {
      a.kept.push(
        gone.slice(0, -1).join(", ") +
          (gone.length > 1 ? " and " : "") +
          gone[gone.length - 1] +
          (gone.length > 1
            ? " stay as they are: their VORs no longer on the route"
            : " stays as it is: its VOR no longer on the route"),
      );
    }
  }

  /**
   * The autopilot's altitude and the ADF's standby the set-up put in stay
   * where route has none now, e.g. another from there: said once, in a's
   * kept, see sayStays, as they are of the route before. Not one the pilot
   * changed since, nor an altitude left out for another reason, e.g. an
   * altitude hold on.
   * @param {SetAgain} a
   * @param {ServerRoute} route
   */
  function lostAgain(a, route) {
    const lost = (/** @type {string} */ key, /** @type {string} */ what) => {
      const was = a.had.get(key);
      const held = a.now[key];
      if (was && was.result === "set" && stillSet(was, held)) {
        sayStays(
          a,
          key,
          "gone",
          was.label +
            " " +
            stepText(was, held) +
            " stays: no " +
            what +
            " on the route now",
        );
      }
    };
    if (!firstLegLevel(route)) {
      lost("alt", "altitude");
    }
    if (!a.all.some((st) => st.key === "adfs")) {
      lost("adfs", "NDB");
    }
  }

  /**
   * Has a set those of fresh, the steps applied has none of, that go in. A
   * radio's side the set-up didn't set goes in with its other side set
   * again, e.g. COM2's standby to guard as an ATIS came on its active,
   * where it still reads as at that side's last read back, see SetupStep's
   * side, or already as wanted: else changed since, maybe by the pilot,
   * which stays. A NAV side goes in by itself, a VOR the route has now,
   * e.g. NAV2's of a route of one VOR saved with three: where its radio's
   * other side was set, as it read then, else as right before the set-up.
   * So does the ADF's standby, of an NDB the route has now, and the
   * autopilot's altitude, of one it has now: not one left out before for
   * another reason, e.g. an altitude hold on, which stays out.
   * @param {SetAgain} a
   * @param {SetupStep[]} fresh
   */
  function freshAgain(a, fresh) {
    const { applied, now } = a;
    const setAgain = new Map(a.steps.map((st) => [st.key, st]));
    for (const st of fresh) {
      const side =
        /** @type {Record<string, string>} */ (RADIO_SIDES)[st.key] || "";
      const nav = st.group === "NAV";
      const was = (setAgain.has(side) || nav) && a.had.get(side);
      const news = st.key === "adfs" || (st.key === "alt" && !a.level);
      if (!was && !nav && !news) {
        continue;
      }
      const held = was ? was.side : applied.before[st.key];
      if (
        (a.tapped(st.key) ||
          held === undefined ||
          !untouched(a, st.key, (v) => sameSetupVar(st.key, v, held))) &&
        !heldAlready(a, st)
      ) {
        a.kept.push(staysLine(st, now[st.key], "changed after the set-up"));
        applied.steps.set(st.key, Object.assign({}, st, { result: "kept" }));
        continue;
      }
      setStepAgain(a, st);
    }
  }

  /**
   * A NAV radio's course to its VOR, see courseSteps, is set again only
   * where the radio is on that VOR, set again or already: else it stays as
   * it is, for the VOR the radio has, and a's steps lose it.
   * @param {SetAgain} a
   */
  function coursesAgain(a) {
    const { now, steps } = a;
    const on = (/** @type {string} */ key) =>
      a.all.some(
        (st) =>
          st.key === key &&
          (steps.includes(st) || sameSetupVar(key, now[key], st.want)),
      );
    for (const st of steps.slice()) {
      if (st.follows && !on(st.follows.key) && !heldAlready(a, st)) {
        steps.splice(steps.indexOf(st), 1);
        sayStays(
          a,
          st.key,
          "off " + st.follows.vor + " " + st.want,
          staysLine(
            st,
            now[st.key],
            st.follows.key.toUpperCase() + " isn't on " + st.follows.vor,
          ),
        );
      }
    }
  }
  // ---- end shared: set-again ----
