    // ---- shared: poll ----
    /**
     * Asks for the route, again and again, whatever happens: at once
     * again where pollNow asked meanwhile.
     */
    async poll() {
      this.pollTimer = null;
      this.polling = true;
      let next = POLL_MS;
      try {
        next = await this.pollOnce();
      } catch (e) {
        console.error("[SkyDemonConnect] poll: " + errorText(e));
      }
      this.polling = false;
      if (this.pollAgain) {
        this.pollAgain = false;
        next = 0;
      }
      this.pollTimer = setTimeout(() => this.poll(), next);
    }

    /**
     * Asks for the route now, e.g. once the EFB app's import saved one,
     * rather than at the next poll: right after the request running, if
     * one runs, as its answer may be from before. Nothing before poll
     * started.
     */
    pollNow() {
      if (this.polling) {
        this.pollAgain = true;
      } else if (this.pollTimer !== null) {
        clearTimeout(this.pollTimer);
        this.poll();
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
