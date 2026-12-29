  // ---- shared: standby ----
  // How long an active stays on a frequency before what comes after it goes
  // on its standby, as the pilot may flip back, e.g. while nobody answers.
  const NEXT_CALL_MS = 10000;

  /**
   * Watches the active and the standby of a radio, by key, "com1" or "nav1",
   * for what goes on its standby in flight, see NextCall and NextVor: which
   * of them the pilot chose. The set-up owns it.
   */
  class StandbyWatch {
    /**
     * @param {CockpitSetup} setup
     * @param {"com1" | "nav1"} key
     */
    constructor(setup, key) {
      this.setup = setup;
      this.key = key;
      this.standby = key + "s";
      /** @type {(a: number, b: number) => boolean} */
      this.same =
        key === "com1" ? sameComFrequency : (a, b) => sameSetupVar(key, a, b);
      // Set by reset, here too for their types.
      this.chosen = false;
      this.settled = false;
      this.own = { mhz: NaN, until: 0 };
      this.ownActive = { mhz: NaN, until: 0 };
      this.changedAt = 0;
    }

    /** Starts over with the sim's flight. */
    reset() {
      // com: the active and the standby at the last look with power, null
      // before; chosen: that standby is the pilot's; powerAt: since when
      // the avionics have power, by Date.now, 0 without; settled: it
      // lasted at the last look; tap: what TAPPED_VARS held at the first
      // look, then the last tapped that came; own and ownActive: what
      // SkyDemonConnect sets the standby and the active to, until when,
      // see sets; flip: when the last flip was, what chosen was before it,
      // and whether a change was pending, null without one to flip back;
      // changedAt: when the active changed, by Date.now, 0 with nothing to,
      // also once nextFlight begins another flight.
      /** @type {{ active: number, standby: number } | null} */
      this.com = null;
      this.chosen = false;
      this.powerAt = 0;
      this.settled = false;
      this.tap = 0;
      this.own = { mhz: NaN, until: 0 };
      this.ownActive = { mhz: NaN, until: 0 };
      /** @type {{ at: number, chosen: boolean, pending: boolean } | null} */
      this.flip = null;
      this.nextFlight();
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      this.changedAt = 0;
    }

    /**
     * Notes that SkyDemonConnect sets steps now: the radio's active and
     * standby of them aren't the pilot's.
     * @param {SetupStep[]} steps
     */
    sets(steps) {
      const until = Date.now() + AP_SET_MS;
      const active = steps.find((st) => st.key === this.key);
      if (active) {
        this.ownActive = { mhz: active.want, until };
      }
      const s = steps.find((st) => st.key === this.standby);
      if (s) {
        this.own = { mhz: s.want, until };
        this.chosen =
          this.chosen &&
          !!this.com &&
          !isTapped(s.key, this.com.standby, [s.want]);
      }
    }

    /**
     * Looks at the radio, each second of a flight, once the avionics' power
     * lasted SETUP_POWER_MS, as they may restore frequencies of their own
     * until then: an active that changed counts from now on, see changedAt,
     * but one SkyDemonConnect set, or, while a set-up runs, any but a flip's.
     * A standby that changed is the pilot's, tuned, tapped or another
     * program's, but the former active, as a flip leaves there, and one
     * SkyDemonConnect set, see sets; so is any tapped, also one there
     * already, and the first seen in flight, e.g. after a reload. One the
     * pilot flips back to standby, nothing else changed since, is the
     * pilot's as before; within NEXT_CALL_MS such a flip back is no change.
     */
    look() {
      const now = Date.now();
      if (!avionicsPowered(this.setup.busSeen || avionicsBusSeen())) {
        this.powerAt = 0;
        this.settled = false;
        return;
      }
      this.powerAt = this.powerAt || now;
      if (now - this.powerAt < SETUP_POWER_MS) {
        return;
      }
      const { standby } = this;
      const com = { active: setupVar(this.key), standby: setupVar(standby) };
      const was = this.com;
      const { same } = this;
      const tap = Number(
        SimVar.GetSimVarValue(TAPPED_VARS[standby].last, "number"),
      );
      const tapped = tap !== this.tap && isTapped(standby, com.standby, [tap]);
      const chosen = this.chosen;
      this.com = com;
      // 0 once a set-up forgot it: the same one may be tapped again.
      this.tap = !was || tapped || !tap ? tap : this.tap;
      if (!was) {
        this.chosen = tapped || !onGround();
      } else if (!same(com.standby, was.standby)) {
        const own =
          now < this.own.until &&
          isTapped(standby, com.standby, [this.own.mhz]);
        this.chosen =
          tapped || (this.settled && !own && !same(com.standby, was.active));
        this.own.until = own ? 0 : this.own.until;
      } else if (tapped) {
        this.chosen = true;
      }
      if (was && !same(com.active, was.active)) {
        const own =
          now < this.ownActive.until &&
          isTapped(this.key, com.active, [this.ownActive.mhz]);
        const flipped =
          same(com.active, was.standby) && same(com.standby, was.active);
        const pending = this.changedAt !== 0;
        const counts = flipped && !own && this.settled;
        const undone = counts ? this.flip : null;
        this.changedAt =
          own || !this.settled || (this.setup.runs() && !flipped) ? 0 : now;
        this.flip = counts && !undone ? { at: now, chosen, pending } : null;
        if (undone) {
          this.chosen = tapped || undone.chosen;
          if (now - undone.at < NEXT_CALL_MS) {
            this.changedAt = undone.pending ? now : 0;
          }
        }
      } else if (was && !same(com.standby, was.standby)) {
        this.flip = null;
      }
      this.settled = true;
    }

    /**
     * Puts step on the standby, the radios holding now before: read back,
     * but not set again, and both sides of the radio left to the pilot from
     * then on, as one tapped, so that no read again nor set again of the
     * set-up puts its own back. Returns what to tell, after head, and logs
     * it, null for nothing.
     * @param {SetupStep} step
     * @param {Record<string, number>} now
     * @param {() => boolean} live
     * @param {string} head
     * @returns {Promise<ArrivalTold | null>}
     */
    async puts(step, now, live, head) {
      const { applied } = this.setup;
      for (const side of [this.key, this.standby]) {
        const was = applied && applied.steps.get(side);
        if (applied && was) {
          applied.steps.set(side, Object.assign({}, was, { result: "kept" }));
        }
      }
      this.sets([step]);
      const reads = await Promise.all(setAndRead([step], live, readBacks()));
      // Flipped to it already, it was taken: nothing to tell.
      if (!live() || isTapped(this.key, reads[0].side, [step.want])) {
        return null;
      }
      readSteps([step], now, reads);
      const ok = step.result !== "not";
      const line = head + step.shown;
      setupNote(line, !ok);
      return step.result === ""
        ? null
        : { line, summary: standbySummary(step, head), ok };
    }
  }

  /**
   * The MFD's line of step, on a standby, after head, read back, see
   * readStep: e.g. "Next call: STBY TWR 118.305", or "Next call: TWR 118.305;
   * not taken: COM1 STBY".
   * @param {SetupStep} step
   * @param {string} head
   */
  function standbySummary(step, head) {
    const what = step.part + " " + step.text(step.want);
    return (
      head +
      (step.result === "set"
        ? "STBY " + what
        : what + "; not taken: " + step.label)
    );
  }
  // ---- end shared: standby ----
