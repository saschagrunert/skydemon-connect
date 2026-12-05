  /**
   * The newest route as the page shows it: its legs, see legsOf, and its
   * fuel and payload as they would go into the aircraft, see
   * safeLoadPlan.
   * @typedef {{ route: ServerRoute, legs: ReturnType<typeof legsOf>, plan: ReturnType<typeof safeLoadPlan> }} RouteDetails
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
      this.loader = new Loader(
        (route) => this.nameOf(route),
        (text, style) => this.notify(text, style),
        () => this.flight,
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
      // it went in importStatus; the route saved is asked for at once.
      this.importer = new SimBriefImporter(() => this.pollNow());
      this.importStatus = this.importer.status;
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
      // send, if by itself at its start, also should a tap on Send make
      // it the pilot's, see setUp. setupStatus says how it went, its
      // summary, and setupLines all it did, of the route setupShownFor
      // while that is the newest, or, setupByPlugin, what the route
      // plugin's did, see takeSetup. setupSwitch is the page's switch,
      // which SkyDemonConnect keeps, see CockpitSwitch.
      this.setup = new CockpitSetup();
      /** @type {string | null} */
      this.setupFor = null;
      this.setupStatus = sdk.Subject.create("");
      /** @type {Subject<string[]>} */
      this.setupLines = sdk.Subject.create(/** @type {string[]} */ ([]));
      /** @type {string | null} */
      this.setupShownFor = null;
      this.setupByPlugin = false;
      this.setupSwitch = new CockpitSwitch((on) => {
        this.setup.on = on;
      });
      // taxiChecked: the fuel and payload were checked before take-off in
      // this flight, and taxiStatus says what differed, see checkTaxi.
      this.taxiChecked = false;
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
      // load goes only into the flight it was for.
      this.flight = 0;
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
          // one once its own are.
          const d = this.details.get();
          const t = this.tracker.tick(d ? d.route : null);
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
      // After a load, what the aircraft weighs as it changes, e.g. as fuel
      // burns: it never throws.
      this.weigh();
      setTimeout(() => this.tick(), TICK_MS);
    }
