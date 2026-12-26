  // The climb and the descent, counted here for all the page plans and
  // estimates, as internal/webplan's flight.go counts them for the planner's
  // page: its testdata/pilotlog.json holds both to each other. One
  // difference stays, up to about 4 minutes and 4 L in a small aircraft:
  // before a leg planned higher than it can be there and still get down in
  // time, the planner climbs earlier and turns down before the leg.

  /**
   * What changing the altitude takes: the way over ground, nm, seconds and
   * fuel, in the route's unit.
   * @typedef {{ nm: number, sec: number, fuel: number }} Change
   */

  /** @type {Change} */
  const NO_CHANGE = { nm: 0, sec: 0, fuel: 0 };

  /**
   * An aircraft's climb and descent: up and down say what they take between
   * a lower altitude and a higher one through the air, nothing where SkyDemon
   * has no figures of it, and climbs whether it has any of the climb. topFt
   * is the highest it climbs to: flown higher all the same, the climb from
   * there on takes nothing, as SkyDemon has no rate of it.
   * @typedef {{ climbs: boolean, topFt: number, up: (lowFt: number, highFt: number) => Change, down: (lowFt: number, highFt: number) => Change }} Slopes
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
      topFt,
      up: (low, high) =>
        climbs && low < topFt ? climb(low, Math.min(high, topFt)) : NO_CHANGE,
      down: descends
        ? slope([descentFpm, 0], descentKias, [descentBurn, 0])
        : () => NO_CHANGE,
    };
  }

  /**
   * The elevations of a route's ends in feet, 0 where not known.
   * @typedef {{ fromFt: number, toFt: number }} Fields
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
   * else it is done before, as far as the leg before is long enough. over is
   * the ground speed on the leg at a true airspeed: without it, in still
   * air. A change keeps its time and its fuel in the wind, not its way.
   * Without slopes nothing changes.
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
      const end = Math.min(reached(next.levelFt, from), most[i]);
      const fits = (held) =>
        change(leg, from, held).nm + change(leg, held, end).nm <= leg.nm;
      // On the way to the end, or as near to it as the leg's altitude lets.
      const near = Math.max(
        Math.min(from, end),
        Math.min(level, Math.max(from, end)),
      );
      const done = fits(near);
      const held = done
        ? farthest(near, level, fits)
        : farthest(from, end, (to) => change(leg, from, to).nm <= leg.nm);
      ft = done ? end : held;
      const steps = [
        [from, held],
        [held, ft],
      ];
      const sum = (/** @type {boolean} */ up) =>
        steps
          .filter(([a, b]) => (up ? b > a : b < a))
          .map(([a, b]) => change(leg, a, b))
          .reduce(
            (a, b) => ({
              nm: a.nm + b.nm,
              sec: a.sec + b.sec,
              fuel: a.fuel + b.fuel,
            }),
            NO_CHANGE,
          );
      return { heldFt: held, up: sum(true), down: sum(false) };
    });
  }

  /**
   * The way on from the 1,000 ft above a destination the descent ends at to
   * an alternate, nm away: a climb to the alternate's altitude, the cruise
   * and the descent to where it began, as the alternate's elevation isn't
   * known, or cruise all the way for one at no higher altitude. nm is the
   * way in cruise, levelFt its altitude, and sec and fuel what the climb and
   * the descent take. Without figures of a climb it is cruise all the way too.
   * On a diversion it is on from the altitude fromFt.
   * @param {ServerPerformance | null | undefined} perf
   * @param {{ nm: number, levelFt: number, over?: (kt: number) => number }} leg
   * @param {number} toFt the destination's elevation
   * @param {number} [fromFt]
   */
  function wayOn(perf, leg, toFt, fromFt = toFt + CLEAR_FT) {
    const slopes = slopesOf(perf);
    if (!slopes || !slopes.climbs) {
      return { nm: leg.nm, levelFt: leg.levelFt, sec: 0, fuel: 0 };
    }
    const downFt = toFt + CLEAR_FT;
    const to = Object.assign({}, leg, {
      levelFt: Math.max(leg.levelFt, fromFt),
    });
    const [{ heldFt, up, down }] = levelChanges(slopes, [to], fromFt, downFt);
    return {
      nm: Math.max(0, leg.nm - up.nm - down.nm),
      levelFt: heldFt,
      sec: up.sec + down.sec,
      fuel: up.fuel + down.fuel,
    };
  }
