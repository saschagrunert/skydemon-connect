  /**
   * What a route plugin tells, as the last answer had it, as text: by
   * DO_LOAD of the route, by DO_SETUP of the cockpit set-up, see
   * Sender.toldByPlugin.
   * @typedef {{ load: string, setup: string }} ToldByPlugin
   */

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
      // asked is what the page says of the last tap of each kind, by
      // DO_LOAD and DO_SETUP, until the plugin tells something else than
      // before it, told, or ASKED_MS after it at until: see saying. Kept
      // until then all the same, taken, as the other's is told by it.
      /** @type {Map<string, { text: string, told: ToldByPlugin, until: number, taken: boolean }>} */
      this.asked = new Map();
    }

    /**
     * What the page says while the plugin was asked to do what, and tells
     * the same as before, told, see Sender.toldByPlugin: "" once it took
     * the tap, or without one. A tap is taken once anything it tells
     * changed; of two within ASKED_MS, whichever it takes first, each by
     * its own, as what the one changed says nothing of the other.
     * @param {string} what
     * @param {ToldByPlugin} told
     */
    saying(what, told) {
      for (const [of, a] of this.asked) {
        if (Date.now() >= a.until) {
          this.asked.delete(of);
        }
      }
      const both = this.asked.size > 1;
      for (const [of, a] of this.asked) {
        const changed = (kind) => told[kind] !== a.told[kind];
        if (changed(of) || (!both && Object.keys(told).some(changed))) {
          a.taken = true;
        }
        a.told = told;
      }
      const asked = this.asked.get(what);
      return asked && !asked.taken ? asked.text : "";
    }

    /**
     * Forgets the taps, as another flight starts: one not asked yet isn't
     * any more.
     */
    forget() {
      this.asked = new Map();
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
     * @param {ToldByPlugin} told
     */
    ask(avionics, what, id, text, told) {
      const running = this.running;
      const key = what + "\n" + id;
      const same = running.get(key);
      if (same) {
        return same;
      }
      const others = [...running.values()];
      this.asked.set(what, {
        text: "Asking the " + avionics + " to " + text + "…",
        told,
        until: Date.now() + ASKED_MS,
        taken: false,
      });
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
      const said = this.asked.get(what);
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
        if (this.asked.get(what) === said) {
          this.asked.delete(what);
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
