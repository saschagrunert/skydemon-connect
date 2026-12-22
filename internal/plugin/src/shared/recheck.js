  // ---- shared: recheck ----
  /**
   * A read again of what a set-up, or a set again, set, see
   * CockpitSetup.recheckPass, which times it and sets again: it reads each
   * step and says what became of it. lines are base's, what was told last,
   * with what it says in place of each step's line; changed, it said
   * something.
   */
  class RecheckPass {
    /**
     * @param {CockpitSetup} setup
     * @param {SetupTold} base
     * @param {SetupStep[]} steps
     * @param {boolean} late
     * @param {() => boolean} current
     * @param {number} generation
     */
    constructor(setup, base, steps, late, current, generation) {
      this.setup = setup;
      this.lines = base.lines.slice();
      this.steps = steps;
      this.late = late;
      this.current = current;
      this.generation = generation;
      this.changed = false;
    }

    /**
     * Says line of s, in place of the one shown of it, logged as an error
     * with bad.
     * @param {SetupStep} s
     * @param {string} line
     * @param {boolean} bad
     */
    say(s, line, bad) {
      this.changed = true;
      const i = this.lines.indexOf(/** @type {string} */ (s.shown));
      if (i >= 0) {
        this.lines[i] = line;
      } else {
        this.lines.push(line);
      }
      s.shown = line;
      console[bad ? "error" : "log"](
        "[SkyDemonConnect] cockpit set-up: " + line,
      );
    }

    /**
     * Whether the flight is still the one set up, and the set-up not
     * started over.
     */
    live() {
      return this.generation === this.setup.generation && this.current();
    }

    /** Whether it is live, see live, logged where not. */
    still() {
      if (this.live()) {
        return true;
      }
      // A set-up started over, see startOver, in the same flight.
      console.log(
        "[SkyDemonConnect] cockpit set-up: not read again" +
          (this.current() ? ": set up anew" : ", the flight was left"),
      );
      return false;
    }

    /**
     * Whether s was set since by a set again, see CockpitSetup.again: its
     * own, not this one's.
     * @param {SetupStep} s
     */
    replaced(s) {
      const applied = this.setup.applied;
      return !!applied && applied.steps.get(s.key) !== s;
    }

    /**
     * Whether got, of s, stays: as s isn't set over it, see SetupStep's
     * over, or as the pilot tapped it, see CockpitSetup.holdsTap: logged.
     * @param {SetupStep} s
     * @param {number} got
     */
    keeps(s, got) {
      if ((!s.over || s.over(got)) && !this.setup.holdsTap(s.key, got)) {
        return false;
      }
      console.log(
        "[SkyDemonConnect] cockpit set-up: " +
          s.label +
          " changed to " +
          stepText(s, got) +
          " after it was set: left as it is",
      );
      return true;
    }

    /**
     * Whether s's radio holds what was set, but flipped: the other side
     * holds what s set, also as the aircraft rounded it, see stillSet, and
     * s what was there: where the set-up, or a set again since, set that
     * side too, what it set, else what that side held at the read back,
     * see SetupStep's side, which it must have changed from since. The
     * pilot's, as a GTN restoring its own doesn't.
     * @param {SetupStep} s
     */
    flipped(s) {
      const there = radioSide(s.key);
      if (there === undefined || !stillSet(s, there)) {
        return false;
      }
      /** @type {string} */
      const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[s.key];
      const applied = this.setup.applied;
      const other =
        (applied && applied.steps.get(side)) ||
        this.steps.find((st) => st.key === side);
      if (other) {
        return stillSet(other, setupVar(s.key));
      }
      return (
        s.side !== undefined &&
        !sameSetupVar(s.key, there, s.side) &&
        sameSetupVar(s.key, setupVar(s.key), s.side)
      );
    }

    /**
     * Whether got, of s, is the aircraft's own: what it held right before
     * the flight's first set-up, see SetupStep's held, or what it put back,
     * or held as one not taken at first, in the flight, see
     * CockpitSetup.ownBack; else, that far after the set-up, maybe the
     * pilot's.
     * @param {SetupStep} s
     * @param {number} got
     */
    own(s, got) {
      return (
        (s.held !== undefined && sameSetupVar(s.key, got, s.held)) ||
        (this.setup.ownBack.get(s.key) || []).some((v) =>
          sameSetupVar(s.key, got, v),
        )
      );
    }

    /**
     * Notes got, of s, as what the aircraft put back, see own.
     * @param {SetupStep} s
     * @param {number} got
     */
    putBack(s, got) {
      const back = this.setup.ownBack;
      s.back = got;
      back.set(s.key, (back.get(s.key) || []).concat(got));
    }

    /**
     * Reads s, as set at the read back, again, and returns whether to set
     * it again, as it went back; not, why nothing is set now, "" where it
     * is.
     * @param {SetupStep} s
     * @param {string} not
     */
    readSet(s, not) {
      const got = setupVar(s.key);
      if (this.replaced(s) || stillSet(s, got) || this.keeps(s, got)) {
        return false;
      }
      if (this.late && this.leftLate(s, got, not)) {
        return false;
      }
      const taken = not && takenLine(s, got);
      if (taken) {
        // As taken, if not as read back, e.g. the sim's pressure of the
        // pilot's B key, where the QNH is that rounded down.
        s.got = got;
        this.say(s, taken, false);
        return false;
      }
      const went =
        s.label + " went back to " + stepText(s, got) + " after it was set";
      if (not) {
        s.result = "not";
        // What a set again compares with, see CockpitSetup.again.
        s.got = got;
        this.say(s, went + ", not set again: " + not + heldNote(s), true);
        return false;
      }
      this.putBack(s, got);
      console.log("[SkyDemonConnect] cockpit set-up: " + went + ": set again");
      return true;
    }

    /**
     * Whether the late read again leaves s, at got, alone, only logged: a
     * radio flipped, a value not the aircraft's own, or any where nothing
     * is set now, not saying why, see readSet.
     * @param {SetupStep} s
     * @param {number} got
     * @param {string} not
     */
    leftLate(s, got, not) {
      const what = "[SkyDemonConnect] cockpit set-up: " + s.label;
      const text = stepText(s, got);
      if (this.flipped(s)) {
        console.log(
          what +
            " at " +
            text +
            ", flipped after it was set: left as the pilot's",
        );
        return true;
      }
      if (!this.own(s, got)) {
        // Neither the aircraft's before nor one it put back: maybe the
        // pilot's, tuned since, so not set again, nor said.
        console.log(
          what +
            " changed to " +
            text +
            " after it was set, not set again: not the aircraft's own, maybe the pilot's",
        );
        return true;
      }
      if (not) {
        // As the pilot may have changed it: not said as not taken.
        console.log(
          what +
            " went back to " +
            text +
            " after it was set, not set again: " +
            not,
        );
        return true;
      }
      return false;
    }

    /**
     * Reads s, not taken at the read back, or changed meanwhile, again,
     * and returns whether to set it again, not as readSet's.
     * @param {SetupStep} s
     * @param {string} not
     */
    readMissed(s, not) {
      if (this.replaced(s)) {
        return false;
      }
      const got = setupVar(s.key);
      const taken = takenLine(s, got);
      if (taken) {
        // Shown late, as the aircraft took it slowly.
        s.result = "set";
        s.got = got;
        this.say(s, taken, false);
        return false;
      }
      if (this.keeps(s, got)) {
        return false;
      }
      console.log(
        "[SkyDemonConnect] cockpit set-up: " +
          s.label +
          " at " +
          stepText(s, got) +
          ", not taken at first: " +
          (not ? "not set again, " + not : "set again"),
      );
      if (not) {
        return false;
      }
      this.putBack(s, got);
      return true;
    }

    /**
     * Reads s, which went back and was set again, see readSet, once more,
     * and says whether it is taken now.
     * @param {SetupStep} s
     */
    readSetAgain(s) {
      const got = setupVar(s.key);
      const back = stepText(s, /** @type {number} */ (s.back));
      const now = takenLine(s, got);
      if (now || stillSet(s, got)) {
        // Of the last set again only, e.g. the first read again's. As the
        // aircraft took it now, e.g. rounded, see takenLine, not as shown
        // before, e.g. changed meanwhile: also in the summary.
        s.got = got;
        const why = " (set again after it changed to " + back + ")";
        this.say(s, knobLine(s, now || s.line, why), false);
        return;
      }
      if (this.keeps(s, got)) {
        return;
      }
      const between = leftBetween(s, got);
      s.result = "not";
      s.got = got;
      if (between) {
        this.say(
          s,
          s.label +
            " went back to " +
            back +
            " after it was set; set again, " +
            between +
            heldNote(s),
          true,
        );
        return;
      }
      this.say(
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

    /**
     * Reads s, not taken at first and set again, see readMissed, once
     * more, and says whether it is taken now.
     * @param {SetupStep} s
     */
    readMissedAgain(s) {
      const got = setupVar(s.key);
      const taken = takenLine(s, got);
      if (taken) {
        s.result = "set";
        s.got = got;
        const why = " (set again after the aircraft didn't take it at first)";
        this.say(s, knobLine(s, taken, why), false);
        return;
      }
      if (this.keeps(s, got)) {
        return;
      }
      const between = leftBetween(s, got);
      s.result = "not";
      s.got = got;
      if (between) {
        this.say(
          s,
          s.label + " not taken at first; set again, " + between + heldNote(s),
          true,
        );
        return;
      }
      // Said once, as at the read back, where it was not taken, with or
      // without heldNote's after it.
      if (!(s.shown || "").startsWith(s.notTaken)) {
        this.say(s, s.notTaken + heldNote(s), true);
      }
    }
  }

  /**
   * line, of step s taken once set again, with why, and that the KAS
   * 297B's knob set it, unless line says so.
   * @param {SetupStep} s
   * @param {string} line
   * @param {string} why
   */
  function knobLine(s, line, why) {
    return (
      line + why + (s.byKnob && !line.includes(KAS_BY_KNOB) ? KAS_BY_KNOB : "")
    );
  }

  /**
   * What left step s, set again, between what the aircraft put back and
   * what was wanted, at got, for its line: the KAS 297B's knob, or the key
   * event's steps. Not taken, see readStep. "" where neither did.
   * @param {SetupStep} s
   * @param {number} got
   */
  function leftBetween(s, got) {
    if (
      !(s.byKnob || s.stepped) ||
      sameSetupVar(s.key, got, /** @type {number} */ (s.back))
    ) {
      return "";
    }
    return (
      (s.byKnob
        ? "the KAS 297B's knob left it at "
        : "its key event's steps left it at ") +
      stepText(s, got) +
      ": not taken"
    );
  }
  // ---- end shared: recheck ----
