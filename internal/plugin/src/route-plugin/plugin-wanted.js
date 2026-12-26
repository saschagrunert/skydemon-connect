    // ---- What the pilot tapped for the avionics ----------------------------

    /**
     * Loads route, the newest, where the pilot tapped Load on the EFB
     * app's page, as wanted says, null for nothing: as if LOAD had been
     * answered, whatever was decided or answered before, but another's
     * flight plan is still asked about, see prepareLoad. A question still
     * open is closed first. Not for a route another came after meanwhile.
     * Where it starts elsewhere, the airport the aircraft stands at sets up
     * all the same, before the aircraft has flown, the route's set-up
     * waiting for its start, see CockpitSetup.airportFirst, as with a tap
     * on the EFB app's Send. It counts from then on, see chose.
     * @param {ServerWanted | null} wanted
     * @param {ServerRoute} route
     */
    loadWanted(wanted, route) {
      if (!wanted || wanted.do !== DO_LOAD) {
        return;
      }
      if (wanted.route !== route.id) {
        console.log("[SkyDemonConnect] a tap for a route before: not loaded");
        return;
      }
      const key = saveOf(route).key;
      this.decided(route, "loaded with a tap in the EFB app");
      this.lastId = route.id;
      // Dealt with by this tap, not offered as new or tried again too.
      if (route.picked) {
        this.pickSeen = key;
      }
      this.waiting = null;
      this.elsewhere = null;
      this.chosen = { id: route.id, landing: this.blocks.landings };
      this.deferred = null;
      this.askNext = null;
      this.askFailed = null;
      this.liftRetry = null;
      this.confirmed = null;
      this.retried = null;
      this.failedSave = null;
      if (this.declined && this.declined.id === route.id) {
        this.declined = null;
      }
      this.pending = null;
      this.closeDialog("the question still open");
      dropMessage(tapText(this.nameOf(route)));
      const flew = this.setupFlew();
      const away = this.startsAway(route);
      this.dropSetup(away);
      if (away) {
        this.airportBefore(route, this.flight);
      }
      // As LOAD: not flown, it sets up the cockpit at its start, also
      // once the aircraft gets there; before a turnaround, only there.
      if (flew === false || (flew !== true && atStart(route))) {
        this.setupFor = route.id;
      }
      this.tapped = key;
      this.load(route);
    }

    /**
     * Whether the aircraft, not flown yet, see setupFlew, stands elsewhere
     * than where route starts.
     * @param {ServerRoute} route
     */
    startsAway(route) {
      return this.setupFlew() === false && positionKnown() && !nearStart(route);
    }

    /**
     * Sets up the airport the aircraft stands at before route, which the
     * pilot had loaded though it starts elsewhere, see startsAway, and
     * whose own set-up waits for its start, see CockpitSetup.airportFirst.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    airportBefore(route, flight) {
      this.setup.nextCame();
      this.setUpAirport(
        flight,
        "your newest route starts " + startNm(route) + " NM away",
      );
    }

    /**
     * Sets up the cockpit where the pilot tapped Set up the cockpit now on
     * the EFB app's page, as answer says, in flight: anew, see
     * CockpitSetup.anew, for the newest route at its start, loaded or not,
     * after a landing also one that counts only from the turnaround on,
     * else, also with none saved, for the airport where the aircraft
     * stands. Only where it can now, see CockpitSetup.whyNoTap, else the
     * MFD says why not. After the loads running, which may set up too.
     * @param {ReturnType<typeof routeOf>} answer
     * @param {number} flight
     */
    setUpWanted({ wanted, route, reason }, flight) {
      if (
        !wanted ||
        wanted.do !== DO_SETUP ||
        (!route && noneKind(reason) !== "none")
      ) {
        return;
      }
      const why = tapWhy();
      this.loads
        .then(() => this.setUpTapped(route, flight, why))
        .catch((e) => {
          message("Cockpit not set up: " + errorText(e), true);
        });
    }

    /**
     * setUpWanted, once the loads before it are done, why for its lines.
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {string} why
     */
    async setUpTapped(route, flight, why) {
      const current = () => this.flight === flight && inFlight();
      const s = this.setup;
      const landed = typeof this.setupFlew() === "string";
      const counts =
        !!route && (landed || this.elsewhere !== route.id) && atStart(route)
          ? route
          : null;
      const kept = this.loaded;
      const fms = this.fms();
      const plan =
        !counts || !current()
          ? null
          : kept && kept.route.id === counts.id
            ? kept.plan
            : fms
              ? await resolve(fms, counts, this.keptNames(counts))
              : null;
      if (!current()) {
        return;
      }
      const flew = this.setupFlew();
      const not = s.whyNoTap(flew);
      if (not) {
        message("Cockpit not set up: " + not, true);
        return;
      }
      if (counts && plan) {
        s.anew(counts, false, !!s.over);
        this.setUp(counts, plan, flight, why);
        return;
      }
      this.saySetup(s.airport(current, flew, why, true));
    }
