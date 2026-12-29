  // ---- shared: next-call ----
  // How much later than NEXT_CALL_MS the one called next may still go on
  // standby, e.g. as SkyDemonConnect didn't answer meanwhile.
  const NEXT_CALL_LATE_MS = 60000;
  // How what is told of it starts, see StandbyWatch.puts.
  const NEXT_CALL_HEAD = "Next call: ";
  // How the MFD's names those out of the zone, whose calls have no part.
  /** @type {Record<string, string>} */
  const NEXT_CALL_PARTS = {
    FIS: "FIS",
    Departure: "DEP",
    Approach: "APP",
    Center: "CTR",
  };

  /**
   * The one of calls the pilot talks to with COM1's active at mhz, as an
   * index, -1 for none: of the same frequency, see sameComFrequency, else
   * as the radio rounded it.
   * @param {Call[]} calls
   * @param {number} mhz
   */
  function callOn(calls, mhz) {
    const at = calls.findIndex((c) => sameComFrequency(c.mhz, mhz));
    return at >= 0
      ? at
      : calls.findIndex((c) => roundedSetupVar("com1", mhz, c.mhz));
  }

  /**
   * Whom the pilot who talks at mhz to one of calls, in their order, calls
   * next: the first after it on another frequency, of calls, then of
   * after. undefined without, null where mhz is none of calls.
   * @param {Call[]} calls
   * @param {number} mhz
   * @param {Call[]} [after]
   * @returns {Call | undefined | null}
   */
  function callAfter(calls, mhz, after) {
    const at = callOn(calls, mhz);
    return at < 0
      ? null
      : calls
          .slice(at + 1)
          .concat(after || [])
          .find((c) => !sameComFrequency(c.mhz, calls[at].mhz));
  }

  /**
   * callAfter as the pilot leaves airport: its Delivery, its Apron, its
   * Ground, its Tower or its own station, see fieldCalls, then, but on a
   * circuit, which stays in the zone, the first out of it, see
   * outsideCalls.
   * @param {any} airport
   * @param {boolean} vfr
   * @param {boolean} circuit
   * @param {any} openaip openAIP's FIS, null without
   * @param {number} mhz
   */
  function departureNext(airport, vfr, circuit, openaip, mhz) {
    const { calls, field } = fieldCalls(airport, vfr);
    return callAfter(
      calls,
      mhz,
      field && !circuit ? outsideCalls(airport, vfr, openaip, field.mhz) : [],
    );
  }

  /**
   * callAfter as the pilot comes to airport: its Approach, its Tower, its
   * Ground, its Apron; without a Tower its own station, after which there
   * is none.
   * @param {any} airport
   * @param {number} mhz
   */
  function inboundNext(airport, mhz) {
    const { calls, field } = fieldCalls(airport, true);
    const on = (/** @type {string} */ what) =>
      field && field.what !== "Tower"
        ? undefined
        : calls.find((c) => c.what === what);
    return callAfter(
      /** @type {Call[]} */ (
        [
          firstCall(airport, FREQUENCY.Approach, "Approach"),
          field,
          on("Ground"),
          on("Apron"),
        ].filter(Boolean)
      ),
      mhz,
    );
  }

  /**
   * Puts the frequency the pilot calls next on COM1's standby once COM1's
   * active became one of the field's, by the pilot's flip or tuning or an
   * ATC program's, and stayed NEXT_CALL_MS: as the pilot leaves the
   * route's start, see departureNext, and comes to its destination or its
   * alternate, see inboundNext. It never touches the active, sets none
   * the COM radios hold already, and leaves a standby the pilot chose, see
   * look. Each once a flight, as the arrival presets' flights, see
   * CockpitSetup.nextFlight, whose set-up owns it: the one of the EFB app
   * and the route plugin that sets up the cockpit sets, see tick, but both
   * look.
   */
  class NextCall extends StandbyWatch {
    /** @param {CockpitSetup} setup */
    constructor(setup) {
      super(setup, "com1");
      // on: its switch, as SkyDemonConnect's last answer had it, NextVor's
      // too.
      this.on = true;
      this.busy = false;
      // Set by nextFlight, here too for its type.
      this.enteredAt = 0;
      this.reset();
    }

    /** Starts the next flight, see CockpitSetup.nextFlight. */
    nextFlight() {
      // changedAt: 0 also once decided; enteredAt: changedAt where only the
      // arrival began, see follow; done: what was set in this flight, by
      // field and call; out: how far the aircraft flew from the start, by its
      // arrivalKey; inbound: the destination it came to, alike, and
      // reached: the one it was within NEAR_START_M of, "" before; side:
      // which of the two fields holds, null before the first look for it;
      // airports: the sim's, by their position.
      this.changedAt = 0;
      this.enteredAt = 0;
      /** @type {Set<string>} */
      this.done = new Set();
      this.out = { key: "", m: 0 };
      this.inbound = "";
      this.reached = "";
      /** @type {string | null} */
      this.side = null;
      /** @type {Map<string, any>} */
      this.airports = new Map();
    }

    /**
     * Notes which of route's fields the aircraft is at, one at a time:
     * "departure" until it flew farther than NEAR_START_M from the start,
     * "inbound" from where the arrival presets apply, see arriving, to the
     * turnaround; on a route that ends where it starts, from where it flew
     * so far; else "". An active on a frequency of the destination's
     * already counts as changed as the arrival's begins.
     * @param {ServerRoute} route
     */
    follow(route) {
      const start = route.points[0];
      const end = route.points[route.points.length - 1];
      if (!positionKnown()) {
        return;
      }
      const m = planeFrom(start);
      const from = arrivalKey(start);
      const to = arrivalKey(end);
      if (this.out.key !== from) {
        this.out = { key: from, m: 0 };
      }
      if (!onGround()) {
        this.out.m = Math.max(this.out.m, m);
      }
      const left = this.out.m > NEAR_START_M;
      const arrives = arriving(route);
      const round =
        route.points.length > 1 &&
        distanceM(start.lat, start.lon, end.lat, end.lon) <= AERODROME_MATCH_M;
      if (arrives || (round && left)) {
        this.inbound = to;
      }
      if (arrives && nearEnd(route)) {
        this.reached = to;
      }
      const side =
        this.inbound === to
          ? "inbound"
          : left || m > NEAR_START_M
            ? ""
            : "departure";
      if (arrives && this.side !== null && side !== this.side) {
        this.changedAt = this.enteredAt = Date.now();
      }
      this.side = side;
    }

    /**
     * Sets the next call, with each poll, for newest, the route that counts
     * for the flight, or the one before it, see CockpitSetup.arrivalOf,
     * null without one: then as the pilot leaves the airport the set-up set
     * up alone. current tells whether the flight it was for still runs. An
     * airport the sim didn't answer for is asked for again with a later
     * poll. Read back as the arrival presets are, but not set again.
     * Returns what to tell, null for nothing. Never fails.
     * @param {ServerRoute | null} newest
     * @param {Blocks} blocks
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async tick(newest, blocks, current) {
      const setup = this.setup;
      const alone = airportOnly(setup.setupRoute) ? setup.setupRoute : null;
      const route = newest ? setup.arrivalOf(newest, blocks) : alone;
      if (!route) {
        return null;
      }
      this.follow(route);
      const at = this.changedAt;
      const age = Date.now() - at;
      if (
        !this.on ||
        this.busy ||
        !this.com ||
        !this.settled ||
        at === 0 ||
        age < NEXT_CALL_MS ||
        age > NEXT_CALL_MS + NEXT_CALL_LATE_MS ||
        setup.runs()
      ) {
        return null;
      }
      const done = this.done;
      const live = () => current() && this.done === done;
      this.busy = true;
      try {
        const next = await this.nextOf(route, this.com.active);
        this.look();
        if (
          next === undefined ||
          !live() ||
          !this.on ||
          !this.settled ||
          this.changedAt !== at
        ) {
          return null;
        }
        this.changedAt = 0;
        return next && (await this.set(next.call, next.key, live));
      } catch (e) {
        console.error("[SkyDemonConnect] next call: " + errorText(e));
        return null;
      } finally {
        this.busy = false;
      }
    }

    /**
     * Whom the pilot calls after active, COM1's, at the field where the
     * aircraft is, see follow: { call, key }, key the field's and the
     * call's, see done; null for none, undefined where the sim didn't
     * answer for it. The alternate's, see diverts, where active isn't one
     * of the destination's, or, once the aircraft was there, where it is
     * nearer the alternate, whose radar may be the same.
     * @param {ServerRoute} route
     * @param {number} active
     */
    async nextOf(route, active) {
      const last = route.points.length - 1;
      const end = route.points[last];
      const codes = route.airports || [];
      if (this.side === "departure") {
        const start = route.points[0];
        const fac = start.aerodrome && (await this.airport(start, codes[0]));
        return fac
          ? this.leaving(route, fac, active)
          : fac === undefined
            ? undefined
            : null;
      }
      /** @type {[{ lat: number, lon: number }, string | undefined][]} */
      const fields = [];
      if (this.side === "inbound" && end.aerodrome) {
        fields.push([end, codes[last]]);
      }
      const alt = route.alternate;
      if (alt && this.diverts(route, alt)) {
        const first =
          this.reached === arrivalKey(end) && planeFrom(alt) < planeFrom(end);
        fields.splice(first ? 0 : 1, 0, [alt, alt.code]);
      }
      for (const [p, code] of fields) {
        const fac = await this.airport(p, code);
        if (fac === undefined) {
          return undefined;
        }
        const call = fac && inboundNext(fac, active);
        if (call) {
          return { call, key: "to " + arrivalKey(p) + " " + call.what };
        }
        if (call === undefined) {
          return null;
        }
      }
      return null;
    }

    /**
     * Whether the aircraft may be on the way to alt, route's alternate:
     * within ARRIVAL_PRESET_NM of it, once it was at the destination, or
     * nearer it than both the destination and the start, or, where alt is
     * the start, once it came back towards it by NEAR_START_M; so not on
     * the way out from it or past it. Not as the arrival begins, whose
     * preset stays then, see follow.
     * @param {ServerRoute} route
     * @param {{ lat: number, lon: number }} alt
     */
    diverts(route, alt) {
      const start = route.points[0];
      const end = route.points[route.points.length - 1];
      const m = planeFrom(alt);
      if (
        m > ARRIVAL_PRESET_NM * METERS_PER_NM ||
        this.changedAt === this.enteredAt
      ) {
        return false;
      }
      const home =
        distanceM(alt.lat, alt.lon, start.lat, start.lon) <= AERODROME_MATCH_M;
      return (
        this.reached === arrivalKey(end) ||
        (m < planeFrom(end) &&
          (home ? m <= this.out.m - NEAR_START_M : m < planeFrom(start)))
      );
    }

    /**
     * nextOf as the pilot leaves fac, route's start: openAIP's FIS, see
     * openaipFis, is asked for only where it would be the next.
     * @param {ServerRoute} route
     * @param {any} fac
     * @param {number} active
     */
    async leaving(route, fac, active) {
      const start = route.points[0];
      const vfr = !!route.vfr;
      const within =
        (/** @type {number} */ m) => (/** @type {ServerPoint} */ p) =>
          distanceM(p.lat, p.lon, start.lat, start.lon) <= m;
      const circuit =
        route.points.length > 1 &&
        within(AERODROME_MATCH_M)(route.points[route.points.length - 1]) &&
        route.points.every(within(NEAR_START_M));
      // A stand-in of no frequency, see wantsOpenaipFis.
      const probe = { mhz: NaN, what: "FIS", part: "", name: "" };
      let call = departureNext(fac, vfr, circuit, probe, active);
      if (call === probe) {
        const fis = await this.setup.fisAt(fac);
        call = departureNext(fac, vfr, circuit, fis, active);
      }
      return call
        ? { call, key: "from " + arrivalKey(start) + " " + call.what }
        : null;
    }

    /**
     * The sim's airport at p, an aerodrome of the route, by code, its code,
     * if any, see airportAgain, looked up once in a flight: null for none,
     * undefined where the sim didn't answer.
     * @param {{ lat: number, lon: number }} p
     * @param {string | undefined} code
     */
    async airport(p, code) {
      const { applied } = this.setup;
      const from = applied && applied.departure;
      if (
        from &&
        distanceM(from.lat, from.lon, p.lat, p.lon) <= AERODROME_MATCH_M
      ) {
        return from;
      }
      const key = arrivalKey(p);
      const airports = this.airports;
      if (!airports.has(key)) {
        const loader = this.setup.facLoader();
        const found =
          loader &&
          (await airportAgain(loader, p, code || undefined, SETUP_LOOKUP_MS));
        if (!found || (!found.fac && /no answer/.test(found.how))) {
          return undefined;
        }
        airports.set(key, found.fac);
      }
      return airports.get(key);
    }

    /**
     * Sets COM1's standby to call, key's, see done, unless it was in this
     * flight, a COM radio holds it already, COM1's standby also as it
     * rounded it, or the standby is the pilot's; see puts. Returns what to
     * tell, null for nothing.
     * @param {Call} call
     * @param {string} key
     * @param {() => boolean} live
     * @returns {Promise<ArrivalTold | null>}
     */
    async set(call, key, live) {
      const has = (/** @type {number} */ n) =>
        !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");
      const now = this.setup.values();
      const what = call.what + " " + comText(call.mhz);
      const on = comTuned(call.mhz, now, has);
      const why = !has(1)
        ? "no COM1"
        : this.done.has(key)
          ? "set once in this flight"
          : on
            ? "on " + on.radio + " already"
            : roundedSetupVar("com1s", now.com1s, call.mhz)
              ? "on COM1 standby already, as " + comText(now.com1s)
              : this.chosen
                ? "COM1 standby " + comText(now.com1s) + " is the pilot's"
                : "";
      if (why) {
        console.log("[SkyDemonConnect] next call: not " + what + ": " + why);
        return null;
      }
      this.done.add(key);
      const from =
        call.what !== "FIS"
          ? ""
          : " " + (call.from ? OPENAIP_PART : "of the sim's airport data");
      const part = call.part || NEXT_CALL_PARTS[call.what] || call.what;
      const step = radioStep("com1s", call.mhz, what, "NEXT", part, from);
      return this.puts(step, now, live, NEXT_CALL_HEAD);
    }
  }

  /**
   * How far the aircraft is from p, in metres.
   * @param {{ lat: number, lon: number }} p
   */
  function planeFrom(p) {
    const at = planePosition();
    return distanceM(at.lat, at.lon, p.lat, p.lon);
  }
  // ---- end shared: next-call ----
