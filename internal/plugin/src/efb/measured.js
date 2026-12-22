  // ---- Measured in flight ------------------------------------------------

  /**
   * What a stretch of steady cruise measured, see Measured.gather: altFt
   * the altitude indicated, to 100 ft, kt the true airspeed, kias the
   * indicated one, gph the fuel burnt in gallons an hour, by what the
   * tanks lost, flowGph the engines' fuel flow meanwhile, 0 without, and
   * minutes how long it took.
   * @typedef {{ altFt: number, kt: number, kias: number, gph: number, flowGph: number, minutes: number }} CruiseLevel
   */

  /**
   * What was planned for the flight flown: its time in seconds and its
   * fuel in the route's unit, each null where not known.
   * @typedef {{ sec: number | null, fuel: number | null }} FlightPlanned
   */

  /**
   * The flight after its landing, as the page sums it up, see landedHtml:
   * planned what the route planned, null unless it was flown, see
   * Measured.arrived; fuelGal the fuel used, null until the engines
   * stop, also before the landing, and where it isn't known; touchdownFpm
   * the rate of descent at the last touchdown, null without; levels the
   * cruise measured; route the one planned is of, else the route followed
   * last, null without one, for its units and its cruise profile;
   * lbsPerGallon the fuel's weight.
   * @typedef {{ planned: FlightPlanned | null, fuelGal: number | null, touchdownFpm: number | null, levels: CruiseLevel[], route: ServerRoute | null, lbsPerGallon: number }} Flown
   */

  /**
   * The fuel on board watched from fob on, in gallons: used is what the
   * engines burnt since, unless changed: fuel was added, or taken out at
   * once, or fob was NaN, not known.
   */
  class FuelWatch {
    /** @param {number} fob */
    constructor(fob) {
      this.start = fob;
      this.last = fob;
      this.low = fob;
      this.changed = !Number.isFinite(fob);
    }

    /**
     * Looks at the fuel on board, fob, sec seconds after the look before,
     * with the engines' flow together in gallons an hour.
     * @param {number} fob
     * @param {number} flow
     * @param {number} sec
     */
    look(fob, flow, sec) {
      const burnt = (flow * sec) / 3600;
      if (
        !Number.isFinite(fob) ||
        fob > this.low + FUEL_TOLERANCE_GAL ||
        this.last - fob > FUEL_DROP_GAL + FUEL_DROP_FLOW * burnt
      ) {
        this.changed = true;
      }
      this.last = fob;
      this.low = Math.min(this.low, fob);
    }

    get used() {
      return this.start - this.last;
    }
  }

  /**
   * A minute of a flight, gathered as the seconds pass: the sums of each
   * figure by the seconds it held, and its lowest and highest altitude.
   */
  class CruiseMinute {
    /** @param {number} fob the fuel on board as it starts */
    constructor(fob) {
      this.fuel = new FuelWatch(fob);
      this.sec = 0;
      this.sums = { alt: 0, tas: 0, ias: 0, flow: 0 };
      this.lowest = Infinity;
      this.highest = -Infinity;
    }

    /** Whether the aircraft held its altitude and nobody changed its fuel. */
    get level() {
      return (
        !this.fuel.changed &&
        this.highest - this.lowest <= 2 * STEADY_FT &&
        this.sums.tas / this.sec >= MIN_LIVE_KT
      );
    }
  }

  /**
   * What the EFB app measures of a flight, in one place, for the flight's
   * summary and the cruise measured: looked at each second after the
   * Tracker, by whose block times a flight starts, lands and ends. It only
   * reads the sim. read is SimVar.GetSimVarValue, or one for tests.
   *
   * The cruise comes from stretches of level flight: minutes of the sim's
   * time, each at one altitude within STEADY_FT, one after the other,
   * whose altitude, true airspeed and fuel flow stay those of the stretch
   * so far. The first of another starts the next stretch. One of
   * CRUISE_MIN_S or more is measured. The climb isn't: its rate hangs on
   * the weight, the power, the speed flown and the air's own rise and
   * fall, none of which a flight holds for long. The levels measured go to
   * SkyDemonConnect once landed, see LevelKeeper.
   */
  class Measured {
    /** @param {(name: string, unit: string) => any} read */
    constructor(read) {
      this.read = read;
      /** @type {Subject<Flown | null>} */
      this.flown = sdk.Subject.create(null);
      /** @type {BlockTimes | null} */
      this.times = null;
      this.startOver();
      // nextFuel watches the fuel since the aircraft moved off for what may
      // be its next flight, at nextFrom, see Blocks.nextOffBlocks.
      /** @type {FuelWatch | null} */
      this.nextFuel = null;
      /** @type {number | null} */
      this.nextFrom = null;
      // touchedBefore is what the sim's note of the last touchdown held in the
      // air, null before that: still of an earlier one, see touchdown.
      /** @type {number | null} */
      this.touchedBefore = null;
      this.keeper = new LevelKeeper();
    }

    /** For a new flight, as its block times start over. */
    startOver() {
      // fuel watches the fuel since the first look with an engine running.
      /** @type {FuelWatch | null} */
      this.fuel = null;
      // last is the look before, null before one; minute the one being
      // gathered; stretch the minutes before it that go together, and
      // levels what the stretches measured.
      /** @type {{ zulu: number, fob: number } | null} */
      this.last = null;
      /** @type {CruiseMinute | null} */
      this.minute = null;
      /** @type {CruiseStretch | null} */
      this.stretch = null;
      /** @type {CruiseStretch[]} */
      this.stretches = [];
      // details is the route followed in the air last, as the page has it.
      /** @type {RouteDetails | null} */
      this.details = null;
      // taken is the one the flight took off with, at its start: still it
      // as another is saved or picked in the air, e.g. the way back.
      /** @type {RouteDetails | null} */
      this.taken = null;
      // landed: it touched down, and more: it climbed away again after
      // that, e.g. after a touch and go, so that this flight is more than
      // a single route's.
      this.landed = false;
      this.more = false;
      this.flown.set(null);
    }

    /**
     * Looks at the aircraft, right after tracker did, with d, the route
     * the page shows as this flight's, null without.
     * @param {Tracker} tracker
     * @param {RouteDetails | null} d
     */
    tick(tracker, d) {
      const blocks = tracker.blocks;
      const t = tracker.times;
      if (!blocks.prev || !blocks.clock) {
        return;
      }
      const { running, onGround } = blocks.prev;
      const zulu = blocks.clock.zulu;
      // With unlimited fuel, the tanks don't say what the engines burn.
      const fob = tracker.unlimited
        ? NaN
        : this.read("FUEL TOTAL QUANTITY", "gallons");
      // As the pilot sets the sim's clock, the times noted move with it,
      // as the block times do: only what the flight took counts.
      const set = blocks.clockSet;
      if (set) {
        this.nextFrom = withClock(this.nextFrom, set);
        if (this.last) {
          this.last.zulu = timeOfDay(this.last.zulu + set);
        }
      }
      const held = this.nextFuel;
      if (t !== this.times) {
        this.times = t;
        this.startOver();
        // Taken off again with the engines kept running: from where the
        // aircraft moved off, as the block times.
        if (t.takeoff !== null && held) {
          this.fuel = held;
        }
      }
      const before = this.last;
      const sec = before ? secondsBetween(before.zulu, zulu) : 0;
      if (this.fuel && t.engineStop === null) {
        this.fuel.look(fob, tracker.flowNow, sec);
      } else if (!this.fuel && running) {
        this.fuel = new FuelWatch(fob);
      }
      if (blocks.nextOffBlocks === null) {
        this.nextFuel = null;
      } else if (held && this.nextFrom === blocks.nextOffBlocks) {
        held.look(fob, tracker.flowNow, sec);
      } else {
        this.nextFuel = new FuelWatch(fob);
      }
      this.nextFrom = blocks.nextOffBlocks;

      const flying = !onGround && blocks.flown;
      if (flying && d && tracker.routeId === d.route.id) {
        this.details = d;
        // Not another that keeps its takeoff, see Tracker.newRoute.
        const other = !!this.taken && this.taken.route.id !== d.route.id;
        if (!other && t.takeoff !== null && tracker.passed[0] === t.takeoff) {
          this.taken = d;
        }
      }
      this.landed = this.landed || t.landing !== null;
      // Not in a bounce, whose touchdown before it may be the last noted.
      if (
        !onGround &&
        this.read("PLANE ALT ABOVE GROUND", "feet") >= TAKEOFF_AGL_FT
      ) {
        this.touchedBefore = this.touchdownFps();
        this.more = this.landed;
      }
      if (!flying || !running || !before || sec > CRUISE_GAP_S) {
        this.endStretch();
      } else if (sec > 0) {
        this.gather(before.fob, fob, tracker.flowNow, sec);
      }
      this.last = { zulu, fob };
      this.sumUp(tracker, zulu);
      this.keeper.tick();
    }

    /**
     * Adds the sec seconds since the look before to the minute, its fuel
     * on board from to fob.
     */
    gather(from, fob, flow, sec) {
      const read = this.read;
      const m = this.minute || new CruiseMinute(from);
      this.minute = m;
      const alt = read("INDICATED ALTITUDE", "feet");
      m.fuel.look(fob, flow, sec);
      m.sec += sec;
      m.sums.alt += alt * sec;
      m.sums.tas += read("AIRSPEED TRUE", "knots") * sec;
      m.sums.ias += read("AIRSPEED INDICATED", "knots") * sec;
      m.sums.flow += flow * sec;
      m.lowest = Math.min(m.lowest, alt);
      m.highest = Math.max(m.highest, alt);
      if (m.sec < CRUISE_MINUTE_S) {
        return;
      }
      this.minute = null;
      if (!m.level) {
        this.stretch = null;
      } else if (this.stretch && this.stretch.takes(m)) {
        this.stretch.add(m);
      } else {
        this.stretch = new CruiseStretch(m);
      }
      const s = this.stretch;
      if (s && s.sec >= CRUISE_MIN_S && !this.stretches.includes(s)) {
        this.stretches.push(s);
      }
    }

    /** The cruise ends here: what was gathered of a minute doesn't count. */
    endStretch() {
      this.minute = null;
      this.stretch = null;
    }

    /**
     * Sums up the flight once it landed for good, see Landed.stayed, not
     * at a touch and go, and the fuel used once its engines stopped, and
     * forgets it as the aircraft flies again.
     * @param {Tracker} tracker
     * @param {number} zulu
     */
    sumUp(tracker, zulu) {
      const t = tracker.times;
      const was = this.flown.get();
      if (t.landing === null) {
        this.flown.set(null);
        return;
      }
      if (!was) {
        const ground = tracker.blocks.ground;
        if (
          ground &&
          ground.stayed &&
          secondsBetween(t.landing, zulu) >= LANDED_S
        ) {
          const levels = this.levels();
          this.keeper.keep(levels);
          const d = this.arrived(tracker);
          this.flown.set({
            planned: d && plannedFor(d, t),
            fuelGal: null,
            touchdownFpm: this.touchdown(),
            levels,
            route: (d || this.details || { route: null }).route,
            lbsPerGallon: this.read("FUEL WEIGHT PER GALLON", "pounds"),
          });
        }
        return;
      }
      // Stopped in the air, e.g. of a motor glider, they have no engine
      // stop in the block times.
      const { prev } = tracker.blocks;
      const stopped = t.engineStop !== null || (!!prev && !prev.running);
      if (was.fuelGal === null && stopped) {
        const fuel = this.fuel;
        if (t.takeoff !== null && fuel && !fuel.changed && fuel.used > 0) {
          this.flown.set(Object.assign({}, was, { fuelGal: fuel.used }));
        }
      }
    }

    /**
     * The route the flight was flown by, see taken, null unless from its
     * start to its destination, where the aircraft landed: its start being
     * the flight's own takeoff, and the aircraft not having climbed away
     * from another landing, see more, at a touch and go or after a stop too
     * short for block times of its own, see TURNAROUND_S: the flight is
     * longer than it then. The leg flown tells that it was flown to its
     * end; once another came in the air, only where that isn't its start
     * too.
     * @param {Tracker} tracker
     * @returns {RouteDetails | null}
     */
    arrived(tracker) {
      const d = this.taken;
      if (!d || !d.legs || this.more) {
        return null;
      }
      const pts = d.route.points;
      const end = pts[pts.length - 1];
      const off = distanceM(
        this.read("PLANE LATITUDE", "degrees"),
        this.read("PLANE LONGITUDE", "degrees"),
        end.lat,
        end.lon,
      );
      const toEnd =
        tracker.routeId === d.route.id
          ? tracker.legIndex === pts.length - 1
          : distanceM(pts[0].lat, pts[0].lon, end.lat, end.lon) > NEAR_START_M;
      return toEnd && off <= NEAR_START_M ? d : null;
    }

    /**
     * The rate of descent at the last touchdown, in feet a minute, by the
     * sim's own note of it: null where it has none, or still an earlier
     * one's, e.g. as MSFS moved the aircraft to the ground. UNCONFIRMED in
     * the sim: its sign, left out here, and that it is there within
     * LANDED_S.
     */
    touchdown() {
      const fps = this.touchdownFps();
      const fpm = Math.abs(fps) * 60;
      return fps !== this.touchedBefore && fpm >= 1 && fpm < Infinity
        ? fpm
        : null;
    }

    /** The sim's note of the last touchdown, in feet a second. */
    touchdownFps() {
      return Number(
        this.read("PLANE TOUCHDOWN NORMAL VELOCITY", "feet per second"),
      );
    }

    /**
     * The cruise measured, by altitude: at altitudes within LEVEL_APART_FT
     * of each other the one of the longest stretch, and of more than
     * MAX_LEVELS those.
     * @returns {CruiseLevel[]}
     */
    levels() {
      /** @type {CruiseLevel[]} */
      const out = [];
      this.stretches
        .map((s) => s.measured())
        .filter((l) => l !== null)
        .sort((a, b) => b.minutes - a.minutes)
        .forEach((l) => {
          if (out.every((o) => Math.abs(o.altFt - l.altFt) > LEVEL_APART_FT)) {
            out.push(l);
          }
        });
      return out.slice(0, MAX_LEVELS).sort((a, b) => a.altFt - b.altFt);
    }
  }

  /**
   * What d's route planned for the flight of block times t: the pilot
   * log's totals, in still air, the fuel with the taxi fuel where the
   * aircraft taxied out.
   * @param {RouteDetails} d
   * @param {BlockTimes} t
   * @returns {FlightPlanned}
   */
  function plannedFor(d, t) {
    const fuel = d.legs.fuel;
    const taxi = t.offBlocks === null ? 0 : taxiFuel(d.route);
    return { sec: d.legs.sec, fuel: fuel === null ? null : fuel + taxi };
  }

  /** Minutes of cruise that go together, see Measured, from the first on. */
  class CruiseStretch {
    /** @param {CruiseMinute} first */
    constructor(first) {
      this.sec = 0;
      this.used = 0;
      this.sums = { alt: 0, tas: 0, ias: 0, flow: 0 };
      this.add(first);
    }

    /** Whether m goes on as the stretch so far. */
    takes(m) {
      const mean = (of, name) => of.sums[name] / of.sec;
      const near = (name, share) =>
        Math.abs(mean(m, name) - mean(this, name)) <= share * mean(this, name);
      return (
        Math.abs(mean(m, "alt") - mean(this, "alt")) <= STEADY_FT &&
        near("tas", STEADY_TAS) &&
        near("flow", STEADY_FLOW)
      );
    }

    /** @param {CruiseMinute} m */
    add(m) {
      this.sec += m.sec;
      this.used += m.fuel.used;
      for (const name of Object.keys(this.sums)) {
        this.sums[name] += m.sums[name];
      }
    }

    /**
     * What the stretch measured: null below sea level, which SkyDemon has
     * no level for, and where the tanks lost nothing, e.g.
     * with unlimited fuel, or not what the engines' fuel flow says, by
     * more than FLOW_FACTOR.
     * @returns {CruiseLevel | null}
     */
    measured() {
      const mean = (name) => this.sums[name] / this.sec;
      const gph = (this.used / this.sec) * 3600;
      const flowGph = mean("flow");
      const altFt = Math.round(mean("alt") / 100) * 100;
      if (
        !(altFt >= 0) ||
        !(gph > 0) ||
        (flowGph > 0 &&
          (gph > flowGph * FLOW_FACTOR || gph * FLOW_FACTOR < flowGph))
      ) {
        return null;
      }
      return {
        altFt,
        kt: mean("tas"),
        kias: mean("ias"),
        gph,
        flowGph,
        minutes: Math.floor(this.sec / 60),
      };
    }
  }

  /**
   * Hands the cruise measured to SkyDemonConnect, which keeps it for
   * Create SkyDemon aircraft, see MEASURED_URL: once per landing, and again
   * every KEEP_RETRY_MS while it doesn't answer, KEEP_TRIES times at most.
   * The page doesn't wait for it.
   */
  class LevelKeeper {
    constructor() {
      // body is what is yet to be taken, null without; running: it is
      // being asked; tries how often it was, and at when it may be again,
      // in milliseconds since 1970.
      /** @type {string | null} */
      this.body = null;
      this.running = false;
      this.tries = 0;
      this.at = 0;
    }

    /**
     * levels of the aircraft in the sim to be kept, instead of any before.
     * @param {CruiseLevel[]} levels
     */
    keep(levels) {
      if (levels.length === 0) {
        return;
      }
      /** @type {MeasuredCruise} */
      const post = {
        title: sentText("TITLE"),
        levels: levels.map((l) => ({
          altFt: l.altFt,
          kt: l.kt,
          gph: l.gph,
          minutes: l.minutes,
        })),
      };
      this.body = JSON.stringify(post);
      this.tries = 0;
      this.at = 0;
    }

    /** Asks SkyDemonConnect, where it is time to. */
    tick() {
      if (this.body !== null && !this.running && Date.now() >= this.at) {
        this.running = true;
        this.at = Date.now() + KEEP_RETRY_MS;
        this.tries++;
        this.ask(this.body).then(() => {
          this.running = false;
        });
      }
    }

    /** tick's request, which never throws. */
    async ask(body) {
      let again = true;
      try {
        const answer = await postProven(
          MEASURED_URL,
          "measured",
          KEEP_MS,
          body,
        );
        // Any other refusal stays one, e.g. an older SkyDemonConnect's.
        again = answer.status === 429 || answer.status === 503;
        if (!answer.ok) {
          throw refusedError(answer, "measured");
        }
      } catch (e) {
        console.log(
          "[SkyDemonConnect] the cruise measured wasn't kept on the PC: " +
            errorText(e),
        );
      }
      // Not one measured since.
      if (this.body === body && (!again || this.tries >= KEEP_TRIES)) {
        this.body = null;
      }
    }
  }
