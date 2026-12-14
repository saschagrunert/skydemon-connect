  // ---- Import latest SimBrief plan ---------------------------------------

  /**
   * text as a sentence of its own: its first letter capital, a full stop
   * at its end, e.g. SkyDemonConnect's "asked a moment ago: try again in
   * a few seconds".
   */
  function sentence(text) {
    const s = text.trim().replace(/\.$/, "");
    return s.charAt(0).toUpperCase() + s.slice(1) + ".";
  }

  // What the card says of a question not answered within ANSWER_MS.
  const NOT_ANSWERED_TEXT = "Not answered in time: yours is kept.";

  /**
   * Asks SkyDemonConnect to import the pilot's latest SimBrief plan into
   * SkyDemon's routes on the PC, as its tray's Import latest SimBrief plan
   * does, and says how it went in status: what SkyDemonConnect says, the
   * tray's texts, e.g. which file it saved, or that no SimBrief user is
   * set up in its Settings. A plan saved is the newest route: imported
   * is called then, to ask for it at once. Where the pilot changed the
   * plan SimBrief.flightplan holds already, SkyDemonConnect asks whether
   * to replace it instead: question holds its ID while the card asks, for
   * ANSWER_MS, see answer. A plan SkyDemonConnect imported by itself, or
   * left in SimBrief as made from the route, as its answers for the route
   * tell, is said alike, once, see takeIn.
   */
  class SimBriefImporter {
    /** @param {() => void} imported */
    constructor(imported) {
      this.status = sdk.Subject.create("");
      /** @type {Subject<string>} */
      this.question = sdk.Subject.create("");
      this.imported = imported;
      // running is the request running, null without, shownId the ID of
      // the plan imported by itself last taken in, null for none, and
      // meanwhile the text of one taken in while a request ran, null for
      // none, see alone; askTimer ends the question after ANSWER_MS, null
      // without, also once it ran out while an answer asked, see send;
      // and busy is whether the last answer was refused as too soon or
      // while another import runs, see send.
      this.running = null;
      /** @type {number | null} */
      this.shownId = null;
      /** @type {string | null} */
      this.meanwhile = null;
      /** @type {any} */
      this.askTimer = null;
      this.busy = false;
    }

    /**
     * Says what SkyDemonConnect imported by itself, imported, of an
     * answer for the route, see routeOf, as status, once for each, unless
     * a tap's request is asking: it then says its own, but a question it
     * asks goes, as one asked before does, see alone: the plan it asks of
     * is no longer the latest.
     * @param {ServerImported | null} imported
     */
    takeIn(imported) {
      if (!imported || imported.id === this.shownId) {
        return;
      }
      this.shownId = imported.id;
      if (this.running) {
        this.meanwhile = imported.text;
        return;
      }
      this.endQuestion();
      this.status.set(imported.text);
    }

    /** Asks SkyDemonConnect to import, unless a tap before is asking. */
    import() {
      return this.alone(() => this.ask());
    }

    /**
     * Answers the question asked, replace or keep the pilot's, unless a
     * tap before is asking, or none is asked.
     * @param {boolean} replace
     */
    answer(replace) {
      const ask = this.question.get();
      if (!ask) {
        return this.running || Promise.resolve();
      }
      return this.alone(() => this.send(ask, replace));
    }

    /**
     * Runs request, unless one runs: that one's then. A plan imported by
     * itself meanwhile ends the question it leaves, and is said instead.
     */
    alone(request) {
      if (this.running) {
        return this.running;
      }
      this.meanwhile = null;
      const done = () => {
        this.running = null;
        const meanwhile = this.meanwhile;
        this.meanwhile = null;
        if (meanwhile !== null && this.question.get()) {
          this.endQuestion();
          this.status.set(meanwhile);
        }
      };
      this.running = request().then(done, done);
      return this.running;
    }

    /** Ends the question asked, if any. */
    endQuestion() {
      if (this.askTimer !== null) {
        clearTimeout(this.askTimer);
        this.askTimer = null;
      }
      this.question.set("");
    }

    /** import's request, also when it gets no answer: see fetchWithin. */
    async ask() {
      this.endQuestion();
      this.status.set("Importing your latest SimBrief plan on the PC…");
      const done = await this.post(IMPORT_URL, "import", "Not imported");
      if (!done) {
        return;
      }
      this.status.set(done.text);
      if (!done.ask) {
        this.imported();
        return;
      }
      this.question.set(done.ask);
      this.askTimer = setTimeout(() => {
        this.askTimer = null;
        // An answer asking says its own, see send.
        if (!this.running) {
          this.question.set("");
          this.status.set(NOT_ANSWERED_TEXT);
        }
      }, ANSWER_MS);
    }

    /**
     * answer's request, of the question ask: a plan saved is the newest
     * route, as import's. The question stays while it asks, and after a
     * refusal as too soon or while another import runs, see busy, so that
     * a tap again answers it, unless its ANSWER_MS ran out meanwhile,
     * which is then said; else it goes.
     * @param {string} ask
     * @param {boolean} replace
     */
    async send(ask, replace) {
      this.status.set(
        replace
          ? "Replacing it with SimBrief's plan on the PC…"
          : "Keeping yours…",
      );
      const done = await this.post(
        ANSWER_URL +
          "?" +
          ASK_PARAM +
          "=" +
          queryValue(ask) +
          "&" +
          REPLACE_PARAM +
          "=" +
          (replace ? "1" : "0"),
        "answer",
        "Not answered",
      );
      if (this.busy && this.askTimer === null) {
        this.endQuestion();
        this.status.set(NOT_ANSWERED_TEXT);
        return;
      }
      if (!this.busy) {
        this.endQuestion();
      }
      if (!done) {
        return;
      }
      this.status.set(done.text);
      if (replace) {
        this.imported();
      }
    }

    /**
     * SkyDemonConnect's answer to a POST to url, for what, the console's
     * name of it, null for none, then said in status: why not, as
     * SkyDemonConnect says it, or why there is no answer, after failed.
     * @param {string} url
     * @param {string} what
     * @param {string} failed
     * @returns {Promise<ImportResult | null>}
     */
    async post(url, what, failed) {
      this.busy = false;
      try {
        const asked = await fetchProven(
          url,
          { method: "POST", headers: { [FILE_HEADER]: "1" } },
          IMPORT_MS,
        );
        const resp = asked.resp;
        if (!asked.proven) {
          console.error(
            "[SkyDemonConnect] " +
              what +
              ": HTTP " +
              resp.status +
              " without SkyDemonConnect's proof",
          );
          throw pilotError(
            "another program or an older SkyDemonConnect answers",
          );
        }
        if (!resp.ok) {
          // SkyDemonConnect says why, e.g. that no SimBrief user is set
          // up, that one is being imported, or that the routes are off.
          const why = asked.body.trim();
          console.error("[SkyDemonConnect] " + what + ": HTTP " + resp.status);
          this.busy = resp.status === 429;
          if (!why) {
            throw pilotError("SkyDemonConnect refused it");
          }
          this.status.set(sentence(why));
          return null;
        }
        /** @type {ImportResult} */
        let done;
        try {
          done = JSON.parse(asked.body);
        } catch (e) {
          console.error("[SkyDemonConnect] " + what + ": " + errorText(e));
          throw pilotError("SkyDemonConnect's answer can't be read");
        }
        if (
          !done ||
          typeof done.text !== "string" ||
          !done.text ||
          (done.ask !== undefined &&
            (typeof done.ask !== "string" || !done.ask))
        ) {
          throw pilotError("SkyDemonConnect's answer can't be read");
        }
        return done;
      } catch (e) {
        this.status.set(
          failed +
            " (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + IMPORT_MS / 1000 + " s",
            ) +
            ")",
        );
        return null;
      }
    }
  }
