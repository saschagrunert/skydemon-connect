  /**
   * Asks SkyDemonConnect to open VATSIM's flight plan form, SimBrief's
   * dispatch page or Navigraph Charts, filled in with the newest route, in the
   * PC's browser, or to hand out another route of its file, and says what
   * happened, for the app's page, in status, with mark, its dot, see
   * markedHtml, set before it, as the page shows both on status.
   */
  class FileOpener {
    /** @param {() => void} handedOut called once another is, see use */
    constructor(handedOut) {
      this.handedOut = handedOut;
      // canFile: a route to open them with; status says what happened
      // when one was opened. id identifies both the route handed out and
      // the save its other routes belong to. opening holds pending requests
      // by URL and id.
      this.canFile = sdk.Subject.create(false);
      this.status = sdk.Subject.create("");
      this.mark = sdk.Subject.create("");
      this.id = null;
      this.opening = new Map();
      // routes are those of the route's file they can be filled in with,
      // see formRoutesOf, none for a file of one, and picked the number
      // of the one they open with, the route handed out, served, until
      // the pilot picks another, chosen, null for none: see pick. file
      // tells the file they are of, see fileKey.
      this.routes = sdk.Subject.create(/** @type {ServerFormRoute[]} */ ([]));
      this.picked = sdk.Subject.create(0);
      this.served = 0;
      /** @type {number | null} */
      this.chosen = null;
      this.routesKey = "";
      this.file = "";
      this.revision = "";
      // canUse: the one picked isn't the one handed out, so that it can
      // be, see use, and using is the request to, null without.
      this.canUse = sdk.Subject.create(false);
      /** @type {Promise<void> | null} */
      this.using = null;
      // stale is the status that says that the save asked of is no longer
      // the newest, "" without: it stays as the newest comes, see askToUse.
      this.stale = "";
    }

    /** Says text in status, with mark, its dot's: see the class. */
    say(text, mark) {
      this.mark.set(mark);
      this.status.set(text);
    }

    /**
     * Takes in the newest route, null without: what VATSIM's form or
     * SimBrief did is of the route it opened with. A route picked stays
     * while its file stays, see fileKey, also as another of it is handed
     * out, e.g. after a landing; a file saved anew, or another, picks
     * none, so that the route handed out opens, as does the one picked
     * handed out as the pilot wanted, see use, so that the forms follow
     * it, and what comes after it.
     * @param {ServerRoute | null} route
     */
    takeIn(route) {
      this.canFile.set(!!route);
      const routes = route ? formRoutesOf(route.formRoutes) : [];
      this.revision = route ? textOf(route.formRevision) : "";
      const file = route ? fileKey(route, routes) : "";
      // A save can change only the flight picked for a form. The ID
      // of the route handed out then stays the same.
      const id = route ? route.id + ":" + file : null;
      if (id !== this.id) {
        this.id = id;
        if (this.status.get() !== this.stale) {
          this.say("", "");
        }
        this.stale = "";
      }
      const key = JSON.stringify(routes);
      if (key !== this.routesKey) {
        this.routesKey = key;
        this.routes.set(routes);
      }
      this.served = route ? route.routeNumber : 0;
      if (
        file !== this.file ||
        (route && route.picked && this.chosen === this.served)
      ) {
        this.file = file;
        this.chosen = null;
      }
      this.showPicked();
    }

    /**
     * Picks the route numbered number of those the forms can be filled in
     * with, see routes, for the next tap on File on VATSIM, Plan in
     * SimBrief or Open in Navigraph Charts; one the file hasn't, nothing. The
     * route handed out picks none: they follow it then, as it changes, e.g.
     * after a landing.
     */
    pick(number) {
      if (this.routes.get().some((r) => r.number === number)) {
        this.chosen = number === this.served ? null : number;
        this.showPicked();
      }
    }

    /** Sets picked and canUse: see the constructor. */
    showPicked() {
      const routes = this.routes.get();
      const picked =
        routes.length === 0
          ? 0
          : this.chosen !== null
            ? this.chosen
            : this.served;
      this.picked.set(picked);
      this.canUse.set(picked > 0 && picked !== this.served);
    }

    /**
     * Asks SkyDemonConnect to hand out the route picked, in place of the
     * one it does, until that is flown: the avionics' route plugin, or
     * this app, then takes it as one saved in SkyDemon now, see
     * routeserver.Server.PickRoute. Its next answer tells it, asked for at
     * once: see takeIn. Nothing while a tap before still asks, or where
     * the route picked is the one handed out.
     */
    use() {
      if (this.using || !this.canUse.get()) {
        return this.using;
      }
      const done = () => {
        this.using = null;
      };
      this.using = this.askToUse().then(done, done);
      return this.using;
    }

    /**
     * use's request, also when it gets no answer: why not, unless another
     * answer has the route meanwhile, as only this one's was lost.
     */
    async askToUse() {
      const number = this.picked.get();
      const { url } = this.forPicked(PICK_URL, "");
      const name = "Route " + number;
      const id = this.id;
      let changed = false;
      this.say("", "");
      try {
        const answer = await postProven(url, name, FETCH_MS);
        if (!answer.ok) {
          changed = answer.status === 409;
          throw refusedError(
            Object.assign({}, answer, { said: reasonOf(answer, number) }),
            name,
          );
        }
      } catch (e) {
        if (this.served !== number) {
          this.say(
            name +
              ": not handed out (" +
              pilotText(
                e,
                "SkyDemonConnect didn't answer",
                "no answer in " + FETCH_MS / 1000 + " s",
              ) +
              ")",
            "warn",
          );
          // The file saved again, which the next answer tells, unless one
          // did already.
          this.stale = changed && this.id === id ? this.status.get() : "";
        }
      }
      // Also after a failure: another save may be why, or only the answer
      // was lost.
      this.handedOut();
    }

    /**
     * Send the highlighted route with its file revision, even when
     * following the aircraft. A landing between polls mustn't open a
     * different route from the one named in the status.
     */
    forPicked(url, name) {
      const number = this.picked.get();
      if (number > 0 && number <= MAX_ROUTE && this.revision) {
        url +=
          "?" +
          ROUTE_PARAM +
          "=" +
          number +
          "&" +
          REVISION_PARAM +
          "=" +
          queryValue(this.revision);
      }
      return {
        url,
        name: number > 0 ? name + ", route " + number : name,
        number,
      };
    }

    /**
     * Asks SkyDemonConnect to open VATSIM's flight plan form, filled in
     * with the newest route, in the PC's browser: VATSIM has no way to
     * file from here, the pilot logs in there and files.
     */
    fileOnVatsim() {
      return this.openOnPc(
        VATSIM_URL,
        "VATSIM",
        "log in there, check the plan and file it",
      );
    }

    /**
     * Asks SkyDemonConnect to open SimBrief's dispatch page, filled in
     * with the newest route, in the PC's browser: the pilot signs in to
     * their own SimBrief account there and presses Generate.
     */
    planInSimBrief() {
      return this.openOnPc(
        SIMBRIEF_URL,
        "SimBrief",
        "sign in there, check the plan and press Generate",
      );
    }

    /**
     * Asks SkyDemonConnect to open Navigraph Charts with the newest route, in
     * the PC's browser: it makes a flight of it, in the pilot's own account.
     */
    openInCharts() {
      return this.openOnPc(
        CHARTS_URL,
        "Navigraph Charts",
        "sign in there to see the route",
      );
    }

    /**
     * Asks SkyDemonConnect, at url, to open name's page in the PC's
     * browser, and says what happened in status, by name, then what
     * the pilot does there, of the route picked, see forPicked. A tap
     * while it asks for the same route asks nothing more; one for a newer
     * route, or another picked, asks, its answer saying what happened,
     * e.g. that the page is being opened.
     */
    openOnPc(form, what, then) {
      const { url, name, number } = this.forPicked(form, what);
      const key = url + " " + this.id;
      const running = this.opening.get(key);
      if (running) {
        return running;
      }
      const done = () => {
        this.opening.delete(key);
      };
      const opening = this.askToOpen(url, name, then, number).then(done, done);
      this.opening.set(key, opening);
      return opening;
    }

    /**
     * openOnPc's request, also when it gets no answer: see fetchWithin.
     * number is the route picked, see forPicked, 0 for none: name says
     * it already, so SkyDemonConnect's reason, e.g. "route 2: not in the
     * file saved last, of 1 route", goes without it.
     */
    async askToOpen(url, name, then, number) {
      // A result for a route since replaced isn't this one's.
      const id = this.id;
      const say = (text, mark) => {
        if (this.id === id) {
          this.say(name + ": " + text, mark);
        }
      };
      say("opening on the PC…", "busy");
      try {
        const answer = await postProven(url, name, OPEN_MS);
        // Being opened, or just opened, by a tap before or the tray.
        if (answer.status === 429 && answer.said === BEING_OPENED) {
          say("being opened in your usual browser", "busy");
          return;
        }
        if (answer.status === 429 && answer.said === JUST_OPENED) {
          say(
            "opened a moment ago on the PC; if it didn't come up, try" +
              " again in a few seconds",
            "ok",
          );
          return;
        }
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. "no route saved yet", or that
          // it was opened too often in the last hour.
          throw refusedError(
            Object.assign({}, answer, { said: reasonOf(answer, number) }),
            name,
          );
        }
        say("opened in your usual browser at " + zuluNow() + "; " + then, "ok");
      } catch (e) {
        say(
          "not opened (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " +
                OPEN_MS / 60000 +
                " minutes; if it didn't come up, try again",
            ) +
            ")",
          "warn",
        );
      }
    }
  }

  /**
   * Why SkyDemonConnect refused what answer is of, without its "route 2
   * of 3: " of the route numbered number, 0 for none, as what the app says
   * names it already.
   * @param {{ said: string }} answer
   * @param {number} number
   */
  function reasonOf(answer, number) {
    const said = answer.said || "";
    return number > 0
      ? said.replace(new RegExp("^route " + number + "(?: of \\d+)?: "), "")
      : said;
  }

  /**
   * What tells the file of route, of routes, as formRoutesOf has them,
   * from another, also from itself saved anew: its formRevision, which
   * comes with the routes; a file of one route has neither, and its save
   * time tells it. Keep the pick as airport names arrive, but reset it
   * when the set of available routes changes.
   * @param {ServerRoute} route
   * @param {ServerFormRoute[]} routes
   */
  function fileKey(route, routes) {
    const revision = textOf(route.formRevision) || route.savedAt;
    return revision + ":" + routes.map((r) => r.number).join(",");
  }

  /**
   * v, an answer's routes of its file for the forms, see FileOpener, as
   * { number, name }, those of a whole number from 1 to MAX_ROUTE, each
   * once, with a name, "" for none: none for fewer than two, or for v
   * that isn't a list, e.g. from an older SkyDemonConnect, which sends
   * none.
   * @param {unknown} v
   * @returns {ServerFormRoute[]}
   */
  function formRoutesOf(v) {
    if (!Array.isArray(v)) {
      return [];
    }
    /** @type {ServerFormRoute[]} */
    const out = [];
    for (const r of v) {
      const number = r && typeof r === "object" ? r.number : null;
      if (
        Number.isInteger(number) &&
        number >= 1 &&
        number <= MAX_ROUTE &&
        !out.some((o) => o.number === number)
      ) {
        out.push({ number, name: textOf(r.name) });
      }
    }
    return out.length > 1 ? out : [];
  }
