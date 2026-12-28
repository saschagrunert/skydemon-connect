  // ---- shared: runways ----
  // What follows a runway's number, by the sim's RunwayDesignator.
  const RUNWAY_LETTERS = ["", "L", "R", "C", "W", "A", "B"];
  // The runways' names: a number, or where they point, e.g. NE.
  const RUNWAY_END = /^(0?[1-9]|[12]\d|3[0-6]|[NESW]{1,2})$/;

  /** The difference of two directions in degrees, 0 to 180. */
  function degreesApart(a, b) {
    const d = Math.abs((((a - b) % 360) + 360) % 360);
    return d > 180 ? 360 - d : d;
  }

  /**
   * Where p lies by the line from at in direction course, true, in metres:
   * ahead of at along it, below 0 behind, and off, how far beside it. As on
   * a plane, for a few NM.
   * @param {{ lat: number, lon: number }} at
   * @param {number} course
   * @param {{ lat: number, lon: number }} p
   */
  function besideLine(at, course, p) {
    const rad = Math.PI / 180;
    const north = (p.lat - at.lat) * rad * EARTH_RADIUS_M;
    const east =
      (p.lon - at.lon) * rad * EARTH_RADIUS_M * Math.cos(p.lat * rad);
    const [sin, cos] = [Math.sin(course * rad), Math.cos(course * rad)];
    return {
      ahead: north * cos + east * sin,
      off: Math.abs(east * cos - north * sin),
    };
  }

  /**
   * The runways r of an airport in the sim, in both directions, i 0 its
   * primary one, those with a name: it, e.g. "08L", course, true, and where
   * p lies, in metres, start, past its beginning, and off its centre line.
   * @param {any[]} runways
   * @param {{ lat: number, lon: number }} p
   */
  function runwaySides(runways, p) {
    /** @type {{ r: any, i: number, name: string, course: number, start: number, off: number }[]} */
    const ends = [];
    for (const r of runways) {
      const letters = [r.designatorCharPrimary, r.designatorCharSecondary];
      // Its two directions, e.g. "8-26", the second the other way.
      const names = String(r.designation).split("-").slice(0, 2);
      for (const [i, name] of names.entries()) {
        if (RUNWAY_END.test(name)) {
          const course = r.direction + 180 * i;
          // From the runway's centre, which is where the sim has it.
          const centre = { lat: r.latitude, lon: r.longitude };
          const { ahead, off } = besideLine(centre, course, p);
          ends.push({
            r,
            i,
            name:
              name.replace(/^\d$/, "0$&") + (RUNWAY_LETTERS[letters[i]] || ""),
            course,
            start: ahead + r.length / 2,
            off,
          });
        }
      }
    }
    return ends;
  }
  // ---- end shared: runways ----
