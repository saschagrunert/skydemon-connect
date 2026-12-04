  /**
   * Loads a route's fuel and payload into the aircraft, reads back what it
   * holds and says so, with what the aircraft weighs since, for the app's
   * page. nameOf names a route, notify shows a notification, see
   * Sender.notify, and flight is the flight of now, see Sender.flight.
   */
  class Loader {
    constructor(nameOf, notify, flight) {
      this.nameOf = nameOf;
      this.notify = notify;
      this.flight = flight;
      this.status = sdk.Subject.create("");
      // mass: what the aircraft weighs now, see totalMass, read each
      // second while weighing: from a load read back until what loading
      // said goes, or the flight; null else.
      /** @type {Subject<{ kg: number, maxKg: number } | null>} */
      this.mass = sdk.Subject.create(null);
      this.weighing = false;
      // weighFailed: a read of the mass failed while weighing, logged once.
      this.weighFailed = false;
      // loading is the load running, null without.
      this.loading = null;
    }

    /**
     * Loads route's fuel and payload into flight, as Load does, unless a
     * load still runs: a tap while it loads loads nothing more. route is
     * null without one the page shows.
     * @param {ServerRoute | null} route
     */
    loadNewest(route, flight) {
      if (!route || this.loading) {
        return this.loading || Promise.resolve();
      }
      this.say("Loading…");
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
        this.say("Fuel and payload can only be loaded on the ground");
        return;
      }

      try {
        const plan = reading(() => loadPlan(route));
        if (!plan.fuel && plan.stations.length === 0) {
          this.say(
            "This aircraft has no tanks or seats to load SkyDemon's into",
          );
          return;
        }

        // The sim's SetSimVarValue answers with a promise, also when it
        // refuses or takes long: each is logged, and what the aircraft
        // holds read back all the same, as some may be set.
        const sets = [];
        const set = (name, unit, value) => {
          sets.push(
            within(
              Promise.resolve().then(() =>
                SimVar.SetSimVarValue(name, unit, value),
              ),
              SET_MS,
            ).catch((e) => {
              console.error(
                "[SkyDemonConnect] " + name + " not set: " + errorText(e),
              );
            }),
          );
        };
        if (plan.fuel) {
          for (const t of plan.fuel.tanks) {
            set(t.simvar, "gallons", t.gallons);
          }
        }
        for (const s of plan.stations) {
          set(
            "PAYLOAD STATION WEIGHT:" + s.index,
            "pounds",
            s.kg * POUNDS_PER_KG,
          );
        }
        await Promise.all(sets);

        await sleep(VERIFY_MS);
        if (this.flight() !== flight) {
          this.say("");
          return;
        }
        const loaded = reading(() => loadedText(plan));
        const name = this.nameOf(route);
        this.say(loaded.text, true);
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
        this.say("Not loaded (" + why + ")");
        this.notify("Fuel and payload not loaded (" + why + ")", "error");
      }
    }

    /**
     * Says what loading did, and, if weigh, below it what the aircraft
     * weighs now, as long as it says so.
     */
    say(text, weigh) {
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
