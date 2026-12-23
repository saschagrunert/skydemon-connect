  // ---- Where the aircraft touched down -----------------------------------

  /**
   * Where the aircraft touched down: runway the runway's name, e.g. 26L, m
   * how far past its threshold, in metres, below 0 short of it, and off
   * how far beside its centre line, for the log alone, as add-on scenery
   * may draw a runway beside the sim's data of it.
   * @typedef {{ runway: string, m: number, off: number }} Spot
   */

  /**
   * The sim's note of the last touchdown: fps its rate, in feet a second,
   * as the sim has it, lat and lon its place, fpm the rate of descent, in
   * feet a minute, null where the sim has none, or as long as it is of an
   * earlier touchdown, see Measured.touchdown, spot where that was on a
   * runway, null as long as that isn't known, and n how many came since the
   * aircraft was in the air, e.g. of a bounce.
   * @typedef {{ fps: number, lat: number, lon: number, fpm: number | null, spot: Spot | null, n: number }} TouchdownNote
   */

  /**
   * The sim's note of the last touchdown, as read has it, of an earlier one
   * unless found to be new.
   * @param {(name: string, unit: string) => any} read
   * @returns {TouchdownNote}
   */
  function touchdownNote(read) {
    return {
      fps: Number(read("PLANE TOUCHDOWN NORMAL VELOCITY", "feet per second")),
      lat: Number(read("PLANE TOUCHDOWN LATITUDE", "degrees")),
      lon: Number(read("PLANE TOUCHDOWN LONGITUDE", "degrees")),
      fpm: null,
      spot: null,
      n: 0,
    };
  }

  /**
   * Finds the spot of note, the sim's, right after it changed from was, by
   * the runways of the airport there, which airport looks up: none where the
   * place is still the one before, or not where the aircraft is, or the
   * aircraft moves too slowly for its track to be the runway's. Never fails.
   * Logs what the sim noted, also for the log on the PC, see keepNotes, of
   * the first TOUCHDOWNS_LOGGED of a landing. UNCONFIRMED in the sim: that
   * the place is set together with the rate, at each touchdown of a bounce
   * too, and is in the unit asked for.
   * @param {(name: string, unit: string) => any} read
   * @param {(at: { lat: number, lon: number }) => Promise<any>} airport
   * @param {TouchdownNote} note
   * @param {TouchdownNote} was
   */
  async function findSpot(read, airport, note, was) {
    const lat = Number(read("PLANE LATITUDE", "degrees"));
    const lon = Number(read("PLANE LONGITUDE", "degrees"));
    const track = Number(read("GPS GROUND TRUE TRACK", "degrees"));
    const kt = Number(read("GROUND VELOCITY", "knots"));
    /** @type {string} */
    let found;
    if (note.lat === was.lat && note.lon === was.lon) {
      found = "no new place";
    } else if (!(distanceM(note.lat, note.lon, lat, lon) <= TOUCHED_NEAR_M)) {
      found = "not where the aircraft is";
    } else if (!(kt >= WIND_TRACK_KT)) {
      found = "too slow to tell the runway";
    } else {
      try {
        const fac = await airport(note);
        const spot = fac && runwayAt(fac.runways || [], note, track);
        note.spot = spot;
        found = spot
          ? "RWY " +
            spot.runway +
            " of " +
            ident(fac) +
            ", " +
            Math.round(spot.m) +
            " m past its threshold, " +
            Math.round(spot.off) +
            " m beside its centre line"
          : fac
            ? "on no runway of " + ident(fac)
            : "no airport there";
      } catch (e) {
        found = "its airport not found: " + errorText(e);
      }
    }
    if (note.n <= TOUCHDOWNS_LOGGED) {
      const place = (/** @type {number[]} */ ...at) =>
        at.map((v) => v.toFixed(5)).join(" ");
      const text =
        "touchdown: the sim notes " +
        (note.fps * 60).toFixed(0) +
        " ft/min at " +
        place(note.lat, note.lon) +
        ", the aircraft at " +
        place(lat, lon) +
        ", " +
        kt.toFixed(0) +
        " kt on track " +
        track.toFixed(0) +
        ": " +
        found;
      console.log("[SkyDemonConnect] " + text);
      keepNotes([text], false);
    }
  }

  // The runways' names: a number, or where they point, e.g. NE.
  const RUNWAY_NAME = /^(0?[1-9]|[12]\d|3[0-6]|[NESW]{1,2})$/;

  /**
   * Where p lies on or beside one of runways, an airport's in the sim, with
   * the aircraft on track, true: up to RUNWAY_OFF_M off its centre line or
   * short of it, in the direction within RUNWAY_TRACK_DEG of track, past its
   * displaced threshold, if it has one. Of two, e.g. a grass runway beside
   * the other, or where they cross, the one it is less off, a degree of its
   * direction counting as a metre. null for none, or none with a name.
   * @param {any[]} runways
   * @param {{ lat: number, lon: number }} p
   * @param {number} track
   * @returns {Spot | null}
   */
  function runwayAt(runways, p, track) {
    const rad = Math.PI / 180;
    // What follows a runway's number, by the framework's RunwayDesignator.
    const letters = ["", "L", "R", "C", "W", "A", "B"];
    /** @type {Spot | null} */
    let best = null;
    let least = Infinity;
    for (const r of runways) {
      // From the runway's centre, which is where the sim has it.
      const north = (p.lat - r.latitude) * rad * EARTH_RADIUS_M;
      const east =
        (p.lon - r.longitude) * rad * EARTH_RADIUS_M * Math.cos(p.lat * rad);
      const ends = [
        [r.designatorCharPrimary, r.primaryThresholdLength],
        [r.designatorCharSecondary, r.secondaryThresholdLength],
      ];
      // Its two directions, e.g. "8-26", the second the other way.
      const names = String(r.designation).split("-").slice(0, 2);
      for (const [i, name] of names.entries()) {
        const course = r.direction + 180 * i;
        const [sin, cos] = [Math.sin(course * rad), Math.cos(course * rad)];
        const start = north * cos + east * sin + r.length / 2;
        const off = Math.abs(east * cos - north * sin);
        const turn = degreesApart(course, track);
        const [letter, displaced] = ends[i];
        const m = start - displaced;
        if (
          RUNWAY_NAME.test(name) &&
          off <= RUNWAY_OFF_M &&
          turn <= RUNWAY_TRACK_DEG &&
          start >= -RUNWAY_OFF_M &&
          start <= r.length &&
          Number.isFinite(m) &&
          off + turn < least
        ) {
          least = off + turn;
          const runway = name.replace(/^\d$/, "0$&") + (letters[letter] || "");
          best = { runway, m, off };
        }
      }
    }
    return best;
  }

  /**
   * spot as the page tells it, to 10 m, e.g. "RWY 26, 280 m past the
   * threshold", as HTML.
   * @param {Spot} spot
   */
  function spotHtml(spot) {
    const m = Math.round(spot.m / 10) * 10;
    return (
      "RWY " +
      escapeHtml(spot.runway) +
      ", " +
      (m === 0
        ? "at"
        : thousands(Math.abs(m)) + " m " + (m < 0 ? "short of" : "past")) +
      " the threshold"
    );
  }
