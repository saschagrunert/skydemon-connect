  // The climb and the descent, counted here for all the page plans and
  // estimates, as internal/webplan's flight.go counts them for the planner's
  // page: its testdata/pilotlog.json holds both to each other.

  /**
   * What changing the altitude takes: the way over ground, nm, seconds and
   * fuel, in the route's unit.
   * @typedef {{ nm: number, sec: number, fuel: number }} Change
   */

  /** @type {Change} */
  const NO_CHANGE = { nm: 0, sec: 0, fuel: 0 };

  /**
   * A climb or a descent from the altitude fromFt to ft, see levelChanges.
   * @typedef {Change & { fromFt: number, ft: number }} Turn
   */

  // Of a flight's line, see pathOf: a part shorter than LEAST_CORNER_NM isn't
  // one, and a corner that turns by LEAST_TURN feet a mile or less neither, e.g.
  // where a climb goes on over a point.
  const LEAST_CORNER_NM = 0.001;
  const LEAST_TURN = 12;

  /**
   * An aircraft's climb and descent: up and down say what they take between
   * a lower altitude and a higher one through the air, nothing where SkyDemon
   * has no figures of it, and climbs and descends whether it has any. topFt
   * is the highest it climbs to: flown higher all the same, the climb from
   * there on takes nothing, as SkyDemon has no rate of it.
   * @typedef {{ climbs: boolean, descends: boolean, topFt: number, up: (lowFt: number, highFt: number) => Change, down: (lowFt: number, highFt: number) => Change }} Slopes
   */

  /**
   * A climb or a descent, see Slopes: rate and burn, each at sea level and
   * what it gains a foot, change evenly, so both are, on average, those of
   * the altitude of the average rate.
   * @param {number[]} rate
   * @param {number} kias
   * @param {number[]} burn
   * @returns {Slopes["up"]}
   */
  function slope([fpm, fpmGain], kias, [burn, burnGain]) {
    return (lowFt, highFt) => {
      const low = fpm + fpmGain * lowFt;
      const high = fpm + fpmGain * highFt;
      const feet = highFt - lowFt;
      // The logarithm tells nothing of rates that are as good as one.
      const even = Math.abs(high - low) < 1e-6 * low;
      const min = even ? feet / low : Math.log(high / low) / fpmGain;
      const ft = even ? (lowFt + highFt) / 2 : (feet / min - fpm) / fpmGain;
      return {
        nm: (kias * (1 + TAS_PER_FOOT * ft) * min) / 60,
        sec: min * 60,
        fuel: ((burn + burnGain * ft) * min) / 60,
      };
    };
  }

  /**
   * What a climb or a descent with a rate still lacks to count, in words:
   * its speed, kias, and its burn, one of burns.
   * @param {number} kias
   * @param {number[]} burns
   */
  function slopeLacks(kias, ...burns) {
    return [
      ...(kias >= 1 ? [] : ["a speed"]),
      ...(burns.some((burn) => burn >= LEAST_BURN) ? [] : ["a burn"]),
    ];
  }

  /**
   * The Slopes of a route's performance, null without figures of a climb or
   * a descent: a rate and what slopeLacks names. Of the climb's burns at sea
   * level and at the ceiling one alone counts for both.
   * @param {ServerPerformance | null | undefined} perf
   * @returns {Slopes | null}
   */
  function slopesOf(perf) {
    if (!perf) {
      return null;
    }
    const { ceilingFt, climbFpm, climbBurn, climbBurnCeiling } = perf;
    const { climbKias, descentFpm, descentKias, descentBurn } = perf;
    const counts = (fpm, kias, ...burns) =>
      fpm >= LEAST_FPM && slopeLacks(kias, ...burns).length === 0;
    const by = (atSea, atCeiling) => [
      atSea,
      ceilingFt > 0 ? (atCeiling - atSea) / ceilingFt : 0,
    ];
    const some = (a, b) => (a >= LEAST_BURN ? a : b);
    const rate = by(climbFpm, perf.climbFpmCeiling || 0);
    const burn = by(
      some(climbBurn, climbBurnCeiling),
      some(climbBurnCeiling, climbBurn),
    );
    const climb = slope(rate, climbKias, burn);
    const climbs = counts(climbFpm, climbKias, climbBurn, climbBurnCeiling);
    const descends = counts(descentFpm, descentKias, descentBurn);
    if (!climbs && !descends) {
      return null;
    }
    const topFt = Math.min(
      ceilingFt > 0 ? ceilingFt : Infinity,
      climbs && rate[1] < 0 ? (LEAST_FPM - climbFpm) / rate[1] : Infinity,
    );
    return {
      climbs,
      descends,
      topFt,
      up: (low, high) =>
        climbs && low < topFt ? climb(low, Math.min(high, topFt)) : NO_CHANGE,
      down: descends
        ? slope([descentFpm, 0], descentKias, [descentBurn, 0])
        : () => NO_CHANGE,
    };
  }

  /**
   * The elevations of a route's ends in feet, 0 where not known, and whether
   * each is known, the destination's toFt.
   * @typedef {{ fromFt: number, toFt: number, fromKnown?: boolean, toKnown?: boolean }} Fields
   */

  /** @type {Fields} */
  const SEA_LEVEL = { fromFt: 0, toFt: 0 };

  /**
   * The altitudes the legs to a route's points are counted at: one without
   * keeps the one before, as in the avionics, the first ones have the first
   * there is, and a route without any has 1,000 ft above the higher field,
   * rounded up to 500. Without slopes, which would climb to it, one without
   * is at 0.
   * @param {Slopes | null} slopes
   * @param {ServerPoint[]} points
   * @param {Fields} fields
   */
  function levelsOf(slopes, points, { fromFt, toFt }) {
    const legs = points.slice(1);
    if (!slopes) {
      return legs.map((p) => p.levelFt || 0);
    }
    const lowest = Math.max(fromFt, toFt, 0) + CLEAR_FT;
    const first = legs.find((p) => p.levelFt > 0);
    let level = first ? first.levelFt : Math.ceil(lowest / 500) * 500;
    return legs.map((p) => (level = p.levelFt || level));
  }

  /**
   * The altitude nearest to goal, on the way there from one, that ok holds
   * for, as it holds for all before it.
   * @param {number} from
   * @param {number} goal
   * @param {(ft: number) => boolean} ok
   */
  function farthest(from, goal, ok) {
    if (ok(goal)) {
      return goal;
    }
    // To less than a foot.
    for (let i = 0; i < 20; i++) {
      const middle = (from + goal) / 2;
      if (ok(middle)) {
        from = middle;
      } else {
        goal = middle;
      }
    }
    return from;
  }

  /**
   * What climbing and descending takes on each of legs, up and down, from
   * the altitude fromFt to finalFt, and the altitude heldFt the rest of the
   * leg is flown at. A leg is flown at levelFt, at most as high as the
   * aircraft gets and as lets it get down in time. The change to it begins
   * at its start with atStart, as SkyDemon says so, see Point.LevelAtEnd,
   * else it is done before, as far as the leg before is long enough. A climb
   * for the next leg that it can't finish and still get down in time turns
   * into the descent where that has to begin. over is the ground speed on the
   * leg at a true airspeed: without it, in still air. A change keeps its time
   * and its fuel in the wind, not its way. before and after are the changes
   * before and after the level part of the leg, for pathOf. Without slopes
   * nothing changes.
   * @returns {{ heldFt: number, up: Change, down: Change, before: Turn[], after: Turn[] }[]}
   * @param {Slopes | null} slopes
   * @param {{ nm: number, levelFt: number, atStart?: boolean, over?: (kt: number) => number }[]} legs
   * @param {number} fromFt
   * @param {number} finalFt
   */
  function levelChanges(slopes, legs, fromFt, finalFt) {
    if (!slopes) {
      return legs.map((leg) => ({
        heldFt: leg.levelFt,
        up: NO_CHANGE,
        down: NO_CHANGE,
        before: [],
        after: [],
      }));
    }
    const change = (/** @type {typeof legs[number]} */ leg, from, to) => {
      const c = to > from ? slopes.up(from, to) : slopes.down(to, from);
      return !leg.over || !(c.sec > 0)
        ? c
        : Object.assign({}, c, {
            nm: (leg.over((c.nm / c.sec) * 3600) * c.sec) / 3600,
          });
    };
    const reached = (levelFt, ft) =>
      Math.min(levelFt, Math.max(ft, slopes.topFt));

    // How high the flight may be at each leg's end, to still get down.
    const highest = Math.max(fromFt, ...legs.map((l) => l.levelFt));
    const most = [finalFt];
    for (const leg of legs.slice(1).reverse()) {
      const end = most[0];
      const down = (ft) => change(leg, ft, end).nm <= leg.nm;
      most.unshift(end < highest ? farthest(end, highest, down) : end);
    }

    let ft = fromFt;
    return legs.map((leg, i) => {
      const from = ft;
      const next = legs[i + 1] && !legs[i + 1].atStart ? legs[i + 1] : leg;
      const level = reached(leg.levelFt, from);
      const goal = reached(next.levelFt, from);
      const end = Math.min(goal, most[i]);
      const nm = (/** @type {number} */ a, /** @type {number} */ b) =>
        change(leg, a, b).nm;
      // The altitude held on the way to one at the end, or as near to it as
      // the leg's altitude lets: null where the leg is too short for both.
      const holds = (/** @type {number} */ to) => {
        const near = Math.max(
          Math.min(from, to),
          Math.min(level, Math.max(from, to)),
        );
        const fits = (held) => nm(from, held) + nm(held, to) <= leg.nm;
        return fits(near) ? farthest(near, level, fits) : null;
      };
      // Too high for the end, goal is climbed to from low on as if it could be
      // held there, up to top, where the way down has to begin.
      const toGoal = goal > end ? holds(goal) : null;
      const low = toGoal === null ? from : toGoal;
      const begun = toGoal === null ? 0 : leg.nm - nm(low, goal);
      const down = (ft) => begun + nm(low, ft) + nm(ft, end) <= leg.nm;
      const top =
        goal > Math.max(low, end) && down(low)
          ? farthest(low, goal, down)
          : low;
      let held = low;
      if (top > low) {
        ft = end;
      } else {
        const toEnd = holds(end);
        held =
          toEnd === null
            ? farthest(from, end, (at) => nm(from, at) <= leg.nm)
            : toEnd;
        ft = toEnd === null ? held : end;
      }
      const turned = (/** @type {number[][]} */ ways) =>
        ways
          .filter(([a, b]) => a !== b)
          .map(([a, b]) =>
            Object.assign({ fromFt: a, ft: b }, change(leg, a, b)),
          );
      const before = turned([[from, held]]);
      const ways = [
        [held, top],
        [top, ft],
      ];
      const after = turned(top > low ? ways : [[held, ft]]);
      const sum = (/** @type {boolean} */ up) =>
        before
          .concat(after)
          .filter((turn) => turn.ft > turn.fromFt === up)
          .reduce(
            (a, b) => ({
              nm: a.nm + b.nm,
              sec: a.sec + b.sec,
              fuel: a.fuel + b.fuel,
            }),
            NO_CHANGE,
          );
      return { heldFt: held, up: sum(true), down: sum(false), before, after };
    });
  }

  /**
   * A place where the line of a flight seen from the side turns: how far
   * along, nm, its altitude in feet and the seconds to it.
   * @typedef {[nm: number, ft: number, sec: number]} Corner
   */

  /**
   * The line of a flight from the altitude fromFt on: its corners, of
   * changes, see levelChanges, on legs of the lengths nms, whose level parts
   * take levelSecs. Null without figures of both the climb and the descent,
   * whose slopes nobody knows then, and without a time.
   * @param {Slopes | null} slopes
   * @param {ReturnType<typeof levelChanges>} changes
   * @param {number[]} nms
   * @param {(number | null)[]} levelSecs
   * @param {number} fromFt
   * @returns {Corner[] | null}
   */
  function pathOf(slopes, changes, nms, levelSecs, fromFt) {
    if (!slopes || !slopes.climbs || !slopes.descends) {
      return null;
    }
    /** @type {Corner[]} */
    const path = [[0, fromFt, 0]];
    const go = (nm, ft, sec) => {
      const [a, , t] = path[path.length - 1];
      if (nm > LEAST_CORNER_NM) {
        path.push([a + nm, ft, t + sec]);
      }
    };
    for (const [i, { heldFt, up, down, before, after }] of changes.entries()) {
      const levelSec = levelSecs[i];
      if (levelSec === null) {
        return null;
      }
      before.forEach((turn) => go(turn.nm, turn.ft, turn.sec));
      go(nms[i] - up.nm - down.nm, heldFt, levelSec);
      after.forEach((turn) => go(turn.nm, turn.ft, turn.sec));
    }
    return turnsOf(path);
  }

  /**
   * path without the corners at which it doesn't turn.
   * @param {Corner[]} path
   */
  function turnsOf(path) {
    const slope = (/** @type {Corner} */ a, /** @type {Corner} */ b) =>
      (b[1] - a[1]) / (b[0] - a[0]);
    return path.reduce((kept, p, i) => {
      const [a, b] = [kept[kept.length - 1], path[i + 1]];
      const turns =
        !a || !b || Math.abs(slope(a, p) - slope(p, b)) > LEAST_TURN;
      return turns ? kept.concat([p]) : kept;
    }, /** @type {Corner[]} */ ([]));
  }

  /**
   * The way on from the 1,000 ft above a destination the descent ends at to
   * an alternate, nm away: a climb to the alternate's altitude, the cruise
   * and the descent to where it began, as the alternate's elevation isn't
   * known, or cruise all the way for one at no higher altitude. nm is the
   * way in cruise, levelFt its altitude, sec and fuel what the climb and the
   * descent take, and changes these, see levelChanges. Without figures of a
   * climb it is cruise all the way too.
   * On a diversion it is on from the altitude fromFt.
   * @param {ServerPerformance | null | undefined} perf
   * @param {{ nm: number, levelFt: number, over?: (kt: number) => number }} leg
   * @param {number} toFt the destination's elevation
   * @param {number} [fromFt]
   */
  function wayOn(perf, leg, toFt, fromFt = toFt + CLEAR_FT) {
    const slopes = slopesOf(perf);
    if (!slopes || !slopes.climbs) {
      const { nm, levelFt } = leg;
      return { nm, levelFt, sec: 0, fuel: 0, changes: [] };
    }
    const downFt = toFt + CLEAR_FT;
    const to = Object.assign({}, leg, {
      levelFt: Math.max(leg.levelFt, fromFt),
    });
    const changes = levelChanges(slopes, [to], fromFt, downFt);
    const [{ heldFt, up, down }] = changes;
    return {
      nm: Math.max(0, leg.nm - up.nm - down.nm),
      levelFt: heldFt,
      sec: up.sec + down.sec,
      fuel: up.fuel + down.fuel,
      changes,
    };
  }
