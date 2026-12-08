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

  /**
   * Asks SkyDemonConnect to import the pilot's latest SimBrief plan into
   * SkyDemon's routes on the PC, as its tray's Import latest SimBrief plan
   * does, and says how it went in status: what SkyDemonConnect says, the
   * tray's texts, e.g. which file it saved, or that no SimBrief user is
   * set up in its Settings. A plan saved is the newest route: imported
   * is called then, to ask for it at once. A plan SkyDemonConnect
   * imported by itself, as its answers for the route tell, is said alike,
   * once, see takeIn.
   */
  class SimBriefImporter {
    /** @param {() => void} imported */
    constructor(imported) {
      this.status = sdk.Subject.create("");
      this.imported = imported;
      // running is the request running, null without, and shownId the
      // ID of the plan imported by itself last taken in, null for none.
      this.running = null;
      /** @type {number | null} */
      this.shownId = null;
    }

    /**
     * Says what SkyDemonConnect imported by itself, imported, of an
     * answer for the route, see routeOf, as status, once for each, unless
     * a tap's import is asking: it then says its own.
     * @param {ServerImported | null} imported
     */
    takeIn(imported) {
      if (!imported || imported.id === this.shownId) {
        return;
      }
      this.shownId = imported.id;
      if (!this.running) {
        this.status.set(imported.text);
      }
    }

    /** Asks SkyDemonConnect to import, unless a tap before is asking. */
    import() {
      if (this.running) {
        return this.running;
      }
      const done = () => {
        this.running = null;
      };
      this.running = this.ask().then(done, done);
      return this.running;
    }

    /** import's request, also when it gets no answer: see fetchWithin. */
    async ask() {
      this.status.set("Importing your latest SimBrief plan on the PC…");
      try {
        const asked = await fetchProven(
          IMPORT_URL,
          { method: "POST", headers: { [FILE_HEADER]: "1" } },
          IMPORT_MS,
        );
        const resp = asked.resp;
        if (!asked.proven) {
          console.error(
            "[SkyDemonConnect] import: HTTP " +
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
          console.error("[SkyDemonConnect] import: HTTP " + resp.status);
          if (!why) {
            throw pilotError("SkyDemonConnect refused it");
          }
          this.status.set(sentence(why));
          return;
        }
        /** @type {ImportResult} */
        let done;
        try {
          done = JSON.parse(asked.body);
        } catch (e) {
          console.error("[SkyDemonConnect] import: " + errorText(e));
          throw pilotError("SkyDemonConnect's answer can't be read");
        }
        if (!done || typeof done.text !== "string" || !done.text) {
          throw pilotError("SkyDemonConnect's answer can't be read");
        }
        this.status.set(done.text);
        this.imported();
      } catch (e) {
        this.status.set(
          "Not imported (" +
            pilotText(
              e,
              "SkyDemonConnect didn't answer",
              "no answer in " + IMPORT_MS / 1000 + " s",
            ) +
            ")",
        );
      }
    }
  }
