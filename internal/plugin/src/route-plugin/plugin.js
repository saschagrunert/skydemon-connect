  // How many routes' names are kept: see named and keptNames.
  const MAX_NAMES = 20;

  /**
   * Sets key to value in map, as its newest: the oldest goes past
   * MAX_NAMES.
   */
  function remember(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > MAX_NAMES) {
      map.delete(map.keys().next().value);
    }
  }

  /**
   * A load handed to the avionics: late once it took too long, taken
   * once a newer load or flight took over, loader v2's route loader of
   * it, to cancel: see loadV2.
   * @typedef {{ late: boolean, taken: boolean, loader: FlightPlanRouteLoader | null }} LoadRun
   */

  class SkyDemonConnectRoutePlugin extends sdk.AvionicsPlugin {
    onInstalled() {
      starting("route-plugin", () => this.install());
    }

    /**
     * Finds the avionics, and in the instrument of theirs that loads the
     * routes, asks SkyDemonConnect for them from then on.
     */
    install() {
      // null only for avionics not known, of which nothing else runs.
      /** @type {Avionics} */
      this.avionics = /** @type {Avionics} */ (avionicsOf(this.binder));
      if (!this.avionics) {
        console.error(
          "[SkyDemonConnect] avionics not known, plugin not run: the EFB app" +
            " sends the routes",
        );
        reportStart("route-plugin", "avionics not known, plugin not run");
        return;
      }
      const avionics = this.avionics.name;
      // Once, in each of their instruments, before anything else may use
      // them.
      console.log(hooksLine(avionics, this.avionics.hooks));
      // fuel follows the fuel on board for the avionics' fuel totalizer,
      // by their binder's event bus, read as it looks: see FuelWatch.
      // fuelError: the error the look before failed with, "" without;
      // fuelLine: the line of its last set in this flight, see lookFuel,
      // "" for none, or none since the set-up's own.
      /** @type {FuelWatch} */
      this.fuel = new FuelWatch(avionics, this.avionics.totalizer, () => {
        const binder = this.binder;
        return (binder && binder.bus) || null;
      });
      this.fuelError = "";
      this.fuelLine = "";
      this.watchFuel();
      if (!this.avionics.here) {
        console.log(
          "[SkyDemonConnect] route plugin not run here: " +
            (this.avionics.why ||
              "another of the " + avionics + "'s instruments loads the routes"),
        );
        return;
      }
      // Of the one instrument that asks SkyDemonConnect, for its log too.
      keepHooks(this.avionics.hooks);
      if (!this.avionics.loads) {
        const why = "no route loader in the " + avionics + ", plugin not run";
        console.error("[SkyDemonConnect] " + why);
        reportStart("route-plugin", why);
        return;
      }
      // The G1000 v1 has no route loader: see loadV1. The others are v2.
      this.version =
        avionics !== "G1000" ||
        (garmin && garmin.GarminPrimaryFlightPlanRouteLoader)
          ? "v2"
          : "v1";
      // The requests name the avionics, but for the G1000's.
      this.url =
        ROUTE_URL +
        (this.avionics.client
          ? "&client=" + queryValue(this.avionics.client)
          : "");
      // Whether another instrument changes the flight plan as a whole:
      // see idle.
      /** @type {{ (): boolean, clear?: () => void }} */
      this.busy = this.avionics.elsewhere
        ? syncedBatches(this.fms())
        : () => false;
      // lastId is the route last loaded or asked about, pending the one a
      // dialog asks about. asked counts the dialogs opened, so that only
      // the latest one's answer loads pending. deferred is the route not
      // asked about yet as the avionics ask a question of their own, the
      // G1000's, the G3000's or the G3X Touch's, askNext that route where
      // its load would have asked, see askOrDefer, and dialog and
      // dialogInput the G1000's dialog and the input of our last question
      // in it: see dialogBusy and askAgain.
      // pickSeen is the save, see saveOf, of the route the pilot last
      // picked in SkyDemonConnect, so that each pick counts once: see
      // isNew.
      this.lastId = null;
      /** @type {string | null} */
      this.pickSeen = null;
      this.pending = null;
      /** @type {number} */
      this.asked = 0;
      this.deferred = null;
      /** @type {string | null} */
      this.askNext = null;
      this.dialog = null;
      this.dialogInput = null;
      // A route saved before the flight, by its savedAt, is often an old
      // one, for another airport: only offered near its start. startedAt
      // is when the flight started; first, that no answer came yet, tells
      // without savedAt. askFrom is when a flight after the first asks
      // first, see newFlight: the first waits in the constructor.
      this.startedAt = Date.now();
      /** @type {number} */
      this.askFrom = 0;
      this.first = true;
      // simFlight is the sim's flight its answers told last in this
      // flight, null for none yet: one that changes is a flight MSFS
      // restarted, see pollOnce.
      /** @type {number | null} */
      this.simFlight = null;
      // waiting: the route last offered waits for the aircraft's position,
      // or, forStart, for the aircraft at its start, { first, forStart,
      // asked }, first as offer had it, asked: it was asked about
      // elsewhere, see askOrDefer; null when it doesn't: see recheck.
      // seen: whether the aircraft has flown in this flight, see
      // flightSeen. blocks: its block times, as the EFB app's pilot log
      // tells them, looked at every BLOCKS_MS, see watchBlocks, by which
      // a turnaround after a landing sets up anew, see setupFlew.
      this.waiting = null;
      /** @type {FlightSeen} */
      this.seen = notFlown();
      // elsewhere is the ID of the route offered while it is no route for
      // this flight, see startsElsewhere, null else: its destination isn't
      // preset, see presetArrival, and the airport where the aircraft
      // stands sets up instead, see setUpAirport.
      /** @type {string | null} */
      this.elsewhere = null;
      // firstRoute: the ID of the flight's first route, which alone may be
      // none for it, see offer, null before one came; decidedPos: where
      // the aircraft stood as which route counts was last decided, at the
      // flight's first answer, in a turnaround or after a move, see
      // movedOnGround, null before.
      /** @type {{ lat: number, lon: number } | null} */
      this.decidedPos = null;
      // movePending: a move on the ground is decided with the first
      // answer that tells, see pollOnce; moveRestarted: a set-up done
      // before it started over, see CockpitSetup.moved; liftPending: so
      // is a takeoff after a long stand on blocks with the engines
      // running, which blocks tells of between two polls, see
      // watchBlocks and decideLifted.
      this.movePending = false;
      this.moveRestarted = false;
      this.liftPending = false;
      // liftedAt: when the aircraft took off so, by Date.now, 0 before:
      // a route saved since counts for that flight, see decideLifted.
      /** @type {number} */
      this.liftedAt = 0;
      // liftRetry: the save of the route decideLifted asked about, see
      // saveOf, until answered: should the ask fail, asked again by offer,
      // not taken as one saved before the flight; null without. dealt:
      // the save of the route last loaded or answered, LOAD or KEEP, and
      // the landing, as blocks counts them, it was then, { key, landing },
      // null before: not asked about again after a takeoff from that
      // stand, see dealtAtStand.
      /** @type {string | null} */
      this.liftRetry = null;
      /** @type {{ key: string, landing: number } | null} */
      this.dealt = null;
      // chosen: the ID of the route the pilot last had loaded, with LOAD
      // or a tap in the EFB app, and the landing it was then, as in dealt,
      // null for none and once the aircraft moved on the ground: see chose.
      /** @type {{ id: string, landing: number } | null} */
      this.chosen = null;
      /** @type {string | null} */
      this.firstRoute = null;
      /** @type {Blocks} */
      this.blocks = new Blocks(
        (name, unit) => SimVar.GetSimVarValue(name, unit),
        (held) => {
          if (held) {
            this.liftPending = true;
            this.liftedAt = Date.now();
            this.setup.nextFlight();
          }
        },
      );
      // failures counts the requests in a row SkyDemonConnect didn't
      // answer, toldDown is what the MFD said of it, "" for nothing.
      /** @type {number} */
      this.failures = 0;
      this.toldDown = "";
      // pollTimer is the next poll's timer, null while none waits, see
      // pollIn.
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.pollTimer = null;
      this.warned = false;
      // unreadable: the MFD and the log said that SkyDemonConnect's
      // answer can't be read, once until one can.
      this.unreadable = false;
      // retried is the save of a route, see saveOf, asked for again after
      // a failed load; failedSave the save of one not loaded, as it failed
      // again or wasn't offered, offered again when saved anew.
      this.retried = null;
      this.failedSave = null;
      // askFailed is the save of the route whose question last failed to
      // show, see saveOf, and when to offer it again, at, Infinity once
      // it was, until it is answered: see notOffered. null without.
      /** @type {{ id: string, savedAt: number, key: string, at: number } | null} */
      this.askFailed = null;
      // confirmed is the save of a route the pilot chose LOAD for whose
      // load failed, and whether that load was to set up the cockpit:
      // tried again without asking again. declined is the save of the
      // route last asked about that the pilot answered with KEEP, moved
      // on as the same route is saved again, see noteRoute, null without: a
      // turnaround, or its start, asks about it again rather than
      // loading it by itself, see armAtStart and offer.
      /** @type {{ key: string, setup: boolean } | null} */
      this.confirmed = null;
      /** @type {{ id: string, savedAt: number, key: string } | null} */
      this.declined = null;
      // tapped is the save of the route last loaded with a tap in the EFB
      // app, until it is, or LOAD or KEEP is answered: see loadWanted.
      /** @type {string | null} */
      this.tapped = null;
      // routeTold is what became of the route last offered or loaded, for
      // the EFB app's page and the tray, null for nothing to say: see
      // tells and toldQuery.
      /** @type {{ id: string, state: string, text: string } | null} */
      this.routeTold = null;
      // setup sets up the cockpit for setupFor, the route last loaded by
      // itself at its start, also should it be asked about after all over
      // another's flight plan there, until it is offered away from it or
      // its load fails, or with LOAD on the ground before it got there, see
      // answered: see setUp. setupDone is what it did, for the EFB
      // app's page, which SkyDemonConnect hands on, "" for nothing yet in
      // this flight: see pollUrl. It looks up a departure not found
      // again with the FMS's facility loader.
      /** @type {CockpitSetup} */
      this.setup = new CockpitSetup(() => {
        const fms = this.fms();
        return fms && fms.facLoader ? fms.facLoader : null;
      });
      // The set-up sets the avionics' fuel totalizer once it loaded the
      // fuel, see fuelTotalizer. setupRuns counts the set-ups running,
      // see saySetup, with their loads and sets again, while which the
      // fuel watch sets none, see lookFuel.
      this.setup.totalizer = () => this.fuelTotalizer();
      /** @type {number} */
      this.setupRuns = 0;
      // And steps the avionics' altitude select away and back where it
      // isn't initialised, see altSelectInitialized.
      this.setup.altInitialized = () => this.altSelectInitialized();
      // Why a tap's set-up left what was set up as it is, once it waited.
      this.setup.onNotAnew = (why) => {
        message("Cockpit not set up anew: " + why, true);
      };
      // altSelect: what the avionics' event bus, bus, last told of their
      // altitude select, see altSelectInitialized.
      /** @type {{ bus: EventBus | null, initialized: boolean | null }} */
      this.altSelect = { bus: null, initialized: null };
      /** @type {string | null} */
      this.setupFor = null;
      // setupDone is what the last set-up did, "" for nothing yet, and
      // setupRun its number, setupPlan that of the fuel and payload it was
      // to load, see notePlan, and setupSaid its summary, the MFD's, see
      // saySetup.
      this.setupDone = "";
      this.setupSaid = "";
      /** @type {number} */
      this.setupRun = 0;
      this.setupPlan = 0;
      // power: the bus whose power topic is listened to, null before, and
      // what it last told, see listenPower; cut: the avionics' power went
      // off with a flight plan held, or while run, a load, ran, until it is
      // told whether they emptied the plan, see emptied, null else; unlit:
      // the question last open while their power was off, by asked, 0 for
      // none, see closedByPower. loading counts the loads running.
      /** @type {{ heard: EventBus | null, on: boolean | undefined }} */
      this.power = { heard: null, on: undefined };
      /** @type {{ run: LoadRun | null } | null} */
      this.cut = null;
      /** @type {number} */
      this.unlit = 0;
      /** @type {number} */
      this.loading = 0;
      // reason is why SkyDemonConnect last said it has no route, "" for
      // none: see because.
      this.reason = "";
      // names are the routes' names by their ID, once their airports are
      // known: see routeName.
      /** @type {Map<string, string>} */
      this.names = new Map();
      // lookups are those of the names running, by the routes' ID: see
      // lookUpName.
      /** @type {Map<string, Promise<Error | null>>} */
      this.lookups = new Map();
      // kept are the names of the routes' points as they first came, by
      // their ID: see keptNames.
      /** @type {Map<string, (string | undefined)[]>} */
      this.kept = new Map();
      // loads runs one load after the other: v1's is many steps. flight
      // counts the flights, see newFlight: a load goes only into the one
      // it was for. inLoader is done once the G1000 is done with the
      // last load handed to it, at most after LOADER_MS; run is that
      // load's, run.late once it took too long, run.taken once a newer
      // load or flight took over: see loadV2.
      /** @type {number} */
      this.flight = 0;
      /** @type {Promise<unknown>} */
      this.inLoader = Promise.resolve();
      /** @type {LoadRun | null} */
      this.run = null;
      /** @type {Promise<unknown>} */
      this.loads = Promise.resolve();
      // ownLoaded is done once the G1000 has loaded its own route, ownPlan
      // then that flight plan, as planSignature has it, null until then:
      // see foreignPlan.
      this.ownPlan = null;
      this.ownLoaded = this.ownSettled();
      console.log(
        "[SkyDemonConnect] route plugin installed in the " +
          (avionics === "G1000" ? "G1000 " + this.version : avionics),
      );
      // startLate: the flight's start wasn't seen within START_MS.
      // loadedPlan is the route last loaded, { id, plan, route }, plan as
      // planSignature has it once loaded, route as routeSignature does.
      // loaded is the route last loaded and its plan, as resolve made it,
      // { route, plan, text }, text what the MFD said of it, null before:
      // a turnaround sets it up by them, see turnaroundRearm.
      this.startLate = false;
      this.loadedPlan = null;
      this.loaded = null;
      this.watchBlocks();
      this.watchFlights();
      flightStarted()
        .then(() => {
          this.startedAt = Date.now();
          // Its reset came as the instrument loaded, before the flight.
          this.setup.flightStarts();
        })
        .catch((e) => {
          this.startLate = true;
          console.error(
            "[SkyDemonConnect] flight start not seen: " + errorText(e),
          );
        })
        .then(() => sleep(AFTER_START_MS))
        .then(() => this.poll());
    }

    // The G3000's GTC calls these of each of its plugins, the G3X Touch
    // onInit, as their abstract plugins have them: none does anything.
    onInit() {}

    registerGtcViews() {}

    getKnobStateOverrides() {
      return null;
    }

    getLabelBarHandlers() {
      return null;
    }

    onGtcInteractionEvent() {
      return false;
    }

    /**
     * The FMS of the flight plan the routes go to, see avionicsOf, null
     * without.
     */
    fms() {
      const binder = this.binder;
      return binder && binder.fms ? this.avionics.fms(binder) || null : null;
    }

    /**
     * The avionics' fuel totalizer, see CockpitSetup.totalizer, by their
     * event bus, the binder's, which syncs it to their other instruments,
     * e.g. the G3000's MFD, whose totalizer it is. null without. Its set
     * is the fuel watch's too, see FuelWatch.took, so that it doesn't set
     * it again.
     * @returns {FuelTotalizer | null}
     */
    fuelTotalizer() {
      return this.fuel.totalizer();
    }

    /**
     * Follows the fuel on board for the avionics' fuel totalizer, see
     * lookFuel, every POLL_MS, by a timer of its own, whether
     * SkyDemonConnect answers or not, in the instrument whose totalizer
     * it is, also where the route plugin isn't run there, e.g. a G3X
     * Touch's first display with an external navigator: one timer each,
     * started as the plugin is installed, which a look that fails
     * doesn't stop.
     */
    watchFuel() {
      if (!this.avionics.totalizer.here) {
        return;
      }
      setTimeout(() => {
        try {
          this.lookFuel();
        } finally {
          this.watchFuel();
        }
      }, POLL_MS);
    }

    /**
     * Looks at the fuel on board for the totalizer, see FuelWatch.look,
     * in a flight: held while a set-up of the route plugin runs, see
     * setupRuns, which loads the fuel and sets the totalizer itself, and
     * which a plugin that loads no routes has none of. Its line is in the
     * unit the route set up last shows fuel in, in gallons after the
     * airport alone, which has none, as before a set-up, and takes the
     * place of the set-up's own of the totalizer in what the EFB app's
     * page shows, see fuelLine. A look that fails is logged once for each
     * error in a row, see fuelError.
     */
    lookFuel() {
      try {
        if (inFlight()) {
          const setup = this.setup;
          const told = setup && setup.toldLast;
          const line = this.fuel.look(
            this.setupRuns > 0,
            told && !airportOnly(told.route) ? shownUnit(told.route) : "",
          );
          if (line && setup) {
            this.fuelLine = line;
            this.setupDone = withFuelLine(
              this.setupDone || "",
              line,
              this.avionics.name,
            );
          }
        }
        this.fuelError = "";
      } catch (e) {
        const why = errorText(e);
        if (why !== this.fuelError) {
          this.fuelError = why;
          console.error("[SkyDemonConnect] fuel on board not followed: " + why);
        }
      }
    }

    /**
     * Looks at the aircraft for its block times, see lookBlocks, every
     * BLOCKS_MS, by a timer of its own, whether SkyDemonConnect answers
     * or not, as often as the EFB app's pilot log does. A look with each
     * poll missed a short roll between two polls, which ends a stand on
     * blocks, where the EFB app saw it. A roll shorter than BLOCKS_MS
     * may still be seen by one of them only. One timer, started as the
     * plugin is installed, which a look that fails doesn't stop.
     */
    watchBlocks() {
      setTimeout(() => {
        try {
          this.lookBlocks();
        } finally {
          this.watchBlocks();
        }
      }, BLOCKS_MS);
    }

    /**
     * Looks at the aircraft for its block times, see Blocks.lookNow, in
     * a flight. A takeoff after a long stand on blocks with the engines
     * running is so told between two polls, and decided with the next
     * answer that tells, see liftPending.
     */
    lookBlocks() {
      if (inFlight()) {
        this.blocks.lookNow();
      }
    }

    /**
     * Whether the avionics' altitude select is initialised, see
     * CockpitSetup.altInitialized, as WT's AltitudeSelectManager
     * publishes it on their event bus, the binder's, synced to their
     * other instruments and cached, so that it is told at once to one
     * that subscribes late: until its first input that changes the
     * altitude, the PFD shows none selected and the autopilot arms no
     * altitude capture. null where it isn't told, e.g. without the bus.
     * @returns {boolean | null}
     */
    altSelectInitialized() {
      const binder = this.binder;
      const bus = binder && binder.bus;
      if (!bus || typeof bus.on !== "function") {
        return null;
      }
      if (this.altSelect.bus !== bus) {
        /** @type {{ bus: EventBus, initialized: boolean | null }} */
        const told = { bus, initialized: null };
        this.altSelect = told;
        bus.on(ALT_SELECT_INITIALIZED, (v) => {
          told.initialized = !!v;
        });
      }
      return this.altSelect.initialized;
    }

    /**
     * Starts over with each flight after the first the instrument sees,
     * should it outlive one, which loads, briefs or goes to the menu in
     * between, one MSFS restarted too, which SkyDemonConnect's answers
     * tell, see pollOnce, and with the first one if its start
     * came after START_MS: a route saved before it is then only loaded at
     * its start, and the G1000's own route is waited for again. Leaving
     * one ends it at once, see leaveFlight. Another state in between,
     * e.g. should a pause be one, starts nothing.
     */
    watchFlights() {
      const G = gameStates();
      const state = sdk.GameStateProvider && G && sdk.GameStateProvider.get();
      if (!state || typeof state.sub !== "function") {
        return;
      }
      const away = awayStates(G);
      let flying = false;
      let left = false;
      state.sub((s) => {
        if (s === G.ingame) {
          if (left || (!flying && this.startLate)) {
            left = false;
            this.startLate = false;
            this.newFlight();
          }
          flying = true;
        } else if (flying && away.includes(s)) {
          flying = false;
          left = true;
          console.log("[SkyDemonConnect] the flight left");
          this.leaveFlight();
        }
      }, true);
    }

    /**
     * Waits for the G1000's own route, see ownRouteLoaded, and notes the
     * flight plan it left as ownPlan, once it is done changing it. Never
     * fails.
     */
    async ownSettled() {
      const flight = this.flight;
      await ownRouteLoaded(this.version);
      const fms = this.fms();
      try {
        if (fms && fms.hasPrimaryFlightPlan()) {
          await idle(fms, this.busy);
          if (this.flight === flight) {
            this.ownPlan = planSignature(fms);
          }
        }
      } catch (e) {
        console.error(
          "[SkyDemonConnect] the G1000's route not noted: " + errorText(e),
        );
      }
    }

    /**
     * Whether the flight plan is one neither SkyDemonConnect nor the
     * G1000 loaded as the flight started, e.g. one typed in, one changed
     * since, or one another tool loaded, such as Navigraph's: then not
     * replaced without asking. An empty one, or one the FMS can't tell,
     * is none, as is, for route, the route before it of its file, flown,
     * see flownBefore; one it can't read, reading it throws, is asked
     * about, as it may be another's.
     * @param {ServerRoute | null} route
     */
    foreignPlan(fms, route) {
      let plan;
      try {
        plan = planLegs(fms);
      } catch (e) {
        console.error(
          "[SkyDemonConnect] flight plan's legs not read, asked first: " +
            errorText(e),
        );
        return true;
      }
      if (plan === null || plan === "" || plan === this.ownPlan) {
        return false;
      }
      if (this.loadedPlan && this.loadedPlan.plan === plan) {
        return false;
      }
      return !this.flownBefore(fms, route);
    }

    /**
     * Whether the flight plan is the route that route follows, see its
     * follows: SkyDemonConnect serves route as the next of its file once
     * the aircraft flew that one and stopped at route's start, 20 s of
     * the sim's time on the ground below 30 kt, so that flight is over.
     * The route loaded last, its legs as loaded but for the procedures
     * the pilot added or changed on the way, a departure, arrival or
     * approach, a hold, a Direct-To, and the legs the G1000 changes with
     * them, as routeSignature and sameRoute tell: any other change, e.g.
     * a waypoint added, or a plan for the next flight entered, is the
     * pilot's.
     * @param {ServerRoute | null} route
     */
    flownBefore(fms, route) {
      const before = this.loadedPlan;
      if (!route || !route.follows || !before || before.id !== route.follows) {
        return false;
      }
      return sameRoute(before.route, routeSignature(fms));
    }

    /**
     * Notes the flight plan a load of route that failed left, left as
     * loadNow has it, as route's where the load changed it, e.g. one that
     * threw midway, now and again once the load itself ends, e.g. one the
     * G1000 finished too late: its retry doesn't take the plan for
     * another's, see foreignPlan. Not once a newer load or flight took
     * over, nor when LOADER_MS is up without the load ending: a plan
     * changed meanwhile may be the pilot's, and the retry asks.
     * @param {ServerRoute} route
     */
    leftBy(route, left) {
      const note = () => {
        if (left.run.taken) {
          return;
        }
        try {
          const plan = planSignature(left.fms);
          if (plan !== left.before) {
            this.loadedPlan = { id: route.id, plan };
          }
        } catch (e) {
          console.error(
            "[SkyDemonConnect] the plan left not noted: " + errorText(e),
          );
        }
      };
      note();
      left.loading.then(note, note);
    }

    /**
     * Ends the flight before, as it is left, see watchFlights, and again
     * as the next one starts, see newFlight: its loads end at their next
     * step, a dialog still open loads nothing, the MFD's texts waiting
     * aren't shown, and the polls ask for no route in between, see
     * pollOnce.
     */
    leaveFlight() {
      // Our question of the flight left, should it still be open.
      this.closeDialog("the question of the flight before");
      this.pending = null;
      this.asked++;
      dropMessages();
      // The next flight's loads wait only for the G1000 to be done with
      // the last one's, should it still be: the others end at their next
      // step, see loadNow.
      this.flight++;
      if (this.run) {
        this.run.taken = true;
      }
      this.loads = this.inLoader;
    }

    /**
     * Forgets the flight before: see watchFlights, and pollOnce, as the
     * sim restarted the flight.
     */
    newFlight() {
      console.log("[SkyDemonConnect] a new flight");
      this.leaveFlight();
      this.startedAt = Date.now();
      // Its first request comes AFTER_START_MS later, as the first
      // flight's does after the constructor's wait.
      this.askFrom = this.startedAt + AFTER_START_MS;
      // Nor later, should a poll wait longer, e.g. RETRY_MS as
      // SkyDemonConnect didn't answer in the flight before: the EFB app
      // counts on it, see settleUntil there.
      if (this.pollTimer !== null) {
        clearTimeout(this.pollTimer);
        this.pollIn(AFTER_START_MS);
      }
      this.first = true;
      this.simFlight = null;
      this.lastId = null;
      this.deferred = null;
      this.askNext = null;
      this.seen = notFlown();
      this.elsewhere = null;
      this.firstRoute = null;
      this.decidedPos = null;
      this.movePending = false;
      this.moveRestarted = false;
      this.liftPending = false;
      this.liftedAt = 0;
      this.liftRetry = null;
      this.dealt = null;
      this.chosen = null;
      this.blocks.reset();
      this.retried = null;
      this.failedSave = null;
      this.askFailed = null;
      this.confirmed = null;
      this.declined = null;
      this.tapped = null;
      this.routeTold = null;
      this.setup.reset();
      this.setupFor = null;
      this.setupDone = "";
      this.fuelLine = "";
      this.cut = null;
      this.reason = "";
      this.unreadable = false;
      // Failed requests of the flight before count for nothing, as the
      // EFB app's: it asks anew from AFTER_START_MS on, not every
      // RETRY_MS, and says so again should SkyDemonConnect still not
      // answer, its text of the flight before dropped as it was left.
      this.failures = 0;
      this.toldDown = "";
      // The G1000 loads its own route again: not a change of the pilot's.
      this.loadedPlan = null;
      this.loaded = null;
      this.ownPlan = null;
      this.kept.clear();
      if (this.busy.clear) {
        this.busy.clear();
      }
      this.ownLoaded = this.ownSettled();
    }

    /**
     * The names of route's points as it first came in this flight, which
     * name its user waypoints, see pointNames, also when it is loaded
     * again after more names came; the latest few routes' are kept. The
     * EFB app keeps those of its own first answer, which may differ where
     * names came in between.
     * @param {ServerRoute} route
     */
    keptNames(route) {
      if (!this.kept.has(route.id)) {
        remember(this.kept, route.id, pointNames(route));
      }
      return this.kept.get(route.id);
    }

    /**
     * A route's name: see routeName, the file's until its airports are known.
     * @param {ServerRoute} route
     */
    nameOf(route) {
      return this.names.get(route.id) || route.name;
    }

    /**
     * Notes a route's name, the latest few routes'.
     * @param {ServerRoute} route
     */
    named(route, name) {
      remember(this.names, route.id, name);
    }

    /**
     * Finds the airports a route's name is of, to ask by it: see
     * routeName. Without, it keeps its file's. One lookup per route at a
     * time, which a load waits for rather than search again: see
     * loadNow. Never fails: the error, else null.
     * @param {ServerRoute} route
     */
    lookUpName(route) {
      const running = this.lookups.get(route.id);
      if (running) {
        return running;
      }
      const fms = this.fms();
      const points = route.points;
      const last = points[points.length - 1];
      if (
        this.names.has(route.id) ||
        !fms ||
        !fms.facLoader ||
        points.length < 2 ||
        !points[0].aerodrome ||
        !last.aerodrome
      ) {
        return Promise.resolve(null);
      }
      const lookup = (async () => {
        try {
          const departure = await nearestAirport(fms.facLoader, points[0]);
          const destination = await nearestAirport(fms.facLoader, last);
          this.named(route, routeName(route, departure, destination));
          return null;
        } catch (e) {
          console.log(
            "[SkyDemonConnect] " +
              route.name +
              ": no airports for its name: " +
              errorText(e),
          );
          return e;
        } finally {
          this.lookups.delete(route.id);
        }
      })();
      this.lookups.set(route.id, lookup);
      return lookup;
    }
