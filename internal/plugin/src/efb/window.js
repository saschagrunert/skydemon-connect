  // The page in a window of the PC's browser, which SkyDemonConnect serves:
  // while one is open, the app hands over what its page shows as data, see
  // WindowFeed, and the window draws the page of it by this same script,
  // see SkyDemonConnect.inWindow. A tap there that acts comes back by its
  // name, see WINDOW_TAPS, and this app does it.

  // What the page reads of a Sender besides its Subjects, each of which
  // goes to a window as it is: its fields, and what its functions without
  // arguments say. A value the view reads that is neither here nor a
  // Subject is missing in the window: the type check tells, see PageSender,
  // and screenshots/render.js draws each screenshot's page both ways and
  // compares them.
  const WINDOW_FIELDS = /** @type {const} */ ([
    "failing",
    "reason",
    "setupEarlier",
    "setupWarn",
    "taxiChecked",
  ]);
  const WINDOW_SAID = /** @type {const} */ ([
    "arrivalAlone",
    "landedAt",
    "loadsEarly",
    "loadsSince",
    "logRepeats",
    "nextRoute",
    "routeFlown",
    "sendText",
    "setUpBefore",
    "setUpSaid",
    "setupOf",
  ]);
  // The cockpit set-up's switches.
  const WINDOW_SWITCHES = /** @type {const} */ ([
    "bugSwitch",
    "loadsSwitch",
    "nextSwitch",
    "refuelSwitch",
    "setupSwitch",
  ]);

  // After an answer, the page isn't handed over again for WINDOW_REST_MS, a
  // little more than SkyDemonConnect asks for, see efbwindow's handEvery.
  // It is right after that, not only each second, for WINDOW_QUICK_MS after
  // a tap in the window, so that what the tap does shows there soon.
  const WINDOW_REST_MS = 300;
  const WINDOW_QUICK_MS = 5000;
  // A tap that came this long after its hand-over began does nothing: the
  // sim stood still meanwhile. How many of the last the window is told of.
  const WINDOW_TAP_MS = 5000;
  const WINDOW_TOLD = 8;

  /**
   * A tap on the page that acts on the sim or the PC: tap does it, as the
   * page's own does, on of where there are several, see
   * SkyDemonConnectView.onAfterRender; seen is what its button shows it
   * does, or does it with, besides the route, see WindowFeed.base; offers,
   * where given, tells whether the page has it for of.
   * @typedef {{
   *   tap: (s: Sender, of: string) => unknown,
   *   seen: (s: Sender) => unknown,
   *   offers?: (s: Sender, of: string) => boolean,
   * }} WindowTap
   */

  /**
   * taps by their names, which the type check then knows, see PageSender.
   * @template {string} Name
   * @param {[Name, WindowTap][]} taps
   * @returns {Map<Name, WindowTap>}
   */
  function tapsOf(taps) {
    return new Map(taps);
  }

  // All the taps a window may send, the same as efbwindow's tapNames. One
  // whose seen is another by now than the window showed does nothing.
  const WINDOW_TAPS = tapsOf([
    [
      "answerSimBrief",
      {
        tap: (s, of) => s.answerSimBrief(of === "true"),
        seen: (s) => s.importQuestion.get(),
        offers: (s, of) =>
          s.importQuestion.get() !== "" && (of === "true" || of === "false"),
      },
    ],
    ["createAircraft", { tap: (s) => s.createAircraft(), seen: () => "" }],
    ["fileOnVatsim", { tap: (s) => s.fileOnVatsim(), seen: seenPicked }],
    [
      "importSimBrief",
      // It ends the question asked, see SimBriefImporter.ask.
      {
        tap: (s) => s.importSimBrief(),
        seen: (s) => s.importQuestion.get(),
      },
    ],
    [
      "loadNewest",
      {
        tap: (s) => s.loadNewest(),
        seen: (s) => [s.canLoad.get(), s.page.get().load !== null],
      },
    ],
    ["openInCharts", { tap: (s) => s.openInCharts(), seen: seenPicked }],
    [
      "openInSkyDemon",
      { tap: (s) => s.openInSkyDemon(), seen: (s) => s.canOpen.get() },
    ],
    [
      "pickField",
      {
        tap: (s, of) => s.pickField(of),
        seen: (s) => s.fieldLooks.seen(),
        offers: (s, of) => s.fieldLooks.offers(of),
      },
    ],
    [
      "pickFileRoute",
      {
        tap: (s, of) => s.pickFileRoute(Number(of)),
        seen: seenPicked,
        offers: (s, of) =>
          s.fileRoutes.get().some((r) => String(r.number) === of),
      },
    ],
    ["planInSimBrief", { tap: (s) => s.planInSimBrief(), seen: seenPicked }],
    [
      "sendNewest",
      {
        tap: (s) => s.sendNewest(),
        seen: (s) => [s.canSend.get(), s.sendText()],
      },
    ],
    [
      "setUpNow",
      {
        tap: (s) => s.setUpNow(),
        seen: (s) => [s.canSetUp.get(), s.avionics, s.loadsSwitch.on.get()],
      },
    ],
    [
      "toggleBug",
      { tap: (s) => s.toggleBug(), seen: (s) => s.bugSwitch.on.get() },
    ],
    [
      "toggleLoads",
      { tap: (s) => s.toggleLoads(), seen: (s) => s.loadsSwitch.on.get() },
    ],
    [
      "toggleNext",
      { tap: (s) => s.toggleNext(), seen: (s) => s.nextSwitch.on.get() },
    ],
    [
      "toggleRefuel",
      { tap: (s) => s.toggleRefuel(), seen: (s) => s.refuelSwitch.on.get() },
    ],
    [
      "toggleSetup",
      { tap: (s) => s.toggleSetup(), seen: (s) => s.setupSwitch.on.get() },
    ],
    [
      "tune",
      {
        tap: (s, of) => s.tuner.tune(of),
        seen: () => "",
        offers: (s, of) => {
          const d = s.details.get();
          const live = s.live.get();
          return offersFrequency(
            of,
            s.routeFlown() || (d && s.shows(d.route) ? d : null),
            live && live.fis,
            s.called.get(),
            s.approach.get(),
            s.taxiIn.get(),
          );
        },
      },
    ],
    ["useFileRoute", { tap: (s) => s.useFileRoute(), seen: seenPicked }],
  ]);

  /** @typedef {Parameters<typeof WINDOW_TAPS.get>[0]} WindowTapName */

  /**
   * What the page has of the app's Sender, on the EFB and in a window
   * alike: what windowState tells, by the lists above, and the taps. Any
   * other name the page uses fails make typecheck-js, as a window lacks it.
   * @typedef {{
   *   [Name in keyof Sender as Sender[Name] extends Subject<any>
   *     ? Name
   *     : never]: Sender[Name];
   * } & Pick<
   *   Sender,
   *   | typeof WINDOW_FIELDS[number]
   *   | typeof WINDOW_SAID[number]
   *   | typeof WINDOW_SWITCHES[number]
   *   | Exclude<WindowTapName, "tune">
   *   | "shows"
   *   | "setupComing"
   *   | "pollNow"
   * > & {
   *   tuner: Pick<Tuner, "tune">,
   *   files: Pick<FileOpener, "served">,
   *   route: Pick<ServerRoute, "id" | "loads"> | null,
   *   setUpLoads: Pick<ServerRoute, "loads"> | null,
   *   counts(route: Pick<ServerRoute, "id"> | null): boolean,
   *   setUpHolds(route: Pick<ServerRoute, "id">): boolean,
   * }} PageSender
   */

  /**
   * What the taps on the routes of a file see: the save they are of, and
   * the one picked, which the forms open and Use this route takes.
   * @param {Sender} s
   */
  function seenPicked(s) {
    return [s.files.id, s.filePicked.get(), s.canFile.get(), s.canUse.get()];
  }

  /**
   * What the page shows now, by s, the app's Sender, as data for a window:
   * the values of its Subjects, values, its fields and what its functions
   * say, see WINDOW_FIELDS and WINDOW_SAID, its switches, what counts of
   * the routes the page asks for, by their IDs, what the cockpit set-up
   * will set, see Sender.setupComing, what each tap of WINDOW_TAPS is
   * drawn for, see WindowFeed.seen, and how the last ones went, see
   * WindowFeed.doTaps. The newest route itself is its ID and loads alone, as
   * the page asks no more of it. The earlier flights, large with their pilot
   * logs, are earlier, not in flightsShown, and last: see WindowFeed.body.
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
    const { earlier } = s.flightsShown.get();
    values.flightsShown = Object.assign({}, values.flightsShown, {
      earlier: [],
    });
    /** @type {Record<string, any>} */
    const fields = {
      files: { served: s.files.served },
      route: s.route ? { id: s.route.id, loads: s.route.loads } : null,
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
    return {
      values,
      fields,
      said,
      switches,
      routes,
      coming,
      seen: s.window.seen(),
      tapped: s.window.tapped,
      earlier: /** @type {EarlierFlight[] | null} */ (earlier),
    };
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
   * see told: nothing without one. The answer to each has the taps in the
   * window meanwhile, see doTaps, so that SkyDemonConnect, not another
   * program, sent them, see postProven.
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
      // resting is set for WINDOW_REST_MS after each, and quickUntil is
      // when one no longer follows right after that.
      this.resting = false;
      this.quickUntil = 0;
      // routes counts the routes the page showed, by routeText, with their
      // fuel and payload: see base. tapped is how the last taps went.
      this.routeText = "";
      this.routes = 0;
      /** @type {{ id: string, done: boolean }[]} */
      this.tapped = [];
      // kept is what SkyDemonConnect has of the earlier flights, for the
      // window of its challenge, null for nothing: see body.
      /** @type {{ challenge: string, earlier: EarlierFlight[] | null } | null} */
      this.kept = null;
    }

    /**
     * The page as it is handed over for the window of challenge: with null for
     * the earlier flights where SkyDemonConnect has them from a hand-over
     * before, as they change only with the next flight, and it is work for the
     * sim to write and sum them up each second. efbwindow puts them back.
     * @param {ReturnType<typeof windowState>} state
     * @param {string} challenge
     */
    body(state, challenge) {
      const { kept } = this;
      const has =
        kept !== null &&
        kept.challenge === challenge &&
        kept.earlier === state.earlier;
      return wellFormed(
        windowJson(has ? Object.assign({}, state, { earlier: null }) : state),
      );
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
        hex(sha256(utf8Bytes(body))),
      ];
      return (
        WINDOW_URL +
        ["window", "id", "n", "body"]
          .map((name, i) => name + "=" + queryValue(of[i]))
          .concat(
            "by=" + hmacSha256(TOKEN, ["/efb-page"].concat(of).join("\n")),
          )
          .join("&")
      );
    }

    /**
     * What every tap is drawn for: this app, the flight, and the newest
     * route and the one the page shows, by their IDs and a number, one
     * more each time either changes, also only its fuel and payload.
     */
    base() {
      const s = this.sender;
      const d = s.details.get();
      const of = [s.route, d && d.route];
      const text = of.map((r) => (r ? resyncKey(r) : "")).join("\n");
      if (text !== this.routeText) {
        this.routeText = text;
        this.routes++;
      }
      return [
        this.id,
        s.flight,
        this.routes,
        ...of.map((r) => (r ? r.id : "")),
      ];
    }

    /**
     * What each tap of WINDOW_TAPS is drawn for now, as a text by its
     * name: the window sends it back with the tap, see doTaps.
     */
    seen() {
      const base = this.base();
      /** @type {Record<string, string>} */
      const seen = {};
      for (const [name, t] of WINDOW_TAPS) {
        seen[name] = JSON.stringify([base, t.seen(this.sender)]);
      }
      return seen;
    }

    /**
     * Does the taps of body, efbwindow's Taps as JSON, the answer to a
     * hand-over that began at at, each as a tap on the app's own page
     * does, and keeps how each went, for the window. SkyDemonConnect sends
     * each once.
     * @param {string} body
     * @param {number} at
     */
    doTaps(body, at) {
      for (const t of JSON.parse(body).taps) {
        let done = false;
        try {
          done = Date.now() - at < WINDOW_TAP_MS && inFlight() && this.act(t);
        } catch (e) {
          console.error(
            "[SkyDemonConnect] tapped in the browser: " + errorText(e),
          );
        }
        console.log(
          "[SkyDemonConnect] tapped in the browser: " +
            t.do +
            (done
              ? ""
              : ", not done: the page changed, or the sim stood still"),
        );
        this.tapped = this.tapped
          .concat({ id: t.id, done })
          .slice(-WINDOW_TOLD);
      }
      this.quickUntil = Date.now() + WINDOW_QUICK_MS;
    }

    /**
     * Does the tap t, unless what the pilot saw as they tapped, seen, is
     * another by now, or the page doesn't have it: whether it did.
     * @param {{ do: WindowTapName, of: string, seen: string }} t
     */
    act(t) {
      const tap = WINDOW_TAPS.get(t.do);
      if (
        !tap ||
        t.seen !== this.seen()[t.do] ||
        (tap.offers && !tap.offers(this.sender, t.of))
      ) {
        return false;
      }
      tap.tap(this.sender, t.of);
      return true;
    }

    /**
     * Hands the page over once, unless none is open, the one before is
     * still on its way or was just taken. One that isn't taken, e.g. as
     * the window was closed, ends it until an answer tells of one again.
     */
    async tick() {
      // Without a token, nothing would be taken.
      if (
        this.challenge === "" ||
        this.posting ||
        this.resting ||
        tokenless()
      ) {
        return;
      }
      this.posting = true;
      const at = Date.now();
      const challenge = this.challenge;
      let why = "";
      try {
        // As it is sent, see wellFormed.
        const state = windowState(this.sender);
        const body = this.body(state, challenge);
        const url = this.url(body);
        const answer = await postProven(url, "window", FETCH_MS, body);
        if (!answer.ok) {
          why = answer.said || "HTTP " + answer.status;
        } else {
          this.kept = { challenge, earlier: state.earlier };
          if (answer.body) {
            this.doTaps(answer.body, at);
          }
        }
      } catch (e) {
        why = errorText(e);
      }
      if (why !== "") {
        this.kept = null;
      }
      this.posting = false;
      this.rest();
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

    /** Rests after a hand-over, then goes on at once after a tap. */
    rest() {
      this.resting = true;
      setTimeout(() => {
        this.resting = false;
        if (Date.now() < this.quickUntil && inFlight()) {
          this.tick();
        }
      }, WINDOW_REST_MS);
    }
  }

  /** A Subject's stand-in in a window, whose page is shown whole anew. */
  function windowSubject(value) {
    return { get: () => value, sub: () => ({ destroy() {} }) };
  }

  /**
   * What the page of a window has in the place of the app's Sender: what
   * windowState told of that, under the same names. None reads the sim, and
   * those that act hand their tap to send, for the app in the sim.
   */
  class WindowSender {
    /** @param {string} state */
    constructor(state) {
      this.routes = {};
      this.coming = null;
      // seen is what each tap is drawn for, and tapped how the last went,
      // as the app has them, see WindowFeed.
      /** @type {Record<string, string>} */
      this.seen = {};
      /** @type {{ id: string, done: boolean }[]} */
      this.tapped = [];
      /**
       * Sends a tap to the app in the sim: the page around this sets it.
       * @type {(tap: { do: string, of: string, seen: string }) => void}
       */
      this.send = () => {};
      /** @type {(what: string) => (of?: unknown) => void} */
      const act =
        (what) =>
        (of = "") =>
          this.send({ do: what, of: String(of), seen: this.seen[what] });
      for (const name of WINDOW_TAPS.keys()) {
        /** @type {Record<string, any>} */ (this)[name] = act(name);
      }
      this.tuner = { tune: act("tune") };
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
      to.flightsShown = windowSubject(
        Object.assign({}, now.values.flightsShown, { earlier: now.earlier }),
      );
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
      this.seen = now.seen;
      this.tapped = now.tapped;
    }

    /** The app in the sim asks by itself: without it, no window has a page. */
    pollNow() {}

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
