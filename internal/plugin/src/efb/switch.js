  // ---- The cockpit set-up's switch ---------------------------------------

  /**
   * A switch of the cockpit set-up on the app's page, of the set-up or,
   * with loads, of the fuel and payload in it, which SkyDemonConnect keeps
   * across flights, for the route plugin too, see CockpitSetup: on as its
   * answers tell it, see takeIn, until a tap turns it over with a POST to
   * SETUP_URL, see toggle. status says what failed, "" while nothing did;
   * changed is called with the switch as SkyDemonConnect then has it.
   */
  class CockpitSwitch {
    /**
     * @param {(on: boolean) => void} changed
     * @param {boolean} [loads]
     */
    constructor(changed, loads) {
      this.param = loads ? SETUP_LOADS_PARAM : SETUP_PARAM;
      this.what = loads
        ? "fuel and payload in the cockpit set-up"
        : "cockpit set-up";
      /** @type {(done: SetupResult) => boolean} */
      this.isOn = (done) => (loads ? done.cockpitLoads : done.cockpitSetup);
      this.on = sdk.Subject.create(true);
      this.status = sdk.Subject.create("");
      this.changed = changed;
      // running is the request running, null without. version counts
      // the taps' requests done, see takeIn.
      /** @type {Promise<void> | null} */
      this.running = null;
      this.version = 0;
    }

    /**
     * Takes the switch as an answer of SkyDemonConnect's has it, to a
     * request asked at version, see version: not of one asked before a
     * tap's request was done, nor while one runs, as SkyDemonConnect may
     * have answered it before the tap.
     */
    takeIn(on, version) {
      if (!this.running && version === this.version && on !== this.on.get()) {
        this.on.set(on);
      }
    }

    /** Turns the switch over, unless a tap before is still asking. */
    toggle() {
      if (this.running) {
        return this.running;
      }
      const done = () => {
        this.running = null;
        this.version++;
      };
      this.running = this.ask(!this.on.get()).then(done, done);
      return this.running;
    }

    /**
     * toggle's request to turn the switch on or off: "Not changed" only
     * where the request failed, not for a fault of the page's as it takes
     * the change, which is logged.
     */
    async ask(on) {
      this.status.set("");
      const what = this.what;
      let now;
      try {
        const answer = await postProven(
          SETUP_URL + "?" + this.param + "=" + (on ? "1" : "0"),
          what,
          FETCH_MS,
        );
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. that its folder can't be
          // written, or that the routes are off.
          throw refusedError(answer, what);
        }
        now = this.isOn(
          answerJson(
            answer,
            what,
            (v) => !!v && typeof this.isOn(v) === "boolean",
          ),
        );
      } catch (e) {
        this.status.set(
          "Not changed (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + FETCH_MS / 1000 + " s",
            ) +
            ")",
        );
        return;
      }
      console.log("[SkyDemonConnect] " + what + (now ? " on" : " off"));
      try {
        this.on.set(now);
        this.changed(now);
      } catch (e) {
        console.error(
          "[SkyDemonConnect] " +
            what +
            (now ? " on" : " off") +
            ", not shown: " +
            errorText(e),
        );
      }
    }
  }
