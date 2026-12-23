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

  /**
   * The pilot log of plan, the avionics' flight plan, whose route is d's, as
   * the page shows it, null where it has points d's route doesn't. The
   * route's points keep their names, frequencies and planned fuel, but one
   * that comes before one it was planned after has no planned fuel; the
   * avionics' own have none, nor an altitude: their time before the flight
   * is by the level of the route's next point. Its route has an ID of its
   * own, which changes with the points alone: the rows opened stay open as
   * the next leg begins.
   * @param {RouteDetails} d
   * @param {AvionicsFlown} plan
   * @returns {RouteDetails | null}
   */
  function logOf(d, plan) {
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
    const legs = legsOf(
      route,
      points.map(() => null),
      plan.points.map((p) => p.name || null),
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
   */
  class PlanLog {
    constructor() {
      // made is the last log made, { d, told, name, log }, read the last
      // text read, { text, plan }.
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
      // aircraft came to each ahead on the leg flown, { nm, zulu }, and how
      // far it was as the leg began, from, by the points' keys; next is the
      // one flown to.
      /** @type {Map<string, number>} */
      this.passed = new Map();
      /** @type {Map<string, { nm: number, zulu: number, from: number }>} */
      this.closest = new Map();
      this.next = "";
      // left: next, a Direct-To's the avionics don't go on after, was flown
      // over and left. farOut: the aircraft was away from the log's end since
      // the takeoff, so that a landing there ends it. ended: it landed there,
      // and the log stays as it is; null in the air.
      this.left = false;
      this.farOut = false;
      /** @type {boolean | null} */
      this.ended = null;
    }

    /**
     * The pilot log for d, the details of the route tracker follows, with
     * text the route plugin's, null for SkyDemon's: also once the aircraft
     * flew over a point off the route it had a Direct-To to, which the
     * avionics stay with, until they fly to something else. Once landed at
     * its end it stays as it was, whatever the avionics do then. zulu, ac,
     * null without a position, onGround and set, by how much the sim's clock
     * was set, are the tracker's.
     * @param {RouteDetails} d
     * @param {string} text
     * @param {Tracker} tracker
     * @param {{ zulu: number, onGround: boolean, ac: { lat: number, lon: number } | null, set: number }} now
     * @returns {FlownLog | null}
     */
    look(d, text, tracker, now) {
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

      if (this.read.text !== text) {
        this.read = { text, plan: planOf(text) };
      }
      const plan = this.read.plan;
      const log = plan && plan.route === d.route.id ? this.log(d, plan) : null;
      if (now.ac && !now.onGround) {
        const end = (log || d).route.points.slice(-1)[0];
        this.farOut = this.farOut || rhumbLine(now.ac, end).nm > OFF_ROUTE_NM;
      }
      if (!plan || !log) {
        this.closest.clear();
        this.next = "";
        this.shown = null;
        return null;
      }
      const legIndex = tracker.holding ? 1 : plan.to;
      if (!tracker.holding) {
        this.fly(plan, legIndex, log.route.points, now);
      }
      this.shown = this.left
        ? null
        : {
            d: log,
            legIndex,
            direct: plan.how !== "" && !tracker.holding,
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

    /** The log of plan for d, the same while both are. */
    log(d, plan) {
      const name = plan.approach ? plan.approach.name : "";
      const { made } = this;
      if (made.d !== d || made.told !== plan.told || made.name !== name) {
        this.made = { d, told: plan.told, name, log: logOf(d, plan) };
      }
      return this.made.log;
    }

    /**
     * Notes how near the aircraft comes to the points of plan, at points,
     * from the one flown to, legIndex, on: as the avionics go on to another,
     * those before it are timed, each within NEAR_NM; as they go back, those
     * from it on aren't passed anymore.
     */
    fly(plan, legIndex, points, { zulu, ac }) {
      const { key } = plan.points[legIndex];
      if (this.next !== key) {
        plan.points.forEach((p, i) => {
          const near = this.closest.get(p.key);
          if (i >= legIndex) {
            this.passed.delete(p.key);
          } else if (near && near.nm <= NEAR_NM) {
            this.passed.set(p.key, near.zulu);
          }
        });
        this.closest.clear();
        this.next = key;
        this.left = false;
      }
      if (!ac) {
        return;
      }
      for (let i = legIndex; i < points.length; i++) {
        const nm = rhumbLine(ac, points[i]).nm;
        const near = this.closest.get(plan.points[i].key);
        if (!near || nm < near.nm) {
          const from = near ? near.from : nm;
          this.closest.set(plan.points[i].key, { nm, zulu, from });
        }
      }
      // Flown over only where it came much nearer to it: a Direct-To may be
      // given just past its point.
      const to = this.closest.get(key);
      this.left =
        this.left ||
        (plan.how === "o" &&
          legIndex < points.length - 1 &&
          !!to &&
          to.nm <= Math.min(NEAR_NM, to.from / 2) &&
          rhumbLine(ac, points[legIndex]).nm >= AWAY_NM);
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
