  /**
   * The app's page: the route, its state in the avionics, its loads.
   * @extends {DisplayComponent<{ sender: Sender }>}
   */
  class SkyDemonConnectView extends sdk.DisplayComponent {
    /** @param {ComponentProps & { sender: Sender }} props */
    constructor(props) {
      super(props);
      /** @type {Record<string, NodeReference<HTMLElement>>} */
      this.refs = {
        dot: sdk.FSComponent.createRef(),
        send: sdk.FSComponent.createRef(),
        sendButtons: sdk.FSComponent.createRef(),
        route: sdk.FSComponent.createRef(),
        loads: sdk.FSComponent.createRef(),
        load: sdk.FSComponent.createRef(),
        loadButtons: sdk.FSComponent.createRef(),
        loadCard: sdk.FSComponent.createRef(),
        mass: sdk.FSComponent.createRef(),
        file: sdk.FSComponent.createRef(),
        plan: sdk.FSComponent.createRef(),
        buttons: sdk.FSComponent.createRef(),
        fileCard: sdk.FSComponent.createRef(),
        create: sdk.FSComponent.createRef(),
        import: sdk.FSComponent.createRef(),
        created: sdk.FSComponent.createRef(),
        live: sdk.FSComponent.createRef(),
        times: sdk.FSComponent.createRef(),
        setupLines: sdk.FSComponent.createRef(),
        setupSwitch: sdk.FSComponent.createRef(),
      };
      this.subs = [];
      // routeShown is the route's part of the page as last shown, of
      // detailsShown, with the live log if loggedShown; loadsShown and
      // liveShown are the loads' and the live card's.
      this.routeShown = null;
      this.detailsShown = undefined;
      this.loggedShown = false;
      this.loadsShown = null;
      this.liveShown = null;
      // hidden: the EFB paused or closed the app, until it resumes or
      // opens it: the route's part and the live card, made anew each
      // second in flight, wait for that meanwhile. See showLive. Not
      // before the first pause or close, though the EFB makes the page as
      // it starts, see BootMode: should it never open it, it would stay
      // hidden.
      this.hidden = false;
    }

    render() {
      const F = sdk.FSComponent;
      const sender = this.props.sender;
      return F.buildComponent(
        "div",
        { class: "skydemon-connect" },
        F.buildComponent("style", null, STYLE),
        F.buildComponent("div", { ref: this.refs.route }, "No route yet"),
        F.buildComponent("div", { ref: this.refs.live, class: "sdc-card" }),
        F.buildComponent("div", { ref: this.refs.times }),
        F.buildComponent(
          "div",
          { class: "sdc-card sdc-stack" },
          F.buildComponent(
            "div",
            { class: "sdc-row" },
            F.buildComponent("div", { ref: this.refs.dot, class: "sdc-dot" }),
            F.buildComponent("div", { class: "sdc-grow" }, sender.status),
          ),
          F.buildComponent(
            "div",
            { ref: this.refs.sendButtons, class: "sdc-buttons" },
            F.buildComponent(
              "div",
              { ref: this.refs.send, class: "sdc-button" },
              "Send to avionics",
            ),
          ),
        ),
        F.buildComponent(
          "div",
          { class: "sdc-card sdc-stack" },
          F.buildComponent(
            "div",
            null,
            F.buildComponent(
              "div",
              null,
              "Cockpit set-up: at the route's start, once a flight, sets the" +
                " fuel and payload, the radios, the heading bug, the course" +
                " and the autopilot's altitude, except what you set.",
            ),
            F.buildComponent("div", null, sender.setupStatus),
            F.buildComponent("div", { ref: this.refs.setupLines }),
            F.buildComponent("div", { class: "sdc-low" }, sender.taxiStatus),
            F.buildComponent(
              "div",
              { class: "sdc-dim" },
              sender.setupSwitch.status,
            ),
          ),
          F.buildComponent(
            "div",
            { class: "sdc-buttons" },
            F.buildComponent(
              "div",
              { ref: this.refs.setupSwitch, class: "sdc-button" },
              "Cockpit set-up: on",
            ),
          ),
        ),
        F.buildComponent("div", { ref: this.refs.loads }),
        F.buildComponent(
          "div",
          { ref: this.refs.loadCard, class: "sdc-card sdc-stack" },
          F.buildComponent(
            "div",
            null,
            F.buildComponent("div", null, sender.loadStatus),
            F.buildComponent("div", { ref: this.refs.mass, class: "sdc-mass" }),
          ),
          F.buildComponent(
            "div",
            { ref: this.refs.loadButtons, class: "sdc-buttons" },
            F.buildComponent(
              "div",
              { ref: this.refs.load, class: "sdc-button" },
              "Load fuel and payload",
            ),
          ),
        ),
        F.buildComponent(
          "div",
          { class: "sdc-card sdc-stack" },
          F.buildComponent(
            "div",
            null,
            F.buildComponent(
              "div",
              null,
              "Makes a SkyDemon aircraft of the aircraft in the sim, on the" +
                " PC: its weights, tanks, fuel and seats. Its lever arms," +
                " envelope and performance need the handbook.",
            ),
            F.buildComponent("div", { class: "sdc-dim" }, sender.createStatus),
            F.buildComponent("div", { ref: this.refs.created }),
          ),
          F.buildComponent(
            "div",
            { class: "sdc-buttons" },
            F.buildComponent(
              "div",
              { ref: this.refs.create, class: "sdc-button" },
              "Create SkyDemon aircraft",
            ),
          ),
        ),
        F.buildComponent(
          "div",
          { ref: this.refs.fileCard, class: "sdc-card sdc-stack" },
          F.buildComponent(
            "div",
            null,
            F.buildComponent(
              "div",
              null,
              "Opens VATSIM's flight plan form or SimBrief's dispatch page," +
                " filled in with the route, in the PC's browser, not here:" +
                " in VR, take the headset off to go on there. SimBrief" +
                " needs your own account.",
            ),
            F.buildComponent("div", { class: "sdc-dim" }, sender.fileStatus),
          ),
          F.buildComponent(
            "div",
            { ref: this.refs.buttons, class: "sdc-buttons" },
            F.buildComponent(
              "div",
              { ref: this.refs.file, class: "sdc-button" },
              "File on VATSIM",
            ),
            F.buildComponent(
              "div",
              { ref: this.refs.plan, class: "sdc-button" },
              "Plan in SimBrief",
            ),
          ),
        ),
        F.buildComponent(
          "div",
          { class: "sdc-card sdc-stack" },
          F.buildComponent(
            "div",
            null,
            F.buildComponent(
              "div",
              null,
              "Saves your latest SimBrief plan as a SkyDemon route on the PC," +
                " which then comes here. Your SimBrief user is set in" +
                " SkyDemonConnect's tray menu, under Settings.",
            ),
            F.buildComponent("div", { class: "sdc-dim" }, sender.importStatus),
          ),
          F.buildComponent(
            "div",
            { class: "sdc-buttons" },
            F.buildComponent(
              "div",
              { ref: this.refs.import, class: "sdc-button" },
              "Import latest SimBrief plan",
            ),
          ),
        ),
        F.buildComponent("div", { class: "sdc-end" }),
      );
    }

    onAfterRender(node) {
      super.onAfterRender(node);

      const sender = this.props.sender;
      const r = this.refs;
      r.send.instance.addEventListener("click", () => sender.sendNewest());
      r.load.instance.addEventListener("click", () => sender.loadNewest());
      r.file.instance.addEventListener("click", () => sender.fileOnVatsim());
      r.plan.instance.addEventListener("click", () => sender.planInSimBrief());
      r.create.instance.addEventListener("click", () =>
        sender.createAircraft(),
      );
      r.import.instance.addEventListener("click", () =>
        sender.importSimBrief(),
      );
      r.setupSwitch.instance.addEventListener("click", () =>
        sender.toggleSetup(),
      );

      const shown = (el, yes) => {
        el.style.display = yes ? "" : "none";
      };
      this.subs.push(
        sender.canSend.sub((can) => shown(r.sendButtons.instance, can), true),
        sender.sent.sub((sent) => {
          r.dot.instance.classList.toggle("sent", sent);
          r.send.instance.textContent = sent
            ? "Send again"
            : "Send to avionics";
        }, true),
        sender.canLoad.sub((can) => shown(r.loadButtons.instance, can), true),
        sender.canFile.sub(() => this.showFileCard(), true),
        sender.fileStatus.sub(() => this.showFileCard(), true),
        sender.loadStatus.sub(() => this.showLoadCard(), true),
        sender.canLoad.sub(() => this.showLoadCard(), true),
        sender.mass.sub((mass) => {
          const html = massHtml(mass);
          r.mass.instance.innerHTML = html;
          shown(r.mass.instance, html !== "");
        }, true),
        sender.details.sub((d) => {
          if (!this.hidden) {
            this.showDetails(d, sender.live.get());
          }
          const loads = d ? loadsHtml(d) : "";
          if (loads !== this.loadsShown) {
            this.loadsShown = loads;
            r.loads.instance.innerHTML = loads;
          }
        }, true),
        sender.live.sub(() => this.showLive(), true),
        sender.created.sub((c) => {
          r.created.instance.innerHTML = createdHtml(c);
        }, true),
        sender.times.sub((t) => {
          r.times.instance.innerHTML = timesHtml(t);
        }, true),
        sender.setupLines.sub((lines) => {
          r.setupLines.instance.innerHTML = setupHtml(lines);
        }, true),
        sender.setupSwitch.on.sub((on) => {
          r.setupSwitch.instance.textContent =
            "Cockpit set-up: " + (on ? "on" : "off");
        }, true),
      );
    }

    /**
     * The VATSIM and SimBrief card only when it can open them or says
     * something, its buttons only when they can: without, no row is left
     * for them.
     */
    showFileCard() {
      const sender = this.props.sender;
      const can = sender.canFile.get();
      const yes = can || sender.fileStatus.get() !== "";
      this.refs.fileCard.instance.style.display = yes ? "" : "none";
      this.refs.buttons.instance.style.display = can ? "" : "none";
    }

    /**
     * Shows the route's part of the page for the details d, null without,
     * and live, the live log: made anew only for other details, or while
     * the live log of d's route is or was in it, as without that the
     * part is d's alone.
     */
    showDetails(d, live) {
      const logged = !!d && logsLive(live, d.route);
      if (d === this.detailsShown && !logged && !this.loggedShown) {
        return;
      }
      this.detailsShown = d;
      this.loggedShown = logged;
      this.showRoute(d ? routeHtml(d, live) : "No route yet");
    }

    /**
     * Shows the route's part of the page as html when it changed: the live
     * log is new each second, even where nothing in it changed.
     */
    showRoute(html) {
      if (html !== this.routeShown) {
        this.routeShown = html;
        this.refs.route.instance.innerHTML = html;
      }
    }

    /**
     * Shows the live log, in the route's part, see showDetails, and the
     * live card, unless hidden: the tracker goes on meanwhile. Not
     * before the page is made.
     */
    showLive() {
      if (this.hidden || !this.refs.live.instance) {
        return;
      }
      const sender = this.props.sender;
      const d = sender.details.get();
      const live = sender.live.get();
      this.showDetails(d, live);
      const text = liveText(live, d ? d.route.fuelUnit : "L");
      if (text !== this.liveShown) {
        this.liveShown = text;
        const el = this.refs.live.instance;
        el.textContent = text;
        el.style.display = text !== "" ? "" : "none";
      }
    }

    /** The loading card only when it can load or says something. */
    showLoadCard() {
      const sender = this.props.sender;
      const yes = sender.canLoad.get() || sender.loadStatus.get() !== "";
      this.refs.loadCard.instance.style.display = yes ? "" : "none";
    }

    /** Shows the page again, as it is now: see hidden. */
    unhide() {
      this.hidden = false;
      this.showLive();
    }

    // The EFB calls these on an app's view. Paused or closed, the page
    // isn't shown, see hidden; opened or resumed, it shows what changed
    // meanwhile.
    onOpen() {
      this.unhide();
    }
    onClose() {
      this.hidden = true;
    }
    onResume() {
      this.unhide();
    }
    onPause() {
      this.hidden = true;
    }
    onUpdate() {}
    routeGamepadInteractionEvent() {}
    handlePageKeyAction() {}

    destroy() {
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

      this.sender = new Sender(props.bus, props.notificationManager);
      this.sender.start();

      this._isReady = true;
      if (typeof Coherent !== "undefined") {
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
