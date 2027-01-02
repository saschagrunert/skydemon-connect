    /**
     * Sends a new route near its start on the ground. Elsewhere it waits
     * for Send, and says so, also for a route saved before the flight:
     * see savedBefore. Without the aircraft's position yet, it waits for
     * it; until the aircraft has flown, one not sent waits for it at its
     * start, as the position the sim had at first may be one from before
     * the flight: see recheck.
     */
    offer(route) {
      const was = this.waiting;
      this.withdraw();
      this.waiting = null;

      // Picked again after another one that wasn't sent since: also at its
      // start, Send again sends it.
      if (route.picked && this.sentId === route.id) {
        this.decided(route, "picked, sent before");
        this.say(this.sentSaid);
        return;
      }

      if (!positionKnown()) {
        // E.g. as the flight is still being placed.
        this.decided(route, "not sent yet, no position");
        this.waiting = { position: true };
        this.say("Not sent yet: waiting for the aircraft's position");
        return;
      }

      if (atStart(route)) {
        this.decided(route, "sent by itself, at its start");
        let why = "sent by itself at its start";
        if (was && was.position) {
          why += ", once the sim had the aircraft's position";
        } else if (was && was.savedBefore) {
          why += ", saved again during the flight";
        }
        this.send(route, true, why);
        return;
      }

      if (savedBefore(route, this.startedAt)) {
        // Saved before the flight: likely one for another day, at the
        // flight's start on the ground no route for it, see countRoute.
        this.decided(route, "saved before the flight, not sent");
        this.waiting = { start: true, savedBefore: true };
        this.sayNotSent(route);
        return;
      }

      this.decided(route, "offered");
      this.waiting = { start: true, notify: true };
      this.say(this.offerText(route));
      return this.notifyOffer(route);
    }

    /**
     * What the page says of route, offered, see offer.
     * @param {ServerRoute} route
     */
    offerText(route) {
      const flown = this.measured.details;
      return !onGround() &&
        flown &&
        nextRoute(flown.route, route, this.tracker.blocks.takeoffs)
        ? NEXT_ROUTE_TEXT
        : (route.picked ? PICKED_TEXT : OFFERED_TEXT) + this.haveText();
    }

    /** What the avionics have instead of a route offered, see offerText. */
    haveText() {
      return this.sentId === null ? HAVE_NONE_TEXT : HAVE_OLD_TEXT;
    }

    /**
     * Notifies the pilot of route, offered, see offer, to tap Send to
     * avionics, or that it ends here, see swapped: by its name once its
     * airports are known, unless withdrawn by then. Permanent, until
     * withdrawn, see withdraw. Once, also where the EFB shows no
     * notification: notified again only once withdrawn, see offerAgain.
     * @param {ServerRoute} route
     */
    notifyOffer(route) {
      this.offering = route.id;
      return this.named(route)
        .then((name) => {
          if (this.offering === route.id) {
            this.offering = null;
            if (this.waiting) {
              this.waiting.notify = false;
            }
            const swapped = this.swapped();
            this.offered = this.notify(
              swapped
                ? swapped.text
                : "New SkyDemon route " +
                    name +
                    ": open SkyDemonConnect and tap Send to avionics to load it",
              swapped ? "warning" : "info",
              "SkyDemon route",
            );
          }
        })
        .catch((e) => {
          // A fault of the page's: logged, not left unhandled, as no
          // caller waits for it.
          console.error(
            "[SkyDemonConnect] new route not notified: " + errorText(e),
          );
        });
    }

    /**
     * Takes the newest route again, with each answer while it waits, see
     * offer: offered once the sim has the aircraft's position, or anew
     * once saved again during the flight; sent by itself once the
     * aircraft is on the ground at its start, unless it has flown since,
     * as the set-up takes it, see setupFlew, which ends that wait: since
     * the last turnaround, or, for a wait from before it, while it
     * waited, see pollOnce. Meanwhile the page says how far away one
     * saved before the flight starts.
     */
    recheck(route) {
      const w = this.waiting;
      if (!w || !positionKnown()) {
        return;
      }
      if (
        w.position ||
        (w.savedBefore && !savedBefore(route, this.startedAt))
      ) {
        this.offer(route);
        return;
      }
      if (this.said === NEXT_ROUTE_TEXT && !onGround()) {
        // Also after a touch and go at its start: not sent there anymore.
        this.say(this.offerText(route));
      }
      // Not once the aircraft has flown: it would go as the aircraft
      // lands at its start.
      if (w.start && (w.flown || this.setupFlew() !== false)) {
        this.decided(route, "not sent by itself at its start, as flown since");
        // One saved before the flight is still offered once saved again.
        w.start = false;
      } else if (w.start && atStart(route)) {
        this.waiting = null;
        this.decided(route, "sent by itself, at its start now");
        this.withdraw();
        this.send(
          route,
          true,
          "sent by itself as the aircraft got to its start" +
            (w.savedBefore ? ", saved before the flight" : ""),
        );
        return;
      }
      if (w.savedBefore && !w.start && nearStart(route)) {
        // Not where it hasn't flown since a turnaround, as the set-up
        // takes it: a wait from before it stays where the route starts
        // where the flight flown began, which only a tap sends, see
        // turnedElsewhere.
        if (this.setupFlew() !== false) {
          this.say(
            "Not sent: you have already flown. Tap Send to avionics to load it",
          );
        }
      } else if (w.savedBefore) {
        this.sayNotSent(route);
      }
    }

    /**
     * Notifies the pilot again of route, offered, see offer, while it
     * still waits for a tap on Send to avionics: its notification was
     * withdrawn as the button went, see update and down, or withdrawn
     * before it was shown. Not while it is being notified, or was sent,
     * nor where none was shown to withdraw, see notifyOffer.
     * @param {ServerRoute} route
     */
    offerAgain(route) {
      const w = this.waiting;
      if (
        w &&
        w.notify &&
        this.sentId !== route.id &&
        !this.offered &&
        this.offering === null
      ) {
        this.notifyOffer(route);
      }
    }

    /**
     * Says of route what notSentText does, kept as noneSaid where it is
     * no route for this flight, until it counts again: see sayCounts.
     * @param {ServerRoute} route
     */
    sayNotSent(route) {
      this.say(this.notSentText(route));
      this.noneSaid = this.elsewhere === route.id ? this.said : "";
    }

    /**
     * Once route, the newest, said to be no route for this flight, see
     * sayNotSent, counts again, e.g. after a move on the ground back to
     * its start: says again that it was sent, where it was, or is being
     * sent, else that it wasn't.
     * @param {ServerRoute} route
     */
    sayCounts(route) {
      if (
        this.noneSaid === "" ||
        this.said !== this.noneSaid ||
        !this.counts(route)
      ) {
        return;
      }
      this.noneSaid = "";
      if (this.pending && this.pending.id === route.id) {
        this.say(SENDING_TEXT);
        return;
      }
      this.said = this.sentId === route.id ? this.sentSaid : "";
      this.status.set(this.said || NOT_SENT_TEXT);
    }

    /**
     * What the page says of route, saved before the flight, away from its
     * start: no route for this flight where it is none, see countRoute,
     * else how far away it starts, see awayText.
     * @param {ServerRoute} route
     */
    notSentText(route) {
      return this.elsewhere === route.id
        ? this.noneText(route)
        : awayText(route);
    }

    /**
     * What the page says of route, no route for this flight, see
     * countRoute: how far away it starts, see noRouteText. Where a route
     * plugin loads the routes, also what has it count: a tap on Load, see
     * sendNewest. Near its start, it says that the flight began elsewhere,
     * as the aircraft flew there since, not that it starts 0.0 NM away:
     * before the aircraft has flown, it counts there. True on the approach
     * there too. The route just flown, see keptFlown, at its end, is said
     * to be that, see flownText: no fault, nor to be loaded again.
     * @param {ServerRoute} route
     */
    noneText(route) {
      const name = this.nameOf(route);
      const flown = this.keptFlown;
      if (flown && flown.id === route.id && flownToEnd(route)) {
        return flownText(name);
      }
      const text = noRouteText(route, name, this.elsewhereFrom);
      if (!this.avionics) {
        return text;
      }
      const load = ". To use it, tap Load in the " + this.avionics;
      return !this.elsewhereFrom && nearStart(route)
        ? "No route for this flight: your newest, " +
            name +
            ", starts near here, but this flight began elsewhere" +
            load
        : text + load;
    }

    /**
     * What the page says in place of what happened to the newest route,
     * null for nothing, where it waits for the pilot and the aircraft
     * stands on the ground at its destination, not at its start, before it
     * has flown, or in a turnaround, once a poll decided there what was
     * flown, see pollOnce: that it ends here, see swappedText, and whether
     * that is surely a mistake, warn: it was saved for this flight. One
     * saved before may be the last evening's. Never for a route the pilot
     * sent or loaded all the same, see chose, nor for one just flown here,
     * see flewHere, nor where another was there for the flight from here,
     * see hasNext, e.g. the way there of this one, the way back, nor for
     * one picked of a file, whose other routes may start here: else
     * SkyDemonConnect hands those out. Nor between flights, or while an
     * answer can't be read, as the page says so.
     * @returns {{ text: string, warn: boolean } | null}
     */
    swapped() {
      const route = this.route;
      return route &&
        !this.away &&
        !this.unreadable &&
        (this.sendNeeded() ||
          (this.pilotAsked() && this.pluginRoute.state !== "tooMany")) &&
        this.setupFlew() === false &&
        !this.setup.turnaroundDue() &&
        onGround() &&
        nearEnd(route) &&
        !nearStart(route) &&
        !route.picked &&
        !this.chose(route) &&
        !this.hasNext() &&
        !this.flewHere(route)
        ? {
            text: swappedText(this.nameOf(route)),
            warn: this.counts(route) && !savedBefore(route, this.startedAt),
          }
        : null;
    }

    /**
     * Whether the flight from here had a route, see startRoute, whether or
     * not the avionics took it: not one flown to the last turnaround, see
     * CockpitSetup.flewFrom, e.g. a round trip.
     */
    hasNext() {
      const { startRoute } = this;
      return (
        !!startRoute &&
        nearStart(startRoute) &&
        !this.setup.flewFrom(startRoute)
      );
    }

    /**
     * The ID of the route the avionics had on the flight to the last
     * turnaround, which the MFD tells as flown, see CockpitSetup.legRoute,
     * "" for none.
     */
    legFlown() {
      return this.setup.turnedAt > 0 ? this.setup.legRoute : "";
    }

    /**
     * Whether the aircraft, at route's end, flew it there in this flight:
     * it is the route flown to the turnaround, see keptFlown, or doesn't
     * count for what is flown next, and was flown before, see flew, also
     * with a stop on the way, or circuits here since. One saved since the
     * turnaround, which counts, wasn't flown, though it may start where
     * the last flight did.
     * @param {ServerRoute} route
     */
    flewHere(route) {
      return (
        (!!this.keptFlown && this.keptFlown.id === route.id) ||
        (!this.counts(route) && this.flew(route))
      );
    }

    /**
     * Whether the aircraft flew route in this flight, for all the app
     * knows: the avionics had it on the flight to the last turnaround, see
     * legFlown, or the aircraft took off at its start.
     * @param {ServerRoute} route
     */
    flew(route) {
      const start = route.points[0];
      return (
        this.legFlown() === route.id ||
        this.tracker.blocks.takeoffs.some(
          (p) => distanceM(p.lat, p.lon, start.lat, start.lon) <= NEAR_START_M,
        )
      );
    }

    /**
     * Whether route, the newest in a turnaround, was planned for a later
     * flight, not flown: the avionics had another on the flight there, from
     * its start on, see startRoute, and this one starts at an airfield where
     * the aircraft didn't take off, see flew. Not one made in flight from
     * where the aircraft was, nor one joined on the way without another, or
     * in a flight begun in the air.
     * @param {ServerRoute} route
     */
    planned(route) {
      const { startRoute } = this;
      return (
        !!startRoute &&
        this.legFlown() === startRoute.id &&
        this.setup.flewFrom(startRoute) &&
        String(route.points[0].type || "").toLowerCase() === "aerodrome" &&
        !this.flew(route)
      );
    }

    /**
     * Sets up the cockpit without a route, for the airport where the
     * aircraft stands, see CockpitSetup.airport, why for its lines, as no
     * route counts for this flight: by itself once a flight at its start,
     * or, tapped, anew with a tap on Send, see sendNewest. Not where a
     * route plugin loads the routes, which sets up itself, by itself also
     * where it gave the newest up, see pluginGaveUp, nor between flights.
     * @param {string} why
     * @param {boolean} [tapped]
     */
    setUpAirport(why, tapped) {
      const flew = this.setupFlew();
      if (
        this.avionics ||
        (!tapped && this.pluginGaveUp()) ||
        this.away ||
        !inFlight() ||
        !this.setup.airportDue(flew, tapped)
      ) {
        return;
      }
      const flight = this.flight;
      this.saySetup(
        this.setup.airport(
          () => this.flight === flight && inFlight(),
          flew,
          why,
          tapped,
        ),
      );
    }

    /**
     * Sends the newest route, as the page's Send button does, and sets up
     * the cockpit for it anew once sent, see sendNow. While a send of it
     * is queued, that one becomes the pilot's, see stillGoes, rather than
     * a second send, which would replace the flight plan again, and what
     * the pilot changed in it meanwhile; it sets up anew all the same.
     * Where a route plugin loads the routes, it has that load it, see
     * loadInAvionics.
     */
    sendNewest() {
      // Not while the button is gone, e.g. as SkyDemonConnect's answer
      // can't be read: the route kept may no longer be the newest.
      if (!this.route || this.unreadable || !this.canSend.get()) {
        return;
      }
      if (this.avionics) {
        return this.loadInAvionics(this.route, String(this.avionics));
      }
      this.withdraw();
      // A send of the pilot's needs none by itself after it, nor an
      // offer once the wait for a route plugin ends, see update: tapped
      // meanwhile, the route would go a second time, by itself.
      this.resendId = null;
      this.waiting = null;
      this.lastId = this.route.id;
      this.tappedSend(this.route);
      // No route for this flight until now, see countRoute: sent all the
      // same, it counts from now on, and the airport where the aircraft
      // stands sets up anew now, but not after a landing before the
      // turnaround, where it would take the place of the route's own
      // set-up, which comes at its start, see sendNow.
      if (!this.counts(this.route)) {
        this.counted("sent with a tap");
        if (this.setupFlew() === false) {
          this.setUpAirport("set up anew with a tap", true);
        }
        this.send(this.route, false, TAPPED_WHY, true);
        return;
      }
      if (this.pending && this.pending.id === this.route.id) {
        this.pending.auto = false;
        this.setupFor = this.route.id;
        this.setupWhy = TAPPED_WHY;
        console.log(
          "[SkyDemonConnect] " +
            this.route.name +
            " is being sent already, now as the pilot's",
        );
        return;
      }
      // After a landing, before the turnaround is decided, away from its
      // start: the airport sets up in that, as the route's own waits for
      // its start.
      this.setupFlew();
      this.send(
        this.route,
        false,
        "",
        this.setup.turnaroundDue() && !nearStart(this.route),
      );
    }

    /**
     * Has the route plugin of avionics load route, the newest, with a tap,
     * see SkyDemonConnectRoutePlugin.loadWanted: it counts for this flight
     * once the plugin tells that it took the tap, see followPlugin.
     * @param {ServerRoute} route
     * @param {string} avionics
     */
    loadInAvionics(route, avionics) {
      return this.askAvionics(
        avionics,
        DO_LOAD,
        route.id,
        "load " + this.nameOf(route),
      );
    }

    /**
     * Asks the route plugin of avionics, see PluginAsker.ask, and says so
     * on the page: of a load where it says what happened to the route, of
     * a set-up where it says what that did, see PageState.
     * @param {string} avionics
     * @param {string} what
     * @param {string} id
     * @param {string} text
     */
    askAvionics(avionics, what, id, text) {
      const asked = this.asker.ask(
        avionics,
        what,
        id,
        text,
        this.toldByPlugin(),
      );
      const loads = this.asking(DO_LOAD);
      if (loads) {
        this.status.set(loads);
      }
      this.refreshPage();
      return asked;
    }

    /**
     * What the page says while the route plugin was asked with a tap to do
     * what, DO_LOAD or DO_SETUP, see PluginAsker.saying, "" else.
     * @param {string} what
     */
    asking(what) {
      return this.asker.saying(what, this.toldByPlugin());
    }

    /**
     * What the route plugin tells, as the last answer had it, by which a
     * tap it took shows, see PluginAsker.saying.
     * @returns {ToldByPlugin}
     */
    toldByPlugin() {
      return {
        [DO_LOAD]: JSON.stringify(this.pluginRoute),
        [DO_SETUP]: JSON.stringify([this.pluginState, this.setupDone]),
      };
    }

    /**
     * Sets up the cockpit with a tap on Set up the cockpit now, where it
     * can, see canSetUpNow: by the route plugin where one loads the
     * routes, see its setUpWanted, else here alike: anew for the newest
     * route at its start, sent or not, see setUpAnew, after a landing also
     * one that counts only from the turnaround on, else for the airport
     * where the aircraft stands, see setUpAirport.
     */
    setUpNow() {
      if (!this.canSetUpNow()) {
        return;
      }
      if (this.avionics) {
        return this.askAvionics(
          String(this.avionics),
          DO_SETUP,
          "",
          "set up the cockpit",
        );
      }
      const route = this.route;
      const why = tapWhy();
      const counts =
        !!route && (this.counts(route) || typeof this.setupFlew() === "string");
      if (!route || !counts || !atStart(route)) {
        this.setUpAirport(why, true);
        return;
      }
      const flight = this.flight;
      this.setupFor = route.id;
      this.setupWhy = why;
      return this.facilitiesFor(route, true)
        .then(({ facs }) => {
          // Not over a newer route sent by itself meanwhile.
          if (
            this.flight === flight &&
            this.setupFor === route.id &&
            this.setUpAnew(route)
          ) {
            this.setUp(route, facs, flight);
          }
        })
        .catch((e) => {
          this.notify(
            "Cockpit not set up (" +
              pilotText(e, "MSFS error", "MSFS didn't answer") +
              ")",
            "error",
          );
        });
    }

    /**
     * Sends a route; auto: by itself, at its start, else with a tap on
     * Send, why saying why for the cockpit set-up, see setUp, which both
     * have once sent, see sendNow, but airport, tapped as no route for
     * the flight, or away from its start before a turnaround, which has
     * the airport set up instead, see sendNewest.
     * The page says so while it is the newest, until the send says how it
     * went; one that ends without, e.g. as a newer route came, leaves the
     * page as it was. A route sent counts for this flight, see counts.
     */
    send(route, auto, why, airport) {
      const flight = this.flight;
      if (this.route && this.route.id === route.id) {
        this.counted(auto ? "sent by itself" : "sent with a tap");
        // Its own send sets it up, see sendNow: not again after a move,
        // nor is it sent again at its start, see recheck, or as a lookup
        // that failed is done, see resend. One tapped away from its start
        // before, and again now, still sets up there.
        if (this.setUpThere !== "tap" || this.sentId !== route.id) {
          this.setUpThere = "";
        }
        this.waiting = null;
        if (this.resendId === route.id) {
          this.resendId = null;
        }
      }
      // What the page said before: of a send still queued, that one's,
      // not its "Sending…", which would stay with nothing queued.
      const before =
        this.pending && this.said === SENDING_TEXT
          ? this.pending
          : { said: this.said, status: this.status.get() };
      const pending = {
        id: route.id,
        auto: !!auto,
        said: before.said,
        status: before.status,
        airport: !!airport,
      };
      this.pending = pending;
      this.setupFor = route.id;
      this.setupWhy =
        why || (auto ? "sent by itself at its start" : TAPPED_WHY);
      if (this.route && this.route.id === route.id) {
        this.say(SENDING_TEXT);
        this.sent.set(false);
      }
      // Done either way: sendNow catches its errors.
      const done = () => {
        if (this.pending !== pending) {
          return;
        }
        this.pending = null;
        // Of the flight left, the page says what the next one says;
        // what the page said since, e.g. that the G1000 loads the
        // routes, stays.
        if (this.flight !== flight) {
          return;
        }
        if (this.said === SENDING_TEXT) {
          this.said = pending.said;
        }
        // Its dot too, as before, where it said nothing of its own.
        if (this.status.get() === SENDING_TEXT) {
          this.status.set(pending.status);
          this.sent.set(!!this.route && this.route.id === this.sentId);
        }
        this.refreshPage();
      };
      // A fault of the page's is logged: the queue goes on, so that the
      // next send still goes.
      this.queue = this.queue
        .then(() => this.sendNow(route, pending, flight))
        .then(done, done)
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] " +
              route.name +
              ": the page not updated after its send: " +
              errorText(e),
          );
        });
      // Send to avionics no longer needed meanwhile.
      this.refreshPage();
      return this.queue;
    }

    /**
     * Sends route into flight, the flight it was sent in: see stillGoes.
     * pending is its send, by itself while pending.auto, which a tap on
     * Send meanwhile clears: see sendNewest. Once sent, the cockpit is
     * set up for it, see setUp; with a tap, anew, see setUpAnew.
     */
    async sendNow(route, pending, flight) {
      const auto = pending.auto;
      try {
        if (!sdk.FlightPlanRouteManager) {
          errorNote("no FlightPlanRouteManager in this sim's EFB");
          throw pilotError("this sim's EFB can't send routes");
        }
        // The pilot's send looks a failed lookup up again at once; one by
        // itself takes the one just done, which a resend follows, so as
        // not to start another.
        const { facs, idents, failed } = await this.facilitiesFor(
          route,
          !auto,
        ).catch((e) => {
          // Made the pilot's meanwhile, see sendNewest: looked up again
          // at once, as the pilot's own send would have.
          if (auto && !pending.auto && this.flight === flight) {
            return this.facilitiesFor(route, true);
          }
          // E.g. no airport found while the sim still loads: sent by
          // itself once the lookup tried again is done, see resend.
          if (pending.auto && this.flight === flight) {
            this.resendId = route.id;
          }
          throw e;
        });
        if (!this.stillGoes(route, pending.auto, flight)) {
          return;
        }
        let sent;
        try {
          sent = avionicsRoute(route, facs, idents);
        } catch (e) {
          throw ownError(e);
        }
        const sending = within(
          sdk.FlightPlanRouteManager.getManager().then((manager) =>
            manager.sendRouteToAvionics(sent),
          ),
          SEND_MS,
        );
        this.sending = sending.catch(() => {});
        await sending;
        // Taken by the avionics only once the flight was left: of none.
        if (this.flight !== flight) {
          console.log(
            "[SkyDemonConnect] " + route.name + " sent, for the flight before",
          );
          return;
        }
        this.sentId = route.id;
        this.resendId = pending.auto && failed ? route.id : null;
        // E.g. circuits sent in flight: the route flown to the next landing.
        this.setup.flies(route);
        // Positions for the navaids and waypoints not found: Send again
        // looks them up again.
        // Handed over: whether the avionics load it is theirs to say.
        this.sentSaid =
          "Handed to the avionics at " +
          zuluNow() +
          (failed ? "; " + notFoundText(failed) + ", as positions" : "");
        const newest = this.route && this.route.id === route.id;
        if (newest) {
          this.sent.set(true);
          this.say(this.sentSaid);
        }
        this.notify(
          routeNameOf(route, facs) + " handed to the avionics",
          "success",
        );
        // Not once a route plugin loads the routes: it sets up then. One
        // sent with positions for the points not found yet is sent again
        // once they are, see resend: that send sets up the cockpit, by
        // the navaids among them, or, should the next lookup not find
        // them either, that lookup does. A tap sets up anew, where it can.
        // Tapped as no route for the flight, see sendNewest, away from
        // its start on the ground before the aircraft has flown: the
        // airport was set up anew; the route's own sets up at its start,
        // see setUpThere, keeping what the pilot changed since, see
        // CockpitSetup.keepOwn. At its start, or flown, as any tap.
        const atItsStart =
          !pending.airport || this.setupFlew() === true || atStart(route);
        if (this.setupFor === route.id && !this.avionics && !atItsStart) {
          this.setUpThere = "tap";
        }
        if (
          this.setupFor === route.id &&
          !this.avionics &&
          atItsStart &&
          (pending.auto || this.setUpAnew(route))
        ) {
          if (this.resendId === route.id) {
            this.setupHeld = { id: route.id, result: this.facs.result };
          } else {
            this.setupHeld = null;
            this.setUp(route, facs, flight);
          }
        }
      } catch (e) {
        const why = pilotText(
          e,
          e && e.own ? OWN_ERROR_TEXT : "MSFS error",
          "MSFS didn't answer",
        );
        if (this.flight !== flight) {
          console.log(
            "[SkyDemonConnect] " +
              route.name +
              " not sent, for the flight before: " +
              errorText(e),
          );
          return;
        }
        if (this.route && this.route.id === route.id) {
          this.say("Not sent (" + why + ")");
        }
        this.notify(this.nameOf(route) + " not sent (" + why + ")", "error");
        if (e && e.stack) {
          console.error(e.stack);
        }
      }
    }

    /**
     * Whether a send of route, its lookup done, still goes: in flight,
     * the flight it was sent in, as the lookup may have taken a minute or
     * more; by itself, auto, only while it is the newest, the G1000
     * doesn't load the routes and the aircraft is at its start. Without
     * SkyDemonConnect's answer meanwhile, or with one that can't be read,
     * one by itself waits for the next that can: see resend. Logs why not.
     */
    stillGoes(route, auto, flight) {
      let why = "";
      if (this.flight !== flight) {
        why = "it was for the flight before";
      } else if (auto && (!this.route || this.unreadable)) {
        this.resendId = route.id;
        return false;
      } else if (auto && this.route && this.route.id !== route.id) {
        why = "a newer route came";
      } else if (auto && this.avionics) {
        why = "the " + this.avionics + " loads the routes";
      } else if (auto && !atStart(route)) {
        why = "the aircraft left its start";
        // A resend of one sent with positions: the page still says so.
        // Also of one still there, but rolling for takeoff, see atStart.
        if (this.sentId !== route.id) {
          this.say(
            "Not sent: the aircraft moved off first. Tap Send to avionics to load it",
          );
        }
      }
      if (why) {
        console.log("[SkyDemonConnect] " + route.name + " not sent: " + why);
        return false;
      }
      return true;
    }

    /**
     * Has the app's own cockpit set-up start over for route, sent with a
     * tap on Send, see CockpitSetup.anew, and returns whether to set it
     * up: what a set-up set in this flight, the app's own or a route
     * plugin's, for this route or another, is set anew, everything, but
     * only where it can, on the ground at the route's start, not taxiing,
     * the switch on, before the aircraft has flown or in a turnaround
     * after a landing, see CockpitSetup.flown, waiting for the avionics'
     * power at most; else what was set up stays, also on the page, and a
     * notification says once why it wasn't set up anew, see
     * sayNotAnew, now or once the wait for the power ends. What was set
     * up stays until then too. Where none was set up in this flight yet,
     * it sets up as at the start, waiting for what it waits for. The fuel
     * and payload load by the record of them as its set-up runs, see
     * CockpitSetup.loads, nothing of them taken at the tap, so that the
     * pilot's own stay; not at all after a route plugin's set-up, which
     * left no record of them, until the app loads them.
     * @param {ServerRoute} route
     */
    setUpAnew(route) {
      const s = this.setup;
      const ran = s.over || this.setupDone !== "";
      // Flown, or away from its start after a set-up, e.g. a route saved
      // in flight, sent as the pilot does then: nothing to set up, only
      // logged, but a tap's set-up given up for it. With nothing set up
      // yet, away from the start it waits as at the start, see below.
      // In a turnaround, not flown, see CockpitSetup.flown.
      const flown = this.setupFlew() === true;
      const why = flown ? "the aircraft has flown" : s.whyNot(route);
      if (flown || (ran && s.on && !atStart(route))) {
        if (this.notAnew(why, ran)) {
          this.sayNotAnew(why);
        }
        return false;
      }
      if (why) {
        if (ran) {
          this.notAnew(why, ran);
          this.sayNotAnew(why);
        }
        return !ran;
      }
      // Set up already by a route plugin, which left no record of the
      // fuel and payload the pilot's could be told from, see
      // CockpitSetup.loads: they don't load, until the app puts them in.
      // Else its set-up loads them by the record as it is then.
      s.anew(route, this.setupDone !== "" && !s.loads, ran);
      this.setupHeld = null;
      return true;
    }

    /**
     * Logs that a tap on Send didn't set up the cockpit, anew where one
     * ran before, ran, for why, and gives up a tap's set-up that would
     * keep an earlier one, see CockpitSetup.keepsEarlier, waiting for the
     * avionics' power or about to, without telling: the caller tells, so
     * that it is said once, as that set-up would give up for the same
     * reason, see CockpitSetup.setUp. Returns whether one gave up. One
     * that keeps none waits on, as at the start.
     * @param {string} why
     * @param {boolean} ran
     */
    notAnew(why, ran) {
      const s = this.setup;
      console.log(
        "[SkyDemonConnect] " +
          (ran
            ? "cockpit set-up not started over with the tap: "
            : "cockpit not set up with the tap: ") +
          why,
      );
      if (!s.keepsEarlier()) {
        return false;
      }
      s.tap = null;
      const w = s.waiting;
      if (w && w.renew) {
        s.giveUp(w, why, true);
        return true;
      }
      return false;
    }

    /**
     * Tells why a tap on Send didn't set up the cockpit anew, see
     * setUpAnew: as a notification, but only in the log while the pilot
     * has the set-up off.
     * @param {string} why
     */
    sayNotAnew(why) {
      const text = "Cockpit not set up anew: " + why;
      if (!this.setup.on) {
        console.log("[SkyDemonConnect] " + text);
        return;
      }
      this.notify(text, "info");
    }

    /**
     * Sets up the cockpit for route, sent at its start into flight, with
     * facs, the sim's facilities of its points, see CockpitSetup, and
     * says so on the page. Not waited for: it reads back a moment later.
     * @param {ServerRoute} route
     * @param {any[]} facs
     */
    setUp(route, facs, flight) {
      // The loads may have changed while the send waited on the sim.
      const latest =
        this.route && this.route.id === route.id ? this.route : route;
      return this.saySetup(
        this.setup.set(
          latest,
          route.points[0].aerodrome ? facs[0] : null,
          facs.slice(1),
          () => this.flight === flight && inFlight(),
          this.setupFlew(),
          this.setupWhy || "sent by itself at its start",
        ),
      );
    }

    /**
     * Sets up route, the newest, in a turnaround, though it came before
     * it, see CockpitSetup.rearms: by the facilities it was sent with,
     * where it was sent, e.g. with a tap in flight, else sent by itself
     * at its start, which sets up then, but one set up with a tap before
     * it. Not one sent that the app's own set-up is about to set up, see
     * setupPending, nor one not sent that a route plugin gave up, see
     * pluginGaveUp; pollOnce calls it only while no route plugin loads
     * the routes.
     * @param {ServerRoute} route
     * @param {number} flight
     */
    turnaroundRearm(route, flight) {
      const held = this.sentId === route.id;
      const busy =
        (held && this.setupPending(route)) ||
        (!!this.pending && this.pending.id === route.id);
      if (!this.setup.rearms(this.tracker.blocks, route, busy, held)) {
        return;
      }
      if (!held && this.pluginGaveUp()) {
        this.decided(
          route,
          "not sent by itself in the turnaround, as the avionics didn't load it",
        );
        return;
      }
      this.armAtStart(
        route,
        flight,
        "in the turnaround",
        "sent before the turnaround",
      );
    }

    /**
     * Whether a route plugin gave the newest route up, as its load failed
     * for good or it can't ask about it, so that only a tap on Send sends
     * it: it still tells of the route, see pluginRoute, but is no longer
     * said to load it.
     */
    pluginGaveUp() {
      return !this.avionics && this.pluginRoute.state !== "";
    }

    /**
     * Sets up route, the newest, at its start, as the set-up started
     * over, in a turnaround, see turnaroundRearm, or after a move on the
     * ground, see movedOnGround: by the facilities it was sent with, why
     * for the log, where it was sent, else sent by itself at its start,
     * which sets up then; where, e.g. "in the turnaround", for the log.
     * @param {ServerRoute} route
     * @param {number} flight
     * @param {string} where
     * @param {string} why
     */
    armAtStart(route, flight, where, why) {
      this.withdraw();
      this.waiting = null;
      if (this.sentId !== route.id) {
        this.decided(route, "sent by itself, at its start " + where);
        this.send(route, true, "sent by itself at its start");
        return;
      }
      this.decided(route, "set up " + where + ", as sent before");
      this.setupFor = route.id;
      this.setupWhy = why;
      this.facilitiesFor(route)
        .then(({ facs }) => {
          // Also while SkyDemonConnect doesn't answer, see
          // CockpitSetup.keep.
          const newest = this.route
            ? this.route.id === route.id
            : noneKind(this.reason) === "wait";
          if (this.flight === flight && newest) {
            this.setUp(route, facs, flight);
          }
        })
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] not set up in the turnaround: " + errorText(e),
          );
        });
    }

    /**
     * Whether the aircraft has flown, as the cockpit set-up takes it, see
     * CockpitSetup.flown: not again in a turnaround, by the pilot log's
     * block times.
     * @returns {SetupFlew}
     */
    setupFlew() {
      return this.setup.flown(this.seen, this.tracker.blocks);
    }

    /**
     * Shows what the cockpit set-up, trying, came to, if anything, while
     * its route is the newest, else only in the log: see CockpitSetup and
     * update. Until then, it counts as running, see setupsRunning. What
     * changed a while later, see CockpitSetup.recheck, shows in its
     * place, at the same time, while the page still shows it, at each of
     * its reads again.
     * @param {Promise<SetupTold | null>} trying
     */
    saySetup(trying) {
      // Counted for its flight only, as a new one counts anew.
      const flight = this.flight;
      this.setupsRunning++;
      // A fault of the page's is logged, not left unhandled.
      const done = () => {
        if (this.flight === flight) {
          this.setupsRunning--;
        }
        try {
          this.refreshPage();
        } catch (e) {
          console.error(
            "[SkyDemonConnect] the page not updated after the cockpit set-up: " +
              errorText(e),
          );
        }
      };
      return trying
        .then((told) => {
          if (this.flight !== flight) {
            return;
          }
          if (!told) {
            this.setUpAlready();
            return;
          }
          // A set again tells only what changed: what was set before it
          // stays shown; one that loaded the fuel and payload late, all
          // it told before.
          const was = this.setupWas;
          const earlier = !was
            ? []
            : told.late
              ? was.earlier
              : told.again
                ? was.earlier.concat(was.lines)
                : [];
          this.setupLanding = this.setup.landing;
          if (!told.again || told.late) {
            this.noteSetUp(told.route);
          }
          // Its route's fuel and payload are those to load again from,
          // see resync: not of a set again, which loads none, so that
          // they still load again.
          // Nor of the airport alone, which has none.
          if ((!told.again || told.late) && !airportOnly(told.route)) {
            this.resyncFor = resyncKey(told.route);
            this.resyncWhy = "";
          }
          if (told.parts.some(([name]) => name === "FUEL/PAYLOAD")) {
            this.loader.tookAll(told.route);
          }
          // Also without a route just then, e.g. as SkyDemonConnect
          // answered without one during the read back: a newer route
          // clears it, see update.
          const at = (told.same && this.setupAt) || zuluNow();
          this.setupAt = at;
          if (
            !this.route ||
            this.route.id === told.route.id ||
            airportOnly(told.route)
          ) {
            this.showSetup(
              setupText(told.parts, told.failed, at, told.again, told.sim),
              told.lines,
              told.route.id,
              told.failed.length > 0,
              earlier,
            );
          }
          // Each read again that told something, in turn; a fault of the
          // page's is logged.
          eachLater(
            told,
            (later) => {
              // Of what is shown, also for a newer route, see setUpAlready.
              const shown = this.setupWas;
              if (
                this.flight === flight &&
                !this.setupByPlugin &&
                this.setupStatus.get().startsWith("Cockpit ") &&
                shown &&
                shown.of === later.route.id
              ) {
                this.showSetup(
                  setupText(
                    later.parts,
                    later.failed,
                    this.setupAt,
                    later.again,
                    later.sim,
                  ),
                  later.lines,
                  this.setupShownFor,
                  later.failed.length > 0,
                  earlier,
                  shown.of,
                );
              }
            },
            "cockpit set-up read again, not shown",
          );
        })
        .catch((e) => {
          // A set-up that failed says so in its state already, see
          // CockpitSetup.attempt; one shown that failed is set up.
          console.error(
            "[SkyDemonConnect] cockpit not set up, or not shown: " +
              errorText(e),
          );
        })
        .then(done);
    }

    /**
     * Shows what the app's own cockpit set-up did again, once the newest
     * route took its place on the page, see update, but changed nothing
     * the set-up set, see CockpitSetup.again, or is the one set up again:
     * the cockpit is set for it.
     */
    setUpAlready() {
      const was = this.setupWas;
      const ran = this.setup.ranRoute;
      const route = this.route;
      if (
        was &&
        was.of !== null &&
        ran &&
        route &&
        ran.id === route.id &&
        this.setup.done &&
        this.setupStatus.get() === ""
      ) {
        this.showSetup(
          was.summary,
          was.lines,
          route.id,
          was.warn,
          was.earlier,
          was.of,
        );
      }
    }

    /**
     * Tells what the app's own arrival presets for the route of ID
     * routeId, trying, came to, if anything, in the flight they were for,
     * see CockpitSetup.arrive: as an EFB notification, a warning where
     * the aircraft didn't take all, and as a line of what the set-up did,
     * amber then: last among its lines where the page shows them, else on
     * its own, also once a newer route, e.g. saved again in flight, took
     * the set-up's lines away.
     * @param {Promise<ArrivalTold | null>} trying
     * @param {string} routeId
     */
    sayArrival(trying, routeId) {
      const flight = this.flight;
      return trying
        .then((told) => {
          if (!told || this.flight !== flight) {
            return;
          }
          this.arrivalSaid = told.line;
          this.notify(told.line, told.ok ? "info" : "warning");
          if (this.setUpSaid() === "") {
            this.setupLanding = this.setup.landing;
            this.showSetup(told.line, [], routeId, !told.ok);
            return;
          }
          // Also after a route plugin's, which gave this route up.
          this.showSetup(
            this.setupStatus.get(),
            withArrival(this.setupLines.get(), told.line),
            this.setupShownFor,
            this.setupWarn || !told.ok,
            this.setupEarlier,
            this.setupWas ? this.setupWas.of : null,
            this.setupByPlugin,
          );
        })
        .catch((e) => {
          // A fault of the page's: logged, not left unhandled.
          console.error(
            "[SkyDemonConnect] arrival presets not shown: " + errorText(e),
          );
        });
    }

    /**
     * Tells what the app's own next frequency on COM1's or NAV1's standby,
     * trying, came to, if anything, in the flight it was for, see tick, as
     * an EFB notification, a warning where the aircraft didn't take it.
     * @param {Promise<ArrivalTold | null>} trying
     */
    sayNextCall(trying) {
      const flight = this.flight;
      return trying.then((told) => {
        if (told && this.flight === flight) {
          this.notify(told.line, told.ok ? "info" : "warning");
        }
      });
    }

    /**
     * Looks for the app's own heading bug at takeoff, see HeadingBug.look, and
     * then for NAV1's course, see CourseFollow.look, and tells what either came
     * to, if anything, in the flight it was for: as an EFB notification, a
     * warning where the aircraft didn't take it, and, until a set-up sets it
     * anew, with what the set-up did, see bugSaid and courseSaid.
     */
    sayHeadingBug() {
      const { course, flight } = this;
      const { bug } = this.setup;
      const trying = [bug.look(), course.look()];
      // One a set-up set since is that one's to tell.
      const lines = () => {
        if (!this.avionics) {
          this.bugSaid.set(bug.line);
          this.courseSaid.set(course.line);
        }
      };
      lines();
      return Promise.all(
        trying.map(async (of) => {
          const told = await of;
          if (told && this.flight === flight) {
            lines();
            this.notify(told.line, told.ok ? "info" : "warning");
          }
        }),
      );
    }

    /**
     * Tells alike what a route plugin did of it, line, "" for nothing, as
     * SkyDemonConnect hands it on, of the avionics named avionics: notified
     * once as it changes.
     * @param {string} line
     * @param {string} avionics
     */
    notifyHeadingBug(line, avionics) {
      if (line === this.bugSaid.get()) {
        return;
      }
      this.bugSaid.set(line);
      if (line) {
        this.notify(
          "The " + avionics + ": " + line,
          NOT_TAKEN.test(line) ? "warning" : "info",
        );
      }
    }

    /**
     * Tells, as an EFB notification, the line of the arrival presets in
     * text, what a route plugin's set-up did or does as SkyDemonConnect
     * hands it on, see CockpitSetup.arrive, of the avionics named
     * avionics: once a line, see arrivalSaid, a warning where the aircraft
     * didn't take all of it.
     * @param {string} text
     * @param {string} avionics
     */
    notifyArrival(text, avionics) {
      const line = text.split("\n").find((l) => l.startsWith(ARRIVAL_HEAD));
      if (!line || line === this.arrivalSaid) {
        return;
      }
      this.arrivalSaid = line;
      this.notify(
        "The " + avionics + ": " + line,
        // As the set-up counts it: one changed meanwhile is no warning.
        / not taken /.test(line) ? "warning" : "info",
      );
    }

    /**
     * Loads route's fuel and payload by itself as it comes, the newest,
     * saved again in SkyDemon with others than those loaded in this
     * flight, by the cockpit set-up, Load or a load again before, see
     * Loader.putIn, or after a set-up that didn't load them: only on the
     * ground at the route's start before the aircraft has flown, or in a
     * turnaround, see CockpitSetup.flown, the set-up on, the engines off
     * and the parking brake set, and where the pilot changed none of them
     * since the app last set up or loaded them, as its record tells, see
     * CockpitSetup.loads and loadsPlan.
     * Once per route and set of loads; not while the set-up waits or runs, see
     * setupPending, nor while a load is in flight, which it tries again
     * after, nor before the set-up of a route has run in this flight,
     * which loads them itself then, or since the landing, see
     * CockpitSetup.flown, e.g. for one it leaves alone, see
     * CockpitSetup.flewFrom, but where the app's Load put them in since,
     * nor once it ran for this route. Why not, the line of the fuel and
     * payload says, see notLoadedText, and what it did goes to the log,
     * see loadReport.
     * @param {ServerRoute} route
     */
    resync(route) {
      const key = resyncKey(route);
      const put = this.loader.putIn;
      const s = this.setup;
      if (
        key === this.resyncFor ||
        !s.loads ||
        !(s.routeRan() || this.loader.putSince()) ||
        s.startedOver(this.tracker.blocks) ||
        s.inFlight() ||
        this.setupPending(route) ||
        (route.loads || []).length === 0
      ) {
        return;
      }
      this.resyncFor = key;
      this.resyncWhy = "";
      if (put && put.key === loadsKey(route)) {
        return;
      }
      /** @type {string} */
      let why;
      /** @type {string[]} */
      const skipped = [];
      /** @type {ReturnType<typeof loadPlan> | null} */
      let plan = null;
      if (!this.setupSwitch.on.get()) {
        why = "the cockpit set-up is off";
      } else if (!s.loadsOn) {
        why = LOADS_OFF_WHY;
      } else if (this.setupFlew() !== false || !atStart(route)) {
        why = "the aircraft isn't parked at the route's start";
      } else {
        s.lookLoads();
        plan = loadsPlan(
          { route, departure: null, fixes: [] },
          s.loads,
          skipped,
          s.keepsFuel(),
        );
        this.resyncWhy =
          skipped.find((l) => l.startsWith("Fuel not loaded: ")) || "";
        why = skipped
          .filter((l) => l.startsWith(LOADS_NOT_TEXT))
          .map((l) => l.slice(LOADS_NOT_TEXT.length))
          .join("; ");
      }
      if (plan && plan.kept && plan.stations.length === 0) {
        // The fuel alone, which stays: nothing to load.
        this.resyncWhy = "SkyDemon's fuel changed: not loaded, " + KEPT_WHY;
        this.loadReport = this.resyncWhy;
        console.log("[SkyDemonConnect] " + this.resyncWhy);
        return;
      }
      if (!plan) {
        if (why) {
          this.resyncWhy =
            "SkyDemon's fuel and payload changed: not loaded again, " + why;
          this.loadReport = this.resyncWhy;
          console.log("[SkyDemonConnect] " + this.resyncWhy);
        }
        return;
      }
      const flight = this.flight;
      this.loader
        .loadAgain(route, plan, flight)
        .then((text) => {
          if (text && this.flight === flight) {
            this.loadReport = text;
            this.refreshPage();
          }
        })
        .catch((e) => {
          // A fault of the page's: logged, not left unhandled.
          console.error(
            "[SkyDemonConnect] fuel and payload loaded again, not shown: " +
              errorText(e),
          );
        });
    }

    /**
     * Turns the cockpit set-up on or off, as the page's switch does: see
     * CockpitSwitch.
     */
    toggleSetup() {
      return this.setupSwitch.toggle();
    }

    /** Turns the fuel and payload in the cockpit set-up on or off alike. */
    toggleLoads() {
      return this.loadsSwitch.toggle();
    }

    /** Turns the fuel at a stop on or off alike: see CockpitSetup.keepsFuel. */
    toggleRefuel() {
      return this.refuelSwitch.toggle();
    }

    /** Turns the next frequency on COM1's standby on or off alike. */
    toggleNext() {
      return this.nextSwitch.toggle();
    }

    /** Turns the heading bug and course on or off alike, see HeadingBug. */
    toggleBug() {
      return this.bugSwitch.toggle();
    }

    /**
     * Drops what Load said, once a turnaround, see CockpitSetup.flown,
     * where that was before the last takeoff: the next flight's fuel and
     * payload are yet to be loaded.
     */
    dropLoadSaid() {
      const turn = this.setup.turnedAt;
      if (this.loadTurn !== turn) {
        this.loadTurn = turn;
        if (this.loader.saidLeg !== this.loader.legs()) {
          this.sayLoad("", "");
        }
      }
    }

    /**
     * Checks the fuel and payload the aircraft holds against the newest
     * route's, as the page shows them, once a flight, at its start as an
     * engine runs with the cockpit set, see ready, or, before that, as the
     * aircraft taxies out from there, see rolls, before it has flown,
     * and once again for the next route after each turnaround, see
     * CockpitSetup.flown, not as it taxies in: where they clearly differ,
     * see taxiCheck, the page says so and a notification warns, else where
     * its balance as planned is outside, see balanceWarned. Whether or not
     * the cockpit set-up is on. Not before a route was shown in this
     * flight, see startFlight: the flight before's, still kept, may be of
     * another aircraft. A route that is no route for this flight, see
     * countRoute, starts elsewhere: never at its start here, before it
     * counts again. Not while a load is in flight, whose end it waits for.
     * Once checked, what the page says follows, see recheckTaxi, and,
     * checked at the stand, it is checked once more as the aircraft taxies
     * out: notified only of what no notification told yet, see sayTaxi.
     */
    checkTaxi() {
      const flew = this.setupFlew();
      // Started over after a landing: what the leg before's check said
      // goes with it.
      if (this.begins.checked !== this.setup.landing) {
        this.begins.checked = this.setup.landing;
        this.taxiChecked = false;
        this.sayTaxi("");
      }
      const rolls = this.rolls();
      const again = this.taxiChecked;
      const d = this.details.get();
      if (
        (again && (this.begins.rolled || !rolls)) ||
        this.away ||
        this.shown === null ||
        !d ||
        !this.route ||
        d.route.id !== this.route.id ||
        flew !== false ||
        !(rolls || (this.ready() && this.begins.set)) ||
        groundSpeedKt() >= TAXI_KT ||
        !nearStart(d.route) ||
        this.setup.inFlight()
      ) {
        if (again) {
          this.recheckTaxi(flew);
        }
        return;
      }
      this.taxiChecked = true;
      this.begins.rolled = rolls;
      this.taxiOf = this.taxiNow(d);
      const text = this.taxiText(d);
      if (text === null) {
        return;
      }
      if (text === "" && !(again && this.taxiStatus.get() === "")) {
        console.log(
          "[SkyDemonConnect] " +
            (rolls ? "taxiing out" : "engine running") +
            (this.setup.keepsFuel()
              ? ": payload as planned, and the fuel kept is enough"
              : ": fuel and payload as planned"),
        );
      }
      this.sayTaxi(text, true);
    }

    /**
     * Has the page say text, what the check before takeoff found, see
     * checkTaxi, "" for nothing; with warn, a notification too, where one of
     * those before didn't tell it, see taxiKinds, or it went since.
     * @param {string} text
     * @param {boolean} [warn]
     */
    sayTaxi(text, warn) {
      this.taxiStatus.set(text);
      const kinds = taxiKinds(text);
      const told = this.begins.told.filter((k) => kinds.includes(k));
      this.begins.told = warn ? kinds : told;
      if (warn && told.length < kinds.length) {
        this.notify(
          "Before takeoff: " + text[0].toLowerCase() + text.slice(1),
          "warning",
        );
      }
    }

    /**
     * Whether the aircraft leaves the stand: it taxies faster than
     * TAXI_OUT_KT, or hovers, as a helicopter lifted off, see
     * Blocks.lifted.
     */
    rolls() {
      return onGround()
        ? groundSpeedKt() > TAXI_OUT_KT
        : !!this.tracker.blocks.lifted;
    }

    /**
     * Checks the fuel and payload again, once checked as the aircraft
     * taxied out, see checkTaxi, after a load ended, also one only partly
     * taken, or as the route shown came with others, e.g. saved again in
     * SkyDemon with what the aircraft holds: what the page says is set
     * anew or goes, without another notification. Not by itself else, as
     * the fuel burns. Once the aircraft has flown, as flew tells, it
     * goes: there is no loading any more.
     * @param {SetupFlew} flew
     */
    recheckTaxi(flew) {
      if (flew !== false) {
        this.sayTaxi("");
        return;
      }
      const d = this.details.get();
      if (
        this.away ||
        this.shown === null ||
        !d ||
        !this.route ||
        d.route.id !== this.route.id ||
        this.setup.inFlight()
      ) {
        return;
      }
      const now = this.taxiNow(d);
      if (this.taxiOf === now) {
        return;
      }
      this.taxiOf = now;
      // Another route, of another start: the line was of the one before.
      const text =
        this.counts(d.route) && nearStart(d.route) ? this.taxiText(d) : "";
      if (text === null || text === this.taxiStatus.get()) {
        return;
      }
      this.sayTaxi(text);
      console.log(
        "[SkyDemonConnect] checked again before takeoff: " +
          (text || "nothing differs any more"),
      );
    }

    /**
     * What a check of the fuel and payload as the aircraft taxies out is
     * of, see recheckTaxi, as one text: how many loads of the app's own
     * ended, the start and the loads of route, not its other changes as
     * it is saved again, what a route plugin's cockpit set-up last loaded,
     * see pluginLoads, what there is to say of its balance, and whether the
     * fuel aboard is kept, see CockpitSetup.keepsFuel, of the details d.
     * @param {RouteDetails} d
     */
    taxiNow(d) {
      const { route } = d;
      const start = route.points[0];
      return JSON.stringify([
        this.setup.loadsRun + this.loader.runs,
        start ? [start.lat, start.lon] : null,
        loadsKey(route),
        this.pluginLoads,
        this.balanceWarned(d),
        this.setup.keepsFuel(),
      ]);
    }

    /**
     * What there is to say of the balance planned before the takeoff, "" for
     * nothing, also where the aircraft can't hold all that is planned, or
     * holds more, see loadsWhole: its balance is another then.
     * @param {RouteDetails} d
     */
    balanceWarned(d) {
      return loadsWhole(d.plan) ? this.balances.warning(d.route) : "";
    }

    /**
     * What the page says of the fuel and payload as the aircraft taxies
     * out, of the details d, see taxiCheck, or, where they are as planned, of
     * the balance planned, see balanceWarned: "" for nothing, null where the check
     * failed, which is logged.
     * @param {RouteDetails} d
     * @returns {string | null}
     */
    taxiText(d) {
      try {
        const found = taxiCheck(d.route, d.plan, (held, planned) =>
          this.setup.keepsFuel() ? keptFuelText(d, held, planned) : null,
        );
        return found.length === 0 ? this.balanceWarned(d) : found.join("; ");
      } catch (e) {
        console.error(
          "[SkyDemonConnect] fuel and payload not checked: " + errorText(e),
        );
        return null;
      }
    }

    /** Opens VATSIM's flight plan form for the newest route: see FileOpener. */
    fileOnVatsim() {
      return this.files.fileOnVatsim();
    }

    /** Opens SimBrief's dispatch page for the newest route: see FileOpener. */
    planInSimBrief() {
      return this.files.planInSimBrief();
    }

    /** Opens the newest route in Navigraph Charts: see FileOpener. */
    openInCharts() {
      return this.files.openInCharts();
    }

    /**
     * Picks the route of the file numbered number for VATSIM's form,
     * SimBrief's page, Navigraph Charts and useFileRoute: see FileOpener.pick.
     */
    pickFileRoute(number) {
      this.files.pick(number);
    }

    /**
     * Has SkyDemonConnect hand out the route picked in place of the one it
     * does: see FileOpener.use.
     */
    useFileRoute() {
      return this.files.use();
    }

    /**
     * Makes a SkyDemon aircraft of the sim's on the PC: see
     * AircraftCreator.
     */
    createAircraft() {
      return this.creator.create();
    }

    /**
     * Imports the latest SimBrief plan into SkyDemon's routes on the PC:
     * see SimBriefImporter.
     */
    importSimBrief() {
      return this.importer.import();
    }

    /**
     * Answers the question of the SimBrief import, replace the pilot's
     * changes with SimBrief's plan or keep them: see SimBriefImporter.
     * @param {boolean} replace
     */
    answerSimBrief(replace) {
      return this.importer.answer(replace);
    }

    /** Opens the plan imported in SkyDemon on the PC: see SimBriefImporter. */
    openInSkyDemon() {
      return this.importer.open();
    }

    /**
     * Loads the fuel and payload the page shows, of the newest route, as
     * Load does: see showCanLoad and Loader.
     */
    loadNewest() {
      const d = this.details.get();
      const route =
        d && this.route && resyncKey(d.route) === resyncKey(this.route)
          ? d.route
          : null;
      return this.loader.loadNewest(route, this.flight);
    }

    /** Says what loading did: see Loader.say. */
    sayLoad(text, mark, weigh) {
      this.loader.say(text, mark, weigh);
    }

    /** Shows what the aircraft weighs now: see Loader.weigh. */
    weigh() {
      this.loader.weigh();
    }

    /** Says what happened to the newest route. */
    say(text) {
      this.said = text;
      this.status.set(text);
    }

    /**
     * Shows a notification, permanent with a title, and returns it: null
     * without the EFB's notifications.
     */
    notify(text, style, title) {
      console[style === "error" || style === "warning" ? "error" : "log"](
        "[SkyDemonConnect] " + text,
      );
      if (!this.notifications) {
        return null;
      }

      const n = {
        uuid: uuid(),
        type: title ? "permanent" : "temporary",
        createdAt: new Date(),
        delayMs: NOTIFY_MS,
        description: text,
        style,
        icon: BASE_URL + "/icon.svg",
        hide: sdk.Subject.create(false),
      };
      if (title) {
        n.title = title;
        n.viewed = sdk.Subject.create(false);
      }

      try {
        this.notifications.addNotification(n);
      } catch (e) {
        console.error("[SkyDemonConnect] notification: " + errorText(e));
        return null;
      }
      return n;
    }

    /**
     * Takes back the notification of a route no longer to be sent, or not
     * yet: one still waiting is notified again, see offerAgain, where it
     * was shown.
     */
    withdraw() {
      const n = this.offered;
      if (n && this.waiting) {
        this.waiting.notify = true;
      }
      this.offered = null;
      this.offering = null;
      // Without the withdrawal, e.g. after an update of the EFB, it
      // stays, as said once as the app starts.
      if (
        n &&
        this.notifications &&
        typeof this.notifications.deletePermanentNotification === "function"
      ) {
        try {
          this.notifications.deletePermanentNotification(n);
        } catch (e) {
          console.error("[SkyDemonConnect] notification: " + errorText(e));
        }
      }
    }
  }
