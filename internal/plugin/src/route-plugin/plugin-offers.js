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
      this.listenPower();
      // Also while SkyDemonConnect doesn't answer: a route waiting for its
      // start isn't loaded once it answers again after a landing there.
      // The block times are looked at by a timer of their own, see
      // watchBlocks.
      this.seen = flightSeen(this.seen);
      this.forgetPlace(this.setupFlew());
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
      this.because(answer.reason);
      const route = answer.route;
      this.followSetup(answer);
      if (route) {
        this.noteRoute(route);
      }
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
        this.chosen = null;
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
            await this.decideMoved(route, flight, restarted);
          }
          this.loadWanted(answer.wanted, route);
          await this.takeNewest(route);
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
      // starts here, as at a start, see turnaroundRearm, or the pilot had
      // it loaded, see chose; where none does, the airport where the
      // aircraft stands sets up.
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
      this.airportAgain(route, answer.reason, flight);
      this.setUpWanted(answer, flight);
      this.setNextCall(route, answer.reason, flight);
      return POLL_MS;
    }

    /**
     * Sets up the airport where the aircraft stands, asked again: where the
     * sim didn't answer the search for it, or its set-up went as SkyDemon
     * routes were off, or waited for the next flight, while still no route
     * counts at the stand, see CockpitSetup.airportRetry, also as the
     * pilot keeps out route, the newest, that does, see leftOut. Where one
     * counted there as the turnaround was decided, e.g. saved while taxiing
     * in, and is only then left out, or a newer one from elsewhere takes
     * its place: the airport's set-up waits from then on, but not after a
     * move since, a start as any. reason is SkyDemonConnect's for no route.
     * @param {ServerRoute | null} route
     * @param {string} reason
     * @param {number} flight
     */
    airportAgain(route, reason, flight) {
      const s = this.setup;
      if (
        route &&
        s.landing > 0 &&
        s.movedFor !== s.landing &&
        !s.turnaroundDue() &&
        this.elsewhere !== route.id &&
        (!nearStart(route) || this.leftOut(route))
      ) {
        this.setUpAirport(
          flight,
          nearStart(route)
            ? "the avionics don't have your newest route"
            : "your newest route starts " + startNm(route) + " NM away",
        );
      }
      const retry = s.airportRetry();
      const none = route
        ? this.elsewhere === route.id ||
          (s.landing > 0 &&
            (nearStart(route) ? this.leftOut(route) : s.held || !!retry))
        : noneKind(reason) === "none";
      if (retry && none) {
        this.setUpAirport(flight, retry);
      }
      // One does: said no longer to wait for it, also while the avionics
      // ask about it.
      if (route && !none && !s.flewFrom(route)) {
        s.dropNext();
      }
    }

    /**
     * Takes route, the newest, as an answer brings it: loads it again
     * where the avionics emptied it, see refill, offers it if new, see
     * isNew, else asks about it again or takes it again while it waits,
     * see askAgain and recheck.
     * @param {ServerRoute} route
     */
    async takeNewest(route) {
      this.refill(route);
      if (this.isNew(route)) {
        this.lastId = route.id;
        await this.offer(route);
      } else if (!this.askAgain(route)) {
        await this.recheck(route);
      }
    }

    /**
     * Has the cockpit set-up follow answer: its switches, and, while it
     * waits, the route or why there is none, see CockpitSetup.keep;
     * another route takes the place of the one waiting as it is offered,
     * see dropSetup.
     * @param {ReturnType<typeof routeOf>} answer
     */
    followSetup({ route, reason, setup, loads, refuel, next, bug }) {
      this.setup.on = setup;
      this.setup.loadsOn = loads;
      this.setup.refuelOn = refuel;
      this.setup.next.on = next;
      this.setup.bug.on = bug && noneKind(reason) !== "off";
      this.setup.refreshWaiting(route);
      if (!route || route.id === this.lastId) {
        this.setup.keep(route, reason);
      }
    }

    /**
     * Notes route, the newest, as an answer brings it: its names, see
     * keptNames, and the flight's first, see firstRoute. The pilot's KEEP
     * of it, see declined, still holds as it is saved again as the same
     * route, e.g. with other fuel, which asks nothing anew, see isNew;
     * not as the pilot picks it again, nor as it is saved again after
     * another, which loads by itself at its start: forgotten then, as from
     * the next answer on it would hold for that save too. The same save
     * back, as the other's file is deleted, is still the one kept out.
     * @param {ServerRoute} route
     */
    noteRoute(route) {
      this.keptNames(route);
      if (this.firstRoute === null) {
        this.firstRoute = route.id;
      }
      const d = this.declined;
      if (!d || d.id !== route.id) {
        return;
      }
      const save = saveOf(route);
      if (this.lastId === route.id) {
        const picked = !!route.picked && this.pickSeen !== save.key;
        this.declined = picked ? null : save;
      } else if (d.key !== save.key) {
        this.declined = null;
      }
    }

    /**
     * Forgets where which route counts was decided, see decidedPos, once
     * the aircraft has flown, as flew tells, see setupFlew: the next
     * decision is the turnaround's. With each poll, also while
     * SkyDemonConnect doesn't answer, else its first answer after a
     * turnaround elsewhere would tell of a move, as the EFB app does.
     * @param {SetupFlew} flew
     */
    forgetPlace(flew) {
      if (flew !== false) {
        this.decidedPos = null;
      }
      // Nor is a move before still decided, in the air.
      if (flew === true) {
        this.movePending = false;
        this.moveRestarted = false;
      }
    }

    /**
     * Whether the aircraft moved on the ground since which route counts
     * was decided, see decidedPos, without having flown since, see
     * setupFlew, as flew tells: farther than NEAR_START_M, far beyond any
     * taxi, e.g. as MSFS put it at another airport within the flight.
     * Never in the air.
     * @param {SetupFlew} flew
     */
    movedOnGround(flew) {
      this.forgetPlace(flew);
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
     * which offers it anew, see isNew. One that counts at its start is
     * set up there, as in a turnaround, where the set-up restarted, see
     * CockpitSetup.moved and armAtStart; one that doesn't, see noRoute.
     * @param {ServerRoute} route
     * @param {number} flight
     * @param {boolean} restarted
     */
    async decideMoved(route, flight, restarted) {
      if (!nearStart(route)) {
        this.waiting = null;
        // Not offered as new either, also one that came, or was picked,
        // with this answer, see isNew: saved again, it is. It takes the
        // place of the one before all the same, see dropSetup.
        if (this.lastId !== route.id) {
          this.dropSetup();
        }
        this.lastId = route.id;
        if (route.picked) {
          this.pickSeen = saveOf(route).key;
        }
        this.noRoute(route, flight);
        return;
      }
      this.elsewhere = null;
      if (restarted && atStart(route) && this.lastId === route.id) {
        this.waiting = null;
        this.failedSave = null;
        await this.armAtStart(route, flight, "at its start after the move");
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
     * route saved in flight: offered as new. So does one the pilot had
     * loaded at the stand, see chose. Never a set-up, as it is in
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
      const counts = near || saved || (!!route && this.chose(route.id));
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
      if (!near || this.holdsRoute(route) || this.dealtAtStand(route)) {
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
     * Whether the pilot had the route of ID id loaded, with LOAD or a tap
     * in the EFB app, since the last landing, not before a move on the
     * ground, see chosen: then it counts wherever it starts, also as the
     * turnaround is decided after that, see noRoute. The EFB app follows
     * it, see toldQuery.
     * @param {string} id
     */
    chose(id) {
      const c = this.chosen;
      return !!c && c.id === id && c.landing === this.blocks.landings;
    }

    /**
     * Whether route, the newest, is left out of the avionics, so that it
     * sets nothing up: answered with KEEP, its question closed, or of too
     * many points, see tells; not while it is asked about again.
     * @param {ServerRoute} route
     */
    leftOut(route) {
      const told = this.routeTold;
      return (
        !!told &&
        told.id === route.id &&
        !(this.pending && this.pending.id === route.id) &&
        ["kept", "closed", "tooMany"].includes(told.state)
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
     * aircraft is, which may be near the route's start by then. One the
     * pilot had loaded counts, see chose, and the airport sets up all the
     * same. The route flown to the turnaround, see CockpitSetup.legRoute,
     * at its end, is said to be that: no fault.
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
      if (this.chose(route.id)) {
        this.elsewhere = null;
        this.airportBefore(route, flight);
        return;
      }
      this.elsewhere = route.id;
      this.askFailed = null;
      // Saved again, even unchanged, it is offered anew, see isNew. One
      // whose load failed for good stays so, for the EFB app to send,
      // see pollUrl.
      const failed = this.failedSave;
      if (!failed || failed.key !== saveOf(route).key) {
        this.failedSave = saveOf(route);
      }
      // Should it count again, but not load by itself, see countAtStart.
      const told = this.routeTold;
      if (!told || told.id !== route.id || told.state === "unasked") {
        this.tellsNotLoaded(route, "old");
      }
      const nm = startNm(route, from);
      const flown =
        !from &&
        this.setup.turnedAt > 0 &&
        this.setup.legRoute === route.id &&
        flownToEnd(route);
      message(
        flown
          ? this.nameOf(route) + " flown. Next: save a route in SkyDemon"
          : "No route for this flight: " +
              this.nameOf(route) +
              (from
                ? ", " + nm + " NM from takeoff"
                : " starts " + nm + " NM away"),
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
      // What it did before a landing is of the flight before, see dropSetup.
      if (this.setup.startedOver(this.blocks)) {
        this.setupDone = "";
        this.fuelLine = "";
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
      if (this.elsewhere === route.id || this.leavesSetup(route, flight)) {
        return;
      }
      this.sayArrival(
        this.setup.arrive(
          route,
          this.blocks,
          () => this.flight === flight && inFlight(),
        ),
      );
    }

    /**
     * Whether what the set-up does in the flight of that number, but at its
     * start, isn't this plugin's now, see presetArrival.
     * @param {ServerRoute | null} route
     * @param {number} flight
     */
    leavesSetup(route, flight) {
      const failed = this.failedSave;
      return (
        this.flight !== flight ||
        this.liftPending ||
        (!!route && !!failed && failed.loadFailed && failed.id === route.id)
      );
    }

    /**
     * Puts the frequency called next on COM1's standby, see NextCall.tick, and
     * the next VOR of the avionics' flight plan on NAV1's, see NextVor.tick,
     * and says so, by route, the newest, where it counts, else without one: not
     * while the answer, by its reason, tells of none yet, nor with SkyDemon
     * routes off, see noneKind. As presetArrival, never both this plugin and
     * the EFB app: so is the heading bug at takeoff's, see HeadingBug.mine. Not
     * waited for.
     * @param {ServerRoute | null} route
     * @param {string} reason
     * @param {number} flight
     */
    setNextCall(route, reason, flight) {
      const mine =
        !this.leavesSetup(route, flight) &&
        (!!route || noneKind(reason) === "none");
      this.setup.bug.mine = mine;
      if (!mine) {
        return;
      }
      const current = () => this.flight === flight && inFlight();
      this.sayNextCall(
        this.setup.next.tick(
          route && this.elsewhere !== route.id ? route : null,
          this.blocks,
          current,
        ),
      );
      this.sayNextCall(this.setup.nextVor.tick(current));
    }

    /**
     * Sets up route, the newest, in a turnaround, though it came before
     * it, see CockpitSetup.rearms and armAtStart. Not while it is being
     * loaded at its start, which sets up itself, nor while its question is
     * open or put off, but one answered with KEEP or closed is asked about
     * again; nor one whose load failed for good, which the EFB app sends,
     * but one that only couldn't be asked about, e.g. in flight, see
     * notOffered, loads by itself where nothing is to be asked: not over
     * another's plan, also the EFB app's by a tap on Send, see foreignPlan.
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
      const gaveUp = !!failed && !!failed.loadFailed && failed.id === route.id;
      const busy =
        (this.setupFor === route.id &&
          (this.loading > 0 ||
            (!loaded && (!!this.pending || this.askNext === route.id)))) ||
        (gaveUp && !failed.cantAsk);
      const held = this.holdsRoute(route);
      if (!this.setup.rearms(this.blocks, route, busy, held)) {
        return;
      }
      if (gaveUp) {
        const fms = this.fms();
        if (!fms || this.foreignPlan(fms, route)) {
          return;
        }
        this.failedSave = null;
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
      if (kept && this.holdsRoute(route)) {
        this.decided(route, "set up " + where + ", as loaded before");
        this.setupFor = route.id;
        this.setupDone = "";
        this.fuelLine = "";
        this.setUp(route, kept.plan, flight);
        return;
      }
      this.lastId = route.id;
      // Offered anew, not as its ask is tried again, see offer.
      this.askTaken();
      if (this.keptPlan(route)) {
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
      await this.offer(route);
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
     * Whether the pilot last answered the question about route, as saved,
     * with KEEP, see declined: it is asked about again, not loaded by
     * itself.
     * @param {ServerRoute} route
     */
    keptPlan(route) {
      return !!this.declined && this.declined.key === saveOf(route).key;
    }

    /**
     * Has the ask that failed, see askFailed, not be tried again, as its
     * route, or another, is asked about or loaded now.
     */
    askTaken() {
      if (this.askFailed) {
        this.askFailed.at = Infinity;
      }
    }

    /**
     * Forgets the cockpit set-up of the route before, as another is
     * offered, see offer: only one loaded by itself at its start sets up
     * the cockpit, see loadAtStart, and a route before it waiting for the
     * avionics' power doesn't any more, nor one forgotten that would wait
     * again, see CockpitSetup.keep. After a landing, with nothing set
     * up since, see CockpitSetup.flown, what the set-up did is of the
     * route before: it says anew what it does for this one. With airport,
     * the airport's set-up alone still waiting waits on, see offer and
     * loadWanted.
     * @param {boolean} [airport]
     */
    dropSetup(airport) {
      this.setupFor = null;
      if (this.setup.parked) {
        this.setup.parked = null;
        // That it was forgotten tells of the route before too.
        if (!this.setup.done) {
          this.setup.state = "";
        }
      }
      const w = this.setup.waiting;
      if (!airport || !w || !airportOnly(w.route)) {
        this.setup.forget();
      }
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
     * Whether route is the one loaded last, and the FMS's flight plan
     * still it, see holdsLoaded.
     * @param {ServerRoute} route
     */
    holdsRoute(route) {
      return (
        !!this.loaded &&
        this.loaded.route.id === route.id &&
        !!this.loadedPlan &&
        this.loadedPlan.id === route.id &&
        this.holdsLoaded()
      );
    }

    /**
     * Says that route wasn't offered, as the avionics or MSFS failed with
     * e, not SkyDemonConnect, and offers it again, see askFailed: with
     * the next answer, then every ASK_RETRY_MS, said on the MFD only the
     * first time. A failure to ask is none to load: the route isn't told
     * as failed, see pollUrl, for which the EFB app may send it, also
     * over the pilot's KEEP. But for avionics with no dialog the plugin
     * knows, see dialogAsker, which can't ask at all: told as failed at
     * once, for the EFB app to send with a tap, until a turnaround where
     * it needn't be asked about, see turnaroundRearm, or the avionics
     * emptied their flight plan, see refill. Either way the EFB app's page
     * tells it, see tellsNotLoaded.
     * @param {ServerRoute} route
     */
    notOffered(route, e) {
      const why = pilotText(
        e,
        this.avionics.name + " error",
        "MSFS didn't answer",
      );
      const text = this.nameOf(route) + " not offered (" + why + ")";
      if (this.lastId !== null && this.lastId !== route.id) {
        message(text, true);
        return;
      }
      this.lastId = route.id;
      // Offered again, it sets up as offered then, see offer.
      this.setupFor = null;
      this.setup.forget(route);
      this.tellsNotLoaded(route, "unasked", text);
      const save = saveOf(route);
      if (e && e.noDialog) {
        // Nor does it wait for its start, see askOrDefer: the EFB app's
        // to send by now, it isn't loaded there too.
        this.waiting = null;
        this.failedSave = Object.assign(save, {
          loadFailed: true,
          cantAsk: true,
          why,
        });
        message(
          this.nameOf(route) + " not offered: tap Send to avionics in the EFB",
          true,
        );
        return;
      }
      const before = this.askFailed;
      if (before && before.key === save.key) {
        this.askFailed = Object.assign(save, {
          at: Date.now() + ASK_RETRY_MS,
        });
        console.error("[SkyDemonConnect] " + text + ", again");
        return;
      }
      this.askFailed = Object.assign(save, { at: 0 });
      message(text + ", trying again", true);
    }

    /**
     * What pollOnce asks: this.url, with the route whose load failed for
     * good, see failed, and why, until it is saved anew or a newer one
     * comes, so that SkyDemonConnect lets the EFB app send that one
     * meanwhile. Not one only not offered, e.g. saved before the flight,
     * nor one with too many points, which goes as such, for the log
     * alone. With the route held, lastId, so that SkyDemonConnect
     * started in flight hands it out, not the one selected there. With
     * what became of the route, see toldQuery, and what the cockpit
     * set-up did in this flight, with its number, that of the fuel and
     * payload it was to load, see notePlan, or loaded before the avionics
     * had power, see CockpitSetup.earlyPlan, and what it is yet to do, see
     * CockpitSetup.pending, else what it does, e.g. that it waits for
     * the avionics' power, or why it didn't set up, which SkyDemonConnect
     * logs and hands on to the EFB app's page while the plugin asks, and
     * the departure's frequencies in the sim, see CockpitSetup.freqs, the
     * heading bug at takeoff or on final, see HeadingBug, and notes, what
     * it logged of how it set the cockpit, see setupNote, for the log. plan
     * is what the avionics fly where that is no longer the route as loaded,
     * and procedures the SID, the STAR and the limits in it, for the EFB
     * app's pilot log and its page Plan, and the approach loaded, for its
     * page Flight, see AvionicsPlan.
     * @param {string[]} [notes]
     */
    pollUrl(notes) {
      const failed = this.failedSave;
      const state = this.setupDone ? this.setup.pending() : this.setup.state;
      const plan = this.avionicsPlan.text(
        this.fms(),
        () => this.loading > 0,
        this.busy,
      );
      const procedures = this.avionicsPlan.proceduresTold();
      const loads =
        this.setup.earlyPlan() || (this.setupDone ? this.setupPlan : 0);
      return (
        this.url +
        (failed && failed.loadFailed
          ? "&failed=" +
            queryValue(failed.id) +
            (failed.why ? "&failedWhy=" + queryValue(failed.why) : "")
          : "") +
        (failed && failed.tooMany ? "&tooMany=" + queryValue(failed.id) : "") +
        (this.lastId ? "&holds=" + queryValue(this.lastId) : "") +
        this.toldQuery() +
        (this.setupDone ? "&setup=" + queryValue(this.setupDone) : "") +
        (this.setupDone ? "&setupRun=" + this.setupRun : "") +
        (loads ? "&setupPlan=" + loads : "") +
        (state ? "&setupState=" + queryValue(state) : "") +
        (this.setup.freqs ? "&freqs=" + queryValue(this.setup.freqs) : "") +
        (this.setup.bug.line
          ? "&bugSet=" + queryValue(this.setup.bug.line)
          : "") +
        (plan ? "&plan=" + queryValue(plan) : "") +
        (procedures ? "&procedures=" + queryValue(procedures) : "") +
        notesQuery(notes || [])
      );
    }

    /**
     * Notes what became of route for the EFB app's page and the tray, see
     * toldQuery: state, one of routeserver.RouteStates, and what the MFD
     * said of it, text, without what to do. Not of one replaced by a
     * newer one meanwhile, as in failed.
     * @param {ServerRoute} route
     * @param {string} state
     * @param {string} [text]
     */
    tells(route, state, text = "") {
      if (this.lastId === null || this.lastId === route.id) {
        this.routeTold = { id: route.id, state, text };
      }
    }

    /**
     * Tells of route, not loaded now, as state says why, "old", "kept",
     * "closed" or "unasked", with text, see tells: that it is loaded, with what was
     * said of it then, where the FMS still holds it, e.g. one to be loaded
     * again for points not found as the aircraft left its start, or saved
     * again since and answered with KEEP.
     * @param {ServerRoute} route
     * @param {string} state
     * @param {string} [text]
     */
    tellsNotLoaded(route, state, text) {
      if (this.loaded && this.holdsRoute(route)) {
        this.tells(route, "loaded", this.loaded.text);
      } else {
        this.tells(route, state, text);
      }
    }

    /**
     * What pollUrl tells of the route: that it is asked about, while the
     * question is open, or waits for the G1000's own, which took our
     * dialog, see askAgain, else that it is no route for this flight, see
     * elsewhere, else what became of it, see tells, with its ID, so that
     * SkyDemonConnect takes it of that route only, and whether the pilot
     * had it loaded, see chose, not before a move this request's answer
     * decides: "" for nothing, e.g. while it is being loaded. A question
     * left open for an older route, also as the newest is put off, see
     * defer, isn't told.
     */
    toldQuery() {
      const p = this.pending;
      let told = this.routeTold;
      if (p && this.lastId === p.id) {
        told = { id: p.id, state: "asked", text: "" };
        if (this.dialogBusy()) {
          told = { id: p.id, state: "busy", text: "" };
        }
      } else if (this.elsewhere !== null) {
        told = { id: this.elsewhere, state: "none", text: "" };
      }
      return told
        ? "&routeState=" +
            queryValue(told.state) +
            "&routeOf=" +
            queryValue(told.id) +
            (told.text
              ? "&routeText=" + queryValue(told.text.slice(0, ROUTE_TEXT_MAX))
              : "") +
            (this.chose(told.id) && !this.movedOnGround(this.setupFlew())
              ? "&routeChosen=1"
              : "")
        : "";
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
     * asked about, one that failed again, saved anew since, one whose ask
     * failed, once due again, see notOffered, or saved anew, or one the
     * pilot picked again since, see routeserver.Server.PickRoute, however
     * it was answered before. Saved anew is saved later: SkyDemonConnect
     * started again forgets a pick, and hands out the same route with its
     * file's older time.
     * @param {ServerRoute} route
     */
    isNew(route) {
      const save = saveOf(route);
      const failed = this.failedSave;
      const unasked = this.askFailed;
      const picked = !!route.picked && this.pickSeen !== save.key;
      if (picked) {
        this.pickSeen = save.key;
      }
      if (
        route.id !== this.lastId ||
        picked ||
        (failed && failed.id === route.id && failed.savedAt < save.savedAt) ||
        (unasked &&
          unasked.at !== Infinity &&
          (unasked.at <= Date.now() || unasked.key !== save.key))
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
    async offer(route) {
      const flight = this.flight;
      this.waiting = null;
      this.elsewhere = null;
      this.routeTold = null;
      // Offered, e.g. saved again within the hold of the text before it:
      // what to do, should it still wait, is stale.
      dropMessage(tapText(this.nameOf(route)));

      // Its ask failed, see notOffered, and is tried again now.
      const key = saveOf(route).key;
      const unasked = this.askFailed;
      const retry = !!unasked && unasked.key === key && unasked.at !== Infinity;
      this.askTaken();

      // LOAD was chosen for it before its load failed: it sets up the
      // cockpit where that load would have.
      const confirmed = this.confirmed;
      this.confirmed = null;
      if (confirmed && confirmed.key === key) {
        this.pending = null;
        if (confirmed.setup && this.setupFlew() === false) {
          this.setupFor = route.id;
        }
        this.load(route, false, confirmed.direct);
        return;
      }
      // Its load put off asking for the avionics' own question, see
      // prepareLoad: asked, as the load would have, wherever the
      // aircraft is now, not decided again; away from its start, LOAD
      // sets up the cockpit only once the aircraft is there, and not in
      // flight, see answered.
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
      // The airport's own set-up still waiting, e.g. for power, waits on:
      // only this route's takes its place, see CockpitSetup.keep.
      this.dropSetup(true);
      // That after a takeoff from a stand on blocks, see decideLifted:
      // asked again, not taken as saved before the flight. Only as tried
      // again, not as offered anew after a question closed without an
      // answer, e.g. in a turnaround. Kept until answered, should it fail
      // once more.
      if (retry && this.liftRetry === key) {
        this.askOrDefer(
          route,
          "asked about again, it starts where the aircraft took off after a stand on blocks",
          true,
        );
        return;
      }
      this.liftRetry = null;
      // Answered with KEEP, asked about again, e.g. at its start, see
      // armAtStart, as that ask failed, see notOffered: asked again, not
      // loaded by itself over the pilot's answer. At its start, LOAD sets
      // up the cockpit, as there.
      if (this.keptPlan(route)) {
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
        this.waiting = { forStart: false };
        return;
      }

      if (this.stillLoaded(route)) {
        return;
      }

      // Picked again, e.g. after another one, still in the avionics:
      // nothing to load or ask, nor any more about the other; but for its
      // retry for points not found, see sayLoaded. What the set-up still
      // waits to do for it, see dropSetup, goes on, at its start or, not
      // flown, on the way there, as one loaded with LOAD, see answered.
      if (
        this.loaded &&
        route.picked &&
        this.retried !== key &&
        this.holdsRoute(route)
      ) {
        this.decided(route, "picked, the flight plan is that already");
        this.pending = null;
        this.closeDialog("the question about another route");
        this.tells(route, "loaded", this.loaded.text);
        if (atStart(route) || this.setupFlew() === false) {
          this.setupFor = route.id;
          this.setUp(route, this.loaded.plan, flight);
        }
        return;
      }

      // Not as its ask is tried again after the aircraft landed at its
      // start: asked, as in flight, until the turnaround.
      if (atStart(route) && retry && this.setupFlew() !== false) {
        this.askOrDefer(route, "asked about again", true);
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
      if (savedBefore(route, this.startedAt)) {
        // Saved again, even unchanged, it is offered: see isNew.
        this.failedSave = saveOf(route);
        this.tellsNotLoaded(route, "old");
        // A retry of a load at the start, the aircraft gone from it since:
        // said, as the MFD said it tries again, after "not loaded". Also
        // one still there, but rolling for takeoff, see atStart.
        if (this.retried === key || retry) {
          message(name + " not loaded: the aircraft moved off first", true);
          message(tapText(name), true);
          return;
        }
        // Saved before this flight: likely one for another day. At the
        // flight's start on the ground, no route for it: the airport
        // where the aircraft stands sets up instead.
        this.decided(route, "saved before the flight, not offered");
        this.waiting = { forStart: true };
        const nm = nmText(distanceFromStart(route));
        if (
          route.id === this.firstRoute &&
          startsElsewhere(route, this.startedAt, this.seen)
        ) {
          this.noRoute(route, flight);
          return;
        }
        // Two texts, as one with what to do doesn't fit the MFD's line.
        message(name + " not loaded: saved before flight, " + nm + " NM away");
        message(tapText(name));
        return;
      }

      this.askOrDefer(route, "asked about");
    }

    /**
     * Whether route, loaded at its start and tried again for the points
     * not found, see sayLoaded, stays as loaded, the aircraft gone from
     * its start before the retry or during its waits, see prepareLoad, or
     * rolling there, see atStart: the flight plan is that, so it isn't
     * asked about, nor said as not loaded, but as then without a retry.
     * Saved again, even unchanged, it is offered: see isNew. The set-up
     * held back for the retry waits for the aircraft slow at the start
     * again, e.g. after a rejected takeoff, see recheck.
     * @param {ServerRoute} route
     */
    stillLoaded(route) {
      const save = saveOf(route);
      if (
        !this.loaded ||
        this.retried !== save.key ||
        atStart(route) ||
        !this.holdsRoute(route)
      ) {
        return false;
      }
      this.setupFor = null;
      if (onGround() && this.setupFlew() === false) {
        this.waiting = { forStart: true, asked: true };
      }
      this.failedSave = save;
      this.tells(route, "loaded", this.loaded.text);
      this.decided(route, "still loaded, not loaded again away from its start");
      message(this.loaded.text, true);
      return true;
    }

    /**
     * Asks about route, see ask, why logged first, if any, unless the
     * avionics' own question is open, the G1000's, see dialogBusy, or
     * that of the G3000 or the G3X Touch in the dialog ours opens in,
     * which throws busy, also for a while where it fails to open
     * otherwise, see dialogAsker: then offered again with the next
     * answer, as a route not asked about yet, see isNew, or, forLoad, as
     * its load would have asked, asked then, see offer. No retry is used
     * up, see failed, as nothing failed. On the ground away from its start,
     * it waits for the aircraft there, see recheck. A retry of its ask
     * that is due is this one, see askFailed.
     * @param {ServerRoute} route
     * @param {string} [why]
     * @param {boolean} [forLoad]
     */
    askOrDefer(route, why, forLoad) {
      this.askTaken();
      if (onGround() && !atStart(route)) {
        this.waiting = { forStart: true, asked: true };
      }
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
      if (!why) {
        this.tells(route, "busy");
      }
      this.askNext = forLoad ? route.id : null;
      this.lastId = null;
    }

    /**
     * Whether the G1000's MessageDialog is open with a question of its
     * own, which ours would replace, as it has one dialog for all its
     * questions: see ask. Told by the dialog's input, which is ours,
     * dialogInput, while it asks our question: the G1000 drops our
     * handlers as it asks its own, and a load at the start may leave ours
     * open, so neither pending nor our handlers tell. Not one of ours
     * still open, which asks anew; nor a view service that doesn't tell,
     * as of an older G1000. Only the G1000 binds one: the G3000 and the
     * G3X Touch ask in a dialog of their own, see dialogAsker.
     */
    dialogBusy() {
      const input = this.dialogShows();
      return input !== undefined && input !== this.dialogInput;
    }

    /**
     * The input of the G1000's MessageDialog where it is the view shown,
     * undefined where it isn't, or the view service doesn't tell.
     */
    dialogShows() {
      const { activeViewKey: key, activeView } = this.binder.viewService || {};
      if (
        !gettable(key) ||
        !gettable(activeView) ||
        key.get() !== G1000_DIALOG
      ) {
        return undefined;
      }
      const dialog = activeView.get();
      return dialog && gettable(dialog.inputData)
        ? dialog.inputData.get()
        : undefined;
    }

    /**
     * Closes the G1000's dialog where it still asks our question, what
     * for the log, as its flight is left, see leaveFlight, or a route
     * loads by itself, see loadAtStart, or is the one the pilot picked,
     * which the avionics hold, see offer: its LOAD would load nothing
     * then. Told by the dialog's input, which is ours, dialogInput, while
     * it asks our question. Not the G1000's own question, nor with a view
     * service that doesn't tell, see dialogBusy. The G3000's and the G3X
     * Touch's close only at a power-on of theirs, not with the flight:
     * closed by their asker, see dialogAsker, the GTC's only where shown.
     * @param {string} what
     */
    closeDialog(what) {
      if (this.avionics.ask) {
        try {
          if (this.avionics.ask.close() > 0) {
            console.log("[SkyDemonConnect] " + what + " closed");
          }
        } catch (e) {
          console.error(
            "[SkyDemonConnect] " + what + " not closed: " + errorText(e),
          );
        }
        return;
      }
      const views = this.binder.viewService;
      if (
        !this.dialogInput ||
        this.dialogShows() !== this.dialogInput ||
        typeof views.closeActiveView !== "function"
      ) {
        return;
      }
      try {
        views.closeActiveView();
        console.log("[SkyDemonConnect] " + what + " closed");
      } catch (e) {
        console.error(
          "[SkyDemonConnect] " + what + " not closed: " + errorText(e),
        );
      }
    }

    /**
     * Asks about route again, and returns whether it did, where the G1000
     * took its dialog for a question of its own: that drops our handlers,
     * so that neither the answer nor the dialog's closing came, and
     * pending still has route, see ask. Not while the G1000's question is
     * open, see dialogBusy, nor once a newer route came or ours was
     * answered or closed, which ends pending, nor at its start by now,
     * where recheck loads it. The dialog tells by its input, which is ours
     * while it asks our question; one that doesn't tell, as of an older
     * G1000, asks nothing again.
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
      const w = this.waiting;
      if (w && w.asked && this.setupFlew() === false && atStart(route)) {
        return false;
      }
      this.decided(route, "asked again, as the G1000 asked a question");
      this.ask(route);
      return true;
    }

    /**
     * Loads route by itself, the aircraft at its start. A question still
     * open, of route or an older one, is closed first, and loads nothing
     * where it can't be, see closeDialog. Nor is it asked about as a retry
     * of its ask falls due, see askFailed.
     * @param {ServerRoute} route
     */
    loadAtStart(route) {
      this.askTaken();
      this.pending = null;
      this.closeDialog("the question still open");
      // Not waited for: the G1000 keeps asking meanwhile, which tells the
      // EFB app that it loads the routes.
      this.setupFor = route.id;
      this.load(route, true);
    }

    /**
     * Takes the route last offered again, with each answer that still
     * has it, while it waits, see offer: offered once the sim has the
     * aircraft's position; one saved before the flight, whose distance
     * the MFD said once, or one asked about elsewhere, see askOrDefer,
     * once the aircraft is on the ground at its start, unless it has
     * flown, as the set-up takes it, see setupFlew, which ends the
     * wait. One saved before the flight, or not answered, loads by itself
     * then, a question still open closed, see loadAtStart, one answered
     * with KEEP is asked about again, see armAtStart.
     * @param {ServerRoute} route
     */
    async recheck(route) {
      const w = this.waiting;
      if (!w || !positionKnown()) {
        return;
      }
      if (!w.forStart) {
        await this.offer(route);
      } else if (this.setupFlew() !== false) {
        // It would load as the aircraft lands at its start.
        this.waiting = null;
        this.decided(
          route,
          "not loaded by itself at its start, as flown since",
        );
      } else if (atStart(route)) {
        this.waiting = null;
        this.elsewhere = null;
        // As loaded at its start at first: saved again unchanged, it
        // isn't loaded again.
        this.failedSave = null;
        await this.armAtStart(route, this.flight, "at its start now");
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
          // Closed without an answer: not loaded anew, as with KEEP.
          if (this.pending) {
            this.tellsNotLoaded(this.pending, "closed");
          }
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
     * a newer question in it ends the one before, see dialogAsker. Closed
     * is KEEP, but where the avionics closed it with their power, see
     * closedByPower. One that fails to open throws, as the G1000's does;
     * one whose request fails later is taken as in pollOnce, see
     * notOffered, unless asked again since: saved again, even unchanged,
     * it is offered anew.
     * @param {ServerRoute} route
     */
    askIn(route, seq) {
      // Asked only of avionics that ask so: see offer.
      const ask =
        /** @type {(text: string, what: string) => Promise<boolean | null>} */ (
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
      if (this.power.on === false || this.avionics.power.starting()) {
        this.unlit = seq;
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
          if (latest && accept === null && this.closedByPower(seq)) {
            this.unanswered(latest);
          } else if (latest) {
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
     * notes it as dealt with, see dealt, and ends a retry of the ask,
     * see askFailed and liftRetry. Asked about away from its start, not
     * flown, see askOrDefer, one loaded sets up once the aircraft is
     * there, as the EFB app's does; at its start by now, KEEP isn't asked
     * about again. One that was no route for this flight, as the question
     * stayed open into a turnaround, see noRoute, counts with LOAD, as
     * with a tap, see loadWanted. As with that, the airport the aircraft
     * stands at sets up first where route starts elsewhere, see
     * airportBefore.
     * @param {ServerRoute} route
     * @param {boolean} accept
     */
    answered(route, accept) {
      const key = saveOf(route).key;
      this.liftRetry = null;
      this.askFailed = null;
      this.dealt = { key, landing: this.blocks.landings };
      this.tapped = null;
      const w = this.waiting;
      const waits = !!w && !!w.asked;
      if (waits && (accept || atStart(route))) {
        this.waiting = null;
      }
      if (accept) {
        this.chosen = { id: route.id, landing: this.blocks.landings };
        const none = this.elsewhere === route.id;
        if (none) {
          this.decided(route, "loaded with LOAD, counts from now on");
          this.elsewhere = null;
        }
        if ((waits || none) && this.setupFlew() === false) {
          this.setupFor = route.id;
        }
        if (this.startsAway(route)) {
          this.airportBefore(route, this.flight);
        }
        // Also as saved again while the question was open.
        if (this.declined && this.declined.id === route.id) {
          this.declined = null;
        }
        this.load(route);
        return;
      }
      this.declined = saveOf(route);
      this.tellsNotLoaded(route, "kept");
    }
