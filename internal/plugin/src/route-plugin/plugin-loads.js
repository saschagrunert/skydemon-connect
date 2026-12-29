    /**
     * Loads route once the loads before it are done, failed or not, and
     * the G1000 with them. unasked: without having asked, as the aircraft
     * is at its start. direct is the Direct-To, or null for none, that the
     * load of it that failed before found, see directToOf: see failed.
     * @param {ServerRoute} route
     * @param {boolean} [unasked]
     * @param {ReturnType<typeof directToOf>} [direct]
     */
    load(route, unasked, direct) {
      // Not what was told of a newer one, as an older one's question is
      // answered with LOAD.
      if (this.routeTold && this.routeTold.id === route.id) {
        this.routeTold = null;
      }
      const flight = this.flight;
      this.loading++;
      const run = () =>
        this.loadNow(route, !!unasked, flight, direct).then(
          () => this.inLoader,
        );
      // A fault of loadNow's own handling, e.g. the MFD's message
      // failing: logged, not left unhandled until the next load.
      this.loads = this.loads
        .then(run, run)
        .catch((e) => {
          logError("load", e);
          return this.inLoader;
        })
        .then(() => {
          this.loading--;
        });
      return this.loads;
    }

    /**
     * Asks for route again at the next poll, once for each time it was
     * saved, e.g. as the FMS wasn't ready, and returns whether it will.
     * Not after a newer route.
     * @param {ServerRoute} route
     */
    again(route) {
      const key = saveOf(route).key;
      if (this.retried === key || this.lastId !== route.id) {
        return false;
      }
      this.retried = key;
      this.lastId = null;
      return true;
    }

    /**
     * Says that route failed, text saying how, and asks for it again, see
     * again, loading it then without asking if confirmed, chosen with
     * LOAD; after that, the EFB app may send it, and saving it in SkyDemon
     * again, even unchanged, tries anew. A route replaced meanwhile by a
     * newer one is only said to have failed. why is why, for
     * SkyDemonConnect's log, see pollUrl. direct is the Direct-To that load
     * found, for the one trying again: the flight plan it left has none, or
     * one the avionics made.
     * @param {ServerRoute} route
     * @param {string} text
     * @param {boolean} [confirmed]
     * @param {string} [why]
     * @param {ReturnType<typeof directToOf>} [direct]
     */
    failed(route, text, confirmed, why, direct) {
      // Loaded again, it sets up the cockpit only as loaded by itself at
      // its start once more, or where LOAD was to, see offer, also where
      // it waits for the avionics' power.
      const setup = this.setupFor === route.id;
      if (setup) {
        this.setupFor = null;
      }
      this.setup.forget(route);
      if (this.lastId !== null && this.lastId !== route.id) {
        message(text, true);
        return;
      }
      if (this.again(route)) {
        this.confirmed = confirmed
          ? { key: saveOf(route).key, setup, direct }
          : null;
        message(text + ", trying again", true);
        return;
      }
      this.tapped = null;
      // The EFB app may send it meanwhile: see pollUrl.
      this.failedSave = Object.assign(saveOf(route), {
        loadFailed: true,
        why: why || "",
      });
      this.tells(route, "failed", text);
      message(text, true);
      message(tapText(this.nameOf(route), "Send to avionics"), true);
    }

    /**
     * Loads route into the flight it was for, flight, see newFlight: one
     * started since ends it at its next step, quietly. It prepares the
     * load, see prepareLoad, hands it to the G1000, see handOff, and
     * finishes it, see finishLoad. direct as for load.
     * @param {ServerRoute} route
     * @param {boolean} [unasked]
     * @param {number} [flight]
     * @param {ReturnType<typeof directToOf>} [direct]
     */
    async loadNow(route, unasked, flight = this.flight, direct) {
      // name is the route's as known by now; left is what a load handed
      // to the G1000 may leave, see leftBy, direct the Direct-To it found
      // active, see directToOf, undefined until then.
      const load = {
        route,
        unasked,
        flight,
        name: this.nameOf(route),
        left: null,
        direct,
      };
      try {
        const ready = await this.prepareLoad(load);
        if (!ready) {
          return;
        }
        const ok = await this.handOff(load, ready.fms, ready.plan);
        if (this.goneFrom(load)) {
          return;
        }
        if (ok !== true && typeof ok !== "number") {
          this.leftBy(route, load.left);
          const why = this.avionics.name + " refused it";
          this.failed(
            route,
            load.name + " not loaded (" + why + ")",
            !unasked,
            why,
            load.direct,
          );
          return;
        }
        this.finishLoad(load, ready.fms, ready.plan, ok);
      } catch (e) {
        if (this.goneFrom(load)) {
          return;
        }
        if (load.left) {
          this.leftBy(route, load.left);
        }
        // Saving it again doesn't help. A route replaced meanwhile by a
        // newer one is only said to have failed, as in failed.
        if (e && e.tooMany) {
          if (this.lastId === null || this.lastId === route.id) {
            this.failedSave = Object.assign(saveOf(route), { tooMany: true });
            this.tells(route, "tooMany");
          }
          message(
            load.name + " has too many points for the " + this.avionics.name,
            true,
          );
          return;
        }
        const why = pilotText(
          e,
          this.avionics.name + " error",
          "MSFS didn't answer",
        );
        this.failed(
          route,
          load.name + " not loaded (" + why + ")",
          !unasked,
          why,
          load.direct,
        );
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
    }

    /**
     * Whether the flight of load, see loadNow, was left: logged, as it
     * ends the load.
     */
    goneFrom(load) {
      if (this.flight === load.flight) {
        return false;
      }
      console.log(
        "[SkyDemonConnect] " + load.name + " not loaded: a new flight",
      );
      return true;
    }

    /**
     * Waits for what load, see loadNow, needs before the G1000 takes it,
     * and returns { fms, plan }, plan as resolve makes it, or null for no
     * load, as said: the flight left, no flight plan, a newer route seen
     * meanwhile, or one asked about after all.
     */
    async prepareLoad(load) {
      const route = load.route;
      await this.ownLoaded;
      if (this.goneFrom(load)) {
        return null;
      }
      // A lookup of its name still running, e.g. the offer's, searches
      // the airports resolve needs: waited for rather than searched
      // again behind it. Without an answer, neither would resolve's.
      const lookup = this.lookups.get(route.id);
      const late = lookup ? await lookup : null;
      load.name = this.nameOf(route);
      if (this.goneFrom(load)) {
        return null;
      }
      if (late && late.timedOut) {
        throw late;
      }

      const fms = this.fms();
      if (!fms || !fms.hasPrimaryFlightPlan()) {
        this.failed(
          route,
          load.name + " not loaded (no flight plan)",
          !load.unasked,
          "no flight plan",
        );
        return null;
      }

      const plan = await resolve(fms, route, this.keptNames(route));
      load.name = routeName(route, plan.departure, plan.destination);
      this.named(route, load.name);
      if (this.goneFrom(load)) {
        return null;
      }

      await idle(fms, this.busy);
      if (this.goneFrom(load)) {
        return null;
      }
      // The waits may have taken a while. A newer route seen meanwhile
      // is loaded or asked about itself; off the ground or away from the
      // start by now, or over another's flight plan, the flight plan
      // isn't replaced without asking, the latter also not with a tap in
      // the EFB app, see loadWanted; nor asked about where it is the
      // route still.
      if (
        load.unasked &&
        (route.id !== this.lastId || this.stillLoaded(route))
      ) {
        return null;
      }
      const tapped = this.tapped === saveOf(route).key;
      if (
        (load.unasked && !atStart(route)) ||
        ((load.unasked || tapped) && this.foreignPlan(fms, route))
      ) {
        // Over another's plan at the start, LOAD still sets up the
        // cockpit; away from it, only once the aircraft is there, and not
        // in flight, see answered.
        if (!atStart(route)) {
          this.setupFor = null;
          this.setup.forget(route);
        }
        // A failure to ask is none to load.
        try {
          this.askOrDefer(route, "", true);
        } catch (e) {
          this.notOffered(route, e);
        }
        return null;
      }
      return { fms, plan };
    }

    /**
     * Hands load, see loadNow, to the G1000, which loads plan into fms,
     * and returns what the load ends with: true, or a count of points
     * not found, once loaded; anything else, refused. It notes in load.left
     * what the load may leave.
     */
    async handOff(load, fms, plan) {
      // This one takes over from the load before, should the G1000
      // still be at it: see LOADER_MS. Taking longer than LOAD_MS, it
      // no longer counts, and fails, and v2's route loader, run.loader,
      // is cancelled where it can be, see cancelLoad, so that it doesn't
      // replace the flight plan minutes later.
      /** @type {LoadRun} */
      const run = { late: false, taken: false, loader: null };
      if (this.run) {
        this.run.taken = true;
      }
      this.run = run;
      load.left = { fms, before: planSignature(fms), run, loading: null };
      if (load.direct === undefined) {
        load.direct = directToOf(fms, this.avionics.client === "g3x");
      }
      const current = () => !run.late && !run.taken;
      const taken = () => run.taken;
      const loading =
        this.version === "v2"
          ? loadV2(
              fms,
              load.route,
              plan,
              current,
              taken,
              this.avionics,
              (loader) => {
                run.loader = loader;
              },
            )
          : loadV1(fms, load.route, plan, current);
      load.left.loading = loading;
      // Once LOADER_MS is up, the next load takes over, also from a
      // plan this one may yet change: see leftBy.
      this.inLoader = within(loading, LOADER_MS, () => {
        run.taken = true;
      }).catch(() => {});
      return within(loading, LOAD_MS, () => {
        run.late = true;
        cancelLoad(run.loader);
      });
    }

    /**
     * Finishes load, see loadNow, loaded into fms as ok says, see handOff:
     * its altitudes, the leg to fly in flight, and what the MFD says.
     */
    finishLoad(load, fms, plan, ok) {
      const route = load.route;
      // The route without them is still the route. Altitudes missing in
      // the plan and those dropped before the last climb are one count,
      // see levelConstraints. Navaids and waypoints MSFS didn't find are
      // said apart: they are there, as user waypoints.
      const without = [];
      if (typeof ok === "number") {
        without.push(count(ok, "point"));
      }
      // The G3X Touch's flight plan takes none: see avionicsOf.
      try {
        const { missing, dropped } = this.avionics.altitudes
          ? setLevels(fms, route, plan)
          : { missing: 0, dropped: 0 };
        if (missing + dropped > 0) {
          without.push(count(missing + dropped, "altitude"));
        }
      } catch (e) {
        without.push("altitudes");
        console.error("[SkyDemonConnect] altitudes not set: " + errorText(e));
      }

      // In flight, on with the Direct-To, else to the leg nearest to the
      // aircraft. Should that fail, the route is still loaded, from its
      // first leg.
      if (
        !onGround() &&
        !keepDirectTo(fms, load.direct, plan) &&
        typeof fms.activateNearestLeg === "function"
      ) {
        try {
          fms.activateNearestLeg();
        } catch (e) {
          console.error(
            "[SkyDemonConnect] nearest leg not activated: " + errorText(e),
          );
        }
      }
      this.loadedPlan = {
        id: route.id,
        plan: planSignature(fms),
        route: routeSignature(fms),
      };
      this.loaded = { route, plan, text: "" };
      this.avionicsPlan.follow(fms, this.loaded);
      this.dealt = { key: saveOf(route).key, landing: this.blocks.landings };
      // A landing the block times told since the last poll, see
      // watchBlocks, is taken first, see CockpitSetup.flown: the route
      // flown to it is the one the avionics took before this one.
      this.setupFlew();
      // E.g. circuits loaded in flight: the route flown to the next
      // landing.
      this.setup.flies(route);
      const retry = this.sayLoaded(
        route,
        load.name,
        plan,
        without,
        load.unasked,
      );
      // Loaded again once MSFS found the points it didn't, the load then
      // sets up the cockpit, by the navaids among them.
      if (this.setupFor === route.id && !retry) {
        // With a tap in the EFB app: as one on its Send, see loadWanted.
        if (this.tapped === saveOf(route).key && !this.setup.routeRan()) {
          this.setup.anew(route, false, false);
        }
        this.setUp(route, plan, load.flight);
      }
      this.tapped = null;
    }

    /**
     * Sets up the cockpit for route, loaded at its start into flight as
     * resolve made plan, with the sim's facilities of its points, see
     * CockpitSetup, and says so after what the load said. Not waited
     * for: it reads back a moment later. why tells why, for its lines.
     * @param {ServerRoute} route
     * @param {any} plan
     * @param {number} flight
     * @param {string} [why]
     */
    setUp(route, plan, flight, why) {
      return this.saySetup(
        this.setup.set(
          route,
          plan.departure,
          // The points after the first, as the EFB app has them: one
          // that is no airport is the departure of none.
          plan.legs.filter((leg) => leg.index > 0).map((leg) => leg.fix),
          () => this.flight === flight && inFlight(),
          this.setupFlew(),
          why,
        ),
      );
    }

    /**
     * Whether the aircraft has flown, as the cockpit set-up takes it, see
     * CockpitSetup.flown: not again in a turnaround, by the block times.
     * @returns {SetupFlew}
     */
    setupFlew() {
      return this.setup.flown(this.seen, this.blocks);
    }

    /**
     * Says what the cockpit set-up, trying, came to, if anything: its
     * summary on the MFD, a warning where the aircraft didn't take all,
     * and all it did to SkyDemonConnect for the EFB app's page, see
     * pollUrl; once more at each read again where a value changed a
     * while later, see CockpitSetup.recheck, which comes in its flight
     * only: on the MFD only where its summary changed, as SetupTold's
     * same tells of one that isn't a read again. Of a flight left
     * meanwhile, nothing: the next one's set-up tells its own. Counted in
     * setupRuns until it came to it.
     * Each has a number of its own, setupRun, kept by its reads again and
     * by one that tells only new lines, as same has it, by which
     * SkyDemonConnect's log and the EFB app's page tell another set-up,
     * see routeserver.SetupRunParam: by the PC's clock, so that none comes
     * again once MSFS loaded the plugin anew.
     * @param {Promise<SetupTold | null>} trying
     */
    saySetup(trying) {
      const flight = this.flight;
      this.setupRuns++;
      return trying
        .then((told) => {
          if (!told || this.flight !== flight) {
            return;
          }
          // One that set the fuel totalizer itself: its line is the
          // newest of it, see lookFuel.
          const name = this.avionics.name + " fuel totalizer";
          if (told.lines.some((l) => l.startsWith(name))) {
            this.fuelLine = "";
          }
          this.setupDone = this.doneText(told);
          this.notePlan(told);
          if (!told.same) {
            this.setupRun = Math.max(this.setupRun + 1, Date.now());
            this.setupSaid = told.summary;
            if (told.summary) {
              message(told.summary, !told.ok);
            }
          }
          // Each read again that told something, in turn; one whose MFD
          // message fails is logged.
          eachLater(
            told,
            (later) => {
              if (this.flight !== flight) {
                return;
              }
              this.setupDone = this.doneText(later);
              if (later.summary && later.summary !== this.setupSaid) {
                message(later.summary, !later.ok);
              }
              this.setupSaid = later.summary;
            },
            "cockpit set-up read again, not said",
          );
        })
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] cockpit not set up: " + errorText(e),
          );
        })
        .then(() => {
          this.setupRuns--;
        });
    }

    /**
     * Notes the number of the fuel and payload the set-up that told was to
     * load, see loadsNumber: those of its route, which may be saved again
     * while it runs. A set again, which loads none, leaves them, but where
     * they were loaded late since, see CockpitSetup.loadLate; the airport
     * alone has none, 0.
     * @param {SetupTold} told
     */
    notePlan(told) {
      if (
        !told.again ||
        told.lines.some((l) => l.startsWith(LOADED_LINE_START))
      ) {
        this.setupPlan = airportOnly(told.route) ? 0 : loadsNumber(told.route);
      }
    }

    /**
     * What the cockpit set-up told, as setupDoneText has it, for
     * SkyDemonConnect, see pollUrl: with the fuel watch's last set in
     * place of its line of the fuel totalizer, see lookFuel.
     * @param {SetupTold} told
     */
    doneText(told) {
      return withFuelLine(
        setupDoneText(told),
        this.fuelLine,
        this.avionics.name,
      );
    }

    /**
     * Says what the arrival presets, trying, came to, if anything, see
     * CockpitSetup.arrive: its summary on the MFD, a warning where the
     * aircraft didn't take all, and its line after what the set-up did,
     * to SkyDemonConnect for the EFB app's page and the log, see pollUrl;
     * without, the set-up's state has it. Of a flight left meanwhile,
     * nothing.
     * @param {Promise<ArrivalTold | null>} trying
     */
    sayArrival(trying) {
      const flight = this.flight;
      return trying
        .then((told) => {
          if (!told || this.flight !== flight) {
            return;
          }
          if (this.setupDone) {
            this.setupDone = withArrival(
              this.setupDone.split("\n"),
              told.line,
              SETUP_DONE_MAX,
            ).join("\n");
          }
          message(told.summary, !told.ok);
        })
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] arrival presets not said: " + errorText(e),
          );
        });
    }

    /**
     * Says on the MFD what the next frequency on COM1's or NAV1's standby,
     * trying, came to, if anything, see NextCall.tick and NextVor: a warning
     * where the aircraft didn't take it. Of a flight left meanwhile, nothing.
     * @param {Promise<ArrivalTold | null>} trying
     */
    sayNextCall(trying) {
      const flight = this.flight;
      return trying.then((told) => {
        if (told && this.flight === flight) {
          message(told.summary, !told.ok);
        }
      });
    }

    /**
     * Says on the MFD what the heading bug, trying, came to at takeoff or on
     * final, null for nothing, see HeadingBug.look, alike; the EFB app says it
     * too, see pollUrl.
     * @param {Promise<ArrivalTold | null> | null} trying
     */
    sayHeadingBug(trying) {
      return trying && this.sayNextCall(trying);
    }

    /**
     * Says that route loaded, by name, as resolve made plan, and what it
     * was loaded without, see loadNow, and returns whether it is loaded
     * again, for the points not found; unasked: without having asked.
     * @param {ServerRoute} route
     */
    sayLoaded(route, name, plan, without, unasked) {
      // What it says without a retry. Without points and altitudes, those
      // not found are only logged, for one line of the MFD.
      const notFound = plan.failed > 0 ? notFoundText(plan.failed) : "";
      let text = name + " loaded";
      if (without.length > 0) {
        text += " without " + without.join(", ");
        if (notFound && without.length === 1) {
          text += "; " + notFoundText(plan.failed, true);
        }
      } else if (notFound) {
        text += "; " + notFound;
      }
      // A navaid search the sim didn't answer, e.g. still loading its
      // data as the flight starts: once more with the next poll, where
      // the route loads without asking. Elsewhere the pilot may have
      // changed the plan meanwhile.
      // Retried, the next load says what it lacks, as this one's may
      // not.
      const retry =
        plan.failed > 0 && unasked && atStart(route) && this.again(route);
      // Told without the retry, which doesn't come once the aircraft left
      // the start, see offer.
      if (this.loaded) {
        this.loaded.text = text;
      }
      this.tells(route, "loaded", text);
      if (retry) {
        message(name + " loaded; " + notFound + ", retrying", true);
        return true;
      }
      if (notFound && without.length > 1) {
        console.log("[SkyDemonConnect] " + name + ": " + notFound);
      }
      message(text, without.length > 0 || !!notFound);
      return false;
    }
  }
