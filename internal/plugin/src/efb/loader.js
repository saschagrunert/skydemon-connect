  /**
   * A route's fuel and payload, as one text to tell them by: see
   * Loader.putIn.
   * @param {ServerRoute} route
   */
  function loadsKey(route) {
    return JSON.stringify([
      route.loads || [],
      route.fuelUnit || "",
      assumedLitres(route),
    ]);
  }

  /**
   * The route and its loads for Sender.resync. Its ID alone stays the
   * same when only the fuel or payload changed, see routeserver.routeID.
   * @param {ServerRoute} route
   */
  function resyncKey(route) {
    return route.id + ":" + loadsKey(route);
  }

  /**
   * Loads a route's fuel and payload into the aircraft, reads back what it
   * holds and says so, with what the aircraft weighs since, for the app's
   * page. nameOf names a route, notify shows a notification, see
   * Sender.notify, flight is the flight of now, see Sender.flight, and
   * took is told once a load that sent anything ended in its flight, read
   * back or not, see CockpitSetup.takeLoads.
   */
  class Loader {
    constructor(nameOf, notify, flight, took) {
      this.nameOf = nameOf;
      this.notify = notify;
      this.flight = flight;
      /** @type {() => void} */
      this.took = took || (() => {});
      // mark: the dot of what status says, see markedHtml and say.
      this.status = sdk.Subject.create("");
      this.mark = sdk.Subject.create("");
      // mass: what the aircraft weighs now, see totalMass, read each
      // second while weighing: from a load read back until what loading
      // said goes, or the flight; null else.
      /** @type {Subject<{ kg: number, maxKg: number } | null>} */
      this.mass = sdk.Subject.create(null);
      this.weighing = false;
      // weighFailed: a read of the mass failed while weighing, logged once.
      this.weighFailed = false;
      // loading is the load running, until its read back ended, null
      // without. putIn is what the app last put into the aircraft in
      // this flight, all of it, by Load, a load again or the cockpit
      // set-up, { key, leg }, the route's fuel and payload, see loadsKey,
      // and the leg, see legs: null for nothing, see Sender.resync and
      // holds. runs counts the loads that ended.
      /** @type {Promise<unknown> | null} */
      this.loading = null;
      /** @type {{ key: string, leg: number } | null} */
      this.putIn = null;
      // tried is the load of Load, or the load again, last read back, null
      // without one, or once a set-up loaded since: key, as putIn's,
      // landing, see below, and not, what the aircraft didn't take, as the
      // set-up says it, "" for nothing: see Sender.loadsSince.
      /** @type {{ key: string, landing: number, not: string } | null} */
      this.tried = null;
      /** @type {number} */
      this.runs = 0;
      // legs is how many legs the aircraft has flown in this flight.
      /** @type {() => number} */
      this.legs = () => 0;
      // landing is the landing as of the set-up, see CockpitSetup.landing.
      /** @type {() => number} */
      this.landing = () => 0;
      // saidLeg is legs as it last said something, see say.
      this.saidLeg = 0;
      // again: the load running is a load again, see loadAgain.
      this.again = false;
    }

    /**
     * Notes that the aircraft took all of route's fuel and payload, see
     * putIn.
     * @param {ServerRoute} route
     */
    tookAll(route) {
      this.putIn = { key: loadsKey(route), leg: this.legs() };
    }

    /** Forgets what the app put in, as another load takes its place. */
    forget() {
      this.putIn = null;
      this.tried = null;
    }

    /**
     * Notes that plan, route's, was put in and read back, see tried.
     * @param {ServerRoute} route
     * @param {ReturnType<typeof loadPlan>} plan
     */
    readBack(route, plan) {
      const { line, ok } = reading(() => loadedLine(plan));
      this.tried = {
        key: loadsKey(route),
        landing: this.landing(),
        not: ok ? "" : line,
      };
    }

    /**
     * Whether the app put route's fuel and payload in last, see putIn,
     * since the aircraft last took off: not for a leg before.
     * @param {ServerRoute} route
     */
    holds(route) {
      const put = this.putIn;
      return !!put && put.key === loadsKey(route) && this.putSince();
    }

    /**
     * Whether the app put a route's fuel and payload in, see putIn, since
     * the aircraft last took off.
     */
    putSince() {
      return !!this.putIn && this.putIn.leg === this.legs();
    }

    /**
     * Loads route's fuel and payload into flight, as Load does, unless a
     * load still runs: a tap while it loads loads nothing more, and, while
     * a load again runs, which says nothing until it is done, says so.
     * route is null without one the page shows.
     * @param {ServerRoute | null} route
     */
    loadNewest(route, flight) {
      if (route && this.loading && this.again) {
        this.say(LOADING_AGAIN_TEXT, "busy");
      }
      if (!route || this.loading) {
        return this.loading || Promise.resolve();
      }
      this.say("Loading…", "busy");
      const done = () => {
        this.loading = null;
      };
      const loading = this.loadNow(route, flight).then(done, done);
      this.loading = loading;
      return loading;
    }

    /**
     * Loads route's fuel and payload into flight, the one it is for.
     * @param {ServerRoute} route
     */
    async loadNow(route, flight) {
      if (!onGround()) {
        this.say("Fuel and payload can only be loaded on the ground", "warn");
        return;
      }

      // Sent anything: what the aircraft holds once it ended is the
      // record, see took.
      let sent = false;
      try {
        const plan = reading(() => loadPlan(route));
        if (!plan.fuel && plan.stations.length === 0) {
          this.say(
            "This aircraft has no tanks or seats to load SkyDemon's into",
            "warn",
          );
          return;
        }

        // MSFS's refusals are logged, and what the aircraft holds read
        // back all the same: see putLoads.
        sent = true;
        // A partial write also changes what the aircraft holds.
        this.forget();
        await putLoads(plan);

        await sleep(VERIFY_MS);
        if (this.flight() !== flight) {
          this.say("", "");
          return;
        }
        const loaded = reading(() => loadedText(plan));
        this.readBack(route, plan);
        const name = this.nameOf(route);
        this.say(loaded.text, loaded.ok ? "ok" : "warn", true);
        if (loaded.ok) {
          this.tookAll(route);
        }
        this.notify(
          loaded.ok
            ? "Fuel and payload of " + name + " loaded"
            : "Fuel and payload of " + name + " only partly loaded",
          loaded.ok ? "success" : "warning",
        );
      } catch (e) {
        // MSFS's refusals are logged by set and read back: what failed is
        // reading the aircraft, the plan and what it holds now, or else
        // the app's own code.
        const why = pilotText(
          e,
          e && e.reading ? READ_ERROR_TEXT : OWN_ERROR_TEXT,
          "MSFS didn't answer",
        );
        this.say("Not loaded (" + why + ")", "warn");
        this.notify("Fuel and payload not loaded (" + why + ")", "error");
      } finally {
        if (sent && this.flight() === flight) {
          this.runs++;
          this.took();
        }
      }
    }

    /**
     * Loads plan, of route, into flight again, by itself, as route came
     * with other fuel and payload, see Sender.resync, unless a load runs:
     * says so, as Load does, and returns what it did, "" for nothing.
     * Never fails.
     * @param {ServerRoute} route
     * @param {ReturnType<typeof loadPlan>} plan
     * @param {number} flight
     * @returns {Promise<string>}
     */
    loadAgain(route, plan, flight) {
      if (this.loading) {
        return Promise.resolve("");
      }
      // It sends at once: what the aircraft holds once it ended is the
      // record, see took, in its flight.
      const run = (async () => {
        // A partial write also changes what the aircraft holds.
        this.forget();
        await putLoads(plan);
        await sleep(VERIFY_MS);
        if (this.flight() !== flight) {
          return "";
        }
        const loaded = reading(() => loadedParts(plan));
        this.readBack(route, plan);
        const all = loaded.ok && !skipsFuel(route);
        const text =
          (all
            ? "Fuel and payload loaded again at "
            : "Fuel and payload only partly loaded again at ") +
          zuluNow() +
          ", changed in SkyDemon: " +
          loaded.parts.join("; ");
        this.say(text, all ? "ok" : "warn", true);
        if (all) {
          this.tookAll(route);
        }
        console[all ? "log" : "error"]("[SkyDemonConnect] " + text);
        this.notify(
          "Fuel and payload of " +
            this.nameOf(route) +
            (all ? " loaded again" : " only partly loaded again") +
            ", changed in SkyDemon",
          all ? "success" : "warning",
        );
        return text;
      })().catch((e) => {
        // Logged by pilotText, as by Load, with what it means below.
        const text =
          "Fuel and payload not loaded again (" +
          pilotText(
            e,
            e && e.reading ? READ_ERROR_TEXT : OWN_ERROR_TEXT,
            "MSFS didn't answer",
          ) +
          ")";
        console.error("[SkyDemonConnect] " + text);
        // A tap on Load meanwhile was told it loads again: it didn't.
        if (this.status.get() === LOADING_AGAIN_TEXT) {
          this.say(text, "warn");
        }
        return "";
      });
      const done = () => {
        if (this.flight() === flight) {
          this.runs++;
          this.took();
        }
        this.loading = null;
        this.again = false;
        // Nor stays it told once the flight was left meanwhile.
        if (this.status.get() === LOADING_AGAIN_TEXT) {
          this.say("", "");
        }
      };
      this.again = true;
      this.loading = run.then(done, done);
      return run;
    }

    /**
     * Says what loading did, with mark, its dot's, set before it, as the
     * page shows both on status, and, if weigh, below it what the aircraft
     * weighs now, as long as it says so.
     * @param {string} text
     * @param {string} mark
     * @param {boolean} [weigh]
     */
    say(text, mark, weigh) {
      this.saidLeg = this.legs();
      this.mark.set(mark);
      this.status.set(text);
      this.weighing = !!weigh;
      this.weighFailed = false;
      this.weigh();
    }

    /**
     * Shows what the aircraft weighs now while weighing, in a flight, see
     * mass: null else, also where the sim says nothing or fails, which is
     * logged once a load, as it is read each second, and never in Load's
     * way.
     */
    weigh() {
      /** @type {{ kg: number, maxKg: number } | null} */
      let mass = null;
      try {
        mass = this.weighing && inFlight() ? totalMass() : null;
      } catch (e) {
        this.weighError(e);
      }
      // Its showing can fail too, which mustn't make a load seem refused.
      try {
        if (JSON.stringify(mass) !== JSON.stringify(this.mass.get())) {
          this.mass.set(mass);
        }
      } catch (e) {
        this.weighError(e);
      }
    }

    /** Logs e, a failure of weigh, once a load. */
    weighError(e) {
      if (!this.weighFailed) {
        this.weighFailed = true;
        console.error("[SkyDemonConnect] mass: " + errorText(e));
      }
    }

    /** Stops weighing, what loading said staying: see weigh. */
    stopWeighing() {
      this.weighing = false;
      this.weigh();
    }
  }
