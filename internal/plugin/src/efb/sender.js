  /**
   * The newest route as the page shows it: its legs, see legsOf, and its
   * fuel and payload as they would go into the aircraft, see
   * safeLoadPlan.
   * @typedef {{ route: ServerRoute, legs: ReturnType<typeof legsOf>, plan: ReturnType<typeof safeLoadPlan> }} RouteDetails
   */

  /**
   * What the page shows by the flight, see Sender.refreshPage: phase,
   * "before" or "flight", see Sender.phaseNow; send, whether it offers
   * Send to avionics, see Sender.sendNeeded; load, why it offers Load
   * fuel and payload, null while it doesn't, see Sender.loadNeeded;
   * flight, the flight it is of, see Sender.flight.
   * @typedef {{ phase: string, send: boolean, load: string | null, flight: number }} PageState
   */

  /**
   * Asks SkyDemonConnect for routes, sends them to the avionics and loads
   * their fuel and payload. What it knows is for the app's page.
   */
  class Sender {
    constructor(bus, notifications) {
      this.facLoader = new sdk.FacilityLoader(
        sdk.FacilityRepository.getRepository(bus),
      );
      this.notifications = notifications || null;
      // status says what happened to the route in the avionics.
      this.status = sdk.Subject.create("Waiting for the flight to start");
      this.canSend = sdk.Subject.create(false);
      // sent: whether the newest route went to the avionics.
      this.sent = sdk.Subject.create(false);
      // details: the newest route as the page shows it, null without.
      /** @type {Subject<RouteDetails | null>} */
      this.details = sdk.Subject.create(null);
      this.canLoad = sdk.Subject.create(false);
      // loader loads the fuel and payload, and says how it went in
      // loadStatus, and what the aircraft weighs then in mass.
      // What the aircraft holds once a load ended is the cockpit set-up's
      // record of the fuel and payload, see CockpitSetup.loads.
      this.loader = new Loader(
        (route) => this.nameOf(route),
        (text, style) => this.notify(text, style),
        () => this.flight,
        () => this.setup.takeLoads(),
      );
      this.loadStatus = this.loader.status;
      this.mass = this.loader.mass;
      // files opens VATSIM's form or SimBrief's page: canFile, whether
      // there is a route to open them with, and fileStatus, what happened.
      this.files = new FileOpener();
      this.canFile = this.files.canFile;
      this.fileStatus = this.files.status;
      // creator makes a SkyDemon aircraft of the sim's on the PC: what
      // happened in createStatus, what it made in created.
      this.creator = new AircraftCreator();
      this.createStatus = this.creator.status;
      this.created = this.creator.result;
      // importer imports the latest SimBrief plan on the PC, and says how
      // it went in importStatus, or asks importQuestion; the route saved is
      // asked for at once.
      this.importer = new SimBriefImporter(() => this.pollNow());
      this.importStatus = this.importer.status;
      this.importQuestion = this.importer.question;
      // weather hands SkyDemonConnect the sim's METARs, for GDL90, while
      // its answers say it wants them, see pollOnce.
      this.weather = new SimWeather(() => this.facLoader);
      // connectVersion is SkyDemonConnect's version, as its answer read
      // last tells it, for the tools, "" for none, also once it is down.
      this.connectVersion = sdk.Subject.create("");
      // notices shows what SkyDemonConnect tells the pilot while MSFS
      // runs, as notifications.
      this.notices = new PcNotices((text, style, title) =>
        this.notify(text, style, title),
      );
      // live and times: the tracker's, live null when there is nothing.
      this.tracker = new Tracker((name, unit) =>
        SimVar.GetSimVarValue(name, unit),
      );
      /** @type {Subject<Live | null>} */
      this.live = sdk.Subject.create(null);
      this.times = sdk.Subject.create(this.tracker.times);
      this.tracking = false;
      this.timesShown = "";
      // route is the newest route, lastId the one last sent or offered.
      /** @type {ServerRoute | null} */
      this.route = null;
      this.lastId = null;
      // sentId is the route last sent to the avionics, and pending the
      // send queued last, { id, auto, said, status }, until it is done,
      // null without: auto while it goes by itself, until a tap on Send
      // makes it the pilot's, see sendNewest; said and status what the
      // page said before it.
      this.sentId = null;
      this.pending = null;
      // resendId is the route sent by itself with positions for navaids
      // and waypoints not found, sent once more when they are, and
      // setupHeld its cockpit set-up held back until then, see sendNow:
      // { id, result }, the lookup's result it was sent with, null
      // without.
      this.resendId = null;
      /** @type {{ id: string, result: FacilitiesFound | null } | null} */
      this.setupHeld = null;
      // setup sets up the cockpit for setupFor, the route of the last
      // send, by itself at its start or with a tap on Send, which sets up
      // anew, see setUp and setUpAnew. setupStatus says how it went and
      // when, see setupText, and setupLines all it did, of the route
      // setupShownFor while that is the newest, or, setupByPlugin, what
      // the route plugin's did, see takeSetup; setupWarn: the aircraft
      // didn't take some of it, see showSetup. setupSwitch is the page's
      // switch, which SkyDemonConnect keeps, see CockpitSwitch.
      this.setup = new CockpitSetup(() => this.facLoader);
      // Why a tap on Send didn't set up anew, once its set-up waited.
      this.setup.onNotAnew = (why) => this.sayNotAnew(why);
      // Load, or a load again, running: a set-up waits for it.
      this.setup.loading = () => this.loader.loading;
      /** @type {string | null} */
      this.setupFor = null;
      // setupWhy: why setupFor is set up, for the log, see send.
      this.setupWhy = "";
      this.setupStatus = sdk.Subject.create("");
      /** @type {Subject<string[]>} */
      this.setupLines = sdk.Subject.create(/** @type {string[]} */ ([]));
      /** @type {string | null} */
      this.setupShownFor = null;
      this.setupByPlugin = false;
      this.setupWarn = false;
      // setupState is what a cockpit set-up does while it hasn't said
      // what it did, or why it didn't set up, its first line a summary,
      // "" for nothing: the app's own, see CockpitSetup.state, or the
      // route plugin's, pluginState, see showSetupState.
      this.setupState = sdk.Subject.create("");
      this.pluginState = "";
      // resyncFor is the route whose fuel and payload were looked at to
      // load again, see resync, and resyncWhy why they weren't, "" for
      // nothing to say; loadReport what that did, for the log, see
      // routeUrl.
      /** @type {string | null} */
      this.resyncFor = null;
      this.resyncWhy = "";
      this.loadReport = "";
      // setupDone is what the route plugin's set-up did, as last seen in
      // an answer, "" once an answer said nothing of it, and setupDoneAt
      // when that set-up was first seen, also once it read its values
      // again, see takeSetup.
      this.setupDone = "";
      this.setupDoneAt = "";
      // arrivalSaid is the line of the arrival presets last notified in
      // this flight, the app's own or a route plugin's, "" for none: see
      // sayArrival and notifyArrival.
      this.arrivalSaid = "";
      // setupsRunning counts the app's own set-ups tried that haven't
      // said yet how they went, see saySetup: one may have put its values
      // and loads in, not yet read back.
      this.setupsRunning = 0;
      // Turned on, the set-up of a route waiting for it tries at once,
      // see CockpitSetup.attempt, in a flight only.
      this.setupSwitch = new CockpitSwitch((on) => {
        this.setup.on = on;
        if (
          on &&
          this.setup.waiting &&
          !this.avionics &&
          !this.away &&
          inFlight()
        ) {
          const flight = this.flight;
          this.saySetup(
            this.setup.attempt(
              () => this.flight === flight && inFlight(),
              this.setupFlew(),
            ),
          );
        }
        this.refreshPage();
      });
      // taxiChecked: the fuel and payload were checked before takeoff in
      // this flight, or since the set-up started over after a landing,
      // taxiLanding, see CockpitSetup.landing, and taxiStatus says what
      // differed, see checkTaxi.
      this.taxiChecked = false;
      this.taxiLanding = 0;
      this.taxiStatus = sdk.Subject.create("");
      // A route saved before the flight, by its savedAt, is often an old
      // one, for another airport: only sent near its start. startedAt is
      // when the flight started; first, that no route was seen yet,
      // tells without savedAt.
      this.startedAt = Date.now();
      this.first = true;
      // waiting: the newest route, offered, waits for the aircraft's
      // position, or, start, for the aircraft at its start, or, saved
      // before the flight, for its next save, { first, position, start,
      // savedBefore }, first as offer had it; null when it doesn't: see
      // recheck. seen: whether the aircraft has flown in this flight, see
      // flightSeen, which ends a wait for its start.
      this.waiting = null;
      this.seen = notFlown();
      // avionics is the name of the avionics whose route plugin loads the
      // routes, e.g. the G1000, false without.
      this.avionics = false;
      // failures counts the requests in a row SkyDemonConnect didn't
      // answer, or answered with an error, see pollFailed; failing is
      // what the page says once it is down, null while it answers.
      this.failures = 0;
      this.failing = null;
      // unreadable: SkyDemonConnect's last answer couldn't be read, which
      // offers nothing to do with the route until one can, see pollOnce.
      this.unreadable = false;
      // pollTimer is the next poll's timer, null without; polling while a
      // poll asks, and pollAgain when pollNow asked meanwhile.
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.pollTimer = null;
      this.polling = false;
      this.pollAgain = false;
      // settleUntil: after SkyDemonConnect was back, a route plugin that
      // was down too asks again only RETRY_MS after its last request
      // failed, which may have taken FETCH_MS, and POLL_MS more to be
      // sure; until then no route goes out by itself, so as not to send
      // one the avionics are about to load. The plugin has the same
      // RETRY_MS and FETCH_MS. Only after DOWN_POLLS - 1 failed in a row:
      // the plugin asks as often as the app, so it may have failed one
      // more, and asks less often from DOWN_POLLS on only. But after any
      // when they began with the flight's first request, failedFirst: the
      // plugin asks from its own AFTER_START_MS on, before the app, and
      // may have failed DOWN_POLLS times before the app's first request.
      // firstAsk: the next request is the flight's first.
      this.settleUntil = 0;
      this.failedFirst = false;
      this.firstAsk = true;
      this.warned = false;
      // offered is the permanent notification of a route to send, offering
      // the ID of the route it is about while it is being made.
      this.offered = null;
      this.offering = null;
      // said is what the page says of the newest route.
      this.said = "";
      // away: no flight runs, or it has only just started.
      this.away = true;
      // facs are the sim's facilities at the newest route's points: see
      // noFacilities.
      this.facs = noFacilities();
      // shown is the answer the details are of, shownLoads its loads.
      // showAgainAt, if not 0, is when the same answer is shown again, as
      // its lookup failed.
      /** @type {string | null} */
      this.shown = "";
      this.showAgainAt = 0;
      this.shownLoads = "[]";
      // sends run one after the other. A load of fuel and payload, while
      // loading, runs on its own: it needs no lookup, which a send may
      // wait a minute or more for.
      this.queue = Promise.resolve();
      // sending is done once the avionics are done with the last send,
      // at most after SEND_MS.
      this.sending = Promise.resolve();
      // flight counts the flights started and left, so that a send or
      // load goes only into the flight it was for; flights those
      // started, which SkyDemonConnect logs, see routeUrl.
      this.flight = 0;
      this.flights = 0;
      // simFlight is the sim's flight its answers told last in this
      // flight, null for none yet: one that changes is a flight MSFS
      // restarted, see pollOnce.
      /** @type {number | null} */
      this.simFlight = null;
      // page: what the page shows by the flight, see refreshPage.
      /** @type {Subject<PageState>} */
      this.page = sdk.Subject.create(
        /** @type {PageState} */ ({
          phase: "before",
          send: false,
          load: null,
          flight: 0,
        }),
      );
    }

    start() {
      this.poll();
      this.tick();
    }

    /**
     * The tracker, each second of a flight; each flight starts over. A
     * flight left ends here, see leaveFlight, also between two polls, which
     * come every RETRY_MS while SkyDemonConnect doesn't answer: a flight
     * restarted in between is a new one at the next poll all the same.
     */
    tick() {
      try {
        if (!inFlight()) {
          if (!this.away) {
            this.leaveFlight();
          }
          if (this.tracking) {
            this.tracking = false;
            this.live.set(null);
          }
        } else {
          if (!this.tracking) {
            this.tracking = true;
            this.tracker.reset();
          }
          // The route shown, whose legs the live log goes on: a newer
          // one once its own are. Its points named as the avionics have
          // them, by which the tracker knows the GPS's waypoints.
          const d = this.details.get();
          const t = this.tracker.tick(
            d ? d.route : null,
            d && d.legs
              ? [d.legs.from].concat(d.legs.legs.map((l) => l.to))
              : null,
          );
          this.live.set(t.live);
          // A copy when they changed, so that a change is one.
          const times = JSON.stringify(t.times);
          if (times !== this.timesShown) {
            this.timesShown = times;
            this.times.set(Object.assign({}, t.times));
          }
          this.checkTaxi();
        }
      } catch (e) {
        console.error("[SkyDemonConnect] live log: " + errorText(e));
      }
      try {
        // After a load, what the aircraft weighs as it changes, e.g. as
        // fuel burns: it never throws.
        this.weigh();
        // A subscriber of the page's may throw: the tick goes on all the
        // same, else the live log, the block times and the taxi check
        // would stop for good.
        this.refreshPage();
      } catch (e) {
        console.error("[SkyDemonConnect] page: " + errorText(e));
      } finally {
        setTimeout(() => this.tick(), TICK_MS);
      }
    }

    /**
     * Works out anew what the page shows by the flight, see PageState, and
     * sets it where it changed, with what a cockpit set-up does, see
     * showSetupState: each second, see tick, and as a route, a send, the
     * cockpit set-up or its switch change.
     */
    refreshPage() {
      this.showSetupState();
      const was = this.page.get();
      /** @type {PageState} */
      const now = {
        phase: this.phaseNow(was),
        send: this.sendNeeded(),
        load: this.loadNeeded(),
        flight: this.flight,
      };
      if (
        now.phase !== was.phase ||
        now.send !== was.send ||
        now.load !== was.load ||
        now.flight !== was.flight
      ) {
        this.page.set(now);
      }
    }

    /**
     * The page's phase, was the one before: "flight" from the route's
     * start on, once a route was sent in this flight, by itself or with
     * a tap, or the cockpit set up, also by a route plugin, or once the
     * aircraft moved off blocks or has flown, as flightSeen tells, not
     * by a state the sim may still have from before the flight; then
     * until the flight ends, so that the page's parts change places once
     * a flight at most. "before" until then, and between flights.
     * @param {PageState} was
     */
    phaseNow(was) {
      if (this.away) {
        return "before";
      }
      if (was.phase === "flight" && was.flight === this.flight) {
        return "flight";
      }
      return this.sentId !== null ||
        this.setupStatus.get() !== "" ||
        this.seen.flew ||
        this.times.get().offBlocks !== null
        ? "flight"
        : "before";
    }

    /**
     * Whether the page offers Send to avionics without a tap on the
     * status line: for the newest route while it can send it, see
     * canSend, unless it was sent in this flight or is being sent. E.g.
     * one saved during the flight, or away from its start, or one a
     * route plugin gave up on, or whose send failed.
     */
    sendNeeded() {
      const route = this.route;
      return (
        !!route &&
        this.canSend.get() &&
        route.id !== this.sentId &&
        !(this.pending && this.pending.id === route.id)
      );
    }

    /**
     * Why the page offers Load fuel and payload without a tap on their
     * line, null where it doesn't: where it can load, see showCanLoad,
     * and the aircraft holds other fuel or payload as it taxies out, see
     * checkTaxi, "" as their line says so, or the cockpit set-up is off,
     * or didn't load them, as its lines say, the app's own or a route
     * plugin's, or hasn't yet, see setupLater. Not while the app's own is
     * about to or runs, see setupPending, nor once one loaded them, nor
     * once the app loaded the route's since, see Loader.putIn, nor once
     * the aircraft has flown.
     */
    loadNeeded() {
      const route = this.route;
      // Once flown, nothing loads them by itself: not offered, though
      // below their line, see SkyDemonConnectView.showParts. Again from
      // the landing on, as the set-up sets up anew in a turnaround.
      if (!route || !this.canLoad.get() || this.setupFlew() === true) {
        return null;
      }
      if (this.taxiStatus.get() !== "") {
        return "";
      }
      if (!this.setupSwitch.on.get()) {
        return "Cockpit set-up is off";
      }
      // About to set up anew, with a tap: not by what the set-up before
      // said of them.
      if (this.setupPending(route)) {
        return null;
      }
      // What a set-up did tells of this route's loads: a route plugin's
      // while it loads the routes, the app's own for this route. Not a
      // route plugin's that gave this one up, shown for the flight, of
      // the route it set up for.
      const told = this.setupByPlugin
        ? !!this.avionics
        : this.setupShownFor === route.id;
      if (this.setupStatus.get() !== "" && told) {
        const lines = this.setupLines.get();
        const not = lines.find((l) =>
          /^Fuel (?:and payload )?(?:not|only partly) loaded/.test(l),
        );
        if (not) {
          return not;
        }
        if (lines.some((l) => l.startsWith("Fuel and payload, SkyDemon's"))) {
          return null;
        }
      } else {
        const later = this.setupLater(route);
        if (later) {
          return later;
        }
      }
      // Loaded since, by Load or again by itself, see resync.
      const put = this.loader.putIn;
      if (put && put.key === loadsKey(route)) {
        return null;
      }
      return this.notLoadedText(route);
    }

    /**
     * Why the cockpit set-up didn't load route's fuel and payload, as
     * loadNeeded says it, where nothing else does: why the app's own
     * didn't set up, see CockpitSetup.state, or didn't load them again,
     * see resync; that it set up for an earlier route.
     * @param {ServerRoute} route
     */
    notLoadedText(route) {
      const not = "Not loaded by the cockpit set-up";
      const s = this.setup;
      if (this.resyncWhy && this.resyncFor === route.id) {
        return this.resyncWhy;
      }
      if (!this.avionics && s.state && !s.done) {
        return (
          not +
          ": " +
          s.state
            .split("\n")[0]
            .replace(/^Cockpit not set up: /, "")
            .replace(/^Cockpit set-up /, "it ")
        );
      }
      if (!this.avionics && s.over) {
        return not + ": it set up for an earlier route in this flight";
      }
      return not;
    }

    /**
     * Shows what a cockpit set-up does, see setupState: the route
     * plugin's, after its avionics' name, while it loads the routes and
     * hasn't said what it did, else the app's own while it hasn't, see
     * CockpitSetup.done.
     */
    showSetupState() {
      let text = "";
      if (this.avionics) {
        if (!this.setupByPlugin && this.pluginState) {
          text = "The " + this.avionics + ": " + this.pluginState;
        }
      } else if (this.setupStatus.get() === "" && !this.setup.done) {
        text = this.setup.state;
      }
      if (text !== this.setupState.get()) {
        this.setupState.set(text);
      }
    }

    /**
     * What a poll asks: ROUTE_URL, with what the app's own cockpit set-up
     * does or did, see CockpitSetup.state, and what loading again did,
     * see resync, at most SETUP_DONE_MAX characters, the departure's
     * frequencies in the sim, see CockpitSetup.freqs, the flights started,
     * see flights, and, in a flight, the pilot log's last change of the
     * leg flown, see Tracker.note, and the GPS's waypoints, see
     * Tracker.gps, which SkyDemonConnect logs as they change, see
     * routeserver.logEFB; notes, what the set-up logged of how it set the
     * cockpit, see setupNote, which it logs a line each; and the notices
     * shown, see PcNotices.query.
     * @param {string[]} [notes]
     */
    routeUrl(notes) {
      // Whole lines, up to SETUP_DONE_MAX characters, what loading again
      // did kept, the set-up's last lines left out first.
      const tail =
        this.loadReport.length < SETUP_DONE_MAX ? this.loadReport : "";
      const room = SETUP_DONE_MAX - (tail ? tail.length + 1 : 0);
      let report = "";
      for (const line of this.setup.state.split("\n")) {
        if (line === "") {
          continue;
        }
        if (report.length + (report ? 1 : 0) + line.length > room) {
          break;
        }
        report += (report ? "\n" : "") + line;
      }
      if (tail) {
        report += (report ? "\n" : "") + tail;
      }
      return (
        ROUTE_URL +
        (report ? "&setup=" + queryValue(report) : "") +
        (this.setup.freqs ? "&freqs=" + queryValue(this.setup.freqs) : "") +
        (this.flights > 0 ? "&flight=" + this.flights : "") +
        this.trackerQuery() +
        notesQuery(notes || []) +
        this.notices.query()
      );
    }

    /**
     * What routeUrl tells of the pilot log in a flight, "" else: its last
     * change of the leg flown, and the idents of the GPS's last and next
     * waypoints, each at most GPS_IDENT_MAX characters, also without, so
     * that the log tells whether the avionics give them.
     */
    trackerQuery() {
      if (!this.tracking) {
        return "";
      }
      const t = this.tracker;
      return (
        (t.note ? "&leg=" + queryValue(t.note.slice(0, LEG_NOTE_MAX)) : "") +
        "&gpsPrev=" +
        queryValue(t.gps.prev.slice(0, GPS_IDENT_MAX)) +
        "&gpsNext=" +
        queryValue(t.gps.next.slice(0, GPS_IDENT_MAX))
      );
    }

    /**
     * What sets up the cockpit for route at its start, the aircraft not
     * flown yet, the set-up on, as loadNeeded says it, "" for
     * nothing: the route plugin, e.g. "The G1000 loads them at the
     * route's start", where it loads the routes, else the app's own, for
     * a route it sends by itself once the aircraft is there, see
     * recheck, with how far away that is.
     * @param {ServerRoute} route
     */
    setupLater(route) {
      if (this.avionics) {
        return "The " + this.avionics + " loads them at the route's start";
      }
      // Once a flight: set up for an earlier route, it loads none again,
      // as notLoadedText says.
      if (this.setup.over) {
        return "";
      }
      const w = this.waiting;
      if (w && w.start && route.id === this.lastId && positionKnown()) {
        return (
          "The cockpit set-up loads them at the route's start (" +
          Math.round(distanceFromStart(route) / METERS_PER_NM) +
          " NM away)"
        );
      }
      return "";
    }

    /**
     * Whether the app's own cockpit set-up is about to set up for route,
     * as it was sent, by itself at its start or with a tap, or runs:
     * while its send runs, while it waits to be sent again, see
     * setupHeld, while the set-up waits for the avionics' power, also to
     * set up anew after a set-up, see CockpitSetup.anew, not while it
     * waits for another reason, see CockpitSetup.why, and until it has
     * read back what it put in, see setupsRunning.
     * @param {ServerRoute} route
     */
    setupPending(route) {
      const s = this.setup;
      const p = this.pending;
      // Sent with a tap to set up anew, see CockpitSetup.anew.
      const tapped = !!s.waiting && !!s.waiting.renew;
      return (
        !this.avionics &&
        s.on &&
        (this.setupsRunning > 0 ||
          ((!s.over || tapped) &&
            ((!!p && p.id === route.id && this.setupFor === route.id) ||
              (!!this.setupHeld && this.setupHeld.id === route.id) ||
              (!!s.waiting && s.waiting.route.id === route.id && !s.why))))
      );
    }
