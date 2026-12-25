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
   * What the card says of done: SkyDemonConnect's text without its line of
   * the SID and the STAR, which the page has with the route, see
   * proceduresHtml.
   * @param {ImportResult} done
   */
  function importedText(done) {
    return done.text
      .split("\n")
      .filter((line) => line !== done.procedures)
      .join("\n")
      .trim();
  }

  /**
   * Asks SkyDemonConnect to import the pilot's latest SimBrief plan into
   * SkyDemon's routes on the PC, as its tray's Import latest SimBrief plan
   * does, and says how it went in status: what SkyDemonConnect says, the
   * tray's texts, e.g. which file it saved, or that no SimBrief user is
   * set up in its Settings; mark is the dot of that, see markedHtml, set
   * before it, as the page shows both on status. A plan saved is the
   * newest route: imported is called then, to ask for it at once. Where
   * the pilot changed the plan SimBrief.flightplan holds already,
   * SkyDemonConnect asks whether to replace it instead: question holds its
   * ID while the card asks, for ANSWER_MS, see answer. canOpen tells
   * whether the page has Open in SkyDemon, see offerOpen, and openStatus,
   * with openMark, how that went.
   */
  class SimBriefImporter {
    /** @param {() => void} imported */
    constructor(imported) {
      this.status = sdk.Subject.create("");
      this.mark = sdk.Subject.create("");
      /** @type {Subject<string>} */
      this.question = sdk.Subject.create("");
      this.canOpen = sdk.Subject.create(false);
      this.openStatus = sdk.Subject.create("");
      this.openMark = sdk.Subject.create("");
      this.imported = imported;
      // opens is whether SkyDemon can open the plan saved last, and
      // openedAt when it was handed to it, in milliseconds since 1970, 0
      // for not yet.
      this.opens = false;
      this.openedAt = 0;
      // running is the request running, null without; askTimer ends the
      // question after ANSWER_MS, null without, also once it ran out while
      // an answer asked, see send; and busy is whether the last answer was
      // refused as too soon or while another import runs, see send.
      this.running = null;
      /** @type {any} */
      this.askTimer = null;
      this.busy = false;
    }

    /** Says text in status, with mark, its dot's: see the class. */
    say(text, mark) {
      this.mark.set(mark);
      this.status.set(text);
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
     * Offers Open in SkyDemon where opens, the last import's by default,
     * says so, but not in flight, as SkyDemon takes the focus from MSFS:
     * each second too, see Sender.refreshPage.
     */
    offerOpen(opens = this.opens) {
      this.opens = opens;
      this.canOpen.set(opens && onGround());
    }

    /**
     * Opens the plan saved last in SkyDemon on the PC, where offered: once
     * per OPEN_AGAIN_MS, as SkyDemon takes a while to show, and a second
     * tap refused would read as if the first had failed.
     */
    open() {
      const again = Date.now() - this.openedAt < OPEN_AGAIN_MS;
      if (!this.canOpen.get() || again) {
        return this.running || Promise.resolve();
      }
      return this.alone(async () => {
        const say = (text, mark) => {
          this.openMark.set(mark);
          this.openStatus.set(text);
        };
        say("Opening it in SkyDemon on the PC…", "busy");
        const done = await this.post(OPEN_URL, "open", "Not opened", say);
        if (done) {
          this.openedAt = Date.now();
          say(done.text, "ok");
        }
      });
    }

    /** Runs request, unless one runs: that one's then. */
    alone(request) {
      if (this.running) {
        return this.running;
      }
      const done = () => {
        this.running = null;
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
      this.say("Importing your latest SimBrief plan on the PC…", "busy");
      const done = await this.post(IMPORT_URL, "import", "Not imported");
      if (!done) {
        // Open in SkyDemon stays: the plan saved before is still there.
        return;
      }
      this.say(
        importedText(done),
        done.ask ? "busy" : done.warns ? "warn" : "ok",
      );
      this.openedAt = 0;
      this.openStatus.set("");
      this.offerOpen(!!done.opens);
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
          this.say(NOT_ANSWERED_TEXT, "");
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
      this.say(
        replace
          ? "Replacing it with SimBrief's plan on the PC…"
          : "Keeping yours…",
        "busy",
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
        this.say(NOT_ANSWERED_TEXT, "");
        return;
      }
      if (!this.busy) {
        this.endQuestion();
      }
      if (!done) {
        return;
      }
      this.say(importedText(done), done.warns ? "warn" : "ok");
      this.offerOpen(!!done.opens);
      if (replace) {
        this.imported();
      }
    }

    /**
     * SkyDemonConnect's answer to a POST to url, for what, the console's
     * name of it, null for none, then said by say, else in status: why not,
     * as SkyDemonConnect says it, or why there is no answer, after failed.
     * @param {string} url
     * @param {string} what
     * @param {string} failed
     * @param {(text: string, mark: string) => void} say
     * @returns {Promise<ImportResult | null>}
     */
    async post(url, what, failed, say = (text, mark) => this.say(text, mark)) {
      this.busy = false;
      try {
        const answer = await postProven(url, what, IMPORT_MS);
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. that no SimBrief user is set
          // up, that one is being imported, or that the routes are off.
          const refused = refusedError(answer, what);
          this.busy = answer.status === 429;
          if (!answer.said) {
            throw refused;
          }
          say(sentence(answer.said), "warn");
          return null;
        }
        return answerJson(
          answer,
          what,
          (v) =>
            !!v &&
            typeof v.text === "string" &&
            !!v.text &&
            (v.ask === undefined || (typeof v.ask === "string" && !!v.ask)),
        );
      } catch (e) {
        say(
          failed +
            " (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + IMPORT_MS / 1000 + " s",
            ) +
            ")",
          "warn",
        );
        return null;
      }
    }
  }
