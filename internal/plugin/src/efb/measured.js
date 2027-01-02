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
   * What was planned for the flight flown: its time in seconds, its fuel
   * in the route's unit, of which taxi is to taxi, and its distance, each null
   * where not known.
   * @typedef {{ sec: number | null, fuel: number | null, taxi: number, nm: number | null }} FlightPlanned
   */

  /**
   * The flight as of a look at it: zulu the sim's UTC, fob the fuel on
   * board in gallons, NaN where not known, and, added up from look to look
   * since the app began to look, sec the time, nm the way over the ground
   * and air the way through the air, climbSec and climbAir the time and the
   * way through the air of what it climbed, pausedSec the time in an
   * active pause, and gaps how often it wasn't looked at for longer than
   * CRUISE_GAP_S, or the sim had no speed, -1 at a takeoff it didn't see,
   * see Measured.unseen.
   * @typedef {{ zulu: number, fob: number, sec: number, nm: number, air: number, climbSec: number, climbAir: number, pausedSec: number, gaps: number }} Look
   */

  /**
   * Why a flight, or its way between two points, took longer than planned,
   * in seconds, below 0 what made it shorter, see timeParts.
   * @typedef {{ wind: number, way: number, climb: number, speed: number, paused: number }} TimeParts
   */

  /**
   * A point of the route flown, planned and flown: name and full its names,
   * sec when the aircraft passed it, in seconds after the takeoff, and gal
   * the fuel on board there, each null where not known, plan and left what
   * the route planned for both, left in its unit, null without, and parts
   * why it took longer from the point passed before, null without.
   * @typedef {{ name: string, full: string, sec: number | null, gal: number | null, plan: number, left: number | null, parts: TimeParts | null }} PointFlown
   */

  /**
   * A landing: ago how many seconds before the last one, fpm the rate of
   * descent at the touchdown, the hardest one of a bounce, kias the airspeed
   * indicated right before the first, and cross and head the wind across and
   * from ahead then, in knots, head below 0 from behind: each null where not
   * known. notes are the sim's of its touchdowns with a rate, in order, whose
   * spots may be found only later, see touchedAt.
   * @typedef {{ ago: number, fpm: number | null, kias: number | null, cross: number | null, head: number | null, notes: TouchdownNote[] }} Landing
   */

  /**
   * A landing as it is noted: sec when, the last touchdown of a bounce, see
   * Look, noted whether the log has it, see noteLanding, the rest as of
   * Landing.
   * @typedef {Omit<Landing, "ago" | "fpm"> & { sec: number, noted: boolean }} LandingNoted
   */

  /**
   * The flight after its landing, as the page sums it up, see landedHtml:
   * planned what the route planned, null unless it was flown, see
   * Measured.arrived; fuelGal the fuel used so far, until the engines stop,
   * null where it isn't known, and flowGal what the engines' fuel flow
   * makes of it, 0 without; nm how far it flew, null where not known;
   * takeoff how its takeoff went, null where that isn't told, see takeoffOf;
   * landings its landings, in order; levels the cruise measured; parts why
   * it took longer than planned, and points the route's points, each null
   * where not known; route the one planned is of, else the route followed
   * last, null without one, for its units and its cruise profile;
   * lbsPerGallon the fuel's weight.
   * @typedef {{ planned: FlightPlanned | null, fuelGal: number | null, flowGal: number, nm: number | null, takeoff: TakenOff | null, landings: Landing[], levels: CruiseLevel[], parts: TimeParts | null, points: PointFlown[] | null, route: ServerRoute | null, lbsPerGallon: number }} Flown
   */

  /**
   * The fuel on board watched from fob on, in gallons: used is what the
   * engines burnt since, unless changed: fuel was added, or taken out at
   * once, or fob was NaN, not known; flowed what their fuel flow makes of
   * it.
   */
  class FuelWatch {
    /** @param {number} fob */
    constructor(fob) {
      this.start = fob;
      this.last = fob;
      this.low = fob;
      this.flowed = 0;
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
      this.flowed += burnt;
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
   * SkyDemonConnect once landed, see LevelKeeper. airport looks up the
   * sim's airport at a touchdown and a takeoff, needed says what the landing
   * there needed, see findSpot, and leaving what the takeoff did.
   */
  class Measured {
    /**
     * @param {(name: string, unit: string) => any} read
     * @param {(at: { lat: number, lon: number }) => Promise<any>} [airport]
     * @param {() => LandingNeeds[]} [needed]
     * @param {() => Leaving} [leaving]
     */
    constructor(
      read,
      airport = () => Promise.resolve(null),
      needed = () => [],
      leaving = () => ({ rotates: [], ends: [] }),
    ) {
      this.read = read;
      this.airport = airport;
      this.needed = needed;
      this.flown = /** @type {Subject<Flown | null>} */ (
        sdk.Subject.create(null)
      );
      /** @type {BlockTimes | null} */
      this.times = null;
      this.startOver();
      // nextFuel watches the fuel since the aircraft moved off for what may
      // be its next flight, at nextFrom, see Blocks.nextOffBlocks.
      /** @type {FuelWatch | null} */
      this.nextFuel = null;
      /** @type {number | null} */
      this.nextFrom = null;
      // note is the sim's of the last touchdown, as of the last look at it, in
      // the air still of an earlier one, see touchdown.
      this.note = touchdownNote(() => NaN);
      // wayIn keeps the way in, for how the approach went, see approachTo.
      this.wayIn = new WayIn(read);
      // takeoffs watches for the takeoffs, of which run is the flight's.
      this.takeoffs = new TakeoffWatch(read, () =>
        Object.assign({ needs: leaving() }, this.runwayWind()),
      );
      // looks are the last looks at the way flown, see lookAt, and place
      // where the aircraft was at the last; kias the airspeed indicated as
      // of the last look in the air, null before one, and touchdowns how
      // often the aircraft had touched down by then, see Blocks.landings.
      /** @type {Look[]} */
      this.looks = [];
      this.place = "";
      /** @type {number | null} */
      this.kias = null;
      this.touchdowns = 0;
      // firstTakeoff is the flight's own first one in Blocks.takeoffs.
      this.firstTakeoff = 0;
      // offAt is when the aircraft was first seen in the air since it touched
      // the ground, see Look.sec, null on it, and air for how long it was seen
      // there, or was before it touched down last, and notedAt when that was,
      // null for a landing's first: see touchdown.
      /** @type {number | null} */
      this.offAt = null;
      this.air = 0;
      /** @type {number | null} */
      this.notedAt = null;
      this.keeper = new LevelKeeper();
    }

    /** For a new flight, as its block times start over. */
    startOver() {
      // fuel watches the fuel since the first look with an engine running.
      /** @type {FuelWatch | null} */
      this.fuel = null;
      // minute is the one being gathered; stretch the minutes before it
      // that go together, and levels what the stretches measured.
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
      // landings are its landings, and up: it climbed away again after the
      // last one, e.g. after a touch and go, so that the next is another;
      // stood: copies of those at the flight's start or once it landed for
      // good, see sumUp, null once it climbed away since, as a skip on the
      // takeoff run before that is no landing: see touchDown.
      /** @type {LandingNoted[]} */
      this.landings = [];
      this.up = false;
      /** @type {LandingNoted[] | null} */
      this.stood = [];
      // off and on are the looks at the takeoff and the last touchdown,
      // null before; at those at the points of the route it took off with,
      // see taken, by their index, null where it didn't pass them, itself
      // null once the route followed in the air lacks one of them; places
      // are the points' indices in the route followed, of the ID placesOf,
      // see notePoints.
      /** @type {Look | null} */
      this.off = null;
      /** @type {Look | null} */
      this.on = null;
      /** @type {(Look | null)[] | null} */
      this.at = [];
      // run is its takeoff, the first after which it climbed, climbed whether
      // it did, and takeoff how it went, null until that is known, see
      // lookAtTakeoff.
      /** @type {TakeoffRun | null} */
      this.run = null;
      this.climbed = false;
      /** @type {TakenOff | null} */
      this.takeoff = null;
      /** @type {number[] | null} */
      this.places = null;
      /** @type {string | null | undefined} */
      this.placesOf = null;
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
      // As the pilot sets the sim's clock, what is still compared with it
      // moves with it, as the block times do: only what the flight took
      // counts, as sec of each look has it.
      const set = blocks.clockSet;
      if (set) {
        this.nextFrom = withClock(this.nextFrom, set);
        this.looks.forEach((l) => (l.zulu = timeOfDay(l.zulu + set)));
      }
      const held = this.nextFuel;
      if (t !== this.times) {
        this.times = t;
        this.startOver();
        this.firstTakeoff =
          blocks.takeoffs.length - (t.takeoff === null ? 0 : 1);
        // Taken off again with the engines kept running: from where the
        // aircraft moved off, as the block times.
        if (t.takeoff !== null && held) {
          this.fuel = held;
        }
      }
      if (this.off && t.takeoff === null) {
        this.forgetHop(blocks);
      }
      const before = this.looks[this.looks.length - 1];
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
      const now = this.look(tracker, zulu, fob);

      const flying = !onGround && blocks.flown;
      if (flying && d && tracker.routeId === d.route.id) {
        this.details = d;
        // Not another that keeps its takeoff, see Tracker.newRoute.
        const other = !!this.taken && this.taken.route.id !== d.route.id;
        if (!other && t.takeoff !== null && tracker.passed[0] === t.takeoff) {
          this.taken = d;
        }
      }
      if (this.off === null && t.takeoff !== null) {
        this.off = blocks.told
          ? this.unseen(t.takeoff, now)
          : this.lookAt(t.takeoff);
      }
      this.notePoints(tracker);
      this.wayIn.look(now.sec, onGround, tracker.gps.next);
      this.lookAtTakeoff(t, now.sec, onGround);
      this.touchDown(blocks, now, onGround);
      if (!flying || !running || !before || sec > CRUISE_GAP_S) {
        this.endStretch();
      } else if (now.pausedSec > before.pausedSec) {
        // Whatever the speeds say in an active pause, it is no cruise: the
        // minute begun doesn't count, what came before it does.
        this.minute = null;
      } else if (sec > 0) {
        this.gather(before.fob, fob, tracker.flowNow, sec);
      }
      this.sumUp(tracker, zulu);
      this.keeper.tick();
    }

    /**
     * Forgets the takeoff and the landing of a hop, which were none, see
     * Blocks.takeBack: the flight starts with the next takeoff. The fuel used
     * counts on.
     * @param {Blocks} blocks
     */
    forgetHop(blocks) {
      const { fuel } = this;
      this.startOver();
      this.fuel = fuel;
      this.firstTakeoff = blocks.takeoffs.length;
      this.touchdowns = blocks.landings;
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

    /**
     * Looks at the way flown, as of zulu, with the fuel on board fob: adds
     * what came since the look before to that, see Look. In an active pause
     * the sim's clock runs, but the aircraft stands still in the air: no
     * way then, whatever its speeds say. UNCONFIRMED in the sim: that they
     * stay what they were.
     * @param {Tracker} tracker
     * @param {number} zulu
     * @param {number} fob
     * @returns {Look}
     */
    look(tracker, zulu, fob) {
      const looks = this.looks;
      const was = looks[looks.length - 1] || {
        zulu,
        sec: 0,
        nm: 0,
        air: 0,
        climbSec: 0,
        climbAir: 0,
        pausedSec: 0,
        gaps: 0,
      };
      const sec = secondsBetween(was.zulu, zulu);
      const place = ["PLANE LATITUDE", "PLANE LONGITUDE"]
        .map((name) => this.read(name, "degrees"))
        .join();
      const { prev } = tracker.blocks;
      const paused = !!prev && !prev.onGround && place === this.place;
      this.place = place;
      const flew = (/** @type {string} */ name) =>
        paused ? 0 : (Number(this.read(name, "knots")) * sec) / 3600;
      let nm = flew("GROUND VELOCITY");
      let air = flew("AIRSPEED TRUE");
      // One that isn't a number would stay in every sum after it.
      const known = Number.isFinite(nm + air);
      if (!known) {
        nm = air = 0;
      }
      const climbs = !paused && tracker.climb >= CLIMB_FPM;
      const now = {
        zulu,
        fob,
        sec: was.sec + sec,
        nm: was.nm + nm,
        air: was.air + air,
        climbSec: was.climbSec + (climbs ? sec : 0),
        climbAir: was.climbAir + (climbs ? air : 0),
        pausedSec: was.pausedSec + (paused ? sec : 0),
        gaps: was.gaps + (sec > CRUISE_GAP_S || !known ? 1 : 0),
      };
      // Paused, the last one stands for all, so that they don't take the
      // place of those before.
      if (sec === 0) {
        looks.pop();
      }
      looks.push(now);
      while (looks.length > LOOKS_MAX || now.sec - looks[0].sec > LOOKS_S) {
        looks.shift();
      }
      return now;
    }

    /**
     * The look at the time zulu, the sim's UTC, of those kept: null where
     * none was near it.
     * @param {number} zulu
     * @returns {Look | null}
     */
    lookAt(zulu) {
      const off = (/** @type {Look} */ l) =>
        Math.min(timeOfDay(l.zulu - zulu), timeOfDay(zulu - l.zulu));
      const near = this.looks.reduceRight(
        (a, l) => (off(l) < off(a) ? l : a),
        this.looks[this.looks.length - 1],
      );
      return off(near) <= CRUISE_GAP_S ? near : null;
    }

    /**
     * The look there would have been at the takeoff at zulu that only
     * SkyDemonConnect saw, see Blocks.tookOff, as of now: its time alone, and
     * gaps as no other look has, so that no way or wind since is told.
     * @param {number} zulu
     * @param {Look} now
     * @returns {Look}
     */
    unseen(zulu, now) {
      const sec = now.sec - secondsBetween(zulu, now.zulu);
      return Object.assign({}, now, { zulu, sec, fob: NaN, gaps: -1 });
    }

    /**
     * Notes the looks at the points of the route taken off with as tracker
     * tells them passed, until the landing: also as it follows that one
     * saved again in the air, by its points. None once it follows one that
     * lacks any of them, e.g. the way back.
     * @param {Tracker} tracker
     */
    notePoints(tracker) {
      const d = this.taken;
      if (!d || !this.at || tracker.times.landing !== null) {
        return;
      }
      if (this.placesOf !== tracker.routeId) {
        this.placesOf = tracker.routeId;
        this.places = placesIn(d.route.points, tracker.points);
        if (!this.places) {
          this.at = null;
          return;
        }
      }
      const at = this.at;
      (this.places || []).forEach((k, i) => {
        const zulu = tracker.passed[k];
        at[i] = typeof zulu === "number" ? at[i] || this.lookAt(zulu) : null;
      });
    }

    /**
     * Notes the takeoff of the flight of block times t: not one that began in
     * the air, nor a touch and go's. Judges it once it is over, for the summary
     * too where that is shown already.
     * @param {BlockTimes} t
     * @param {number} sec
     * @param {boolean} onGround
     */
    lookAtTakeoff(t, sec, onGround) {
      const { takeoffs } = this;
      takeoffs.look(sec, onGround);
      const { run } = takeoffs;
      if (t.takeoff !== null && !this.climbed) {
        this.run = run;
        this.climbed =
          !onGround &&
          this.read("PLANE ALT ABOVE GROUND", "feet") >= TAKEOFF_AGL_FT;
      }
      const own = this.run;
      if (!own || !own.done) {
        return;
      }
      this.run = null;
      this.climbed = true;
      takeoffOf(this.read, this.airport, own).then((takeoff) => {
        // Not another flight's since.
        if (this.times !== t) {
          return;
        }
        this.takeoff = takeoff;
        const flown = this.flown.get();
        if (flown && takeoff) {
          this.flown.set(Object.assign({}, flown, { takeoff }));
        }
      });
    }

    /**
     * Notes the landings: each touchdown after the aircraft climbed to
     * TAKEOFF_AGL_FT is one, and the next ones, of a bounce, are the same
     * one's; those between a stand and the next climb are of the takeoff
     * run, and count only up to it, see stood. What the sim notes of its
     * touchdowns is gathered until the aircraft climbs away, see touchdown.
     * @param {Blocks} blocks
     * @param {Look} now
     * @param {boolean} onGround
     */
    touchDown(blocks, now, onGround) {
      const read = this.read;
      const { landings } = this;
      if (blocks.landings > this.touchdowns) {
        if (this.up || landings.length === 0) {
          landings.push(
            Object.assign(
              { sec: now.sec, notes: [], noted: false, kias: this.kias },
              this.runwayWind(),
            ),
          );
        } else {
          landings[landings.length - 1].sec = now.sec;
        }
        this.on = now;
        this.up = false;
      }
      this.touchdowns = blocks.landings;
      if (!onGround) {
        const kias = Number(read("AIRSPEED INDICATED", "knots"));
        this.kias = kias > 0 && kias < Infinity ? kias : null;
        if (read("PLANE ALT ABOVE GROUND", "feet") >= TAKEOFF_AGL_FT) {
          this.note = touchdownNote(read);
          this.notedAt = null;
          this.up = true;
          if (this.stood) {
            this.landings = this.stood;
            this.stood = null;
          }
          return;
        }
      }
      const note = landings.length > 0 && !this.up ? this.touchdown(now) : null;
      if (note) {
        // Anew: stood and the summary keep those they have.
        const last = landings[landings.length - 1];
        note.bounced = note.bounced && last.notes.length > 0;
        last.notes = last.notes.concat(note);
      }
      if (onGround) {
        this.offAt = null;
      } else {
        this.offAt = this.offAt === null || note ? now.sec : this.offAt;
        this.air = now.sec - this.offAt;
      }
    }

    /**
     * The wind across the way the aircraft rolls, from either side, and
     * from ahead, below 0 from behind, in knots: null below
     * WIND_TRACK_KT, or where the sim doesn't say.
     * @returns {{ cross: number | null, head: number | null }}
     */
    runwayWind() {
      const read = this.read;
      const along = windAlong(
        simWind(read),
        read("GROUND VELOCITY", "knots") >= WIND_TRACK_KT
          ? read("GPS GROUND TRUE TRACK", "degrees")
          : null,
      );
      return along
        ? { cross: Math.abs(along.cross), head: along.head }
        : { cross: null, head: null };
    }

    /** The cruise ends here: what was gathered of a minute doesn't count. */
    endStretch() {
      this.minute = null;
      this.stretch = null;
    }

    /**
     * Sums up the flight once it landed for good, see Landed.stayed, not
     * at a touch and go, and the fuel used until its engines stop, as the
     * page shows that, and forgets it as the aircraft flies again.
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
      const { ground, prev } = tracker.blocks;
      if (was) {
        // Stopped in the air, e.g. of a motor glider, they have no engine
        // stop in the block times.
        const used = prev && prev.running ? this.fuelUsed(t) : was;
        const text = (/** @type {typeof used} */ f) =>
          f.fuelGal === null
            ? ""
            : [
                usedText(f.fuelGal, was),
                tenthText(f.fuelGal),
                flowOff(f.fuelGal, f.flowGal),
              ].join();
        if (text(used) !== text(was)) {
          this.flown.set(Object.assign({}, was, used));
        }
        return;
      }
      if (
        !ground ||
        !ground.stayed ||
        secondsBetween(t.landing, zulu) < LANDED_S
      ) {
        return;
      }
      const { off, on } = this;
      const landings = this.landings.map((l) => ({
        ago: on ? on.sec - l.sec : 0,
        fpm: l.notes.length > 0 ? Math.max(...l.notes.map(fpmOf)) : null,
        kias: l.kias,
        cross: l.cross,
        head: l.head,
        notes: l.notes,
      }));
      this.landings.forEach((l, i) => {
        if (!l.noted) {
          l.noted = true;
          noteLanding(landings[i]);
        }
      });
      this.stood = this.stood || this.landings.map((l) => Object.assign({}, l));
      const levels = this.levels();
      this.keeper.keep(levels);
      const d = this.arrived(tracker);
      const known = !!off && !!on && off.gaps === on.gaps;
      const points = d && off && on ? this.pointsFlown(d, off, on) : null;
      this.flown.set(
        Object.assign(this.fuelUsed(t), {
          planned: d && plannedFor(d, t),
          nm: known ? on.nm - off.nm : null,
          takeoff: this.takeoff,
          landings,
          levels,
          parts:
            !d || !known
              ? null
              : points
                ? addedUp(points.map((p) => p.parts))
                : timeParts(off, on, d.legs.legs),
          points,
          route: (d || this.details || { route: null }).route,
          lbsPerGallon: this.read("FUEL WEIGHT PER GALLON", "pounds"),
        }),
      );
    }

    /**
     * The fuel used so far, see Flown, of the flight of block times t: not
     * known of one whose takeoff wasn't seen.
     * @param {BlockTimes} t
     * @returns {Pick<Flown, "fuelGal" | "flowGal">}
     */
    fuelUsed(t) {
      const fuel = this.fuel;
      const seen = t.takeoff !== null && !(this.off && this.off.gaps < 0);
      return seen && fuel && !fuel.changed && fuel.used > 0
        ? { fuelGal: fuel.used, flowGal: fuel.flowed }
        : { fuelGal: null, flowGal: 0 };
    }

    /**
     * The points of d's route, flown from off, the look at the takeoff, to
     * on, that at the landing, see PointFlown: null where the route planned
     * no times, or another was followed, see notePoints. The way to a point
     * not passed counts with the next one's.
     * @param {RouteDetails} d
     * @param {Look} off
     * @param {Look} on
     * @returns {PointFlown[] | null}
     */
    pointsFlown(d, off, on) {
      const at = this.at;
      if (!at || d.legs.sec === null) {
        return null;
      }
      const left = plannedLeft(d);
      const known = off.gaps === on.gaps;
      /** @type {(name: string, full: string, look: Look | null, plan: number, i: number, parts: TimeParts | null) => PointFlown} */
      const point = (name, full, look, plan, i, parts) => ({
        name,
        full,
        sec: look && look.sec - off.sec,
        gal: look && Number.isFinite(look.fob) ? look.fob : null,
        plan,
        left: left[i],
        parts,
      });
      /** @type {PointFlown[]} */
      const out = [point(d.legs.from, d.legs.fromName, off, 0, 0, null)];
      const last = d.legs.legs.length;
      let from = off;
      let plan = 0;
      let legs = [];
      d.legs.legs.forEach((leg, j) => {
        plan += leg.sec || 0;
        legs.push(leg);
        const look = j + 1 === last ? on : at[j + 1] || null;
        const parts = look && known ? timeParts(from, look, legs) : null;
        out.push(point(leg.to, leg.toName, look, plan, j + 1, parts));
        if (look) {
          from = look;
          legs = [];
        }
      });
      return out;
    }

    /**
     * The route the flight was flown by, see taken, null unless from its
     * start to its destination, where the aircraft landed: its start being
     * the flight's own takeoff, and that its only landing: after a touch
     * and go or a stop too short for block times of its own, see
     * TURNAROUND_S, the flight is longer than it. The leg flown tells that
     * it was flown to its end; once another came in the air, only where
     * that isn't its start too. One straight from an airport back to it,
     * without a point between, plans no way to compare a circuit with. Nor
     * does a takeoff only told, see Blocks.tookOff, with landings since.
     * @param {Tracker} tracker
     * @returns {RouteDetails | null}
     */
    arrived(tracker) {
      const d = this.taken;
      const { told } = tracker.blocks;
      if (!d || !d.legs || !(d.legs.nm > 0) || this.landings.length > 1) {
        return null;
      }
      if (told && told.landings > 0) {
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
     * The sim's own note of a touchdown, a new one as its rate changes, whose
     * spot is then looked up, see findSpot, for the summary too where that is
     * shown already: null where the sim has no rate, or still an earlier
     * one's, e.g. as MSFS moved the aircraft to the ground. It tells a bounce
     * by the time in the air before, see BOUNCE_S, also a landing's first, or
     * since the touch before.
     * @param {Look} now
     * @returns {TouchdownNote | null}
     */
    touchdown(now) {
      const was = this.note;
      const note = touchdownNote(this.read);
      if (Object.is(note.fps, was.fps)) {
        return null;
      }
      note.n = was.n + 1;
      this.note = note;
      const fpm = fpmOf(note);
      if (!(fpm >= 1 && fpm < Infinity)) {
        return null;
      }
      const apart = this.notedAt === null ? 0 : now.sec - this.notedAt;
      const [least, most] = BOUNCE_APART_S;
      note.apart = apart;
      note.air = this.air;
      note.bounced =
        ((this.air >= BOUNCE_S && fpm >= BOUNCE_FPM) ||
          (apart >= least && apart <= most && fpm >= BOUNCE_SURE_FPM)) &&
        !helicopter(this.read);
      this.air = 0;
      this.notedAt = now.sec;
      const needed = this.needed();
      const { notes } = this.landings[this.landings.length - 1];
      const taken =
        notes.length === 0 ? this.wayIn.taken(this.runwayWind().head) : null;
      findSpot(this.read, this.airport, needed, note, was, taken).then(() => {
        const flown = this.flown.get();
        if (flown && note.spot) {
          this.flown.set(Object.assign({}, flown));
        }
      });
      return note;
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
    return {
      sec: d.legs.sec,
      fuel: fuel === null ? null : fuel + taxi,
      taxi,
      nm: d.legs.nm,
    };
  }

  /**
   * Where each of points is among those of route, in order, null unless
   * all are there: also the points added to a route flown.
   * @param {{ lat: number, lon: number }[]} points
   * @param {{ lat: number, lon: number }[]} route
   * @returns {number[] | null}
   */
  function placesIn(points, route) {
    /** @type {number[]} */
    const out = [];
    let from = 0;
    for (const p of points) {
      const k = route.findIndex(
        (q, i) => i >= from && q.lat === p.lat && q.lon === p.lon,
      );
      if (k < 0) {
        return null;
      }
      out.push(k);
      from = k + 1;
    }
    return out;
  }

  /**
   * Why the way from a to b, planned as legs, see legsOf, took longer or
   * shorter, see TimeParts: wind is what the wind cost on the way flown, way
   * what that is longer, both at the speed of the cruise planned, climb what
   * climbing cost over that speed, less what it was planned to, paused the
   * time in an active pause, and speed what the rest did: together they are
   * the difference. null for a way of no length or time.
   * @param {Look} a
   * @param {Look} b
   * @param {RouteDetails["legs"]["legs"]} legs
   * @returns {TimeParts | null}
   */
  function timeParts(a, b, legs) {
    const sum = (/** @type {"nm" | "sec" | "cruiseSec" | "climbSec"} */ k) =>
      legs.reduce((all, leg) => all + (leg[k] || 0), 0);
    const nm = sum("nm");
    const cruise = sum("cruiseSec");
    if (legs.some((l) => l.sec === null) || !(cruise > 0) || !(nm > 0)) {
      return null;
    }
    const each = cruise / nm;
    const way = b.nm - a.nm;
    const air = b.air - a.air;
    const climbSec = b.climbSec - a.climbSec;
    const climbAir = b.climbAir - a.climbAir;
    const paused = b.pausedSec - a.pausedSec;
    const climb = climbSec - climbAir * each - sum("climbSec");
    const rest = b.sec - a.sec - paused - (air - nm) * each - climb;
    return {
      wind: (air - way) * each,
      way: (way - nm) * each,
      climb,
      speed: rest - sum("sec"),
      paused,
    };
  }

  /**
   * Those of all added up.
   * @param {(TimeParts | null)[]} all
   */
  function addedUp(all) {
    const sum = { wind: 0, way: 0, climb: 0, speed: 0, paused: 0 };
    for (const p of all) {
      if (p) {
        sum.wind += p.wind;
        sum.way += p.way;
        sum.climb += p.climb;
        sum.speed += p.speed;
        sum.paused += p.paused;
      }
    }
    return sum;
  }

  /**
   * Whether flow, what the engines' fuel flow says, is off lost, what the
   * tanks lost, by more than FLOW_OFF of it: not without a flow.
   * @param {number} lost
   * @param {number} flow
   */
  function flowOff(lost, flow) {
    return flow > 0 && Math.abs(lost - flow) > FLOW_OFF * flow;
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
      // kept counts what SkyDemonConnect took, see CruiseBefore.
      this.kept = 0;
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
        this.kept++;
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
