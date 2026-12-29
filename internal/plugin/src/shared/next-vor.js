  // ---- shared: next-vor ----
  // How what is told of it starts, see StandbyWatch.puts, and how often the
  // sim is asked for a station it doesn't answer for.
  const NEXT_VOR_HEAD = "Next VOR: ";
  const VOR_TRIES = 3;

  /**
   * A point of the way ahead, see NextVor.way: where it is, null where that
   * isn't known, and which VOR it may be, by its ICAO, or any there of this
   * ident, or any at all with radio, a radio aid of the route's; else none. of
   * is the route's point it is, for its name.
   * @typedef {{ at: { lat: number, lon: number } | null, icao?: string, ident?: string, radio?: boolean, of?: ServerPoint }} VorPoint
   */

  /**
   * Puts the VOR that comes next along the way on NAV1's standby in flight,
   * where the set-up tuned the first ones of SkyDemon's route alone: once no
   * radio has the next one ahead any more, as those before it were passed, or
   * once the pilot flipped NAV1 to one ahead, the one after that. It never
   * touches an active, sets none a NAV radio has already, nor over a standby
   * the pilot chose, see StandbyWatch.look, or on a localizer, which with the
   * approach is the avionics', nor while NAV1 is on one, see nextOf. Each once a
   * flight, by NextCall's switch, and, as that, by the one that sets up the
   * cockpit.
   */
  class NextVor extends StandbyWatch {
    /** @param {CockpitSetup} setup */
    constructor(setup) {
      super(setup, "nav1");
      this.busy = false;
      /**
       * The way ahead, its owner's: its points, the way to the first one
       * flown before it, and the one flown to; null for none known, or with
       * an approach loaded.
       * @type {() => { points: VorPoint[], to: number } | null}
       */
      this.way = () => null;
      this.reset();
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      super.nextFlight();
      // done: the VORs decided in this flight, by name; held: which is wanted
      // since when, and on what NAV1 is, see tick; stations: the sim's, null
      // for none, by point, and tries how often it didn't answer; said: what
      // the log was told.
      /** @type {Set<string>} */
      this.done = new Set();
      this.held = { key: "", since: 0 };
      /** @type {Map<string, any>} */
      this.stations = new Map();
      /** @type {Map<string, number>} */
      this.tries = new Map();
      /** @type {Set<string>} */
      this.said = new Set();
    }

    /**
     * Sets the next VOR, with each poll, once it is the same one, NAV1's
     * active too, for NEXT_CALL_MS. current tells whether the flight it was
     * for still runs. Returns what to tell, null for nothing. Never fails.
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async tick(current) {
      if (this.busy) {
        return null;
      }
      const { setup, done } = this;
      const live = () => current() && this.done === done;
      const ready = () => flying() && setup.next.on && !setup.runs();
      this.busy = true;
      try {
        const way = ready() ? this.way() : null;
        const ahead = way && (await this.vorsOf(way));
        this.look();
        if (!live()) {
          return null;
        }
        const has = !!SimVar.GetSimVarValue("NAV AVAILABLE:1", "bool");
        const want =
          ahead && has && this.com && this.settled && ready()
            ? this.nextOf(ahead, this.com.active)
            : null;
        const key =
          want && this.com ? want.leg.name + " " + this.com.active : "";
        if (key !== this.held.key) {
          this.held = { key, since: Date.now() };
        }
        return want && Date.now() - this.held.since >= NEXT_CALL_MS
          ? await this.set(want, live)
          : null;
      } catch (e) {
        console.error("[SkyDemonConnect] next VOR: " + errorText(e));
        return null;
      } finally {
        this.busy = false;
      }
    }

    /**
     * The one of ahead wanted on standby, NAV1 on active: the next, or, where
     * the pilot put NAV1 on one of them, that after it. null for none, also
     * with NAV1 on a localizer received or tuned in this flight: one it only
     * was on from the start, by chance, is no approach's.
     * @param {VorAhead[]} ahead
     * @param {number} active
     */
    nextOf(ahead, active) {
      if (
        localizerMhz(active) &&
        (this.changedAt || SimVar.GetSimVarValue("NAV HAS LOCALIZER:1", "bool"))
      ) {
        return null;
      }
      const on = this.changedAt
        ? ahead.findIndex(({ leg }) => this.same(active, leg.mhz))
        : -1;
      return ahead[on + 1] || null;
    }

    /**
     * The VORs of way ahead, in its order, with the leg to each, which NAV1's
     * course goes back to, see CourseFollow.toVor, as to those the set-up
     * tuned. null where the sim didn't answer for one yet.
     * @param {{ points: VorPoint[], to: number }} way
     * @returns {Promise<VorAhead[] | null>}
     */
    async vorsOf({ points, to }) {
      /** @type {VorAhead[]} */
      const ahead = [];
      for (const [i, p] of points.entries()) {
        const fac = i >= to ? await this.vorAt(p) : null;
        if (fac === undefined) {
          return null;
        }
        if (fac) {
          const from = points[i - 1] && points[i - 1].at;
          const at = p.at || { lat: fac.lat, lon: fac.lon };
          const course = from && courseToVor(from, at, fac);
          const leg = Object.assign(
            { mhz: vorMhz(fac), name: ident(fac), at },
            course,
          );
          ahead.push({ fac, of: p.of, leg });
          this.keepLeg(leg);
        }
      }
      return ahead;
    }

    /** Has the set-up's VORs have that of leg too, see vorLegs. */
    keepLeg(/** @type {VorAhead["leg"]} */ leg) {
      const { applied } = this.setup;
      if (
        applied &&
        leg.magnetic !== undefined &&
        !applied.vors.some((v) => v.name === leg.name && v.mhz === leg.mhz)
      ) {
        applied.vors.push(/** @type {VorLeg} */ (leg));
      }
    }

    /**
     * The sim's VOR to tune at p, null for none, looked up once a flight,
     * undefined where the sim didn't answer, VOR_TRIES times at most.
     * @param {VorPoint} p
     */
    async vorAt(p) {
      const { at, icao, ident: id = "", radio } = p;
      const key = icao || (at ? [id, at.lat, at.lon].join(" ") : "");
      if (!key || !(icao || id || radio)) {
        return null;
      }
      const { stations, tries } = this;
      if (!stations.has(key)) {
        const loader = this.setup.facLoader();
        if (!loader) {
          return undefined;
        }
        try {
          stations.set(key, await vorNear(loader, p));
        } catch (e) {
          const n = (tries.get(key) || 0) + 1;
          tries.set(key, n);
          console.log(
            "[SkyDemonConnect] next VOR: " + key + ": " + errorText(e),
          );
          if (n < VOR_TRIES) {
            return undefined;
          }
          stations.set(key, null);
        }
      }
      return stations.get(key);
    }

    /**
     * Puts want on NAV1's standby, see puts, unless that was decided in this
     * flight, a NAV radio has it already, or the standby isn't free: once it
     * is, it goes there still. Returns what to tell, null for nothing.
     * @param {VorAhead} want
     * @param {() => boolean} live
     * @returns {Promise<ArrivalTold | null>}
     */
    async set({ fac, of, leg: { mhz, name } }, live) {
      if (this.done.has(name)) {
        return null;
      }
      const now = this.setup.values();
      const on = ["nav1", "nav1s", "nav2", "nav2s"].find(
        (key) =>
          (key < "nav2" || SimVar.GetSimVarValue("NAV AVAILABLE:2", "bool")) &&
          isTapped(key, now[key], [mhz]),
      );
      const what = navText(mhz) + " " + stationText(of, fac);
      const why = on
        ? "a NAV radio has it already"
        : localizerMhz(now.nav1s)
          ? "NAV1 standby " + navText(now.nav1s) + " is a localizer"
          : this.chosen
            ? "NAV1 standby " + navText(now.nav1s) + " is the pilot's"
            : "";
      if (on || !why) {
        this.done.add(name);
      }
      if (why) {
        const text = NEXT_VOR_HEAD + "not " + what + ": " + why;
        if (on) {
          console.log("[SkyDemonConnect] " + text);
        } else if (!this.said.has(text)) {
          this.said.add(text);
          setupNote(text);
        }
        return null;
      }
      const step = radioStep("nav1s", mhz, what, "NEXT", name, "");
      return this.puts(step, now, live, NEXT_VOR_HEAD);
    }
  }

  /**
   * A VOR ahead: the sim's, the route's point it is, if any, and the leg to it,
   * see vorLegs, whose course isn't known without the point before.
   * @typedef {{ fac: any, of: ServerPoint | undefined, leg: Pick<VorLeg, "mhz" | "name" | "at"> & Partial<VorLeg> }} VorAhead
   */

  /**
   * The sim's VOR of p to tune, null for none. Fails where the sim doesn't
   * answer.
   * @param {FacilityLoader} loader
   * @param {VorPoint} p
   */
  async function vorNear(loader, p) {
    const { VOR } = sdk.FacilityType;
    const near = p.icao
      ? { fac: await within(facility(loader, VOR, p.icao), SEARCH_MS) }
      : p.at &&
        (await nearestFacility(
          loader,
          p.at,
          sdk.FacilitySearchType.Vor,
          VOR,
          NAVAID_MATCH_M,
          SEARCH_MS,
        ));
    const fac = near && near.fac;
    return fac && tunableVor(fac) && (!p.ident || ident(fac) === p.ident)
      ? fac
      : null;
  }
  // ---- end shared: next-vor ----
