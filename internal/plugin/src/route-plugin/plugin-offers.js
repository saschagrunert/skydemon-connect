    /**
     * Asks for the route once, in a flight, and returns when to ask again.
     * An answer that comes once the flight was left is none of the next.
     */
    async pollOnce() {
      if (!inFlight()) {
        return POLL_MS;
      }
      const flight = this.flight;
      // Also while SkyDemonConnect doesn't answer: a route waiting for its
      // start isn't loaded once it answers again after a landing there.
      this.seen = flightSeen(this.seen);
      const asked = await askServer(this.pollUrl());
      if (!asked.resp) {
        this.down(asked.e, asked.text);
        // One failed request, e.g. as the instrument stalled, doesn't
        // ask less often: the EFB app would take the plugin as gone, see
        // routeserver.G1000Fresh.
        return this.failures >= DOWN_POLLS ? RETRY_MS : POLL_MS;
      }
      const resp = asked.resp;
      this.up();

      const updated = updatedText(resp, "plugin");
      if (updated && !this.warned) {
        this.warned = true;
        message(updated, true, true);
      }

      // 404: no route saved yet, or why there is none. One that can't be
      // read is said once, as the EFB app says it, until one can; not
      // while SkyDemonConnect says it was updated, which tells why: that
      // is said once, and this not at all then.
      let answer;
      try {
        answer = routeOf(resp, asked.body);
      } catch (e) {
        console.error("[SkyDemonConnect] unreadable route: " + errorText(e));
        if (!this.unreadable && !updated) {
          message("SkyDemonConnect's route can't be read", true, true);
        }
        this.unreadable = true;
        return POLL_MS;
      }
      this.unreadable = false;
      if (this.flight !== flight || !inFlight()) {
        return POLL_MS;
      }
      this.because(answer.reason);
      const route = answer.route;
      if (route) {
        this.keptNames(route);
      }
      const first = this.first;
      this.first = false;
      if (route) {
        try {
          if (this.isNew(route)) {
            this.lastId = route.id;
            await this.offer(route, first);
          } else {
            await this.recheck(route);
          }
        } catch (e) {
          this.pending = null;
          this.notOffered(route, e);
        }
      }
      return POLL_MS;
    }

    /**
     * Says that route wasn't offered, as the avionics or MSFS failed with
     * e, not SkyDemonConnect, and asks for it again: see failed.
     */
    notOffered(route, e) {
      this.failed(
        route,
        this.nameOf(route) +
          " not offered (" +
          pilotText(e, this.avionics.name + " error", "MSFS didn't answer") +
          ")",
      );
    }

    /**
     * What pollOnce asks: this.url, with the route whose load failed for
     * good, see failed, until it is saved anew or a newer one comes, so
     * that SkyDemonConnect lets the EFB app send that one meanwhile. Not
     * one only not offered, e.g. saved before the flight, nor one with
     * too many points.
     */
    pollUrl() {
      const failed = this.failedSave;
      return failed && failed.loadFailed
        ? this.url + "&failed=" + encodeURIComponent(failed.id)
        : this.url;
    }

    /**
     * Says once why SkyDemonConnect has no route, if it says, until it
     * has one or says another reason.
     */
    because(reason) {
      if (reason && reason !== this.reason) {
        message(reason, true);
      }
      this.reason = reason;
    }

    /**
     * Notes a request SkyDemonConnect didn't answer, or answered with an
     * error, e: logged at the first, on the MFD as text from DOWN_POLLS in
     * a row on, once until it answers again or the text is another, e.g.
     * another program answering where none did.
     */
    down(e, text) {
      this.failures++;
      if (this.failures === 1) {
        console.log(
          "[SkyDemonConnect] no route from " + this.url + ": " + errorText(e),
        );
      }
      if (this.failures >= DOWN_POLLS && text !== this.toldDown) {
        this.toldDown = text;
        message(text, true, true);
      }
    }

    /** Notes that SkyDemonConnect answered, and says so if it was down. */
    up() {
      if (this.failures > 0) {
        console.log("[SkyDemonConnect] connected");
      }
      if (this.toldDown) {
        message(BACK_TEXT, false, true);
      }
      this.failures = 0;
      this.toldDown = "";
    }

    /**
     * Whether route is one to offer: another than the one last loaded or
     * asked about, or one that failed again, saved anew since.
     */
    isNew(route) {
      const failed = this.failedSave;
      if (route.id !== this.lastId) {
        this.failedSave = null;
        return true;
      }
      if (
        failed &&
        failed.id === route.id &&
        failed.savedAt !== saveOf(route).savedAt
      ) {
        this.failedSave = null;
        return true;
      }
      return false;
    }

    /**
     * Loads a new route near its start on the ground, unless the flight
     * plan is another's, see foreignPlan. Elsewhere it asks first, unless
     * the route was saved before the flight: see savedBefore. Without the
     * aircraft's position yet, it waits for it; until the aircraft has
     * flown, one saved before the flight waits for it at its start, as
     * the position the sim had at first may be one from before the
     * flight: see recheck.
     */
    async offer(route, first) {
      const flight = this.flight;
      this.waiting = null;

      // LOAD was chosen for it before its load failed.
      const confirmed = this.confirmed === saveOf(route).key;
      this.confirmed = null;
      if (confirmed) {
        this.pending = null;
        this.load(route);
        return;
      }

      if (!positionKnown()) {
        // E.g. as the flight is still being placed.
        this.decided(route, "not offered yet, no position");
        this.waiting = { first, forStart: false };
        return;
      }

      if (atStart(route)) {
        this.decided(route, "loaded by itself, at its start");
        this.loadAtStart(route);
        return;
      }

      // By its airports' name if found in time, else its file's: see
      // NAME_MS. Found later, it is the route's name from then on.
      await within(this.lookUpName(route), NAME_MS).catch(() => {});
      // Not once the flight was left meanwhile.
      if (this.flight !== flight) {
        return;
      }
      const name = this.nameOf(route);
      if (savedBefore(route, this.startedAt, first)) {
        // Saved again, even unchanged, it is offered: see isNew.
        this.failedSave = saveOf(route);
        // A retry of a load at the start, the aircraft gone from it since:
        // said, as the MFD said it tries again, after "not loaded".
        if (this.retried === saveOf(route).key) {
          message(
            name + ": you left its start, save it again in SkyDemon",
            true,
          );
          return;
        }
        // Saved before this flight: likely one for another day.
        this.decided(route, "saved before the flight, not offered");
        this.waiting = { first, forStart: true };
        message(
          name +
            " starts " +
            Math.round(distanceFromStart(route) / METERS_PER_NM) +
            " NM away: save it again in SkyDemon",
        );
        return;
      }

      this.decided(route, "asked about");
      this.ask(route);
    }

    /** Loads route by itself, the aircraft at its start. */
    loadAtStart(route) {
      // A dialog still open for an older route then loads nothing. Not
      // waited for: the G1000 keeps asking meanwhile, which tells the EFB
      // app that it loads the routes.
      this.pending = null;
      this.load(route, true);
    }

    /**
     * Takes the route last offered again, with each answer that still
     * has it, while it waits, see offer: offered once the sim has the
     * aircraft's position; one saved before the flight, whose distance
     * the MFD said once, loaded by itself once the aircraft is on the
     * ground at its start, unless it has flown since, which ends the
     * wait.
     */
    async recheck(route) {
      const w = this.waiting;
      if (!w || !positionKnown()) {
        return;
      }
      if (!w.forStart) {
        await this.offer(route, w.first);
      } else if (this.seen.flew) {
        // It would load as the aircraft lands at its start.
        this.waiting = null;
        this.decided(
          route,
          "not loaded by itself at its start, as flown since",
        );
      } else if (atStart(route)) {
        this.waiting = null;
        this.decided(route, "loaded by itself, at its start now");
        // As loaded at its start at first: saved again unchanged, it
        // isn't loaded again.
        this.failedSave = null;
        this.loadAtStart(route);
      }
    }

    /** Logs what was decided for route, with where the aircraft is. */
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

    /** Asks whether to load route, which replaces the active flight plan. */
    ask(route) {
      // Each route asks anew, also with a dialog open: it then names the
      // newest, and the G1000 may have taken the dialog for a question
      // of its own meanwhile, which drops our handlers. Only the latest
      // dialog's answer counts.
      this.pending = route;
      const seq = ++this.asked;
      if (this.avionics.ask) {
        this.askIn(route, seq);
        return;
      }

      const views = this.binder.viewService;
      if (!views) {
        this.pending = null;
        message(this.nameOf(route) + " not loaded (no dialog)", true);
        return;
      }

      const dialog = views.open("MessageDialog", true).setInput({
        inputString:
          "Load the SkyDemon route " +
          escapeHtml(this.nameOf(route)) +
          "?<br>It replaces the active flight plan.",
        hasRejectButton: true,
        confirmButtonText: "LOAD",
        rejectButtonText: "KEEP",
      });
      // The G1000 has one MessageDialog for all its questions: the handlers
      // go with the first answer, or when it is closed with CLR, which
      // answers nothing, so that they never answer another question. Its
      // open and setInput drop them too, for a dialog opened anew.
      const onClose = dialog.onClose;
      // Closing may come before the answer: the answer still counts.
      const closed = () => setTimeout(done, 0);
      let answered = false;
      // The subscriptions end the handlers: v2's SubEvent has no off.
      let acceptSub = null;
      let closeSub = null;
      const done = () => {
        if (answered) {
          return;
        }
        answered = true;
        for (const sub of [acceptSub, closeSub]) {
          if (sub && typeof sub.destroy === "function") {
            sub.destroy();
          }
        }
        if (this.asked === seq) {
          this.pending = null;
        }
      };
      const onAccept = (sender, accept) => {
        const latest = this.asked === seq ? this.pending : null;
        done();
        if (accept && latest) {
          this.load(latest);
        }
      };
      acceptSub = dialog.onAccept.on(onAccept);
      if (onClose && typeof onClose.on === "function") {
        closeSub = onClose.on(closed);
      } else {
        setTimeout(done, DIALOG_MS);
      }
    }

    /**
     * ask for the G3000 and the G3X Touch, as the dialog seq: their
     * dialog's request ends with an answer, also when it is closed, and
     * a newer question in it ends the one before, see dialogAsker. One
     * that fails to open throws, as the G1000's does; one whose request
     * fails later fails the route as pollOnce does, unless asked again
     * since: saved again, even unchanged, it is offered anew.
     */
    askIn(route, seq) {
      const answer = this.avionics.ask(
        "Load the SkyDemon route " +
          this.nameOf(route) +
          "?\nIt replaces the active flight plan.",
      );
      const done = () => {
        const latest = this.asked === seq ? this.pending : null;
        if (this.asked === seq) {
          this.pending = null;
        }
        return latest;
      };
      answer.then(
        (accept) => {
          const latest = done();
          if (accept && latest) {
            this.load(latest);
          }
        },
        (e) => {
          const latest = done();
          console.error("[SkyDemonConnect] no answer: " + errorText(e));
          if (latest) {
            this.notOffered(latest, e);
          }
        },
      );
    }
