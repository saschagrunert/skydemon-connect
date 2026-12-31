  // ---- The frequencies while taxiing in ----------------------------------

  // An L:var that tells the app, should it load anew, that the aircraft
  // taxies in: the sim's UTC then, in seconds of the day and one more, set
  // every TAXI_IN_TELL_S, 0 while it doesn't. One older than TAXI_IN_S is of
  // another flight. The airport there is then looked up, as where none was
  // found at the landing, every TAXI_IN_ASK_MS until found.
  const TAXI_IN_VAR = "L:SKYDEMONCONNECT_TAXI_IN";
  const TAXI_IN_TELL_S = 10;
  const TAXI_IN_S = 60;
  const TAXI_IN_ASK_MS = 10000;

  /**
   * The frequencies of the airport the aircraft landed at, see
   * Sender.landedAt, whatever route the page shows by then: from when the
   * flight is summed up, as the page moves then anyway, until the
   * turnaround, see Landed, it flies again, or MSFS moves it to another
   * airport. Kept as an engine stopped and started again on the way starts
   * the block times anew. The pilot log then has none of the arrival's
   * open, see FieldLooks.calling.
   */
  class TaxiIn {
    /** @param {Sender} sender */
    constructor(sender) {
      this.sender = sender;
      // shown: the airport's facilityInfo, "" while the aircraft doesn't
      // taxi in, or without one.
      /** @type {Subject<string>} */
      this.shown = sdk.Subject.create("");
      // due: it taxies in, saidAt when TAXI_IN_VAR said so last, null
      // before; loaded: as that told, with no landing seen, and stillSince
      // then when it came to stand, null while it moves; askAt is when the
      // airport may be looked up next, by Date.now; place is where the
      // aircraft was as of the last look, and left the landing whose airport
      // MSFS moved it away from, see Blocks.ground, null for none.
      this.due = false;
      /** @type {number | null} */
      this.saidAt = null;
      this.loaded = false;
      /** @type {number | null} */
      this.stillSince = null;
      this.askAt = 0;
      this.place = { lat: 0, lon: 0 };
      /** @type {Landed | null} */
      this.left = null;
    }

    /** The aircraft doesn't taxi in any more, or the flight was left. */
    end() {
      if (this.due) {
        sendKey(TAXI_IN_VAR, "number", 0);
      }
      this.due = false;
      this.saidAt = null;
      this.loaded = false;
      this.stillSince = null;
      this.askAt = 0;
      this.shown.set("");
    }

    /** Looks at the aircraft, each second, right after Measured. */
    look() {
      const s = this.sender;
      const { ground } = s.tracker.blocks;
      const zulu = SimVar.GetSimVarValue("E:ZULU TIME", "seconds");
      const { place } = this;
      this.place = planePosition();
      const { lat, lon } = this.place;
      const moved =
        this.due && distanceM(place.lat, place.lon, lat, lon) > TOOK_OFF_M;
      if (moved) {
        this.left = ground;
      }
      // Not told by itself, as MSFS restarts the flight.
      this.loaded = !ground && (this.loaded || (!this.due && this.told(zulu)));
      const over = this.loaded
        ? this.parked(zulu)
        : !ground || ground.turned || ground === this.left;
      if (moved || over) {
        this.end();
        return;
      }
      this.due = this.due || this.loaded || s.flown.get() !== null;
      if (!this.due) {
        return;
      }
      if (
        this.saidAt === null ||
        secondsBetween(this.saidAt, zulu) >= TAXI_IN_TELL_S
      ) {
        this.saidAt = zulu;
        sendKey(TAXI_IN_VAR, "number", zulu + 1);
      }
      const at = s.landedAt();
      if (at && at.info) {
        this.show(at.info);
      } else if (!at && !this.shown.get()) {
        this.find();
      }
    }

    /**
     * Shows info, the airport's, its Ground first, as the pilot calls that
     * next, and without its Approach beside a Tower: nobody calls that on the
     * ground.
     * @param {string} info
     */
    show(info) {
      const towered = info.includes("TWR ");
      const parts = info
        .split(" · ")
        .filter((part) => !towered || !part.startsWith("APP "));
      const first = parts.filter((part) => part.startsWith("GND "));
      const rest = parts.filter((part) => !part.startsWith("GND "));
      this.shown.set(first.concat(rest).join(" · "));
    }

    /**
     * Whether TAXI_IN_VAR tells that the aircraft, on the ground with an
     * engine running, taxied in just before zulu, the sim's UTC.
     * @param {number} zulu
     */
    told(zulu) {
      const { prev } = this.sender.tracker.blocks;
      const at = Number(SimVar.GetSimVarValue(TAXI_IN_VAR, "number"));
      return (
        at > 0 &&
        !!prev &&
        prev.onGround &&
        prev.running &&
        secondsBetween(at - 1, zulu) <= TAXI_IN_S
      );
    }

    /**
     * Whether, once loaded, the aircraft flies or is on blocks with every
     * engine stopped, as Blocks has it after a landing it saw.
     * @param {number} zulu
     */
    parked(zulu) {
      const { prev, flown } = this.sender.tracker.blocks;
      if (groundSpeedKt() >= STANDING_KT) {
        this.stillSince = null;
      } else if (this.stillSince === null) {
        this.stillSince = zulu;
      }
      return (
        flown ||
        (!!prev &&
          !prev.running &&
          this.stillSince !== null &&
          secondsBetween(this.stillSince, zulu) >= STAND_S)
      );
    }

    /** Looks up the airport the aircraft is at, once TAXI_IN_ASK_MS. */
    find() {
      const now = Date.now();
      if (now < this.askAt) {
        return;
      }
      this.askAt = now + TAXI_IN_ASK_MS;
      this.sender.airports.look((code, name, info) => {
        if (this.due && !this.shown.get()) {
          this.show(info);
        }
      }, NEAR_START_M);
    }
  }
