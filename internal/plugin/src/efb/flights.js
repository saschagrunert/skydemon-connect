  /**
   * The pilot log of a flight as it was flown, see EarlierFlights.follow: d
   * its details, and live the live log as of the landing, null without, with
   * nothing of the way ahead.
   * @typedef {{ d: RouteDetails, live: Live | null }} LogFlown
   */

  /**
   * A route followed, with its pilot log: same whether that has nothing the
   * route hasn't, see logAddsNothing.
   * @typedef {{ route: ServerRoute, log: LogFlown, same: boolean }} Followed
   */

  /**
   * An earlier flight of this one of MSFS, for the page Flight to look back
   * at: its number, from 1, and name, e.g. "EDMS-EDMV", and what the page
   * showed of it last: its block times, where it landed, the flight summed
   * up, its pilot log, null without, and repeats, whether that has nothing
   * the flight summed up hasn't, see logAddsNothing.
   * @typedef {{ number: number, name: string, times: BlockTimes, at: LandedAt | null, flown: Flown, log: LogFlown | null, repeats: boolean }} EarlierFlight
   */

  /**
   * What the page has of the flights flown, see EarlierFlights: earlier are
   * those before, in order, name that of the flight just landed, "" before,
   * and routes the routes flown to their end, of a file of several, as the
   * file has them. turns counts the flights begun or left, the takeoffs and
   * the landings, each of which ends looking back.
   * @typedef {{ earlier: EarlierFlight[], name: string, routes: ServerFormRoute[], turns: number }} FlightsFlown
   */

  // How many earlier flights are kept: the page goes to its window on the PC
  // each second with all of them, see windowState.
  const MAX_EARLIER = 5;

  /**
   * Keeps the flights flown since MSFS started the flight, as the next one
   * begins, for the page to look back at: shown is what it has of them. It
   * only looks: no route, fuel or set-up goes by it.
   */
  class EarlierFlights {
    /** @param {Sender} sender */
    constructor(sender) {
      this.sender = sender;
      this.shown = sdk.Subject.create(
        /** @type {FlightsFlown} */ ({
          earlier: [],
          name: "",
          routes: [],
          turns: 0,
        }),
      );
      this.forget();
    }

    /**
     * Shows what changed of shown, as a new one.
     * @param {Partial<FlightsFlown>} changed
     */
    show(changed) {
      this.shown.set(Object.assign({}, this.shown.get(), changed));
    }

    /** Another flight of MSFS: none was flown in it yet. */
    forget() {
      const { times } = this.sender.tracker;
      // of is the block times the rest is of, as each flight has its own, see
      // Blocks.restart, last that flight as it was summed up, null before,
      // and number its number. past are those of a flight landed before MSFS
      // restarted it, which is none of this one.
      this.of = times;
      /** @type {BlockTimes | null} */
      this.past = times.landing === null ? null : times;
      /** @type {number} */
      this.number = 1;
      // route is the one followed until the landing, null without, next the
      // one after it, taken by the avionics before that, null without, from
      // where a flight without a route began, "" else, down whether the
      // aircraft landed, and ended whether the route was flown to its end
      // then: see follow. moved: it left the stand since, see movesOn. landing
      // is the last one looked at, as Blocks counts them: see noteRoute.
      this.startOver();
      /** @type {number} */
      this.landing = 0;
      // phase is what the last of turns was of, see look.
      this.phase = "";
      const turns = this.shown.get().turns + 1;
      this.show({ earlier: [], name: "", routes: [], turns });
    }

    /** Nothing is known of the flight yet: see forget. */
    startOver() {
      /** @type {EarlierFlight | null} */
      this.last = null;
      /** @type {Followed | null} */
      this.route = null;
      /** @type {Followed | null} */
      this.next = null;
      /** @type {string} */
      this.from = "";
      /** @type {boolean} */
      this.down = false;
      /** @type {boolean} */
      this.ended = false;
      /** @type {boolean} */
      this.moved = false;
    }

    /**
     * Looks at the flight, each second, right after Measured did: d is the
     * route the pilot log follows, null without, told the log by the avionics'
     * flight plan, see Sender.log, and live the live log.
     * @param {RouteDetails | null} d
     * @param {RouteDetails | null} told
     * @param {Live | null} live
     */
    look(d, told, live) {
      const s = this.sender;
      const { times } = s.tracker;
      if (times !== this.of) {
        this.begin(times);
      }
      const phase = [times.takeoff !== null, times.landing !== null].join();
      if (phase !== this.phase) {
        this.phase = phase;
        this.show({ turns: this.shown.get().turns + 1 });
      }
      if (times === this.past) {
        return;
      }
      this.follow(times, d, told, live);
      this.noteRoute();
      const flown = s.measured.flown.get();
      if (!flown) {
        // Before the landing, or flying on after it.
        this.last = null;
        this.moved = false;
      } else if (!this.movesOn()) {
        const at = s.landedAt();
        const { route } = this;
        this.last = {
          number: this.number,
          name: this.nameTo(flown, at),
          times: Object.assign({}, times),
          at,
          flown,
          log: route && route.log,
          repeats:
            !!flown.points &&
            !!flown.route &&
            !!route &&
            flown.route.id === route.route.id &&
            route.same,
        };
      }
      const name = this.last ? this.last.name : "";
      if (name !== this.shown.get().name) {
        this.show({ name });
      }
    }

    /**
     * Whether the aircraft left the stand for the next flight, whose block
     * times start only as it takes off, e.g. with the engines kept running, see
     * Blocks.nextOffBlocks: the flight before is as it was at the stand then,
     * also as it holds on the way, unless it stops its engines after all.
     */
    movesOn() {
      const { last } = this;
      const { nextOffBlocks, ground, times } = this.sender.tracker.blocks;
      if (!last) {
        return false;
      }
      const moves =
        last.times.onBlocks !== null &&
        times.onBlocks === null &&
        (nextOffBlocks !== null || (!!ground && ground.turned));
      this.moved = this.moved || moves;
      return this.moved && times.engineStop === last.times.engineStop;
    }

    /**
     * The next flight begins, of times: the one before is an earlier one,
     * once it was summed up.
     * @param {BlockTimes} times
     */
    begin(times) {
      const { last } = this;
      this.of = times;
      this.startOver();
      this.phase = "";
      if (last) {
        this.number++;
        const { earlier } = this.shown.get();
        this.show({ earlier: earlier.concat(last).slice(-MAX_EARLIER) });
      }
    }

    /**
     * Keeps the route followed and its pilot log until the landing, with its
     * time: the next route may take its place from then on, see
     * Sender.routeFlown, or before, as the avionics take it in the air. Then
     * that counts only where the aircraft didn't land at the end of the one
     * before.
     * @param {BlockTimes} times
     * @param {RouteDetails | null} d
     * @param {RouteDetails | null} told
     * @param {Live | null} live
     */
    follow(times, d, told, live) {
      const landed = times.landing !== null;
      if (landed && this.down) {
        return;
      }
      this.down = landed;
      const { airports, tracker } = this.sender;
      this.from = (airports.flightName() !== "" && airports.from) || "";
      const now = d && {
        route: d.route,
        log: { d: told || d, live: live && asFlown(live) },
        same: logAddsNothing(told),
      };
      const was = this.route;
      if (
        was &&
        d &&
        was.route.id !== d.route.id &&
        nextRoute(was.route, d.route, tracker.blocks.takeoffs)
      ) {
        this.next = now;
      } else {
        this.route = now;
        this.next = null;
      }
      if (!landed) {
        return;
      }
      if (was && this.next) {
        this.route = flownToEnd(was.route)
          ? Object.assign({}, was, { log: landedLog(was.log, times.landing) })
          : this.next;
        this.next = null;
      }
      this.ended = !!this.route && this.endsHere(this.route.route);
    }

    /**
     * Whether the aircraft, as it lands, flew route to its end: of a round
     * trip, which starts there too, once it is on its last leg.
     * @param {ServerRoute} route
     */
    endsHere(route) {
      const { routeId, legIndex } = this.sender.tracker;
      return (
        flownToEnd(route) &&
        (!nearStart(route) ||
          (routeId === route.id && legIndex === route.points.length - 1))
      );
    }

    /**
     * Notes the route followed as flown, once the aircraft landed where it
     * ends and slowed down there, see Landed.stayed, where it is one of a file
     * of several: each once, by its number and name in the file.
     */
    noteRoute() {
      const { ground } = this.sender.tracker.blocks;
      if (!ground || !ground.stayed || ground.landing === this.landing) {
        return;
      }
      this.landing = ground.landing;
      if (!this.route || !this.ended) {
        return;
      }
      const { route } = this.route;
      const of = formRoutesOf(route.formRoutes).find(
        (r) => r.number === route.routeNumber,
      );
      const { routes } = this.shown.get();
      if (of && !isFlown(of, routes)) {
        this.show({ routes: routes.concat(of) });
      }
    }

    /**
     * What the flight summed up, flown, which landed at at, is called: from
     * where to where it went, as far as known.
     * @param {Flown} flown
     * @param {LandedAt | null} at
     */
    nameTo(flown, at) {
      const { taken } = this.sender.measured;
      const from =
        (flown.takeoff && flown.takeoff.spot.airport) ||
        (taken && taken.legs && taken.legs.from) ||
        this.from;
      return [from, at && at.name].filter(Boolean).join("-") || "No airport";
    }
  }

  /**
   * live, the live log, as that of a flight that is over: with what was
   * passed, and nothing of the way ahead, nor of the aircraft now.
   * @param {Live} live
   * @returns {Live}
   */
  function asFlown(live) {
    return Object.assign({}, live, {
      at: live.at.map(() => null),
      passed: live.passed.slice(),
      low: "",
      trip: null,
      metar: null,
      fis: null,
      tanks: "",
    });
  }

  /**
   * log, of a route the avionics had another for by the landing at its end,
   * with the time of that.
   * @param {LogFlown} log
   * @param {number | null} landing
   * @returns {LogFlown}
   */
  function landedLog({ d, live }, landing) {
    return {
      d,
      live:
        live &&
        Object.assign({}, live, {
          passed: live.passed.slice(0, -1).concat(landing),
        }),
    };
  }

  /**
   * Whether log, by the avionics' flight plan, null without, has nothing that
   * the route's points haven't: no point of its own, nor more of SimBrief's
   * SID or STAR than names.
   * @param {RouteDetails | null} log
   */
  function logAddsNothing(log) {
    if (!log) {
      return true;
    }
    const { planned, loaded = [] } = log;
    // Of those alone where they, but no points of theirs, are in it.
    return (
      planned === null &&
      loaded.length > 0 &&
      loaded.every((p) => p.planned !== "")
    );
  }

  /**
   * Whether r, of a file of several routes, is one of flown, see
   * FlightsFlown: by its number and its name, as the file may be
   * saved again between two flights, so never one without a name.
   * @param {ServerFormRoute} r
   * @param {ServerFormRoute[]} flown
   */
  function isFlown(r, flown) {
    return (
      r.name !== "" &&
      flown.some((f) => f.number === r.number && f.name === r.name)
    );
  }
