    /** Asks for the route, again and again, whatever happens. */
    async poll() {
      this.pollIn(await this.pollCaught());
    }

    /** Polls ms from now, see poll: pollTimer, null once it does. */
    pollIn(ms) {
      this.pollTimer = setTimeout(() => {
        this.pollTimer = null;
        this.poll();
      }, ms);
    }

    /**
     * Asks for the route once, in a flight, and returns when to ask again.
     * An answer that comes once the flight was left is none of the next.
     */
    async pollOnce() {
      if (!inFlight()) {
        return POLL_MS;
      }
      // A flight after the instrument's first asks AFTER_START_MS after
      // it started too, as the first does, see newFlight: the EFB app
      // counts on it.
      const wait = this.askFrom - Date.now();
      if (wait > 0) {
        return wait;
      }
      const flight = this.flight;
      // Also while SkyDemonConnect doesn't answer: a route waiting for its
      // start isn't loaded once it answers again after a landing there.
      // The block times are looked at by a timer of their own, see
      // watchBlocks.
      this.seen = flightSeen(this.seen);
      // The record of the fuel and payload follows the aircraft, see
      // CockpitSetup.lookLoads, as the EFB app's does, so that the burn
      // isn't taken for the pilot's change by a set-up in a turnaround.
      this.setup.lookLoads();
      // The cockpit set-up, of a route waiting for the avionics' power,
      // or for a turnaround after a landing.
      this.saySetup(
        this.setup.tick(
          () => this.flight === flight && inFlight(),
          this.setupFlew(),
        ),
      );
      // What the set-up logged goes with it, kept for the next where
      // SkyDemonConnect doesn't answer: see setupNote.
      const notes = takeNotes();
      const asked = await askServer(this.pollUrl(notes));
      if (!asked.resp) {
        keepNotes(notes, true);
      }
      // The flight was left meanwhile: its request, answered or not,
      // counts for nothing in the next, see newFlight.
      if (this.flight !== flight) {
        return POLL_MS;
      }
      if (!asked.resp) {
        return this.down(asked.e, asked.text) ? RETRY_MS : POLL_MS;
      }
      const resp = asked.resp;
      this.up();

      const updated = updatedText(resp, "plugin");
      if (updated && !this.warned) {
        this.warned = true;
        message(updated, true, true);
      }

      // 404: no route saved yet, or why there is none. One that can't be
      // read is said once, as the EFB app says it, until one can, and so
      // is logged; not on the MFD while SkyDemonConnect says it was
      // updated, which tells why: that is said once, and this not at all
      // then.
      let answer;
      try {
        answer = routeOf(resp, asked.body);
      } catch (e) {
        if (!this.unreadable) {
          console.error("[SkyDemonConnect] unreadable route: " + errorText(e));
          if (!updated) {
            message("SkyDemonConnect's route can't be read", true, true);
          }
        }
        this.unreadable = true;
        return POLL_MS;
      }
      this.unreadable = false;
      if (this.flight !== flight || !inFlight()) {
        return POLL_MS;
      }
      // MSFS restarted the flight, which passes no menu, loading or
      // briefing, should the instrument outlive it: a new flight, as
      // watchFlights starts one, which asks AFTER_START_MS later.
      if (simRestarted(this.simFlight, answer.simFlight)) {
        console.log(
          "[SkyDemonConnect] the sim restarted the flight, as its flight " +
            answer.simFlight +
            " after " +
            this.simFlight,
        );
        this.newFlight();
        return POLL_MS;
      }
      if (answer.simFlight !== null) {
        this.simFlight = answer.simFlight;
      }
      this.setup.on = answer.setup;
      this.because(answer.reason);
      const route = answer.route;
      this.setup.refreshWaiting(route);
      if (route) {
        this.keptNames(route);
        if (this.firstRoute === null) {
          this.firstRoute = route.id;
        }
      }
      const first = this.first;
      this.first = false;
      // Moved on the ground far beyond a taxi, not flown: as at a start,
      // the set-up starts over, and which route counts is decided anew,
      // with this answer or the first after it that tells, see
      // decideMoved. Else where it was first decided in the flight.
      const flew = this.setupFlew();
      if (this.movedOnGround(flew)) {
        console.log(
          "[SkyDemonConnect] the aircraft moved on the ground, not flown," +
            " to " +
            whereText() +
            ": which route counts is decided anew there",
        );
        // Whether a set-up done before the move starts over, see
        // CockpitSetup.moved, kept until it is decided.
        this.moveRestarted = this.setup.moved() || this.moveRestarted;
        this.movePending = true;
        this.decidedPos = planePosition();
      } else if (
        flew === false &&
        !this.decidedPos &&
        positionKnown() &&
        onGround()
      ) {
        this.decidedPos = planePosition();
      }
      const decideMove =
        this.movePending && (!!route || noneKind(answer.reason) !== "wait");
      const restarted = !!this.moveRestarted;
      if (decideMove) {
        this.movePending = false;
        this.moveRestarted = false;
      }
      // Taken off after a long stand on blocks with the engines running,
      // decided with this answer or the first after it that tells.
      if (this.liftPending && (!!route || noneKind(answer.reason) !== "wait")) {
        this.liftPending = false;
        try {
          this.decideLifted(route, flight);
        } catch (e) {
          this.pending = null;
          if (route) {
            this.notOffered(route, e);
          }
        }
      }
      if (route) {
        try {
          if (decideMove) {
            this.decideMoved(route, flight, restarted);
          }
          if (this.isNew(route)) {
            this.lastId = route.id;
            await this.offer(route, first);
          } else if (!this.askAgain(route)) {
            await this.recheck(route);
          }
          await this.turnaroundRearm(route, flight);
        } catch (e) {
          this.pending = null;
          this.notOffered(route, e);
        }
        this.presetArrival(route, flight);
      } else if (
        (this.firstRoute === null || decideMove) &&
        noneKind(answer.reason) === "none"
      ) {
        // None saved: the airport where the aircraft stands sets up, at
        // the flight's start or after a move; not as one came and goes
        // for a moment, nor with SkyDemon routes off, nor while the
        // answer tells nothing yet, see noneKind.
        this.noRoute(null, flight, answer.reason);
      }
      // In a turnaround, once: a route counts at the stand only where it
      // starts here, as at a start, see turnaroundRearm; where none does,
      // the airport where the aircraft stands sets up.
      if (
        (route || noneKind(answer.reason) !== "wait") &&
        this.setup.turnaroundNew(this.blocks)
      ) {
        if (positionKnown()) {
          this.decidedPos = planePosition();
        }
        if (!route || !nearStart(route)) {
          this.noRoute(route, flight, answer.reason);
        } else {
          this.elsewhere = null;
        }
      }
      // No route for this flight as decided, e.g. in the turnaround, or
      // after a move: it counts once the aircraft is at its start before
      // it has flown, as in the EFB app, see countAtStart. After the
      // turnaround's decision, which sets up a route at its start there.
      if (route) {
        try {
          await this.countAtStart(route, flight);
        } catch (e) {
          this.pending = null;
          this.notOffered(route, e);
        }
      }
      // Back where the flight flown began, e.g. after a circuit: the
      // route counts, but no turnaround sets it up again, see
      // CockpitSetup.flewFrom, so the airport where the aircraft stands
      // sets up alone, once a turnaround, see CockpitSetup.airportDue,
      // also once a route waiting gives way to it there, see heldUp.
      // Only with the aircraft at that route's start, as in the EFB
      // app. At its destination, a turnaround told during this poll's
      // waits, see watchBlocks, is decided with the next poll, which
      // sets up the airport as the route starts elsewhere.
      if (
        route &&
        this.elsewhere !== route.id &&
        nearStart(route) &&
        this.setup.flewFrom(route)
      ) {
        this.setUpAirport(
          flight,
          "your newest route starts where the aircraft took off",
        );
      }
      // A search for the airport where the aircraft stands that the sim
      // didn't answer is asked again, while still no route counts for the
      // flight, see CockpitSetup.airportRetry.
      const retry = this.setup.airportRetry();
      if (
        retry &&
        (route
          ? this.elsewhere === route.id
          : noneKind(answer.reason) === "none")
      ) {
        this.setUpAirport(flight, retry);
      }
      return POLL_MS;
    }

    /**
     * Whether the aircraft moved on the ground since which route counts
     * was decided, see decidedPos, without having flown since, see
     * setupFlew, as flew tells: farther than NEAR_START_M, far beyond any
     * taxi, e.g. as MSFS put it at another airport within the flight.
     * Never in the air; flying forgets decidedPos, as the next decision
     * is the turnaround's.
     * @param {SetupFlew} flew
     */
    movedOnGround(flew) {
      if (flew !== false) {
        this.decidedPos = null;
      }
      // Nor is a move before still decided, in the air.
      if (flew === true) {
        this.movePending = false;
        this.moveRestarted = false;
      }
      const p = this.decidedPos;
      if (!p || flew !== false || !onGround() || !positionKnown()) {
        return false;
      }
      const at = planePosition();
      return distanceM(p.lat, p.lon, at.lat, at.lon) > NEAR_START_M;
    }

    /**
     * Decides anew whether route, the newest, counts where the aircraft
     * stands after a move on the ground, see movedOnGround: any route
     * counts only where it starts within NEAR_START_M of where the
     * aircraft stands now, as in a turnaround, or once saved again since,
     * which offers it anew, see isNew. One that counts at
     * its start, loaded before, loads again by itself, or, answered with
     * KEEP, is asked about again, and sets up, as at a start, where the
     * set-up restarted, see CockpitSetup.moved; one that doesn't, see
     * noRoute.
     * @param {ServerRoute} route
     * @param {number} flight
     * @param {boolean} restarted
     */
    decideMoved(route, flight, restarted) {
      if (!nearStart(route)) {
        this.waiting = null;
        this.noRoute(route, flight);
        return;
      }
      this.elsewhere = null;
      if (restarted && atStart(route) && this.lastId === route.id) {
        this.waiting = null;
        this.failedSave = null;
        // Answered with KEEP: asked about again, as in a turnaround at
        // its start, see armAtStart, not loaded over the pilot's answer.
        if (this.declined === saveOf(route).key) {
          this.askNext = null;
          this.dropSetup();
          this.setupFor = route.id;
          this.askOrDefer(
            route,
            "asked about again, at its start after the move, answered with KEEP before",
            true,
          );
          return;
        }
        this.decided(route, "loaded by itself, at its start after the move");
        this.loadAtStart(route);
      }
    }

    /**
     * Decides anew whether route, the newest, null for none, counts for
     * the next flight, which took off after a long stand on blocks with
     * the engines running, see Blocks.nextOffBlocks, as the EFB app does:
     * only where it starts within NEAR_START_M of where the aircraft
     * took off from the stand, see Blocks.flightTakeoff, else it is no
     * route for it, see noRoute, e.g. the route just flown, whose
     * destination is then no longer preset. One saved since the takeoff,
     * see liftedAt and savedSince, as decided only later, counts, as any
     * route saved in flight: offered as new. Never a set-up, as it is in
     * the air: one that starts where the aircraft took off is asked
     * about, unless the FMS still holds it as loaded, or it was dealt
     * with at the stand, see dealtAtStand.
     * @param {ServerRoute | null} route
     * @param {number} flight
     */
    decideLifted(route, flight) {
      // The takeoff from the stand, not a lift-off since, e.g. of a touch
      // and go before an answer came: see Blocks.flightTakeoff.
      const at = this.blocks.takeoffs[this.blocks.flightTakeoff];
      const start = route ? route.points[0] : null;
      const near =
        !!start &&
        !!at &&
        distanceM(at.lat, at.lon, start.lat, start.lon) <= NEAR_START_M;
      const saved = !!route && savedSince(route, this.liftedAt);
      const counts = near || saved;
      const engines = simCount("NUMBER OF ENGINES", MAX_ENGINES) > 1;
      console.log(
        "[SkyDemonConnect] taken off after a stand on blocks with the" +
          (engines ? " engines" : " engine") +
          " running, a new flight: " +
          (route && counts
            ? this.nameOf(route) + " counts for it"
            : "no route for it"),
      );
      if (!route) {
        return;
      }
      if (!counts) {
        this.waiting = null;
        // Not offered as new, see isNew: saved again, it is.
        this.lastId = route.id;
        this.noRoute(route, flight, "", at);
        return;
      }
      this.elsewhere = null;
      if (
        !near ||
        (this.loaded &&
          this.loaded.route.id === route.id &&
          this.holdsLoaded()) ||
        this.dealtAtStand(route)
      ) {
        return;
      }
      // Else never loaded, e.g. one saved before the flight that waited
      // for its start, as flown since.
      this.waiting = null;
      this.lastId = route.id;
      this.failedSave = null;
      // Asked again by offer should the ask fail, at once or later, also
      // one put off for the avionics' own question, as failed tells, see
      // again; until it is answered.
      this.liftRetry = saveOf(route).key;
      this.askOrDefer(
        route,
        "asked about, it starts where the aircraft took off after a stand on blocks",
        true,
      );
    }

    /**
     * Whether route, as saved, see saveOf, was dealt with at the stand the
     * aircraft took off from, see decideLifted: loaded there, also should
     * the pilot have changed its plan since, or answered there, LOAD or
     * KEEP, see dealt, since the last landing. Saved again since, it is
     * asked about anew.
     * @param {ServerRoute} route
     */
    dealtAtStand(route) {
      const d = this.dealt;
      return (
        !!d && d.key === saveOf(route).key && d.landing === this.blocks.landings
      );
    }

    /**
     * Has route, the newest, null for none, be no route for this flight,
     * see elsewhere, the MFD saying so, and the airport where the
     * aircraft stands set up instead, see setUpAirport; without a route,
     * only where reason, SkyDemonConnect's for none, is of none saved,
     * see noneKind, which the set-up's lines tell. With from, where the
     * aircraft took off, the MFD tells how far from there the route
     * starts, as that decided it, see decideLifted, not from where the
     * aircraft is, which may be near the route's start by then.
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {string} [reason]
     * @param {{ lat: number, lon: number }} [from]
     */
    noRoute(route, flight, reason = "", from) {
      if (!route) {
        // Not with SkyDemon routes off, whose switch can't be turned.
        if (noneKind(reason) === "none") {
          this.setUpAirport(flight, "no SkyDemon route on this PC");
        }
        return;
      }
      this.elsewhere = route.id;
      // Saved again, even unchanged, it is offered anew, see isNew. One
      // whose load failed for good stays so, for the EFB app to send,
      // see pollUrl.
      const failed = this.failedSave;
      if (!failed || failed.key !== saveOf(route).key) {
        this.failedSave = saveOf(route);
      }
      const start = route.points[0];
      const nm = nmText(
        from
          ? distanceM(from.lat, from.lon, start.lat, start.lon)
          : distanceFromStart(route),
      );
      message(
        "No route for this flight: " +
          this.nameOf(route) +
          (from ? ", " : " ") +
          startText(route, from),
      );
      this.setUpAirport(flight, "your newest route starts " + nm + " NM away");
    }

    /**
     * Sets up the cockpit without a route, for the airport where the
     * aircraft stands, see CockpitSetup.airport, why for its lines, as no
     * route counts for flight: none saved, or the newest starts
     * elsewhere, see offer. Says so as a route's set-up does, see
     * saySetup. Not waited for.
     * @param {number} flight
     * @param {string} why
     */
    setUpAirport(flight, why) {
      const flew = this.setupFlew();
      if (this.flight !== flight || !this.setup.airportDue(flew)) {
        return;
      }
      this.saySetup(
        this.setup.airport(
          () => this.flight === flight && inFlight(),
          flew,
          why,
        ),
      );
    }

    /**
     * Presets the COM radios' standby for route's destination as the
     * aircraft comes near, see CockpitSetup.arrive, and says so, see
     * sayArrival, in flight, of its number, while it runs: not for a route
     * whose load failed for good, which SkyDemonConnect lets the EFB app
     * send, see pollUrl, so that the EFB app's set-up presets it then, not
     * both. Nor while a takeoff after a long stand on blocks is yet to
     * be decided, see liftPending. Told during this poll's waits, see
     * watchBlocks, it started the presets anew, see
     * CockpitSetup.nextFlight, and route may be none for that flight.
     * Not waited for.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    presetArrival(route, flight) {
      const failed = this.failedSave;
      if (
        this.flight !== flight ||
        this.liftPending ||
        this.elsewhere === route.id ||
        (failed && failed.loadFailed && failed.id === route.id)
      ) {
        return;
      }
      this.sayArrival(
        this.setup.arrive(route, () => this.flight === flight && inFlight()),
      );
    }

    /**
     * Sets up route, the newest, in a turnaround, though it came before
     * it, see CockpitSetup.rearms and armAtStart. Not while it is being
     * loaded at its start, which sets up itself, nor one whose load
     * failed for good, which the EFB app sends.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    async turnaroundRearm(route, flight) {
      const kept = this.loaded;
      const loaded =
        !!kept &&
        kept.route.id === route.id &&
        !!this.loadedPlan &&
        this.loadedPlan.id === route.id;
      const failed = this.failedSave;
      const busy =
        (this.setupFor === route.id && !loaded) ||
        (!!failed && !!failed.loadFailed && failed.id === route.id);
      if (!this.setup.rearms(this.blocks, route, busy)) {
        return;
      }
      await this.armAtStart(route, flight, "in the turnaround");
    }

    /**
     * Sets up route, the newest, at its start, as the set-up started
     * over, where, e.g. "in the turnaround", for the log: by the plan it
     * was loaded with, where it is the route loaded last, e.g. with LOAD
     * in flight, or given up as the aircraft flew once more after a
     * landing, and the FMS still holds it as loaded, what the set-up did
     * before going, as the set-up says anew; else it is offered again,
     * as at the flight's start, which loads it by itself at its start,
     * or asks over another's plan, and sets up then. One the pilot
     * answered with KEEP, e.g. in flight, is asked about again instead,
     * see declined, and LOAD sets up then.
     * @param {ServerRoute} route
     * @param {number} flight
     * @param {string} where
     */
    async armAtStart(route, flight, where) {
      const kept = this.loaded;
      const held =
        !!kept &&
        kept.route.id === route.id &&
        !!this.loadedPlan &&
        this.loadedPlan.id === route.id &&
        this.holdsLoaded();
      if (held && kept) {
        this.decided(route, "set up " + where + ", as loaded before");
        this.setupFor = route.id;
        this.setupDone = "";
        this.fuelLine = "";
        this.setUp(route, kept.plan, flight);
        return;
      }
      this.lastId = route.id;
      if (this.declined === saveOf(route).key) {
        this.waiting = null;
        this.askNext = null;
        this.dropSetup();
        // As over another's plan at its start: LOAD sets up the cockpit.
        this.setupFor = route.id;
        this.askOrDefer(
          route,
          "asked about again " + where + ", answered with KEEP before",
          true,
        );
        return;
      }
      await this.offer(route, false);
    }

    /**
     * Has route, the newest, count for this flight once the aircraft is
     * at its start before it has flown, as the set-up takes it, see
     * setupFlew, where it was no route for it, see noRoute, e.g. as a
     * turnaround or a move decided where the aircraft stood farther
     * from its start, as the EFB app does, see its countRoute: set up
     * there then, see armAtStart, as in a turnaround at its start. One
     * that starts where the flight flown began, see CockpitSetup.flewFrom,
     * e.g. a circuit, counts, but nothing sets it up by itself, nor loads
     * it, as in a turnaround there: saved again, it is offered anew, see
     * isNew. Nor one whose load failed for good, which the EFB app
     * sends, see pollUrl. A route that waits for its start since the
     * flight's, see recheck, loads by itself there before.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    async countAtStart(route, flight) {
      if (
        this.elsewhere !== route.id ||
        this.setupFlew() !== false ||
        !atStart(route)
      ) {
        return;
      }
      this.elsewhere = null;
      if (this.setup.flewFrom(route)) {
        this.decided(
          route,
          "counts at its start now, not loaded by itself, as it starts where the flight flown began",
        );
        return;
      }
      const failed = this.failedSave;
      if (failed && failed.loadFailed && failed.id === route.id) {
        this.decided(
          route,
          "counts at its start now, not loaded by itself, as its load failed for good",
        );
        return;
      }
      this.decided(route, "counts at its start now");
      // As loaded at its start: saved again unchanged, it isn't loaded
      // again, see recheck.
      this.failedSave = null;
      this.waiting = null;
      await this.armAtStart(route, flight, "at its start now");
    }

    /**
     * Forgets the cockpit set-up of the route before, as another is
     * offered, see offer: only one loaded by itself at its start sets up
     * the cockpit, see loadAtStart, and a route before it waiting for the
     * avionics' power doesn't any more. After a landing, with nothing set
     * up since, see CockpitSetup.flown, what the set-up did is of the
     * route before: it says anew what it does for this one.
     */
    dropSetup() {
      this.setupFor = null;
      this.setup.forget();
      if (this.setup.startedOver(this.blocks)) {
        this.setupDone = "";
        this.fuelLine = "";
      }
    }

    /**
     * Whether the FMS's flight plan is still the route loaded last, as
     * loaded, see loadedPlan: false where it can't be read.
     */
    holdsLoaded() {
      const fms = this.fms();
      try {
        return (
          !!fms &&
          !!this.loadedPlan &&
          planSignature(fms) === this.loadedPlan.plan
        );
      } catch (e) {
        console.error(
          "[SkyDemonConnect] flight plan not read: " + errorText(e),
        );
        return false;
      }
    }

    /**
     * Says that route wasn't offered, as the avionics or MSFS failed with
     * e, not SkyDemonConnect, and asks for it again: see failed.
     * @param {ServerRoute} route
     */
    notOffered(route, e) {
      const why = pilotText(
        e,
        this.avionics.name + " error",
        "MSFS didn't answer",
      );
      this.failed(
        route,
        this.nameOf(route) + " not offered (" + why + ")",
        false,
        why,
      );
    }

    /**
     * What pollOnce asks: this.url, with the route whose load failed for
     * good, see failed, and why, until it is saved anew or a newer one
     * comes, so that SkyDemonConnect lets the EFB app send that one
     * meanwhile. Not one only not offered, e.g. saved before the flight,
     * nor one with too many points, which goes as such, for the log
     * alone. With the route held, lastId, so that SkyDemonConnect
     * started in flight hands it out, not the first of its file. With
     * what the cockpit set-up did in this flight, else what it does,
     * e.g. that it waits for the avionics' power, or
     * why it didn't set up, which SkyDemonConnect logs and hands on to
     * the EFB app's page while the plugin asks, and the departure's
     * frequencies in the sim, see CockpitSetup.freqs, and notes, what it
     * logged of how it set the cockpit, see setupNote, for the log.
     * @param {string[]} [notes]
     */
    pollUrl(notes) {
      const failed = this.failedSave;
      return (
        this.url +
        (failed && failed.loadFailed
          ? "&failed=" +
            queryValue(failed.id) +
            (failed.why ? "&failedWhy=" + queryValue(failed.why) : "")
          : "") +
        (failed && failed.tooMany ? "&tooMany=" + queryValue(failed.id) : "") +
        (this.lastId ? "&holds=" + queryValue(this.lastId) : "") +
        (this.setupDone
          ? "&setup=" + queryValue(this.setupDone)
          : this.setup.state
            ? "&setupState=" + queryValue(this.setup.state)
            : "") +
        (this.setup.freqs ? "&freqs=" + queryValue(this.setup.freqs) : "") +
        notesQuery(notes || [])
      );
    }

    /**
     * Says once why SkyDemonConnect has no route, if it says, until it
     * has one or says another reason.
     */
    because(reason) {
      if (reason && reason !== this.reason) {
        message(reason, true);
      }
      this.reason = reason;
    }

    /**
     * Notes a request SkyDemonConnect didn't answer, or answered with an
     * error, e, see pollFailed, and returns whether it is down: then on
     * the MFD as text, once until it answers again or the text is
     * another, e.g. another program answering where none did.
     */
    down(e, text) {
      const isDown = this.pollFailed(e, this.url);
      if (isDown && text !== this.toldDown) {
        this.toldDown = text;
        message(text, true, true);
      }
      return isDown;
    }

    /** Notes that SkyDemonConnect answered, and says so if it was down. */
    up() {
      this.pollAnswered();
      if (this.toldDown) {
        message(BACK_TEXT, false, true);
      }
      this.toldDown = "";
    }

    /**
     * Whether route is one to offer: another than the one last loaded or
     * asked about, or one that failed again, saved anew since.
     * @param {ServerRoute} route
     */
    isNew(route) {
      const failed = this.failedSave;
      if (route.id !== this.lastId) {
        this.failedSave = null;
        return true;
      }
      if (
        failed &&
        failed.id === route.id &&
        failed.savedAt !== saveOf(route).savedAt
      ) {
        this.failedSave = null;
        return true;
      }
      return false;
    }

    /**
     * Loads a new route near its start on the ground, unless the flight
     * plan is another's, see foreignPlan. Elsewhere it asks first, unless
     * the route was saved before the flight: see savedBefore. Without the
     * aircraft's position yet, it waits for it; until the aircraft has
     * flown, one saved before the flight waits for it at its start, as
     * the position the sim had at first may be one from before the
     * flight: see recheck.
     * @param {ServerRoute} route
     */
    async offer(route, first) {
      const flight = this.flight;
      this.waiting = null;
      this.elsewhere = null;
      // Offered, e.g. saved again within the hold of the text before it:
      // what to do, should it still wait, is stale.
      dropMessage(saveAgainText(this.nameOf(route)));

      // LOAD was chosen for it before its load failed.
      const confirmed = this.confirmed === saveOf(route).key;
      this.confirmed = null;
      if (confirmed) {
        this.pending = null;
        this.load(route);
        return;
      }
      // Its load put off asking for the avionics' own question, see
      // prepareLoad: asked, as the load would have, wherever the
      // aircraft is now, not decided again; away from its start, LOAD
      // doesn't set up the cockpit, as there.
      if (this.askNext === route.id) {
        if (!atStart(route)) {
          this.setupFor = null;
          this.setup.forget(route);
        }
        this.askOrDefer(
          route,
          "asked about, the " + this.avionics.name + "'s question closed",
          true,
        );
        return;
      }
      this.askNext = null;
      this.dropSetup();
      // Its ask after a takeoff from a stand on blocks failed, see
      // decideLifted: asked again, not taken as saved before the flight.
      // Only as failed asks again, see again, not as offered anew after
      // a question closed without an answer, e.g. in a turnaround.
      const key = saveOf(route).key;
      const liftRetry = this.liftRetry === key && this.retried === key;
      this.liftRetry = null;
      if (liftRetry) {
        this.askOrDefer(
          route,
          "asked about again, it starts where the aircraft took off after a stand on blocks",
          true,
        );
        return;
      }
      // Answered with KEEP, asked about again, e.g. at its start, see
      // armAtStart, as that ask failed, see again: asked again, not
      // loaded by itself over the pilot's answer. At its start, LOAD sets
      // up the cockpit, as there.
      if (this.declined === key) {
        if (positionKnown() && atStart(route)) {
          this.setupFor = route.id;
        }
        this.askOrDefer(
          route,
          "asked about again, answered with KEEP before",
          true,
        );
        return;
      }

      if (!positionKnown()) {
        // E.g. as the flight is still being placed.
        this.decided(route, "not offered yet, no position");
        this.waiting = { first, forStart: false };
        return;
      }

      if (atStart(route)) {
        this.decided(route, "loaded by itself, at its start");
        this.loadAtStart(route);
        return;
      }

      // By its airports' name if found in time, else its file's: see
      // NAME_MS. Found later, it is the route's name from then on.
      await within(this.lookUpName(route), NAME_MS).catch(() => {});
      // Not once the flight was left meanwhile.
      if (this.flight !== flight) {
        return;
      }
      const name = this.nameOf(route);
      if (savedBefore(route, this.startedAt, first)) {
        // Saved again, even unchanged, it is offered: see isNew.
        this.failedSave = saveOf(route);
        // A retry of a load at the start, the aircraft gone from it since:
        // said, as the MFD said it tries again, after "not loaded".
        if (this.retried === saveOf(route).key) {
          message(name + ": you left its start, save it again", true);
          return;
        }
        // Saved before this flight: likely one for another day. At the
        // flight's start on the ground, no route for it: the airport
        // where the aircraft stands sets up instead.
        this.decided(route, "saved before the flight, not offered");
        this.waiting = { first, forStart: true };
        const nm = nmText(distanceFromStart(route));
        if (
          route.id === this.firstRoute &&
          startsElsewhere(route, this.startedAt, first, this.seen)
        ) {
          this.noRoute(route, flight);
          return;
        }
        // Two texts, as one with what to do doesn't fit the MFD's line.
        message(name + " not loaded: saved before flight, " + nm + " NM away");
        message(saveAgainText(name));
        return;
      }

      this.askOrDefer(route, "asked about");
    }

    /**
     * Asks about route, see ask, why logged first, if any, unless the
     * avionics' own question is open, the G1000's, see dialogBusy, or
     * that of the G3000 or the G3X Touch in the dialog ours opens in,
     * which throws busy, also for a while where it fails to open
     * otherwise, see dialogAsker: then offered again with the next
     * answer, as a route not asked about yet, see isNew, or, forLoad, as
     * its load would have asked, asked then, see offer. No retry is used
     * up, see failed, as nothing failed.
     * @param {ServerRoute} route
     * @param {string} [why]
     * @param {boolean} [forLoad]
     */
    askOrDefer(route, why, forLoad) {
      if (this.dialogBusy()) {
        this.defer(route, forLoad);
        return;
      }
      // Logged once asked, or failed: not where it is put off.
      /** @type {unknown} */
      let failed = null;
      try {
        this.ask(route);
      } catch (e) {
        if (e && /** @type {any} */ (e).busy) {
          this.defer(route, forLoad, /** @type {any} */ (e).why);
          return;
        }
        failed = e;
      }
      this.deferred = null;
      this.askNext = null;
      if (why) {
        this.decided(route, why);
      }
      if (failed) {
        throw failed;
      }
    }

    /**
     * Puts off asking about route while the avionics ask a question of
     * their own, see askOrDefer, logged once, with why, the error of a
     * dialog that failed to open otherwise, if any.
     * @param {ServerRoute} route
     * @param {boolean} [forLoad]
     * @param {string} [why]
     */
    defer(route, forLoad, why) {
      if (this.deferred !== route.id) {
        this.deferred = route.id;
        this.decided(
          route,
          why
            ? "not asked yet, the " +
                this.avionics.name +
                "'s dialog didn't open (" +
                why +
                "), tried again"
            : "not asked yet, the " + this.avionics.name + " asks a question",
        );
      }
      this.askNext = forLoad ? route.id : null;
      this.lastId = null;
    }

    /**
     * Whether the G1000's MessageDialog is open with a question of its
     * own, which ours would replace, as it has one dialog for all its
     * questions: see ask. Told by the dialog's input, which is ours,
     * dialogInput, while it asks our question: the G1000 drops our
     * handlers as it asks its own, and a load at the start leaves ours
     * open, so neither pending nor our handlers tell. Not one of ours
     * still open, which asks anew; nor a view service that doesn't tell,
     * as of an older G1000. Only the G1000 binds one: the G3000 and the
     * G3X Touch ask in a dialog of their own, see dialogAsker.
     */
    dialogBusy() {
      const views = this.binder.viewService;
      const key = views && views.activeViewKey;
      const active = views && views.activeView;
      if (
        !key ||
        typeof key.get !== "function" ||
        key.get() !== G1000_DIALOG ||
        !active ||
        typeof active.get !== "function"
      ) {
        return false;
      }
      const dialog = active.get();
      const input = dialog && dialog.inputData;
      return (
        !!input &&
        typeof input.get === "function" &&
        input.get() !== this.dialogInput
      );
    }

    /**
     * Closes the G1000's dialog where it still asks our question, as
     * its flight is left, see leaveFlight, also one a load at the start
     * left open: its LOAD would load nothing then, as the question was
     * of the flight before. Told by the dialog's input, which is ours,
     * dialogInput, while it asks our question. Not the G1000's own
     * question, nor with a view service that doesn't tell, see
     * dialogBusy. The G3000's and the G3X Touch's close only at a
     * power-on of theirs, not with the flight: closed by their asker,
     * see dialogAsker, the GTC's only where shown.
     */
    closeDialog() {
      if (this.avionics.ask) {
        try {
          if (this.avionics.ask.close() > 0) {
            console.log(
              "[SkyDemonConnect] the question of the flight before closed",
            );
          }
        } catch (e) {
          console.error(
            "[SkyDemonConnect] the question of the flight before not closed: " +
              errorText(e),
          );
        }
        return;
      }
      const views = this.binder.viewService;
      const key = views && views.activeViewKey;
      const active = views && views.activeView;
      if (
        !this.dialogInput ||
        !views ||
        typeof views.closeActiveView !== "function" ||
        !key ||
        typeof key.get !== "function" ||
        key.get() !== G1000_DIALOG ||
        !active ||
        typeof active.get !== "function"
      ) {
        return;
      }
      const dialog = active.get();
      const input = dialog && dialog.inputData;
      if (
        !input ||
        typeof input.get !== "function" ||
        input.get() !== this.dialogInput
      ) {
        return;
      }
      try {
        views.closeActiveView();
        console.log(
          "[SkyDemonConnect] the question of the flight before closed",
        );
      } catch (e) {
        console.error(
          "[SkyDemonConnect] the question of the flight before not closed: " +
            errorText(e),
        );
      }
    }

    /**
     * Asks about route again, and returns whether it did, where the G1000
     * took its dialog for a question of its own: that drops our handlers,
     * so that neither the answer nor the dialog's closing came, and
     * pending still has route, see ask. Not while the G1000's question is
     * open, see dialogBusy, nor once a newer route came or ours was
     * answered or closed, which ends pending. The dialog tells by its
     * input, which is ours while it asks our question; one that doesn't
     * tell, as of an older G1000, asks nothing again.
     * @param {ServerRoute} route
     */
    askAgain(route) {
      const input = this.dialog && this.dialog.inputData;
      if (
        !this.pending ||
        this.pending.id !== route.id ||
        !input ||
        typeof input.get !== "function" ||
        input.get() === this.dialogInput ||
        this.dialogBusy()
      ) {
        return false;
      }
      this.decided(route, "asked again, as the G1000 asked a question");
      this.ask(route);
      return true;
    }

    /**
     * Loads route by itself, the aircraft at its start.
     * @param {ServerRoute} route
     */
    loadAtStart(route) {
      // A dialog still open for an older route then loads nothing. Not
      // waited for: the G1000 keeps asking meanwhile, which tells the EFB
      // app that it loads the routes.
      this.pending = null;
      this.setupFor = route.id;
      this.load(route, true);
    }

    /**
     * Takes the route last offered again, with each answer that still
     * has it, while it waits, see offer: offered once the sim has the
     * aircraft's position; one saved before the flight, whose distance
     * the MFD said once, loaded by itself once the aircraft is on the
     * ground at its start, unless it has flown since, which ends the
     * wait.
     * @param {ServerRoute} route
     */
    async recheck(route) {
      const w = this.waiting;
      if (!w || !positionKnown()) {
        return;
      }
      if (!w.forStart) {
        await this.offer(route, w.first);
      } else if (this.seen.flew) {
        // It would load as the aircraft lands at its start.
        this.waiting = null;
        this.decided(
          route,
          "not loaded by itself at its start, as flown since",
        );
      } else if (atStart(route)) {
        this.waiting = null;
        this.elsewhere = null;
        this.decided(route, "loaded by itself, at its start now");
        // As loaded at its start at first: saved again unchanged, it
        // isn't loaded again.
        this.failedSave = null;
        this.loadAtStart(route);
      }
    }

    /**
     * Asks whether to load route, which replaces the active flight plan.
     * @param {ServerRoute} route
     */
    ask(route) {
      // Each route asks anew, also with a dialog open: it then names the
      // newest, and the G1000 may have taken the dialog for a question
      // of its own meanwhile, which drops our handlers. Only the latest
      // dialog's answer counts.
      this.pending = route;
      const seq = ++this.asked;
      if (this.avionics.ask) {
        this.askIn(route, seq);
        return;
      }

      const views = this.binder.viewService;
      if (!views) {
        this.pending = null;
        message(this.nameOf(route) + " not loaded (no dialog)", true);
        return;
      }

      // Kept, to tell our question from the G1000's: see dialogBusy.
      this.dialogInput = {
        inputString:
          "Load the SkyDemon route " +
          escapeHtml(this.nameOf(route)) +
          "?<br>It replaces the active flight plan.",
        hasRejectButton: true,
        confirmButtonText: "LOAD",
        rejectButtonText: "KEEP",
      };
      let dialog;
      try {
        dialog = views.open(G1000_DIALOG, true).setInput(this.dialogInput);
      } catch (e) {
        // Not asked: nothing pending, as no answer comes.
        if (this.asked === seq) {
          this.pending = null;
        }
        throw e;
      }
      this.dialog = dialog;
      // The G1000 has one MessageDialog for all its questions: the handlers
      // go with the first answer, or when it is closed with CLR, which
      // answers nothing, so that they never answer another question. Its
      // open and setInput drop them too, for a dialog opened anew.
      const onClose = dialog.onClose;
      // Closing may come before the answer: the answer still counts.
      const closed = () => setTimeout(done, 0);
      let answered = false;
      // The subscriptions end the handlers: v2's SubEvent has no off.
      /** @type {{ destroy?: () => void } | null} */
      let acceptSub = null;
      /** @type {{ destroy?: () => void } | null} */
      let closeSub = null;
      const done = () => {
        if (answered) {
          return;
        }
        answered = true;
        for (const sub of [acceptSub, closeSub]) {
          if (sub && typeof sub.destroy === "function") {
            sub.destroy();
          }
        }
        if (this.asked === seq) {
          this.pending = null;
        }
      };
      const onAccept = (sender, accept) => {
        const latest = this.asked === seq ? this.pending : null;
        done();
        if (latest) {
          this.answered(latest, !!accept);
        }
      };
      acceptSub = dialog.onAccept.on(onAccept);
      if (onClose && typeof onClose.on === "function") {
        closeSub = onClose.on(closed);
      } else {
        setTimeout(done, DIALOG_MS);
      }
    }

    /**
     * ask for the G3000 and the G3X Touch, as the dialog seq: their
     * dialog's request ends with an answer, also when it is closed, and
     * a newer question in it ends the one before, see dialogAsker. One
     * that fails to open throws, as the G1000's does; one whose request
     * fails later fails the route as pollOnce does, unless asked again
     * since: saved again, even unchanged, it is offered anew.
     * @param {ServerRoute} route
     */
    askIn(route, seq) {
      // Asked only of avionics that ask so: see offer.
      const ask =
        /** @type {(text: string, what: string) => Promise<boolean>} */ (
          this.avionics.ask
        );
      let answer;
      try {
        // Of the route as saved: saved again, its dialog is tried anew,
        // see dialogAsker.
        answer = ask(
          "Load the SkyDemon route " +
            this.nameOf(route) +
            "?\nIt replaces the active flight plan.",
          saveOf(route).key,
        );
      } catch (e) {
        // Not asked: nothing pending, as no answer comes.
        if (this.asked === seq) {
          this.pending = null;
        }
        throw e;
      }
      const done = () => {
        const latest = this.asked === seq ? this.pending : null;
        if (this.asked === seq) {
          this.pending = null;
        }
        return latest;
      };
      answer.then(
        (accept) => {
          const latest = done();
          if (latest) {
            this.answered(latest, !!accept);
          }
        },
        (e) => {
          const latest = done();
          console.error("[SkyDemonConnect] no answer: " + errorText(e));
          if (latest) {
            this.notOffered(latest, e);
          }
        },
      );
    }

    /**
     * Takes the pilot's answer to the question about route, the latest
     * asked: LOAD, accept, loads it; KEEP notes it as declined, see
     * declined, so that a turnaround doesn't load it by itself. Either
     * notes it as dealt with, see dealt, and ends a retry of the ask
     * after a takeoff from a stand on blocks, see liftRetry.
     * @param {ServerRoute} route
     * @param {boolean} accept
     */
    answered(route, accept) {
      const key = saveOf(route).key;
      this.liftRetry = null;
      this.dealt = { key, landing: this.blocks.landings };
      if (accept) {
        if (this.declined === key) {
          this.declined = null;
        }
        this.load(route);
        return;
      }
      this.declined = key;
    }
