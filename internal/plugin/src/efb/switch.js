  // ---- The cockpit set-up's switch ---------------------------------------

  /**
   * The switch of the cockpit set-up on the app's page, which
   * SkyDemonConnect keeps across flights, for the route plugin too, see
   * CockpitSetup: on as its answers tell it, see takeIn, until a tap
   * turns it over with a POST to SETUP_URL, see toggle. status says what
   * failed, "" while nothing did; changed is called with the switch as
   * SkyDemonConnect then has it.
   */
  class CockpitSwitch {
    /** @param {(on: boolean) => void} changed */
    constructor(changed) {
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
      /** @type {SetupResult} */
      let done;
      try {
        const asked = await fetchProven(
          SETUP_URL + "?" + SETUP_PARAM + "=" + (on ? "1" : "0"),
          { method: "POST", headers: { [FILE_HEADER]: "1" } },
          FETCH_MS,
        );
        const resp = asked.resp;
        if (!asked.proven) {
          console.error(
            "[SkyDemonConnect] cockpit set-up: HTTP " +
              resp.status +
              " without SkyDemonConnect's proof",
          );
          throw pilotError(
            "another program or an older SkyDemonConnect answers",
          );
        }
        if (!resp.ok) {
          // SkyDemonConnect says why, e.g. that its folder can't be
          // written, or that the routes are off.
          console.error(
            "[SkyDemonConnect] cockpit set-up: HTTP " + resp.status,
          );
          throw pilotError(asked.body.trim() || "SkyDemonConnect refused it");
        }
        try {
          done = JSON.parse(asked.body);
        } catch (e) {
          console.error("[SkyDemonConnect] cockpit set-up: " + errorText(e));
          throw pilotError("SkyDemonConnect's answer can't be read");
        }
        if (!done || typeof done.cockpitSetup !== "boolean") {
          throw pilotError("SkyDemonConnect's answer can't be read");
        }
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
      console.log(
        "[SkyDemonConnect] cockpit set-up " +
          (done.cockpitSetup ? "on" : "off"),
      );
      try {
        this.on.set(done.cockpitSetup);
        this.changed(done.cockpitSetup);
      } catch (e) {
        console.error(
          "[SkyDemonConnect] cockpit set-up " +
            (done.cockpitSetup ? "on" : "off") +
            ", not shown: " +
            errorText(e),
        );
      }
    }
  }
