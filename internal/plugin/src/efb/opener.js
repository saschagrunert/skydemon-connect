  /**
   * Asks SkyDemonConnect to open VATSIM's flight plan form or SimBrief's
   * dispatch page, filled in with the newest route, in the PC's browser,
   * and says what happened, for the app's page.
   */
  class FileOpener {
    constructor() {
      // canFile: a route to open them with; status says what happened
      // when one was opened with the route of id. opening holds the
      // requests to open one running, by their URL.
      this.canFile = sdk.Subject.create(false);
      this.status = sdk.Subject.create("");
      this.id = null;
      this.opening = new Map();
    }

    /**
     * Takes in the newest route, null without: what VATSIM's form or
     * SimBrief did is of the route it opened with.
     * @param {ServerRoute | null} route
     */
    takeIn(route) {
      this.canFile.set(!!route);
      const id = route ? route.id : null;
      if (id !== this.id) {
        this.id = id;
        this.status.set("");
      }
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
     * Asks SkyDemonConnect, at url, to open name's page in the PC's
     * browser, and says what happened in status, by name, then what
     * the pilot does there. A tap while it asks for the same route asks
     * nothing more; one for a newer route asks, its answer saying what
     * happened, e.g. that the page is being opened.
     */
    openOnPc(url, name, then) {
      const key = url + " " + this.id;
      const running = this.opening.get(key);
      if (running) {
        return running;
      }
      const done = () => {
        this.opening.delete(key);
      };
      const opening = this.askToOpen(url, name, then).then(done, done);
      this.opening.set(key, opening);
      return opening;
    }

    /** openOnPc's request, also when it gets no answer: see fetchWithin. */
    async askToOpen(url, name, then) {
      // A result for a route since replaced isn't this one's.
      const id = this.id;
      const say = (text) => {
        if (this.id === id) {
          this.status.set(name + ": " + text);
        }
      };
      say("opening on the PC…");
      try {
        const asked = await fetchProven(
          url,
          { method: "POST", headers: { [FILE_HEADER]: "1" } },
          OPEN_MS,
        );
        const resp = asked.resp;
        if (!asked.proven) {
          console.error(
            "[SkyDemonConnect] " +
              name +
              ": HTTP " +
              resp.status +
              " without SkyDemonConnect's proof",
          );
          throw pilotError(
            "another program or an older SkyDemonConnect answers",
          );
        }
        // Being opened, or just opened, by a tap before or the tray.
        const said = asked.body.trim();
        if (resp.status === 429 && said === BEING_OPENED) {
          say("being opened in the PC's browser");
          return;
        }
        if (resp.status === 429 && said === JUST_OPENED) {
          say(
            "opened a moment ago on the PC; if it didn't come up, try" +
              " again in a few seconds",
          );
          return;
        }
        if (!resp.ok) {
          // SkyDemonConnect says why, e.g. "no route saved yet", or that
          // it was opened too often in the last hour.
          console.error("[SkyDemonConnect] " + name + ": HTTP " + resp.status);
          throw pilotError(said || "SkyDemonConnect refused it");
        }
        say("opened in the PC's browser at " + zuluNow() + "; " + then);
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
        );
      }
    }
  }
