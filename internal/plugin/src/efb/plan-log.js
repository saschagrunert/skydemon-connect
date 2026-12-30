  // The most points of the avionics' flight plan the pilot log takes: more
  // than one flown by hand has.
  const MAX_PLAN_POINTS = 150;
  // How the route plugin tells one: the route's points as a run of their
  // indices, or one by its index, any other after a dot by its name; then
  // the position, of the avionics' own always, and the mark.
  const PLAN_RUN = /^(\d+)-(\d+)$/;
  const PLAN_POINT =
    /^(?:(\d+)|\.(\w{1,8}?))(?:_(-?\d+\.\d+)_(-?\d+\.\d+))?(?:_([htv]))?$/;
  // What the marks say below a point's name.
  const VECTORS_MARK = "v";
  /** @type {Record<string, string>} */
  const MARK_TEXTS = {
    h: "Hold: time not counted",
    t: "Procedure turn: time not counted",
    [VECTORS_MARK]: "Vectors: counted as a straight line",
  };

  /**
   * A point of the avionics' flight plan: index is that of the route's point
   * it is, null for one of the avionics' only, called name. at is where the
   * avionics have it, null for where SkyDemon does. key tells it from the
   * others, also as those change: a name may come twice.
   * @typedef {{ index: number | null, name: string, at: { lat: number, lon: number } | null, mark: string, key: string }} PlanPoint
   */

  /**
   * The avionics' flight plan as the route plugin tells it, see its
   * AvionicsPlan: route is the ID of the route it loaded, to the point flown
   * to, how "d" by a Direct-To, "o" by one the avionics don't go on after,
   * else "", and approach where the approach begins, null without one.
   * points as told, by which one is told from another.
   * @typedef {{ route: string, to: number, how: string, approach: { at: number, name: string } | null, points: PlanPoint[], told: string }} AvionicsFlown
   */

  /**
   * Reads text, null for none or one with anything odd in it: the pilot log
   * is SkyDemon's then.
   * @param {string} text
   * @returns {AvionicsFlown | null}
   */
  function planOf(text) {
    const [route, to, how, approach, ...parts] = text.split("~");
    /** @type {PlanPoint[]} */
    const points = [];
    const keys = new Set();
    /** @param {Omit<PlanPoint, "key">} p */
    const add = (p) => {
      let key = p.index !== null ? "#" + p.index : p.name;
      if (p.index !== null && keys.has(key)) {
        return false;
      }
      while (keys.has(key)) {
        key += "'";
      }
      keys.add(key);
      return points.push(Object.assign(p, { key })) <= MAX_PLAN_POINTS;
    };
    const own = (index) => ({ index, name: "", at: null, mark: "" });
    for (const part of parts) {
      const run = PLAN_RUN.exec(part);
      if (run) {
        const end = Number(run[2]);
        for (let i = Number(run[1]); i <= end; i++) {
          if (!add(own(i))) {
            return null;
          }
        }
        continue;
      }
      const m = PLAN_POINT.exec(part);
      if (!m) {
        return null;
      }
      const at = m[3] ? { lat: Number(m[3]), lon: Number(m[4]) } : null;
      if (
        (at && !(Math.abs(at.lat) <= 90 && Math.abs(at.lon) <= 180)) ||
        (m[2] && !at) ||
        !add({
          index: m[2] ? null : Number(m[1]),
          name: m[2] || "",
          at,
          mark: m[5] || "",
        })
      ) {
        return null;
      }
    }
    const begins = /^(\d+)_(.*)$/.exec(approach || "");
    const flown = /^\d+$/.test(to || "") ? Number(to) : 0;
    if (
      !route ||
      points.length < 2 ||
      points[0].index !== 0 ||
      flown < 1 ||
      flown >= points.length ||
      !["", "d", "o"].includes(how) ||
      (approach !== "" && !(begins && Number(begins[1]) < points.length))
    ) {
      return null;
    }
    return {
      route,
      to: flown,
      how,
      approach: begins ? { at: Number(begins[1]), name: begins[2] } : null,
      points,
      told: (begins ? begins[1] : "") + "~" + parts.join("~"),
    };
  }

  // Of the SID or the STAR in proceduresOf's text: the numbers of its first
  // and its last point, its name, its fix and its runway; of one SimBrief
  // planned, see PlannedWay, whether it is followed, with what the GPS flies
  // to, and the runway the GPS has.
  const PROCEDURE =
    /^(\d+)_(\d+)_([^_]*)_([^\W_]*)_([^\W_]*)(?:_([px])([^\W_]*)(?:_([^\W_]*))?)?$/;

  /**
   * A SID or a STAR loaded in the avionics, by kind, "SID" or "STAR": its
   * points in their flight plan, from at to end, or of one without any of its
   * own the next after it, its name, the fix a SID ends at or a STAR begins
   * at, and its runway, each "" where they don't tell it. Not loaded but
   * SimBrief's with planned: "p", or "x" once it isn't followed, whose points
   * are those flown before that, none with end before at. gps is what the GPS
   * flies to then, and from its runway where that isn't the one planned, each
   * "" for nothing to say.
   * @typedef {{ kind: string, at: number, end: number, name: string, fix: string, runway: string, planned: string, gps: string, from: string }} LoadedProcedure
   */

  // One of the limits behind them: the number of its point, its altitude, in
  // tens of ft or a flight level, of two the upper first, and its speed, each
  // after its kind, see limitText in the route plugin.
  const LIMIT =
    /^(\d{1,3})(?:([aou])(F?\d+)|b(F?\d+)-(F?\d+))?(?:k([aou])(\d+))?$/;

  /**
   * An altitude of a limit, ft, with flightLevel a flight level.
   * @typedef {{ ft: number, flightLevel: boolean }} LimitLevel
   */

  /**
   * What the chart of a SID, a STAR or an approach limits the aircraft to at
   * a point, as the avionics have it: not below over nor above under, both of
   * one altitude for at that, each null without. speed is of the kind "a" at,
   * "o" at least, "u" at most kt, null without.
   * @typedef {{ over: LimitLevel | null, under: LimitLevel | null, speed: { kind: string, kt: number } | null }} Limit
   */

  /**
   * The limit text tells, one of proceduresOf's, by its point, null for one
   * with anything odd in it.
   * @param {string} text
   * @returns {{ at: number, limit: Limit } | null}
   */
  function limitOf(text) {
    const m = LIMIT.exec(text);
    if (!m || !(m[2] || m[4] || m[6])) {
      return null;
    }
    const level = (/** @type {string} */ told) => {
      const flightLevel = told.charAt(0) === "F";
      const ft = flightLevel ? Number(told.slice(1)) * 100 : Number(told) * 10;
      return { ft, flightLevel };
    };
    const [upper, lower] = [m[4] || m[3], m[5] || m[3]].map((told) =>
      told ? level(told) : null,
    );
    return {
      at: Number(m[1]),
      limit: {
        over: m[2] === "u" ? null : lower,
        under: m[2] === "o" ? null : upper,
        speed: m[6] ? { kind: m[6], kt: Number(m[7]) } : null,
      },
    };
  }

  /**
   * The SID and the STAR the avionics have, as the route plugin tells them,
   * see proceduresText there, with the ID of the route it loaded, and the
   * limits at their points and the approach's, by their numbers: none for "",
   * as from an older one, or anything odd.
   * @param {string} text
   * @returns {{ route: string, loaded: LoadedProcedure[], limits: Limit[] }}
   */
  function proceduresOf(text) {
    const [route, ...parts] = text.split("~");
    /** @type {Limit[]} */
    const limits = [];
    for (const part of (parts[2] || "").split("_")) {
      const told = limitOf(part);
      if (told) {
        limits[told.at] = told.limit;
      }
    }
    const loaded = [];
    ["SID", "STAR"].forEach((kind, i) => {
      const m = PROCEDURE.exec(parts[i] || "");
      if (m && Number(m[1]) > 0) {
        loaded.push({
          kind,
          at: Number(m[1]),
          end: Number(m[2]),
          name: m[3],
          fix: m[4],
          runway: m[5],
          planned: m[6] || "",
          gps: m[7] || "",
          from: m[8] || "",
        });
      }
    });
    return { route, loaded, limits };
  }

  /**
   * The part of the flight each point of d's route is on, by its number: "sid",
   * "star" or "approach", the last down to the destination, "" for the others.
   * A point where two meet is the later's.
   * @param {RouteDetails} d
   */
  function partsOf({ route, loaded, approach }) {
    const parts = route.points.map(() => "");
    for (const { kind, at, end } of loaded || []) {
      parts.fill(kind.toLowerCase(), at, end + 1);
    }
    return approach ? parts.fill("approach", approach.at) : parts;
  }

  /**
   * The pilot log of plan, the avionics' flight plan, whose route is d's, as
   * the page shows it, null where it has points d's route doesn't. The
   * route's points keep their names, frequencies and planned fuel, but one
   * that comes before one it was planned after has no planned fuel; the
   * avionics' own have none, nor an altitude: their time before the flight
   * is by the level of the route's next point, changed to where that is. Nor
   * has the destination an altitude behind an approach's points: the cruise's
   * isn't flown there.
   * Its route has an ID of its own, which changes with the points alone: the
   * rows opened stay open as the next leg begins. loaded are the SID and the
   * STAR in the flight plan, and limits those there, by the points' numbers.
   * @param {RouteDetails} d
   * @param {AvionicsFlown} plan
   * @param {{ loaded: LoadedProcedure[], limits: Limit[] }} [procedures]
   * @returns {RouteDetails | null}
   */
  function logOf(d, plan, { loaded, limits } = proceduresOf("")) {
    const pts = d.route.points;
    if (plan.points.some((p) => p.index !== null && p.index >= pts.length)) {
      return null;
    }
    const planned = plannedLeft(d);
    const named = [
      {
        to: d.legs.from,
        toName: d.legs.fromName,
        toPos: d.legs.fromPos,
        toInfo: d.legs.fromInfo,
      },
    ].concat(d.legs.legs);
    /** @type {ServerPoint[]} */
    const points = [];
    const airports = [];
    const left = [];
    // From the last on, by the route's next point.
    let next = pts.length - 1;
    let least = pts.length;
    for (const p of plan.points.slice().reverse()) {
      if (p.index !== null) {
        next = p.index;
        points.unshift(Object.assign({}, pts[next], p.at));
        airports.unshift((d.route.airports || [])[next] || "");
        left.unshift(next < least ? planned[next] : null);
        least = Math.min(least, next);
        continue;
      }
      points.unshift(
        /** @type {ServerPoint} */ (
          Object.assign({}, p.at, {
            levelFt: pts[next].levelFt,
            flightLevel: pts[next].flightLevel,
            levelAtEnd: pts[next].levelAtEnd,
          })
        ),
      );
      airports.unshift("");
      left.unshift(null);
    }
    const route = Object.assign({}, d.route, {
      id: d.route.id + "~" + plan.told,
      points,
      airports,
    });
    const last = plan.points[plan.points.length - 1];
    const there = last.index === pts.length - 1;
    const legs = legsOf(
      route,
      points.map(() => null),
      plan.points.map((p) => p.name || null),
      // It starts at the route's start, see planOf; of another end than the
      // route's the elevation isn't known.
      {
        fromFt: d.legs.fromFt,
        toFt: there ? d.legs.toFt : 0,
        fromKnown: d.legs.fromKnown,
        toKnown: there && d.legs.toKnown,
      },
    );
    plan.points.forEach((p, i) => {
      const leg = legs.legs[i - 1];
      if (p.index === null) {
        leg.levelFt = 0;
      } else if (leg) {
        const { to, toName, toPos, toInfo } = named[p.index];
        Object.assign(leg, { to, toName, toPos, toInfo });
      }
    });
    if (plan.approach && plan.approach.at < legs.legs.length) {
      legs.legs[legs.legs.length - 1].levelFt = 0;
    }
    const { from, fromName, fromPos, fromInfo, nm, sec, fuel } = d.legs;
    Object.assign(legs, { from, fromName, fromPos, fromInfo });
    const same =
      plan.points.length === pts.length &&
      plan.points.every((p, i) => p.index === i && !p.at);
    return {
      route,
      legs,
      plan: d.plan,
      left,
      marks: plan.points.map((p) => p.mark),
      approach: plan.approach,
      loaded,
      limits,
      planned: same ? null : { nm, sec, fuel },
    };
  }

  /**
   * What the tracker shows in the place of the route it follows, see
   * PlanLog.look: d the pilot log's details, legIndex the leg flown, direct
   * whether to its point from where the aircraft is, and passed when each
   * point was passed, as Live has it.
   * @typedef {{ d: RouteDetails, legIndex: number, direct: boolean, passed: (number | null)[] }} FlownLog
   */

  /**
   * Has the pilot log follow the avionics' flight plan once that is no longer
   * the route as loaded, as the route plugin tells it, see planOf. The
   * tracker follows SkyDemon's route all the same: the route's points have
   * their times from it, the others when the aircraft came nearest to them.
   * Where the aircraft flies on past the point the avionics fly to, e.g. as
   * they are suspended, the log goes on by itself, until they fly to another
   * or the aircraft comes back for that point: see flownPast and backTo.
   */
  class PlanLog {
    constructor() {
      // way has the SID and the STAR of SimBrief's plan, see Sender.flownLog.
      this.way = new PlannedWay();
      // made is the last log made, { d, told, name, log }, name those of its
      // approach, SID and STAR with the limits, read the last text read,
      // { text, plan }.
      /** @type {{ d: RouteDetails | null, told: string, name: string, log: RouteDetails | null }} */
      this.made = { d: null, told: "", name: "", log: null };
      /** @type {{ text: string, plan: AvionicsFlown | null }} */
      this.read = { text: "", plan: null };
      /** @type {FlownLog | null} */
      this.shown = null;
      this.restart("");
    }

    /** Starts over, for the route by its ID. */
    restart(routeId) {
      this.routeId = routeId;
      // passed holds when each point was, and closest the nearest the
      // aircraft came to each ahead on the leg flown, { nm, at, zulu }, and
      // how far it was as the leg began, from, by the points' keys; next is
      // the one the avionics fly to, after how, see AvionicsFlown.
      /** @type {Map<string, number>} */
      this.passed = new Map();
      /** @type {Map<string, { nm: number, at: { lat: number, lon: number }, zulu: number, from: number }>} */
      this.closest = new Map();
      this.next = "";
      // over are the points from that one on the aircraft flew past while
      // the avionics didn't go on, and behind those before the leg flown, by
      // their keys. met: it was near each of over since the avionics fly to
      // the first, else it may only have flown away from that: see backTo.
      // along is where it began to fly on along a leg after the point flown
      // to, null while it doesn't, and back that the avionics went back to
      // that point meanwhile, or by a Direct-To: see flownPast.
      /** @type {string[]} */
      this.over = [];
      this.met = false;
      /** @type {string[]} */
      this.behind = [];
      /** @type {{ lat: number, lon: number } | null} */
      this.along = null;
      this.back = false;
      // left: next, a Direct-To's the avionics don't go on after, was flown
      // over and left. farOut: the aircraft was away from the log's end since
      // the takeoff, so that a landing there ends it. ended: it landed there,
      // and the log stays as it is; null in the air.
      this.left = false;
      this.farOut = false;
      /** @type {boolean | null} */
      this.ended = null;
      // sure: see look. flying is the point the log flies to, by its key.
      this.sure = false;
      this.flying = "";
    }

    /**
     * The pilot log for d, the details of the route tracker follows, with
     * text the route plugin's and procedures its SID, STAR and limits, null
     * for SkyDemon's: also once the aircraft flew over a point off the route
     * it had a Direct-To to, which the avionics stay with, until they fly to
     * something else. Once landed at its end it stays as it was, whatever the
     * avionics do then. zulu, ac, null without a position, onGround and set, by
     * how much the sim's clock was set, are the tracker's. sure: text's point
     * flown to is one the GPS names, which goes on by itself, see PlannedWay:
     * it is passed without that only once the aircraft was near it, e.g. not
     * by a takeoff away from the SID.
     * @param {RouteDetails} d
     * @param {string} text
     * @param {Tracker} tracker
     * @param {{ zulu: number, onGround: boolean, ac: { lat: number, lon: number } | null, set: number }} now
     * @param {string} [procedures]
     * @param {boolean} [sure]
     * @returns {FlownLog | null}
     */
    look(d, text, tracker, now, procedures = "", sure = false) {
      if (this.routeId !== d.route.id || tracker.holding) {
        this.restart(d.route.id);
      }
      if (now.set) {
        this.passed.forEach((at, key) =>
          this.passed.set(key, timeOfDay(at + now.set)),
        );
        this.closest.forEach((c) => (c.zulu = timeOfDay(c.zulu + now.set)));
        this.shown =
          this.shown &&
          Object.assign({}, this.shown, {
            passed: this.shown.passed.map((at) => withClock(at, now.set)),
          });
      }
      if (!now.onGround || tracker.landedOn !== d.route.id) {
        this.ended = null;
      } else if (this.ended === null) {
        this.ended = this.landed(d, tracker, now.ac);
      }
      if (this.ended) {
        return this.shown;
      }

      this.sure = sure;
      if (this.read.text !== text) {
        this.read = { text, plan: planOf(text) };
      }
      const plan = this.read.plan;
      const log =
        plan && plan.route === d.route.id
          ? this.log(d, plan, procedures)
          : null;
      if (now.ac && !now.onGround) {
        const end = (log || d).route.points.slice(-1)[0];
        this.farOut = this.farOut || rhumbLine(now.ac, end).nm > OFF_ROUTE_NM;
      }
      if (!plan || !log) {
        // What it flew past stays so, should the same text come again.
        this.closest.clear();
        this.shown = null;
        return null;
      }
      const legIndex = tracker.holding
        ? 1
        : this.fly(plan, log.route.points, tracker, now);
      this.shown = this.left
        ? null
        : {
            d: log,
            legIndex,
            direct: plan.how !== "" && legIndex === plan.to && !tracker.holding,
            passed: plan.points.map((p, i) => {
              if (i >= legIndex) {
                return null;
              }
              const own = p.index !== null ? tracker.passed[p.index] : null;
              const at = this.passed.get(p.key);
              return typeof own === "number"
                ? own
                : at !== undefined
                  ? at
                  : null;
            }),
          };
      return this.shown;
    }

    /** The log of plan for d, with procedures, the same while all are. */
    log(d, plan, procedures) {
      const name = (plan.approach ? plan.approach.name : "") + "~" + procedures;
      const { made } = this;
      if (made.d !== d || made.told !== plan.told || made.name !== name) {
        const of = proceduresOf(procedures);
        this.made = {
          d,
          told: plan.told,
          name,
          log: logOf(d, plan, of.route === plan.route ? of : undefined),
        };
      }
      return this.made.log;
    }

    /**
     * The leg flown of plan, whose points are at points, by the point it goes
     * to: the one the avionics fly to, or a later one once the aircraft flew
     * past that, see flownPast, until they fly to another, see turned, or it
     * comes back, see backTo. As the leg changes, the points before it are
     * timed, each within NEAR_NM.
     * @param {AvionicsFlown} plan
     * @param {ServerPoint[]} points
     * @param {Tracker} tracker
     * @param {{ zulu: number, ac: { lat: number, lon: number } | null }} now
     */
    fly(plan, points, tracker, { zulu, ac }) {
      const { to } = plan;
      const keys = plan.points.map((p) => p.key);
      const track = ac ? tracker.trackOf(ac) : NaN;
      if (this.next !== plan.how + keys[to]) {
        this.turned(plan, keys, points, ac, track);
      }
      // Another flight plan since: those still in it count, but its end.
      const other = this.over.findIndex(
        (key, k) => key !== keys[to + k] || to + k === points.length - 1,
      );
      if (other !== -1) {
        this.over.length = other;
      }
      let i = to + this.over.length;
      if (ac) {
        const back = this.backTo(points, to, i, ac, track);
        if (back < i) {
          keys.slice(back, i).forEach((key) => this.passed.delete(key));
          this.over.length = back - to;
          this.closest.clear();
          i = back;
        }
        this.nears(keys, points, i, zulu, ac);
        const past = this.flownPast(plan, points, i, ac, track);
        if (past > i) {
          // Not those it only flew away from since the avionics went back.
          const flown = keys.slice(i, past);
          this.timed(
            flown.filter((key) => {
              const near = this.closest.get(key);
              return near && near.nm < near.from;
            }),
          );
          this.met =
            (this.met || this.over.length === 0) &&
            flown.every((key) => this.passed.has(key));
          this.over.push(...flown);
          i = past;
        }
        this.left = this.left || this.leaves(plan, points, ac);
      }
      this.behind = keys.slice(0, i);
      this.flying = keys[i];
      return i;
    }

    /**
     * Has the log follow the avionics to the point of plan they fly to now,
     * another than before, back too. It stays past one the aircraft flies on
     * from, though: as they go on to one the log went past by itself, or as
     * vectors to final are activated on final, inside their fix. The points
     * from there on aren't passed anymore. ac is null where the aircraft's
     * position isn't known.
     */
    turned(plan, keys, points, ac, track) {
      const { to, how } = plan;
      const vectored = plan.points[to].mark === VECTORS_MARK;
      const on = ac && how === "" ? legAfter(ac, track, points, to) : -1;
      const stays =
        on !== -1 &&
        (this.over.includes(keys[to]) ||
          (vectored && toLeg(ac, points[on], points[on + 1]).nm <= PASS_NM));
      const past = stays ? on + 1 : to;
      this.timed(keys.slice(0, past));
      keys.slice(past).forEach((key) => this.passed.delete(key));
      this.back = how !== "" || this.behind.includes(keys[to]);
      this.over = keys.slice(to, past);
      this.met = false;
      this.next = how + keys[to];
      this.left = false;
    }

    /**
     * The point the log goes back to from point i of points, past the one the
     * avionics fly to, to, as the aircraft at ac, on its true track, comes
     * back, else i: the one before once it is before the leg flown again, e.g.
     * for another approach, of which suspended avionics tell nothing; or to
     * once it turned round from the leg flown, not on along a later one, where
     * it only flew away from to or one after it, e.g. on a missed approach
     * with the next one activated already. Elsewhere that may be a circuit.
     * @param {ServerPoint[]} points
     * @param {number} to
     * @param {number} i
     * @param {{ lat: number, lon: number }} ac
     * @param {number} track
     */
    backTo(points, to, i, ac, track) {
      if (i === to) {
        return i;
      }
      const [from, end] = [points[i - 1], points[i]];
      if (
        !this.met &&
        degreesApart(rhumbLine(from, end).track, track) > 90 &&
        legAfter(ac, track, points, i) === -1
      ) {
        return to;
      }
      return toLeg(ac, from, end).along < 0 ? i - 1 : i;
    }

    /**
     * Notes how near the aircraft at ac comes to each of points from point i
     * on, by their keys.
     */
    nears(keys, points, i, zulu, ac) {
      for (let k = i; k < points.length; k++) {
        const nm = rhumbLine(ac, points[k]).nm;
        const near = this.closest.get(keys[k]);
        if (!near || nm < near.nm) {
          const from = near ? near.from : nm;
          this.closest.set(keys[k], { nm, at: ac, zulu, from });
        }
      }
    }

    /**
     * Whether the aircraft at ac left the point flown to by a Direct-To the
     * avionics don't go on after. Flown over only where it came much nearer
     * to it: one may be given just past its point.
     */
    leaves(plan, points, ac) {
      const near = this.closest.get(plan.points[plan.to].key);
      return (
        plan.how === "o" &&
        plan.to < points.length - 1 &&
        !!near &&
        near.nm <= Math.min(NEAR_NM, near.from / 2) &&
        rhumbLine(ac, points[plan.to]).nm >= AWAY_NM
      );
    }

    /** Whether the aircraft was near the point key, flown past or to. */
    flew(key) {
      const near = key === this.flying ? this.closest.get(key) : undefined;
      return this.passed.has(key) || (!!near && near.nm <= NEAR_NM);
    }

    /** Times those of the points keys flown past, as another leg begins. */
    timed(keys) {
      for (const key of keys) {
        const near = this.closest.get(key);
        if (near && near.nm <= NEAR_NM) {
          this.passed.set(key, near.zulu);
        }
      }
      this.closest.clear();
      this.along = null;
    }

    /**
     * The point the log goes on to as the aircraft at ac, on its true track,
     * flew past point i of plan, whose points are at points, else i: on
     * along a leg after it, see legAfter, since it was nearest to it. Within
     * PASS_NM of the leg for PASS_NM, so that the avionics go on first unless
     * suspended, and within half TRACK_DEG of its track, so that a turn into
     * a hold there doesn't count, also one begun some seconds late: once past
     * the point on the next leg as the tracker's route goes on, see pastLeg,
     * or where it is vectored there, by no leg. Or for AWAY_NM, as that route
     * joins a later leg, which it takes where they went back to the point,
     * for the aircraft to turn back too. Not where the avionics hold or turn,
     * nor past a Direct-To they don't go on after, nor one named for sure, see
     * look, before the aircraft was near it.
     * @param {AvionicsFlown} plan
     * @param {ServerPoint[]} points
     * @param {number} i
     * @param {{ lat: number, lon: number }} ac
     * @param {number} track
     */
    flownPast(plan, points, i, ac, track) {
      const { key, mark } = plan.points[i];
      const vectored = mark === VECTORS_MARK;
      const near = this.closest.get(key);
      if (
        !near ||
        plan.how === "o" ||
        (mark && !vectored) ||
        (this.sure && i === plan.to && near.nm > NEAR_NM)
      ) {
        return i;
      }
      const on = legAfter(ac, track, points, i);
      if (on === -1 || near.at === ac) {
        this.along = null;
        this.back = this.back && on !== -1;
        return i;
      }
      this.along = this.along || ac;
      const nm = rhumbLine(this.along, ac).nm;
      const [from, end] = [points[on], points[on + 1]];
      const past =
        nm >= AWAY_NM ||
        (!this.back &&
          nm >= PASS_NM &&
          toLeg(ac, from, end).nm <= PASS_NM &&
          degreesApart(rhumbLine(from, end).track, track) <= TRACK_DEG / 2 &&
          (vectored ||
            (fliesAlong(ac, track, points[i], points[i + 1]) &&
              (near.nm <= PASS_NM ||
                pastLeg(ac, { points }, i, near, false)))));
      return past ? on + 1 : i;
    }

    /**
     * Whether the aircraft, just landed at ac, did at the end of the log
     * shown, SkyDemon's d without one: near it, on the last leg or back from
     * farther away. The end is then passed as it landed.
     */
    landed(d, tracker, ac) {
      const { shown } = this;
      const points = (shown ? shown.d : d).route.points;
      const last = points.length - 1;
      if (
        !ac ||
        distanceM(ac.lat, ac.lon, points[last].lat, points[last].lon) >
          NEAR_START_M ||
        ((shown || tracker).legIndex !== last && !this.farOut)
      ) {
        return false;
      }
      if (shown) {
        const passed = shown.passed.slice();
        passed[last] = tracker.times.landing;
        this.shown = Object.assign({}, shown, {
          legIndex: last,
          direct: false,
          passed,
        });
      }
      return true;
    }
  }

  /**
   * The leg after point i of points the aircraft at ac flies along on its
   * true track, see fliesAlong, by the point it begins at, -1 without: past
   * that, and of several in a row the last. On the route's last one only
   * short of its end: an approach to the airport just taken off from doesn't
   * begin beyond its runway.
   */
  function legAfter(ac, track, points, i) {
    const last = points.length - 1;
    let on = -1;
    for (let k = i; k < last; k++) {
      const { along } = toLeg(ac, points[k], points[k + 1]);
      if (
        fliesAlong(ac, track, points[k], points[k + 1]) &&
        along > 0 &&
        (along < 1 || k + 1 < last)
      ) {
        on = k;
      } else if (on !== -1) {
        break;
      }
    }
    return on;
  }
