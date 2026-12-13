  /**
   * Follows the fuel on board for the avionics' fuel totalizer, see
   * Avionics' totalizer, at each look, every POLL_MS, see look: theirs
   * takes each drop of the fuel for fuel used, a load's too, and the
   * G3000's and the G3X Touch's start at none. On the ground with every
   * engine off, a change of more than FUEL_TOLERANCE_GAL since the fuel
   * it last held sets it again once the fuel is the same, within
   * TINY_GAL, at two looks in a row: the EFB app's Load, or a load
   * again, the sim's fuel menu, a fuel truck, or the EFB app's set-up
   * where the route plugin sets up none, e.g. a G3X Touch with an
   * external navigator. So does a totalizer at none, as the G3000's and
   * the G3X Touch's start or the G3000's after a power-on of its
   * avionics, see listen, once, also in the air or with an engine
   * running, e.g. at a start on the runway. Else never in the air or
   * with an engine running, where the totalizer counts the burn: the
   * fuel it holds follows it then, as it does a burn with the engines
   * off as slow as an APU's, see LOADS_BURN_GAL_MIN; a flight started
   * anew so keeps the figures of the one before until the next change
   * on the ground. Nor while a set-up of the route plugin runs, which
   * sets it itself: what that sets is what it holds, see took, so it
   * isn't set twice. Each set is logged once.
   */
  class FuelWatch {
    /**
     * @param {string} name the avionics', e.g. "G1000"
     * @param {Avionics["totalizer"]} part their totalizer
     * @param {() => any} bus their event bus, null without
     */
    constructor(name, part, bus) {
      this.name = name;
      this.part = part;
      this.bus = bus;
      // held: the fuel the totalizer holds as followed, in gallons, null
      // where it holds none, unset saying why, else "": the G1000's
      // starts at the fuel on board, taken at the first look. pending:
      // the fuel of a change at the look before, null without; at: the
      // sim time of the look before; off: the avionics' power is off, as
      // their power topic last said; anyway: the totalizer holds none,
      // as it started or the power came on since the last set, see
      // listen, so it is set once also in the air or with an engine
      // running, where no burn it counted is left to keep, e.g. at a
      // start on the runway or in the air; heard:
      // their bus whose power topic is listened to, null before.
      /** @type {number | null} */
      this.held = null;
      this.unset = part.none ? ", as it starts at none" : "";
      /** @type {number | null} */
      this.pending = null;
      this.at = NaN;
      this.off = false;
      this.anyway = !!part.none;
      this.heard = null;
    }

    /**
     * The avionics' fuel totalizer by their bus, see FuelTotalizer, null
     * without one: its set is taken as the fuel it holds, see took.
     * @returns {FuelTotalizer | null}
     */
    totalizer() {
      const bus = this.bus();
      if (!bus || typeof bus.pub !== "function") {
        return null;
      }
      const part = this.part;
      return {
        name: this.name,
        gallons: part.gallons,
        what: part.what,
        set: (gallons) => {
          try {
            return part.set(bus, gallons);
          } finally {
            // Also where it failed, which is said once.
            this.took(gallons);
          }
        },
      };
    }

    /**
     * Takes gallons as the fuel the totalizer holds, as just set.
     * @param {number} gallons
     */
    took(gallons) {
      this.held = gallons;
      this.pending = null;
      this.anyway = false;
    }

    /**
     * Listens to the avionics' power topic, if any, on bus, once: each
     * power-on sets the totalizer back to none, see FuelWatch, as the
     * G3000's MFD does, so it is set again, once, also in the air or
     * with an engine running, as no burn it counted is left to keep:
     * the fuel on board is the best it can hold then. While off, none
     * is set, as the power-on to come sets it back.
     */
    listen(bus) {
      const topic = this.part.power;
      if (
        !topic ||
        this.heard === bus ||
        typeof bus.getSubscriber !== "function"
      ) {
        return;
      }
      this.heard = bus;
      bus
        .getSubscriber()
        .on(topic)
        .handle((e) => {
          const on = !!e && e.current === true;
          if (on && this.off) {
            this.held = null;
            this.unset = ", as the avionics' power came on";
            this.pending = null;
            this.anyway = true;
          }
          this.off = !on;
        });
    }

    /**
     * Looks at the fuel on board, see FuelWatch, and sets the totalizer
     * where it changed and settled; not where hold, a set-up of the route
     * plugin runs, which sets it itself. Returns the line of its set, in
     * unit, the unit the route set up shows fuel in, see shownUnit, by
     * the aircraft's fuel weight, else in gallons, as the set-up's line
     * of it, e.g. "G1000 fuel totalizer set to 40.0 gal: the fuel on
     * board changed on the ground", or why it failed, logged, and kept
     * for SkyDemonConnect's log, see keepNotes; "" for none.
     * @param {boolean} hold
     * @param {string} [unit]
     */
    look(hold, unit) {
      const t = this.totalizer();
      if (!t) {
        return "";
      }
      this.listen(this.bus());
      const now = t.gallons();
      const at = simTime();
      const was = this.at;
      this.at = at;
      const grounded = onGround() && enginesOff();
      if (!grounded && !this.anyway) {
        // Burnt, which the totalizer counts.
        this.took(now);
        return "";
      }
      if (hold || this.off) {
        this.pending = null;
        return "";
      }
      if (this.held === null && !this.unset) {
        this.held = now;
        return "";
      }
      // As slow as an APU's burn since the look before: burnt too.
      const minutes =
        Number.isFinite(at) && Number.isFinite(was)
          ? Math.max(0, at - was) / 60
          : 0;
      const burnt = LOADS_BURN_GAL_MIN * minutes;
      if (this.held !== null && now < this.held) {
        this.held -= Math.min(this.held - now, burnt);
      }
      if (
        this.held !== null &&
        Math.abs(now - this.held) <= FUEL_TOLERANCE_GAL
      ) {
        this.pending = null;
        return "";
      }
      // Not yet settled while it moves by more than TINY_GAL a look, or
      // drops faster than an APU burns, e.g. as the tanks fill one after
      // the other, or a fuel truck slowly: set once it stops. After a
      // power-on in the air or with an engine running, any drop is
      // the engines' burn.
      const moved = this.pending === null ? NaN : now - this.pending;
      const drop = grounded ? Math.max(TINY_GAL, burnt) : Infinity;
      if (!(moved <= TINY_GAL && moved >= -drop)) {
        this.pending = now;
        return "";
      }
      const why =
        t.what + (this.held === null ? this.unset : " changed on the ground");
      let line;
      let bad = false;
      try {
        line =
          t.name +
          " " +
          t.set(now) +
          " set to " +
          fuelText(
            now,
            unit || "USG",
            SimVar.GetSimVarValue("FUEL WEIGHT PER GALLON", "pounds"),
            true,
          ) +
          ": " +
          why;
      } catch (e) {
        line = t.name + " fuel totalizer not set: " + errorText(e);
        bad = true;
      }
      console[bad ? "error" : "log"]("[SkyDemonConnect] " + line);
      keepNotes([line], false);
      return line;
    }
  }

  /**
   * done, what a set-up of the route plugin did, as setupDoneText has it,
   * with line, of the fuel watch's set, see FuelWatch.look, in place of
   * its line of the fuel totalizer of the avionics of name, else after
   * its lines: what the EFB app's page shows of it. done as it is where
   * either is "", or where it wouldn't fit in SETUP_DONE_MAX characters.
   * @param {string} done
   * @param {string} line
   * @param {string} name
   */
  function withFuelLine(done, line, name) {
    if (!done || !line) {
      return done;
    }
    const lines = done.split("\n");
    const i = lines.findIndex(
      (l, n) => n > 0 && l.startsWith(name + " fuel totalizer"),
    );
    if (i > 0) {
      lines[i] = line;
    } else {
      lines.push(line);
    }
    const text = lines.join("\n");
    return text.length <= SETUP_DONE_MAX ? text : done;
  }
