  function uuid() {
    if (sdk.UUID && typeof sdk.UUID.GenerateUuid === "function") {
      return sdk.UUID.GenerateUuid();
    }
    return "skydemon-connect-" + Date.now() + "-" + Math.random();
  }

  /** The sim's UTC, as the rest of the page shows times: 14:32Z. */
  function zuluNow() {
    return zuluText(SimVar.GetSimVarValue("E:ZULU TIME", "seconds"));
  }

  /**
   * The block times of a flight, the sim's UTC in seconds of the day,
   * each null until then.
   * @typedef {{ engineStart: number | null, offBlocks: number | null, takeoff: number | null, landing: number | null, onBlocks: number | null, engineStop: number | null }} BlockTimes
   */

  /**
   * The times and fuel at a point ahead, see Tracker.ahead: in seconds,
   * eta the sim's UTC, fuel in gallons, each null where not known.
   * @typedef {{ ete: number | null, eta: number | null, fuel: number | null }} Ahead
   */

  /**
   * What the page shows of the flight as it goes, see Tracker.tick.
   * @typedef {{ gs: number, fob: number, flow: number, lbsPerGallon: number, wind: { dir: number, kt: number }, heading: { deg: number, mag: boolean } | null, routeId: string | null, legIndex: number | null, at: (Ahead | null)[], passed: (number | null)[] }} Live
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
   * Follows the flight, each tick: where along the route the aircraft is,
   * with what ground speed and fuel, when it passed each point, and when
   * its engines started, it left the blocks, took off, landed, stood and
   * stopped its engines. read is SimVar.GetSimVarValue, or one for tests.
   */
  class Tracker {
    constructor(read) {
      this.read = read;
      this.reset();
    }

    /** For a new flight. */
    reset() {
      this.restart();
      this.flow = null;
      // prev is the last tick's { running, onGround }, null before one.
      this.prev = null;
      // runwayStart: the flight started on a runway with its engines
      // running, as MSFS starts one ready for takeoff, told on its first
      // tick on the ground, also after settling onto it; null until then.
      this.runwayStart = null;
    }

    /** For a new flight, also one after another in the same session. */
    restart() {
      this.routeId = null;
      // legIndex is the leg flown, by the point it goes to; holding, that
      // it is the first one until the takeoff: see follow.
      this.legIndex = null;
      this.holding = false;
      // passed holds the sim's UTC when the aircraft passed each point of
      // the route followed, null where it didn't, or wasn't seen to: the
      // start's is the takeoff.
      /** @type {(number | null)[]} */
      this.passed = [];
      // closest holds, by index, the nearest the aircraft came to each
      // point from the end of the leg flown on, since it is flown,
      // { nm, at, zulu }, at where and when: see pastLeg. joining is the
      // later leg the aircraft tracks along, { k, at }, k the point it
      // goes to, at where it began to: see laterLeg. aiming is where the
      // aircraft began to track towards the point after the leg flown's,
      // null while it doesn't: see pastLeg. leftEnd: it was more than
      // OFF_ROUTE_NM from the destination since it flew the route, so that
      // a landing near it is its ATA, not a bounce or a circuit at the
      // start of a round trip: see follow. reached: it tracked along the
      // route, not only crossed it, so that a point is passed beyond it
      // however far off, e.g. deviating around weather, but not on a SID
      // off it, alongFrom where it began to, null while it doesn't: see
      // reach and pastLeg.
      /** @type {{ nm: number, at: { lat: number, lon: number }, zulu: number }[]} */
      this.closest = [];
      this.joining = null;
      /** @type {{ lat: number, lon: number } | null} */
      this.aiming = null;
      this.leftEnd = false;
      this.reached = false;
      /** @type {{ lat: number, lon: number } | null} */
      this.alongFrom = null;
      // untracked: the leg was picked up in the air without a track.
      this.untracked = false;
      this.stopSince = null;
      // nextOffBlocks is when the aircraft moved off after a long stand on
      // blocks, the engines running, the next flight's off blocks if it
      // takes off: see TURNAROUND_S. heldStart: that flight's route starts
      // at its first leg.
      this.nextOffBlocks = null;
      this.heldStart = false;
      // motion is where the track moved along was taken last, { at,
      // track }: see trackOf.
      this.motion = null;
      // airborneSince is when the aircraft left the ground last; lifted,
      // that it stayed up long enough to have moved off, see blockTimes;
      // flown, whether it flew since, as fast or high as for a takeoff.
      // airStart: the flight started in the air, flown without a lift-off
      // seen, so that none after it is its takeoff. lastLook is where the
      // aircraft was at the last tick, and whether off the ground as fast
      // or high as for a takeoff, { at, up }, null before: see flies.
      this.airborneSince = null;
      this.lifted = false;
      this.flown = false;
      this.airStart = false;
      /** @type {{ at: { lat: number, lon: number }, up: boolean } | null} */
      this.lastLook = null;
      // landedOn is the route followed as the aircraft last landed, whose
      // destination's ATA that landing is: see tick.
      this.landedOn = null;
      // gps is what the sim's GPS has as its last and next waypoints,
      // { prev, next }, their idents, "" without, as of the last tick;
      // gpsSeen the next one the leg flown was last looked at by, null
      // before: see follow. names are the route's points' names as the
      // avionics have them, see tick, null without.
      /** @type {{ prev: string, next: string }} */
      this.gps = { prev: "", next: "" };
      /** @type {string[] | null} */
      this.names = null;
      /** @type {string | null} */
      this.gpsSeen = null;
      // note says the last change of the leg flown, and why, for the log
      // on the PC, "" before: see noteLeg.
      this.note = "";
      /** @type {BlockTimes} */
      this.times = noTimes();
    }

    /**
     * Looks at the aircraft: returns { live, times }. live is null before
     * the engines run, else { gs, fob, flow, lbsPerGallon, wind, heading,
     * routeId, legIndex, at, passed }: the fuel in gallons, lbsPerGallon
     * the fuel's weight, wind the sim's, { dir, kt }, dir true and from
     * where, heading the one to steer on the leg flown with that wind, as
     * magnetic gives it, null without a route or too slow, routeId the
     * route followed, null without, at the times and fuel at each point
     * from the leg flown on, { ete, eta, fuel }, null where not known, and
     * passed see restart. Times are in seconds. names are the route's
     * points' names as the page and the avionics have them, e.g. VRP01
     * for a user waypoint, see legsOf, null without: the GPS's waypoints
     * are named so, see namedAs.
     * @param {ServerRoute | null} route
     * @param {string[] | null} [names]
     * @returns {{ live: Live | null, times: BlockTimes }}
     */
    tick(route, names) {
      const read = this.read;
      const zulu = read("E:ZULU TIME", "seconds");
      const gs = read("GROUND VELOCITY", "knots");
      const onGround = read("SIM ON GROUND", "bool") !== 0;
      const engines = Math.max(
        1,
        simCount("NUMBER OF ENGINES", MAX_ENGINES, read),
      );
      let running = false;
      let flow = 0;
      for (let i = 1; i <= engines; i++) {
        running = running || read("ENG COMBUSTION:" + i, "bool") !== 0;
        flow += read("ENG FUEL FLOW GPH:" + i, "gallons per hour");
      }
      this.flow =
        this.flow === null || !running
          ? flow
          : this.flow + FLOW_SMOOTHING * (flow - this.flow);

      const agl = onGround ? 0 : read("PLANE ALT ABOVE GROUND", "feet");
      // A sim without the SimVar says null: no runway.
      if (this.runwayStart === null && onGround) {
        this.runwayStart = running && read("ON ANY RUNWAY", "bool") > 0;
      }
      this.blockTimes(zulu, gs, agl, onGround, running);
      this.prev = { running, onGround };

      const t = this.times;
      this.gps = {
        prev: gpsIdent(read("GPS WP PREV ID", "string")),
        next: gpsIdent(read("GPS WP NEXT ID", "string")),
      };
      this.names = names || null;
      // Also before the engines run, e.g. in a glider, whose takeoff is
      // the start's ATD as any: see follow.
      const following = !!route && route.points.length >= 2;
      if (following) {
        this.follow(route, zulu, onGround);
      }
      if (!running && t.takeoff === null && t.landing === null) {
        return { live: null, times: t };
      }

      const fob = read("FUEL TOTAL QUANTITY", "gallons");
      /** @type {Live} */
      const live = {
        gs,
        fob,
        flow: this.flow,
        lbsPerGallon: read("FUEL WEIGHT PER GALLON", "pounds"),
        wind: {
          dir: read("AMBIENT WIND DIRECTION", "degrees"),
          kt: read("AMBIENT WIND VELOCITY", "knots"),
        },
        heading: null,
        routeId: null,
        legIndex: null,
        at: [],
        passed: [],
      };
      // Not before the route was followed where the sim had the aircraft's
      // position, see follow.
      if (following && this.routeId === route.id && this.legIndex !== null) {
        live.routeId = route.id;
        live.legIndex = this.legIndex;
        const from = route.points[this.legIndex - 1];
        live.heading = headingFor(
          rhumbLine(from, route.points[this.legIndex]).track,
          live.wind,
          read("AIRSPEED TRUE", "knots"),
          from,
        );
        live.at = this.ahead(route, zulu, gs, fob);
        // The destination's ATA is the landing on the last leg, which
        // the leg flown never moves past: on this route, not one of the
        // route before, e.g. at the start of a direct route after it.
        const last = route.points.length - 1;
        if (this.legIndex === last && this.landedOn === route.id) {
          this.passed[last] = t.landing;
        }
        live.passed = this.passed.slice();
      }
      return { live, times: t };
    }

    /**
     * Whether the aircraft flies, off the ground as fast or high as for a
     * takeoff, moved since the tick before, and as fast as for a takeoff
     * or off the ground so at that tick too, as a helicopter lifting off
     * straight up: as a flight starts, the sim may have it in the air for
     * a moment, high above terrain not loaded yet, but standing, which
     * would be a takeoff and a landing at the start, as flightSeen tells
     * a flight. A flight started in the air flies from its second tick.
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

    /** Notes the block times as the aircraft changes. */
    blockTimes(zulu, gs, agl, onGround, running) {
      const prev = this.prev;
      const flies = this.flies(gs, agl, onGround);

      if (prev && !prev.running && running) {
        // After an engine stop or on blocks, as for another flight in the
        // same session: its own times, and its own pilot log.
        if (this.times.engineStop !== null || this.times.onBlocks !== null) {
          this.restart();
        }
        if (this.times.engineStart === null) {
          this.times.engineStart = zulu;
        }
      }
      let t = this.times;
      if (onGround && gs > MOVING_KT) {
        this.movedOff(zulu, running);
      }

      if (prev && prev.onGround && !onGround) {
        this.airborneSince = zulu;
        this.lifted = false;
      }
      // Lifting off is moving off, at airborneSince, as a helicopter may
      // without taxiing, once the aircraft flies, see flies, or stayed up
      // for STAND_S: not as the sim's ground flag drops for a moment, e.g.
      // as it settles or as the flight starts. The stand before then
      // ends, also as one on blocks for a turnaround, see below, and the
      // next starts as it stands again.
      const since = this.airborneSince;
      if (
        !onGround &&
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
      if (onGround) {
        this.airborneSince = null;
      } else if (flies) {
        this.flown = true;
        if (this.airborneSince === null && t.takeoff === null) {
          this.airStart = true;
        }
        if (this.airborneSince !== null && this.nextOffBlocks !== null) {
          // The next flight, the engines kept running since the last: its
          // own times, and its own pilot log.
          const off = this.nextOffBlocks;
          this.restart();
          this.airborneSince = since;
          this.lifted = true;
          this.flown = true;
          this.heldStart = true;
          t = this.times;
          t.offBlocks = off;
        }
        if (this.airborneSince !== null) {
          // Not after a landing of a flight started in the air, e.g. a
          // bounce or a touch and go: its takeoff came before it.
          if (t.takeoff === null && !this.airStart) {
            t.takeoff = this.airborneSince;
          }
          // A touch and go, a bounce: the landing is the next one.
          t.landing = null;
          t.onBlocks = null;
          t.engineStop = null;
        }
      }
      // Also without a takeoff, for a flight started in the air.
      if (prev && !prev.onGround && onGround && this.flown) {
        t.landing = zulu;
        this.landedOn = this.routeId;
      }
      if (onGround) {
        this.flown = false;
      }

      if (t.landing !== null && onGround) {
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
          // long one was a turnaround: off blocks is then the last time
          // the aircraft moved off.
          if (this.turnaround(zulu, running)) {
            this.nextOffBlocks = zulu;
          }
          this.stopSince = null;
          t.onBlocks = null;
        }
        if (prev && prev.running && !running) {
          t.engineStop = zulu;
        } else if (running) {
          t.engineStop = null;
        }
      }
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
     * Whether the aircraft moving off at zulu may be off blocks for the
     * next flight: on blocks after a stand of TURNAROUND_S, the engines
     * running, or moving off again after such a stand.
     */
    turnaround(zulu, running) {
      return (
        this.times.onBlocks !== null &&
        (this.nextOffBlocks !== null ||
          (running &&
            this.stopSince !== null &&
            secondsBetween(this.stopSince, zulu) >= TURNAROUND_S))
      );
    }

    /**
     * Finds the leg flown, noting the points it moved past at zulu. A
     * route new to it on the ground, as the next flight takes off, or
     * before the aircraft was seen flying, e.g. in the air as a flight
     * starts, starts at its first leg, and stays there until the takeoff,
     * wherever the aircraft taxis, e.g. near the last leg of a round trip;
     * one new to it in the air, or flown without a takeoff seen, by the
     * GPS's next waypoint, see pick, else at its nearest leg, see
     * nearestLeg. From there on it goes one leg after the other, at most
     * one a tick, see pastLeg, so that a route that comes back near one of
     * its earlier legs, e.g. a figure of eight, goes on along the route;
     * or, off the leg flown, to a later leg it joins, see laterLeg; or to
     * the leg to the GPS's next waypoint as that changes to a later point
     * of the route ahead, see gpsPoints; or, landed near the destination
     * once it left it, e.g. after a STAR and an approach off the route, to
     * the last leg. It never goes back.
     * A point is timed when the aircraft came nearest to it, if within
     * NEAR_NM, else not, as not flown: one left out by a direct-to, or the
     * start but for a takeoff near it. Where the sim has no position,
     * e.g. 0°/0° as the flight starts, nothing changes.
     * @param {ServerRoute} route
     */
    follow(route, zulu, onGround) {
      const ac = {
        lat: this.read("PLANE LATITUDE", "degrees"),
        lon: this.read("PLANE LONGITUDE", "degrees"),
      };
      if (!onGlobe(ac)) {
        return;
      }
      const pts = route.points;
      if (this.routeId !== route.id) {
        this.routeId = route.id;
        this.legIndex = null;
        this.closest = [];
        this.joining = null;
        this.aiming = null;
        this.leftEnd = false;
        this.reached = false;
        this.alongFrom = null;
        this.untracked = false;
        this.gpsSeen = null;
        this.holding = onGround || this.heldStart || !this.flown;
        this.passed = route.points.map(() => null);
        if (this.holding) {
          this.note =
            "on the first leg, to " +
            pointName(route, this.names, 1) +
            ", until the takeoff";
        }
      }
      this.heldStart = false;

      const track = this.trackOf(ac);
      if (this.holding) {
        this.legIndex = 1;
        if (onGround || !this.flown) {
          return;
        }
        this.holding = false;
        // The GPS's next waypoint as the aircraft took off counts as seen:
        // only a change of it moves the leg flown on.
        this.gpsSeen = this.gps.next;
        if (this.airborneSince !== null) {
          const start = pts[0];
          this.passed[0] =
            distanceM(ac.lat, ac.lon, start.lat, start.lon) <= NEAR_START_M
              ? this.airborneSince
              : null;
          this.noteLeg(route, 1, "took off", 0);
        } else {
          // Flown without a takeoff seen, e.g. started in the air: the leg
          // picked where it flies.
          this.legIndex = null;
        }
      }
      // Picked without a track, as the aircraft hadn't moved yet: again
      // once it has one, unless it passed a point since.
      if (
        this.legIndex === null ||
        (this.untracked &&
          Number.isFinite(track) &&
          !this.passed.some((t) => t !== null))
      ) {
        this.pick(route, ac, track);
      }
      const i = this.legIndex;
      for (let k = i; k < pts.length; k++) {
        const nm = rhumbLine(ac, pts[k]).nm;
        if (!this.closest[k] || nm < this.closest[k].nm) {
          this.closest[k] = { nm, at: ac, zulu };
        }
      }
      const last = pts.length - 1;
      const end = pts[last];
      if (
        !onGround &&
        distanceM(ac.lat, ac.lon, end.lat, end.lon) >
          OFF_ROUTE_NM * METERS_PER_NM
      ) {
        this.leftEnd = true;
      }
      if (!this.reached) {
        this.reach(route, ac, track);
      }

      // The GPS's next waypoint changed to a later point of the route:
      // on the leg to it, as the avionics fly it, once it is ahead of the
      // aircraft, see gpsPoints. Not to one before the leg flown, e.g. a
      // STAR's or a missed approach's fix named as an earlier point, nor
      // while it stays the same, e.g. not sequenced.
      const next = this.gps.next;
      if (next !== this.gpsSeen) {
        const k = gpsPoints(route, this.names, this.gps, i, ac)[0];
        if (k === undefined || k === i) {
          this.gpsSeen = next;
        } else if (this.gpsTakes(route, k, i, ac, track)) {
          this.gpsSeen = next;
          this.onTo(route, k, "by the GPS's next waypoint");
          return;
        }
      }

      // Landed near the destination, off the route, e.g. after a STAR
      // and an approach the route hasn't: its ATA is the landing. Not
      // before the aircraft left it, e.g. at the start of a round trip.
      if (
        onGround &&
        i < last &&
        this.leftEnd &&
        this.landedOn === route.id &&
        this.times.landing !== null &&
        distanceM(ac.lat, ac.lon, end.lat, end.lon) <= NEAR_START_M
      ) {
        this.onTo(route, last, "landed near it");
        return;
      }

      if (toLeg(ac, pts[i - 1], pts[i]).nm > NEAR_NM) {
        const later = laterLeg(route, ac, i, track);
        if (later === null || !this.joining || this.joining.k !== later) {
          this.joining = later === null ? null : { k: later, at: ac };
        } else if (rhumbLine(this.joining.at, ac).nm >= AWAY_NM) {
          this.onTo(route, later, "joined it");
          return;
        }
      } else {
        this.joining = null;
      }
      // Tracking towards the point after the leg flown's, e.g. after a
      // Direct-To to it, see pastLeg: its track passes within
      // OFF_ROUTE_NM of it, ahead.
      if (i < last && aimsAt(ac, track, pts[i + 1])) {
        this.aiming = this.aiming || ac;
      } else {
        this.aiming = null;
      }
      const far =
        this.reached ||
        (!!this.aiming && rhumbLine(this.aiming, ac).nm >= AWAY_NM);
      if (i < last && pastLeg(ac, route, i, this.closest[i], far)) {
        this.onTo(route, i + 1, "passed");
      }
    }

    /**
     * Picks the leg flown in the air at ac, with the aircraft's true
     * track: the leg to the GPS's next waypoint where it is a point of
     * the route ahead of the aircraft, see gpsPoints, the one nearest
     * along the route to the nearest leg where it is named twice, else
     * the nearest, see nearestLeg.
     * @param {ServerRoute} route
     */
    pick(route, ac, track) {
      const pts = route.points;
      const i = nearestLeg(route, ac, track);
      const byGps = gpsPoints(route, this.names, this.gps, 1, ac).filter((k) =>
        this.gpsTakes(route, k, i, ac, track),
      );
      if (byGps.length > 0) {
        const k = byGps.reduce((a, b) =>
          Math.abs(b - i) < Math.abs(a - i) ? b : a,
        );
        this.gpsSeen = this.gps.next;
        this.legIndex = k;
        this.untracked = false;
        const why = "picked anew in the air by the GPS's next waypoint";
        this.noteLeg(route, k, why, k);
        return;
      }
      this.legIndex = i;
      this.untracked = !Number.isFinite(track);
      const off = Math.min(
        ...pts.slice(1).map((p, j) => toLeg(ac, pts[j], p).nm),
      );
      const where =
        off > OFF_ROUTE_NM
          ? off.toFixed(1) +
            " NM off the route, the first leg until it reaches it"
          : toLeg(ac, pts[i - 1], pts[i]).nm.toFixed(1) + " NM off it";
      const onTrack = Number.isFinite(track)
        ? "track " + Math.round(track) + "° true"
        : "no track yet";
      this.noteLeg(
        route,
        i,
        "picked anew in the air, " + where + ", " + onTrack,
        i,
      );
    }

    /**
     * Notes whether the aircraft at ac, on its true track, has reached
     * route: tracked along the leg flown or a later one, within NEAR_NM
     * and TRACK_DEG of it, for AWAY_NM, more than OFF_ROUTE_NM from the
     * start, not only crossed it, e.g. on a SID: see reached.
     * @param {ServerRoute} route
     */
    reach(route, ac, track) {
      const pts = route.points;
      const i = this.legIndex;
      const on =
        Number.isFinite(track) &&
        distanceM(ac.lat, ac.lon, pts[0].lat, pts[0].lon) >
          OFF_ROUTE_NM * METERS_PER_NM &&
        pts
          .slice(i)
          .some(
            (p, j) =>
              toLeg(ac, pts[i + j - 1], p).nm <= NEAR_NM &&
              degreesApart(rhumbLine(pts[i + j - 1], p).track, track) <=
                TRACK_DEG,
          );
      if (!on) {
        this.alongFrom = null;
      } else if (!this.alongFrom) {
        this.alongFrom = ac;
      } else if (rhumbLine(this.alongFrom, ac).nm >= AWAY_NM) {
        this.reached = true;
      }
    }

    /**
     * Whether the leg flown goes to point k of route, the GPS's next
     * waypoint, see gpsPoints, from leg i, the aircraft at ac on its true
     * track: k ahead, see ahead; and, where the GPS's last waypoint isn't
     * the point before k, as it names no point of the route or none,
     * e.g. after a Direct-To, k the point of leg i or the next, or its leg
     * within OFF_ROUTE_NM, so that a plan of the departure and the
     * destination alone isn't the leg to the destination far from it.
     * @param {ServerRoute} route
     */
    gpsTakes(route, k, i, ac, track) {
      const pts = route.points;
      return (
        ahead(ac, track, pts[k]) &&
        (namedAs(route, this.names, k - 1, this.gps.prev) ||
          k <= i + 1 ||
          toLeg(ac, pts[k - 1], pts[k]).nm <= OFF_ROUTE_NM)
      );
    }

    /**
     * Goes on to leg k of route, why, timing the points from the leg
     * flown's to the one before k as the aircraft came near them, see
     * follow: those it didn't, left out, keep none.
     * @param {ServerRoute} route
     */
    onTo(route, k, why) {
      const from = this.legIndex;
      for (let j = from; j < k; j++) {
        const near = this.closest[j];
        this.passed[j] = near && near.nm <= NEAR_NM ? near.zulu : null;
      }
      this.legIndex = k;
      this.closest = [];
      this.joining = null;
      this.aiming = null;
      this.noteLeg(route, k, why, from);
    }

    /**
     * Notes, for the log on the PC, that the leg flown is the one to point
     * k of route, why, with the points from from before it as timed, at
     * most LEG_NOTE_MAX characters, e.g. "on the leg to OSMOX (passed
     * LOMED at 08:02Z)".
     * @param {ServerRoute} route
     */
    noteLeg(route, k, why, from) {
      const points = [];
      for (let j = from; j < k; j++) {
        const t = this.passed[j];
        points.push(
          pointName(route, this.names, j) +
            (t !== null ? " at " + zuluText(t) : " untimed"),
        );
      }
      let said = why;
      if (why === "passed") {
        said += " " + points.join(", ");
      } else if (points.length > 0) {
        said += "; " + points.join(", ");
      }
      this.note = (
        "on the leg to " +
        pointName(route, this.names, k) +
        " (" +
        said +
        ")"
      ).slice(0, LEG_NOTE_MAX);
    }

    /**
     * The aircraft's true track at ac: the sim's, else the one it moved
     * along over the last MOTION_NM, NaN before.
     */
    trackOf(ac) {
      const sim = this.read("GPS GROUND TRUE TRACK", "degrees");
      const moved = this.motion ? rhumbLine(this.motion.at, ac) : null;
      if (!moved) {
        this.motion = { at: ac, track: NaN };
      } else if (moved.nm >= MOTION_NM) {
        this.motion = { at: ac, track: moved.track };
      }
      return Number.isFinite(sim) ? sim : this.motion.track;
    }

    /**
     * The times and fuel at each point from the leg flown on.
     * @param {ServerRoute} route
     */
    ahead(route, zulu, gs, fob) {
      /** @type {(Ahead | null)[]} */
      const at = route.points.map(() => null);
      const ac = {
        lat: this.read("PLANE LATITUDE", "degrees"),
        lon: this.read("PLANE LONGITUDE", "degrees"),
      };
      let nm = 0;
      for (let i = this.legIndex; i < route.points.length; i++) {
        nm +=
          i === this.legIndex
            ? rhumbLine(ac, route.points[i]).nm
            : rhumbLine(route.points[i - 1], route.points[i]).nm;
        if (gs < MIN_LIVE_KT) {
          at[i] = { ete: null, eta: null, fuel: null };
          continue;
        }
        const ete = (nm / gs) * 3600;
        at[i] = {
          ete,
          eta: (zulu + ete) % SECONDS_PER_DAY,
          fuel: this.flow > 0 ? fob - (this.flow * ete) / 3600 : null,
        };
      }
      return at;
    }
  }

  /** The difference of two directions in degrees, 0 to 180. */
  function degreesApart(a, b) {
    const d = Math.abs((((a - b) % 360) + 360) % 360);
    return d > 180 ? 360 - d : d;
  }

  /**
   * The leg a route picked up in the air at p starts on, by the point it
   * goes to: of those within SAME_LEG_NM of the one nearest to p, the one
   * whose track is nearest to the aircraft's true track, if within
   * LEG_TRACK_DEG, e.g. the last leg of a round trip on final, else the
   * first. Farther than OFF_ROUTE_NM from every leg, off the route, e.g.
   * on a SID, the first leg, until the aircraft reaches the route.
   * @param {ServerRoute} route
   */
  function nearestLeg(route, p, track) {
    const pts = route.points;
    const nm = [];
    for (let i = 1; i < pts.length; i++) {
      nm.push(toLeg(p, pts[i - 1], pts[i]).nm);
    }
    const nearest = Math.min(...nm);
    if (!(nearest <= OFF_ROUTE_NM)) {
      return 1;
    }
    let best = 1 + nm.findIndex((d) => d <= nearest + SAME_LEG_NM);
    let bestDeg = LEG_TRACK_DEG;
    if (Number.isFinite(track)) {
      nm.forEach((d, k) => {
        const deg = degreesApart(rhumbLine(pts[k], pts[k + 1]).track, track);
        if (d <= nearest + SAME_LEG_NM && deg < bestDeg) {
          best = k + 1;
          bestDeg = deg;
        }
      });
    }
    return best;
  }

  /**
   * The first leg after leg i of a route within SAME_LEG_NM of p whose
   * track is within LEG_TRACK_DEG of the aircraft's, by the point it goes
   * to, null without: one joined, e.g. after a direct-to.
   * @param {ServerRoute} route
   */
  function laterLeg(route, p, i, track) {
    const pts = route.points;
    for (let k = i + 1; k < pts.length; k++) {
      if (
        toLeg(p, pts[k - 1], pts[k]).nm <= SAME_LEG_NM &&
        degreesApart(rhumbLine(pts[k - 1], pts[k]).track, track) <=
          LEG_TRACK_DEG
      ) {
        return k;
      }
    }
    return null;
  }

  /**
   * Whether p is past the end of leg i of a route, which isn't its last,
   * near the nearest it came to it, { nm, at }: beyond it along the leg
   * and within OFF_ROUTE_NM of it, or farther, far, once the aircraft
   * reached the route or tracked towards the next point for AWAY_NM, see
   * aimsAt, e.g. after a Direct-To to it; within PASS_NM of it; or, after
   * an early turn, gone on along the next leg from near it, or clearly
   * nearer to the next leg: see PASS_NM.
   * @param {ServerRoute} route
   */
  function pastLeg(p, route, i, near, far) {
    const pts = route.points;
    const nm = rhumbLine(p, pts[i]).nm;
    const leg = toLeg(p, pts[i - 1], pts[i]);
    if ((leg.along >= 1 && (nm <= OFF_ROUTE_NM || far)) || nm <= PASS_NM) {
      return true;
    }
    if (near.nm > NEAR_NM) {
      return false;
    }
    const track = rhumbLine(pts[i], pts[i + 1]).track;
    const gone = rhumbLine(near.at, p);
    if (
      nm > near.nm + PASS_NM &&
      gone.nm > AWAY_NM &&
      degreesApart(gone.track, track) <= TRACK_DEG
    ) {
      return true;
    }
    const next = toLeg(p, pts[i], pts[i + 1]);
    return nm <= NEAR_NM && next.along > 0 && next.nm < leg.nm - NEXT_LEG_NM;
  }

  /**
   * The points of a route from point from on, not its start, that the
   * GPS's waypoints, gps, { prev, next }, fly to, by index, in order:
   * those named as next whose point before is named as prev, unless prev
   * names no point of the route, e.g. after a Direct-To or on a SID, or
   * is "", see Tracker.gpsTakes, so that a plan of the departure and the
   * destination alone isn't the leg to the destination; none for next
   * "", nor for the route's start again, e.g. of a round trip, while the
   * aircraft at p is near it, where the GPS may name the departure
   * aerodrome. names, see namedAs.
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function gpsPoints(route, names, gps, from, p) {
    const pts = route.points;
    const start = pts[0];
    if (
      !gps.next ||
      (namedAs(route, names, 0, gps.next) &&
        distanceM(p.lat, p.lon, start.lat, start.lon) <= NEAR_START_M)
    ) {
      return [];
    }
    const prevOn =
      !!gps.prev && pts.some((_, k) => namedAs(route, names, k, gps.prev));
    const ks = [];
    for (let k = Math.max(1, from); k < pts.length; k++) {
      if (
        namedAs(route, names, k, gps.next) &&
        (!prevOn || namedAs(route, names, k - 1, gps.prev))
      ) {
        ks.push(k);
      }
    }
    return ks;
  }

  /**
   * Whether the aircraft at p tracks towards point on its true track:
   * ahead of it, the track passing within OFF_ROUTE_NM of it, not, e.g.,
   * along the route farther off.
   */
  function aimsAt(p, track, point) {
    if (!Number.isFinite(track)) {
      return false;
    }
    const to = rhumbLine(p, point);
    const deg = degreesApart(to.track, track);
    return deg < 90 && to.nm * Math.sin(deg * (Math.PI / 180)) <= OFF_ROUTE_NM;
  }

  /**
   * Whether point is ahead of the aircraft at p on its true track: within
   * AHEAD_DEG of it, or within NEAR_NM, or without a track.
   */
  function ahead(p, track, point) {
    const to = rhumbLine(p, point);
    return (
      !Number.isFinite(track) ||
      to.nm <= NEAR_NM ||
      degreesApart(to.track, track) <= AHEAD_DEG
    );
  }

  /**
   * Whether point k of a route has ident, in capitals, as its ident, its
   * name, or its name in names, as the avionics have it, e.g. VRP01 for a
   * user waypoint, see Tracker.tick: never "".
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function namedAs(route, names, k, ident) {
    const point = route.points[k];
    return (
      !!ident &&
      [point.ident, point.name, names && names[k]].some(
        (n) => typeof n === "string" && n.trim().toUpperCase() === ident,
      )
    );
  }

  // What the sim gives for a GPS waypoint without a GPS plan, not a
  // waypoint: "0", or with the TDS GTNXi once the avionics are on, "PPOS"
  // for the last and "GARMIN" for the next.
  const NO_GPS_IDENTS = new Set(["0", "PPOS", "GARMIN"]);

  /**
   * A GPS waypoint's ident, a string SimVar, trimmed, in capitals: "" for
   * none, also for one of NO_GPS_IDENTS.
   */
  function gpsIdent(v) {
    const ident = typeof v === "string" ? v.trim().toUpperCase() : "";
    return NO_GPS_IDENTS.has(ident) ? "" : ident;
  }

  /**
   * Point k of a route as the log on the PC names it: by its ident, else
   * as the avionics have it, see namedAs, else its name, else its
   * position.
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function pointName(route, names, k) {
    const point = route.points[k];
    return String(
      point.ident || (names && names[k]) || point.name || position(point),
    );
  }

  /**
   * The heading to steer for a true track with wind, { dir, kt }, at a
   * true airspeed, near p, as magnetic gives it: null too slow for one,
   * below MIN_LIVE_KT, or where the wind is too strong to hold the track.
   */
  function headingFor(track, wind, tas, p) {
    if (!(tas >= MIN_LIVE_KT)) {
      return null;
    }
    const rad = Math.PI / 180;
    const kt = wind && wind.kt > 0 ? wind.kt : 0;
    const sin = (kt * Math.sin((wind.dir - track) * rad)) / tas;
    if (Math.abs(sin) > 1) {
      return null;
    }
    return magnetic(track + Math.asin(sin) / rad, p.lat, p.lon);
  }

  /**
   * Where a position is to a leg from a to b, flat over the leg's length:
   * { nm, along }, its distance to the leg and how far along it, 0 at a,
   * 1 at b.
   */
  function toLeg(p, a, b) {
    const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
    const bx = lonApart(a.lon, b.lon) * k;
    const by = b.lat - a.lat;
    const px = lonApart(a.lon, p.lon) * k;
    const py = p.lat - a.lat;
    const len2 = bx * bx + by * by;
    const along = len2 > 0 ? (px * bx + py * by) / len2 : 1;
    const t = Math.max(0, Math.min(1, along));
    const dx = px - t * bx;
    const dy = py - t * by;
    return { nm: Math.sqrt(dx * dx + dy * dy) * 60, along };
  }

  /**
   * Degrees of longitude from a to b, east positive, the short way, as
   * rhumbLine goes: over 180° too.
   */
  function lonApart(a, b) {
    const d = (b - a) % 360;
    return d > 180 ? d - 360 : d < -180 ? d + 360 : d;
  }

  /** Seconds from one UTC time of day to another, over midnight too. */
  function secondsBetween(from, to) {
    return (to - from + SECONDS_PER_DAY) % SECONDS_PER_DAY;
  }
