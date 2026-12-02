    // ---- shared: poll ----
    /** Asks for the route, again and again, whatever happens. */
    async poll() {
      let next = POLL_MS;
      try {
        next = await this.pollOnce();
      } catch (e) {
        console.error("[SkyDemonConnect] poll: " + errorText(e));
      }
      setTimeout(() => this.poll(), next);
    }
    // ---- end shared: poll ----
