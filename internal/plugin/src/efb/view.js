  /**
   * The page's parts, by their ref, in the order of each phase, see
   * PageState: before the flight, planning first, then the route; from
   * the route's start on, what happened by itself and the flight, and
   * planning further down, to file again. The tools always last.
   * @type {Record<string, string[]>}
   */
  const PAGE_ORDER = {
    before: [
      "planCard",
      "statusCard",
      "routeBox",
      "fuelCard",
      "live",
      "times",
      "toolsCard",
    ],
    flight: [
      "statusCard",
      "live",
      "times",
      "routeBox",
      "fuelCard",
      "planCard",
      "toolsCard",
    ],
  };

  // The parts on the right where the page has two columns, see arrange:
  // the flight's, the cards on the left.
  const SIDE_PARTS = ["live", "times", "routeBox"];

  // The lines a part shows while it has nothing else to say.
  const IMPORT_HINT = "Uses the SimBrief user set in the tray's Settings";
  const FILE_HINT = "Opens in the PC's browser";
  const FILE_ROUTES_HINT = "Opens the route picked in the PC's browser";
  const USE_HINT = "Use this route hands the route picked to the avionics";
  const SETUP_HINT =
    "At the route's start: fuel and payload, radios, QNH, heading, course" +
    " and altitude; without a route, the airport's QNH and radios";
  // The switch of the set-up's fuel and payload, before "on" or "off".
  const LOADS_SWITCH = "With fuel and payload: ";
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
   * The app's page: what happened by itself, the route, its fuel and
   * payload, planning and the tools, in the order of the flight's phase,
   * see PAGE_ORDER. Lines with a triangle at their end show more below
   * them when tapped, each part's of a flight until it ends.
   * @extends {DisplayComponent<{ sender: Sender }>}
   */
  class SkyDemonConnectView extends sdk.DisplayComponent {
    /** @param {ComponentProps & { sender: Sender }} props */
    constructor(props) {
      super(props);
      /** @type {Record<string, NodeReference<HTMLElement>>} */
      this.refs = {};
      for (const name of [
        "root",
        "main",
        "colA",
        "colB",
        "planCard",
        "import",
        "importLine",
        "askButtons",
        "replace",
        "keep",
        "buttons",
        "file",
        "plan",
        "fileRoutes",
        "useButtons",
        "use",
        "fileLine",
        "statusCard",
        "sendButtons",
        "send",
        "setUp",
        "routeBox",
        "route",
        "fuelCard",
        "loadWhy",
        "loadButtons",
        "load",
        "loadStatus",
        "mass",
        "live",
        "times",
        "toolsCard",
        "setupSwitch",
        "loadsSwitch",
        "switchLine",
        "create",
        "createLine",
        "created",
        "versionLine",
        "end",
      ]) {
        this.refs[name] = sdk.FSComponent.createRef();
      }
      // The parts that show more when their line is tapped, see fold:
      // open, whether each does, of the flight openFor, see PageState,
      // each closed as a flight starts or ends; can, whether each has
      // more to show.
      /** @type {Record<string, boolean>} */
      this.open = { status: false, route: false, fuel: false, tools: false };
      /** @type {Record<string, boolean>} */
      this.can = {};
      for (const name of Object.keys(this.open)) {
        for (const part of ["Fold", "Line", "Chevron", "More"]) {
          this.refs[name + part] = sdk.FSComponent.createRef();
        }
      }
      this.openFor = 0;
      // shownPhase is the phase whose order the parts are in, "" until
      // first arranged, wantedPhase the page's; pressedAt when a tap
      // began, 0 while none is, and arrangeTimer arranges them once it
      // is done, null without: see arrange.
      this.shownPhase = "";
      this.wantedPhase = "before";
      // wide: whether the app's area is WIDE_PX wide or more, as last
      // measured at measuredAt, see onUpdate, and shownWide whether the
      // parts are in two columns: see arrange. font is the text's size
      // set, in px, see fontFor; panelWidth the EFB's panel's, 0
      // without, see areaWidth, and onResize the window's resize
      // listener.
      this.wide = false;
      this.shownWide = false;
      this.measuredAt = -Infinity;
      this.font = FONT_PX;
      this.panelWidth = 0;
      /** @type {(() => void) | null} */
      this.onResize = null;
      // widthFailed: a width couldn't be read, logged once.
      this.widthFailed = false;
      this.pressedAt = 0;
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.arrangeTimer = null;
      // written: the HTML each part was last given, by its ref, see html.
      /** @type {Record<string, string>} */
      this.written = {};
      this.subs = [];
      // detailsShown is the details the pilot log was last made of, with
      // the live log if loggedShown; liveShown is the live card's HTML.
      this.detailsShown = undefined;
      // noneShown: whether that was of a flight without a route.
      this.noneShown = false;
      this.loggedShown = false;
      this.liveShown = null;
      // hidden: the EFB paused or closed the app, until it resumes or
      // opens it: the pilot log and the live card, made anew each second
      // in flight, wait for that meanwhile. See showLive. Not before the
      // first pause or close, though the EFB makes the page as it starts,
      // see BootMode: should it never open it, it would stay hidden.
      this.hidden = false;
    }

    /**
     * A div of the class cls, with the ref of that name, each if given,
     * and children.
     * @returns {VNode | null}
     */
    div(ref, cls, ...children) {
      /** @type {Record<string, any>} */
      const props = {};
      if (ref) {
        props.ref = this.refs[ref];
      }
      if (cls) {
        props.class = cls;
      }
      return sdk.FSComponent.buildComponent("div", props, ...children);
    }

    render() {
      const div = this.div.bind(this);
      // Its parts in the first column, see arrange.
      return sdk.FSComponent.buildComponent(
        "div",
        { ref: this.refs.root, class: "skydemon-connect" },
        sdk.FSComponent.buildComponent("style", null, STYLE),
        div(
          "main",
          "sdc-main",
          div("colA", "sdc-col", ...this.parts()),
          div("colB", "sdc-col sdc-side"),
        ),
        div("end", "sdc-end"),
      );
    }

    /**
     * The page's parts, in the order before the flight: see PAGE_ORDER.
     * @returns {(VNode | null)[]}
     */
    parts() {
      const div = this.div.bind(this);
      /** @type {(ref: string, text: string) => VNode | null} */
      const button = (ref, text) => div(ref, "sdc-button", text);
      // A part's line to tap, see fold, and what it shows below it, more,
      // else what it is given as HTML.
      /** @type {(name: string, ...more: (VNode | null)[]) => (VNode | null)[]} */
      const fold = (name, ...more) => [
        div(
          name + "Fold",
          "sdc-fold",
          div(name + "Line", "sdc-grow"),
          div(name + "Chevron", "sdc-chevron"),
        ),
        div(name + "More", "sdc-list", ...more),
      ];
      return [
        div(
          "planCard",
          "sdc-card sdc-stack",
          div("", "sdc-head", "Plan"),
          div(
            "",
            "sdc-buttons",
            button("import", "Import latest SimBrief plan"),
          ),
          div("importLine", "sdc-dim"),
          div(
            "askButtons",
            "sdc-buttons",
            button("replace", "Replace with SimBrief's plan"),
            button("keep", "Keep mine"),
          ),
          div(
            "buttons",
            "sdc-buttons",
            button("file", "File on VATSIM"),
            button("plan", "Plan in SimBrief"),
          ),
          div("fileRoutes", "sdc-buttons"),
          div("useButtons", "sdc-buttons", button("use", "Use this route")),
          div("fileLine", "sdc-dim"),
        ),
        div(
          "statusCard",
          "sdc-card sdc-stack",
          ...fold("status"),
          div(
            "sendButtons",
            "sdc-buttons",
            button("send", "Send to avionics"),
            button("setUp", SET_UP_NOW),
          ),
        ),
        div("routeBox", "sdc-box", ...fold("route"), div("route", "")),
        div(
          "fuelCard",
          "sdc-card sdc-stack",
          ...fold("fuel"),
          div("loadWhy", "sdc-dim"),
          div(
            "loadButtons",
            "sdc-buttons",
            button("load", "Load fuel and payload"),
          ),
          div("loadStatus", ""),
          div("mass", "sdc-mass"),
        ),
        div("live", "sdc-card sdc-stack"),
        div("times", ""),
        div(
          "toolsCard",
          "sdc-card sdc-stack",
          ...fold(
            "tools",
            div("", "sdc-hint", SETUP_HINT),
            div(
              "",
              "sdc-buttons",
              button("setupSwitch", "Cockpit set-up: on"),
              button("loadsSwitch", LOADS_SWITCH + "on"),
            ),
            div("switchLine", "sdc-dim"),
            div("", "sdc-hint", CREATE_HINT),
            div(
              "",
              "sdc-buttons",
              button("create", "Create SkyDemon aircraft"),
            ),
            div("createLine", "sdc-dim"),
            div("created", ""),
            div("versionLine", "sdc-hint"),
          ),
        ),
      ];
    }

    onAfterRender(node) {
      super.onAfterRender(node);

      const sender = this.props.sender;
      const r = this.refs;
      /** @type {(ref: string, then: () => void) => void} */
      const tap = (ref, then) => {
        r[ref].instance.addEventListener("click", then);
      };
      tap("send", () => sender.sendNewest());
      tap("setUp", () => sender.setUpNow());
      tap("load", () => sender.loadNewest());
      tap("file", () => sender.fileOnVatsim());
      tap("plan", () => sender.planInSimBrief());
      r.fileRoutes.instance.addEventListener("click", (e) => {
        const number = tappedRoute(e && e.target);
        if (number !== null) {
          sender.pickFileRoute(number);
        }
      });
      tap("use", () => sender.useFileRoute());
      tap("create", () => sender.createAircraft());
      tap("import", () => sender.importSimBrief());
      tap("replace", () => sender.answerSimBrief(true));
      tap("keep", () => sender.answerSimBrief(false));
      tap("setupSwitch", () => sender.toggleSetup());
      tap("loadsSwitch", () => sender.toggleLoads());
      for (const name of Object.keys(this.open)) {
        tap(name + "Fold", () => this.toggle(name));
      }
      // A tap holds back the parts' new order, see arrange.
      const root = r.root.instance;
      root.addEventListener("mousedown", () => {
        this.pressedAt = Date.now();
      });
      root.addEventListener("mouseup", () => {
        this.pressedAt = 0;
        if (this.arrangeTimer !== null) {
          clearTimeout(this.arrangeTimer);
          this.arrangeTimer = null;
        }
        this.arrange();
      });

      const status = () => this.showStatus();
      const route = () => this.showRoute();
      const fuel = () => this.showFuel();
      const plan = () => this.showPlan();
      const tool = () => this.showTools();
      const times = () => {
        this.html("times", timesHtml(sender.times.get()));
      };
      this.subs.push(
        sender.page.sub(() => this.showPage()),
        sender.status.sub(status),
        sender.sent.sub(status),
        sender.setupStatus.sub(status),
        sender.setupLines.sub(status),
        sender.setupState.sub(status),
        sender.canSend.sub(status),
        sender.canSetUp.sub(status),
        sender.details.sub(route),
        sender.taxiStatus.sub(fuel),
        sender.canLoad.sub(fuel),
        sender.loadStatus.sub(fuel),
        sender.mass.sub(fuel),
        sender.noRoute.sub(route),
        sender.aircraft.sub(fuel),
        sender.live.sub(() => this.showLive()),
        sender.times.sub(times),
        sender.canFile.sub(plan),
        sender.fileStatus.sub(plan),
        sender.fileRoutes.sub(plan),
        sender.filePicked.sub(plan),
        sender.canUse.sub(plan),
        sender.importStatus.sub(plan),
        sender.importQuestion.sub(plan),
        sender.setupSwitch.on.sub(tool),
        sender.setupSwitch.status.sub(tool),
        sender.loadsSwitch.on.sub(tool),
        sender.loadsSwitch.status.sub(tool),
        sender.createStatus.sub(tool),
        sender.created.sub(tool),
        sender.connectVersion.sub(tool),
      );
      // Measured again as the EFB's panel or window says it was resized,
      // where they do: not waiting for the next onUpdate.
      const w = typeof window !== "undefined" ? window : null;
      const panel = w && w.PanelSize;
      if (panel && panel.width && typeof panel.width.sub === "function") {
        this.panelWidth = Number(panel.width.get()) || 0;
        this.subs.push(
          panel.width.sub((px) => {
            this.panelWidth = Number(px) || 0;
            this.remeasure();
          }),
        );
      }
      if (w && typeof w.addEventListener === "function") {
        this.onResize = () => this.remeasure();
        w.addEventListener("resize", this.onResize);
      }
      // Shown from the start, not waiting for the EFB to open it.
      status();
      route();
      this.showLive();
      times();
      plan();
      tool();
      this.showPage();
    }

    /**
     * Sets the HTML of the part of ref name to html, its text kept
     * together, see keepTogether, where it changed.
     */
    html(name, html) {
      if (this.written[name] !== html) {
        this.written[name] = html;
        this.refs[name].instance.innerHTML = keepTogether(html);
      }
    }

    /** Shows the part of ref name, if yes, else leaves no room for it. */
    shown(name, yes) {
      this.refs[name].instance.style.display = yes ? "" : "none";
    }

    /**
     * Shows what the page shows by the flight, see PageState: its parts in
     * the phase's order, see arrange, closed as a flight starts or ends,
     * and the buttons it needs, see showParts.
     */
    showPage() {
      const page = this.props.sender.page.get();
      if (page.flight !== this.openFor) {
        this.openFor = page.flight;
        for (const name of Object.keys(this.open)) {
          this.open[name] = false;
        }
      }
      this.wantedPhase = page.phase;
      this.arrange();
      this.showParts();
    }

    /**
     * Puts the page's parts in the order of the phase wanted, see
     * PAGE_ORDER, in one column, or, wide, in two, SIDE_PARTS on the
     * right, once a tap is done, not during one, so that nothing moves
     * under a finger: once it ends, or PRESS_MS after it began at most,
     * should the EFB not tell its end.
     */
    arrange() {
      const phase = this.wantedPhase;
      const wide = this.wide;
      if (phase === this.shownPhase && wide === this.shownWide) {
        return;
      }
      const since = Date.now() - this.pressedAt;
      if (this.pressedAt > 0 && since < PRESS_MS) {
        if (this.arrangeTimer === null) {
          this.arrangeTimer = setTimeout(() => {
            this.arrangeTimer = null;
            this.pressedAt = 0;
            this.arrange();
          }, PRESS_MS - since);
        }
        return;
      }
      this.shownPhase = phase;
      this.shownWide = wide;
      const r = this.refs;
      for (const name of PAGE_ORDER[phase]) {
        const col = wide && SIDE_PARTS.includes(name) ? r.colB : r.colA;
        col.instance.appendChild(r[name].instance);
      }
      r.main.instance.classList.toggle("sdc-wide", wide);
      this.shown("colB", wide);
    }

    /**
     * The width of the app's page, in px: the first of its area's, the
     * box's the EFB puts it in, the EFB's panel's, as the EFB API's
     * PanelSize tells it, and its window's that has one, as Coherent GT
     * may lay out a box without telling its size; 0 for none, e.g. as
     * the EFB makes the page, before it shows it.
     */
    areaWidth() {
      const root = this.refs.root.instance;
      const w = typeof window !== "undefined" ? window : null;
      const doc = typeof document !== "undefined" ? document : null;
      /** @type {[string, () => unknown][]} */
      const widths = [
        ["area", () => boxWidth(root)],
        ["container", () => boxWidth(root && root.parentElement)],
        ["panel", () => this.panelWidth],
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
     * Measures the app's page, see areaWidth, sizes its text for it, see
     * fontFor, and puts the parts in two columns from WIDE_PX on, else in
     * one, see arrange; then the pilot log, whose positions stay on one
     * line from LOG_ROOM_PX on, at FONT_PX, as much wider as the text is
     * larger, its own width, else as the columns have it. Nothing
     * without a width.
     */
    measure() {
      const px = this.areaWidth();
      if (!px) {
        return;
      }
      const r = this.refs;
      const font = fontFor(px);
      if (font !== this.font) {
        this.font = font;
        r.root.instance.style.fontSize = font + "px";
      }
      this.wide = px >= WIDE_PX;
      this.arrange();
      // Its padding on both sides, and between the columns, see STYLE,
      // the right one three fifths.
      const log =
        boxWidth(r.routeBox.instance) ||
        (this.shownWide ? ((px - 72) * 3) / 5 : px - 48);
      r.main.instance.classList.toggle(
        "sdc-roomy",
        log >= (LOG_ROOM_PX * font) / FONT_PX,
      );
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
        this.showParts();
      }
    }

    /**
     * Shows the part name's line with its triangle where it can show more,
     * can, and, if open, what it shows below, if more.
     */
    fold(name, can, more) {
      this.can[name] = can;
      const open = can && this.open[name];
      this.shown(name + "Chevron", can);
      this.refs[name + "Fold"].instance.classList.toggle("open", open);
      this.shown(name + "More", open && more);
    }

    /**
     * Shows the parts and buttons as the page and the parts' lines have
     * them: Send to avionics, Set up the cockpit now and Load fuel and
     * payload where the page needs them, see PageState, with why for Load,
     * else only below their part's line, opened, where they can; each
     * part's triangle where it has more to show; the fuel and payload's
     * card only where it says something.
     */
    showParts() {
      const s = this.props.sender;
      const page = s.page.get();
      const lines = this.setupShown().lines.length > 0;
      const canSend = s.canSend.get();
      const canSetUp = s.canSetUp.get();
      this.fold(
        "status",
        lines || (canSend && !page.send) || (canSetUp && !page.setUp),
        lines,
      );
      const send = page.send || (this.open.status && canSend);
      const setUp = page.setUp || (this.open.status && canSetUp);
      this.shown("send", send);
      this.shown("setUp", setUp);
      this.shown("sendButtons", send || setUp);

      this.fold("route", !!this.routeShown(), true);

      const canLoad = s.canLoad.get();
      // It can load only loads, which the line shows below it.
      const loads = !!this.written.fuelMore;
      this.fold("fuel", loads, loads);
      const needed = page.load !== null;
      // Why, but where the line says it, before takeoff.
      this.html("loadWhy", page.load ? escapeHtml(page.load) : "");
      this.shown("loadWhy", !!page.load);
      this.shown("loadButtons", needed || (this.open.fuel && canLoad));
      // Load needs loads, which the line tells.
      this.shown(
        "fuelCard",
        !!this.written.fuelLine || s.loadStatus.get() !== "",
      );

      this.fold("tools", true, true);
    }

    /**
     * What the status line says of the cockpit set-up: what it did, its
     * summary and lines, and whether the aircraft didn't take some of it,
     * see Sender.setupWarn, else what it does, see Sender.setupState, its
     * first line the summary, waiting then.
     * @returns {{ summary: string, lines: string[], warn: boolean, waiting: boolean }}
     */
    setupShown() {
      const s = this.props.sender;
      const summary = s.setupStatus.get();
      if (summary !== "") {
        return {
          summary,
          lines: s.setupLines.get(),
          warn: s.setupWarn,
          waiting: false,
        };
      }
      const state = s.setupState.get();
      const lines = state !== "" ? state.split("\n") : [""];
      return {
        summary: lines[0],
        lines: lines.slice(1),
        warn: false,
        waiting: true,
      };
    }

    /**
     * The status line, see statusHtml, and below it all the cockpit
     * set-up did, or what it does, see setupShown, with the Send button's
     * text.
     */
    showStatus() {
      const s = this.props.sender;
      const sent = s.sent.get();
      const setup = this.setupShown();
      this.html(
        "statusLine",
        statusHtml(
          s.status.get(),
          sent,
          setup.summary,
          setup.warn,
          setup.waiting,
        ),
      );
      this.html("statusMore", setupHtml(setup.lines));
      this.refs.send.instance.textContent = s.sendText();
      this.showParts();
    }

    /**
     * The route as the details have it: its line, see routeSummaryHtml,
     * what it leaves out, below it, and the pilot log, unless hidden, see
     * showDetails; its fuel and payload, see showFuel.
     */
    showRoute() {
      const sender = this.props.sender;
      const d = this.routeShown();
      if (!this.hidden) {
        this.showDetails(d, sender.live.get());
      }
      const name = sender.noRoute.get();
      this.html(
        "routeLine",
        name
          ? '<span class="sdc-name">' + escapeHtml(name) + "</span>"
          : d
            ? routeSummaryHtml(d)
            : "",
      );
      this.html("routeMore", d ? routeMoreHtml(d) : "");
      // The line of a flight without a route too, by its name alone.
      this.shown("routeFold", !!d || name !== "");
      this.showFuel();
    }

    /**
     * The fuel and payload's line, see fuelSummaryHtml, all of them below
     * it, what loading said and what the aircraft weighs since; while no
     * route counts for the flight, see Sender.countRoute, what the
     * aircraft holds, see ownLoadsHtml, without SkyDemon's plan.
     */
    showFuel() {
      const s = this.props.sender;
      const d = this.routeShown();
      const none = !d && s.noRoute.get() !== "";
      this.html(
        "fuelLine",
        none
          ? ownLoadsHtml(s.aircraft.get())
          : fuelSummaryHtml(d, s.taxiStatus.get()),
      );
      this.html("fuelMore", d ? loadsHtml(d) : "");
      const said = s.loadStatus.get();
      this.html("loadStatus", escapeHtml(said));
      this.shown("loadStatus", said !== "");
      const mass = massHtml(s.mass.get());
      this.html("mass", mass);
      this.shown("mass", mass !== "");
      this.showParts();
    }

    /**
     * The planning card: Import latest SimBrief plan with what it said,
     * else a hint, and the buttons that answer its question while it
     * asks one, in place of File on VATSIM's; File on VATSIM and Plan in
     * SimBrief only when a route can open them, of a file of several
     * with a row of its routes below, to pick the one they open with, and
     * Use this route once that isn't the one handed out, to have it be,
     * with what they said, else a hint, the line also once the route
     * went, without a row left for the buttons.
     */
    showPlan() {
      const s = this.props.sender;
      const hint = (text) => '<span class="sdc-hint">' + text + "</span>";
      const imported = s.importStatus.get();
      this.html(
        "importLine",
        imported ? escapeHtml(imported) : hint(escapeHtml(IMPORT_HINT)),
      );
      const asking = s.importQuestion.get() !== "";
      this.shown("askButtons", asking);
      const can = s.canFile.get();
      const filed = s.fileStatus.get();
      const routes = s.fileRoutes.get();
      const canUse = s.canUse.get();
      this.html(
        "fileLine",
        filed
          ? escapeHtml(filed)
          : hint(
              canUse
                ? USE_HINT
                : routes.length > 0
                  ? FILE_ROUTES_HINT
                  : FILE_HINT,
            ),
      );
      this.shown("fileLine", can || filed !== "");
      this.html("fileRoutes", fileRoutesHtml(routes, s.filePicked.get()));
      // While the import asks, its buttons are the card's only row.
      this.shown("buttons", can && !asking);
      this.shown("fileRoutes", can && !asking && routes.length > 0);
      this.shown("useButtons", can && !asking && canUse);
    }

    /**
     * The tools' line, which tells the cockpit set-up's switch also while
     * they are closed, and that its fuel and payload are off, the
     * switches, what they and Create SkyDemon aircraft said, and at their
     * end SkyDemonConnect's version, once an answer told it.
     */
    showTools() {
      const s = this.props.sender;
      const isOn = s.setupSwitch.on.get();
      const loads = s.loadsSwitch.on.get();
      const on = "Cockpit set-up: " + (isOn ? "on" : "off");
      this.html(
        "toolsLine",
        listHtml([
          "Tools",
          escapeHtml(on + (isOn && !loads ? ", without fuel and payload" : "")),
        ]),
      );
      this.refs.setupSwitch.instance.textContent = on;
      this.refs.loadsSwitch.instance.textContent =
        LOADS_SWITCH + (loads ? "on" : "off");
      for (const [ref, text] of [
        [
          "switchLine",
          s.setupSwitch.status.get() || s.loadsSwitch.status.get(),
        ],
        ["createLine", s.createStatus.get()],
      ]) {
        this.html(ref, escapeHtml(text));
        this.shown(ref, text !== "");
      }
      const made = createdHtml(s.created.get());
      this.html("created", made);
      this.shown("created", made !== "");
      const version = s.connectVersion.get();
      this.html(
        "versionLine",
        version ? escapeHtml("SkyDemonConnect " + version) : "",
      );
      this.shown("versionLine", version !== "");
    }

    /**
     * Shows the pilot log for the details d, null without, and live, the
     * live log: made anew only for other details, or while the live log
     * of d's route is or was in it, as without that the log is d's alone.
     */
    showDetails(d, live) {
      const logged = !!d && logsLive(live, d.route);
      // A flight without a route has its name alone, in the route's line,
      // see showRoute.
      const none = this.props.sender.noRoute.get() !== "";
      if (
        d === this.detailsShown &&
        !logged &&
        !this.loggedShown &&
        none === this.noneShown
      ) {
        return;
      }
      this.detailsShown = d;
      this.loggedShown = logged;
      this.noneShown = none;
      // Written only when it changed: the live log is new each second,
      // even where nothing in it changed.
      this.html("route", d ? routeHtml(d, live) : none ? "" : "No route yet");
    }

    /**
     * The details of the route the pilot log shows, see Sender.details:
     * only of a route the page shows as this flight's, see Sender.shows,
     * also while SkyDemonConnect doesn't answer; without, the flight's
     * name, see Sender.flightName, names it by its airports instead.
     * @returns {RouteDetails | null}
     */
    routeShown() {
      const s = this.props.sender;
      const d = s.details.get();
      return d && s.shows(d.route) ? d : null;
    }

    /**
     * Shows the live log, in the pilot log, see showDetails, and the live
     * card, unless hidden: the tracker goes on meanwhile. Not before the
     * page is made.
     */
    showLive() {
      if (this.hidden || !this.refs.live.instance) {
        return;
      }
      const sender = this.props.sender;
      const d = this.routeShown();
      const live = sender.live.get();
      this.showDetails(d, live);
      const parts = liveParts(live, d ? shownUnit(d.route) : "L");
      // The nearest METAR below the live line, of live, which the line
      // shows.
      const html =
        keepTogether(listHtml(parts.map(escapeHtml))) +
        metarHtml(live && live.metar);
      if (html !== this.liveShown) {
        this.liveShown = html;
        const el = this.refs.live.instance;
        el.innerHTML = html;
        el.style.display = html !== "" ? "" : "none";
      }
    }

    /** Shows the page again, as it is now: see hidden. */
    unhide() {
      this.hidden = false;
      this.showLive();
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
     * resized.
     * @param {number} time
     */
    onUpdate(time) {
      if (!this.hidden && !(time - this.measuredAt < MEASURE_MS)) {
        this.measuredAt = time;
        this.measure();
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
      this.available = sdk.Subject.create(true);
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
      return sdk.FSComponent.buildComponent(SkyDemonConnectView, props);
    }
  }

  // The EFB API's App has private members, which no class of a script
  // has: the EFB takes this one by its members, see EFB_API_VERSION.
  efb.use(/** @type {any} */ (SkyDemonConnect));
})();
