    /**
     * Asks for the route, again and again, whatever happens: at once
     * again where pollNow asked meanwhile.
     */
    async poll() {
      this.pollTimer = null;
      this.polling = true;
      let next = await this.pollCaught();
      this.polling = false;
      if (this.pollAgain) {
        this.pollAgain = false;
        next = 0;
      }
      this.pollTimer = setTimeout(() => this.poll(), next);
    }

    /**
     * Asks for the route now, e.g. once the import saved one, rather than
     * at the next poll: right after the request running, if one runs, as
     * its answer may be from before. Nothing before poll started.
     */
    pollNow() {
      if (this.polling) {
        this.pollAgain = true;
      } else if (this.pollTimer !== null) {
        clearTimeout(this.pollTimer);
        this.poll();
      }
    }

    /**
     * Whether MSFS restarted the flight, by the number of the sim's flight
     * in the answer, null for none. It passes no menu, loading or briefing:
     * the flight is left, as by tick, and the next poll starts a new one,
     * as one started through the menu, which takes the notices.
     * @param {number | null} simFlight
     */
    restarted(simFlight) {
      if (simRestarted(this.simFlight, simFlight)) {
        console.log(
          "[SkyDemonConnect] the sim restarted the flight, as its flight " +
            simFlight +
            " after " +
            this.simFlight +
            ": a new flight",
        );
        this.leaveFlight();
        return true;
      }
      if (simFlight !== null) {
        this.simFlight = simFlight;
      }
      return false;
    }

    /** Asks for the route once, in a flight, and returns when to ask again. */
    async pollOnce() {
      if (!inFlight()) {
        if (!this.away) {
          this.leaveFlight();
        }
        return POLL_MS;
      }
      if (this.away) {
        this.startFlight();
        const started = this.flight;
        await sleep(AFTER_START_MS);
        // Left meanwhile, also to a flight started since: see tick.
        if (this.flight !== started || !inFlight()) {
          return POLL_MS;
        }
      }
      const flight = this.flight;
      const current = () => this.flight === flight && inFlight();
      this.seen = flightSeen(this.seen);
      // As the set-up takes it: after a landing, it starts over first.
      const flew = this.setupFlew();
      // Also while SkyDemonConnect doesn't answer: a route waiting for its
      // start isn't sent once it answers again after a landing there, as
      // a turnaround since makes flew false again, see recheck.
      if (flew !== false && this.waiting && this.waiting.start) {
        this.waiting.flown = true;
      }
      // The record of the fuel and payload follows the aircraft, see
      // CockpitSetup.lookLoads, before the set-up's tick, which may
      // start a load.
      this.setup.lookLoads();
      // Flown: also while SkyDemonConnect doesn't answer, else its first
      // answer after a turnaround elsewhere would tell of a move.
      this.forgetPlace(flew);
      // The cockpit set-up, of a route waiting for the avionics' power,
      // see keepSetup.
      this.keepSetup();
      this.saySetup(this.setup.tick(current, flew));

      // An answer to a request asked before a tap on the switch was done
      // doesn't take it back: see takeSetup.
      const switched = this.switched();
      // What the set-up logged goes with it, kept for the next where
      // SkyDemonConnect doesn't answer: see setupNote.
      const notes = takeNotes();
      const asked = await askServer(this.routeUrl(notes));
      if (!asked.resp) {
        keepNotes(notes, true);
      }
      const firstAsk = this.firstAsk;
      this.firstAsk = false;
      // The flight was left meanwhile: the next poll says so.
      if (this.flight !== flight) {
        return POLL_MS;
      }
      if (!asked.resp) {
        return this.down(asked.e, asked.text, firstAsk);
      }
      const resp = asked.resp;

      this.failing = null;
      const failures = this.pollAnswered();
      if (
        failures >= DOWN_POLLS - 1 ||
        (failures > 0 && (this.failedFirst || !!this.avionics))
      ) {
        this.settleUntil = Date.now() + FETCH_MS + RETRY_MS + POLL_MS;
      }

      const updated = updatedText(resp, "EFB app as well");
      if (updated && !this.warned) {
        this.warned = true;
        this.notify(updated, "warning");
      }

      // 404: no route saved yet, or why there is none. An answer that
      // can't be read leaves the route as it is, so a send of it ending
      // meanwhile says so and a set-up waiting for it stays, but offers
      // nothing to do with it until the next that can: a tap would act on
      // the route before, which may no longer be the newest.
      let answer;
      try {
        answer = routeOf(resp, asked.body);
      } catch (e) {
        return this.unreadableAnswer(e);
      }
      this.unreadable = false;
      this.connectVersion.set(answer.version);
      this.notConnected = answer.notConnected;
      // The flight was left meanwhile: the next poll says so.
      if (this.flight !== flight || !inFlight()) {
        return POLL_MS;
      }
      if (this.restarted(answer.simFlight)) {
        return 0;
      }
      this.tracker.blocks.tookOff(answer.takeoff);
      // Told back at once, by a poll right after this one: shown only to
      // be told again, e.g. as the flight is left, it would show twice.
      if (this.notices.takeIn(answer.notices)) {
        this.pollNow();
      }
      const route = answer.route;
      const avionics = avionicsLoading(resp.headers.get(G1000_HEADER));
      this.tellSettling(answer, avionics);
      const settling = !avionics && Date.now() < this.settleUntil;
      const first = this.first;
      if (!settling) {
        this.first = false;
      }
      this.takeSetup(answer, avionics, switched);
      this.takeHeadingBug(answer, avionics, switched.bug);
      if (this.movedOnGround(flew)) {
        this.startOverMoved();
      }
      // Not SkyDemonConnect's: a fault of the page's.
      try {
        this.update(route, avionics, settling, answer.reason);
      } catch (e) {
        logError("route not shown", e);
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
      // In the background: it never fails. Of the route only where it
      // counts for this flight, else of the airports nearby alone.
      this.weather.tick(
        answer.weather,
        this.counts(route) ? route : null,
        flight,
        answer.simFlight,
      );
      // The newest route in a turnaround, though it came before it, once
      // it is clear that no route plugin loads the routes.
      if (route && !avionics && !settling && !first) {
        this.turnaroundRearm(route, flight);
      }
      // A route sent before that counts at its start where the aircraft
      // is now: set up there, as at a start, once, see armSentAtStart.
      if (route && !avionics && !settling) {
        this.armSentAtStart(route, flight);
      }
      if (
        !settling &&
        (route || noneKind(answer.reason) !== "wait") &&
        this.setup.turnaroundNew(this.tracker.blocks)
      ) {
        this.decideTurnaround(route, avionics, answer.reason);
      }
      // The flight from here has a route: see hasNext and planned.
      if (route && nearStart(route)) {
        this.startRoute = route;
      }
      // As the set-up at the route's start, once it is clear that no
      // route plugin loads the routes, which presets them itself; only
      // for a route that counts for this flight.
      if (route && this.counts(route) && !avionics && !settling && !first) {
        this.sayArrival(
          this.setup.arrive(route, this.tracker.blocks, current),
          route.id,
        );
      }
      const alone = !avionics && !settling && !first;
      this.setNextCall(alone, route, answer.reason, current);
      this.refreshPage();
      this.window.told(answer.window);
      return POLL_MS;
    }

    /**
     * Moved on the ground far beyond a taxi, not flown: as at a start,
     * the set-up starts over, and which route counts is decided anew
     * with the first answer that tells, see movePending and decideMoved;
     * where, at once, so that the move counts once.
     */
    startOverMoved() {
      console.log(
        "[SkyDemonConnect] the aircraft moved on the ground, not flown," +
          " to " +
          whereText() +
          ": which route counts is decided anew there",
      );
      // A set-up done before the move starts over, see
      // CockpitSetup.moved: the route sent before sets up at its start
      // there, also once no longer settling, see setUpThere, or after
      // another move, from a place where none ran. One tapped keeps
      // its "tap", which another tap that fails doesn't undo, see send.
      if (this.setup.moved() && this.setUpThere !== "tap") {
        this.setUpThere = "move";
      } else if (this.setUpThere === "turnaround") {
        this.setUpThere = "";
      }
      this.decidedPos = planePosition();
      this.movePending = true;
      this.countedRoutes.clear();
      this.sendTapped = null;
      // Told before the move: the next answer tells anew.
      this.pluginRoute.chosen = false;
      // The check before takeoff was of the place left, and so was the
      // flight about to begin.
      this.begins.after = -1;
      this.taxiChecked = false;
      this.taxiOf = null;
      this.sayTaxi("");
    }

    /**
     * The route plugin loaded the routes until this answer, which no
     * longer says so: it may have stopped, or failed to load the route,
     * but SkyDemonConnect may also have just started again, not asked by
     * the plugin yet. So the route stays the plugin's for PLUGIN_HOLD_MS,
     * see update, and none goes out by itself, see settleUntil: held
     * once, from the first such answer, as settleUntil is 0 while the
     * plugin loads the routes, whose flight plan it keeps then.
     * @param {ReturnType<typeof routeOf>} answer
     * @param {ReturnType<typeof avionicsLoading>} avionics
     */
    tellSettling(answer, avionics) {
      if (avionics) {
        this.settleUntil = 0;
        this.planTold = Object.assign(
          { text: answer.avionicsPlan, at: Date.now() },
          proceduresApart(answer.procedures),
        );
      } else if (this.avionics && !this.settleUntil) {
        this.settleUntil = Date.now() + PLUGIN_HOLD_MS;
      }
    }

    /**
     * In a turnaround, once: whether a route counts at the stand, see
     * decide, the airport where the aircraft stands set up where none
     * does.
     * @param {ServerRoute | null} route
     * @param {ReturnType<typeof avionicsLoading>} avionics
     * @param {string} reason
     */
    decideTurnaround(route, avionics, reason) {
      // Still shown, its pilot log and its fuel and payload, until the
      // next takeoff, see keptFlown.
      const flown = this.flownNow(route);
      this.countedRoutes.clear();
      this.decide(route, "here");
      if (route && !this.counts(route)) {
        if (flown) {
          this.keptFlown = {
            id: route.id,
            takeoffs: this.tracker.blocks.takeoffs.length,
          };
        }
        this.notOffered(route);
        this.turnedElsewhere(route);
      } else if (route && !nearStart(route)) {
        // Sent with a tap, see chose: set up once at its start.
        this.turnedElsewhere(route);
        this.setup.nextCame();
      }
      if (
        !avionics &&
        (route
          ? !this.counts(route) || !nearStart(route)
          : noneKind(reason) === "none")
      ) {
        this.setUpAirport(this.noRouteWhy(route));
      }
    }

    /**
     * Puts the frequency called next on COM1's standby, see NextCall.tick, and
     * the next VOR on NAV1's, see NextVor.tick, by route, the newest, where it
     * counts, else without one; only alone, no route plugin doing so, and not
     * while the answer, by its reason, tells of none yet, nor with SkyDemon
     * routes off, see noneKind. So is the heading bug at takeoff's, see
     * HeadingBug.mine.
     * @param {boolean} alone
     * @param {ServerRoute | null} route
     * @param {string} reason
     * @param {() => boolean} current
     */
    setNextCall(alone, route, reason, current) {
      // For the rest of the flight: also while SkyDemonConnect starts again.
      this.planLog.way.alone = this.planLog.way.alone || alone;
      const mine = alone && (!!route || noneKind(reason) === "none");
      this.setup.bug.mine = mine;
      if (!mine) {
        return;
      }
      this.sayNextCall(
        this.setup.next.tick(
          this.counts(route) ? route : null,
          this.tracker.blocks,
          current,
        ),
      );
      this.sayNextCall(this.setup.nextVor.tick(current));
    }

    /**
     * Whether route, the newest, null for none, is the one just flown, in a
     * turnaround, once, before it is decided anew which counts, see decide:
     * shown as it counted. Not the next route, where another was, see
     * routeFlown and planned.
     * @param {ServerRoute | null} route
     */
    flownNow(route) {
      const shown = this.details.get();
      const id = shown && !this.routeFlown() ? shown.route.id : null;
      return (
        !!route && this.counts(route) && id === route.id && !this.planned(route)
      );
    }

    /**
     * Keeps the app's own cockpit set-up waiting for its route, also
     * while SkyDemonConnect doesn't answer, see CockpitSetup.keep; not
     * once a route plugin loaded the routes, which sets up itself, also
     * should it then fail to load the route.
     */
    keepSetup() {
      if (this.avionics) {
        this.setup.parked = null;
        this.setup.lateLoads = null;
        this.setup.forget(null, "the " + this.avionics + " loads the routes");
        return;
      }
      this.setup.keep(this.route, this.reason);
    }

    /**
     * Ends the flight left, see tick and pollOnce: its sends and loads end at their
     * next step, and the page offers none until the next one starts.
     */
    leaveFlight() {
      this.away = true;
      this.flight++;
      // What loading said stays, but not the mass: the next flight's
      // aircraft may be another.
      this.loader.stopWeighing();
      // The next tick in a flight is the next flight's, see tick, also
      // should this one not have seen the flight left; the live log ends
      // with it.
      this.tracking = false;
      this.live.set(null);
      this.log.set(null);
      this.procedures.set("");
      this.approach.set(null);
      this.fieldLooks.start("", this.flight);
      this.taxiing.end();
      this.planTold = { text: "", procedures: "", approach: "", at: 0 };
      this.planLog.way = new PlannedWay();
      this.flightsFlown.forget();
      this.withdraw();
      // Nor does a route wait for its start or the aircraft's position:
      // the next flight's offer takes it anew, and whether it counts.
      this.waiting = null;
      this.elsewhere = null;
      this.decidedFor = null;
      this.sendTapped = null;
      this.pluginChose = null;
      this.firstFor = null;
      this.decidedPos = null;
      this.noneHere = false;
      this.keptFlown = null;
      this.liftPending = false;
      this.setUpThere = "";
      this.movePending = false;
      this.countedRoutes.clear();
      this.airports.seq++;
      this.canSend.set(false);
      this.canLoad.set(false);
      this.canFile.set(false);
      this.showSetup("", [], null);
      this.pluginState = "";
      // Nothing is set up between flights, see the switch in Sender: the
      // next sends its route anew, which sets up then, see offer. Nor is
      // a route sent again, or set up, as a lookup ends now: see resend.
      this.setup.forget(null, "the flight was left");
      this.resendId = null;
      this.setupHeld = null;
      this.sayTaxi("");
      this.skyDemonStatus.set("");
      this.sent.set(false);
      this.status.set("Waiting for the flight to start");
      // The next flight counts its failed requests anew, see startFlight,
      // and says so again should SkyDemonConnect still not answer: down
      // says a text only as it changes.
      this.failing = null;
      this.refreshPage();
    }

    /**
     * Starts a new flight, see pollOnce: a route saved before it is only
     * sent at its start. Its first request comes AFTER_START_MS later,
     * which the page says. What leaveFlight resets, or the constructor has
     * at first, isn't reset again: it starts only after one of them.
     */
    startFlight() {
      this.status.set(STARTED_TEXT);
      this.away = false;
      this.flight++;
      this.startedAt = Date.now();
      this.flights++;
      // Its own simFlight, see pollOnce: the first seen is no restart.
      this.simFlight = null;
      // The flight before's wait for a route plugin, and an answer that
      // couldn't be read, are of that flight: its own asks anew.
      this.settleUntil = 0;
      this.unreadable = false;
      this.first = true;
      this.firstAsk = true;
      // Failed requests of the flight before count for nothing: the route
      // plugin asks anew from its own AFTER_START_MS on too, not every
      // RETRY_MS, as it asks for nothing between flights.
      this.failures = 0;
      this.failedFirst = false;
      // The aircraft may be another: its answers say whether a route
      // plugin loads the routes.
      this.avionics = false;
      this.pluginHad = null;
      this.lastId = null;
      this.seen = notFlown();
      this.asker.forget();
      this.heldSeen = this.tracker.heldRestarts;
      this.airports.forget();
      this.sentId = null;
      this.startRoute = null;
      this.sentSaid = "";
      this.noneSaid = "";
      this.pending = null;
      this.setup.reset();
      this.setupSteps.restart();
      this.setupDone = "";
      this.pluginFor = null;
      this.pluginEarlier = [];
      this.setupLanding = 0;
      this.setUpLoads = null;
      this.setUpPlan = 0;
      this.setupWas = null;
      this.arrivalSaid = "";
      this.bugSaid.set("");
      this.courseSaid.set("");
      this.setupsRunning = 0;
      this.resyncFor = null;
      this.resyncWhy = "";
      this.loadReport = "";
      this.loader.forget();
      this.pluginLoads = "";
      // The block times start over, should no tick of this flight have
      // yet, see tick: the flight before's would tell the page it has
      // moved off blocks. Not once one has: it may have seen the engine
      // start. The landings, takeoffs and turnaround start over all the
      // same, as the set-up does, see CockpitSetup.flown: else, as MSFS
      // restarts the flight, the run before's would be this one's.
      if (!this.tracking) {
        this.tracker.reset();
        this.timesShown = JSON.stringify(this.tracker.times);
        this.times.set(Object.assign({}, this.tracker.times));
      } else {
        this.tracker.blocks.forgetLegs();
      }
      this.flightsFlown.forget();
      this.taxiChecked = false;
      this.taxiOf = null;
      this.begins = newBegins();
      this.loadTurn = 0;
      this.said = "";
      // Its aircraft may be another, with other tanks and stations, and
      // the sim's facilities are looked up anew, as by the names of now,
      // without the flight before's failures.
      this.shown = null;
      this.showAgainAt = 0;
      this.facs = noFacilities();
      this.sayLoad("", "");
      // The flight's sends wait only for the avionics to be done with the
      // last one's, should they still be: the others end at their next
      // step, see stillGoes.
      this.queue = this.sending;
      this.refreshPage();
    }

    /**
     * Notes an answer that can't be read, e why, see pollOnce, logged
     * once until one can, and returns when to ask again: the page says
     * so, and offers nothing to do with the route.
     */
    unreadableAnswer(e) {
      if (!this.unreadable) {
        console.error("[SkyDemonConnect] unreadable route: " + errorText(e));
      }
      this.unreadable = true;
      // Not known anymore, and it would hide that the answer can't be read.
      this.notConnected = "";
      // Send to avionics goes, and with it the notification that says to
      // tap it, offered again once one can be read, see offerAgain.
      this.withdraw();
      this.canSend.set(false);
      this.canLoad.set(false);
      this.canFile.set(false);
      this.status.set("SkyDemonConnect's route can't be read");
      this.sent.set(false);
      this.refreshPage();
      return POLL_MS;
    }

    /**
     * Notes a request SkyDemonConnect didn't answer, or answered with an
     * error, e, see pollFailed, and returns when to ask again. Once it is
     * down, the route's buttons go, and the page says so as text, once
     * until it answers again or says another; the route shown stays, but
     * for the flight before's, and its version goes. Until then all
     * stays.
     * firstAsk: it was the flight's first request, see failedFirst.
     */
    down(e, text, firstAsk) {
      if (this.failures === 0) {
        this.failedFirst = !!firstAsk;
      }
      if (!this.pollFailed(e, ROUTE_URL)) {
        return POLL_MS;
      }
      if (this.failing !== text) {
        this.failing = text;
        this.route = null;
        // Tells nothing of whether a route is saved, see noneKind.
        this.reason = text;
        // Send to avionics goes, and with it the notification that says
        // to tap it, offered again once it answers, see offerAgain.
        this.withdraw();
        // The route shown stays, e.g. its pilot log in flight, but for
        // the flight before's, see startFlight: none was shown since.
        if (this.shown === null) {
          this.show(null);
        }
        this.canSend.set(false);
        this.canLoad.set(false);
        this.canFile.set(false);
        this.sent.set(false);
        this.connectVersion.set("");
        this.status.set(text);
        this.refreshPage();
      }
      return RETRY_MS;
    }

    /**
     * Takes in the answer to a poll: route null without one, reason then
     * why, if SkyDemonConnect says. While settling a new route is shown,
     * not yet offered.
     * @param {ServerRoute | null} route
     */
    update(route, avionics, settling, reason) {
      this.route = route;
      this.setup.refreshWaiting(route);
      this.reason = route ? "" : reason || "";
      this.decideOn(route);
      if (route) {
        this.followPlugin(route);
      }
      // What the app's own cockpit set-up said is of its route: it stays
      // until another comes, also through an answer without one, as the
      // set-up runs once a flight; leaveFlight clears it. One of the
      // airport alone stays until a route's replaces it, see saySetup.
      if (
        !this.setupByPlugin &&
        route &&
        route.id !== this.setupShownFor &&
        !(this.setupShownFor || "").startsWith(AIRPORT_ROUTE)
      ) {
        this.showSetup("", [], null);
      }
      this.show(route);
      this.showCanLoad();
      this.files.takeIn(route);
      if (route && this.counts(route) && !avionics) {
        this.resync(route);
      }
      this.setUpWithout(route, avionics, settling);
      if (avionics) {
        this.showPlugins(route, avionics, reason);
        return;
      }
      // Held for the route plugin, see pollOnce: the page and the log
      // still have the route as its, with what the page said, until the
      // hold ends without it, but offer nothing to do with it.
      if (this.avionics && settling) {
        this.canSend.set(false);
        return;
      }
      // Gone, or failed to load this route for good: SkyDemonConnect then
      // leaves it to the app, see routeserver.FailedParam.
      if (this.avionics) {
        console.log(
          "[SkyDemonConnect] the " +
            this.avionics +
            " no longer loads the route: Send sends it",
        );
      }
      this.avionics = false;

      if (!route) {
        // Send to avionics is gone: so is the notification that says to
        // tap it, offered again should the route come back, see
        // offerAgain.
        this.withdraw();
        this.canSend.set(false);
        this.sent.set(false);
        this.status.set(noRouteYetText(reason));
        return;
      }

      this.offerOwn(route, settling);
    }

    /**
     * Decides which route counts for the flight, with the answer's, route,
     * see update.
     * @param {ServerRoute | null} route
     */
    decideOn(route) {
      const tells = !!route || noneKind(this.reason) !== "wait";
      // After a takeoff from a long stand on blocks with the engines
      // running, with the first answer that tells, see heldTurnaround.
      if (this.liftPending && tells) {
        this.liftPending = false;
        this.decideLifted(route);
      }
      // After a move, with the first answer that tells, see decideMoved.
      if (this.movePending && tells) {
        this.movePending = false;
        this.decideMoved(route);
      } else if (!this.movePending) {
        this.countRoute(route);
      }
    }

    /**
     * Sets up the cockpit for the airport alone, where no route is for this
     * flight, see update.
     * @param {ServerRoute | null} route
     */
    setUpWithout(route, avionics, settling) {
      // Without a route for this flight, the airport where the aircraft
      // stands sets up, once a flight, at its start, see
      // CockpitSetup.airport: by the route plugin where it loads the
      // routes. Without an answer's route only before any came in this
      // flight: one for a moment, e.g. as SkyDemonConnect reads the
      // route anew, isn't the flight's. So does it in a turnaround where
      // the flight flown began, e.g. after a circuit: the route counts,
      // but no turnaround sets it up again, see CockpitSetup.flewFrom.
      // Only with the aircraft at that route's start. At its
      // destination, the route flown starts where the flight flown
      // began too, and still counts as this runs. The turnaround
      // decides right after that it doesn't, see pollOnce, and sets up
      // the airport as the route starts elsewhere, or has it wait for the
      // next flight, see CockpitSetup.waitsForNext, which one that counts
      // at its start here then is.
      // Looked for again after a landing, see CockpitSetup.airportRetry, it
      // does so also as the route flown was deleted, or one from elsewhere
      // came, meanwhile.
      const here = !!route && nearStart(route);
      const own = here && !this.setup.flewFrom(route);
      const again = this.setup.landing > 0 && !!this.setup.airportRetry();
      if (
        !avionics &&
        !settling &&
        (route
          ? !this.counts(route) || (here ? !own : again)
          : (this.noneHere || again) && noneKind(this.reason) === "none")
      ) {
        this.setUpAirport(this.noRouteWhy(route));
      } else if (own && this.counts(route)) {
        this.setup.dropNext();
      }
    }

    /**
     * Shows what a route plugin, in avionics, does with route, null without
     * one, reason then why, see update: it loads this route, and the ones
     * after it.
     * @param {ServerRoute | null} route
     */
    showPlugins(route, avionics, reason) {
      if (this.avionics !== avionics) {
        this.avionics = avionics;
        console.log("[SkyDemonConnect] the " + avionics + " loads the routes");
      }
      // What the page said is of the route before: shown again should
      // the route plugin give this one up, it would tell of another.
      if (route && route.id !== this.lastId) {
        this.lastId = route.id;
        this.said = "";
      }
      if (route) {
        this.pluginHad = route.id;
      }
      this.waiting = null;
      this.withdraw();
      const told = this.pluginRoute;
      // Its button loads it there, see sendNewest.
      this.canSend.set(!!route && told.state !== "tooMany");
      // Of a tap on Load: one on Set up the cockpit now says so in the
      // cockpit's place, see PageState.
      const asking = route && this.asking(DO_LOAD);
      const did =
        route &&
        pluginRouteText(
          avionics,
          told.state,
          told.text,
          route,
          this.nameOf(route),
        );
      this.sent.set(!!route && this.counts(route) && told.state === "loaded");
      // As after a send of the app's own: the route flown to the next
      // landing.
      if (route && told.state === "loaded") {
        this.setup.flies(route);
      }
      // What the pilot tapped, until the plugin took it, see PluginAsker.
      // Its question first then, as it waits for the pilot. Else no route for
      // this flight, see countRoute: said, as the MFD says it, see
      // noneText. None at all: why, as without a route plugin. Else what
      // the route plugin did with it.
      this.status.set(
        !route
          ? noRouteYetText(reason)
          : asking ||
              (!this.counts(route) && told.state !== "asked"
                ? this.noneText(route)
                : did ||
                  "The " +
                    avionics +
                    " loads SkyDemon's routes in this aircraft"),
      );
    }

    /**
     * Offers route, which no route plugin loads, see update: not yet while
     * settling.
     * @param {ServerRoute} route
     */
    offerOwn(route, settling) {
      this.canSend.set(true);
      this.sent.set(route.id === this.sentId);
      if (route.id === this.lastId) {
        this.showAgain(route, settling);
        return;
      }
      // No route for this flight after a takeoff from a stand on blocks,
      // see decideLifted, as the page says: not offered, as it doesn't
      // count, nor waited for; saved again, it does, see countRoute. Not
      // one that is none at the flight's start: offer has it wait for its
      // start, see recheck.
      if (this.elsewhere === route.id && this.elsewhereFrom) {
        this.lastId = route.id;
        this.withdraw();
        this.waiting = null;
        return;
      }
      if (settling) {
        this.withdraw();
        this.status.set(
          "Not sent yet: waiting to see whether the avionics load it by themselves",
        );
        return;
      }
      this.lastId = route.id;
      this.offer(route);
    }

    /**
     * offerOwn, of the route it was given last: again, e.g. after
     * SkyDemonConnect was back, or the G1000 gone. Or that failed to load it,
     * or can't ask, see pluginRoute.
     * @param {ServerRoute} route
     */
    showAgain(route, settling) {
      const { state, text } = this.pluginRoute;
      this.status.set(
        this.said ||
          (state === "failed" && text
            ? text + ": tap Send to avionics"
            : state === "unasked" && text
              ? text + ": tap Send to avionics"
              : NOT_SENT_TEXT),
      );
      // A resend its lookup was done for meanwhile goes now, and one
      // waiting, see offer, is taken again: see recheck; offered, its
      // notification comes again, should it have gone with the button.
      if (!settling) {
        this.resend(route);
        this.recheck(route);
        this.offerAgain(route);
      }
      // No route for this flight: how far away it starts, anew, as the
      // aircraft moves, e.g. after a move on the ground or in a
      // turnaround, where nothing waits to say it again.
      if (
        !this.counts(route) &&
        this.noneSaid !== "" &&
        this.said === this.noneSaid
      ) {
        this.sayNotSent(route);
      }
      this.sayCounts(route);
    }

    /**
     * Decides anew which route counts, see decide, as the aircraft moved
     * on the ground, see movedOnGround, with the first answer after it
     * that tells, see update: any route counts only where it starts
     * within NEAR_START_M of where the aircraft stands now, as in a
     * turnaround, or once saved again or sent with a tap since, see
     * countRoute and counted. One that is none is said so. One not sent
     * waits for its start again, also where the aircraft flew before the
     * move, as at a flight's start: see recheck, which sends it. Not one
     * a route plugin had, which may load it anew after the move: that one
     * takes Send, should the plugin have given it up.
     * @param {ServerRoute | null} route
     */
    decideMoved(route) {
      if (route && !this.firstFor) {
        this.firstFor = route.id;
      }
      this.decide(route, "here");
      if (!route) {
        return;
      }
      if (!this.counts(route)) {
        this.sayNotSent(route);
      }
      const sending = !!this.pending && this.pending.id === route.id;
      const had = this.pluginHad === route.id;
      if (this.sentId !== route.id && !sending && !had) {
        const w = this.waiting;
        this.waiting = { start: true, savedBefore: !!w && !!w.savedBefore };
      }
    }

    /**
     * Why route, sent, sets up the cockpit once the aircraft is at its
     * start, see armSentAtStart: "move", "turnaround" or "tap", "" where
     * it doesn't.
     * @param {ServerRoute} route
     */
    setsUpThere(route) {
      return this.sentId === route.id ? this.setUpThere : "";
    }

    /**
     * Sets up route, the newest, sent before the move, or before a
     * turnaround where it didn't count, or with a tap away from its start,
     * see setUpThere, once it counts at its start where the aircraft is
     * now: as at a start, once, see armAtStart.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    armSentAtStart(route, flight) {
      const kind = this.setsUpThere(route);
      if (!kind || !this.counts(route) || !atStart(route)) {
        return;
      }
      this.setUpThere = "";
      this.armAtStart(
        route,
        flight,
        kind === "tap" ? "at its start" : "after the " + kind,
        kind === "move"
          ? "sent before the aircraft moved"
          : kind === "turnaround"
            ? "sent before the turnaround"
            : TAPPED_WHY,
      );
    }

    /**
     * Has route, the newest, no route for this flight as a turnaround
     * decided, see decide, go by itself once it counts at its start
     * before the aircraft has flown since, see countRoute, as after a
     * move, see decideMoved: one not sent waits for its start, see
     * recheck, which sends it; one sent before sets up there, see
     * setUpThere. Not one that starts where the flight flown began, see
     * CockpitSetup.flewFrom, e.g. a circuit, which only a tap sets up,
     * nor one being sent, nor one a route plugin had, which loads it.
     * @param {ServerRoute} route
     */
    turnedElsewhere(route) {
      const sending = !!this.pending && this.pending.id === route.id;
      if (
        sending ||
        this.pluginHad === route.id ||
        this.setup.flewFrom(route)
      ) {
        return;
      }
      if (this.sentId === route.id) {
        this.setUpThere = "turnaround";
        return;
      }
      const w = this.waiting;
      this.waiting = { start: true, savedBefore: !!w && !!w.savedBefore };
    }

    /**
     * Takes a takeoff after a long stand on blocks with the engines
     * running, which starts the block times and the pilot log anew for
     * the next flight, see Blocks.nextOffBlocks, as a turnaround, see
     * decideLifted: at once, or, while SkyDemonConnect doesn't answer or
     * tells nothing yet, with the first answer that tells, see update.
     */
    heldTurnaround() {
      if (this.away) {
        return;
      }
      this.liftPending = true;
      this.liftedAt = Date.now();
      this.setup.nextFlight();
      if (
        this.failing === null &&
        !this.unreadable &&
        (this.route || noneKind(this.reason) !== "wait")
      ) {
        this.liftPending = false;
        this.decideLifted(this.route);
      }
    }

    /**
     * Decides anew which route counts, see decide, for the next flight,
     * which took off after a long stand on blocks with the engines
     * running, see heldTurnaround: as in a turnaround, the newest route,
     * route, null for none, only where it starts where the aircraft took
     * off from the stand, see Blocks.flightTakeoff, not where it lifted
     * off since, or was saved since, else none, said so and its offer
     * taken back, see notOffered; the route flown no longer shown. One
     * that counts there but was never sent, e.g. one that waited for its
     * start, is offered with a notification, as one saved during the
     * flight, where no route plugin loads the routes.
     * Never a set-up, as it is in the air. A flight without a route is
     * named by the stand, the airport of the landing before, where the
     * flight before was one without a route too, else by the airport
     * where the aircraft took off from the stand, see decide.
     * @param {ServerRoute | null} route
     */
    decideLifted(route) {
      const stand = this.airports.flightName() !== "" ? this.airports.to : null;
      this.countedRoutes.clear();
      this.keptFlown = null;
      this.decide(route, "lifted");
      // The tracker starts at the first leg only the route held as the
      // aircraft took off, that counts for the flight, while the aircraft
      // is still near where it lifted off: one that comes later, also one
      // saved since and decided only now, or one decided only once the
      // aircraft flew on, past its first point, is picked as any new in
      // the air, see Tracker.follow.
      const blocks = this.tracker.blocks;
      const liftOff = blocks.takeoffs[blocks.flightTakeoff];
      const here = positionKnown() ? planePosition() : null;
      const away =
        !liftOff ||
        !here ||
        distanceM(liftOff.lat, liftOff.lon, here.lat, here.lon) > NEAR_START_M;
      if (!route || !this.counts(route) || this.savedSinceLift(route) || away) {
        this.tracker.heldStart = false;
      }
      const engines = simCount("NUMBER OF ENGINES", MAX_ENGINES) > 1;
      console.log(
        "[SkyDemonConnect] taken off after a stand on blocks with the" +
          (engines ? " engines" : " engine") +
          " running, a new flight: " +
          (route && this.counts(route)
            ? this.nameOf(route) + " counts for it"
            : "no route for it"),
      );
      if (route && !this.counts(route)) {
        this.notOffered(route);
      } else if (
        route &&
        !this.avionics &&
        route.id === this.lastId &&
        this.sentId !== route.id &&
        !(this.pending && this.pending.id === route.id) &&
        !this.chose(route)
      ) {
        // Counts from where the aircraft took off, but never sent, e.g.
        // one that waited for its start: offered as one saved during the
        // flight, with one notification, not taken as new by update. One
        // that isn't the last taken in yet is offered there. One saved
        // again since the takeoff, unchanged, counts as one saved during
        // the flight, see decide, and is said to be one.
        this.withdraw();
        this.waiting = { start: false, notify: true };
        this.say(
          this.savedSinceLift(route)
            ? OFFERED_TEXT + this.haveText()
            : "Not sent yet: " +
                this.nameOf(route) +
                " starts near where the aircraft took off. Tap Send to avionics to load it",
        );
        this.notifyOffer(route);
      }
      // Named by the stand at once, not by the search decide started.
      if (!this.counts(route) && stand !== null) {
        this.airports.seq++;
        this.airports.from = stand;
      }
      this.refreshPage();
    }

    /**
     * Says that route, the newest, is no route for this flight, see
     * sayNotSent, as decided in a turnaround or after a takeoff from a
     * long stand on blocks, see decideLifted and pollOnce, and takes back
     * its offer: its notification to tap Send to avionics, and its wait,
     * see offer, as update does for a route decided so later. Not a wait
     * of one saved before the flight, which is offered once saved again,
     * see recheck.
     * @param {ServerRoute} route
     */
    notOffered(route) {
      this.withdraw();
      if (this.waiting && !this.waiting.savedBefore) {
        this.waiting = null;
      }
      this.sayNotSent(route);
    }

    /**
     * Why the cockpit set-up sets up the airport where the aircraft
     * stands, as no route counts, route the newest, null for none, or as
     * the one that counts starts where the flight flown began, see
     * CockpitSetup.flewFrom: for its lines, see CockpitSetup.airport.
     * @param {ServerRoute | null} route
     */
    noRouteWhy(route) {
      if (route && this.counts(route) && this.setup.flewFrom(route)) {
        return "your newest route starts where the aircraft took off";
      }
      if (route) {
        return (
          "your newest route starts " +
          nmText(distanceFromStart(route)) +
          " NM away"
        );
      }
      return "no SkyDemon route on this PC";
    }

    /**
     * Takes alike what an answer says of the heading bug: its switch, at
     * switched, and what a route plugin of avionics set it to.
     * @param {ReturnType<typeof routeOf>} answer
     * @param {string | false} avionics
     * @param {number} switched
     */
    takeHeadingBug(answer, avionics, switched) {
      this.bugSwitch.takeIn(answer.bug, switched);
      this.setup.bug.on = this.bugSwitch.on.get();
      if (avionics) {
        this.notifyHeadingBug(answer.bugDone, avionics);
      }
    }

    /** The switches' versions now, see CockpitSwitch.takeIn. */
    switched() {
      return {
        setup: this.setupSwitch.version,
        loads: this.loadsSwitch.version,
        refuel: this.refuelSwitch.version,
        next: this.nextSwitch.version,
        bug: this.bugSwitch.version,
      };
    }

    /**
     * Takes what an answer, of routeOf, says of the cockpit set-up: the
     * switch, unless the request was asked before a tap on it was done,
     * at switched, see CockpitSwitch.takeIn, those of the fuel and payload,
     * of the fuel at a stop and of the next frequency alike, and, while
     * avionics, a route plugin's name, load the routes, what its set-up
     * did, its summary, see pluginSetupText, at the time it was first
     * seen, and its lines, see setupText, shown until the flight ends or
     * it starts over, else what it does, see showSetupState; and what the
     * plugin did with the route, see pluginRoute.
     */
    takeSetup(answer, avionics, switched) {
      this.setupSwitch.takeIn(answer.setup, switched.setup);
      this.setup.on = this.setupSwitch.on.get();
      this.loadsSwitch.takeIn(answer.loads, switched.loads);
      this.setup.loadsOn = this.loadsSwitch.on.get();
      this.refuelSwitch.takeIn(answer.refuel, switched.refuel);
      this.setup.refuelOn = this.refuelSwitch.on.get();
      this.nextSwitch.takeIn(answer.next, switched.next);
      this.setup.next.on = this.nextSwitch.on.get();
      this.pluginState = avionics ? answer.setupState || "" : "";
      this.pluginRoute = {
        state: answer.routeState || "",
        text: answer.routeText || "",
        chosen: !!answer.routeChosen,
        plan: avionics ? answer.setupPlan : 0,
      };
      if (avionics) {
        this.notifyArrival(
          answer.setupDone || answer.setupState || "",
          avionics,
        );
      }
      if (avionics && answer.setupDone) {
        // The same number is the same set-up, its values read again, see
        // CockpitSetup.recheck, or its arrival presets: at the time it
        // was first seen. Another is another, also one set again, of a
        // route saved again, see CockpitSetup.again, at its own. An older
        // SkyDemonConnect tells no number: by the first line then.
        const lines = answer.setupDone.split("\n");
        const was = this.setupDone.split("\n");
        const again = lines[0].startsWith(SET_AGAIN_HEAD);
        const loads = (l) => l.startsWith(LOADED_LINE_START);
        // Whether it loaded the fuel and payload since the last answer,
        // also late, in the turnaround, see CockpitSetup.loadLate.
        let loaded = lines.some(loads) && !was.some(loads);
        if (
          !this.setupDone ||
          answer.setupRun !== this.setupRun ||
          (!answer.setupRun && lines[0] !== was[0])
        ) {
          this.setupDoneAt = SimVar.GetSimVarValue("E:ZULU TIME", "seconds");
          this.setupLanding = this.setup.landing;
          this.pluginFor = answer.route ? answer.route.id : null;
          // One that has all of the lines before it but that of the fuel
          // and payload, loaded since, see CockpitSetup.loadLate, is the
          // same set again.
          const goesOn =
            was[0].startsWith(SET_AGAIN_HEAD) &&
            was
              .slice(1)
              .every((l) => lines.includes(l) || l.startsWith(LOADS_NOT_TEXT));
          if (!again) {
            this.pluginEarlier = [];
            this.noteSetUp(answer.route, answer.setupPlan);
            loaded = lines.some(loads);
          } else if (!goesOn) {
            this.pluginEarlier = this.pluginEarlier.concat(was.slice(1));
          }
        } else if (answer.route && this.countsForNewest(answer.route)) {
          this.pluginFor = answer.route.id;
        }
        // In place of what the app put in.
        if (loaded) {
          this.noteSetUp(answer.route, answer.setupPlan);
          this.loader.forget();
        }
        this.setupDone = answer.setupDone;
        this.setupRun = answer.setupRun;
        // A set again loads none, and has no line of them.
        this.pluginLoads =
          lines.find((l) =>
            /^Fuel (?:and payload, SkyDemon's|(?:and payload )?only partly)/.test(
              l,
            ),
          ) || this.pluginLoads;
        this.showSetup(
          "The " +
            avionics +
            ": " +
            pluginSetupText(
              lines[0],
              zuluText(this.setupDoneAt),
              lines.slice(1),
            ),
          lines.slice(1),
          null,
          pluginSetupWarn(lines[0], lines.slice(1)),
          this.pluginEarlier,
          null,
          true,
        );
      } else if (avionics) {
        // Still loading the routes, but without what it did: it started
        // over, e.g. in a flight of its own, and sets up anew.
        this.setupDone = "";
        this.pluginEarlier = [];
        if (this.setupByPlugin) {
          this.showSetup("", [], null);
        }
      }
      // Else what the route plugin's did stays until the flight ends, see
      // leaveFlight, also once it no longer loads the routes, as it gave
      // up a route: the server then no longer says it.
    }

    /**
     * Notes route as the one whose fuel and payload the set-up shown was
     * to load, null where that isn't known. With a route plugin it is the
     * newest as its set-up was first seen, see takeSetup, which may be
     * saved since the set-up began: by plan, the number the plugin tells of
     * what it was to load, see loadsNumber, 0 from an older one. Where it
     * was other than route's, that is noted without them.
     * @param {ServerRoute | null} route
     * @param {number} [plan]
     */
    noteSetUp(route, plan) {
      const its = route ? loadsNumber(route) : 0;
      this.setUpPlan = plan || its;
      this.setUpLoads =
        route && this.setUpPlan !== its
          ? Object.assign({}, route, { loads: null })
          : route;
    }

    /**
     * Whether the set-up a route plugin told, of the route of pluginFor,
     * counts for route, the newest, too, without having told of it: a
     * route saved again, or another from the same start, loaded there
     * before the aircraft has flown, changes nothing it set, see
     * CockpitSetup.again, which tells where it does, and before it that it
     * waits to, for power, see CockpitSetup.pending.
     * @param {ServerRoute} route
     */
    countsForNewest(route) {
      return (
        this.pluginFor === null ||
        (this.pluginRoute.state === "loaded" &&
          !this.pluginState.includes(AGAIN_YET_TEXT) &&
          this.setupFlew() === false &&
          sameStart(route, this.setUpLoads) &&
          this.setup.whyNot(route) === "")
      );
    }

    /**
     * Shows what a cockpit set-up did: its summary and its lines, of the
     * app's own for the route of ID shownFor, null for none; warn: the
     * aircraft didn't take some of it; earlier, of a set again, what was
     * set before it, see setupEarlier; of, the ID of the route set up,
     * where that is another, see setUpAlready; byPlugin, whether it is a
     * route plugin's: told with the rest, as the page is made of all of it.
     * @param {string} summary
     * @param {string[]} lines
     * @param {string | null} shownFor
     * @param {boolean} [warn]
     * @param {string[]} [earlier]
     * @param {string | null} [of]
     * @param {boolean} [byPlugin]
     */
    showSetup(
      summary,
      lines,
      shownFor,
      warn = false,
      earlier = [],
      of = shownFor,
      byPlugin = false,
    ) {
      this.setupShownFor = shownFor;
      this.setupByPlugin = byPlugin;
      this.setupWarn = warn;
      this.setupEarlier = earlier;
      if (summary !== "" && !summary.startsWith(ARRIVAL_HEAD)) {
        this.setupWas = { summary, lines, warn, earlier, of };
      }
      this.setupStatus.set(summary);
      if (JSON.stringify(lines) !== JSON.stringify(this.setupLines.get())) {
        this.setupLines.set(lines);
      }
      this.refreshPage();
    }

    /**
     * Whether Load can load: on the ground, the newest route's loads, once
     * the page shows them, as the route shown may be an older one until
     * the sim found the newer one's facilities.
     */
    showCanLoad() {
      const d = this.details.get();
      const route = this.route;
      this.canLoad.set(
        !this.unreadable &&
          this.counts(route) &&
          !!route &&
          !!d &&
          resyncKey(d.route) === resyncKey(route) &&
          (d.route.loads || []).length > 0 &&
          onGround(),
      );
    }

    /**
     * Shows a route on the page when it changed, also its loads; the same
     * one's fuel and payload anew on the ground, see refreshPlan.
     * @param {ServerRoute | null} route
     */
    show(route) {
      const key = routeKey(route);
      const again = this.showAgainAt > 0 && Date.now() >= this.showAgainAt;
      if (key === this.shown && !again) {
        if (route && onGround()) {
          this.refreshPlan(true);
        }
        this.askBeside();
        return;
      }
      this.shown = key;
      this.showAgainAt = 0;
      if (!route) {
        this.details.set(null);
        return;
      }

      // What was loaded no longer is what is planned.
      const loads = loadsKey(route);
      if (loads !== this.shownLoads) {
        this.shownLoads = loads;
        this.sayLoad("", "");
      }

      // The fuel and payload shown go into the aircraft of now at once, as
      // Load's do, e.g. another one in a new flight: the details shown
      // may wait a minute or more for the facilities of the route.
      this.refreshPlan();

      this.facilitiesFor(route)
        .then(({ facs, idents, failed }) => {
          // Not when a newer answer came meanwhile.
          if (this.shown === key) {
            this.details.set({
              route,
              legs: legsOf(route, facs, idents),
              plan: safeLoadPlan(route),
            });
            this.askBeside();
            this.showCanLoad();
            this.refreshPage();
            if (failed) {
              this.showAgainAt = this.retryAt();
            }
          }
        })
        .catch((e) => {
          // Shown again once the lookup is tried again.
          if (this.shown === key) {
            this.showAgainAt = this.retryAt();
          }
          logError("route not shown", e);
        });
    }

    /**
     * Asks for the balance of the route shown, see BalanceAsker.follow, and for
     * the cruise measured of its aircraft, see CruiseBefore.follow.
     */
    askBeside() {
      const d = this.details.get();
      const version = this.connectVersion.get();
      this.balances.follow(d, version);
      if (d) {
        this.cruises.follow(version, this.measured.keeper.kept);
      }
    }

    /**
     * Works out the fuel and payload shown anew, as they go into the
     * aircraft of now, as Load's do: with each answer on the ground, as
     * the aircraft's tanks and stations may change, e.g. in its Mass &
     * balance. quiet: a failure isn't logged again, as it was when the
     * route was first shown.
     */
    refreshPlan(quiet) {
      const d = this.details.get();
      if (!d) {
        return;
      }
      const plan = safeLoadPlan(d.route, quiet);
      if (JSON.stringify(plan) !== JSON.stringify(d.plan)) {
        this.details.set(Object.assign({}, d, { plan }));
      }
    }

    /**
     * The sim's facilities of a route, looked up once per route: see
     * facilitiesOf.
     * @param {ServerRoute} route
     * @param {boolean} [fresh]
     * @returns {Promise<FacilitiesFound>}
     */
    facilitiesFor(route, fresh) {
      const facs = this.facs;
      const same = facs.id === route.id;
      const again =
        same && facs.retryAt > 0 && (fresh || Date.now() >= facs.retryAt);
      if (!same || again) {
        // A failed lookup is tried again from its retryAt on, or right
        // away when fresh, as for Send: one that failed for an airport
        // fails, one that failed for a navaid or waypoint has user
        // waypoints there meanwhile. Its user waypoints keep the idents
        // of the first.
        const names = same ? facs.names : pointNames(route);
        const found = facilitiesOf(this.facLoader, route, names);
        /** @type {RouteFacilities} */
        const tried = {
          id: route.id,
          names,
          found,
          retryAt: 0,
          waitMs: same ? facs.waitMs : 0,
          result: null,
        };
        this.facs = tried;
        const later = () => {
          tried.waitMs =
            tried.waitMs > 0
              ? Math.min(tried.waitMs * 2, LOOKUP_RETRY_MAX_MS)
              : LOOKUP_RETRY_MS;
          tried.retryAt = Date.now() + tried.waitMs;
        };
        found
          .then((r) => {
            tried.result = r;
            if (r.failed) {
              later();
            }
            this.resend(route);
          }, later)
          .catch((e) => {
            logError("not sent again", e);
          });
      }
      // Set with its route's ID, above or before.
      return /** @type {Promise<FacilitiesFound>} */ (this.facs.found);
    }

    /**
     * A route's name, see routeNameOf, by its facilities once they are
     * known, else its file's.
     * @param {ServerRoute} route
     */
    nameOf(route) {
      const facs = this.facs;
      return routeNameOf(
        route,
        facs.id === route.id && facs.result ? facs.result.facs : null,
      );
    }

    /**
     * A route's name once its facilities are looked up: see nameOf.
     * @param {ServerRoute} route
     */
    named(route) {
      return this.facilitiesFor(route).then(
        () => this.nameOf(route),
        () => route.name,
      );
    }

    /**
     * Sends route once more when it was sent by itself with positions for
     * the navaids and waypoints not found, now found, or wasn't sent as
     * its lookup failed, now done, if it is still the newest and the
     * aircraft still at its start: see offer. Called once its lookup is
     * done, and with each answer after, as SkyDemonConnect may not have
     * answered then: without its answer, or with one that can't be read,
     * there is no newest route to tell by, and the resend waits for the
     * next that can. Not between flights, as a lookup ends after the
     * flight was left: the next sends anew.
     * @param {ServerRoute} route
     */
    resend(route) {
      if (this.away || !inFlight() || this.unreadable) {
        return;
      }
      const facs = this.facs;
      const held = this.setupHeld;
      // The cockpit set-up held back for the points not found, see
      // sendNow, once a lookup after it is done, by what it found.
      if (
        held &&
        held.id === route.id &&
        facs.id === route.id &&
        facs.result &&
        facs.result !== held.result
      ) {
        if (this.avionics) {
          // The route plugin sets up instead.
          this.setupHeld = null;
        } else if (this.route && this.route.id === route.id) {
          this.setupHeld = null;
          this.setUp(route, facs.result.facs, this.flight);
        }
        // Else, without a route just then, e.g. as SkyDemonConnect
        // answered without one, it stays held: the next answer with the
        // route calls this again, see update.
      }
      // A route not sent yet, as its lookup failed, goes with positions
      // for the points still not found; one sent with them only once
      // they are.
      if (
        this.resendId !== route.id ||
        !this.route ||
        facs.id !== route.id ||
        !facs.result ||
        (facs.result.failed > 0 && this.sentId === route.id)
      ) {
        return;
      }
      this.resendId = null;
      if (this.route.id === route.id && !this.avionics && atStart(route)) {
        console.log(
          "[SkyDemonConnect] " +
            this.nameOf(route) +
            (this.sentId === route.id
              ? " sent again with its points"
              : " sent, looked up again"),
        );
        this.send(
          route,
          true,
          this.sentId === route.id
            ? "sent by itself again with its points"
            : "sent by itself at its start, looked up again",
        );
      }
    }

    /** When the newest route's failed lookup is tried again. */
    retryAt() {
      return this.facs.retryAt || Date.now() + LOOKUP_RETRY_MS;
    }
