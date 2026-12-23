  // ---- The tank in use ---------------------------------------------------

  // The tank in use is the one that falls alone for TANKS_S seconds of the
  // sim's time. It is time to change once it holds less than the other by
  // what the engine burns in CHANGE_TANKS_MIN minutes, as it did on average
  // in the air so far, while it ran: by its flow now, that would be next to
  // nothing with the throttle back, e.g. on the way down. The average counts
  // from the first minute on: a tank near empty at takeoff can't wait.
  const TANKS_S = 60;
  const CHANGE_TANKS_MIN = 30;
  // The DA40s that burn from one tank alone, which a pump fills from the
  // other, by their TITLE, UNCONFIRMED for every livery, as COWS_DA40_TITLE.
  const PUMPED_TITLE = /da[-_ ]?40[-_ ]?(ng|tdi)\b/i;
  // MSFS's fuel on each side, by which left and right are told, as its
  // modular fuel system only numbers the tanks. UNCONFIRMED in the sim:
  // that an aircraft with a fuel system of its own keeps them.
  const SIDES = ["FUEL LEFT QUANTITY", "FUEL RIGHT QUANTITY"];

  /**
   * The aircraft's tanks, see simTanks, the largest first, and whether the
   * first two are its main ones, to change between: exactly two alike, of
   * one engine, without a pump between them, see PUMPED_TITLE.
   */
  function mainTanks() {
    const tanks = simTanks()
      .reduce((all, group) => all.concat(group), [])
      .sort((a, b) => b.capacity - a.capacity);
    const [a, b, c] = tanks;
    const two =
      !!b &&
      !differ(a.capacity, b.capacity) &&
      (!c || differ(b.capacity, c.capacity)) &&
      simCount("NUMBER OF ENGINES", MAX_ENGINES) <= 1 &&
      !PUMPED_TITLE.test(simString("TITLE"));
    return { tanks, two };
  }

  /**
   * Tells the pilot of an aircraft that burns from one of its two main
   * tanks at a time to change them, by what is really in them, on the page
   * and once as a notification: see look and mainTanks. Nothing on the
   * ground, with unlimited fuel, while both fall or another tank does, nor
   * where MSFS doesn't tell which side falls, or has all fuel on one.
   */
  class TankWatch {
    /** @param {(text: string, style: string) => unknown} notify */
    constructor(notify) {
      this.notify = notify;
      this.startOver(0);
    }

    /** For the flight of number flight, the app's. */
    startOver(flight) {
      this.flight = flight;
      // at is the sim's time of the last look, burning how many seconds the
      // engine burnt fuel in the air, and burnt the gallons it did.
      /** @type {number} */
      this.at = NaN;
      /** @type {number} */
      this.burning = 0;
      /** @type {number} */
      this.burnt = 0;
      // from is what the tanks held up to TANKS_S ago, null before: vars
      // the SimVars of SIDES and then of the tanks, names what the log
      // calls them, held what they said, two see mainTanks, and at and
      // burnt as of then. inUse is the main tank in use, and side the one
      // of SIDES, by their index in vars, null while not known. told is
      // the main tank the pilot was told to change, 0 for none. noted holds
      // what the log was told in this flight, see note.
      /** @type {{ vars: string[], names: string[], held: number[], two: boolean, at: number, burnt: number } | null} */
      this.from = null;
      /** @type {{ tank: number, side: number } | null} */
      this.inUse = null;
      /** @type {number} */
      this.told = 0;
      /** @type {Set<string>} */
      this.noted = new Set();
    }

    /**
     * Looks at the tanks, each second, right after tracker did, in the
     * app's flight of number flight: returns what the page says, in unit,
     * see fuelIn, "" for nothing. Once told, it stays until the other tank
     * falls or the two are about even, also over a touch and go, so that
     * the pilot is told once for each change.
     * @param {Tracker} tracker
     * @param {number} flight
     * @param {string} unit
     * @param {number} lbsPerGallon
     */
    look(tracker, flight, unit, lbsPerGallon) {
      if (flight !== this.flight) {
        this.startOver(flight);
      }
      const now = simTime();
      const sec = now - this.at;
      this.at = now;
      if (onGround() || tracker.unlimited || !(sec >= 0)) {
        this.from = null;
        this.inUse = null;
        return "";
      }
      if (tracker.flowNow > 0) {
        this.burning += sec;
        this.burnt += (tracker.flowNow * sec) / 3600;
      }
      const from = this.from || (this.from = this.held());
      const holds = tankGallons(from.vars);
      const lost = holds.map((v, k) => from.held[k] - v);
      // One that lost less in a minute isn't burnt from.
      const moved = lost.map((v) => Math.abs(v) > TINY_GAL);
      const was = this.inUse;
      if (was && moved.some((m, k) => m && k !== was.tank && k !== was.side)) {
        // Changed, or fuel flows between the tanks.
        this.from = null;
        this.inUse = null;
        return "";
      }
      if (now - from.at >= TANKS_S) {
        const burnt = this.burnt - from.burnt;
        const side = moved[0] ? 0 : 1;
        const tank = moved[2] ? 2 : 3;
        const alone =
          from.two &&
          moved[0] !== moved[1] &&
          moved[2] !== moved[3] &&
          !moved.slice(4).includes(true) &&
          // With the throttle back, the other may be in use too and lose no
          // more than TINY_GAL.
          lost[tank] > Math.max(3 * TINY_GAL, burnt / FLOW_FACTOR) &&
          lost[tank] < burnt * FLOW_FACTOR;
        // One in use stays so while no other falls, e.g. gliding.
        this.inUse = alone ? { tank, side } : was;
        this.note(from, holds, burnt);
        this.from = null;
      }
      return this.inUse ? this.say(holds, this.inUse, unit, lbsPerGallon) : "";
    }

    /** What the tanks hold now, see from. */
    held() {
      const { tanks, two } = mainTanks();
      const vars = SIDES.concat(tanks.map((t) => t.simvar));
      const names = SIDES.concat(
        tanks.map((t) => t.simvar + " of " + t.capacity.toFixed(1)),
      ).map((name) => name.replace(" QUANTITY", ""));
      const { at, burnt } = this;
      return { vars, names, held: tankGallons(vars), two, at, burnt };
    }

    /**
     * What the page says with inUse in use, holds what all of vars hold:
     * the pilot is told once it is time to change, see look.
     * @param {number[]} holds
     * @param {{ tank: number, side: number }} inUse
     * @param {string} unit
     * @param {number} lbsPerGallon
     */
    say(holds, { tank, side }, unit, lbsPerGallon) {
      const used = holds[tank];
      const other = holds[tank === 2 ? 3 : 2];
      const least = (this.burnt / this.burning) * 60 * CHANGE_TANKS_MIN;
      const told = this.told === tank;
      // The other side must hold more too: were all fuel told on one, the
      // text would name the wrong tank.
      const tell = !told && other - used >= least && holds[1 - side] > used;
      // Until about even, e.g. after a stop for fuel.
      this.told = tell || (told && other - used >= least / 2) ? tank : 0;
      if (!this.told) {
        return "";
      }
      const [left, right] = (side === 0 ? [used, other] : [other, used]).map(
        (gallons) => tenthText(fuelIn(gallons, unit, lbsPerGallon)),
      );
      const text =
        "Change tanks: left " +
        left +
        ", right " +
        right +
        " " +
        fuelUnitText(unit);
      if (tell) {
        this.notify(text, "warning");
      }
      return text;
    }

    /**
     * Tells the log on the PC, see keepNotes, what the tanks hold, and
     * lost since from, beside burnt, what the flow says, and which is in
     * use: once a flight for each position of the fuel selector and what
     * came of it. It shows whether an aircraft with a fuel system of its
     * own keeps these SimVars, and which of its tanks is left.
     * @param {ReturnType<TankWatch["held"]>} from
     * @param {number[]} holds
     * @param {number} burnt
     */
    note(from, holds, burnt) {
      const selector = SimVar.GetSimVarValue("FUEL TANK SELECTOR:1", "enum");
      const found = !from.two
        ? "no two main tanks to change"
        : !this.inUse
          ? "none in use alone"
          : (this.inUse.side === 0 ? "left" : "right") + " in use";
      const key = selector + " " + found;
      if (this.noted.has(key)) {
        return;
      }
      this.noted.add(key);
      const tanks = from.names.map(
        (name, k) =>
          name +
          " " +
          holds[k].toFixed(2) +
          " (" +
          (holds[k] - from.held[k]).toFixed(2) +
          ")",
      );
      const text =
        "fuel: in " +
        TANKS_S +
        " s: " +
        tanks.join(", ") +
        "; burnt " +
        burnt.toFixed(2) +
        " gal, selector " +
        selector +
        ": " +
        found;
      console.log("[SkyDemonConnect] " + text);
      keepNotes([text], false);
    }
  }

  /** What vars, SimVars of fuel, say, in gallons. */
  function tankGallons(vars) {
    return vars.map((v) => Number(SimVar.GetSimVarValue(v, "gallons")));
  }
