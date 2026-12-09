    // ---- shared: poll ----
    /**
     * Asks for the route once, see pollOnce, whatever happens, and
     * returns when to ask again: POLL_MS after it failed, which is logged.
     * poll asks again and again.
     */
    async pollCaught() {
      try {
        return await this.pollOnce();
      } catch (e) {
        console.error("[SkyDemonConnect] poll: " + errorText(e));
        return POLL_MS;
      }
    }

    /**
     * Counts a request to url that SkyDemonConnect didn't answer, or
     * answered with an error, e, in this.failures, logged at the first in
     * a row, and returns whether SkyDemonConnect is down: from DOWN_POLLS
     * in a row on, from when on the poll asks every RETRY_MS, and says so.
     * Fewer change nothing: one, e.g. as the instrument stalled, mustn't
     * take the route away, nor make the plugin ask less often, which the
     * EFB app would take for the plugin gone, see routeserver.G1000Fresh.
     */
    pollFailed(e, url) {
      this.failures++;
      if (this.failures === 1) {
        console.log(
          "[SkyDemonConnect] no route from " + url + ": " + errorText(e),
        );
      }
      return this.failures >= DOWN_POLLS;
    }

    /**
     * Notes that SkyDemonConnect answered, logged after failed requests,
     * and returns how many failed in a row before.
     */
    pollAnswered() {
      const failures = this.failures;
      if (failures > 0) {
        console.log("[SkyDemonConnect] connected");
      }
      this.failures = 0;
      return failures;
    }

    /**
     * Logs what was decided for route, with where the aircraft is.
     * @param {ServerRoute} route
     */
    decided(route, what) {
      console.log(
        "[SkyDemonConnect] " +
          this.nameOf(route) +
          ": " +
          what +
          ", the aircraft " +
          whereText(),
      );
    }
    // ---- end shared: poll ----
