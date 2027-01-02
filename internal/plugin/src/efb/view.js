  // The pages, by their name as Sender.phaseNow has it, with the text of
  // each one's tab.
  const PAGES = [
    ["plan", "Plan"],
    ["cockpit", "Cockpit"],
    ["flight", "Flight"],
  ];

  /**
   * Where a page's cards go: of each layout, those of its left column, which
   * is the upper one in one column, and of its right one.
   * @typedef {[string[], string[]]} Columns
   */

  /**
   * Where the cards go of each page some of which move: in one column as one
   * has it, in two as two, while a card of by shows, else as bare, or as
   * over where the page has no pilot log, see Sender.logRepeats. See
   * SkyDemonConnectView.place.
   * @type {Record<string, { by: string[], one: Columns, two: Columns, bare: Columns, over?: Columns }>}
   */
  const PLACES = {
    // On the left what the pilot does, on the right whether it works out. One
    // that shows during a tap comes last, so that it moves nothing.
    plan: {
      by: ["balanceCard", "fieldsCard"],
      one: [
        ["planCard", "fuelCard"],
        ["balanceCard", "fieldsCard", "importCard", "planCredits"],
      ],
      two: [
        ["planCard", "fuelCard", "importCard", "planCredits"],
        ["balanceCard", "fieldsCard"],
      ],
      bare: [
        ["planCard", "planCredits"],
        ["fuelCard", "importCard", "balanceCard", "fieldsCard"],
      ],
    },
    // The runways about to be used are high: what is looked at less then goes
    // below the pilot log, else beside it, as that may be long. The approach
    // comes before them, and above the log, as both may be out of sight, and
    // so do the frequencies to call as the aircraft arrives. The next route
    // comes before the flight summed up, which is long.
    flight: {
      by: ["fieldNow"],
      one: [
        [
          "nextRouteCard",
          "landedCard",
          "nextCard",
          "live",
          "calls",
          "approachCard",
          "fieldNow",
        ],
        ["logBox", "metarCard", "times"],
      ],
      two: [
        ["landedCard", "nextCard", "live", "calls", "fieldNow"],
        ["nextRouteCard", "approachCard", "logBox", "metarCard", "times"],
      ],
      bare: [
        [
          "landedCard",
          "nextCard",
          "live",
          "calls",
          "fieldNow",
          "metarCard",
          "times",
        ],
        ["nextRouteCard", "approachCard", "logBox"],
      ],
      over: [
        ["landedCard", "nextCard", "calls", "fieldNow"],
        [
          "nextRouteCard",
          "approachCard",
          "live",
          "metarCard",
          "times",
          "logBox",
        ],
      ],
    },
  };

  // The cockpit set-up's switches, by their name here and in the
  // Sender: what each is called and what it does.
  const SWITCHES = /** @type {const} */ ([
    [
      "setupSwitch",
      "Cockpit set-up",
      "At the route's start; without a route, the airport's QNH and radios",
    ],
    ["loadsSwitch", "With fuel and payload", "Off: you load them yourself"],
    [
      "refuelSwitch",
      "Refuel at stops",
      "Off: after a landing the fuel aboard stays, only the payload loads",
    ],
    [
      "nextSwitch",
      "Next frequency on standby",
      "On COM1, e.g. the Tower while you talk to Ground",
    ],
    [
      "bugSwitch",
      "Heading bug and course",
      "To the runway and the final; an HSI's course to each GPS leg",
    ],
  ]);
  const CREATE_HINT = "Makes a SkyDemon aircraft of this one, on the PC";

  /**
   * The width of el, in px, as laid out: its box's, else its content's
   * and padding's, 0 for none, e.g. not shown, or where the engine says
   * neither.
   * @param {any} el
   */
  function boxWidth(el) {
    if (!el) {
      return 0;
    }
    const rect =
      typeof el.getBoundingClientRect === "function"
        ? Number(el.getBoundingClientRect().width)
        : 0;
    return rect > 0 ? rect : Number(el.clientWidth) || 0;
  }

  /** The page's text size, in px, for its width px: see FONT_PX. */
  function fontFor(px) {
    return Math.min(
      FONT_MAX_PX,
      Math.max(FONT_PX, Math.round(px / PX_PER_FONT_PX)),
    );
  }

  /**
   * The app's page: the tabs of its three pages, Plan, Cockpit and
   * Flight, of which it shows one, the status line on all of them, and
   * each page's cards. It opens the page that fits the flight's phase,
   * see Sender.phaseNow, until the pilot picks one. Lines with a triangle
   * at their end show more below them when tapped, each until the flight
   * ends.
   */
  class SkyDemonConnectView extends sdk.DisplayComponent {
    /** @param {ComponentProps & { sender: PageSender }} props */
    constructor(props) {
      super(props);
      // Of its own, as the framework types props as anything: what a window
      // lacks, and a name misspelled, fail make typecheck-js.
      this.sender = props.sender;
      // The page's parts by their names, none before it is rendered: see
      // div.
      /** @type {Record<string, NodeReference<HTMLElement>>} */
      this.refs = {};
      // The parts that show more when their line is tapped, see fold:
      // open, whether each does, of the flight openFor, see PageState,
      // each closed as a flight starts or ends; can, whether each has
      // more to show. openPoint is the point of the pilot log whose
      // details a tap opened, null for none, openLeg the leg flown as it
      // did, and unfolded, whether one opened the points passed, see
      // routeHtml. called is the point shown open by itself, null for none,
      // and shut which of Called's the pilot closed, "" for none, until
      // another is called. openIn is the ID of the route shown by the
      // avionics' flight plan, see logOf, "" for SkyDemon's. openField is
      // the field of the route whose row a tap opened, by its place, null
      // for none.
      /** @type {Record<string, boolean>} */
      this.open = {
        about: false,
        fuel: false,
        balance: false,
        setup: false,
        points: false,
        own: false,
        tools: false,
      };
      /** @type {Record<string, boolean>} */
      this.can = {};
      // told is what the status line says: the cards don't say it again.
      this.told = "";
      this.openFor = 0;
      /** @type {number | null} */
      this.openPoint = null;
      /** @type {number | null} */
      this.openLeg = null;
      this.openIn = "";
      this.unfolded = false;
      /** @type {CalledPoint | null} */
      this.called = null;
      this.shut = "";
      /** @type {number | null} */
      this.openField = null;
      // looking is the number of the earlier flight a tap looks back at, null
      // for none, and lookingAt the turns then, see FlightsFlown: see lookedAt.
      /** @type {number | null} */
      this.looking = null;
      this.lookingAt = 0;
      // shownPage is the page shown, "" until first arranged, phase the
      // flight's, whose page shows unless the pilot picked one, picked, in
      // this phase, "" for none, nor since left, see PageState; pressedAt
      // when a tap began, 0 while none is, and arrangeTimer arranges them
      // once it is done, null without: see arrange. logHeld: the pilot log
      // changed during a tap, which waits for its end, see showDetails, and
      // fieldsHeld, the route's fields, see showFields. pickedPart: the part
      // of the page picked to scroll to, see showPart.
      this.shownPage = "";
      this.phase = "plan";
      this.left = 0;
      this.picked = "";
      this.pickedPart = "";
      this.logHeld = false;
      this.fieldsHeld = false;
      // wide: whether the app's area is WIDE_PX wide or more, and wider than
      // high, as last measured at measuredAt, see onUpdate, and shownWide
      // whether the parts are in two columns: see arrange. font is the text's
      // size set, in px, see fontFor; panel the EFB's panel's size, 0 without,
      // see areaWidth and seenHeight, and onResize the window's resize
      // listener. scale is how large the page is drawn, of its size on the
      // EFB: smaller in a window of the PC's browser, whose page.js sets
      // it, see measure.
      this.wide = false;
      this.shownWide = false;
      this.measuredAt = -Infinity;
      this.font = FONT_PX;
      this.panel = { width: 0, height: 0 };
      this.scale = 1;
      /** @type {(() => void) | null} */
      this.onResize = null;
      // draws: whether the engine draws, see drawsSvg, room, how large the
      // drawings are, null before the page was measured or without them, and
      // trip the one the page Flight shows, null for none: see showTrip.
      this.draws = drawsSvg();
      /** @type {Room | null} */
      this.room = null;
      /** @type {Trip | null} */
      this.trip = null;
      // placed: which layout of PLACES each page has, see place.
      /** @type {Record<string, "one" | "two" | "bare" | "over">} */
      this.placed = {};
      for (const page of Object.keys(PLACES)) {
        this.placed[page] = "one";
      }
      // widthFailed: a width couldn't be read, logged once.
      this.widthFailed = false;
      this.pressedAt = 0;
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.arrangeTimer = null;
      // written: the HTML each part was last given, by its ref, see html.
      /** @type {Record<string, string>} */
      this.written = {};
      this.subs = [];
      // detailsShown is what the pilot log was last made of, with the live
      // log if loggedShown.
      /** @type {unknown[]} */
      this.detailsShown = [];
      this.loggedShown = false;
      // hidden: the EFB paused or closed the app, until it resumes or
      // opens it: the pilot log and the live values, made anew each second
      // in flight, wait for that meanwhile. See showLive. Not before the
      // first pause or close, though the EFB makes the page as it starts,
      // see BootMode: should it never open it, it would stay hidden.
      this.hidden = false;
      // opened: the EFB opened the app once. warned: what the status line
      // said that the aircraft didn't take, each line with when it first
      // did, of which flight and route, "" for none yet, see warnsUntil,
      // and lineUntil when the line is shown again by itself, see onUpdate,
      // Infinity for not.
      this.opened = false;
      this.warned = { flight: 0, route: "", lines: new Map() };
      this.lineUntil = Infinity;
      // alert is what the status line warns of, see Alert, null for none, of
      // what was wrong as it was shown, alertSeen, unless that is less urgent;
      // statusHeld: the line would come or go, which waits for a tap's end.
      /** @type {Alert | null} */
      this.alert = null;
      this.alertSeen = "";
      this.statusHeld = false;
      // tunedShown is what tunedNow made last, of the two it is made of.
      /** @type {{ tuned: Tuned | null, on: Radios | null, both: Tuned | null }} */
      this.tunedShown = { tuned: null, on: null, both: null };
    }

    /**
     * A div of the class cls, with a ref of that name, kept in refs, each
     * if given, and children.
     * @returns {VNode | null}
     */
    div(ref, cls, ...children) {
      /** @type {Record<string, any>} */
      const props = {};
      if (ref) {
        props.ref = this.refs[ref] = sdk.FSComponent.createRef();
      }
      if (cls) {
        props.class = cls;
      }
      return sdk.FSComponent.buildComponent("div", props, ...children);
    }

    render() {
      const div = this.div.bind(this);
      return div(
        "root",
        "skydemon-connect",
        sdk.FSComponent.buildComponent("style", null, STYLE),
        div(
          "main",
          "sdc-main",
          div(
            "",
            "sdc-nav",
            ...PAGES.map(([name, text]) =>
              div(
                name + "Tab",
                "sdc-tab",
                text,
                div(name + "Mark", "sdc-tab-mark"),
              ),
            ),
          ),
          div("statusBar", "sdc-status"),
          this.planPage(),
          this.cockpitPage(),
          this.flightPage(),
        ),
        div("end", "sdc-end"),
      );
    }

    /**
     * The columns of the page of that name, the left one's parts and the
     * right one's, as in one column, see PLACES: one above the other, or,
     * wide, beside each other, see arrange.
     * @param {string} page
     * @param {(VNode | null)[]} left
     * @param {(VNode | null)[]} right
     */
    columns(page, left, right) {
      return this.div(
        "",
        "sdc-cols",
        this.div(page + "Left", "sdc-col", ...left),
        this.div(page + "Right", "sdc-col", ...right),
      );
    }

    /**
     * A part's line to tap, see fold, and what it shows below it, more,
     * else what it is given as HTML.
     * @param {string} name
     * @param {(VNode | null)[]} more
     * @returns {(VNode | null)[]}
     */
    folded(name, ...more) {
      const div = this.div.bind(this);
      return [
        div(
          name + "Fold",
          "sdc-fold",
          div(name + "Line", "sdc-grow"),
          div(name + "Chevron", "sdc-chevron"),
        ),
        div(
          name + "More",
          more.length > 0 ? "sdc-blocks" : "sdc-list",
          ...more,
        ),
      ];
    }

    /**
     * A card's head, with parts, and beside it, or below where that is
     * too narrow, the button of ref name, of text, in the box of ref box.
     * @param {(VNode | null)[]} parts
     * @param {string} box
     * @param {string} name
     * @param {string} text
     */
    split(parts, box, name, text) {
      const div = this.div.bind(this);
      return div(
        "",
        "sdc-split",
        div("", "sdc-grow", ...parts),
        div(box, "sdc-aside", div(name, "sdc-button", text)),
      );
    }

    /** The Plan page: the route, its fuel and payload, and other plans. */
    planPage() {
      const div = this.div.bind(this);
      return div(
        "planPage",
        "",
        this.columns(
          "plan",
          [
            div(
              "planCard",
              "sdc-card",
              div("planHead", "sdc-list"),
              ...this.folded("about"),
              div("fileRoutes", "sdc-buttons"),
              // Below the routes to pick from, one of the two at most.
              div(
                "sendRow",
                "sdc-buttons",
                div("sendHere", "sdc-button sdc-needed", "Send to avionics"),
              ),
              div(
                "useButtons",
                "sdc-buttons",
                div("use", "sdc-button sdc-needed", "Use this route"),
              ),
            ),
            div(
              "fuelCard",
              "sdc-card",
              div("", "sdc-head", "Fuel and payload"),
              div("taxiLine", ""),
              div("fuelHead", ""),
              ...this.folded(
                "fuel",
                div("fuelLoads", "sdc-list"),
                div(
                  "reloadButtons",
                  "sdc-buttons",
                  div("reload", "sdc-button", "Load fuel and payload"),
                ),
              ),
              div("loadedLine", ""),
              div(
                "loadButtons",
                "sdc-buttons",
                div("load", "sdc-button", "Load fuel and payload"),
              ),
              div("loadStatus", ""),
              div("mass", ""),
            ),
          ],
          [
            this.balanceCard(),
            div(
              "fieldsCard",
              "sdc-card",
              div("", "sdc-head", "Takeoff and landing"),
              div("fieldRows", ""),
              ...this.folded("own"),
            ),
            // What a route is handed to and comes from: last, as whether it
            // works out matters more.
            div(
              "importCard",
              "sdc-card",
              div(
                "buttons",
                "sdc-buttons",
                div("file", "sdc-button", "File on VATSIM"),
                div("plan", "sdc-button", "Plan in SimBrief"),
                div("charts", "sdc-button", "Open in Navigraph Charts"),
              ),
              div("fileLine", ""),
              div(
                "importPart",
                "sdc-blocks",
                div(
                  "",
                  "sdc-buttons",
                  div("import", "sdc-button", "Import latest SimBrief plan"),
                ),
                div("importLine", "sdc-list"),
                div(
                  "askButtons",
                  "sdc-buttons",
                  div("keep", "sdc-button sdc-needed", "Keep mine"),
                  div("replace", "sdc-button", "Replace with SimBrief's plan"),
                ),
                div(
                  "openPart",
                  "",
                  div(
                    "",
                    "sdc-buttons",
                    div("open", "sdc-button", "Open in SkyDemon"),
                  ),
                  div("openLine", "sdc-list"),
                ),
              ),
            ),
            div("planCredits", "sdc-plain sdc-credits"),
          ],
        ),
      );
    }

    /**
     * The balance as planned: drawn and in words, always, and, tapped, what
     * they are of.
     */
    balanceCard() {
      const [line, more] = this.folded("balance");
      return this.div(
        "balanceCard",
        "sdc-card sdc-balance",
        line,
        this.div("balanceDrawn", "sdc-shape"),
        this.div("balanceSaid", "sdc-sum"),
        more,
      );
    }

    /**
     * The Cockpit page, all in one column: the steps to a set cockpit while it
     * waits for them, the fuel and payload where they are needed, what
     * happened to the route where it needs a look, what the set-up set, and,
     * below a tap, its switches, Create SkyDemon aircraft and the version.
     */
    cockpitPage() {
      const div = this.div.bind(this);
      const [toolsFold, toolsMore] = this.folded(
        "tools",
        div("setupSwitch", "sdc-switch"),
        div("loadsSwitch", "sdc-switch"),
        div("refuelSwitch", "sdc-switch"),
        div("nextSwitch", "sdc-switch"),
        div("bugSwitch", "sdc-switch"),
        div(
          "createPart",
          "sdc-blocks sdc-rule",
          this.split(
            [
              div("", "sdc-name", "Create SkyDemon aircraft"),
              div("", "sdc-hint", CREATE_HINT),
            ],
            "",
            "create",
            "Create",
          ),
          div("createLine", ""),
          div("created", "sdc-list"),
        ),
        div("versionLine", "sdc-hint"),
      );
      return div(
        "cockpitPage",
        "sdc-one",
        div(
          "",
          "sdc-col",
          div("stepsCard", "sdc-card sdc-steps-card"),
          // Above all else, as the status line sends the pilot to it.
          div(
            "needCard",
            "sdc-card",
            div("", "sdc-head", "Fuel and payload"),
            div("needLine", ""),
            div(
              "needButtons",
              "sdc-buttons",
              div("loadHere", "sdc-button sdc-needed", "Load fuel and payload"),
            ),
            div("needStatus", ""),
          ),
          div(
            "routeCard",
            "sdc-card",
            this.split(
              [div("routeHead", "sdc-head"), div("routeLine", "")],
              "sendButtons",
              "send",
              "Send to avionics",
            ),
          ),
          div(
            "setupCard",
            "sdc-card",
            this.split(
              [div("setupName", "sdc-head"), div("setupHead", "")],
              "setUpButtons",
              "setUp",
              SET_UP_NOW,
            ),
            div("setupBad", "sdc-blocks"),
            div("setupValues", ""),
            div("setupNot", "sdc-hint"),
            ...this.folded(
              "setup",
              div(
                "sentPart",
                "",
                this.split(
                  [div("sentLine", "")],
                  "sentButtons",
                  "sendAgain",
                  "Send again",
                ),
              ),
              div("setupLines", "sdc-list"),
            ),
            // Once all is set, as a tap by mistake would set it again.
            div(
              "againButtons",
              "sdc-buttons",
              div("setUpAgain", "sdc-button", SET_UP_NOW),
            ),
          ),
          div(
            "toolsCard",
            "sdc-card",
            toolsFold,
            // What a switch said is seen without a tap.
            div("switchLine", ""),
            toolsMore,
          ),
        ),
      );
    }

    /**
     * The Flight page: while taxiing in the frequencies there, the earlier
     * flights to look back at, see lookedAt, without what is of now, then the
     * landing and the next route, the next point, what the aircraft does now,
     * the frequencies as it arrives and the approach, then the pilot log, the
     * nearest METAR and the block times: elsewhere in two columns, see PLACES.
     */
    flightPage() {
      const div = this.div.bind(this);
      return div(
        "flightPage",
        "",
        div("taxiIn", "sdc-taxi-in"),
        div("flights", "sdc-buttons"),
        this.columns(
          "flight",
          [
            div("nextRouteCard", "sdc-card sdc-now"),
            div(
              "landedCard",
              "sdc-card",
              div("landed", "sdc-blocks"),
              ...this.folded("points"),
              div("landedCredits", "sdc-credits"),
            ),
            div(
              "nextCard",
              "sdc-card sdc-flown-to sdc-now",
              div("nextHead", "sdc-next"),
              div("nextRow", "sdc-row"),
              div("nextTrip", "sdc-side"),
              div("nextEnd", "sdc-last"),
            ),
            div("live", "sdc-plain sdc-now"),
            div("calls", "sdc-calls sdc-now"),
            div("approachCard", "sdc-card sdc-now"),
            div("fieldNow", "sdc-card sdc-now"),
          ],
          [
            div("logBox", "sdc-log", div("log", "")),
            div("metarCard", "sdc-card sdc-now"),
            div("times", "sdc-plain sdc-now"),
          ],
        ),
      );
    }

    onAfterRender(node) {
      super.onAfterRender(node);

      const sender = this.sender;
      const r = this.refs;
      /** @type {(ref: string, then: () => void) => void} */
      const tap = (ref, then) => {
        r[ref].instance.addEventListener("click", then);
      };
      for (const [name] of PAGES) {
        tap(name + "Tab", () => this.pick(name));
      }
      tap("statusBar", () => this.openStatus());
      tap("send", () => sender.sendNewest());
      tap("sendHere", () => sender.sendNewest());
      tap("sendAgain", () => sender.sendNewest());
      tap("setUp", () => sender.setUpNow());
      tap("setUpAgain", () => sender.setUpNow());
      tap("load", () => sender.loadNewest());
      tap("reload", () => sender.loadNewest());
      tap("loadHere", () => sender.loadNewest());
      tap("file", () => sender.fileOnVatsim());
      tap("plan", () => sender.planInSimBrief());
      tap("charts", () => sender.openInCharts());
      r.fileRoutes.instance.addEventListener("click", (e) =>
        this.tapFileRoutes(e),
      );
      tap("use", () => sender.useFileRoute());
      r.flights.instance.addEventListener("click", (e) => this.tapFlights(e));
      tap("create", () => sender.createAircraft());
      tap("import", () => sender.importSimBrief());
      tap("replace", () => sender.answerSimBrief(true));
      tap("keep", () => sender.answerSimBrief(false));
      tap("open", () => sender.openInSkyDemon());
      tap("setupSwitch", () => sender.toggleSetup());
      tap("loadsSwitch", () => sender.toggleLoads());
      tap("refuelSwitch", () => sender.toggleRefuel());
      tap("nextSwitch", () => sender.toggleNext());
      tap("bugSwitch", () => sender.toggleBug());
      r.log.instance.addEventListener("click", (e) => this.tapLog(e));
      for (const ref of ["fieldsCard", "fieldNow"]) {
        r[ref].instance.addEventListener("click", (e) => {
          const of = tappedAttribute(e && e.target, FIELD_ATTR);
          const at = tappedNumber(e && e.target, FIELD_ROW_ATTR, 0);
          if (of) {
            sender.pickField(of);
          } else if (at !== null) {
            this.openField = this.openField === at ? null : at;
            this.showFields();
          }
        });
      }
      for (const name of Object.keys(this.open)) {
        tap(name + "Fold", () => this.toggle(name));
      }
      tap("balanceDrawn", () => this.toggle("balance"));
      tap("balanceSaid", () => this.toggle("balance"));
      // A tap holds back another page and the pilot log's changes, see
      // arrange and showDetails.
      const root = r.root.instance;
      root.addEventListener("mousedown", () => {
        this.pressedAt = Date.now();
      });
      root.addEventListener("mouseup", () => this.released());
      // Also should the EFB tell a tap's click alone: that of a part of
      // the page comes here after it. Of a frequency, wherever on the
      // page, it tunes that, see freqsHtml.
      root.addEventListener("click", (e) => {
        const of = tappedFrequency(e && e.target);
        if (of) {
          sender.tuner.tune(of);
        }
        if (this.pressedAt > 0) {
          this.released();
        }
      });

      const status = () => this.showStatus();
      const route = () => this.showRoute();
      const setup = () => this.showSetup();
      const fuel = () => this.showFuel();
      const plan = () => this.showPlan();
      const tool = () => this.showTools();
      const all = (subjects, show) =>
        this.subs.push(...subjects.map((s) => s.sub(show)));
      all([sender.page], () => this.showPage());
      all(
        [
          sender.status,
          sender.sent,
          sender.taxiStatus,
          sender.skyDemonStatus,
          sender.canSend,
          sender.setupStatus,
          sender.setupLines,
          sender.setupState,
          sender.steps,
          sender.balance,
        ],
        status,
      );
      all(
        [
          sender.status,
          sender.setupStatus,
          sender.setupLines,
          sender.setupState,
          sender.canSetUp,
          sender.steps,
          sender.loadStatus,
          sender.bugSaid,
          sender.courseSaid,
        ],
        setup,
      );
      all([sender.details, sender.noRoute, sender.procedures], route);
      all([sender.cruiseKept], route);
      all([sender.fields, sender.details], () => this.showFields());
      all(
        [
          sender.taxiStatus,
          sender.balance,
          sender.canLoad,
          sender.loadStatus,
          sender.mass,
          sender.aircraft,
          sender.setupLines,
          sender.steps,
        ],
        fuel,
      );
      all(
        [
          sender.live,
          sender.log,
          sender.tuned,
          sender.radios,
          sender.called,
          sender.approach,
          sender.taxiIn,
          sender.flightsShown,
        ],
        () => this.showLive(),
      );
      all([sender.times, sender.flown], () => this.showTimes());
      all(
        [
          sender.canFile,
          sender.fileStatus,
          sender.fileRoutes,
          sender.filePicked,
          sender.canUse,
          sender.flightsShown,
          sender.importStatus,
          sender.importQuestion,
          sender.canOpen,
          sender.openStatus,
          sender.status,
          sender.sent,
          sender.details,
          sender.noRoute,
        ],
        plan,
      );
      all(
        [
          sender.setupSwitch.on,
          sender.setupSwitch.status,
          sender.loadsSwitch.on,
          sender.loadsSwitch.status,
          sender.refuelSwitch.on,
          sender.refuelSwitch.status,
          sender.nextSwitch.on,
          sender.nextSwitch.status,
          sender.bugSwitch.on,
          sender.bugSwitch.status,
          sender.createStatus,
          sender.created,
          sender.connectVersion,
          sender.status,
        ],
        tool,
      );
      this.watchSize();
      // Shown from the start, not waiting for the EFB to open it.
      this.showAll();
    }

    /**
     * Measures again as the EFB's panel or window says it was resized, where
     * they do: not waiting for the next onUpdate.
     */
    watchSize() {
      const w = typeof window !== "undefined" ? window : null;
      const panel = w && w.PanelSize;
      for (const side of /** @type {const} */ (["width", "height"])) {
        const of = panel && panel[side];
        if (of && typeof of.sub === "function") {
          this.panel[side] = Number(of.get()) || 0;
          this.subs.push(
            of.sub((px) => {
              this.panel[side] = Number(px) || 0;
              this.remeasure();
            }),
          );
        }
      }
      if (w && typeof w.addEventListener === "function") {
        this.onResize = () => this.remeasure();
        w.addEventListener("resize", this.onResize);
      }
    }

    /** Shows all of the page as the sender has it. */
    showAll() {
      this.showTools();
      this.showRoute();
      this.showTimes();
      this.showLive();
      this.showPlan();
      this.showFields();
      this.showPage();
    }

    /**
     * Sets the HTML of the part of ref name to html, its text kept
     * together, see keepTogether, where it changed, and in it the widths it
     * tells, see WIDTH_ATTR.
     */
    html(name, html) {
      if (this.written[name] === html) {
        return;
      }
      this.written[name] = html;
      const { instance } = this.refs[name];
      instance.innerHTML = keepTogether(html);
      const all = html.includes(WIDTH_ATTR)
        ? instance.querySelectorAll("[" + WIDTH_ATTR + "]")
        : [];
      for (const el of /** @type {any} */ (Array.from(all))) {
        el.style.width = el.getAttribute(WIDTH_ATTR) + "%";
      }
    }

    /** Shows the part of ref name, if yes, else leaves no room for it. */
    shown(name, yes) {
      this.refs[name].instance.style.display = yes ? "" : "none";
    }

    /** The part of ref name with html, see html, left out where "". */
    part(name, html) {
      this.html(name, html);
      this.shown(name, html !== "");
    }

    /**
     * Shows what the page shows by the flight, see PageState: the page
     * of its phase, unless the pilot picked one in it, see arrange, its
     * folds closed as a flight starts or ends, and the buttons it needs.
     */
    showPage() {
      const page = this.sender.page.get();
      if (page.flight !== this.openFor) {
        this.openFor = page.flight;
        this.openPoint = null;
        this.shut = "";
        this.unfolded = false;
        this.openField = null;
        this.picked = "";
        for (const name of Object.keys(this.open)) {
          this.open[name] = false;
          this.fold(name, this.written[name + "Line"] || "", this.moreOf(name));
        }
        this.showLive();
        this.showFields();
        // Which switches are off is told only while they are folded.
        this.showTools();
      }
      if (page.phase !== this.phase || page.left > this.left) {
        this.phase = page.phase;
        this.picked = "";
      }
      this.left = page.left;
      this.arrange();
      this.showStatus();
      this.showFuel();
    }

    /**
     * Shows the page of that name, tapped, until the next phase, or the
     * aircraft leaves the blocks again, from its top or, of a tap for a part
     * of it, from that, see showPart.
     * @param {string} name
     * @param {string} [part]
     */
    pick(name, part = "") {
      this.picked = name;
      this.pickedPart = part;
      if (part !== "" && this.looking !== null) {
        // What it is a tap for is of now.
        this.looking = null;
        this.showLive();
      }
      this.arrange();
      this.showPart();
    }

    /**
     * Shows the page picked, else the phase's, from its top, in one
     * column, or, wide, in two, and has its cards where they go, see place.
     * Once a tap is done, not during one, so that nothing moves under a
     * finger: once it ends, or PRESS_MS after it began at most, should the
     * EFB not tell its end.
     */
    arrange() {
      const page = this.picked || this.phase;
      const wide = this.wide;
      const turns = page !== this.shownPage;
      if ((turns || wide !== this.shownWide) && !this.pressing()) {
        if (turns) {
          this.shownPage = page;
          for (const [name] of PAGES) {
            this.shown(name + "Page", name === page);
            this.refs[name + "Tab"].instance.classList.toggle(
              "sdc-on",
              name === page,
            );
          }
          this.refs.root.instance.scrollTop = 0;
          this.showStatus();
        }
        this.shownWide = wide;
        this.refs.main.instance.classList.toggle("sdc-wide", wide);
      }
      this.place();
    }

    /**
     * Has the cards of the pages where PLACES has them now, not during a tap,
     * see arrange. While the page Plan shows a route, one that decides it is
     * gone only until SkyDemonConnect answered for the next: the others wait
     * for that, not to jump to and fro.
     */
    place() {
      for (const [page, places] of Object.entries(PLACES)) {
        const back = page === "flight" ? this.lookedAt() : null;
        const by =
          !back &&
          places.by.some(
            (name) => this.refs[name].instance.style.display !== "none",
          );
        const alone =
          places.over && (back ? back.repeats : this.sender.logRepeats());
        const to = !this.shownWide
          ? "one"
          : by
            ? "two"
            : alone
              ? "over"
              : "bare";
        const was = this.placed[page];
        const waits =
          page === "plan" &&
          page === this.shownPage &&
          was === "two" &&
          to === "bare" &&
          !!this.routeShown();
        if (to === was || waits || this.pressing()) {
          continue;
        }
        this.placed[page] = to;
        (places[to] || places.bare).forEach((names, i) => {
          const column = this.refs[page + (i === 0 ? "Left" : "Right")];
          const { children } = column.instance;
          names.forEach((name, at) => {
            const card = this.refs[name].instance;
            if (children[at] !== card) {
              column.instance.insertBefore(card, children[at] || null);
            }
          });
        });
      }
      // With nothing to show beside it, before the engines run, the pilot log
      // has all of the width.
      if (!this.pressing()) {
        const left = /** @type {HTMLElement[]} */ (
          Array.from(this.refs.flightLeft.instance.children)
        );
        this.shown(
          "flightLeft",
          left.some((card) => card.style.display !== "none"),
        );
      }
    }

    /**
     * Whether a tap has begun that may not be done, see arrange: then
     * released is called once it is, or PRESS_MS after it began.
     */
    pressing() {
      const since = Date.now() - this.pressedAt;
      if (!(this.pressedAt > 0 && since < PRESS_MS)) {
        return false;
      }
      if (this.arrangeTimer === null) {
        this.arrangeTimer = setTimeout(() => {
          this.arrangeTimer = null;
          this.released();
        }, PRESS_MS - since);
      }
      return true;
    }

    /** A tap is done: shows what waited for its end. */
    released() {
      this.pressedAt = 0;
      if (this.arrangeTimer !== null) {
        clearTimeout(this.arrangeTimer);
        this.arrangeTimer = null;
      }
      this.arrange();
      this.showPart();
      // The log and the fields after the tap's click, which comes next and
      // is of a row as it is, and so the status line, which moves all.
      if (this.logHeld || this.fieldsHeld || this.statusHeld) {
        const { logHeld, fieldsHeld, statusHeld } = this;
        this.logHeld = false;
        this.fieldsHeld = false;
        this.statusHeld = false;
        this.arrangeTimer = setTimeout(() => {
          this.arrangeTimer = null;
          if (logHeld) {
            this.showLive();
          }
          if (fieldsHeld) {
            this.showFields();
          }
          if (statusHeld) {
            this.showStatus();
          }
        }, 0);
      }
    }

    /**
     * The width of the app's page, in px: the first of its area's, the
     * box's the EFB puts it in, the EFB's panel's, as the EFB API's
     * PanelSize tells it, and its window's that has one, as Coherent GT
     * may lay out a box without telling its size; 0 for none, e.g. as
     * the EFB makes the page, before it shows it, and before it is
     * rendered.
     */
    areaWidth() {
      if (!this.refs.root) {
        return 0;
      }
      const root = this.refs.root.instance;
      const w = typeof window !== "undefined" ? window : null;
      const doc = typeof document !== "undefined" ? document : null;
      /** @type {[string, () => unknown][]} */
      const widths = [
        ["area", () => boxWidth(root)],
        ["container", () => boxWidth(root && root.parentElement)],
        ["panel", () => this.panel.width],
        [
          "window",
          () =>
            (doc && doc.documentElement && doc.documentElement.clientWidth) ||
            (w && w.innerWidth),
        ],
      ];
      for (const [by, width] of widths) {
        let px = 0;
        try {
          px = Math.round(Number(width()));
        } catch (e) {
          // Logged once: measured again each MEASURE_MS.
          if (!this.widthFailed) {
            this.widthFailed = true;
            console.error(
              "[SkyDemonConnect] width by " + by + ": " + errorText(e),
            );
          }
        }
        if (px > 0 && Number.isFinite(px)) {
          return px;
        }
      }
      return 0;
    }

    /**
     * The height of what is seen of the page, in px: the EFB's panel's or its
     * window's, the lower one, 0 for none. Not that of a box, which may be its
     * content's, another in one column than in two, and in the PC's browser
     * gets lower while a tap is on its way.
     */
    seenHeight() {
      const w = typeof window !== "undefined" ? window : null;
      const known = [this.panel.height, w ? Number(w.innerHeight) : 0].filter(
        (px) => px > 0,
      );
      return known.length > 0 ? Math.min(...known) : 0;
    }

    /**
     * Measures the app's page, see areaWidth, sizes its text for it, see
     * fontFor, and puts the pages' parts in two columns from WIDE_PX on where
     * it is wider than what is seen is high, or no height is known, else in
     * one, see arrange: each as on the EFB, of a page drawn at scale. Nothing
     * without a width.
     */
    measure() {
      const area = this.areaWidth();
      const px = Math.round(area / this.scale);
      if (!px) {
        return;
      }
      const font = fontFor(px);
      if (font !== this.font) {
        this.font = font;
        this.refs.root.instance.style.fontSize = font * this.scale + "px";
      }
      this.refs.main.instance.classList.toggle("sdc-narrow", px < NARROW_PX);
      this.wide = px >= WIDE_PX && area > this.seenHeight();
      this.arrange();
      this.measureDrawings();
    }

    /**
     * Takes how wide a card is within, see STYLE, for the drawings, and makes
     * them anew where that or the text's size changed.
     */
    measureDrawings() {
      const { scale, font } = this;
      const main = boxWidth(this.refs.main.instance) / scale;
      const column = this.shownWide ? (main - COLUMNS_APART_PX) / 2 : main;
      const w = Math.round(column - 2 * CARD_SIDE_PX);
      const was = this.room;
      if (
        !this.draws ||
        !(w > 0) ||
        (was && was.w === w && was.font === font && was.scale === scale)
      ) {
        return;
      }
      this.room = { w, font, scale };
      this.showRoute();
      this.showFields();
      this.showApproach();
    }

    /** Measures again, see measure, while shown. */
    remeasure() {
      if (!this.hidden) {
        this.measure();
      }
    }

    /** Shows or hides what the part name shows below its line: see fold. */
    toggle(name) {
      if (this.can[name]) {
        this.open[name] = !this.open[name];
        this.fold(name, this.written[name + "Line"], this.moreOf(name));
        if (name === "balance") {
          this.showBalance();
        } else if (name === "tools") {
          this.showTools();
        }
      }
    }

    /**
     * What the part name shows below its line, for fold: its HTML, or, of one
     * with parts of its own there, whether it has any to show.
     * @param {string} name
     * @returns {string | boolean}
     */
    moreOf(name) {
      const html = this.written[name + "More"];
      return html === undefined ? !!this.can[name] : html;
    }

    /**
     * Shows the part name's line, with its triangle where it has more to
     * show, and, if open, that below it: each HTML, "" for none, or, of one
     * with parts of its own there, whether they show, see folded.
     * @param {string} name
     * @param {string} line
     * @param {string | boolean} more
     */
    fold(name, line, more) {
      const can = more !== "" && more !== false;
      this.can[name] = can;
      const open = can && this.open[name];
      this.html(name + "Line", line);
      if (typeof more === "string") {
        this.html(name + "More", more);
      }
      this.shown(name + "Fold", line !== "");
      this.shown(name + "Chevron", can);
      this.refs[name + "Fold"].instance.classList.toggle("open", open);
      this.shown(name + "More", open);
    }

    /**
     * What the aircraft needs at the route's fields: on the Plan page all
     * of them, of the route shown there, with the pilot's own figures, and
     * on the Flight page those that count now, see FieldLooks, with the METAR
     * of theirs, see showMetar. Not during a tap, whose row would be another
     * by its end.
     */
    showFields() {
      const f = this.sender.fields.get();
      const d = this.sender.details.get();
      if ((f || this.written.fieldRows) && this.pressing()) {
        this.fieldsHeld = true;
        return;
      }
      const plan = f && d && f.route === d.route.id ? f : null;
      this.shown("fieldsCard", !!plan);
      this.html(
        "fieldRows",
        plan ? fieldsHtml(plan, [0, 1, 2], this.openField, this.room) : "",
      );
      const own = plan ? ownHtml(plan) : "";
      this.fold("own", own && "Your own figures", own);
      const now = f
        ? fieldsHtml(f, f.now, this.openField, this.room, true, this.metar())
        : "";
      this.html("fieldNow", now && "<div>" + now + "</div>");
      this.shown("fieldNow", now !== "");
      this.showMetar();
      this.place();
      this.showAlert();
    }

    /** The METAR of the page Flight, see FieldLooks.metar, null for none. */
    metar() {
      const live = this.sender.live.get();
      return (live && live.metar) || null;
    }

    /**
     * Shows the METAR in a card of its own, but where its field's runway
     * shows, below that: see showFields.
     */
    showMetar() {
      const metar = this.metar();
      const f = this.sender.fields.get();
      const shown = !!f && !!metar && f.now.some((at) => at === metar.at);
      const html = shown ? "" : metarHtml(metar);
      if (this.written.metarCard !== html) {
        this.written.metarCard = html;
        // Its text as the sim gives it, see metarHtml.
        this.refs.metarCard.instance.innerHTML = html;
      }
      this.shown("metarCard", html !== "");
    }

    /** Fills the button of ref name where the page needs it, see STYLE. */
    needed(name, yes) {
      this.refs[name].instance.classList.toggle("sdc-needed", yes);
    }

    /**
     * What the page says of the cockpit set-up: what it did, its summary
     * and lines, and whether the aircraft didn't take some of it, see
     * Sender.setupWarn, else what it does, see Sender.setupState, its
     * first line the summary, waiting then, with the line of the arrival
     * presets last, where that is all it did, see Sender.arrivalAlone.
     * Loaded since, the line of why it didn't load the fuel and payload is
     * what that load came to, see Sender.loadsSince, as is that of what the
     * aircraft didn't take, where it didn't again; and what the route had
     * none of then isn't told where that load had some, see nowPlanned.
     * @returns {SetupShown}
     */
    setupShown() {
      const s = this.sender;
      const said = s.setUpSaid();
      const state = s.setupState.get();
      const arrival = s.arrivalAlone();
      if (said !== "" || (arrival !== "" && state === "")) {
        const since = s.loadsSince();
        const loads = (since !== null && s.route && s.route.loads) || [];
        const told = (/** @type {string[]} */ lines) =>
          lines
            .map((l) =>
              (since !== null && NOT_LOADED.test(l)) ||
              (since && l.startsWith(PARTLY_LOADED))
                ? since
                : l,
            )
            .filter((l) => l && !nowPlanned(l, loads));
        return {
          summary: said || arrival,
          lines: said ? told(s.setupLines.get()) : [],
          earlier: said ? told(s.setupEarlier) : [],
          warn: s.setupWarn,
          waiting: false,
          arrival: said === "",
        };
      }
      const lines = state !== "" ? state.split("\n") : [""];
      return {
        summary: whereToTap(lines[0], s.canSetUp.get()),
        lines: arrival ? withArrival(lines.slice(1), arrival) : lines.slice(1),
        earlier: [],
        warn: false,
        waiting: true,
        arrival: false,
      };
    }

    /**
     * Until when the status line says that the aircraft didn't take all of
     * setup, see setupShown: SETUP_WARN_MS from when it first said so for
     * the newest of its lines that tell it, or for its summary where none
     * does, e.g. of the arrival presets alone; without an end while the
     * page isn't shown. The same line counts anew for another flight or
     * route, but not for a route saved in flight, which the cockpit isn't
     * set up for before the turnaround.
     * @param {SetupShown} setup
     */
    warnsUntil(setup) {
      if (this.hidden || !this.opened) {
        return Infinity;
      }
      const { flight, flown } = this.sender.page.get();
      const newest = this.sender.route;
      const route = newest && !flown ? newest.id : this.warned.route;
      if (flight !== this.warned.flight || route !== this.warned.route) {
        this.warned = { flight, route, lines: new Map() };
      }
      const { lines } = this.warned;
      const told = setup.earlier.concat(setup.lines).filter(warnsLine);
      if (told.length === 0) {
        told.push(setup.summary.replace(SET_AT, ""));
      }
      for (const l of told) {
        if (!lines.has(l)) {
          lines.set(l, Date.now());
        }
      }
      return Math.max(...told.map((l) => lines.get(l))) + SETUP_WARN_MS;
    }

    /**
     * What is wrong, for the status line, see Alert: with the fuel in flight,
     * until the landing is summed up, and before the engines run with the plan
     * of the route shown: what is bad on every page, if that route counts for
     * the flight, the rest on the page Plan alone; before the plan, and after
     * the fuel in flight, that the aircraft weighs more than its maximum, see
     * massAlert, where the page Plan says so, after a load or without a
     * route, see ownShown: on the ground before the takeoff alone, as nothing
     * can be taken out of it in the air, nor on a touch-and-go or the landing
     * roll. null for nothing.
     * @returns {Alert | null}
     */
    alertNow() {
      const s = this.sender;
      const live = s.live.get();
      const page = s.page.get();
      const own = this.ownShown();
      const { takeoff, landing } = s.times.get();
      const before = !page.airborne && takeoff === null && landing === null;
      const heavy = before
        ? massAlert(s.mass.get() || (own && own.mass))
        : null;
      if (live || page.flown) {
        return this.landedShown()
          ? null
          : fuelAlert(this.logShown(), live) ||
              heavy ||
              (page.airborne || !this.asksNow()
                ? weatherAlert(s.fields.get(), live, page.airborne)
                : null);
      }
      if (heavy) {
        return heavy;
      }
      const d = this.routeShown();
      if (!d || !d.legs || d.legs.legs.length === 0) {
        return null;
      }
      const alert = plannedAlert(d, s.fields.get(), this.balanceShown());
      return alert &&
        (this.shownPage === "plan" ||
          (alert.mark === "bad" && s.counts(d.route)))
        ? alert
        : null;
    }

    /**
     * Whether the status line has the pilot do something, or wait for it, which
     * comes before the crosswind: the set-up's steps, a route to send or to
     * load, or the avionics' question.
     */
    asksNow() {
      const s = this.sender;
      const { send, asked, loading, asks } = s.page.get();
      return !!(s.steps.get() || send || asked || loading || asks);
    }

    /** Shows the status line anew where what is wrong changed: see alertNow. */
    showAlert() {
      const alert = this.alertNow();
      if ((alert ? alert.text : "") !== this.alertSeen) {
        this.showStatus();
      }
    }

    /**
     * The status line, see statusOf, on every page, but in the air while all is
     * well: its mark is on the tab of the page it leads to, too; the steps to a
     * set cockpit, see stepsHtml, while the set-up waits for them, and what the
     * cards say beside that line: see showSetup, showSent, showSend and
     * showFuel.
     */
    showStatus() {
      const s = this.sender;
      const page = s.page.get();
      const status = s.status.get();
      const next = this.nextRoute();
      const skyDemon = s.skyDemonStatus.get();
      const setup = this.setupShown();
      const alert = this.alertNow();
      this.alertSeen = alert ? alert.text : "";
      const says = {
        alert,
        status,
        sent: this.sent(),
        counts: s.counts(s.route),
        failing: s.failing !== null,
        taxi: s.taxiStatus.get(),
        taxiBad: this.taxiOfBalance() && this.balanceTone() === "bad",
        skyDemon,
        // Checked as it taxied out, that check tells of the loads.
        page: s.taxiChecked ? Object.assign({}, page, { load: null }) : page,
        steps: s.steps.get(),
        setup,
        of: s.setupOf(),
        next: !!next && next.text !== "",
      };
      let line = statusOf(says);
      this.lineUntil =
        line.quiet === undefined ? Infinity : this.warnsUntil(setup);
      if (Date.now() >= this.lineUntil) {
        this.lineUntil = Infinity;
        line = statusOf(
          Object.assign(says, {
            setup: Object.assign({}, setup, { warn: false }),
          }),
        );
      }
      this.alert = line.alert || null;
      // An angle where the pilot has something to do on the page a tap
      // opens, not in SkyDemon: no page has more of that, so no tab its mark.
      const leads = this.statusPage();
      const there = line.text !== "" && line.text !== skyDemon;
      const more =
        this.shownPage !== leads &&
        there &&
        ["warn", "bad", "busy"].includes(line.mark);
      this.html("statusBar", statusLineHtml(line, more));
      const { classList } = this.refs.statusBar.instance;
      classList.toggle(
        "sdc-alert",
        line.mark === "bad" || line.mark === "warn",
      );
      classList.toggle("sdc-warn", line.mark === "warn" && !line.quiet);
      classList.toggle("sdc-low", line.mark === "bad");
      classList.toggle("sdc-todo", !!line.step);
      for (const [name] of PAGES) {
        this.part(
          name + "Mark",
          name === leads && there ? markHtml(line.mark) : "",
        );
      }
      const shows = line.text !== "" && !(page.airborne && line.mark === "ok");
      const { style } = this.refs.statusBar.instance;
      if ((style.display === "none") === shows && this.pressing()) {
        this.statusHeld = true;
      } else {
        this.shown("statusBar", shows);
      }
      const send = s.sendText();
      for (const name of ["send", "sendHere", "sendAgain"]) {
        this.refs[name].instance.textContent = send;
      }
      this.showSend();
      const steps = s.steps.get();
      this.part(
        "stepsCard",
        // Where to go isn't in the line.
        steps ? stepsHtml(steps, !steps.away && line.text === steps.short) : "",
      );
      const told = this.told;
      this.told = line.text;
      this.showSetup();
      if (told !== line.text) {
        this.showFuel();
      }
    }

    /**
     * What happened to the route, unless the status line says it: in a card of
     * its own, with the button that sends it, filled where the page needs it,
     * see PageState, else, once the avionics have it as planned, below the tap
     * on what the set-up set, where that has lines and is of it, whose name
     * its card has then, as nothing is left to do.
     * @param {boolean} lines
     */
    showSent(lines) {
      const s = this.sender;
      const page = s.page.get();
      const status = s.status.get();
      // Its name where the line may not have it: of the newest route.
      const d = this.routeShown();
      const name =
        d && s.counts(d.route) && (!s.route || s.route.id === d.route.id)
          ? escapeHtml(d.route.name)
          : "";
      const failing = s.failing !== null;
      const { mark, text } =
        !failing && (page.send || page.asked || page.loading)
          ? routeSaid(page, status)
          : {
              mark: failing ? "warn" : sentMark(this.sent(), status),
              text: status,
            };
      const can = page.send || s.canSend.get();
      const next = s.steps.get();
      const of = next ? !next.airport : s.setupOf() === "route";
      const below = mark === "ok" && !page.send && lines && of;
      const line = text && text !== this.told ? markedHtml(mark, text) : "";
      this.html("routeHead", name ? "Route " + name : "Route");
      this.part("routeLine", line);
      this.shown("sendButtons", can);
      this.needed("send", page.send);
      this.shown("routeCard", !below && (can || line !== ""));
      this.html("sentLine", below ? markedHtml(mark, text) : "");
      this.shown("sentButtons", can);
      this.shown("sentPart", below);
      this.html(
        "setupName",
        "Cockpit" +
          (below && name ? ' <span class="sdc-dim">for</span> ' + name : ""),
      );
    }

    /** Whether the avionics have the newest route, for this flight. */
    sent() {
      // Not the green of a route sent for the flight before.
      const s = this.sender;
      return s.sent.get() && (!s.route || s.counts(s.route));
    }

    /** The balance of the route the page shows, null without. */
    balanceShown() {
      const d = this.routeShown();
      return balanceFor(this.sender.balance.get(), d && d.route);
    }

    /**
     * The cruise measured near the one of the route the page shows, null
     * without, and what its fuel is too low for by it, see measuredLow.
     */
    measuredShown() {
      const d = this.routeShown();
      const cruise = d && cruiseMeasured(d.route, this.sender.cruiseKept.get());
      return { cruise, low: d ? measuredLow(d, cruise) : "" };
    }

    /** The tone of the balance of the route the page shows, "" without. */
    balanceTone() {
      const answer = this.balanceShown();
      return answer && answer.balance ? answer.balance.tone : "";
    }

    /** Whether the line before the takeoff is of the balance: see taxiText. */
    taxiOfBalance() {
      const taxi = this.sender.taxiStatus.get();
      return taxi !== "" && taxi === balanceWarning(this.balanceShown());
    }

    /**
     * The page a tap on the status line opens: where what it says is. While
     * SkyDemonConnect doesn't answer it says that instead, see statusOf.
     */
    statusPage() {
      return this.alert
        ? this.alert.page
        : this.sender.failing === null && this.taxiOfBalance()
          ? "plan"
          : "cockpit";
    }

    /**
     * A tap on the status line: opens its page, and there the card of what it
     * warns of, that of the balance unfolded, as that says what to do. Where it
     * says that SkyDemonConnect doesn't answer, it asks that at once, as the
     * pilot may have started it just now: by itself it asks every RETRY_MS.
     */
    openStatus() {
      if (this.sender.failing !== null) {
        this.sender.pollNow();
      }
      const page = this.statusPage();
      const part = this.alert
        ? this.alert.part
        : page === "plan"
          ? "balanceCard"
          : "";
      if (part === "balanceCard" && !this.open.balance) {
        this.toggle("balance");
      }
      this.pick(page, part);
    }

    /**
     * Scrolls to the part a tap was for, see pick, once its page is shown: to
     * where the page begins, clear of the EFB's bar above it.
     */
    showPart() {
      if (this.pickedPart === "" || this.shownPage !== this.picked) {
        return;
      }
      const [part, main] = [this.pickedPart, "main"].map(
        (name) => this.refs[name].instance.getBoundingClientRect().top,
      );
      this.pickedPart = "";
      this.refs.root.instance.scrollTop = part - main;
    }

    /**
     * The Plan page's Send to avionics, where the page needs it, see
     * PageState: not beside Use this route, as it would send the route
     * handed out, not the one picked above it.
     */
    showSend() {
      const s = this.sender;
      this.shown(
        "sendRow",
        s.page.get().send && !(s.canFile.get() && s.canUse.get()),
      );
    }

    /**
     * What the set-up will set while it waits for the steps, as far as known,
     * see comingCells, what it set before below a tap, else what it set, what
     * is to set by hand and what not, see setupCells, or why it didn't set up,
     * but not again what the status line says; all it said below a tap, with
     * the route sent, see showSent; and Set up the cockpit now, filled where
     * the page needs it, but not before the first set-up at the route's start,
     * which a tap wouldn't have sooner.
     */
    showSetup() {
      const s = this.sender;
      const steps = s.steps.get();
      const setup = this.setupShown();
      const done = !setup.waiting;
      // Not where the fuel and payload alone are yet to load.
      const next = steps && !steps.loads ? steps : null;
      // The heading bug at takeoff or on final, and NAV1's course since, in the
      // place of their lines.
      const since = next ? [] : [s.bugSaid.get(), s.courseSaid.get()];
      const cells = setupCells(
        withSince(done && !next ? setup.lines : [], since),
        s.setUpLoads,
        next ? [] : setup.earlier,
      );
      const { hand, bad, not } = this.setupTold(cells);
      const card = {
        line: "",
        lines: setup.lines,
        figures: cells.figures,
        hint: not.length > 0 ? "Not set: " + not.join(", ") : "",
      };
      if (next) {
        Object.assign(card, this.setupToCome(next, setup));
      } else if (done) {
        const wrong = hand.length + bad.length > 0;
        card.line = this.setupDoneHead(setup, wrong, card.figures.length > 0);
      } else {
        Object.assign(card, this.setupWaits(setup, card.hint));
      }
      const { line, lines, figures, hint } = card;
      // What a tap on its button asked for, see PageState.
      const asks = s.page.get().asks;
      this.part(
        "setupHead",
        asks ? (asks === this.told ? "" : markedHtml("busy", asks)) : line,
      );
      this.part(
        "setupBad",
        (hand.length > 0
          ? alertHtml("sdc-warn", "Set by hand, not taken by this aircraft:") +
            figuresHtml(escapedFigures(hand), "sdc-three sdc-hand")
          : "") + bad.map((l) => alertHtml("sdc-warn", escapeHtml(l))).join(""),
      );
      this.part(
        "setupValues",
        figuresHtml(
          escapedFigures(figures),
          "sdc-three" + (next ? " sdc-coming" : ""),
        ),
      );
      // Beside what a tap asked for, not what else would have it set.
      this.part("setupNot", escapeHtml(asks && !done && !next ? "" : hint));
      const all = (
        next && !next.back && setup.summary ? [setup.summary] : []
      ).concat(
        done ? withSince(lines, since) : lines,
        setup.earlier.length > 0 ? ["Set before:"] : [],
        setup.earlier,
      );
      this.html("setupLines", setupHtml(all));
      this.showSent(all.length > 0);
      this.fold(
        "setup",
        all.length > 0
          ? done
            ? "All it set, and why"
            : "What it waits for"
          : "",
        all.length > 0,
      );
      this.showSetUp(done, next);
    }

    /**
     * What of cells, see setupCells, the card of the set-up tells, without
     * what the card of the fuel and payload says of them, see showFuel: that
     * they differ, before takeoff, not why.
     * @param {ReturnType<typeof setupCells>} cells
     */
    setupTold({ hand, bad, not }) {
      const need = this.sender.page.get().load;
      const loaded = this.sender.loadStatus.get();
      return {
        hand,
        bad: bad.filter((l) => l !== need && !saidPartly(loaded, l)),
        not: not.filter(
          (l) =>
            !NOT_LOADED.test(need || "") ||
            !/^fuel (?:and payload )?\(/.test(l),
        ),
      };
    }

    /**
     * What showSetup shows of the set-up that next waits for, after setup, if
     * any: its head, line, as HTML, all it said, lines, its figures, and hint,
     * what else.
     * @param {StepsShown} next
     * @param {SetupShown} setup
     */
    setupToCome(next, setup) {
      const again = !setup.waiting || next.again;
      const { figures, hint } = this.sender.setupComing(next);
      return {
        line: markedHtml(
          "",
          "Will be set" +
            (again ? " again" : "") +
            (next.airport ? " for " + next.airport : ""),
        ),
        lines: next.back ? [] : setup.lines,
        figures,
        hint,
      };
    }

    /**
     * The head of the set-up done, as HTML, see showSetup: its time and why;
     * the values are below, in full. wrong: what it didn't take is told there;
     * values: it set some.
     * @param {SetupShown} setup
     * @param {boolean} wrong
     * @param {boolean} values
     */
    setupDoneHead({ summary, warn }, wrong, values) {
      const at = SET_AT.exec(summary);
      const head = at
        ? summary.slice(0, summary.indexOf(": ", at.index))
        : summary;
      const nothing = summary.endsWith("nothing set");
      const told = nothing || !(values || wrong);
      // As the status line has it, e.g. "Route loaded, cockpit set 14:32Z".
      if (!told && !warn && this.told.endsWith(head.replace(/^C/, "c"))) {
        return "";
      }
      // What is wrong is told below, where that is known.
      const mark = warn ? (wrong ? "" : "warn") : nothing ? "" : "ok";
      return markedHtml(mark, told ? summary : head);
    }

    /**
     * What showSetup shows of a set-up that waits without steps, as
     * setupToCome, but for the figures. hint is what it shows else.
     * @param {SetupShown} setup
     * @param {string} hint
     */
    setupWaits({ summary, lines }, hint) {
      const s = this.sender;
      // After a landing without a next route, what has it set: in full,
      // not below a tap.
      const full = summary.includes(SETUP_NEXT_TEXT);
      const off = !s.setupSwitch.on.get()
        ? SET_UP_OFF_TEXT
        : noneKind(s.reason) === "off"
          ? "Off while SkyDemon routes are off"
          : "Not set yet";
      // The line above has it with the button below it.
      const above = s.page.get().setUp && summary && summary === this.told;
      return {
        line: above ? "" : markedHtml("", summary || s.setUpBefore() || off),
        lines: full ? lines.slice(1) : lines,
        hint: full ? lines[0] || "" : hint,
      };
    }

    /**
     * Set up the cockpit now, see showSetup: done, whether it was set up, and
     * next, the steps the next set-up waits for, null without.
     * @param {boolean} done
     * @param {StepsShown | null} next
     */
    showSetUp(done, next) {
      const s = this.sender;
      const canSetUp = s.canSetUp.get();
      const needs = !!s.page.get().setUp;
      const coming = !!next && !next.away && !next.again;
      // Once all is set, it is the last of the card.
      const again = canSetUp && !needs && done && !next;
      this.shown("setUpButtons", needs || (canSetUp && !coming && !again));
      this.shown("againButtons", again);
      this.needed("setUp", needs);
    }

    /**
     * The route as the details have it: on the Plan page, see planHtml,
     * with what else it is and is planned with, see aboutHtml, its fuel
     * and payload, see showFuel, and on the Flight page the pilot log,
     * unless hidden, see showDetails; its values in the cockpit, see
     * showSetup.
     */
    showRoute() {
      const sender = this.sender;
      const d = this.routeShown();
      const name = sender.noRoute.get();
      const trip = d ? tripOf(d, null, this.room) : null;
      this.html(
        "planHead",
        d
          ? planHtml(d, proceduresOf(sender.procedures.get()), trip)
          : name
            ? '<div class="sdc-title">' + escapeHtml(name) + "</div>"
            : "No route yet",
      );
      const { cruise, low } = this.measuredShown();
      const profile = d
        ? profileHtml(
            d.route,
            !!trip,
            measuredHtml(cruise, d.route, low !== ""),
          )
        : "";
      const about = d
        ? aboutHtml(
            d,
            sender.canFile.get() && sender.fileRoutes.get().length > 0,
          )
        : "";
      this.fold(
        "about",
        profile || !about ? about : '<div class="sdc-dim">' + about + "</div>",
        profile,
      );
      // Of the names of its ends' places, see planHtml.
      const points = d ? d.route.points : [];
      this.part(
        "planCredits",
        creditsHtml(points.slice(0, 1).concat(points.slice(1).slice(-1))),
      );
      if (!this.hidden) {
        this.showLive();
      }
      this.showFuel();
      this.showStatus();
    }

    /**
     * The fuel and payload, see fuelHeadHtml, where they go below a tap,
     * whether they are loaded, or why not, with Load, what loading said
     * and what the aircraft weighs since; while no route counts for the
     * flight, see Sender.countRoute, what the aircraft holds, see
     * ownLoadsHtml, without SkyDemon's plan. Where the page needs Load,
     * see PageState, it is on the Cockpit page too, which the status line
     * opens, until the flight ends, with what it said, and without why it
     * is needed where that says it, see saidPartly.
     */
    showFuel() {
      const s = this.sender;
      const d = this.routeShown();
      const taxi = s.taxiStatus.get();
      const need = s.page.get().load;
      const said = s.loadStatus.get();
      const why = need && !saidPartly(said, need) ? need : "";
      const own = ownLoadsHtml(this.ownShown());
      const { missing = "" } = this.balanceShown() || {};
      const more = d ? loadsHtml(d, missing) : "";
      const differs = !!d && (d.plan.differences || []).length > 0;
      // That of the balance has its card.
      const differ = this.taxiOfBalance() ? "" : taxi;
      this.part(
        "taxiLine",
        differ === "" || differ === this.told
          ? ""
          : alertHtml("sdc-warn", escapeHtml(differ)),
      );
      this.part(
        "fuelHead",
        d ? fuelHeadHtml(d, this.measuredShown().low) : own,
      );
      this.html("fuelLoads", more);
      this.fold(
        "fuel",
        more
          ? differs
            ? alertHtml("sdc-warn", "The aircraft differs from SkyDemon's")
            : "Tanks and seats"
          : "",
        more !== "",
      );
      let loaded = "";
      const missed = s.page.get().missed;
      if (why) {
        loaded = why === this.told ? "" : markedHtml(missed ? "warn" : "", why);
      } else if (s.page.get().later && said === "") {
        loaded = markedHtml("", s.page.get().later);
      } else if (
        need === null &&
        said === "" &&
        !s.page.get().flown &&
        !!d &&
        (s.loadsEarly() === "loaded" ||
          (s.setUpSaid() !== "" && s.setUpHolds(s.route || d.route)))
      ) {
        // The fuel beside it is the planned one, not that kept at a stop.
        const kept = (
          s.setupState.get() || s.setupLines.get().join("\n")
        ).includes("kept: " + KEPT_WHY);
        loaded = markedHtml(
          "ok",
          !kept
            ? "Loaded with the cockpit set-up"
            : (d.route.loads || []).some((l) => !l.fuel)
              ? "Payload loaded with the cockpit set-up, the fuel aboard stays"
              : "The fuel aboard stays: " + KEPT_WHY,
        );
      }
      this.part("loadedLine", d ? loaded : "");
      // Else below the line of the loads, where it has one: nothing is left to
      // do.
      const can = s.canLoad.get();
      const failed = can && said !== "" && s.loadMark.get() === "warn";
      const asks = need !== null || failed || (can && more === "");
      this.shown("loadButtons", asks);
      this.needed("load", need !== null || failed);
      this.shown("reloadButtons", can && !asks);
      const told = said ? loadSaidHtml(s.loadMark.get(), said) : "";
      this.part("loadStatus", told);
      const mass = massHtml(s.mass.get());
      this.part("mass", mass);
      this.shown(
        "fuelCard",
        [differ, this.written.fuelHead, more, said].some((t) => !!t),
      );
      // Needed, or with what a tap on it said: else only on the Plan page.
      // Amber where something is wrong, not where the switch of the fuel and
      // payload is off. That the set-up is, its card below says.
      const line = differ || (why === SET_UP_OFF_TEXT ? "" : why);
      this.part(
        "needLine",
        line === "" || line === this.told
          ? ""
          : markedHtml(differ || missed ? "warn" : "", line),
      );
      const button = need !== null || failed;
      this.shown("needButtons", button);
      // Its button's words are its head, see STYLE.
      this.refs.needCard.instance.classList.toggle("sdc-asks", button);
      this.part("needStatus", told);
      this.shown("needCard", need !== null || said !== "");
      this.showBalance();
    }

    /**
     * The balance as planned of the route shown, no card without: drawn, as
     * far as the engine draws, whole while its table is open, and in words.
     */
    showBalance() {
      const { balance = null } = this.balanceShown() || {};
      this.shown("balanceCard", !!balance);
      this.fold(
        "balance",
        '<span class="sdc-name">Balance</span>' +
          ' <span class="sdc-dim">as planned</span>',
        balance ? balanceTable(balance, this.draws) : "",
      );
      const drawing = balance
        ? envelopeOf(balance, this.open.balance, this.room)
        : null;
      this.part("balanceDrawn", drawing ? drawingHtml(drawing) : "");
      this.html("balanceSaid", balance ? balanceSaid(balance) : "");
      this.place();
      this.showAlert();
    }

    /**
     * The Plan page's buttons: File on VATSIM, Plan in SimBrief and Open in
     * Navigraph Charts only when a route can open them, of a file of several
     * with a row of its routes, to pick the one they open with, and Use this
     * route once that isn't the one handed out, to have it be, each naming it
     * then, with what they said, also once the route went; Import latest
     * SimBrief plan with what it said, and the buttons that answer its question
     * while it asks one, or Open in SkyDemon where offered, with what it said.
     * Not that while SkyDemon routes are off, as SkyDemonConnect refuses it
     * then: the status line says what to do, and changes with the reason.
     */
    showPlan() {
      const s = this.sender;
      const imports = noneKind(s.reason) !== "off";
      this.shown("importPart", imports);
      this.part(
        "importLine",
        importedHtml(s.importMark.get(), s.importStatus.get()),
      );
      this.shown("askButtons", s.importQuestion.get() !== "");
      this.shown("openPart", s.canOpen.get());
      this.part(
        "openLine",
        s.openStatus.get() && markedHtml(s.openMark.get(), s.openStatus.get()),
      );
      const can = s.canFile.get();
      const filed = s.fileStatus.get();
      const routes = s.fileRoutes.get();
      const canUse = s.canUse.get();
      // Not of the route flown, still shown after a turnaround.
      const d = s.details.get();
      const counts = !!d && s.counts(d.route);
      const used = counts ? s.files.served : 0;
      const picked = s.filePicked.get();
      // Which one they are of, while that isn't the one the page shows.
      const of = routes.length > 0 && picked !== used ? "route " + picked : "";
      this.refs.file.instance.textContent =
        "File " + (of && of + " ") + "on VATSIM";
      this.refs.plan.instance.textContent =
        "Plan " + (of && of + " ") + "in SimBrief";
      this.refs.charts.instance.textContent =
        "Open " + (of && of + " ") + "in Navigraph Charts";
      this.refs.use.instance.textContent = "Use " + (of || "this route");
      this.shown("importCard", imports || can || filed !== "");
      this.part("fileLine", filed && markedHtml(s.fileMark.get(), filed));
      this.html(
        "fileRoutes",
        fileRoutesHtml(
          routes,
          picked,
          used,
          s.sent.get(),
          s.flightsShown.get().routes,
        ),
      );
      this.shown("buttons", can);
      this.shown("fileRoutes", can && routes.length > 0);
      this.shown("useButtons", can && canUse);
      this.showSend();
    }

    /**
     * Below a tap, as they are for once: the cockpit set-up's switches, that
     * of its fuel and payload, that of the next frequency and that of the
     * heading bug, Create SkyDemon aircraft with what it said, but not while
     * SkyDemon routes are off, see showPlan, and SkyDemonConnect's version,
     * once an answer told it. What a switch said, and which are off, is seen
     * without the tap.
     */
    showTools() {
      const s = this.sender;
      const off = [];
      for (const [ref, label, hint] of SWITCHES) {
        const on = s[ref].on.get();
        this.html(ref, switchHtml(label, hint, on));
        if (!on) {
          off.push(label.replace(/^(?:With )?(.)/, (_, c) => c.toLowerCase()));
        }
      }
      const can = noneKind(s.reason) !== "off";
      this.shown("createPart", can);
      this.fold(
        "tools",
        "Set-up switches" +
          (can ? ", create aircraft" : "") +
          (off.length > 0 && !this.open.tools
            ? '<div class="sdc-dim">Off: ' + off.join(", ") + "</div>"
            : ""),
        true,
      );
      const said =
        s.setupSwitch.status.get() ||
        s.loadsSwitch.status.get() ||
        s.refuelSwitch.status.get() ||
        s.nextSwitch.status.get() ||
        s.bugSwitch.status.get();
      this.part("switchLine", said && markedHtml("warn", said));
      const created = s.createStatus.get();
      this.part(
        "createLine",
        created ? markedHtml(s.createMark.get(), created) : "",
      );
      this.part("created", createdHtml(s.created.get()));
      const version = s.connectVersion.get();
      this.part(
        "versionLine",
        version ? escapeHtml("SkyDemonConnect " + version) : "",
      );
      // What the set-up will set follows its switches.
      this.showSetup();
    }

    /**
     * Takes the click e on the pilot log: of a point, which opens or closes
     * its details, or of the points passed, which folds them.
     * @param {any} e
     */
    tapLog(e) {
      // Nothing opens in an earlier flight's: its frequencies would tune now.
      if (this.lookedAt()) {
        return;
      }
      const point = tappedNumber(e && e.target, POINT_ATTR, 0);
      const passed = tappedNumber(e && e.target, PASSED_ATTR, 0);
      if (point !== null) {
        const c = this.called;
        const byItself = !!c && c.open && c.at === point;
        if (c && byItself) {
          this.shut = c.of;
        }
        if (this.openPoint === point) {
          this.openPoint = null;
        } else if (!byItself) {
          this.openPoint = point;
        }
        const live = this.sender.live.get();
        this.openLeg = live && live.legIndex;
      } else if (passed !== null) {
        this.unfolded = !this.unfolded;
        // One of them goes with its row.
        if (this.openPoint !== null && this.openPoint < passed) {
          this.openPoint = null;
        }
      } else {
        return;
      }
      this.showDetails(this.sender.live.get());
    }

    /**
     * Shows the pilot log of its route, see logShown and routeHtml, with
     * live, the live log: made anew only for other details, or while the
     * live log of its route is or was in it, as without that the log is
     * the route's alone, with the FIS, by itself where no log shows, see
     * fisHtml. None where the flight summed up has it all, see
     * Sender.logRepeats. Not during a tap, which may be of one of its rows.
     */
    showDetails(live) {
      if (this.hidden) {
        return;
      }
      const back = this.lookedAt();
      if (back) {
        this.showLogFlown(back);
        return;
      }
      const d = this.logShown();
      const logged = !!d && logsLive(live, d.route);
      // A flight without a route has its name alone, see
      // FlightAirports.flightName.
      const name = this.sender.noRoute.get();
      const tuned = this.tunedNow();
      // Over, the flight is looked at whole.
      const unfolded = this.landedShown() ? null : this.unfolded;
      // One left open two points behind is closed, so that it folds with
      // the others, e.g. the start's, opened for its Tower's frequency:
      // not during a tap, which may close it. Only as the flight goes on,
      // so that one opened that far behind shows until the next point.
      if (
        this.openPoint !== null &&
        d &&
        logsLive(live, d.route) &&
        unfolded === false &&
        live.legIndex !== this.openLeg &&
        pointsPassed(live, null, false) > this.openPoint + 1 &&
        !this.pressing()
      ) {
        this.openPoint = null;
      }
      // Nor does one stay open as the avionics' points change: its place
      // may be another's.
      const log = this.sender.log.get();
      const shownIn = log ? log.route.id : "";
      if (this.openIn !== shownIn && !this.pressing()) {
        this.openPoint = null;
        this.openIn = shownIn;
      }
      // Open by itself, but where the pilot closed it, until another is.
      const now = this.sender.called.get();
      if (now && now.of !== this.shut && !this.pressing()) {
        this.shut = "";
      }
      const called = d && calledPoint(d, now, this.shut);
      const repeats = this.sender.logRepeats();
      const of = [
        d,
        repeats,
        name,
        this.openPoint,
        tuned,
        unfolded,
        JSON.stringify(called),
        JSON.stringify(live && live.fis),
      ];
      if (
        !logged &&
        !this.loggedShown &&
        this.detailsShown.length > 0 &&
        of.every((v, i) => v === this.detailsShown[i])
      ) {
        return;
      }
      if (this.pressing()) {
        this.logHeld = true;
        return;
      }
      this.called = called;
      this.detailsShown = of;
      this.loggedShown = logged;
      // Written only when it changed: the live log is new each second,
      // even where nothing in it changed.
      this.shown("logBox", !repeats);
      this.html(
        "log",
        d
          ? repeats
            ? ""
            : routeHtml(d, live, this.openPoint, tuned, unfolded, called)
          : (name
              ? '<div class="sdc-head sdc-plain">' + escapeHtml(name) + "</div>"
              : '<div class="sdc-plain">No route yet</div>') +
              fisHtml(live && live.fis, tuned),
      );
      this.part(
        "calls",
        d ? callsHtml(d, called, live && live.fis, tuned) : "",
      );
    }

    /**
     * Shows the pilot log of back, an earlier flight, whole, as it was flown,
     * with nothing to open: none where the flight summed up has it all. That
     * of now is made anew after it.
     * @param {EarlierFlight} back
     */
    showLogFlown({ log, repeats }) {
      if (this.pressing()) {
        this.logHeld = true;
        return;
      }
      this.detailsShown = [];
      const shown = repeats ? null : log;
      this.shown("logBox", !!shown);
      this.html("log", shown ? routeHtml(shown.d, shown.live) : "");
    }

    /**
     * Picks the route of the file tapped, for the forms: see FileOpener.pick.
     *
     * @param {any} e
     */
    tapFileRoutes(e) {
      const number = tappedNumber(e && e.target, ROUTE_ATTR, 1);
      if (number !== null) {
        this.sender.pickFileRoute(number);
      }
    }

    /**
     * Takes the click e on the row of the flights, see flightsHtml.
     * @param {any} e
     */
    tapFlights(e) {
      const number = tappedNumber(e && e.target, FLIGHT_ATTR, 1);
      if (number !== null) {
        this.lookAt(number);
      }
    }

    /**
     * Looks back at the earlier flight of that number, or, of another number,
     * at the one now: only the page Flight of this view shows it.
     * @param {number} number
     */
    lookAt(number) {
      this.looking = number;
      this.lookingAt = this.sender.flightsShown.get().turns;
      this.showLive();
    }

    /**
     * The earlier flight the page looks back at, see lookAt, null for none:
     * until the next one begins, or the aircraft takes off or lands.
     * @returns {EarlierFlight | null}
     */
    lookedAt() {
      const { earlier, turns } = this.sender.flightsShown.get();
      return (
        (this.lookingAt === turns &&
          earlier.find((f) => f.number === this.looking)) ||
        null
      );
    }

    /**
     * The details of the route the page shows, see Sender.details:
     * only of a route the page shows as this flight's, see Sender.shows,
     * also while SkyDemonConnect doesn't answer; without, the flight's
     * name, see FlightAirports.flightName, names it by its airports instead.
     * @returns {RouteDetails | null}
     */
    routeShown() {
      const s = this.sender;
      const d = s.details.get();
      return d && s.shows(d.route) ? d : null;
    }

    /**
     * What the aircraft holds, see OwnLoads, where the page shows that in the
     * place of a route's fuel and payload: while no route counts for the
     * flight, see Sender.countRoute, and none is shown; null else.
     * @returns {OwnLoads | null}
     */
    ownShown() {
      const s = this.sender;
      return !this.routeShown() && s.noRoute.get() !== ""
        ? s.aircraft.get()
        : null;
    }

    /**
     * The details of the route the pilot log shows: the one flown while the
     * newest is the next route, see Sender.routeFlown, or that by the
     * avionics' flight plan, see Sender.log.
     */
    logShown() {
      const s = this.sender;
      return s.log.get() || s.routeFlown() || this.routeShown();
    }

    /**
     * What the last tap on a frequency did, with what the radios have now, for
     * the frequencies' buttons: the same as long as neither changes, see
     * showDetails. null without either.
     * @returns {Tuned | null}
     */
    tunedNow() {
      const tuned = this.sender.tuned.get();
      const on = this.sender.radios.get();
      const was = this.tunedShown;
      if (was.tuned !== tuned || was.on !== on) {
        const none = { of: "", text: "", warn: false };
        const both = on ? Object.assign(none, tuned, { on }) : tuned;
        this.tunedShown = { tuned, on, both };
      }
      return this.tunedShown.both;
    }

    /**
     * Shows the live log, in the pilot log, see showDetails, the next
     * point until the landing, see nextParts, what the aircraft does now,
     * the approach and the METAR, see showMetar, unless hidden:
     * the tracker goes on meanwhile. Not before the page is made.
     */
    showLive() {
      if (this.hidden || !this.refs.live) {
        return;
      }
      const sender = this.sender;
      const d = this.logShown();
      const live = sender.live.get();
      this.showTaxiIn();
      this.showDetails(live);
      this.showTimes();
      const alert = this.landedShown() ? null : fuelAlert(d, live);
      const low = !alert ? "" : alert.mark === "bad" ? "sdc-low" : "sdc-warn";
      this.part(
        "live",
        pairsHtml(liveFigures(live, d ? shownUnit(d.route) : "L", low)) +
          tanksHtml(live),
      );
      this.showApproach();
      this.showFields();
      this.showAlert();
    }

    /**
     * The approach loaded, near it, see approachHtml. As the pilot log not
     * changed during a tap, which would be on another part by its end.
     */
    showApproach() {
      const s = this.sender;
      const html = approachHtml(s.approach.get(), this.tunedNow(), this.room);
      if (this.written.approachCard === html) {
        return;
      }
      if (this.pressing()) {
        this.logHeld = true;
        return;
      }
      this.part("approachCard", html);
    }

    /**
     * The frequencies while the aircraft taxies in, see TaxiIn, with what
     * the last tap on one did: not during a tap, which may be of one.
     */
    showTaxiIn() {
      const { taxiIn } = this.sender;
      const html = freqsHtml(freqsOf(taxiIn.get()), this.tunedNow());
      if (this.written.taxiIn !== html && this.pressing()) {
        this.logHeld = true;
        return;
      }
      this.part("taxiIn", html);
    }

    /**
     * The next point, see nextParts, with the trip from the side, see tripOf,
     * until the landing is summed up in its place, see landedHtml.
     */
    showNext() {
      const d = this.logShown();
      const live = this.sender.live.get();
      const next = this.landedShown() ? null : nextParts(d, live);
      this.shown("nextCard", !!next);
      this.html("nextHead", next ? next.head : "");
      this.html("nextRow", next ? next.row : "");
      const approach = this.sender.approach.get();
      this.showTrip(
        next && d ? tripOf(d, live, this.room, this.trip, approach) : null,
      );
      this.part("nextEnd", next ? next.end : "");
    }

    /**
     * Shows trip, the drawing of the page Flight, null for none. It changes
     * each few seconds, so its elements stay where they can: see redraw.
     * @param {Trip | null} trip
     */
    showTrip(trip) {
      const html = trip ? drawingHtml(trip) : "";
      const was = this.trip;
      this.trip = trip;
      if (this.written.nextTrip === html) {
        return;
      }
      const svg = this.refs.nextTrip.instance.firstChild;
      if (was && trip && redraw(/** @type {Element} */ (svg), was, trip)) {
        this.written.nextTrip = html;
        return;
      }
      this.part("nextTrip", html);
      // Its ground is the line above the destination.
      this.refs.nextEnd.instance.classList.toggle("sdc-drawn", !!trip);
    }

    /** Whether the flight is summed up after its landing: see showTimes. */
    landedShown() {
      const s = this.sender;
      return s.times.get().landing !== null && s.flown.get() !== null;
    }

    /**
     * The block times, and once the flight is summed up after its landing,
     * where the aircraft landed and that, see landedHtml, which has the
     * times then, in their place, with the points of the route flown to
     * unfold, see pointsHtml, and the next route, see nextRouteHtml. Also
     * each second, see showLive: the airport it landed at is looked up, and
     * what the pilot does for the next route changes. Above it the earlier
     * flights, and one of them in its place while the page looks back.
     */
    showTimes() {
      const s = this.sender;
      const back = this.lookedAt();
      const now = s.times.get();
      const flights = flightsHtml(s.flightsShown.get(), now.landing, back);
      if (this.written.flights !== flights && this.pressing()) {
        this.logHeld = true;
      } else {
        this.part("flights", flights);
      }
      this.refs.flightPage.instance.classList.toggle("sdc-back", !!back);
      const times = back ? back.times : now;
      const flown = back ? back.flown : s.flown.get();
      const at = back ? back.at : s.landedAt();
      const landed = landedHtml(times, at, flown, this.room);
      this.part("landed", landed);
      const { line, more } = pointsHtml(times.takeoff, landed ? flown : null);
      this.fold("points", line, more);
      // Else the pilot log has them.
      const d = back
        ? back.repeats && back.log && back.log.d
        : s.logRepeats()
          ? this.logShown()
          : null;
      this.part("landedCredits", d ? creditsHtml(d.route.points) : "");
      this.shown("landedCard", landed !== "");
      const next = this.nextRoute();
      const was = this.written.nextRouteCard;
      this.part("nextRouteCard", nextRouteHtml(this.routeShown(), next));
      // The status line leaves what it says to it, see statusOf.
      if (was !== this.written.nextRouteCard) {
        this.showStatus();
      }
      this.showNext();
      this.part("times", this.landedShown() ? "" : timesHtml(now));
      this.showAlert();
    }

    /** The next route after the landing, once the flight is summed up. */
    nextRoute() {
      return this.landedShown() ? this.sender.nextRoute() : null;
    }

    /** Shows the page again, as it is now: see hidden. */
    unhide() {
      this.hidden = false;
      this.opened = true;
      this.showLive();
      if (this.refs.statusBar) {
        this.showStatus();
      }
    }

    // The EFB calls these on an app's view. Paused or closed, the page
    // isn't shown, see hidden; opened or resumed, it shows what changed
    // meanwhile, for the size its area has now, see measure.
    onOpen() {
      this.unhide();
      this.measure();
    }
    onClose() {
      this.hidden = true;
    }
    onResume() {
      this.unhide();
      this.measure();
    }
    onPause() {
      this.hidden = true;
    }
    /**
     * The EFB's update loop, time in ms: the app's area measured again
     * at most every MEASURE_MS while shown, as the EFB's window may be
     * resized, and the status line shown again once it is time, see
     * warnsUntil.
     * @param {number} time
     */
    onUpdate(time) {
      if (!this.hidden && !(time - this.measuredAt < MEASURE_MS)) {
        this.measuredAt = time;
        this.measure();
        if (Date.now() >= this.lineUntil) {
          this.showStatus();
        }
      }
    }
    routeGamepadInteractionEvent() {}
    handlePageKeyAction() {}

    destroy() {
      if (this.arrangeTimer !== null) {
        clearTimeout(this.arrangeTimer);
        this.arrangeTimer = null;
      }
      if (this.onResize !== null) {
        window.removeEventListener("resize", this.onResize);
        this.onResize = null;
      }
      for (const sub of this.subs) {
        sub.destroy();
      }
      super.destroy();
    }
  }

  /**
   * The app, as the EFB API's App: the EFB takes any class that has its
   * members, the API's own being bundled with each app.
   */
  class SkyDemonConnect {
    constructor() {
      this._isInstalled = false;
      this._isReady = false;
      this._favoriteIndex = -1;
      this.available = starting("efb", () => sdk.Subject.create(true));
      // WARM: the page is made when the EFB starts, shown when opened.
      this.BootMode = 1;
      // SLEEP: kept when left.
      this.SuspendMode = 0;
      this.options = {};
      /** @type {Sender | null} */
      this.sender = null;
    }

    async _install(props) {
      if (this._isInstalled) {
        throw new Error("App already installed.");
      }
      this._isInstalled = true;
      starting("efb", () => this.install(props));
    }

    install(props) {
      this.bus = props.bus;
      this._unitsSettingsManager = props.unitsSettingManager;
      this._efbSettingsManager = props.efbSettingsManager;
      this._notificationManager = props.notificationManager;
      this._onboardingManager = props.onboardingManager;
      this._favoriteIndex =
        props.favoriteIndex !== undefined ? props.favoriteIndex : -1;
      this.options = props.options || {};

      // What the app takes of the EFB in place of the EFB API's App,
      // said once, in the console and SkyDemonConnect's log: notifications
      // that can't be added are none, so that the page alone says what
      // they would.
      const notifications = props.notificationManager;
      const notifies =
        !!notifications && typeof notifications.addNotification === "function";
      const installed =
        typeof Coherent !== "undefined" &&
        typeof Coherent.trigger === "function";
      /** @type {Hook[]} */
      const hooks = [
        {
          name: "notifications (addNotification)",
          found: notifies,
          without: "none, the page alone says what they would",
        },
        {
          name: "notification withdrawal (deletePermanentNotification)",
          found:
            notifies &&
            typeof notifications.deletePermanentNotification === "function",
          without: "an offer's notification stays",
        },
        {
          name: "app installed (Coherent.trigger)",
          found: installed,
          without: "the EFB isn't told that the app is installed",
        },
      ];
      console.log(hooksLine("EFB", hooks));
      keepHooks(hooks);

      this.sender = new Sender(props.bus, notifies ? notifications : null);
      this.sender.start();

      this._isReady = true;
      if (installed) {
        Coherent.trigger(
          "EFB_APP_INSTALLED",
          this.name,
          this.internalName,
          EFB_API_VERSION,
          this.getVersion(),
        );
      }
      console.log("[SkyDemonConnect] EFB app installed");
    }

    get name() {
      return "SkyDemonConnect";
    }

    get icon() {
      return BASE_URL + "/icon.svg";
    }

    get internalName() {
      return "SkyDemonConnect";
    }

    get isReady() {
      return this._isReady;
    }

    get unitsSettingsManager() {
      return this._unitsSettingsManager;
    }

    get efbSettingsManager() {
      return this._efbSettingsManager;
    }

    get notificationManager() {
      return this._notificationManager;
    }

    get onboardingManager() {
      return this._onboardingManager;
    }

    get compatibleAircraftModels() {
      return undefined;
    }

    get favoriteIndex() {
      return this._favoriteIndex;
    }

    set favoriteIndex(index) {
      this._favoriteIndex = index;
    }

    getIsSearchable() {
      return this.options.isSearchable !== undefined
        ? this.options.isSearchable
        : true;
    }

    getIsFavoritable() {
      return this.options.isFavoritable !== undefined
        ? this.options.isFavoritable
        : true;
    }

    getVersion() {
      return PLUGIN_ID;
    }

    render() {
      // Made by _install, which the EFB calls first.
      /** @type {ComponentProps & { sender: Sender }} */
      const props = { sender: /** @type {Sender} */ (this.sender) };
      try {
        return sdk.FSComponent.buildComponent(SkyDemonConnectView, props);
      } catch (e) {
        // The app runs on without its page, and its next poll says so.
        logError("page not made", e);
        throw e;
      }
    }

    /**
     * The app's page in a window of the PC's browser, of state, what the
     * app in the sim handed over, see WindowFeed: its view, not yet
     * rendered, and show, which takes each state after it.
     * @param {string} state
     */
    static inWindow(state) {
      const sender = new WindowSender(state);
      const view = new SkyDemonConnectView({
        sender: /** @type {PageSender} */ (/** @type {unknown} */ (sender)),
      });
      return {
        view,
        show: (/** @type {string} */ next) => {
          sender.show(next);
          view.showAll();
        },
      };
    }
  }

  // The EFB API's App has private members, which no class of a script
  // has: the EFB takes this one by its members, see EFB_API_VERSION.
  efb.use(/** @type {any} */ (SkyDemonConnect));
})();
