    /**
     * Sends a new route near its start on the ground. Elsewhere it waits
     * for Send, and says so, also for a route saved before the flight:
     * see savedBefore.
     */
    offer(route, first) {
      this.withdraw();

      const fromStart = distanceFromStart(route);

      if (atStart(route)) {
        this.send(route, true);
        return;
      }

      if (savedBefore(route, this.startedAt, first)) {
        // Saved before the flight: likely one for another day.
        this.say(
          "Not sent: it starts " +
            Math.round(fromStart / METERS_PER_NM) +
            " NM away. Tap Send to avionics to send it anyway",
        );
        return;
      }

      this.say(
        "New route, not sent yet: tap Send to avionics to replace the flight plan",
      );
      // By its name once its airports are known, unless withdrawn by then.
      this.offering = route.id;
      return this.named(route).then((name) => {
        if (this.offering === route.id) {
          this.offering = null;
          this.offered = this.notify(
            "New SkyDemon route " +
              name +
              ": open SkyDemonConnect and tap Send to avionics to load it",
            "info",
            "SkyDemon route",
          );
        }
      });
    }

    /** Sends the newest route, as the page's Send button does. */
    sendNewest() {
      if (this.route && !this.avionics) {
        this.withdraw();
        // A send of the pilot's needs none by itself after it.
        this.resendId = null;
        this.send(this.route);
      }
    }

    /** Sends a route; auto: by itself, at its start. */
    send(route, auto) {
      const flight = this.flight;
      this.queue = this.queue.then(() => this.sendNow(route, !!auto, flight));
      return this.queue;
    }

    /** Sends route into flight, the flight it was sent in: see stillGoes. */
    async sendNow(route, auto, flight) {
      try {
        if (!sdk.FlightPlanRouteManager) {
          throw pilotError("this sim's EFB can't send routes");
        }
        // The pilot's send looks a failed lookup up again at once; one by
        // itself takes the one just done, which a resend follows, so as
        // not to start another.
        const { facs, idents, failed } = await this.facilitiesFor(
          route,
          !auto,
        ).catch((e) => {
          // E.g. no airport found while the sim still loads: sent by
          // itself once the lookup tried again is done, see resend.
          if (auto && this.flight === flight) {
            this.resendId = route.id;
          }
          throw e;
        });
        if (!this.stillGoes(route, auto, flight)) {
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
        this.resendId = auto && failed ? route.id : null;
        const newest = this.route && this.route.id === route.id;
        if (newest) {
          this.sent.set(true);
          // Positions for the navaids and waypoints not found: Send
          // again looks them up again.
          this.say(
            "Sent to the avionics at " +
              zuluNow() +
              (failed ? "; " + notFoundText(failed) + ", as positions" : ""),
          );
        }
        this.notify(
          routeNameOf(route, facs) + " sent to the avionics",
          "success",
        );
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
     * SkyDemonConnect's answer meanwhile, one by itself waits for it: see
     * resend. Logs why not.
     */
    stillGoes(route, auto, flight) {
      let why = "";
      if (this.flight !== flight) {
        why = "it was for the flight before";
      } else if (auto && !this.route) {
        this.resendId = route.id;
        return false;
      } else if (auto && this.route.id !== route.id) {
        why = "a newer route came";
      } else if (auto && this.avionics) {
        why = "the " + this.avionics + " loads the routes";
      } else if (auto && !atStart(route)) {
        why = "the aircraft left its start";
        // A resend of one sent with positions: the page still says so.
        if (this.sentId !== route.id) {
          this.say(
            "Not sent: you left its start. Tap Send to avionics to send it anyway",
          );
        }
      }
      if (why) {
        console.log("[SkyDemonConnect] " + route.name + " not sent: " + why);
        return false;
      }
      return true;
    }

    /** Opens VATSIM's flight plan form for the newest route: see FileOpener. */
    fileOnVatsim() {
      return this.files.fileOnVatsim();
    }

    /** Opens SimBrief's dispatch page for the newest route: see FileOpener. */
    planInSimBrief() {
      return this.files.planInSimBrief();
    }

    /**
     * Loads the fuel and payload the page shows, of the newest route, as
     * Load does: see showCanLoad and Loader.
     */
    loadNewest() {
      const d = this.details.get();
      const route =
        d && this.route && d.route.id === this.route.id ? d.route : null;
      return this.loader.loadNewest(route, this.flight);
    }

    /** Says what loading did: see Loader.say. */
    sayLoad(text, weigh) {
      this.loader.say(text, weigh);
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

    /** Takes back the notification of a route no longer to be sent. */
    withdraw() {
      const n = this.offered;
      this.offered = null;
      this.offering = null;
      if (n && this.notifications) {
        try {
          this.notifications.deletePermanentNotification(n);
        } catch (e) {
          console.error("[SkyDemonConnect] notification: " + errorText(e));
        }
      }
    }
  }
