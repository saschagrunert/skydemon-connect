  // ---- shared: blocks ----
  // The block times of a flight, as the EFB app's pilot log shows them,
  // and the turnaround they tell, by which the cockpit set-up of the route
  // plugin and of the EFB app sets up anew for the next route, see
  // CockpitSetup.flown.

  /**
   * The block times of a flight, the sim's UTC in seconds of the day,
   * each null until then.
   * @typedef {{ engineStart: number | null, offBlocks: number | null, takeoff: number | null, landing: number | null, onBlocks: number | null, engineStop: number | null }} BlockTimes
   */

  /**
   * No block times yet: the sim's UTC in seconds of the day, null until
   * then.
   * @returns {BlockTimes}
   */
  function noTimes() {
    return {
      engineStart: null,
      offBlocks: null,
      takeoff: null,
      landing: null,
      onBlocks: null,
      engineStop: null,
    };
  }

  /**
   * Where the aircraft stands after a landing, see Blocks.ground: landing
   * counts the landing, see Blocks.landings; stayed, that it slowed on the
   * ground since to taxiing, below TAXI_KT, as a touch and go or a bounce
   * doesn't; turned, that it stood on blocks since, with every engine
   * stopped: a turnaround.
   * @typedef {{ landing: number, stayed: boolean, turned: boolean }} Landed
   */

  /**
   * Notes the block times of a flight as the aircraft changes, at each
   * look, see look: when its engines started, it left the blocks, took
   * off, landed, stood on blocks and stopped its engines; an engine start
   * after an engine stop or on blocks starts them anew, for the next
   * flight, as does a takeoff after a long stand on blocks with the
   * engines running, see TURNAROUND_S, and one after a turnaround without
   * an engine start seen, e.g. in a glider, and restarted is told so, held
   * for the former, turned for the latter. Moved by slew off the ground,
   * the aircraft doesn't fly, see slewing. And, from each landing on until
   * the aircraft flies again, whether it has stood on blocks with every
   * engine stopped since, a turnaround, see ground, and where it took off,
   * see takeoffs: not started anew with the times, see forgetLegs. As the
   * pilot sets the sim's time of day, the times noted move with it, see
   * followClock. The EFB app's pilot log looks every second, see Tracker. A
   * route plugin looks as often, by a timer of its own, see its watchBlocks.
   * read is SimVar.GetSimVarValue, or one for tests.
   */
  class Blocks {
    /**
     * @param {(name: string, unit: string) => any} read
     * @param {(held: boolean, turned?: boolean) => void} [restarted]
     */
    constructor(read, restarted) {
      this.read = read;
      this.restarted = restarted || (() => {});
      this.reset();
    }

    /** For a new flight. */
    reset() {
      // prev is the last look's { running, onGround }, null before one.
      /** @type {{ running: boolean, onGround: boolean } | null} */
      this.prev = null;
      // slewed: the aircraft was moved by slew, from the ground, as of the
      // last look: see blockTimes.
      this.slewed = false;
      // runwayStart: the flight started on a runway with its engines
      // running, as MSFS starts one ready for takeoff, told on its first
      // look on the ground, also after settling onto it; null until then.
      /** @type {boolean | null} */
      this.runwayStart = null;
      // clock is the sim's UTC and time as of the last look, null before
      // one, and clockSet by how much the UTC was set since the look
      // before that, 0 as a rule: see followClock.
      /** @type {{ zulu: number, sim: number } | null} */
      this.clock = null;
      this.clockSet = 0;
      this.forgetLegs();
      this.restart();
    }

    /**
     * Forgets the landings, the takeoffs and the turnaround, as for a new
     * flight, see reset, but keeps the block times: as MSFS restarts the
     * flight, whose pilot log goes on, see Sender.startFlight.
     */
    forgetLegs() {
      // landings counts the flight's landings, and ground is where the
      // aircraft stands after the last, null before one and once it flies
      // again, see Landed: kept as the times start anew for the next
      // flight, see restart.
      /** @type {number} */
      this.landings = 0;
      /** @type {Landed | null} */
      this.ground = null;
      // takeoffs: where the aircraft left the ground, in order, for each
      // lift-off it flew after, also of a touch and go, see liftOff, the
      // last one's position, null once taken; ran: an engine was seen
      // running in the flight, see turnsAround. stillSince: when the
      // aircraft, on the ground after the last landing, came to stand,
      // null while it moves, on blocks for the turnaround once it stood
      // for STAND_S, see standing: as the block times' onBlocks, but
      // apart from them, so that an engine stopped and started again as
      // it taxies in, which starts the times anew, see restart, doesn't
      // lose the turnaround. Kept with ground.
      /** @type {{ lat: number, lon: number }[]} */
      this.takeoffs = [];
      /** @type {{ lat: number, lon: number } | null} */
      this.liftOff = null;
      this.ran = false;
      /** @type {number | null} */
      this.stillSince = null;
      // flightTakeoff: the index in takeoffs of the takeoff that started
      // the flight flown now after a long stand on blocks with the engines
      // running, see TURNAROUND_S, 0 before one: the flight flown now
      // begins there, not at an earlier takeoff, see CockpitSetup.flown.
      /** @type {number} */
      this.flightTakeoff = 0;
    }

    /** For a new flight, also one after another in the same session. */
    restart() {
      this.stopSince = null;
      // nextOffBlocks is when the aircraft moved off after a long stand on
      // blocks, the engines running, the next flight's off blocks if it
      // takes off: see TURNAROUND_S.
      this.nextOffBlocks = null;
      // airborneSince is when the aircraft left the ground last; lifted,
      // that it stayed up long enough to have moved off, see stayedUp;
      // flown, whether it flew since, as fast or high as for a takeoff.
      // airStart: the flight started in the air, flown without a lift-off
      // seen, so that none after it is its takeoff. rose: it was
      // TAKEOFF_AGL_FT up since its takeoff, see takeBack. told: where its
      // takeoff was and how often it landed since, null for one seen, or
      // none, see tookOff. lastLook is where the
      // aircraft was at the last look, and whether off the ground as fast
      // or high as for a takeoff, { at, up }, null before: see flies.
      this.airborneSince = null;
      this.lifted = false;
      this.flown = false;
      this.airStart = false;
      this.rose = false;
      /** @type {{ lat: number, lon: number, landings: number } | null} */
      this.told = null;
      /** @type {{ at: { lat: number, lon: number }, up: boolean } | null} */
      this.lastLook = null;
      /** @type {BlockTimes} */
      this.times = noTimes();
    }

    /**
     * Whether an engine runs, of the aircraft's, at least the first, and
     * their fuel flow together, in gallons an hour: { running, flow,
     * sims }. sims is the flow as the sim has it: where that is 0 of one
     * that runs, as seen in the COWS DA40, flow is what that aircraft shows
     * itself, see COWS_FLOW.
     */
    engines() {
      const read = this.read;
      const n = Math.max(1, simCount("NUMBER OF ENGINES", MAX_ENGINES, read));
      let running = false;
      let sims = 0;
      for (let i = 1; i <= n; i++) {
        running = running || engineRuns(i, read);
        sims += read("ENG FUEL FLOW GPH:" + i, "gallons per hour");
      }
      const own = running && !(sims > 0) && !!cowsDa40(read);
      const flow = own
        ? Math.max(0, Number(read(COWS_FLOW, "number")) || 0)
        : sims;
      return { running, flow, sims };
    }

    /**
     * Looks at the aircraft, as of zulu, the sim's UTC in seconds of the
     * day, gs its ground speed, agl its height above the ground, 0 on it,
     * and whether an engine runs: notes the block times, see blockTimes,
     * and returns whether it landed.
     * @param {number} zulu
     * @param {number} gs
     * @param {number} agl
     * @param {boolean} onGround
     * @param {boolean} running
     */
    look(zulu, gs, agl, onGround, running) {
      this.followClock(zulu);
      // A sim without the SimVar says null: no runway.
      if (this.runwayStart === null && onGround) {
        this.runwayStart = running && this.read("ON ANY RUNWAY", "bool") > 0;
      }
      const landed = this.blockTimes(zulu, gs, agl, onGround, running);
      this.prev = { running, onGround };
      return landed;
    }

    /**
     * Moves the times noted with the sim's UTC, zulu, as the pilot sets
     * the sim's time of day, e.g. to fly into the sunset: so the time
     * from each to now stays what the flight took, and a short stop is no
     * turnaround. It was set where it went on by CLOCK_SET_S more or less
     * than the sim's time since the look before, see simTime. UNCONFIRMED
     * in the sim: that setting the time of day moves the UTC alone, and
     * that a pause and the sim's rate change both alike. Where the sim's
     * time can't be read, 0 or NaN, or went back, nothing moves. clockSet
     * is by how much, in seconds up to a day, for the times noted
     * elsewhere, see Tracker.tick.
     * @param {number} zulu
     */
    followClock(zulu) {
      const sim = Number(this.read("E:SIMULATION TIME", "seconds"));
      const before = this.clock;
      this.clock = { zulu, sim };
      this.clockSet = 0;
      if (!before || !(before.sim > 0 && sim >= before.sim)) {
        return;
      }
      const by = timeOfDay(zulu - before.zulu - (sim - before.sim));
      if (!(by >= CLOCK_SET_S && by <= SECONDS_PER_DAY - CLOCK_SET_S)) {
        return;
      }
      this.clockSet = by;
      const t = this.times;
      const names = /** @type {(keyof BlockTimes)[]} */ (Object.keys(t));
      for (const name of names) {
        t[name] = withClock(t[name], by);
      }
      this.stopSince = withClock(this.stopSince, by);
      this.nextOffBlocks = withClock(this.nextOffBlocks, by);
      this.airborneSince = withClock(this.airborneSince, by);
      this.stillSince = withClock(this.stillSince, by);
    }

    /** look, of the sim as it is now. */
    lookNow() {
      const read = this.read;
      const onGround = read("SIM ON GROUND", "bool") !== 0;
      return this.look(
        read("E:ZULU TIME", "seconds"),
        read("GROUND VELOCITY", "knots"),
        onGround ? 0 : read("PLANE ALT ABOVE GROUND", "feet"),
        onGround,
        this.engines().running,
      );
    }

    /**
     * Whether the aircraft flies, off the ground as fast or high as for a
     * takeoff, moved since the look before, and as fast as for a takeoff
     * or off the ground so at that look too, as a helicopter lifting off
     * straight up: as a flight starts, the sim may have it in the air for
     * a moment, high above terrain not loaded yet, but standing, which
     * would be a takeoff and a landing at the start, as flightSeen tells
     * a flight. A flight started in the air flies from its second look.
     * Where the sim has no position, e.g. 0°/0° before it placed the
     * aircraft, it doesn't look: moving from there would be flying.
     */
    flies(gs, agl, onGround) {
      const up = !onGround && (gs >= TAKEOFF_KT || agl >= TAKEOFF_AGL_FT);
      const at = {
        lat: this.read("PLANE LATITUDE", "degrees"),
        lon: this.read("PLANE LONGITUDE", "degrees"),
      };
      if (!onGlobe(at)) {
        this.lastLook = null;
        return false;
      }
      const before = this.lastLook;
      this.lastLook = { at, up };
      return (
        up &&
        !!before &&
        (gs >= TAKEOFF_KT || before.up) &&
        (at.lat !== before.at.lat || at.lon !== before.at.lon)
      );
    }

    /**
     * Notes the block times as the aircraft changes, see look, and
     * returns whether it landed.
     */
    blockTimes(zulu, gs, agl, onGround, running) {
      const prev = this.prev;
      // By slew from the ground, e.g. to another stand: no flight, however
      // high, nor is the end of it a landing.
      const slews = slewing(this.read);
      if (this.slewed || (slews && !!prev && prev.onGround)) {
        this.slewed = slews;
        this.lastLook = null;
        return false;
      }
      const flies = this.flies(gs, agl, onGround);

      if (prev && !prev.running && running) {
        this.engineStarted(zulu);
      }
      if (onGround && gs > MOVING_KT) {
        this.movedOff(zulu, running);
      }
      if (prev && prev.onGround && !onGround) {
        this.airborneSince = zulu;
        this.lifted = false;
        this.liftOff = {
          lat: this.read("PLANE LATITUDE", "degrees"),
          lon: this.read("PLANE LONGITUDE", "degrees"),
        };
      }
      if (onGround) {
        this.airborneSince = null;
      } else {
        this.stayedUp(zulu, running, flies);
        if (flies) {
          this.flewOn();
        }
        this.rose = this.rose || agl >= TAKEOFF_AGL_FT;
      }

      // Also without a takeoff, for a flight started in the air.
      const landed = !!prev && !prev.onGround && onGround && this.flown;
      if (landed) {
        this.times.landing = zulu;
        this.landings++;
        this.ground = { landing: this.landings, stayed: false, turned: false };
        this.stillSince = null;
      }
      this.ran = this.ran || running;
      if (onGround) {
        this.flown = false;
        this.takeBack(gs);
        this.standsOrTaxies(zulu, gs, running);
        this.turnsAround(zulu, gs, running);
      }
      return landed;
    }

    /**
     * Notes at zulu that an engine runs, none having before, see blockTimes.
     * @param {number} zulu
     */
    engineStarted(zulu) {
      // After an engine stop or on blocks, as for another flight in the
      // same session: its own times, and its own pilot log.
      if (this.times.engineStop !== null || this.times.onBlocks !== null) {
        this.restart();
        this.restarted(false);
      }
      if (this.times.engineStart === null) {
        this.times.engineStart = zulu;
      }
    }

    /**
     * Off the ground at zulu, see blockTimes: lifting off is moving off, at
     * airborneSince, as a helicopter may without taxiing, once the aircraft
     * flies, see flies, or stayed up for STAND_S: not as the sim's ground
     * flag drops for a moment, e.g. as it settles or as the flight starts.
     * The stand before then ends, also as one on blocks for a turnaround,
     * see standsOrTaxies, and the next starts as it stands again.
     * @param {number} zulu
     * @param {boolean} running
     * @param {boolean} flies
     */
    stayedUp(zulu, running, flies) {
      const since = this.airborneSince;
      if (
        since !== null &&
        !this.lifted &&
        (flies || secondsBetween(since, zulu) >= STAND_S)
      ) {
        this.lifted = true;
        this.movedOff(since, running);
        if (this.turnaround(since, running)) {
          this.nextOffBlocks = since;
        }
        this.stopSince = null;
      }
    }

    /**
     * Notes the takeoff of the aircraft as it flies, see flies, and starts
     * the times anew for a next flight, see blockTimes.
     */
    flewOn() {
      const since = this.airborneSince;
      if (this.ground && this.ground.turned && this.times.landing !== null) {
        // The next flight after a turnaround, no engine seen to start
        // since: its own times, and its own pilot log.
        this.restart();
        this.airborneSince = since;
        this.lifted = true;
        this.restarted(false, true);
      }
      this.flown = true;
      // Flies again: the stand after the landing, if any, is over.
      this.ground = null;
      if (this.liftOff) {
        this.takeoffs.push(this.liftOff);
        this.liftOff = null;
      }
      if (since === null) {
        this.airStart = this.airStart || this.times.takeoff === null;
        return;
      }
      if (this.nextOffBlocks !== null) {
        // The next flight, the engines kept running since the last: its
        // own times, and its own pilot log.
        const off = this.nextOffBlocks;
        this.restart();
        this.airborneSince = since;
        this.lifted = true;
        this.flown = true;
        this.flightTakeoff = this.takeoffs.length - 1;
        this.restarted(true);
        this.times.offBlocks = off;
      }
      const t = this.times;
      // Not after a landing of a flight started in the air, e.g. a
      // bounce or a touch and go: its takeoff came before it.
      if (t.takeoff === null && !this.airStart) {
        t.takeoff = since;
        this.rose = false;
      }
      // A touch and go, a bounce: the landing is the next one.
      t.landing = null;
      t.onBlocks = null;
      t.engineStop = null;
    }

    /**
     * Takes in the takeoff of the flight in the air, as SkyDemonConnect saw
     * it, null for none: where this began to look only in the air, as the EFB
     * app that starts as the pilot opens the tablet. It is this flight's
     * takeoff then, as one seen, but that nothing is known of the way since.
     * @param {ServerTakeoff | null} takeoff
     */
    tookOff(takeoff) {
      const { times, prev, clock } = this;
      if (
        !takeoff ||
        !this.airStart ||
        !clock ||
        !prev ||
        prev.onGround ||
        times.takeoff !== null
      ) {
        return;
      }
      const { lat, lon, landings } = takeoff;
      times.takeoff = timeOfDay(clock.zulu - takeoff.agoSec);
      this.airStart = false;
      this.rose = true;
      this.told = { lat, lon, landings };
      this.takeoffs.unshift({ lat, lon });
    }

    /**
     * Takes back the takeoff and its landing as the aircraft slows to taxi
     * after a hop, e.g. a takeoff rejected right after the lift-off: one of
     * HOP_S at most that never got TAKEOFF_AGL_FT up. The flight's takeoff is
     * the next one then. Only its times: ground, landings and takeoffs keep
     * it, as the aircraft did fly.
     * @param {number} gs
     */
    takeBack(gs) {
      const t = this.times;
      if (
        gs < TAXI_KT &&
        !this.rose &&
        t.takeoff !== null &&
        t.landing !== null &&
        secondsBetween(t.takeoff, t.landing) <= HOP_S
      ) {
        t.takeoff = null;
        t.landing = null;
      }
    }

    /**
     * Notes when the aircraft, on the ground after a landing, came on blocks
     * and stopped its engines, see blockTimes.
     * @param {number} zulu
     * @param {number} gs
     * @param {boolean} running
     */
    standsOrTaxies(zulu, gs, running) {
      const t = this.times;
      if (t.landing === null) {
        return;
      }
      if (gs < STANDING_KT) {
        if (this.stopSince === null) {
          this.stopSince = zulu;
        }
        if (
          t.onBlocks === null &&
          secondsBetween(this.stopSince, zulu) >= STAND_S
        ) {
          t.onBlocks = this.stopSince;
        }
      } else if (gs > MOVING_KT || t.onBlocks === null) {
        // Only a stop for taxiing, unless the next takeoff tells that a
        // long one was a turnaround: off blocks is then when the
        // aircraft moved off after the last such stand, see turnaround,
        // not after a shorter stop since, e.g. a run-up.
        if (this.turnaround(zulu, running)) {
          this.nextOffBlocks = zulu;
        }
        this.stopSince = null;
        t.onBlocks = null;
      }
      if (running) {
        t.engineStop = null;
      } else if (this.prev && this.prev.running) {
        t.engineStop = zulu;
      }
    }

    /**
     * Notes whether the aircraft, on the ground after a landing, stands on
     * blocks with every engine stopped: a turnaround, until it flies again,
     * also once an engine starts since, for the next flight. Of an aircraft
     * whose engines were never seen running in the flight, e.g. an electric
     * one MSFS shows none of, or a glider, that tells nothing: once it stood
     * still for PARKED_S with its parking brake set, or for STILL_S without,
     * see stillStand. On blocks, as the block times have it, but by
     * stillSince, see forgetLegs.
     * @param {number} zulu
     * @param {number} gs
     * @param {boolean} running
     */
    turnsAround(zulu, gs, running) {
      const g = this.ground;
      if (!g) {
        return;
      }
      if (gs < TAXI_KT) {
        g.stayed = true;
      }
      if (gs < STANDING_KT) {
        if (this.stillSince === null) {
          this.stillSince = zulu;
        }
      } else if (gs > MOVING_KT || this.standing(zulu) < STAND_S) {
        this.stillSince = null;
      }
      if (
        !g.turned &&
        this.standing(zulu) >= STAND_S &&
        !running &&
        (this.ran || this.stillStand(zulu))
      ) {
        g.turned = true;
      }
    }

    /**
     * How long the aircraft has stood still after the last landing, see
     * stillSince, at zulu, in seconds: -1 while it moves.
     * @param {number} zulu
     */
    standing(zulu) {
      return this.stillSince === null
        ? -1
        : secondsBetween(this.stillSince, zulu);
    }

    /**
     * Notes off blocks at at, the aircraft moving off, taxiing or lifting
     * off, see blockTimes. Started on the runway with the engines running,
     * only after an engine start seen: the takeoff roll would be. At
     * parking, also with them running, as MSFS starts one ready to taxi.
     * Not after a landing or as it lands, as for a flight started in the
     * air.
     */
    movedOff(at, running) {
      const t = this.times;
      if (
        running &&
        (t.engineStart !== null || this.runwayStart === false) &&
        t.offBlocks === null &&
        t.takeoff === null &&
        t.landing === null &&
        !this.flown
      ) {
        t.offBlocks = at;
      }
    }

    /**
     * Whether the aircraft, on blocks, stands as for a turnaround where its
     * engines tell nothing, see turnsAround, at zulu: still for PARKED_S
     * with its parking brake set, or for STILL_S without, as a Velis
     * parked without it; not a stop at a holding point, as a short one
     * with the brake set, or a long one without.
     * @param {number} zulu
     */
    stillStand(zulu) {
      const s = this.standing(zulu);
      return (
        s >= STILL_S ||
        (s >= PARKED_S && this.read("BRAKE PARKING POSITION", "bool") > 0)
      );
    }

    /**
     * Whether the aircraft moving off at zulu may be off blocks for the
     * next flight: on blocks after a stand of TURNAROUND_S, the engines
     * running. Not a shorter stop after such a stand, e.g. a run-up at
     * the holding point, which leaves off blocks where it was.
     */
    turnaround(zulu, running) {
      return (
        this.times.onBlocks !== null &&
        running &&
        this.stopSince !== null &&
        secondsBetween(this.stopSince, zulu) >= TURNAROUND_S
      );
    }
  }

  /** sec, in seconds, as a UTC time of day, from 0 up to a day. */
  function timeOfDay(sec) {
    return ((sec % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY;
  }

  /**
   * at, a UTC time of day noted, once the sim's was set by by, null
   * without: see Blocks.followClock.
   * @param {number | null} at
   * @param {number} by
   */
  function withClock(at, by) {
    return at === null ? null : timeOfDay(at + by);
  }

  /**
   * Seconds from one UTC time of day to another, over midnight too. To
   * one less than CLOCK_SET_S before it, it is 0, not nearly a day: the
   * sim's UTC may go back so little unnoticed, see Blocks.followClock.
   */
  function secondsBetween(from, to) {
    const s = timeOfDay(to - from);
    return s > SECONDS_PER_DAY - CLOCK_SET_S ? 0 : s;
  }
  // ---- end shared: blocks ----
