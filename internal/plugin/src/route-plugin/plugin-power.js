    // ---- The avionics' power -------------------------------------------------

    /**
     * Follows the avionics' power, by the topic of Avionics.power on their
     * event bus, once: the G3000 and the G3X Touch empty their flight plan
     * as it goes off, a moment later, and close our question around it,
     * see cut and unlit. The G1000 does neither.
     */
    listenPower() {
      const topic = this.avionics.power.topic;
      const bus = this.binder.bus;
      if (
        !topic ||
        !bus ||
        this.power.heard === bus ||
        typeof bus.getSubscriber !== "function"
      ) {
        return;
      }
      this.power.heard = bus;
      bus
        .getSubscriber()
        .on(topic)
        .handle((e) => {
          const was = this.power.on;
          this.power.on = e ? e.current : undefined;
          if (was === true && this.power.on === false && inFlight()) {
            this.powerCut();
          }
        });
    }

    /**
     * Notes the avionics' power going off: that the flight plan holds
     * anything, which they empty then, or a load was running, of which
     * they may have emptied a part, see refill. A plan empty by then,
     * e.g. as the pilot deleted it, isn't loaded again. Notes the question
     * open too, see unlit.
     */
    powerCut() {
      const fms = this.fms();
      const run = this.loading > 0 ? this.run : null;
      if (run || (fms && planSignature(fms) !== "")) {
        this.cut = { run };
      }
      if (this.pending) {
        this.unlit = this.asked;
      }
    }

    /**
     * Whether the avionics emptied their flight plan since their power went
     * off, see powerCut, told once. Not while a load runs, whose plan
     * counts then; the power back with the plan still held, as after a
     * moment without, they didn't.
     */
    emptied() {
      const cut = this.cut;
      const fms = this.fms();
      if (!cut || !fms || this.loading > 0) {
        return false;
      }
      if ((cut.run && cut.run === this.run) || planSignature(fms) === "") {
        this.cut = null;
        return true;
      }
      if (this.power.on) {
        this.cut = null;
      }
      return false;
    }

    /**
     * Loads route, the newest, by itself once more where the avionics
     * emptied their flight plan with their power, see emptied, and the
     * aircraft is at its start, as at the flight's start, also with their
     * power still off, as cold and dark, and on the ground after a
     * landing, where the set-up still waits for the turnaround: not in
     * flight, nor a route answered with KEEP, one whose load failed for
     * good, or the route just flown back at its start, see
     * CockpitSetup.flewFrom; but one that only couldn't be asked about, see
     * notOffered, as nothing is left to ask about, also where the EFB app
     * sent it since, with a tap. The cockpit isn't set up again, see
     * CockpitSetup.set, but after the EFB app's set-up. Elsewhere it is no
     * longer told as loaded, and loads once the aircraft is at its start
     * before it has flown, see recheck, or in the turnaround, see
     * turnaroundRearm.
     * @param {ServerRoute} route
     */
    refill(route) {
      if (!this.emptied()) {
        return;
      }
      const here = atStart(route);
      if (this.lastId !== route.id) {
        // Offered with this answer: at its start, nothing is left to ask
        // about.
        if (here) {
          this.askNext = null;
        }
        return;
      }
      const failed = this.failedSave;
      if (
        failed &&
        ((failed.loadFailed && !failed.cantAsk) || failed.tooMany)
      ) {
        return;
      }
      const told = this.routeTold;
      const loaded = !!told && told.id === route.id && told.state === "loaded";
      if (this.keptPlan(route)) {
        if (loaded) {
          this.tells(route, "kept");
        }
        return;
      }
      const why =
        "the " +
        this.avionics.name +
        " emptied its flight plan as its power went off";
      const flew = this.setupFlew();
      const again =
        this.elsewhere !== route.id &&
        flew !== true &&
        !this.setup.flewFrom(route);
      if (again && here) {
        this.decided(route, "loaded again, at its start: " + why);
        this.waiting = null;
        this.failedSave = null;
        this.loadAtStart(route);
        return;
      }
      if (!loaded) {
        return;
      }
      this.decided(route, "not loaded any more: " + why);
      this.tells(route, "emptied");
      if (again && flew === false && !this.waiting) {
        this.waiting = { forStart: true, asked: true };
      }
    }

    /**
     * Whether the question seq, closed without an answer, was closed by
     * the avionics around their power, not by the pilot, which is KEEP,
     * see askIn: one open while their power was off, see unlit, or closed
     * by the startup page, see Avionics.power.
     * @param {number} seq
     */
    closedByPower(seq) {
      return this.unlit === seq || this.avionics.power.starting();
    }

    /**
     * Has route, whose question the avionics closed with their power, see
     * closedByPower, be asked about again with the next answer, as one
     * put off, see offer: the pilot didn't answer. Not one a newer took
     * the place of, or that is no route for this flight by now.
     * @param {ServerRoute} route
     */
    unanswered(route) {
      if (this.lastId !== route.id || this.elsewhere === route.id) {
        return;
      }
      this.decided(
        route,
        "not answered, the " +
          this.avionics.name +
          " closed the question with its power",
      );
      // Until then, told as asked still, not as answered before.
      this.tells(route, "asked");
      this.lastId = null;
      this.askNext = route.id;
    }
