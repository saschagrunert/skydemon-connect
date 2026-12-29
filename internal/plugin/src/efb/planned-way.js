  // ---- The SID and the STAR of a SimBrief plan ------------------------------

  // One of their points as SkyDemonConnect tells it, see ServerProcedures: as
  // the route plugin tells the avionics' own, see PLAN_POINT.
  const WAY_POINT = /^\.([A-Z0-9]{1,8})_(-?\d+\.\d+)_(-?\d+\.\d+)$/;
  // The idents of the GPS's next waypoint that tell where it flies: a fix's a
  // chart shows, and an approach's, e.g. CF24, FI24 or RW24. Any other, e.g.
  // USR, D280A, 1350FT or INTERC, tells nothing. UNCONFIRMED: how a GTN names
  // a point of its data that no chart shows, e.g. D261H.
  const CHART_FIX = /^(?!USR$|USER$)(?:[A-Z]{1,5}|[A-Z]{2}\d{3})$/;
  const APPROACH_FIX = /^[A-Z]{2}\d{2}[A-Z]?$/;
  const GPS_RUNWAY = /^RW0?(\d{1,2}[A-Z]?)$/;
  // For how many seconds the GPS flies elsewhere before a SID or a STAR isn't
  // followed: a GTN shows others for some 3 s while it loads one. And the
  // aircraft, off all of it, where the GPS tells nothing.
  const ELSEWHERE_S = 10;
  const ASTRAY_S = 60;
  // How a note of it for SkyDemonConnect's log starts: its
  // routeserver.FlownNote, as contract_internal_test.go checks.
  const FLOWN_NOTE = "pilot log: ";

  /**
   * One of their points: key is how PlanLog knows it, see planOf, "" before
   * the first look.
   * @typedef {{ name: string, lat: number, lon: number, text: string, key: string }} WayPoint
   */

  /**
   * The SID or the STAR planned, by kind, "SID" or "STAR": flown on the leg to
   * point leg of the route, by own, its points between the route's. off: it
   * isn't followed, "gps", as the GPS flies elsewhere, or "astray", as the
   * aircraft does, but for the first kept of them, flown before that; "" while
   * it may be. hides: that leaves some out. ended: the GPS flew to its last.
   * seen: the aircraft was seen on its leg since the takeoff, or the GPS flying
   * to it, else, e.g. the page loaded anew, whether it was flown isn't known.
   * @typedef {{ kind: string, leg: number, own: WayPoint[], name: string, fix: string, runway: string, off: string, kept: number, hides: boolean, ended: boolean, seen: boolean }} PlannedProcedure
   */

  /**
   * One point of the pilot log with them: of the route by index, else null,
   * and own, see PlannedProcedure.
   * @typedef {{ index: number | null, own: WayPoint | null }} WayListed
   */

  /**
   * The points text tells, null for none, or one with anything odd in it.
   * @param {string | undefined} text
   * @returns {WayPoint[] | null}
   */
  function wayOf(text) {
    /** @type {WayPoint[]} */
    const points = [];
    for (const part of (text || "").split("~")) {
      const m = WAY_POINT.exec(part);
      if (!m) {
        return null;
      }
      const [, name, lat, lon] = m;
      points.push({
        name,
        lat: Number(lat),
        lon: Number(lon),
        text: part,
        key: "",
      });
    }
    return points;
  }

  /**
   * The SID and the STAR SimBrief planned with route that still join it: the
   * SID ends at its first point after the start, the STAR begins at its last
   * before the destination. The others are names only, on the page Plan.
   * @param {ServerRoute} route
   * @returns {PlannedProcedure[]}
   */
  function plannedWays({ points, procedures }) {
    const p = procedures || {};
    const last = points.length - 1;
    const joins = (/** @type {WayPoint} */ a, /** @type {ServerPoint} */ b) =>
      distanceM(a.lat, a.lon, b.lat, b.lon) <= AERODROME_MATCH_M;
    const way = (kind, leg, own, name, fix, runway) => ({
      kind,
      leg,
      own,
      name: name || "",
      fix: fix || "",
      runway: runway || "",
      off: "",
      kept: 0,
      hides: false,
      ended: false,
      seen: false,
    });
    const [sid, star] = last > 1 ? [p.sidPoints, p.starPoints].map(wayOf) : [];
    const ways = [];
    if (sid && joins(sid[sid.length - 1], points[1])) {
      ways.push(way("SID", 1, sid.slice(0, -1), p.sid, p.sidTo, p.runway));
    }
    if (star && joins(star[0], points[last - 1])) {
      const { star: name, via, arrivalRunway } = p;
      ways.push(way("STAR", last, star.slice(1), name, via, arrivalRunway));
    }
    return ways;
  }

  /**
   * Makes of the SID and the STAR SimBrief planned what a route plugin tells
   * of the avionics' own, for PlanLog, where the avionics tell no flight plan,
   * e.g. a GTN: the route with their points, and the one flown to, by the
   * GPS's next waypoint. The leg is the tracker's; past a point the GPS stays
   * at, PlanLog goes on by itself. The points of one the GPS or the aircraft
   * doesn't follow are left out until it does: see judge. What the GPS has
   * loaded isn't known, so nothing here says it is that SID or STAR.
   */
  class PlannedWay {
    constructor() {
      // alone: no route plugin loads the routes in this flight.
      this.alone = false;
      /** @type {ServerRoute | null} */
      this.route = null;
      this.of = "";
      this.held = false;
      this.start(null);
    }

    /**
     * Starts over, with the ways of route, null for none: one of the same
     * points as in was, of the route before, as that was judged.
     * @param {ServerRoute | null} route
     * @param {PlannedProcedure[]} [was]
     */
    start(route, was = []) {
      /** @type {PlannedProcedure[]} */
      this.ways = (route ? plannedWays(route) : []).map((way) => {
        const textOf = (/** @type {PlannedProcedure} */ w) =>
          [w.kind, w.name].concat(w.own.map((p) => p.text)).join("~");
        const same = was.find((w) => textOf(w) === textOf(way));
        const { off, kept, hides, ended, seen } = same || way;
        return Object.assign(way, { off, kept, hides, ended, seen });
      });
      // to is the point flown to, a WayPoint or a route's index, as told last,
      // null before.
      /** @type {WayPoint | number | null} */
      this.to = null;
      // next is the GPS's next waypoint, since when, along where the aircraft
      // began to fly along another leg since, null while it doesn't, and spent
      // that it counts no more, see legOf; sure see PlanLog.look.
      this.next = "";
      /** @type {number} */
      this.nextSince = NaN;
      /** @type {{ lat: number, lon: number } | null} */
      this.along = null;
      this.spent = false;
      /** @type {boolean} */
      this.sure = false;
      // What was told of which way last, and since when, see judge.
      this.verdict = { kind: "", says: "", since: NaN };
    }

    /**
     * What PlanLog.look takes of route's SID and STAR, null without one:
     * text, procedures, see proceduresOf, and sure.
     * @param {ServerRoute} route
     * @param {Tracker} tracker
     * @param {PlanLog} planLog
     * @param {{ zulu: number, onGround: boolean, ac: { lat: number, lon: number } | null, set: number }} now
     * @returns {{ text: string, procedures: string, sure: boolean } | null}
     */
    look(route, tracker, planLog, now) {
      const { holding, gps } = tracker;
      if (route !== this.route) {
        this.route = route;
        const of = JSON.stringify([
          route.procedures,
          route.points.map((p) => [p.lat, p.lon]),
        ]);
        if (of !== this.of) {
          this.of = of;
          this.start(route, this.ways);
        }
      }
      if (holding && !this.held) {
        this.start(route);
      }
      this.held = holding;
      if (this.ways.length === 0) {
        return null;
      }
      this.nextSince = timeOfDay(this.nextSince + now.set);
      this.verdict.since = timeOfDay(this.verdict.since + now.set);
      if (gps.next !== this.next || Number.isNaN(this.nextSince)) {
        this.next = gps.next;
        this.nextSince = now.zulu;
        this.along = null;
        this.spent = false;
      }
      const track = now.ac ? tracker.trackOf(now.ac) : NaN;
      const leg = this.legOf(route, tracker, planLog, now.ac, track);
      const way = this.wayOn(leg, route);
      if (way) {
        this.judge(way, leg, route, tracker, planLog, now, track);
      }
      this.left(leg, route, tracker, planLog, now);
      const list = this.list(route);
      if (list.length > MAX_PLAN_POINTS) {
        return null;
      }
      const to = this.flownTo(list, leg, way, route, tracker, now.ac, track);
      this.to = list[to].own || Number(list[to].index);
      return {
        text: [route.id, to, "", ""]
          .concat(list.map((p) => (p.own ? p.own.text : String(p.index))))
          .join("~"),
        procedures: this.told(list, way, route, tracker),
        sure: this.sure,
      };
    }

    /**
     * The leg of route flown, by the point it goes to: the tracker's, but the
     * SID's while the GPS flies to one of its points, or from one to its end.
     * The tracker knows only the straight line there, and may be past it while
     * the SID still leads around it. Not once that is flown past, or the
     * aircraft flew along the tracker's leg for AWAY_NM, not to it, as the GPS
     * may be suspended. And the last while the GPS flies on from the STAR to
     * the destination, which the tracker may not know yet off the route.
     */
    legOf(route, tracker, planLog, ac, track) {
      const { holding, gps, names } = tracker;
      const [sid, star] = ["SID", "STAR"].map((kind) =>
        this.ways.find((w) => w.kind === kind),
      );
      const ends =
        !!star &&
        !holding &&
        star.own.some((p) => p.name === gps.prev) &&
        namedAs(route, names, star.leg, gps.next);
      const leg = ends ? star.leg : tracker.legIndex || 1;
      this.sure = this.ways.some(
        (w) =>
          w.leg === leg &&
          !w.hides &&
          !holding &&
          w.own.some((p) => p.name === gps.next),
      );
      if (!sid || sid.hides || holding) {
        return leg;
      }
      const own = sid.own.find((p) => p.name === gps.next);
      if (
        !own &&
        !(
          sid.own.some((p) => p.name === gps.prev) &&
          namedAs(route, names, 1, gps.next)
        )
      ) {
        return leg;
      }
      const [from, end] = [route.points[leg - 1], route.points[leg]];
      const on =
        leg > 1 &&
        !!ac &&
        fliesAlong(ac, track, from, end) &&
        toLeg(ac, from, end).along > 0 &&
        !ahead(ac, track, own || route.points[1]);
      this.along = on ? this.along || ac : null;
      this.spent =
        this.spent ||
        planLog.over.includes(own ? own.key : "#1") ||
        (!!this.along && rhumbLine(this.along, ac).nm >= AWAY_NM);
      this.sure = !this.spent;
      return this.spent ? leg : 1;
    }

    /**
     * The way judged on leg: the one flown there, or, on the leg before the
     * STAR's, unless that is the SID's, that, as ATC may clear the aircraft
     * from there straight to an approach. The STAR too once flown to, also
     * where the tracker, away from the route, isn't on its leg yet.
     * @param {number} leg
     * @param {ServerRoute} route
     * @returns {PlannedProcedure | null}
     */
    wayOn(leg, route) {
      const star = this.ways.find((w) => w.kind === "STAR");
      if (star && star.own.some((p) => p === this.to)) {
        return star;
      }
      const before = leg > 1 && leg === route.points.length - 2;
      return this.ways.find((w) => w.leg === leg) || (before && star) || null;
    }

    /**
     * Judges whether way is followed on leg: not once the GPS flies elsewhere
     * for ELSEWHERE_S, or, where that tells nothing, the aircraft, in the air,
     * for ASTRAY_S; again as soon as the GPS flies to it, or the aircraft
     * along it, where that alone told. Its points flown before that stay. On
     * the ground before the takeoff, a GPS that tells nothing for that long
     * takes it back too.
     */
    judge(way, leg, route, tracker, planLog, { zulu, onGround, ac }, track) {
      const { holding } = tracker;
      let says = this.heard(way, leg, route, tracker, ac);
      if (!says && !onGround && ac && way.leg === leg) {
        says = this.flies(way, route.points, ac, track);
      }
      const { verdict } = this;
      if (says !== verdict.says || way.kind !== verdict.kind) {
        this.verdict = { kind: way.kind, says, since: zulu };
      }
      if (onGround && !holding) {
        return;
      }
      const since = says === "gps" ? this.nextSince : this.verdict.since;
      const lasts = timeOfDay(zulu - since);
      if (says === "on" || (!says && holding && lasts >= ELSEWHERE_S)) {
        way.off = "";
        if (way.hides) {
          way.hides = false;
          this.note(way, "");
        }
      } else if (says && lasts >= (says === "gps" ? ELSEWHERE_S : ASTRAY_S)) {
        this.leaveOut(way, says, planLog, tracker.gps.next);
      }
    }

    /**
     * Leaves the SID's points not flown out too where the GPS flew on from it
     * to a later leg at once, by a Direct-To to a point beyond its end.
     * Not where it wasn't seen there, e.g. the page loaded anew since.
     */
    left(leg, route, tracker, planLog, { zulu }) {
      const sid = this.ways.find((w) => w.kind === "SID");
      if (!sid || sid.own.length === 0) {
        return;
      }
      const { gps, legIndex, passed } = tracker;
      const { next } = gps;
      // Without its takeoff, the tracker's first leg may be a guess.
      sid.seen =
        sid.seen ||
        (legIndex === 1 && typeof passed[0] === "number") ||
        sid.own.some((p) => p.name === next);
      sid.ended = sid.ended || next === sid.own[sid.own.length - 1].name;
      if (
        leg > 1 &&
        sid.seen &&
        !sid.ended &&
        !sid.off &&
        timeOfDay(zulu - this.nextSince) >= ELSEWHERE_S &&
        this.heard(sid, 1, route, tracker, null) === "gps"
      ) {
        this.leaveOut(sid, "gps", planLog, next);
      }
    }

    /**
     * Leaves the points of way that weren't flown out of the pilot log, as off
     * says, next being the GPS's: see PlannedProcedure.
     */
    leaveOut(way, off, planLog, next) {
      const was = way.hides;
      if (!way.off) {
        const flown = way.own.map(({ key }) => planLog.flew(key));
        way.kept = flown.lastIndexOf(true) + 1;
        way.hides = way.kept < way.own.length;
      }
      way.off = off;
      if (way.hides !== was) {
        this.note(way, next);
      }
    }

    /**
     * What the GPS's waypoints tell of way on leg, the aircraft at ac: "on",
     * it flies to it, "gps", elsewhere, "" for neither: unknown isn't elsewhere.
     */
    heard(way, leg, route, tracker, ac) {
      const { gps, holding, names } = tracker;
      const { next } = gps;
      const own = way.own.map((p) => p.name);
      if (own.includes(next)) {
        return "on";
      }
      if (
        !next ||
        // From its last point on: it was flown.
        (own.length > 0 && gps.prev === own[own.length - 1]) ||
        // The point the leg begins at, not gone on from yet, or again.
        namedAs(route, names, leg - 1, next) ||
        this.ways.some((w) => w.own.some((p) => p.name === next))
      ) {
        return "";
      }
      const before = way.leg !== leg;
      const at = route.points
        .map((_, i) => i)
        .filter((i) => namedAs(route, names, i, next));
      if (at.length > 0) {
        return before
          ? at.includes(leg)
            ? "on"
            : ""
          : !holding && at.some((i) => i >= leg)
            ? "gps"
            : "";
      }
      if (way.kind === "STAR" && APPROACH_FIX.test(next)) {
        return "gps";
      }
      // On from the route's own point it may be one on the way to the next
      // that SkyDemon's route hasn't.
      const [from, end] = [route.points[leg - 1], route.points[leg]];
      const between =
        before &&
        namedAs(route, names, leg - 1, gps.prev) &&
        (!ac || toLeg(ac, from, end).nm <= NEAR_NM);
      return CHART_FIX.test(next) && !between ? "gps" : "";
    }

    /**
     * What the way the aircraft flies at ac, on its true track, tells of way:
     * "astray", off all of it, "on", along it again, else "".
     */
    flies(way, points, ac, track) {
      const line = [points[way.leg - 1], ...way.own, points[way.leg]];
      const legs = line.slice(1).map((p, i) => [line[i], p]);
      if (legs.every(([a, b]) => toLeg(ac, a, b).nm > OFF_ROUTE_NM)) {
        return "astray";
      }
      return way.off === "astray" &&
        legs.some(([a, b]) => fliesAlong(ac, track, a, b))
        ? "on"
        : "";
    }

    /**
     * Tells the log on the PC, see keepNotes, that the pilot log leaves out
     * points of way, or has them again, by which one sees whether that was
     * right.
     */
    note({ kind, name, off, hides }, next) {
      const what = "SimBrief's " + kind + (name ? " " + name : "");
      const text = hides
        ? "leaves out " +
          what +
          ": " +
          (off === "gps" ? "the GPS flies to " + next : "flown elsewhere")
        : "has " + what + " again";
      console.log("[SkyDemonConnect] " + FLOWN_NOTE + text);
      keepNotes([FLOWN_NOTE + text], false);
    }

    /**
     * The points of the pilot log: route's with those of its ways before the
     * points their legs go to. Their keys are as planOf gives them.
     * @param {ServerRoute} route
     * @returns {WayListed[]}
     */
    list(route) {
      /** @type {WayListed[]} */
      const list = [];
      const keys = new Set();
      route.points.forEach((_, index) => {
        for (const way of this.ways.filter((w) => w.leg === index)) {
          for (const own of this.shown(way)) {
            own.key = own.name;
            while (keys.has(own.key)) {
              own.key += "'";
            }
            keys.add(own.key);
            list.push({ index: null, own });
          }
        }
        list.push({ index, own: null });
      });
      return list;
    }

    /** Those of way's points the pilot log has. */
    shown(way) {
      return way.hides ? way.own.slice(0, way.kept) : way.own;
    }

    /**
     * The point of list flown to, by its number: the one the GPS flies to, a
     * planned one from leg on, or the leg's; back to one, or on to one behind
     * the leg's, only once it is ahead of the aircraft at ac on its true
     * track, as the GPS may name one flown long ago for a while. Without a
     * word of it, the one before stays; after way, once flown or not
     * followed, the leg's.
     */
    flownTo(list, leg, way, route, tracker, ac, track) {
      const numberOf = (/** @type {number} */ index) =>
        list.findIndex((p) => p.index === index);
      const [first, last] = [numberOf(leg - 1) + 1, numberOf(leg)];
      const was = Math.max(
        first,
        list.findIndex((p) => (p.own || p.index) === this.to),
      );
      const { gps, holding, names } = tracker;
      if (!holding && gps.next) {
        const named = list
          .map((p, i) => ({ p, i }))
          .filter(({ p, i }) =>
            p.own
              ? i >= first && p.own.name === gps.next
              : i === last && namedAs(route, names, leg, gps.next),
          );
        const on =
          named.find(({ i }) => i >= was && i <= Math.max(last, was)) ||
          named.find(({ p }) => !ac || !p.own || ahead(ac, track, p.own));
        if (on) {
          return on.i;
        }
      }
      const own = way && way.leg === leg ? way.own : [];
      const over =
        !!way &&
        way.leg === leg &&
        (way.off !== "" ||
          (!!gps.next &&
            own.length > 0 &&
            gps.prev === own[own.length - 1].name));
      return over ? last : was;
    }

    /**
     * The ways of list as proceduresOf reads them, way the one judged: before
     * the takeoff of the SID what the GPS flies to, the pilot's check that it
     * is loaded, and from which runway where that isn't the one planned; of one
     * not followed what the GPS flies to instead.
     */
    told(list, way, route, tracker) {
      const { gps, holding } = tracker;
      const safe = (/** @type {string} */ ident) =>
        /^[A-Z0-9]{1,8}$/.test(ident) ? ident : "";
      const parts = ["SID", "STAR"].map((kind) => {
        const w = this.ways.find((p) => p.kind === kind);
        if (!w) {
          return "";
        }
        const joint = list.findIndex(
          (p) => p.index === (kind === "SID" ? 1 : w.leg - 1),
        );
        const n = this.shown(w).length;
        let [at, end] =
          kind === "SID" ? [joint - n, joint] : [joint, joint + n];
        let gpsTo = "";
        let from = "";
        if (w.hides) {
          // Without its end, or, none of its points flown, none at all.
          at = kind === "STAR" && n === 0 ? joint + 1 : at;
          end = kind === "SID" ? joint - 1 : joint + n;
          gpsTo = w === way && this.verdict.says === "gps" ? gps.next : "";
        } else if (holding && kind === "SID") {
          const m = GPS_RUNWAY.exec(gps.prev);
          gpsTo = gps.next;
          from =
            m && w.runway && m[1] !== w.runway.replace(/^0/, "")
              ? "_" + gps.prev
              : "";
        }
        return (
          [at, end, w.name, w.fix, w.runway, w.hides ? "x" : "p"].join("_") +
          safe(gpsTo) +
          (safe(gpsTo) ? from : "")
        );
      });
      return [route.id].concat(parts).join("~") + "~";
    }
  }
