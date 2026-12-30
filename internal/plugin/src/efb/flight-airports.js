  /**
   * The airports a flight is named by: without a route, where it took off
   * and landed, see flightName, and where it landed last, see landedAt. The
   * sim's search finds them, so that they come later than asked for.
   */
  class FlightAirports {
    /** @param {Sender} sender */
    constructor(sender) {
      this.sender = sender;
      // from and to name the flight without a route, null while not known;
      // landedFor: the landing, as Blocks counts them, to is of; seq counts
      // the names started, so that an older search's answer is dropped.
      /** @type {string | null} */
      this.from = null;
      /** @type {string | null} */
      this.to = null;
      this.landedFor = 0;
      this.seq = 0;
      // landing is the landing the page tells, as Blocks counts them, null
      // for none, and landedNear where, see landedAt.
      /** @type {number | null} */
      this.landing = null;
      /** @type {LandedAt | null} */
      this.landedNear = null;
    }

    /** Another flight: its airports aren't known yet. */
    forget() {
      this.from = null;
      this.to = null;
    }

    /**
     * Names the flight without a route by the airport where the aircraft
     * stands, see airportHere, or nearest to at, where given, e.g. where
     * it lifted off: from, its code, "" for none, null while it is
     * looked up; its landing's airport, to, starts over. See
     * flightName.
     * @param {{ lat: number, lon: number }} [at]
     */
    nameFrom(at) {
      const seq = ++this.seq;
      this.from = null;
      this.to = null;
      this.landedFor = this.sender.tracker.blocks.landings;
      this.look(
        (code) => {
          if (this.seq === seq) {
            this.from = code;
            this.sender.refreshPage();
          }
        },
        NEAR_START_M,
        at,
      );
    }

    /**
     * Names the airport of the landing of a flight without a route, see
     * nameFrom, or elsewhere than at its route's destination, see landedAt,
     * as the aircraft touched down: the sim's nearest within NEAR_START_M
     * of it, "" for none, as a big airport's runways end some NM from
     * where the sim has it. With each tick, once a landing, as Blocks
     * counts them.
     */
    nameLanding() {
      const landings = this.sender.tracker.blocks.landings;
      const at = this.landedAt();
      if (landings === 0) {
        // Also of the next flight, whose landings count anew.
        this.landedFor = 0;
        return;
      }
      if (landings === this.landedFor || (at && !this.sender.noRoute.get())) {
        return;
      }
      this.landedFor = landings;
      const seq = this.seq;
      const landing = this.landing;
      this.look((code, name, info) => {
        if (landing !== null && this.landing === landing && !at && code) {
          this.landedNear = { name: code, full: name, info };
        }
        if (this.seq === seq && this.landedFor === landings) {
          this.to = code;
          this.sender.refreshPage();
        }
      }, NEAR_START_M);
    }

    /**
     * Names the airport on whose runway the aircraft touched down, see
     * findSpot, where it isn't the one it is named to have landed at, see
     * landedAt, e.g. the wrong one, near the destination: at once, and in
     * full once looked up. Right after Measured, which finds the spot.
     */
    nameRunway() {
      const last = this.sender.measured.landings.slice(-1)[0];
      const touched = last ? touchedAt(last.notes) : null;
      const spot = touched && touched.spot;
      const at = this.landedAt();
      const { landing } = this;
      if (!spot || landing === null || (at && at.name === spot.airport)) {
        return;
      }
      this.landedNear = { name: spot.airport, full: "", info: "" };
      this.look(
        (code, name, info) => {
          if (this.landing === landing && code) {
            this.landedNear = { name: code, full: name, info };
            this.sender.refreshPage();
          }
        },
        NEAR_START_M,
        touched,
      );
    }

    /**
     * Looks up the sim's airport nearest the aircraft within m, see
     * airportHere, or nearest to at, where given, in the search kept, and
     * hands its code, its name and its facilityInfo, by the rules of the
     * route shown, to took, each "" for none. A search that fails is logged,
     * and tried again, there, LOOKUP_TRIES times in all: took gets nothing
     * then, as nobody knows that there is none.
     * @param {(code: string, name: string, info: string) => void} took
     * @param {number} m
     * @param {{ lat: number, lon: number }} [at]
     * @param {number} [tries]
     */
    look(took, m, at = planePosition(), tries = 1) {
      const d = this.sender.details.get();
      const vfr = !!d && !!d.route.vfr;
      airportHere(this.sender.facLoader, SEARCH_MS, m, true, at)
        .then(
          (fac) =>
            fac
              ? took(
                  ident(fac),
                  airportName(simText(fac.name), ident(fac)),
                  facilityInfo(fac, false, vfr),
                )
              : took("", "", ""),
          (e) => {
            console.error(
              "[SkyDemonConnect] the airport where the aircraft is not looked up: " +
                errorText(e),
            );
            if (tries < LOOKUP_TRIES) {
              setTimeout(
                () => this.look(took, m, at, tries + 1),
                LOOKUP_AGAIN_MS,
              );
            }
          },
        )
        .catch((e) => {
          console.error(
            "[SkyDemonConnect] the flight's airport not shown: " + errorText(e),
          );
        });
    }

    /**
     * The name of the flight while no route counts for it, see
     * Sender.counts, in the pilot log, by its airports, see nameFrom and
     * nameLanding, e.g. "EDDS (no route)", "EDDS → EDMA (no route)",
     * "no airport" for none, "…" while not known; "" while a route
     * counts, or while no flight runs, or before which route counts was
     * decided.
     */
    flightName() {
      // As decided, also while SkyDemonConnect doesn't answer; not while
      // the route flown before a turnaround is still shown, see
      // Sender.keptFlown.
      const { away, keptFlown, elsewhere, noneHere } = this.sender;
      if (away || keptFlown || (elsewhere === null && !noneHere)) {
        return "";
      }
      /** @type {(code: string | null) => string} */
      const name = (code) =>
        code === null ? "…" : code === "" ? "no airport" : code;
      return (
        name(this.from) +
        (this.to === null ? "" : " → " + name(this.to)) +
        " (no route)"
      );
    }

    /**
     * Where the aircraft landed last, for the page: at its route's
     * destination as it landed, see Sender.nearestEnd, else at the airport
     * nameLanding found, or on whose runway, see nameRunway, null for none,
     * and before a landing.
     * @returns {LandedAt | null}
     */
    landedAt() {
      // Not by its time, which moves as the pilot sets the sim's clock.
      const { times, tracker } = this.sender;
      const landing =
        times.get().landing === null ? null : tracker.blocks.landings;
      if (landing !== this.landing) {
        this.landing = landing;
        // Another route may have been flown on, see Measured: the nearer
        // destination, of one place that one's.
        const { taken, details } = this.sender.measured;
        this.landedNear =
          landing === null ? null : this.sender.nearestEnd([taken, details]);
      }
      return this.landedNear;
    }
  }
