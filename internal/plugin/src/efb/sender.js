  /**
   * The newest route as the page shows it: its legs, see legsOf, and its
   * fuel and payload as they would go into the aircraft, see
   * safeLoadPlan. The pilot log by the avionics' flight plan, see logOf, is
   * one too, with left, the fuel SkyDemon planned to be left at each point,
   * null for none, marks, each point's mark, see MARK_TEXTS, "" without,
   * approach, where the approach begins, null without one, loaded, the SID
   * and the STAR, see LoadedProcedure, limits, those of their points and of
   * the approach's by their numbers, and planned, the totals of the route,
   * null where the points are still the route's.
   * @typedef {{ route: ServerRoute, legs: ReturnType<typeof legsOf>, plan: ReturnType<typeof safeLoadPlan>, left?: (number | null)[], marks?: string[], approach?: { at: number, name: string } | null, loaded?: LoadedProcedure[], limits?: Limit[], planned?: { nm: number, sec: number | null, fuel: number | null } | null }} RouteDetails
   */

  /**
   * What the page shows by the flight, see Sender.refreshPage: phase,
   * "plan", "cockpit" or "flight", by the page that fits it, see
   * Sender.phaseNow; send, whether it offers Send to avionics, see
   * Sender.sendNeeded; setUp, whether it offers Set
   * up the cockpit now, see Sender.setUpNeeded; load, why it offers Load
   * fuel and payload, null while it doesn't, see Sender.loadNeeded; later,
   * what loads them by itself, "" for nothing, see Sender.loadsLater;
   * asked, whether the avionics wait for the pilot, see Sender.pilotAsked;
   * asks, what the page says of a tap on Set up the cockpit now, and
   * loading, whether it says so of one on Load in the avionics, see
   * Sender.asking; of, what the set-up shown is of, see Sender.setupOf,
   * and told, whether it counts, see Sender.setUpSaid; missed, whether
   * load warns, see Sender.loadsMissed; flown, whether the aircraft has
   * flown, until a turnaround, see Sender.setupFlew; left, a number raised
   * once a flight, as an engine runs with the cockpit set, see
   * Sender.ready, else as the aircraft leaves the blocks, or takes off
   * without that seen, see Tracker.left; flight, the flight it is of, see
   * Sender.flight; swapped, that the newest route ends here, see
   * Sender.swapped; off, whether the avionics are off again before the
   * flight, see Sender.avionicsOff.
   * @typedef {{ phase: string, send: boolean, setUp: boolean, load: string | null, later: string, asked: boolean, asks: string, loading: boolean, of: string, told: boolean, missed: boolean, flown: boolean, left: number, flight: number, swapped: { text: string, warn: boolean } | null, off: boolean }} PageState
   */

  /**
   * What the page shows before a flight, see PageState.
   * @returns {PageState}
   */
  function firstPage() {
    return {
      phase: "plan",
      send: false,
      setUp: false,
      load: null,
      later: "",
      asked: false,
      asks: "",
      loading: false,
      of: "",
      told: false,
      missed: false,
      flown: false,
      left: 0,
      flight: 0,
      swapped: null,
      off: false,
    };
  }

  /** The sim's facility loader on the EFB's event bus. */
  function facLoaderOf(bus) {
    return new sdk.FacilityLoader(sdk.FacilityRepository.getRepository(bus));
  }

  /**
   * A subject of what the page shows, null until there is something.
   * @template T
   * @returns {Subject<T | null>}
   */
  function emptySubject() {
    return /** @type {Subject<T | null>} */ (sdk.Subject.create(null));
  }

  /**
   * What the Sender keeps of the flight about to begin, of a new flight:
   * checked, the landing since which the check before takeoff is, see
   * CockpitSetup.landing; rolled, whether that was once the aircraft moved,
   * not only as its engine ran; told, what its notification told that still
   * differs, see taxiKinds and Sender.sayTaxi; after, the landing, as Blocks
   * counts them, after which the flight was seen about to begin, see
   * Sender.ready, -1 before; since, since when by Date.now nothing of the
   * set-up is left to do, 0 while something is, for the route and loads of, a
   * resyncKey; set, whether that lasts, see Sender.lookReady.
   */
  function newBegins() {
    return {
      checked: 0,
      rolled: false,
      told: /** @type {string[]} */ ([]),
      after: -1,
      since: 0,
      of: "",
      set: false,
    };
  }

  /**
   * Asks SkyDemonConnect for routes, sends them to the avionics and loads
   * their fuel and payload. What it knows is for the app's page.
   */
  class Sender {
    constructor(bus, notifications) {
      this.facLoader = facLoaderOf(bus);
      this.notifications = notifications || null;
      // status says what happened to the route in the avionics.
      this.status = sdk.Subject.create("Waiting for the flight to start");
      this.canSend = sdk.Subject.create(false);
      // canSetUp: whether a tap on Set up the cockpit now sets it up, see
      // canSetUpNow; asker has a route plugin do it, or load the route.
      this.canSetUp = sdk.Subject.create(false);
      this.asker = new PluginAsker((text) => this.notify(text, "error"));
      // sent: whether the newest route went to the avionics.
      this.sent = sdk.Subject.create(false);
      // details: the newest route as the page shows it, null without.
      /** @type {Subject<RouteDetails | null>} */
      this.details = emptySubject();
      this.canLoad = sdk.Subject.create(false);
      // balances asks for its balance as planned.
      this.balances = new BalanceAsker();
      this.balance = this.balances.balance;
      // loader loads the fuel and payload, and says how it went in
      // loadStatus, its dot in loadMark, and what the aircraft weighs then
      // in mass. What the aircraft holds once a load ended is the cockpit
      // set-up's record of the fuel and payload, see CockpitSetup.loads.
      this.loader = new Loader(
        (route) => this.nameOf(route),
        (text, style) => this.notify(text, style),
        () => this.flight,
        () => this.setup.takeLoads(),
      );
      this.loader.legs = () => this.tracker.blocks.takeoffs.length;
      this.loadStatus = this.loader.status;
      this.loadMark = this.loader.mark;
      this.mass = this.loader.mass;
      // files opens VATSIM's form or SimBrief's page: canFile, whether
      // there is a route to open them with, and fileStatus, what happened,
      // its dot in fileMark; of a file of several, fileRoutes are its
      // routes they can be filled in with, and filePicked the number of the
      // one they open with, canUse whether that isn't the one handed out:
      // once it is, see useFileRoute, the route is asked for at once.
      this.files = new FileOpener(() => this.pollNow());
      this.canFile = this.files.canFile;
      this.fileStatus = this.files.status;
      this.fileMark = this.files.mark;
      this.fileRoutes = this.files.routes;
      this.filePicked = this.files.picked;
      this.canUse = this.files.canUse;
      // creator makes a SkyDemon aircraft of the sim's on the PC: what
      // happened in createStatus, its dot in createMark, what it made in
      // created.
      this.creator = new AircraftCreator();
      this.createStatus = this.creator.status;
      this.createMark = this.creator.mark;
      this.created = this.creator.result;
      // importer imports the latest SimBrief plan on the PC, and says how
      // it went in importStatus, its dot in importMark, or asks
      // importQuestion; the route saved is asked for at once.
      this.importer = new SimBriefImporter(() => this.pollNow());
      this.importStatus = this.importer.status;
      this.importMark = this.importer.mark;
      this.importQuestion = this.importer.question;
      // Whether it offers Open in SkyDemon, and how that went.
      this.canOpen = this.importer.canOpen;
      this.openStatus = this.importer.openStatus;
      this.openMark = this.importer.openMark;
      // weather hands SkyDemonConnect the sim's METARs, for GDL90, while
      // its answers say it wants them, see pollOnce, and keeps the
      // nearest for the Flight page, see tick.
      this.weather = new SimWeather(() => this.facLoader);
      // flightFis is the FIS where the aircraft flies, for the page Flight.
      this.flightFis = new FlightFis();
      // tanks tells when to change tanks in flight.
      this.tanks = new TankWatch((text, style) => this.notify(text, style));
      // connectVersion is SkyDemonConnect's version, as its answer read
      // last tells it, for the page, "" for none, also once it is down.
      this.connectVersion = sdk.Subject.create("");
      // notices shows what SkyDemonConnect tells the pilot while MSFS
      // runs, as notifications.
      this.notices = new PcNotices((...said) => this.notify(...said));
      // live and times: the tracker's, live null when there is nothing.
      this.tracker = new Tracker(readSim);
      /** @type {Subject<Live | null>} */
      this.live = emptySubject();
      // log is the pilot log by the avionics' flight plan, or with SimBrief's
      // SID and STAR, see flownLog, null while that is the route as loaded, see
      // PlanLog; planTold what the route plugin told of it last, and when it
      // was last heard, and procedures its SID and STAR, with the limits, as
      // text, see proceduresOf, "" for none: for the page Plan too, which shows
      // the two beside those SimBrief planned.
      /** @type {Subject<RouteDetails | null>} */
      this.log = emptySubject();
      this.planLog = new PlanLog();
      this.planTold = { text: "", procedures: "", approach: "", at: 0 };
      this.procedures = sdk.Subject.create("");
      // approach is the approach loaded in the avionics, told behind those,
      // for the page Flight near it, null without: see lookAtApproach.
      this.approachCheck = new ApproachCheck();
      /** @type {Subject<ApproachShown | null>} */
      this.approach = emptySubject();
      this.times = sdk.Subject.create(this.tracker.times);
      // measured sums up the flight after its landing, and flown is that,
      // null before.
      /** @param {{ lat: number, lon: number }} at */
      const here = (at) => this.airportAt(at);
      const needed = () => this.fieldLooks.landings();
      this.measured = new Measured(this.tracker.read, here, needed);
      this.flown = this.measured.flown;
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
      // startRoute is the last route that was the newest while the aircraft
      // was at its start, null without: see hasNext and planned.
      /** @type {ServerRoute | null} */
      this.startRoute = null;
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
      // tuner tunes a frequency tapped on the page, and says how it went
      // in tuned.
      this.tuner = new Tuner(this.setup);
      this.tuned = this.tuner.tuned;
      this.tieSetup();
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
      // setupEarlier: what the set-up before a set again shown did, and
      // the sets again since, line by line: that one tells only what
      // changed, see saySetup. setupLanding: the landing, as
      // CockpitSetup.landing counts them, after which the set-up shown
      // ran, 0 before one, see setupPast. setUpPlan: the number of the fuel
      // and payload it was to load, see loadsNumber, 0 where that isn't
      // known, and setUpLoads their route, see noteSetUp. setupWas: what
      // was shown last, that the set-up of the route of ID of did, null of
      // a route plugin's, to be shown again, see setUpAlready, null
      // before. setupAt: when the app's own last told what it did, e.g.
      // "14:32Z", see saySetup, "" before.
      /** @type {string[]} */
      this.setupEarlier = [];
      this.setupLanding = 0;
      this.setupAt = "";
      /** @type {ServerRoute | null} */
      this.setUpLoads = null;
      this.setUpPlan = 0;
      /** @type {{ summary: string, lines: string[], warn: boolean, earlier: string[], of: string | null } | null} */
      this.setupWas = null;
      // setupState is what a cockpit set-up does while it hasn't said
      // what it did, or why it didn't set up, its first line a summary,
      // "" for nothing: the app's own, see CockpitSetup.state, or the
      // route plugin's, pluginState, see showSetupState.
      this.setupState = sdk.Subject.create("");
      this.pluginState = "";
      // pluginRoute is what the route plugin did with the newest route,
      // as the last answer told it, see pluginRouteText, and plan the number
      // of the fuel and payload it was to load last, see loadsEarly.
      this.pluginRoute = { state: "", text: "", chosen: false, plan: 0 };
      // resyncFor is the resyncKey of the route and loads looked at to
      // load again, see resync, and resyncWhy why they weren't, "" for
      // nothing to say; loadReport what that did, for the log, see
      // routeUrl.
      /** @type {string | null} */
      this.resyncFor = null;
      this.resyncWhy = "";
      this.loadReport = "";
      // setupDone is what the route plugin's set-up did, as last seen in
      // an answer, "" once an answer said nothing of it, setupRun the
      // number of that set-up, and setupDoneAt when that set-up was first
      // seen, in seconds of the sim's UTC, also once it read its values
      // again, see takeSetup.
      // pluginFor is the ID of the route that set-up counts for, see
      // countsForNewest, null where that isn't known, and pluginEarlier
      // its setupEarlier.
      this.setupDone = "";
      this.setupRun = 0;
      this.setupDoneAt = 0;
      /** @type {string | null} */
      this.pluginFor = null;
      /** @type {string[]} */
      this.pluginEarlier = [];
      // arrivalSaid is the arrival presets' line last notified in this
      // flight, "" for none: see sayArrival and notifyArrival.
      this.arrivalSaid = "";
      // setupsRunning counts the app's own set-ups tried that haven't said
      // how they went, see saySetup: what they put in may not be read back.
      this.setupsRunning = 0;
      this.setupSwitch = cockpitSwitch(this, "setup");
      this.loadsSwitch = cockpitSwitch(this, "loads");
      this.refuelSwitch = cockpitSwitch(this, "refuel");
      this.nextSwitch = cockpitSwitch(this, "next");
      this.bugSwitch = cockpitSwitch(this, "bug");
      // bugSaid is what the heading bug was last set to at takeoff or on
      // final in this flight, the app's own or a route plugin's, "" for
      // none, or once a set-up set it since: see sayHeadingBug.
      /** @type {Subject<string>} */
      this.bugSaid = sdk.Subject.create("");
      // courseSaid is alike what course, the app's own alone, set NAV1's to.
      this.course = new CourseFollow(this.setup);
      /** @type {Subject<string>} */
      this.courseSaid = sdk.Subject.create("");
      // taxiChecked: the fuel and payload were checked before takeoff in
      // this flight, or since the set-up started over after a landing, see
      // begins, and taxiStatus says what differed, see checkTaxi; taxiOf:
      // what was checked last, see taxiNow, null before.
      this.taxiChecked = false;
      /** @type {string | null} */
      this.taxiOf = null;
      // pluginLoads: what a route plugin's cockpit set-up last said it
      // loaded, of the fuel and payload, "" for nothing.
      this.pluginLoads = "";
      // begins is of the flight about to begin, see newBegins.
      this.begins = newBegins();
      // loadTurn: the landing whose turnaround was looked at to drop what
      // Load said, see dropLoadSaid.
      this.loadTurn = 0;
      this.taxiStatus = sdk.Subject.create("");
      // notConnected: what SkyDemonConnect's answer read last says of a
      // SkyDemon that isn't connected, "" for nothing; skyDemonStatus is
      // that from the engine start to the takeoff, for the page, see tick.
      this.notConnected = "";
      this.skyDemonStatus = sdk.Subject.create("");
      // A route saved before the flight, by its savedAt, is often an old
      // one, for another airport: only sent near its start. startedAt is
      // when the flight started; first, that no route was seen yet.
      this.startedAt = Date.now();
      this.first = true;
      // waiting: the newest route, offered, waits for the aircraft's
      // position, or, start, for the aircraft at its start, or, saved
      // before the flight, for its next save, { position, start,
      // savedBefore, notify, flown }, notify while the pilot is yet to be
      // told to tap Send to avionics, again once that notification was
      // withdrawn, see offerAgain, flown once it flew while waiting for
      // its start, see pollOnce; null when it doesn't: see recheck.
      // seen: whether the aircraft has flown in this flight, see
      // flightSeen, which ends a wait for its start, as the set-up takes
      // it, see setupFlew.
      /** @type {{ position?: boolean, start?: boolean, savedBefore?: boolean, notify?: boolean, flown?: boolean } | null} */
      this.waiting = null;
      this.seen = notFlown();
      // elsewhere is the ID of the newest route as it came while it is no
      // route for this flight, see decide and countRoute, null while it
      // is one, or none; decidedFor, the route that was decided on, null
      // for none. aircraft: what the aircraft holds while no route
      // counts, its fuel and mass, see ownLoads, null else.
      /** @type {string | null} */
      this.elsewhere = null;
      // elsewhereFrom: where the aircraft took off, where elsewhere was
      // decided so after a stand on blocks, see decide, null else: the
      // page tells how far from there it starts, see noRouteText.
      /** @type {{ lat: number, lon: number } | null} */
      this.elsewhereFrom = null;
      /** @type {string | null} */
      this.decidedFor = null;
      // firstFor: the flight's first route, by its ID, null before one came.
      /** @type {string | null} */
      this.firstFor = null;
      // decidedPos: where that was decided last, see decide, null before;
      // noneHere: no route then, none saved; elsewhereSaved: the savedAt
      // of elsewhere then, which counts once saved again. fromAirport and
      // toAirport name the flight without a route, see flightName, null
      // while not known; landedFor: the landing, as Blocks counts them,
      // toAirport is of; nameSeq counts the names started, see nameFrom.
      /** @type {{ lat: number, lon: number } | null} */
      this.decidedPos = null;
      this.noneHere = false;
      this.elsewhereSaved = 0;
      // sendTapped: the ID of the route last sent with a tap, and the
      // landing it was then, as Blocks counts them, null for none and once
      // the aircraft moved on the ground: see chose. pluginChose: the ID of
      // the route that counts as the route plugin tells so, see
      // followPlugin, null without.
      /** @type {{ id: string, landing: number } | null} */
      this.sendTapped = null;
      /** @type {string | null} */
      this.pluginChose = null;
      /** @type {string | null} */
      this.fromAirport = null;
      /** @type {string | null} */
      this.toAirport = null;
      this.landedFor = 0;
      this.nameSeq = 0;
      // keptFlown: the route flown, which the page still shows after a
      // turnaround where it doesn't count for what is flown next, see
      // shows, { id, takeoffs }, takeoffs as Blocks counted them then,
      // null without; reason: why the last answer had no route, or what the
      // page says while SkyDemonConnect is down, see noneKind.
      /** @type {{ id: string, takeoffs: number } | null} */
      this.keptFlown = null;
      // setUpThere: why the route sent sets up once it counts at its start
      // before the aircraft has flown, see armSentAtStart, "" where it
      // doesn't: "move", as a set-up done before a move on the ground
      // started over, see CockpitSetup.moved and pollOnce; "turnaround",
      // as it was no route for the flight as decided in one, see
      // turnedElsewhere; "tap", as it was sent with one away from its
      // start, as no route for the flight, see sendNow, which a move
      // keeps. Cleared as it sets up there, once the aircraft has flown,
      // and by another send, see send. movePending: the move is decided
      // with the next answer that tells, see decideMoved. countedRoutes:
      // the savedAt of each route that came to count in this flight, by ID,
      // e.g. with a tap, which a newer route coming and going doesn't undo,
      // see decide; a move or a turnaround forgets them. heldSeen: the
      // tracker's heldRestarts taken, see heldTurnaround; liftPending: one
      // is decided with the next answer that tells; liftedAt: when it took
      // off, by Date.now, 0 before, see decide.
      /** @type {"" | "move" | "turnaround" | "tap"} */
      this.setUpThere = "";
      this.movePending = false;
      this.heldSeen = 0;
      this.liftPending = false;
      /** @type {number} */
      this.liftedAt = 0;
      /** @type {Map<string, number>} */
      this.countedRoutes = new Map();
      this.reason = "";
      // noRoute: the flight's name, see flightName, while no route counts
      // for it, "" else, for the page.
      this.noRoute = sdk.Subject.create("");
      /** @type {Subject<OwnLoads | null>} */
      this.aircraft = sdk.Subject.create(/** @type {OwnLoads | null} */ (null));
      // avionics is the name of the avionics whose route plugin loads the
      // routes, e.g. the G1000, false without; pluginHad, the ID of the
      // last route it had in this flight, null without, see decideMoved.
      this.avionics = false;
      /** @type {string | null} */
      this.pluginHad = null;
      // failures counts the requests in a row SkyDemonConnect didn't
      // answer, or answered with an error, see pollFailed; failing is
      // what the page says once it is down, null while it answers.
      this.failures = 0;
      this.failing = null;
      // unreadable: SkyDemonConnect's last answer couldn't be read, which
      // offers nothing to do with the route until one can, and is logged
      // once until then, see pollOnce.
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
      // And after any while the route plugin loaded the routes, also while
      // the route is held for it: SkyDemonConnect may have quit again soon
      // after it started, the app answered once in between, which counts
      // its failures anew, and the plugin not, failed DOWN_POLLS in a row
      // across the two. And for PLUGIN_HOLD_MS after an answer that no
      // longer says that the route plugin loads the routes: SkyDemonConnect
      // may have just started again, without a request failed, and not
      // been asked by the plugin yet; 0 while the plugin loads them, see
      // pollOnce.
      // firstAsk: the next request is the flight's first.
      this.settleUntil = 0;
      this.failedFirst = false;
      this.firstAsk = true;
      this.warned = false;
      // offered is the permanent notification of a route to send, offering
      // the ID of the route it is about while it is being made.
      this.offered = null;
      this.offering = null;
      // said is what the page says of the newest route; sentSaid, what it
      // said of sentId as it was sent, and noneSaid, of one that is no
      // route for this flight, "" without: see sayCounts.
      this.said = "";
      this.sentSaid = "";
      this.noneSaid = "";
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
      this.shownLoads = "";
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
      // nextAirport is what the app's set-up of an airport alone waited
      // with last, see setupNext. landing is the landing the page tells,
      // as Blocks counts them, null for none, and landedNear where, see
      // landedAt.
      /** @type {SetupFor | null} */
      this.nextAirport = null;
      /** @type {number | null} */
      this.landing = null;
      /** @type {LandedAt | null} */
      this.landedNear = null;
      // steps: what a cockpit set-up still waits for, as setupSteps tells
      // it, null for none of its steps, see showSteps. page: what the
      // page shows by the flight, see refreshPage.
      this.setupSteps = new SetupSteps();
      /** @type {Subject<StepsShown | null>} */
      this.steps = sdk.Subject.create(/** @type {StepsShown | null} */ (null));
      /** @type {Subject<PageState>} */
      this.page = sdk.Subject.create(firstPage());
      // fieldLooks asks what the aircraft needs at the route's fields, for
      // fields, what the page shows of that, see FieldsShown, and called.
      this.fieldLooks = new FieldLooks(this);
      this.fields = this.fieldLooks.shown;
      this.called = this.fieldLooks.called;
      // taxiing finds whose frequencies the page shows while the aircraft
      // taxies in, in taxiIn.
      this.taxiing = new TaxiIn(this);
      this.taxiIn = this.taxiing.shown;
      // window hands the page over to its window in the PC's browser, and
      // does the taps there.
      this.window = new WindowFeed(this);
    }

    /** Ties the cockpit set-up to the page and to Load. */
    tieSetup() {
      // The next VOR's way is the pilot log's.
      this.setup.nextVor.way = () => this.wayAhead();
      // Why a tap on Send didn't set up anew, once its set-up waited.
      this.setup.onNotAnew = (why) => this.sayNotAnew(why);
      // Load, or a load again, running: a set-up waits for it.
      this.setup.loading = () => this.loader.loading;
      // Even a partial load by the set-up replaces the previous one.
      this.setup.onLoad = () => this.loader.forget();
      this.loader.landing = () => this.setup.landing;
    }

    /**
     * Turns the fuel and payload in the cockpit set-up on or off: what was
     * set up stays as it is.
     * @param {boolean} on
     */
    switchLoads(on) {
      this.setup.loadsOn = on;
      this.refreshPage();
    }

    /**
     * Turns the fuel at a stop on or off alike, see CockpitSetup.keepsFuel.
     * @param {boolean} on
     */
    switchRefuel(on) {
      this.setup.refuelOn = on;
      this.refreshPage();
    }

    /**
     * Turns the cockpit set-up on or off: on, that of a route waiting for
     * it tries at once, see CockpitSetup.attempt, in a flight only.
     * @param {boolean} on
     */
    switchSetup(on) {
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
    }

    start() {
      this.poll();
      this.tick();
    }

    /**
     * What the route plugin told of the avionics' flight plan, text "" for
     * the route as loaded, of its SID and STAR and of its approach: the last
     * still for PLAN_HOLD_MS while neither it nor SkyDemonConnect is heard,
     * e.g. as one of them starts again.
     */
    planHeard() {
      return Date.now() - this.planTold.at < PLAN_HOLD_MS
        ? this.planTold
        : { text: "", procedures: "", approach: "" };
    }

    /**
     * The pilot log for d by the avionics' flight plan, see PlanLog.look, or,
     * where no route plugin told of one in this flight nor may yet, with the
     * SID and the STAR of SimBrief's plan, see PlannedWay.
     * @param {RouteDetails} d
     * @param {Parameters<PlanLog["look"]>[3]} now
     */
    flownLog(d, now) {
      const { planLog, tracker } = this;
      const way = planLog.way;
      const planned =
        way.alone && this.planTold.at === 0
          ? way.look(d.route, tracker, planLog, now)
          : null;
      const { text, procedures } = planned || this.planHeard();
      const sure = !!planned && planned.sure;
      return planLog.look(d, text, tracker, now, procedures, sure);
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
            this.log.set(null);
            this.procedures.set("");
            this.approach.set(null);
          }
        } else {
          if (!this.tracking) {
            this.tracking = true;
            this.tracker.reset();
          }
          // The route shown, whose legs the live log goes on: a newer
          // one once its own are, the one flown while that is the next
          // route, see routeFlown. Its points named as the avionics have
          // them, by which the tracker knows the GPS's waypoints. None
          // that is no route for this flight, see countRoute: the block
          // times alone, as without a route.
          const d = this.followed();
          const heard = this.planHeard();
          this.procedures.set(heard.procedures);
          const t = this.tracker.tick(
            d ? d.route : null,
            d && d.legs
              ? [d.legs.from].concat(d.legs.legs.map((l) => l.to))
              : null,
            d ? (now) => this.flownLog(d, now) : undefined,
            d && d.legs ? d.legs : undefined,
          );
          this.setup.lookPower(this.tracker.blocks);
          this.setup.next.look();
          this.setup.nextVor.look();
          this.sayHeadingBug();
          // Taken off after a long stand on blocks with the engines
          // running: the next flight, whose route is decided anew.
          if (this.tracker.heldRestarts !== this.heldSeen) {
            this.heldSeen = this.tracker.heldRestarts;
            this.heldTurnaround();
          }
          // The METAR for the Flight page, those near looked up again every
          // minute meanwhile, with the runway its wind favours on the way
          // in: none before the engines run, as the live log. And the FIS
          // where the aircraft flies.
          if (t.live) {
            this.weather.gather(this.flight);
            const metar = this.fieldLooks.metar(d, t.live);
            t.live.metar = metar;
            favourRunway(t.live, this.fieldLooks.favourable(metar));
            t.live.fis = this.flightFis.here(
              planePosition(),
              SimVar.GetSimVarValue("PLANE ALTITUDE", "feet"),
              !onGround(),
              this.flight,
            );
            t.live.tanks = this.tanks.look(
              this.tracker,
              this.flight,
              d ? shownUnit(d.route) : "L",
              t.live.lbsPerGallon,
            );
          }
          this.log.set(t.log);
          this.live.set(t.live);
          // A copy when they changed, so that a change is one.
          const times = JSON.stringify(t.times);
          if (times !== this.timesShown) {
            this.timesShown = times;
            this.times.set(Object.assign({}, t.times));
          }
          this.lookReady();
          // Before the takeoff, an engine running, from off blocks, or
          // once the cockpit is set, see ready, or nothing is there to set
          // for want of a route: too late to tell of after it.
          const { offBlocks, takeoff } = t.times;
          const { prev } = this.tracker.blocks;
          this.skyDemonStatus.set(
            prev &&
              prev.running &&
              (offBlocks !== null || this.ready() || this.begins.set) &&
              takeoff === null
              ? this.notConnected
              : "",
          );
          this.checkTaxi();
          this.dropLoadSaid();
          this.nameLanding();
          this.measured.tick(this.tracker, d);
          this.nameRunway();
          this.taxiing.look();
          this.lookAtFields(d, t.live, heard.approach);
          this.lookAtApproach(heard.approach);
        }
      } catch (e) {
        console.error("[SkyDemonConnect] live log: " + errorText(e));
      }
      try {
        // What the aircraft holds while no route counts, as it changes.
        const own = this.noRoute.get() !== "" && inFlight() ? ownLoads() : null;
        if (JSON.stringify(own) !== JSON.stringify(this.aircraft.get())) {
          this.aircraft.set(own);
        }
      } catch (e) {
        console.error(
          "[SkyDemonConnect] the aircraft's loads: " + errorText(e),
        );
      }
      try {
        // After a load, what the aircraft weighs as it changes, e.g. as
        // fuel burns: it never throws.
        this.weigh();
        // A subscriber of the page's may throw: the tick goes on all the
        // same, else the live log, the block times and the taxi check
        // would stop for good.
        this.refreshPage();
        if (inFlight()) {
          this.window.tick();
        }
      } catch (e) {
        logError("page", e);
      } finally {
        setTimeout(() => this.tick(), TICK_MS);
      }
    }

    /** The sim's airport at at, see airportHere. */
    airportAt(/** @type {{ lat: number, lon: number }} */ at) {
      return airportHere(this.facLoader, SEARCH_MS, NEAR_START_M, true, at);
    }

    /**
     * Logs e, why a look of at, at what, failed, once a flight.
     * @param {{ failedIn: number }} at
     * @param {string} what
     */
    lookFailed(at, what, e) {
      if (at.failedIn !== this.flight) {
        at.failedIn = this.flight;
        logError(what, e);
      }
    }

    /**
     * Looks at the fields of d, the route shown, null for none, see
     * FieldLooks.look, with live, the live log, and the approach told. A
     * failure stops nothing else.
     * @param {RouteDetails | null} d
     * @param {Live | null} live
     * @param {string} approach
     */
    lookAtFields(d, live, approach) {
      try {
        this.fieldLooks.look(d && d.legs ? d : null, live, approach);
      } catch (e) {
        this.lookFailed(this.fieldLooks, "the route's fields", e);
      }
    }

    /**
     * Has the page show the approach told, near it in the air, see
     * approachNow. A failure stops nothing else.
     * @param {string} told
     */
    lookAtApproach(told) {
      /** @type {ApproachShown | null} */
      let shown = null;
      try {
        shown = approachNow(told, this.approachCheck);
      } catch (e) {
        this.lookFailed(this.approachCheck, "the approach", e);
      }
      if (JSON.stringify(shown) !== JSON.stringify(this.approach.get())) {
        this.approach.set(shown);
      }
    }

    /**
     * Does the tap of on what the page shows of the route's fields, see
     * FieldLooks.pick.
     * @param {string} of
     */
    pickField(of) {
      this.fieldLooks.pick(of);
    }

    /**
     * Works out anew what the page shows by the flight, see PageState, and
     * sets it where it changed, with what a cockpit set-up does, see
     * showSetupState, and waits for, see showSteps: each second, see
     * tick, and as a route, a send, the cockpit set-up or its switch
     * change.
     */
    refreshPage() {
      this.showSetupState();
      this.dropFlown();
      const name = this.flightName();
      if (name !== this.noRoute.get()) {
        this.noRoute.set(name);
      }
      this.canSetUp.set(this.canSetUpNow());
      this.importer.offerOpen();
      this.showSteps();
      const was = this.page.get();
      /** @type {PageState} */
      const now = {
        phase: this.phaseNow(was),
        send: this.sendNeeded(),
        // The send, or load, at the route's start sets it up too.
        setUp:
          this.setUpNeeded() &&
          !(this.sendNeeded() && !!this.route && atStart(this.route)),
        load: this.loadNeeded(),
        later: this.loadsLater(),
        asked: this.pilotAsked(),
        asks: this.asking(DO_SETUP),
        loading: this.asking(DO_LOAD) !== "",
        of: this.setupOf(),
        told: this.setUpSaid() !== "",
        missed: false,
        flown: this.setupFlew() !== false,
        left:
          this.tracker.left +
          (this.times.get().offBlocks !== null || this.ready() ? 1 : 0),
        flight: this.flight,
        swapped: this.swapped(),
        off: this.avionicsOff(),
      };
      now.missed = this.loadsMissed(now.load);
      if (JSON.stringify(now) !== JSON.stringify(was)) {
        this.page.set(now);
      }
    }

    /**
     * Whether the avionics, which had power, are off again before the
     * flight: for AVIONICS_OFF_MS, but at once where they no longer have the
     * route, as the G3000 and the G3X Touch empty their flight plan with
     * their power, until it is loaded there again.
     */
    avionicsOff() {
      return (
        this.setupFlew() === false &&
        this.setupSteps.offFor(this.sent.get() ? AVIONICS_OFF_MS : 0)
      );
    }

    /**
     * The flight's phase, by the page that fits it, was the one before:
     * "plan" between flights, and as one starts; "cockpit" from the
     * route's start on, once its set-up waits for power there, or a route
     * was sent in this flight, by itself or with a tap, or the cockpit
     * set up, also by a route plugin; "flight" once an engine runs with
     * that done, see ready, or the aircraft moved off blocks or has flown,
     * as flightSeen tells, not by a state the sim may still have from before
     * the flight. Never back in the same flight, so that the page changes by
     * itself twice a flight at most.
     * @param {PageState} was
     */
    phaseNow(was) {
      if (this.away) {
        return "plan";
      }
      const before = was.flight === this.flight ? was.phase : "plan";
      if (
        before === "flight" ||
        this.seen.flew ||
        this.times.get().offBlocks !== null ||
        this.ready()
      ) {
        return "flight";
      }
      const steps = this.steps.get();
      const route = this.route;
      // Not by the set-up of the airport alone, see CockpitSetup.airport:
      // without a route, the Plan page stays.
      const setUp = this.setUpSaid() !== "" && this.setupOf() !== "airport";
      return before === "cockpit" ||
        this.sentId !== null ||
        setUp ||
        (!!steps && !!route && this.counts(route) && atStart(route))
        ? "cockpit"
        : "plan";
    }

    /**
     * Whether the flight is about to begin at the stand, for the page Flight
     * and the checks before takeoff: an engine runs and nothing of the
     * cockpit set-up is left to do, see lookReady, before the aircraft has
     * flown. Once a flight, also after a turnaround, and until its takeoff,
     * whatever comes then.
     */
    ready() {
      return (
        this.begins.after === this.tracker.blocks.landings &&
        this.setupFlew() === false
      );
    }

    /**
     * Notes the flight as about to begin, see ready, each second, once
     * nothing of the cockpit set-up was left to do for READY_MS, see allSet,
     * anew for a route that comes since, and there is one that counts.
     * Without them, e.g. in a glider, off blocks tells.
     */
    lookReady() {
      const b = this.begins;
      const of = this.route ? resyncKey(this.route) : "";
      const since = b.of === of && b.since ? b.since : Date.now();
      b.of = of;
      b.since = this.allSet() ? since : 0;
      b.set = b.since > 0 && Date.now() - b.since >= READY_MS;
      if (b.set && this.route && this.counts(this.route)) {
        b.after = this.tracker.blocks.landings;
      }
    }

    /**
     * Whether an engine runs at the stand before the flight while the
     * cockpit set-up neither waits, e.g. for the avionics turned on after
     * the engine, nor runs, nor loads, the avionics ask nothing and the
     * route, if any, at its start needs no tap, see routeWaits, all of it
     * known, see settled, also what the route plugin did with the route.
     */
    allSet() {
      const { prev } = this.tracker.blocks;
      const route = this.route;
      return (
        !!prev &&
        !!prev.running &&
        !!prev.onGround &&
        this.setupFlew() === false &&
        this.settled() &&
        this.steps.get() === null &&
        !setsUp(this.setupState.get()) &&
        !this.setup.inFlight() &&
        !(
          !!route &&
          this.counts(route) &&
          nearStart(route) &&
          (this.routeWaits() ||
            (!!this.avionics && this.pluginRoute.state === ""))
        )
      );
    }

    /**
     * Whether it is clear whether a route plugin loads the routes, and
     * whether there is a route: SkyDemonConnect answers.
     */
    settled() {
      return (
        !this.firstAsk &&
        !this.unreadable &&
        this.failing === null &&
        Date.now() >= this.settleUntil
      );
    }

    /**
     * Whether the newest route waits for the pilot, or for the avionics, to
     * be sent or loaded, before which nothing is set up for it: also while a
     * route plugin that set up for a route before has yet to tell that it
     * loaded this one, see setupOther.
     */
    routeWaits() {
      return (
        this.sendNeeded() ||
        this.pilotAsked() ||
        (!!this.avionics &&
          (this.pluginRoute.state === "unasked" ||
            (this.setupOther() && this.pluginRoute.state !== "loaded")))
      );
    }

    /**
     * Whether the page needs Send to avionics, which it shows filled, also
     * on the Plan page, with what the Route card says: for the newest
     * route while it can send it, see canSend, unless it was sent in this
     * flight or is being sent. E.g. one saved during the flight, or away
     * from its start, or one a route plugin gave up on, or whose send
     * failed. With a route plugin, it loads the route instead, see
     * sendNewest: where the plugin left it, see LEFT_STATES, or as no
     * route for this flight.
     */
    sendNeeded() {
      const route = this.route;
      if (this.avionics) {
        return (
          !!route &&
          this.canSend.get() &&
          !this.asking(DO_LOAD) &&
          (LEFT_STATES.includes(this.pluginRoute.state) ||
            (!this.counts(route) && this.pluginRoute.state !== "asked"))
        );
      }
      return (
        !!route &&
        this.canSend.get() &&
        route.id !== this.sentId &&
        !(this.pending && this.pending.id === route.id)
      );
    }

    /**
     * Whether the avionics wait for the pilot before their route plugin
     * loads the newest route: for an answer, or, of too many points, for
     * another route.
     */
    pilotAsked() {
      const state = this.pluginRoute.state;
      return (
        !!this.avionics &&
        !!this.route &&
        !this.asking(DO_LOAD) &&
        (state === "asked" ||
          (this.counts(this.route) &&
            (state === "busy" || state === "tooMany")))
      );
    }

    /**
     * What a cockpit set-up says it did, see setupStatus, "" for nothing:
     * nor where that is the line of the arrival presets alone, see
     * sayArrival, which set up no cockpit, or it was of the flight before,
     * see setupPast, or of another route, see setupOther.
     */
    setUpSaid() {
      const text = this.setupStatus.get();
      return text.startsWith(ARRIVAL_HEAD) ||
        this.setupPast() ||
        this.setupOther()
        ? ""
        : text;
    }

    /**
     * Whether the set-up shown, see setupStatus, is of the flight before:
     * it ran before a landing whose turnaround has come since, see
     * CockpitSetup.flown, from which on the cockpit is set up anew, also
     * for the same route.
     */
    setupPast() {
      return this.setupLanding < this.setup.turnedAt;
    }

    /**
     * Whether the set-up shown is a route plugin's for another route than
     * the newest, which counts for this flight, e.g. one loaded in
     * flight, see pluginFor: not one of an airport alone, which stays
     * until a route's replaces it, as the app's own, see update.
     */
    setupOther() {
      const route = this.route;
      return (
        this.setupByPlugin &&
        this.pluginFor !== null &&
        this.counts(route) &&
        !!route &&
        route.id !== this.pluginFor &&
        !this.ofAirport()
      );
    }

    /** Whether the set-up shown is of an airport alone. */
    ofAirport() {
      return (
        (this.setupShownFor || "").startsWith(AIRPORT_ROUTE) ||
        (this.setupByPlugin &&
          this.setupLines.get().some((l) => AIRPORT_ALONE.test(l)))
      );
    }

    /**
     * What the set-up shown is of, see setupStatus: "airport", the airport
     * alone; "route", the newest route, for this flight; "flown", the
     * route before, as the newest is none for this flight, or the flight
     * before, see setupPast; else "", e.g. without a route for a moment,
     * or of another route, or of a route plugin that gave up.
     */
    setupOf() {
      const route = this.route;
      if (this.setupPast()) {
        return "flown";
      }
      if (this.ofAirport()) {
        return "airport";
      }
      if (route && !this.counts(route)) {
        return "flown";
      }
      const id = this.setupByPlugin ? this.pluginFor : this.setupShownFor;
      return route &&
        id === route.id &&
        (!this.setupByPlugin || !!this.avionics)
        ? "route"
        : "";
    }

    /**
     * The line of the arrival presets, where the page shows nothing else
     * a set-up did, see setUpSaid: on its own, see sayArrival, or among
     * what a route plugin did for another route; "" for none, or of the
     * flight before.
     */
    arrivalAlone() {
      if (this.setupPast()) {
        return "";
      }
      const text = this.setupStatus.get();
      if (text.startsWith(ARRIVAL_HEAD)) {
        return text;
      }
      return this.setupOther()
        ? this.setupLines.get().find((l) => l.startsWith(ARRIVAL_HEAD)) || ""
        : "";
    }

    /**
     * That the cockpit was set up in this flight, but for the route before
     * the newest, "" where not: e.g. "Cockpit set 14:32Z, for the route
     * before".
     */
    setUpBefore() {
      const was = this.setupWas;
      if (!was || !this.route || this.setUpSaid() !== "" || this.setupPast()) {
        return "";
      }
      // The app's own, cleared as the newest came, see update, still done.
      const own =
        was.of !== null && !was.of.startsWith(AIRPORT_ROUTE) && this.setup.done;
      const head = /^.*?Cockpit set(?: again)? \d\d:\d\dZ/.exec(was.summary);
      return head && (own || this.setupOther())
        ? head[0] + ", for the route before"
        : "";
    }

    /**
     * Whether text, why the page offers Load fuel and payload, see
     * loadNeeded, null while it doesn't, is to warn: it tells that a
     * set-up left them out, or some of them, see missedLoads, of this
     * flight, before the aircraft has flown. After a landing the page
     * offers Load, but nothing went wrong, until a route's set-up in the
     * turnaround says so. Nor where a route plugin left the route out, as
     * the pilot chose.
     * @param {string | null} text
     */
    loadsMissed(text) {
      return (
        !!text &&
        missedLoads(text) &&
        !this.keptOut() &&
        this.setupFlew() === false &&
        (this.setup.turnedAt === 0 ||
          (this.setUpSaid() !== "" && !this.ofAirport()))
      );
    }

    /** The text of the button that sends the route, or loads it. */
    sendText() {
      const again = this.sent.get();
      return this.avionics
        ? (again ? "Load again" : "Load") + " in the " + this.avionics
        : again
          ? "Send again"
          : "Send to avionics";
    }

    /**
     * What the page says that the cockpit set-up steps wait for will set:
     * figures, the values as far as known, and hint, what else, and what
     * not, in words, "" for nothing: see coming and alsoComing.
     * @param {StepsShown} steps
     */
    setupComing(steps) {
      const next = this.setupNext(steps);
      const { figures, not } = this.coming(next, steps);
      return {
        figures,
        hint: [this.alsoComing(next, steps)]
          .concat(not)
          .filter(Boolean)
          .join(". "),
      };
    }

    /**
     * What the set-up that steps wait for sets up, as far as the page
     * knows: the newest route with the facilities looked up for it, or,
     * of the airport alone, what the app's own waits with; null for a
     * route plugin's, or before it does, or without a route just then.
     * @param {StepsShown} steps
     * @returns {SetupFor | null}
     */
    setupNext(steps) {
      if (steps.back) {
        return null;
      }
      if (steps.airport) {
        const w = this.setup.waiting;
        if (w && airportOnly(w.route)) {
          this.nextAirport = w;
        }
        // Kept, as it doesn't wait any more once it runs.
        const next = this.nextAirport;
        return next && next.route.id === AIRPORT_ROUTE + steps.airport
          ? next
          : null;
      }
      const route = this.route;
      if (!route) {
        return null;
      }
      const facs =
        this.facs.id === route.id && this.facs.result
          ? this.facs.result.facs
          : [];
      // As setUp hands them to the set-up.
      const departure = (route.points[0].aerodrome && facs[0]) || null;
      return {
        route,
        departure,
        fixes: facs.slice(1),
        runway: this.setup.bug.linedUpAt(departure),
      };
    }

    /**
     * What else the set-up that steps wait for will set, of next, see
     * setupNext, whose values the page doesn't know yet, and what it
     * won't, in words, "" for nothing.
     * @param {SetupFor | null} next
     * @param {StepsShown} steps
     */
    alsoComing(next, steps) {
      if (!next) {
        return steps.airport || steps.back ? "The QNH and the COM radios" : "";
      }
      const r = next.route;
      const also = [];
      // One that sets again only what changed has all its values.
      const all = !steps.again;
      if (all && !next.departure && r.points[0].aerodrome) {
        also.push(
          "the COM radios for " + ((r.airports || [])[0] || "its start"),
        );
      }
      if (
        all &&
        !steps.airport &&
        !(this.facs.id === r.id && this.facs.result)
      ) {
        also.push("the NAV radios for the route");
      }
      return [
        also.length > 0 ? "Also " + also.join(" and ") : "",
        steps.noLoads ? "Not the fuel and payload: " + steps.noLoads : "",
      ]
        .filter(Boolean)
        .join(". ");
    }

    /**
     * The values that the set-up of next sets, see setupNext and
     * comingCells, the fuel and payload where it would load them now; of
     * one that sets again what the route changed, those its state has the
     * lines of, see CockpitSetup.pending: none without next, nor where the
     * aircraft can't be read, which is logged.
     * @param {SetupFor | null} next
     * @param {StepsShown} steps
     * @returns {ReturnType<typeof comingCells>}
     */
    coming(next, steps) {
      if (steps.again) {
        const { figures } = setupCells(
          this.setupState.get().split("\n").slice(1),
        );
        return { figures, not: [] };
      }
      try {
        if (next) {
          return comingCells(
            next,
            this.loadsSwitch.on.get() && !steps.noLoads && !steps.early,
            steps.coded,
            this.setup.keepsFuel(),
          );
        }
      } catch (e) {
        console.error(
          "[SkyDemonConnect] what the set-up will set: " + errorText(e),
        );
      }
      return { figures: [], not: [] };
    }

    /**
     * Whether Set up the cockpit now sets it up now, see
     * CockpitSetup.whyNoTap and setUpNow: in a flight, once it is clear
     * whether a route plugin loads the routes and whether there is a
     * route, and not while a set-up of the app's own runs.
     */
    canSetUpNow() {
      return (
        !this.away &&
        inFlight() &&
        this.settled() &&
        (!!this.route || noneKind(this.reason) === "none") &&
        this.setupsRunning === 0 &&
        this.setup.whyNoTap(this.setupFlew()) === ""
      );
    }

    /**
     * Whether the page needs Set up the cockpit now, which it shows as
     * its main button, and the status line says: where it sets it up, see
     * canSetUpNow, nothing was set up, and nothing will by itself for now:
     * after a landing, before the turnaround, e.g. with the engine
     * running, or for a route from where the flight flown began, see
     * CockpitSetup.heldUp.
     */
    setUpNeeded() {
      return (
        this.canSetUp.get() &&
        !this.asking(DO_SETUP) &&
        this.setUpSaid() === "" &&
        (typeof this.setupFlew() === "string" ||
          this.setupState.get().includes(SET_UP_FLOWN_TEXT))
      );
    }

    /**
     * Whether route counts for this flight: any but the one that came
     * as no route for it, see countRoute, while it is that.
     * @param {Pick<ServerRoute, "id"> | null} route
     */
    counts(route) {
      return !!route && route.id !== this.elsewhere;
    }

    /**
     * Decides whether route, the newest, counts for this flight, see
     * counts, with each answer, see update: the flight's first, once the
     * sim has the aircraft's position, see decide; any later one counts,
     * as one saved during the flight does. Without a route, the flight's
     * start is decided once. One that is none counts again once saved
     * again since, or once the aircraft is at its start before it has
     * flown, or since a turnaround, which sends or loads it, also once
     * sent, see send, or set up in a turnaround at its start, see
     * turnaroundRearm.
     * @param {ServerRoute | null} route
     */
    countRoute(route) {
      if (!route) {
        if (
          this.firstFor === null &&
          !this.noneHere &&
          noneKind(this.reason) !== "wait" &&
          positionKnown()
        ) {
          this.decide(null, "start");
        }
        return;
      }
      if (route.id !== this.decidedFor) {
        // The flight's first route, also should the position come later.
        this.firstFor = this.firstFor || route.id;
        if (!positionKnown()) {
          return;
        }
        this.decide(route, route.id === this.firstFor ? "start" : "later");
        return;
      }
      if (this.elsewhere !== route.id) {
        return;
      }
      // A file dated ahead of the PC clock can gain a save time when
      // the clock is corrected. Use it as the baseline for later saves.
      const saved = route.savedAt || 0;
      if (!this.elsewhereSaved) {
        this.elsewhereSaved = saved;
      }
      if (saved > this.elsewhereSaved) {
        // Saved later, not with the file's older time, as SkyDemonConnect
        // started again forgets a pick, see routeserver.Server.PickRoute.
        // Not sent: offered as new by update, as one saved during the
        // flight, see offer, rather than taken as the route last offered,
        // which nothing waits for any more.
        if (this.sentId !== route.id && !this.avionics) {
          this.lastId = null;
        }
        this.counted("saved again or at its start");
      } else if (this.setupFlew() === false && atStart(route)) {
        this.counted("saved again or at its start");
      }
    }

    /**
     * Whether the pilot sent route with a tap on Send, or had a route
     * plugin load it, as it tells, see its chose, since the last landing,
     * not before a move on the ground: then it counts wherever it starts,
     * also as a turnaround is decided after that, see decide.
     * @param {ServerRoute} route
     */
    chose(route) {
      const t = this.sendTapped;
      return (
        this.pluginRoute.chosen ||
        (!!t && t.id === route.id && t.landing === this.tracker.blocks.landings)
      );
    }

    /**
     * Notes that the pilot tapped Send for route, the newest: see chose.
     * @param {ServerRoute} route
     */
    tappedSend(route) {
      this.sendTapped = {
        id: route.id,
        landing: this.tracker.blocks.landings,
      };
    }

    /**
     * Has route, the newest, count, see counts, once the route plugin
     * tells that the pilot had it loaded, see chose, with LOAD or a tap on
     * the app's page, and not any more once it tells it as no route for
     * this flight after that, e.g. as the aircraft moved on the ground:
     * the plugin alone judges it, as it alone sees LOAD, and what came
     * before what.
     * @param {ServerRoute} route
     */
    followPlugin(route) {
      const { state, chosen } = this.pluginRoute;
      if (chosen) {
        if (!this.counts(route)) {
          this.pluginChose = route.id;
          this.counted("loaded by the pilot");
        }
      } else if (this.pluginChose === route.id && state === "none") {
        this.pluginChose = null;
        this.countedRoutes.delete(route.id);
        this.elsewhere = route.id;
        this.nameFrom();
      }
    }

    /**
     * Decides whether route, the newest, null for none, counts for this
     * flight where the aircraft stands now, see counts, by kind: "start",
     * the flight's first route at its start, none where it starts
     * elsewhere, see startsElsewhere; "here", in a turnaround, see
     * CockpitSetup.turnaroundNew, or after a move on the ground, see
     * decideMoved, none unless it starts here, see nearStart, whatever
     * its age; "lifted", after a takeoff from a long stand on blocks with
     * the engines running, see heldTurnaround, none unless it starts
     * within NEAR_START_M of where the aircraft took off from the stand,
     * see Blocks.flightTakeoff, or was saved since the takeoff, see
     * liftedAt, as decided only later, as "later" counts it; "later", a
     * route after the flight's first, which counts. One counted since,
     * see countedRoutes, counts, and one the pilot sent or had loaded, see
     * chose. Notes where, decidedPos, which a move on the ground is told
     * by, see movedOnGround, and, where none counts, names the flight by
     * the airport there, see nameFrom: "lifted", by the airport where the
     * aircraft took off from the stand, as it may be decided only later,
     * far from there, see heldTurnaround.
     * @param {ServerRoute | null} route
     * @param {string} kind
     */
    decide(route, kind) {
      this.decidedFor = route ? route.id : null;
      this.decidedPos = positionKnown() ? planePosition() : null;
      this.noneHere = !route;
      // The takeoff from the stand, not a lift-off since, e.g. of a touch
      // and go before an answer came: see Blocks.flightTakeoff.
      const blocks = this.tracker.blocks;
      const liftOff =
        kind === "lifted" ? blocks.takeoffs[blocks.flightTakeoff] : undefined;
      let none = false;
      if (route && kind === "here") {
        none = !nearStart(route);
      } else if (route && kind === "lifted") {
        const start = route.points[0];
        none =
          !this.savedSinceLift(route) &&
          (!liftOff ||
            distanceM(liftOff.lat, liftOff.lon, start.lat, start.lon) >
              NEAR_START_M);
      } else if (route && kind === "start") {
        none = startsElsewhere(route, this.startedAt, this.seen);
      }
      if (
        route &&
        none &&
        this.countedRoutes.get(route.id) === (route.savedAt || 0)
      ) {
        none = false;
      }
      this.pluginChose = null;
      if (route && none && this.chose(route)) {
        none = false;
        this.pluginChose = this.pluginRoute.chosen ? route.id : null;
      }
      this.elsewhere = none && route ? route.id : null;
      this.elsewhereFrom = none && route && liftOff ? liftOff : null;
      this.elsewhereSaved = route ? route.savedAt || 0 : 0;
      if (route && none) {
        console.log(
          "[SkyDemonConnect] " +
            this.nameOf(route) +
            ": no route for this flight, it " +
            startText(route, this.elsewhereFrom),
        );
      }
      if (!route || none) {
        this.nameFrom(liftOff);
      }
    }

    /**
     * Whether route was saved since the takeoff after a long stand on
     * blocks with the engines running, see liftedAt and savedSince: in
     * the flight that took off then.
     * @param {ServerRoute} route
     */
    savedSinceLift(route) {
      return savedSince(route, this.liftedAt);
    }

    /**
     * Forgets where which route counts was last decided, see decidedPos,
     * once the aircraft has flown, as flew tells, see setupFlew: the next
     * decision is the turnaround's. With each poll, also while
     * SkyDemonConnect doesn't answer.
     * @param {SetupFlew} flew
     */
    forgetPlace(flew) {
      if (flew !== false) {
        this.decidedPos = null;
        this.setUpThere = "";
      }
      // Nor is a move before still decided, in the air.
      if (flew === true) {
        this.movePending = false;
      }
    }

    /**
     * Whether the aircraft moved on the ground since which route counts
     * was last decided, see decide, without having flown since, as flew
     * tells, see setupFlew: farther than NEAR_START_M from decidedPos,
     * which flying forgets, see forgetPlace, far beyond any taxi, e.g. as
     * MSFS put it at another airport, by slew or by its airport selection
     * within the flight. Never in the air, nor without the aircraft's
     * position.
     * @param {SetupFlew} flew
     */
    movedOnGround(flew) {
      const p = this.decidedPos;
      if (!p || flew !== false || !onGround() || !positionKnown()) {
        return false;
      }
      const at = planePosition();
      return distanceM(p.lat, p.lon, at.lat, at.lon) > NEAR_START_M;
    }

    /**
     * Names the flight without a route by the airport where the aircraft
     * stands, see airportHere, or nearest to at, where given, e.g. where
     * it lifted off, fromAirport, its code, "" for none, null while it is
     * looked up; its landing's airport, toAirport, starts over. See
     * flightName.
     * @param {{ lat: number, lon: number }} [at]
     */
    nameFrom(at) {
      const seq = ++this.nameSeq;
      this.fromAirport = null;
      this.toAirport = null;
      this.landedFor = this.tracker.blocks.landings;
      this.lookAirport(
        (code) => {
          if (this.nameSeq === seq) {
            this.fromAirport = code;
            this.refreshPage();
          }
        },
        NEAR_START_M,
        at,
      );
    }

    /**
     * Names the airport of the landing of a flight without a route, see
     * nameFrom, or elsewhere than at its route's destination, see landedAt,
     * as the aircraft touched down: the sim's nearest within NEAR_START_M
     * of it, "" for none, as a big airport's runways end some NM from
     * where the sim has it. With each tick, once a landing, as Blocks
     * counts them.
     */
    nameLanding() {
      const landings = this.tracker.blocks.landings;
      const at = this.landedAt();
      if (landings === 0) {
        // Also of the next flight, whose landings count anew.
        this.landedFor = 0;
        return;
      }
      if (landings === this.landedFor || (at && !this.noRoute.get())) {
        return;
      }
      this.landedFor = landings;
      const seq = this.nameSeq;
      const landing = this.landing;
      this.lookAirport((code, name, info) => {
        if (landing !== null && this.landing === landing && !at && code) {
          this.landedNear = { name: code, full: name, info };
        }
        if (this.nameSeq === seq && this.landedFor === landings) {
          this.toAirport = code;
          this.refreshPage();
        }
      }, NEAR_START_M);
    }

    /**
     * Names the airport on whose runway the aircraft touched down, see
     * findSpot, where it isn't the one it is named to have landed at, see
     * landedAt, e.g. the wrong one, near the destination: at once, and in
     * full once looked up. Right after Measured, which finds the spot.
     */
    nameRunway() {
      const last = this.measured.landings.slice(-1)[0];
      const touched = last ? touchedAt(last.notes) : null;
      const spot = touched && touched.spot;
      const at = this.landedAt();
      const { landing } = this;
      if (!spot || landing === null || (at && at.name === spot.airport)) {
        return;
      }
      this.landedNear = { name: spot.airport, full: "", info: "" };
      this.lookAirport(
        (code, name, info) => {
          if (this.landing === landing && code) {
            this.landedNear = { name: code, full: name, info };
            this.refreshPage();
          }
        },
        NEAR_START_M,
        touched,
      );
    }

    /**
     * Looks up the sim's airport nearest the aircraft within m, see
     * airportHere, or nearest to at, where given, in the search kept, and
     * hands its code, its name and its facilityInfo, by the rules of the
     * route shown, to took, each "" for none, also where the search fails,
     * which is logged.
     * @param {(code: string, name: string, info: string) => void} took
     * @param {number} m
     * @param {{ lat: number, lon: number }} [at]
     */
    lookAirport(took, m, at) {
      const d = this.details.get();
      const vfr = !!d && !!d.route.vfr;
      airportHere(this.facLoader, SEARCH_MS, m, true, at)
        .then(
          (fac) =>
            fac
              ? took(
                  ident(fac),
                  airportName(simText(fac.name), ident(fac)),
                  facilityInfo(fac, false, vfr),
                )
              : took("", "", ""),
          (e) => {
            console.error(
              "[SkyDemonConnect] no airport where the aircraft stands: " +
                errorText(e),
            );
            took("", "", "");
          },
        )
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] the flight's airport not shown: " + errorText(e),
          );
        });
    }

    /**
     * The name of the flight while no route counts for it, see counts,
     * in the pilot log, by its airports, see nameFrom and nameLanding,
     * e.g. "EDDS (no route)", "EDDS → EDMA (no route)", "no airport" for
     * none, "…" while looked up; "" while a route counts, or while no
     * flight runs, or SkyDemonConnect doesn't answer, or before which
     * route counts was decided.
     */
    flightName() {
      // As decided, also while SkyDemonConnect doesn't answer; not while
      // the route flown before a turnaround is still shown, see
      // keptFlown.
      if (
        this.away ||
        this.keptFlown ||
        (this.elsewhere === null && !this.noneHere)
      ) {
        return "";
      }
      /** @type {(code: string | null) => string} */
      const name = (code) =>
        code === null ? "…" : code === "" ? "no airport" : code;
      return (
        name(this.fromAirport) +
        (this.toAirport === null ? "" : " → " + name(this.toAirport)) +
        " (no route)"
      );
    }

    /**
     * Whether the page shows route as this flight's, its pilot log and
     * its fuel and payload: where it counts, see counts, or it is the
     * route flown before a turnaround where it doesn't, until the next
     * takeoff or another route, see keptFlown.
     * @param {ServerRoute | null} route
     */
    shows(route) {
      return (
        this.counts(route) ||
        (!!route && !!this.keptFlown && route.id === this.keptFlown.id)
      );
    }

    /**
     * The route the aircraft flies, see Measured.details, while the newest,
     * which counts, is the next route after it, see nextRoute, e.g. saved
     * in cruise: the pilot log stays with it until the avionics took the
     * newest, see sent, or the aircraft landed where that starts, also
     * before it came. null else.
     * @returns {RouteDetails | null}
     */
    routeFlown() {
      const flown = this.measured.details;
      const d = this.details.get();
      const { routeId, times } = this.tracker;
      return flown &&
        d &&
        !this.away &&
        !this.sent.get() &&
        this.counts(d.route) &&
        routeId === flown.route.id &&
        !(times.landing !== null && nearStart(d.route)) &&
        nextRoute(flown.route, d.route, this.tracker.blocks.takeoffs)
        ? flown
        : null;
    }

    /**
     * The route the pilot log goes by: the one flown, see routeFlown, else the
     * one shown, where it is this flight's, see shows. null without.
     * @returns {RouteDetails | null}
     */
    followed() {
      const shown = this.details.get();
      return (
        this.routeFlown() || (shown && this.shows(shown.route) ? shown : null)
      );
    }

    /**
     * The way ahead by the pilot log, for NextVor: the route's points, with
     * SimBrief's SID and STAR, see PlannedWay, or the avionics' flight plan, a
     * point of whose own is a VOR where it is named as one. null while the
     * tracker follows none, or with an approach loaded.
     * @returns {ReturnType<NextVor["way"]>}
     */
    wayAhead() {
      const d = this.followed();
      const { tracker, planLog } = this;
      if (
        !d ||
        tracker.routeId !== d.route.id ||
        tracker.legIndex === null ||
        this.planHeard().approach
      ) {
        return null;
      }
      const { shown, read } = planLog;
      const log = shown && read.plan ? { shown, plan: read.plan } : null;
      const { points } = log ? log.shown.d.route : d.route;
      return {
        to: log ? log.shown.legIndex : tracker.legIndex,
        points: points.map((at, i) => {
          const told = log && log.plan.points[i];
          const index = log ? (told ? told.index : null) : i;
          const name = told ? told.name : "";
          const of = index === null ? undefined : d.route.points[index];
          return of
            ? { at, of, radio: isRadioAid(of) }
            : { at, ident: /^[A-Z]{2,3}$/.test(name) ? name : "" };
        }),
      };
    }

    /**
     * Where the aircraft landed last, for the page: at its route's
     * destination as it landed, see nearestEnd, else at the airport
     * nameLanding found, or on whose runway, see nameRunway, null for none,
     * and before a landing.
     * @returns {LandedAt | null}
     */
    landedAt() {
      // Not by its time, which moves as the pilot sets the sim's clock.
      const landing =
        this.times.get().landing === null ? null : this.tracker.blocks.landings;
      if (landing !== this.landing) {
        this.landing = landing;
        // Another route may have been flown on, see Measured: the nearer
        // destination, of one place that one's.
        const { taken, details } = this.measured;
        this.landedNear =
          landing === null ? null : this.nearestEnd([taken, details]);
      }
      return this.landedNear;
    }

    /**
     * Whether the pilot log has nothing the flight summed up hasn't: it is
     * of the route just flown, whose points that has, see pointsHtml, not
     * by the avionics' flight plan, whose approach that hasn't, nor with
     * points of SimBrief's SID or STAR, nor of the next one, which may be the
     * same, see nextRoute.
     */
    logRepeats() {
      const flown = this.measured.flown.get();
      const d = this.followed();
      const { planned, loaded = [] } = this.log.get() || { planned: null };
      return (
        !!flown &&
        !!flown.points &&
        this.times.get().landing !== null &&
        !!d &&
        d.route.id === this.tracker.landedOn &&
        // Of those alone where they, but no points of theirs, are in it.
        (this.log.get() === null ||
          (planned === null &&
            loaded.length > 0 &&
            loaded.every((p) => p.planned !== ""))) &&
        this.nextRoute() === null
      );
    }

    /**
     * The next route, for the page after a landing, see nextRouteHtml: the
     * newest, once it counts and starts where the aircraft landed, unless it
     * is the one just flown, see routesHere, or the aircraft landed elsewhere
     * than where that may end, see endsOf, or the flight wasn't summed up
     * yet, null else. It is of a file of several once SkyDemonConnect handed
     * it out, see ServerRoute.follows: two of them may be the same, with one
     * ID.
     * @returns {NextRoute | null}
     */
    nextRoute() {
      const flown = this.measured.flown.get();
      const d = this.details.get();
      if (!flown || !d || this.away || this.routeFlown()) {
        return null;
      }
      const route = d.route;
      const was = this.routesHere();
      const has = (/** @type {string | undefined} */ id) =>
        was.some((r) => r.id === id);
      return (!has(route.id) || has(route.follows)) &&
        this.counts(route) &&
        positionKnown() &&
        nearStart(route) &&
        (was.length === 0 || was.some(flownToEnd))
        ? {
            name: this.nameOf(route),
            text: this.nextRouteText(route),
            gal: SimVar.GetSimVarValue("FUEL TOTAL QUANTITY", "gallons"),
            lbsPerGallon: flown.lbsPerGallon,
          }
        : null;
    }

    /**
     * The routes the aircraft flew to where it landed: the one it took off
     * with, see Measured.taken, and, unless that was flown to its end, the
     * one the pilot log followed last, see routeFlown, where the flight
     * began at its start, e.g. circuits saved again in the air, or where it
     * ends here, e.g. after a short stop. Not a round trip from here before
     * a takeoff for it, which came in the air for the next flight.
     * @returns {ServerRoute[]}
     */
    routesHere() {
      const { taken, details, firstTakeoff, flown } = this.measured;
      const out = taken ? [taken.route] : [];
      const last = flown.get();
      if (!last || last.planned || !details) {
        return out;
      }
      const r = details.route;
      const start = r.points[0];
      const from = this.tracker.blocks.takeoffs
        .slice(firstTakeoff)
        .map((p) => distanceM(p.lat, p.lon, start.lat, start.lon))
        .map((m) => m <= NEAR_START_M);
      // None is known of a flight begun in the air.
      const began = from.length === 0 || from.includes(true) || !nearStart(r);
      if (from[0] || (began && flownToEnd(r))) {
        out.push(r);
      }
      return out;
    }

    /**
     * What the pilot does for route, the next, and what then happens by
     * itself: "" after the turnaround, and where nothing does, or the
     * status line says what to do, e.g. while the avionics ask, or while
     * SkyDemonConnect doesn't answer, without which nothing sets up.
     * @param {ServerRoute} route
     */
    nextRouteText(route) {
      const s = this.setup;
      const { state } = this.pluginRoute;
      const did = this.setUpSaid() !== "" && this.setupLanding === s.landing;
      if (
        this.setupFlew() === false ||
        this.failing !== null ||
        s.flewFrom(route) ||
        did
      ) {
        return "";
      }
      // The app follows it from the landing on, whatever loads the routes:
      // what changed since is the pilot's.
      const record = s.loads;
      const loads =
        this.loadsSwitch.on.get() &&
        !(record && record.own && ownWhy(record, route));
      const fuel =
        loads &&
        plannedFuel(route) !== null &&
        !skipsFuel(route) &&
        !s.keepsFuel();
      const payload = loads && (route.loads || []).some((l) => !l.fuel);
      const sets = !this.setupSwitch.on.get()
        ? ""
        : fuel && payload
          ? "the cockpit, fuel and payload are"
          : fuel || payload
            ? "the cockpit and " + (fuel ? "fuel" : "payload") + " are"
            : "the cockpit is";
      const sent =
        !!this.avionics ||
        this.sentId === route.id ||
        (!!this.pending && this.pending.id === route.id);
      // Its question closed without an answer, the avionics load it by
      // themselves, as they don't after KEEP.
      const closed = !!this.avionics && state === "closed";
      let then = "";
      if (this.avionics && state === "kept") {
        then = "the " + this.avionics + " then asks whether to load it";
      } else if (
        (this.avionics && !["", "loaded", "closed"].includes(state)) ||
        (!sent && this.pluginGaveUp())
      ) {
        return "";
      } else if (closed || !sent) {
        then =
          "it is then " +
          (closed ? "loaded" : "sent") +
          (sets ? ", and " + sets + " set" : "");
      } else if (sets) {
        then = sets + " then set";
      }
      const engines = simCount("NUMBER OF ENGINES", MAX_ENGINES) > 1;
      return then
        ? "Set the parking brake and " +
            (this.tracker.blocks.ran
              ? "stop the engine" + (engines ? "s" : "")
              : "stand for " + PARKED_S + " seconds") +
            ": " +
            then
        : "";
    }

    /**
     * The destination of the routes of all, null for none, the aircraft
     * landed nearest to, the later's of two as near, where it landed near
     * it, as its ATA has it, see Tracker.follow, null elsewhere.
     * @param {(RouteDetails | null)[]} all
     * @returns {LandedAt | null}
     */
    nearestEnd(all) {
      const at = positionKnown() ? planePosition() : null;
      /** @type {LandedAt | null} */
      let near = null;
      let within = NEAR_START_M;
      for (const d of at ? all : []) {
        const end = d && d.route.points[d.route.points.length - 1];
        const leg = d && d.legs.legs[d.legs.legs.length - 1];
        const m =
          at && end ? distanceM(at.lat, at.lon, end.lat, end.lon) : Infinity;
        if (leg && m <= within) {
          near = { name: leg.to, full: leg.toName, info: leg.toInfo };
          within = m;
        }
      }
      return near;
    }

    /**
     * Forgets the route flown kept shown after a turnaround, see
     * keptFlown, once the aircraft took off again, or another route is
     * the newest.
     */
    dropFlown() {
      const k = this.keptFlown;
      if (
        k &&
        (this.tracker.blocks.takeoffs.length !== k.takeoffs ||
          (!!this.route && this.route.id !== k.id))
      ) {
        this.keptFlown = null;
      }
    }

    /**
     * The newest route counts for this flight from now on, see counts,
     * why for the log.
     * @param {string} why
     */
    counted(why) {
      if (this.elsewhere !== null) {
        console.log(
          "[SkyDemonConnect] the newest route counts for this flight: " + why,
        );
      }
      this.elsewhere = null;
      if (this.route) {
        this.countedRoutes.set(this.route.id, this.route.savedAt || 0);
      }
    }

    /**
     * Why the page needs Load fuel and payload, on the Cockpit page too,
     * null where it doesn't: where it can load, see showCanLoad,
     * and the aircraft holds other fuel or payload before takeoff, see
     * checkTaxi, "" as their line says so, or the cockpit set-up is off,
     * or didn't load them, as its lines say, the app's own or a route
     * plugin's, or loaded others, or none, as the route changed since, see
     * setUpHolds. Not while one will, see loadsLater, nor while the app's
     * own is about to or runs, see setupPending, nor once one loaded
     * them, nor once the app loaded the route's since, see Loader.holds,
     * nor once loaded before the avionics had power, see loadsEarly, nor
     * once the aircraft has flown. "" too after a landing, where a
     * set-up before the flight left them out or loaded others: that is
     * over.
     */
    loadNeeded() {
      const route = this.route;
      // Once flown, nothing loads them by itself: not offered, though
      // on the Plan page, see SkyDemonConnectView.showFuel. Again from
      // the landing on, as the set-up sets up anew in a turnaround.
      if (
        !route ||
        !this.counts(route) ||
        !this.canLoad.get() ||
        this.setupFlew() === true
      ) {
        return null;
      }
      // Not where that says the balance, which loading wouldn't change.
      const taxi = this.taxiStatus.get();
      if (taxi !== "" && taxi !== this.balances.warning(route)) {
        return "";
      }
      if (!this.setupSwitch.on.get()) {
        return SET_UP_OFF_TEXT;
      }
      // About to set up anew, with a tap, or to load them in the
      // turnaround: not by what the set-up before said of them.
      if (
        this.setupPending(route) ||
        this.loadsLater() ||
        this.loadsEarly() === "loaded"
      ) {
        return null;
      }
      if (this.toldLoads(route)) {
        // A set again tells nothing of them: the set-up before it does,
        // where it was of the same.
        const same = this.setUpPlan === loadsNumber(route);
        const notIn = (/** @type {string[]} */ lines) =>
          lines.find((l) =>
            /^Fuel (?:and payload )?(?:not|only partly) loaded/.test(l),
          );
        const lines = this.setupLines.get();
        const not =
          notIn(lines) ||
          (same && !lines.some((l) => l.startsWith(LOADED_LINE_START))
            ? notIn(this.setupEarlier)
            : undefined);
        // But loaded since, by Load or again by itself, see resync.
        const since = this.loadsSince();
        if (not && (this.loader.holds(route) || since === "")) {
          return null;
        }
        const landed = this.setupLanding !== this.setup.landing;
        if (not) {
          // None in the route then, but by now, see canLoad.
          const none = not.endsWith(": " + NO_LOADS_WHY);
          return landed ? "" : since || (none ? LOADS_CHANGED_TEXT : not);
        }
        if (this.setUpHolds(route)) {
          return null;
        }
        if (this.setUpLoaded() && !this.loader.holds(route)) {
          return landed ? "" : LOADS_CHANGED_TEXT;
        }
      }
      // Loaded since, by Load or again by itself, see resync.
      if (this.loader.holds(route)) {
        return null;
      }
      return this.notLoadedText(route);
    }

    /**
     * What Load, or a load again, of the newest route's fuel and payload
     * came to, before or after the set-up shown, as of the same landing:
     * "" where the aircraft took all, else what it didn't take, as the
     * set-up says it, null without one. It takes the place of the set-up's
     * line of why it didn't load them: that is over.
     */
    loadsSince() {
      const t = this.loader.tried;
      return this.route &&
        t &&
        t.key === loadsKey(this.route) &&
        t.landing === this.setupLanding
        ? t.not
        : null;
    }

    /**
     * Whether what a set-up did tells of route's loads: a route plugin's
     * while it loads the routes, the app's own for this route. Not a
     * route plugin's that gave this one up, shown for the flight, of the
     * route it set up for, nor of another route, see setupOther, but one
     * from the same start with the same loads, nor of an airport alone,
     * which sets up also where the route starts elsewhere.
     * @param {ServerRoute} route
     */
    toldLoads(route) {
      const text = this.setupStatus.get();
      return (
        text !== "" &&
        !text.startsWith(ARRIVAL_HEAD) &&
        !this.setupPast() &&
        !this.ofAirport() &&
        (this.setupByPlugin
          ? !!this.avionics &&
            (!this.setupOther() ||
              (sameStart(route, this.setUpLoads) &&
                this.setUpPlan === loadsNumber(route)))
          : this.setupShownFor === route.id &&
            (!this.setup.toldLast ||
              loadsKey(this.setup.toldLast.route) === loadsKey(route)))
      );
    }

    /**
     * Whether the set-up shown loaded fuel and payload, as its lines, or,
     * of a set again, those before it, say.
     */
    setUpLoaded() {
      return this.setupLines
        .get()
        .concat(this.setupEarlier)
        .some((l) => l.startsWith(LOADED_LINE_START));
    }

    /**
     * Whether the set-up shown loaded route's fuel and payload, and the
     * app put in no others since, see Loader.putIn: not where SkyDemon's
     * changed since.
     * @param {ServerRoute} route
     */
    setUpHolds(route) {
      const key = loadsKey(route);
      const put = this.loader.putIn;
      return (
        this.setUpLoaded() &&
        (!this.setUpPlan || this.setUpPlan === loadsNumber(route)) &&
        (!put || put.key === key)
      );
    }

    /**
     * Whether the set-up shown, with a tap after a landing before the
     * turnaround, is yet to load the fuel and payload in that, which has
     * come, see CockpitSetup.loadLate.
     */
    loadsYet() {
      return (
        this.setupFlew() === false &&
        this.setupState.get().includes(LOADS_YET_TEXT)
      );
    }

    /**
     * What became of the newest route's fuel and payload while a cockpit
     * set-up waits for the avionics' power, the app's own or a route
     * plugin's, by its state, see CockpitSetup.earlyLine: "loading",
     * "loaded", all of them taken, or why they stay, e.g. "you changed them
     * since (…)"; "" for none, or only partly loaded, which the set-up then
     * tries again, or for those of the route saved before, see
     * CockpitSetup.earlyPlan.
     */
    loadsEarly() {
      const plan = this.avionics
        ? this.pluginRoute.plan
        : this.setup.earlyPlan();
      if (!plan || !this.route || plan !== loadsNumber(this.route)) {
        return "";
      }
      const lines = this.setupState.get().split("\n").slice(1);
      const not = lines.find((l) => l.startsWith(LOADS_NOT_TEXT));
      return lines.includes(LOADS_RUN_TEXT)
        ? "loading"
        : lines.some((l) => l.startsWith(LOADED_LINE_START))
          ? "loaded"
          : not
            ? not.slice(LOADS_NOT_TEXT.length)
            : "";
    }

    /**
     * What the page says of the newest route's fuel and payload while a
     * cockpit set-up is still to load them, "" where none will: at its
     * start, while the set-up waits there, see showSteps, also to start
     * over after one that loaded others, or none, or is yet to load them,
     * see loadsYet, that it will, or why it wouldn't as the aircraft is
     * now, see loadsHeldUp; not once they are loaded, see loadsEarly, nor
     * while it only sets again what the route
     * changed; before, see setupLater.
     */
    loadsLater() {
      const route = this.route;
      if (
        !route ||
        !this.counts(route) ||
        (route.loads || []).length === 0 ||
        !this.setupSwitch.on.get() ||
        !this.loadsSwitch.on.get() ||
        this.setupFlew() === true ||
        (this.toldLoads(route) && this.setUpHolds(route)) ||
        this.loadsEarly() === "loaded" ||
        this.loader.holds(route)
      ) {
        return "";
      }
      const steps = this.steps.get();
      if (
        (steps &&
          !steps.airport &&
          !steps.back &&
          !steps.away &&
          !steps.again) ||
        this.loadsYet()
      ) {
        const not = steps ? steps.noLoads : this.noLoads(route);
        return not
          ? "The cockpit set-up won't load them: " + not
          : this.setup.keepsFuel()
            ? "The payload will be loaded with the cockpit set-up, the fuel aboard stays"
            : "Will be loaded with the cockpit set-up";
      }
      return this.toldLoads(route) ? "" : this.setupLater(route);
    }

    /**
     * Why a cockpit set-up wouldn't load route's fuel and payload as the
     * aircraft is now, see loadsHeldUp, "" where it would, or for none to
     * load: a route plugin's record of them isn't known.
     * @param {ServerRoute} route
     */
    noLoads(route) {
      return this.loadsSwitch.on.get() && (route.loads || []).length > 0
        ? loadsHeldUp(route, this.avionics ? null : this.setup.loads)
        : "";
    }

    /**
     * Whether the route plugin left the newest route out at its start, see
     * LEFT_STATES, e.g. as the pilot answered KEEP there: its set-up loads
     * nothing of it. Not one the avionics emptied with their power, which
     * it loads again there, see refill in the plugin.
     */
    keptOut() {
      return (
        !!this.avionics &&
        !!this.route &&
        LEFT_STATES.includes(this.pluginRoute.state) &&
        this.pluginRoute.state !== "emptied" &&
        positionKnown() &&
        nearStart(this.route)
      );
    }

    /**
     * Why the cockpit set-up didn't load route's fuel and payload, as
     * loadNeeded says it, where nothing else does: the pilot has their
     * switch off; that the route was kept out of the avionics; why the app's own didn't set up, see CockpitSetup.state,
     * or didn't load them again, see resync; that it set up for an earlier
     * route.
     * @param {ServerRoute} route
     */
    notLoadedText(route) {
      const not = "Not loaded by the cockpit set-up";
      const s = this.setup;
      if (this.resyncWhy && this.resyncFor === resyncKey(route)) {
        return this.resyncWhy;
      }
      if (!s.loadsOn) {
        return not + ": " + LOADS_OFF_WHY;
      }
      if (this.keptOut()) {
        return not + ": the route was kept out of the " + this.avionics;
      }
      const w = s.waiting;
      if (
        !this.avionics &&
        s.state &&
        !s.done &&
        !(w && airportOnly(w.route))
      ) {
        return (
          not +
          ": " +
          whereToTap(s.state, this.canSetUp.get())
            .split("\n")[0]
            .replace(/^Cockpit not set up: |^Cockpit left as it is: /, "")
            .replace(/^Cockpit set-up /, "it ")
        );
      }
      // Changed since, until the load again tells more, see resync.
      if (
        this.setupShownFor === route.id &&
        !this.setupPast() &&
        this.setUpLoaded() &&
        !this.setUpHolds(route)
      ) {
        return LOADS_CHANGED_TEXT;
      }
      if (!this.avionics && s.routeRan()) {
        return not + ": it set up for an earlier route in this flight";
      }
      return not;
    }

    /**
     * Shows what a cockpit set-up does, see setupState: the route
     * plugin's, after its avionics' name, while it loads the routes, else
     * the app's own: until it set up, see CockpitSetup.done, and what it
     * is yet to do after that, see CockpitSetup.pending. One that waits
     * for the next flight says what to do as the avionics are now: off,
     * they are only to be turned on.
     */
    showSetupState() {
      let text = "";
      if (this.avionics) {
        // Beside what it did for another route, only what it waits for.
        if (
          this.pluginState &&
          (!this.setupByPlugin ||
            this.setUpSaid() !== "" ||
            setsUp(this.pluginState))
        ) {
          text = "The " + this.avionics + ": " + this.pluginState;
        }
      } else if (this.setUpSaid() !== "" || this.setup.done) {
        // Also of a route since that waits to set again what it changed.
        text = this.setup.pending();
      } else {
        text = this.setup.state;
      }
      if (text.includes(SETUP_NEXT_TEXT) && this.setupSteps.offFor(0)) {
        text = text.replace(SETUP_NEXT_TOGGLE, "turn the avionics on");
      }
      if (text !== this.setupState.get()) {
        this.setupState.set(text);
      }
    }

    /**
     * Shows the steps a cockpit set-up waits for, see SetupSteps, from the
     * flight's start until it set up, and again while it waits for power
     * to do so anew, or for a route after the airport alone, or to set
     * again what a route changed, or to load the fuel and payload left
     * out, see CockpitSetup.pending: none with its switch off, once the
     * aircraft has flown, before the turnaround after a landing, or while
     * SkyDemonConnect doesn't answer, nor, for a route from elsewhere,
     * until a poll in the turnaround decided whether it still counts, see
     * pollOnce, nor, at its start, for a route that waits for a tap on
     * Send to avionics, or for the avionics, which ask the pilot first or
     * can't take it, see routeWaits: nothing is set up for it before.
     */
    showSteps() {
      const was = this.steps.get();
      /** @type {StepsShown | null} */
      let steps = null;
      if (this.away) {
        this.setupSteps.restart();
      } else if (inFlight()) {
        const g = this.tracker.blocks.ground;
        this.setupSteps.lookPower(!!g && g.turned);
        // Not one that starts where the flight flown began, which no
        // turnaround sets up, but the airport alone.
        const newest = this.route;
        const route =
          newest && this.counts(newest) && !this.setup.flewFrom(newest)
            ? newest
            : null;
        const at = !!route && atStart(route);
        const waits = this.routeWaits();
        const shown = this.details.get();
        const state = this.setupState.get();
        if (
          this.setupSwitch.on.get() &&
          this.failing === null &&
          !this.unreadable &&
          (this.setUpSaid() === "" || setsUp(state)) &&
          this.setupFlew() === false &&
          !(route && !at && this.setup.turnaroundDue()) &&
          !(at && waits)
        ) {
          const early = route ? this.loadsEarly() : "";
          const known = early === "loading" || early === "loaded";
          steps = this.setupSteps.look({
            state,
            route: !!route,
            from:
              route && shown && shown.route.id === route.id && shown.legs
                ? shown.legs.from
                : "",
            atStart: at,
            moving: groundSpeedKt() > TAXI_OUT_KT,
            noLoads: !route || known ? "" : early || this.noLoads(route),
            early: known ? early : "",
            free:
              enginesOff() &&
              (!route ||
                (early !== "" && early !== "loading") ||
                !this.loadsSwitch.on.get() ||
                (route.loads || []).length === 0),
            code: setupVar("xpdr"),
            // Not by the set-up that sets it just now.
            coded:
              was && state.includes(SETUP_RUNS_TEXT)
                ? was.coded
                : this.transponderDone(),
          });
        }
      }
      if (JSON.stringify(steps) !== JSON.stringify(was)) {
        this.steps.set(steps);
      }
    }

    /**
     * Whether a set-up of this flight no longer sets the transponder, see
     * CockpitSetup.transponderDone, which a route plugin's tells by the
     * lines of what it did.
     */
    transponderDone() {
      return (
        this.setup.transponderDone() ||
        (this.setupByPlugin &&
          this.setUpSaid() !== "" &&
          this.setupLines
            .get()
            .concat(this.setupEarlier)
            .some((l) =>
              /^Transponder (?:\d{4}(?! stays)|.* only once)/.test(l),
            ))
      );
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
     * shown, see PcNotices.query. First, the route decided on in this
     * flight, so that SkyDemonConnect started in flight hands it out, not
     * the one selected in SkyDemon.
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
        (this.decidedFor ? "&holds=" + queryValue(this.decidedFor) : "") +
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
     * flown yet, the set-up on, as loadsLater says it, "" for
     * nothing: the route plugin, e.g. "The G1000 loads them at the
     * route's start", where it loads the routes and didn't leave this one
     * out there, see keptOut, else the app's own, with how far away it
     * is. Away from it, whatever was set up in this flight before: once
     * the aircraft is there, it moved, which starts the set-up over, see
     * CockpitSetup.moved; not the route just flown, nor one of the flight
     * before, not decided on in this one yet. Near it, for a route it sends by itself there,
     * see recheck, or, sent already, sets up there, see setsUpThere.
     * @param {ServerRoute} route
     */
    setupLater(route) {
      if (this.avionics) {
        // Not for one that starts where the flight flown began, which no
        // turnaround sets up.
        return this.setup.flewFrom(route) || this.keptOut()
          ? ""
          : "The " + this.avionics + " loads them at the route's start";
      }
      // Near it, once a flight: set up for an earlier route, it loads none
      // again, as notLoadedText says.
      const w = this.waiting;
      const s = this.setup;
      if (
        positionKnown() &&
        ((!nearStart(route) &&
          this.decidedFor === route.id &&
          this.setupFlew() === false &&
          !s.flewFrom(route)) ||
          (!s.routeRan() &&
            ((w && w.start && route.id === this.lastId) ||
              this.setsUpThere(route) !== "")))
      ) {
        return (
          "Will be loaded at the route's start (" +
          nmText(distanceFromStart(route)) +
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
          ((!s.routeRan() || tapped) &&
            ((!!p && p.id === route.id && this.setupFor === route.id) ||
              (!!this.setupHeld && this.setupHeld.id === route.id) ||
              (!!s.waiting && s.waiting.route.id === route.id && !s.why))))
      );
    }
