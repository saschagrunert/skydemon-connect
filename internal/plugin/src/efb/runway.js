  // ---- The runway the wind favours at the destination ---------------------

  // Less wind than this favours no runway. Those with at most this much less
  // of it from ahead than the best, and a quarter, have nearly as much: of
  // them those count that have this part of the longest's length, as a few
  // metres more aren't worth a crosswind. One shorter than RUNWAY_MIN_M is a
  // helipad.
  const FAVOURS_KT = 5;
  const FAVOURS_TIE_KT = 3;
  const FAVOURS_LONG = 0.9;
  const RUNWAY_MIN_M = 150;
  const KT_PER_MPS = 3600 / METERS_PER_NM;
  // Below this height the log gets the wind at the aircraft once more, to
  // compare with the METAR's, see favourRunway.
  const FINAL_AGL_FT = 500;

  // What a runway is made of, by the sim's number, see the SDK's
  // RunwaySurfaceType: of one not here nothing is said. WATER are those of
  // the water runways, RUNWAY_LETTERS what follows a runway's number, by
  // the sim's too, see its RunwayDesignator.
  /** @type {Record<number, string>} */
  const SURFACES = {
    0: "concrete",
    1: "grass",
    3: "grass",
    4: "asphalt",
    5: "grass",
    6: "grass",
    7: "grass",
    8: "snow",
    9: "ice",
    12: "dirt",
    14: "gravel",
    17: "asphalt",
    21: "sand",
    23: "asphalt",
  };
  const WATER = [2, 26, 27, 28, 29, 30, 31];
  const RUNWAY_LETTERS = ["", "L", "R", "C", "W", "A", "B"];

  /**
   * A runway in the one direction it is landed in: its name, e.g. "08L",
   * its number, its course, true, in degrees, its length in metres, to 10,
   * past its threshold, and its surface, by the sim's number; lengthM, all
   * of it, thresholdM, how far its threshold is displaced, in metres too,
   * and upPercent, how much it rises that way, null where not known: see
   * riseOf.
   * @typedef {{ name: string, number: number, course: number, m: number, surface: number, lengthM: number, thresholdM: number, upPercent: number | null }} RunwayEnd
   */

  /**
   * How much r, a runway of the sim's, rises from its primary end to its
   * other one, in percent, to 0.1: null where the sim doesn't say how high
   * both lie, or has both as high, which may be level, or a height it has
   * once for the field.
   * @returns {number | null}
   */
  function riseOf(r) {
    const [from, to] = [r.primaryElevation, r.secondaryElevation];
    return Number.isFinite(from) &&
      Number.isFinite(to) &&
      from !== to &&
      r.length > 0
      ? Math.round((1000 * (to - from)) / r.length) / 10
      : null;
  }

  /**
   * The runways of airport, the sim's facility of it, none for null, in
   * both directions, as the framework's RunwayUtils.getOneWayRunways has
   * them: without those closed, as far as the sim says so, on water, and
   * helipads. Nor one whose course is more than 45 degrees off its name, as
   * the magnetic variation is near the poles only: the wind would then
   * favour another.
   * @returns {RunwayEnd[]}
   */
  function runwayEnds(airport) {
    /** @type {RunwayEnd[]} */
    const ends = [];
    for (const r of (airport && airport.runways) || []) {
      const rise = riseOf(r);
      for (const [i, end] of String(r.designation).split("-").entries()) {
        const [letter, closed, displaced] =
          i === 0
            ? [
                r.designatorCharPrimary,
                r.primaryClosed,
                r.primaryThresholdLength,
              ]
            : [
                r.designatorCharSecondary,
                r.secondaryClosed,
                r.secondaryThresholdLength,
              ];
        const m = r.length - (displaced || 0);
        const number = parseInt(end, 10);
        const course = heading360(r.direction + i * 180);
        const along = windAlong({ dir: number * 10, kt: 1 }, course);
        if (
          number >= 1 &&
          number <= 36 &&
          along &&
          along.head > Math.SQRT1_2 &&
          m >= RUNWAY_MIN_M &&
          !closed &&
          !WATER.includes(r.surface) &&
          RUNWAY_LETTERS[letter] !== "W"
        ) {
          ends.push({
            name:
              String(number).padStart(2, "0") + (RUNWAY_LETTERS[letter] || ""),
            number,
            course,
            m: Math.round(m / 10) * 10,
            surface: r.surface,
            lengthM: Math.round(r.length),
            thresholdM: Math.round(displaced || 0),
            upPercent: rise === null || i === 0 ? rise : 0 - rise,
          });
        }
      }
    }
    return ends;
  }

  /**
   * The wind of metar, by its text, true as every METAR's, in knots, its
   * gusts left out: null for a variable one, or where it tells none.
   * @param {NearestMETAR} metar
   * @returns {Wind | null}
   */
  function metarWind(metar) {
    // After the time and e.g. "AUTO", not of a trend's after them.
    const m =
      /^(?:\d{6}Z )?(?:[A-Z]+ )?(\d{3})(\d{2,3})(?:G\d+)?(KT|MPS)(?: |$)/.exec(
        metarBody(metar.text, metar.ident),
      );
    return m
      ? {
          dir: Number(m[1]),
          kt: Number(m[2]) * (m[3] === "MPS" ? KT_PER_MPS : 1),
        }
      : null;
  }

  /**
   * The runway the wind favours, e.g. "26" or "26L/26R", what of the wind
   * is along it, landing there, its length past its threshold, in metres,
   * and its surface, "" for one it doesn't know.
   * @typedef {{ name: string, along: WindAlong, m: number, surface: string }} FavouredRunway
   */

  /**
   * Which of runways, see runwayEnds, wind favours: the one with the most
   * of it from ahead, or one with nearly as much that is clearly longer,
   * see FAVOURS_LONG. Of parallel ones it is the longest, with those as
   * long and of the same. null for a wind below FAVOURS_KT, or straight
   * across.
   * @param {RunwayEnd[]} runways
   * @param {Wind | null} wind
   * @returns {FavouredRunway | null}
   */
  function favouredRunway(runways, wind) {
    if (!wind || wind.kt < FAVOURS_KT) {
      return null;
    }
    const ends = runways
      .map((r) => {
        const along = windAlong(wind, r.course) || { head: 0, cross: 0 };
        return Object.assign({ along }, r);
      })
      .filter((r) => Math.round(r.along.head) > 0)
      .sort((a, b) => b.along.head - a.along.head);
    if (!ends.length) {
      return null;
    }
    const most = ends[0].along.head;
    const tie = Math.min(FAVOURS_TIE_KT, most / 4);
    const near = ends.filter((r) => r.along.head >= most - tie);
    const longest = Math.max(...near.map((r) => r.m));
    const { number } = near.filter((r) => r.m >= longest * FAVOURS_LONG)[0];
    const parallel = ends.filter((r) => r.number === number);
    const best = parallel.sort((a, b) => b.m - a.m)[0];
    const names = parallel
      .filter(
        (r) => r.m === best.m && SURFACES[r.surface] === SURFACES[best.surface],
      )
      .map((r) => r.name)
      .sort();
    return {
      name: Array.from(new Set(names)).join("/"),
      along: best.along,
      m: best.m,
      surface: SURFACES[best.surface] || "",
    };
  }

  /**
   * The line below a METAR that tells f, the runway its wind favours, as
   * HTML, e.g. "Wind favours RWY 26:", the wind's parts as arrows, see
   * windNote, the way they blow on an aircraft that lands there, and
   * ", 1,400 m asphalt", which wraps as one where the page is narrow.
   * @param {FavouredRunway} f
   */
  function favoursHtml(f) {
    return (
      "<div>Wind favours RWY" +
      NBSP +
      escapeHtml(f.name) +
      ": " +
      windNote(f.along) +
      ", " +
      thousands(f.m) +
      NBSP +
      "m" +
      (f.surface && NBSP + f.surface) +
      "</div>"
    );
  }

  // What favourRunway last told the log for, "" for nothing yet, and whether
  // the aircraft was below FINAL_AGL_FT on this way in.
  let favoursTold = "";
  let favoursFinal = false;

  /**
   * Adds to live's METAR of to, the destination of d on the way in, see
   * destinationOf, null for none, which runway its wind favours, see
   * favouredRunway, null for none: to its own station's only, see
   * Sender.metarThere, also where that is the nearest to the aircraft.
   * Tells the log on the PC, see keepNotes, what it was read of, as it
   * changes, and once more below FINAL_AGL_FT, with the sim's wind at the
   * aircraft: whether that is the METAR's by then only a flight shows.
   * @param {Live} live
   * @param {ReturnType<typeof destinationOf> | null} to
   * @param {RouteDetails | null} d
   */
  function favourRunway(live, to, d) {
    if (!to || !d) {
      favoursFinal = false;
      return;
    }
    const own = [live.metarThere, live.metar].find(
      (m) => !!m && m.ident === to.name,
    );
    if (!own) {
      return;
    }
    const { runways } = d.legs;
    const favours = favouredRunway(runways, metarWind(own));
    own.favours = favours;
    const agl = SimVar.GetSimVarValue("PLANE ALT ABOVE GROUND", "feet");
    favoursFinal = favoursFinal || agl < FINAL_AGL_FT;
    const told = JSON.stringify([own.ident, favours, favoursFinal]);
    if (told === favoursTold) {
      return;
    }
    favoursTold = told;
    const text =
      "runway for the wind: METAR " +
      own.ident +
      " " +
      metarBody(own.text, own.ident).slice(0, 30) +
      "; at the aircraft, " +
      Math.round(agl) +
      " ft above the ground, " +
      Math.round(live.wind.dir) +
      "° true, " +
      Math.round(live.wind.kt) +
      " kt; the runways counted, true: " +
      (runways
        .map(
          (r) =>
            r.name +
            " " +
            Math.round(r.course) +
            "° " +
            r.m +
            " m, surface " +
            r.surface,
        )
        .join("; ") || "none") +
      "; " +
      (favours
        ? "told RWY " +
          favours.name +
          ", kt ahead " +
          Math.round(favours.along.head) +
          ", from the right " +
          Math.round(favours.along.cross)
        : "none told");
    console.log("[SkyDemonConnect] " + text);
    keepNotes([text], false);
  }
