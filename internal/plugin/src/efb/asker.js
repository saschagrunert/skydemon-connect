  /**
   * Has the route plugin of the avionics do what the pilot taps on the
   * app's page, load the newest route or set up the cockpit: SkyDemonConnect
   * hands it on with the plugin's next request, see
   * routeserver.AskPluginPath.
   */
  class PluginAsker {
    /** @param {(text: string) => void} failed called with why not */
    constructor(failed) {
      this.failed = failed;
      // running are the taps still asking, by what they ask and the
      // route's ID, see ask.
      /** @type {Map<string, Promise<boolean>>} */
      this.running = new Map();
      // text is what the page says of the tap, until the plugin tells
      // something else than before it, told, or ASKED_MS after it at
      // until: see saying.
      this.text = "";
      this.told = "";
      this.until = 0;
    }

    /**
     * What the page says while the plugin was asked and tells the same as
     * before, told, see Sender.toldByPlugin: "" once it took the tap, or
     * without one.
     * @param {string} told
     */
    saying(told) {
      if (this.text && (told !== this.told || Date.now() >= this.until)) {
        this.text = "";
      }
      return this.text;
    }

    /**
     * Forgets the taps, as another flight starts: one not asked yet isn't
     * any more.
     */
    forget() {
      this.text = "";
      this.running = new Map();
    }

    /**
     * Asks avionics to do what, one of DO_LOAD and DO_SETUP, of the route
     * of ID id, "" for none; text says so on the page, e.g. "load
     * EDKB-EDFE", told what the plugin tells before it. Nothing while the
     * same tap still asks; another is asked after it, ASK_EVERY_MS later.
     * Returns whether SkyDemonConnect took this one.
     * @param {string} avionics
     * @param {string} what
     * @param {string} id
     * @param {string} text
     * @param {string} told
     */
    ask(avionics, what, id, text, told) {
      const running = this.running;
      const key = what + "\n" + id;
      const same = running.get(key);
      if (same) {
        return same;
      }
      const others = [...running.values()];
      this.text = "Asking the " + avionics + " to " + text + "…";
      this.told = told;
      this.until = Date.now() + ASKED_MS;
      const post = () => this.post(avionics, what, id, text);
      const asking = (
        others.length === 0
          ? post()
          : Promise.all(others)
              .then(() => sleep(ASK_EVERY_MS))
              .then(() => this.running === running && post())
      ).then((asked) => {
        running.delete(key);
        return asked;
      });
      running.set(key, asking);
      return asking;
    }

    /** ask's request, also when it gets no answer. */
    async post(avionics, what, id, text) {
      const said = this.text;
      try {
        const answer = await postProven(
          ASK_URL +
            "?" +
            DO_PARAM +
            "=" +
            what +
            (id ? "&" + WANTED_ID_PARAM + "=" + queryValue(id) : ""),
          text,
          FETCH_MS,
        );
        if (!answer.ok) {
          throw refusedError(answer, text);
        }
        return true;
      } catch (e) {
        // Not what the page says of another tap since.
        if (this.text === said) {
          this.text = "";
        }
        this.failed(
          "The " +
            avionics +
            " wasn't asked to " +
            text +
            " (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + FETCH_MS / 1000 + " s",
            ) +
            ")",
        );
        return false;
      }
    }
  }
