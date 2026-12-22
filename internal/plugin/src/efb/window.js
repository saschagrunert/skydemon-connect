  // The page in a window of the PC's browser, which SkyDemonConnect serves,
  // for looking: while one is open, the app hands over what its page shows
  // as data, see WindowFeed, and the window draws the page of it by this
  // same script, see SkyDemonConnect.inWindow.

  // What the page reads of a Sender besides its Subjects, each of which
  // goes to a window as it is: its fields, and what its functions without
  // arguments say. A value the view reads that is neither here nor a
  // Subject is missing in the window: screenshots/render.js draws each
  // screenshot's page both ways and compares them.
  const WINDOW_FIELDS = [
    "failing",
    "reason",
    "setupEarlier",
    "setupWarn",
    "taxiChecked",
  ];
  const WINDOW_SAID = [
    "arrivalAlone",
    "landedAt",
    "sendText",
    "setUpBefore",
    "setUpSaid",
    "setupOf",
  ];
  // The cockpit set-up's switches, and what they and each other tap of the
  // page's that acts on the sim or the PC does: see WindowSender.act.
  const WINDOW_SWITCHES = ["loadsSwitch", "setupSwitch"];
  const WINDOW_ACTS = [
    "answerSimBrief",
    "createAircraft",
    "fileOnVatsim",
    "importSimBrief",
    "loadNewest",
    "pickFileRoute",
    "planInSimBrief",
    "sendNewest",
    "setUpNow",
    "toggleLoads",
    "toggleSetup",
    "useFileRoute",
  ];

  /**
   * What the page shows now, by s, the app's Sender, as data for a window:
   * the values of its Subjects, values, its fields and what its functions
   * say, see WINDOW_FIELDS and WINDOW_SAID, its switches, what counts of
   * the routes the page asks for, by their IDs, and what the cockpit
   * set-up will set, see Sender.setupComing. The newest route itself is
   * its ID alone, as the page asks no more of it.
   * @param {Sender} s
   */
  function windowState(s) {
    /** @type {Record<string, any>} */
    const of = s;
    /** @type {Record<string, any>} */
    const values = {};
    for (const name of Object.keys(of)) {
      const v = of[name];
      if (v && typeof v.get === "function" && typeof v.sub === "function") {
        values[name] = v.get();
      }
    }
    /** @type {Record<string, any>} */
    const fields = {
      files: { served: s.files.served },
      route: s.route ? { id: s.route.id } : null,
      setUpLoads: s.setUpLoads ? { loads: s.setUpLoads.loads } : null,
    };
    for (const name of WINDOW_FIELDS) {
      fields[name] = of[name];
    }
    /** @type {Record<string, any>} */
    const said = {};
    for (const name of WINDOW_SAID) {
      said[name] = of[name]();
    }
    /** @type {Record<string, { on: boolean, status: string }>} */
    const switches = {};
    for (const name of WINDOW_SWITCHES) {
      switches[name] = { on: of[name].on.get(), status: of[name].status.get() };
    }
    /** @type {Record<string, { counts: boolean, shows: boolean, holds: boolean }>} */
    const routes = {};
    const d = s.details.get();
    for (const r of [d && d.route, s.route]) {
      if (r) {
        routes[r.id] = {
          counts: s.counts(r),
          shows: s.shows(r),
          holds: s.setUpHolds(r),
        };
      }
    }
    const steps = s.steps.get();
    const coming = steps && !steps.loads ? s.setupComing(steps) : null;
    return { values, fields, said, switches, routes, coming };
  }

  /** v as JSON, with the numbers it has none for, e.g. NaN, as { $n }. */
  function windowJson(v) {
    return JSON.stringify(v, (_, x) =>
      typeof x === "number" && !Number.isFinite(x) ? { $n: String(x) } : x,
    );
  }

  /** What text, windowJson's, tells. */
  function ofWindowJson(text) {
    return JSON.parse(text, (_, x) =>
      x && typeof x.$n === "string" ? Number(x.$n) : x,
    );
  }

  /**
   * Hands what the page shows over to SkyDemonConnect, each second, while
   * a window of it is open there, which each answer for the route tells,
   * see told: nothing without one.
   */
  class WindowFeed {
    /** @param {Sender} sender */
    constructor(sender) {
      this.sender = sender;
      // challenge is the last answer's window, "" for none open, see told;
      // id tells this app from one of another tablet, and sent counts what
      // it handed over: see url. posting is set while one is on its way,
      // and said is why the last wasn't taken, logged once.
      this.challenge = "";
      this.id = newNonce();
      this.sent = 0;
      this.posting = false;
      this.said = "";
    }

    /**
     * Takes challenge, an answer's window, see routeOf.
     * @param {string} challenge
     */
    told(challenge) {
      this.challenge = challenge;
    }

    /**
     * Where body, the page, goes: the query proves that it is this app's,
     * by the token the plugin was installed with, for the window open now,
     * once: see efbwindow.Proof.
     * @param {string} body
     */
    url(body) {
      this.sent++;
      const of = [
        this.challenge,
        this.id,
        String(this.sent),
        PLUGIN_ID,
        hex(sha256(utf8Bytes(body))),
      ];
      return (
        WINDOW_URL +
        ["window", "id", "n", "plugin", "body"]
          .map((name, i) => name + "=" + queryValue(of[i]))
          .concat(
            "by=" + hmacSha256(TOKEN, ["/efb-page"].concat(of).join("\n")),
          )
          .join("&")
      );
    }

    /**
     * Hands the page over once, unless none is open or the one before is
     * still on its way. One that isn't taken, e.g. as the window was
     * closed, ends it until an answer tells of one again.
     */
    async tick() {
      // Without a token, nothing would be taken.
      if (this.challenge === "" || this.posting || tokenless()) {
        return;
      }
      this.posting = true;
      const challenge = this.challenge;
      let why = "";
      try {
        // As it is sent, see wellFormed.
        const body = wellFormed(windowJson(windowState(this.sender)));
        const url = this.url(body);
        const answer = await postProven(url, "window", FETCH_MS, body);
        if (!answer.ok) {
          why = answer.said || "HTTP " + answer.status;
        }
      } catch (e) {
        why = errorText(e);
      }
      this.posting = false;
      if (why !== "" && challenge === this.challenge) {
        this.challenge = "";
      }
      if (why !== this.said) {
        this.said = why;
        if (why !== "") {
          console.log("[SkyDemonConnect] page for the PC's browser: " + why);
        }
      }
    }
  }

  /** A Subject's stand-in in a window, whose page is shown whole anew. */
  function windowSubject(value) {
    return { get: () => value, sub: () => ({ destroy() {} }) };
  }

  /**
   * What the page of a window has in the place of the app's Sender: what
   * windowState told of that, under the same names, none of which reads
   * the sim or acts.
   */
  class WindowSender {
    /** @param {string} state */
    constructor(state) {
      this.routes = {};
      this.coming = null;
      this.looking = true;
      /**
       * A tap on the page that acts on the sim or the PC, by what it does:
       * nothing yet, as the window is for looking, and shows no button.
       * @type {(what: string, ...args: unknown[]) => void}
       */
      this.act = () => {};
      this.tuner = { tune: (of) => this.act("tune", of) };
      for (const name of WINDOW_ACTS) {
        /** @type {Record<string, any>} */ (this)[name] = (...args) =>
          this.act(name, ...args);
      }
      this.show(state);
    }

    /**
     * Takes state, windowJson's text of a windowState.
     * @param {string} state
     */
    show(state) {
      /** @type {ReturnType<typeof windowState>} */
      const now = ofWindowJson(state);
      /** @type {Record<string, any>} */
      const to = this;
      for (const [name, v] of Object.entries(now.values)) {
        to[name] = windowSubject(v);
      }
      for (const [name, v] of Object.entries(now.switches)) {
        to[name] = {
          on: windowSubject(v.on),
          status: windowSubject(v.status),
        };
      }
      for (const [name, v] of Object.entries(now.said)) {
        to[name] = () => v;
      }
      Object.assign(to, now.fields);
      this.routes = now.routes;
      this.coming = now.coming;
    }

    counts(route) {
      return this.ofRoute(route).counts;
    }

    shows(route) {
      return this.ofRoute(route).shows;
    }

    setUpHolds(route) {
      return this.ofRoute(route).holds;
    }

    setupComing() {
      return this.coming || { figures: [], hint: "" };
    }

    /** What windowState told of route, nothing of it for null. */
    ofRoute(route) {
      return (
        (route && this.routes[route.id]) || {
          counts: false,
          shows: false,
          holds: false,
        }
      );
    }
  }
