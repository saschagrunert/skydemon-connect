  // ---- Where the aircraft touched down -----------------------------------

  /**
   * Where the aircraft touched down: end the runway, as it landed on it, for
   * its drawing, with what the landing needed, see findSpot, of the airport
   * by its ident, "" for not known, m how far past its threshold, in metres,
   * below 0 short of it, right how far right of its centre line, below 0 left
   * of it, widthM how wide the runway is, 0 for not known, zoned whether it has
   * a touchdown zone and a centre line to land on, see zoneM and offCentre: not
   * on water, nor for a helicopter, and flown how the approach to it went, null
   * where not told, see approachTo.
   * @typedef {{ airport: string, end: RunwayDrawn, m: number, right: number, widthM: number, zoned: boolean, flown: Approached | null }} Spot
   */

  /**
   * What is needed to land on a runway a route may end with: end, for its
   * drawing, of the airport by its ident, and final, the handbook's speed for
   * it, null for none: see FieldLooks.landings.
   * @typedef {Pick<Spot, "airport" | "end"> & { final: DistancesFinal | null }} LandingNeeds
   */

  /**
   * The sim's note of the last touchdown: fps its rate, in feet a second,
   * as the sim has it, lat and lon its place, spot where that was on a
   * runway, null as long as that isn't known, n how many came since the
   * aircraft was in the air, e.g. of a bounce, and bounced whether it had
   * bounced off the runway before it, see BOUNCE_S: apart is how long after the
   * touch before it came, 0 for the first, and air how long the aircraft was
   * seen in the air before it, in seconds.
   * @typedef {{ fps: number, lat: number, lon: number, spot: Spot | null, n: number, bounced: boolean, apart: number, air: number }} TouchdownNote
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
      spot: null,
      n: 0,
      bounced: false,
      apart: 0,
      air: 0,
    };
  }

  /**
   * Whether the aircraft is a helicopter, which bounces off nothing and lands
   * anywhere on a runway. UNCONFIRMED in the sim: its CATEGORY, else it is
   * judged as an aeroplane.
   * @param {(name: string, unit: string) => any} read
   */
  function helicopter(read) {
    return /helicopter/i.test(String(read("CATEGORY", "string")));
  }

  /** The rate of descent note has, in feet a minute. */
  function fpmOf(/** @type {TouchdownNote} */ note) {
    return Math.abs(note.fps) * 60;
  }

  /**
   * The one of notes, a landing's, with the spot where it first touched down,
   * as far as that is known, null for none.
   * @param {TouchdownNote[]} notes
   */
  function touchedAt(notes) {
    return notes.find((note) => note.spot) || null;
  }

  /**
   * The spot of touchedAt, null for none.
   * @param {TouchdownNote[]} notes
   */
  function spotOf(notes) {
    const at = touchedAt(notes);
    return at && at.spot;
  }

  /**
   * Finds the spot of note, the sim's, right after it changed from was, by
   * the runways of the airport there, which airport looks up: none where the
   * place is still the one before, or not where the aircraft is, or the
   * aircraft moves too slowly for its track to be the runway's. Never fails.
   * needed are the landings the route may end with, of which the runway's has
   * what it needed, as told by the touchdown: see FieldLooks.landings.
   * Logs what the sim noted, also for the log on the PC, see keepNotes, of
   * the first TOUCHDOWNS_LOGGED of a landing. The sim sets the place together
   * with the rate, at each touchdown, also as the aircraft settles within a
   * second of the first, metres on. taken is the way in to it, null for a
   * later touch, by which the approach is judged.
   * @param {(name: string, unit: string) => any} read
   * @param {(at: { lat: number, lon: number }) => Promise<any>} airport
   * @param {LandingNeeds[]} needed
   * @param {TouchdownNote} note
   * @param {TouchdownNote} was
   * @param {ReturnType<WayIn["taken"]> | null} [taken]
   */
  async function findSpot(read, airport, needed, note, was, taken = null) {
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
        if (spot) {
          spot.airport = ident(fac);
          spot.zoned = spot.zoned && !helicopter(read);
          const same = needed.find(
            (n) => n.airport === spot.airport && n.end.name === spot.end.name,
          );
          spot.end = same ? same.end : spot.end;
          if (taken) {
            const book = same ? same.final : null;
            const { runways } = fac;
            spot.flown = approachTo(read, taken, runways, spot, note, book);
          }
        }
        note.spot = spot;
        found = spot
          ? "RWY " +
            spot.end.name +
            " of " +
            ident(fac) +
            ", " +
            Math.round(spot.m) +
            " m past its threshold, " +
            Math.abs(spot.right).toFixed(1) +
            " m " +
            (spot.right < 0 ? "left" : "right") +
            " of its centre line, " +
            (spot.widthM > 0 ? Math.round(spot.widthM) + " m wide" : "no width")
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
    /** @type {Spot | null} */
    let best = null;
    let least = Infinity;
    for (const { r, i, name, course, start, off } of runwaySides(runways, p)) {
      const turn = degreesApart(course, track);
      const displaced = [r.primaryThresholdLength, r.secondaryThresholdLength][
        i
      ];
      const m = start - displaced;
      if (
        off <= RUNWAY_OFF_M &&
        turn <= RUNWAY_TRACK_DEG &&
        start >= -RUNWAY_OFF_M &&
        start <= r.length &&
        Number.isFinite(m) &&
        off + turn < least
      ) {
        least = off + turn;
        /** @type {RunwayDrawn} */
        const end = {
          name,
          surface: SURFACES[r.surface] || "",
          lengthM: Math.round(r.length),
          thresholdM: Math.round(displaced),
          availableM: Math.round(r.length - displaced),
          verdict: "none",
          needM: 0,
          coolM: 0,
          rollM: 0,
          advisedM: 0,
        };
        const centre = { lat: r.latitude, lon: r.longitude };
        best = {
          airport: "",
          end,
          m,
          right: besideLine(centre, course + 90, p).ahead,
          widthM: r.width > 0 ? r.width : 0,
          zoned: !WATER.includes(r.surface),
          flown: null,
        };
      }
    }
    return best;
  }

  /**
   * How far past the threshold metres is, to 10 m, e.g. "280 m", "40 m" and
   * "at", and past what, "past the threshold", "short of the threshold" and
   * "the threshold".
   * @param {number} metres
   */
  function pastThreshold(metres) {
    const m = toTen(metres);
    return m === 0
      ? ["at", "the threshold"]
      : [
          thousands(Math.abs(m)) + " m",
          (m < 0 ? "short of" : "past") + " the threshold",
        ];
  }

  /**
   * spot as the page tells it, e.g. "RWY 26, 280 m past the threshold", as
   * HTML.
   * @param {Spot} spot
   */
  function spotHtml(spot) {
    const far = pastThreshold(spot.m).join(" ");
    return "RWY " + escapeHtml(spot.end.name) + ", " + far;
  }

  /**
   * How far beside the centre line spot is, as the pilot lands, e.g. "3 m left
   * of centre", and "on the centre line" below 1 m: "" without one to land on.
   * @param {Spot} spot
   */
  function besideText({ right, zoned }) {
    const m = Math.abs(right);
    return !zoned
      ? ""
      : m < 1
        ? "on the centre line"
        : Math.round(m) + " m " + (right < 0 ? "left" : "right") + " of centre";
  }

  // ---- The landing in stars ----------------------------------------------

  /**
   * How a landing went: 1 to 5 stars, and what it was in words, e.g. "Firm,
   * bounced once".
   * @typedef {{ stars: number, text: string }} Judged
   */

  /**
   * Up to how far past the threshold of end, in metres, to 10, a landing is in
   * its touchdown zone: see ZONE_SHARE, or as far as the figures have the
   * aircraft in the air where that is more, but for the roll left.
   * @param {RunwayDrawn} end
   */
  function zoneM(end) {
    const { availableM: there, needM, rollM } = end;
    const zone = Math.min(
      Math.max(there * ZONE_SHARE, Math.min(ZONE_SHORT_M, there / 2)),
      ZONE_LONG_M,
    );
    const air = rollM > 0 ? Math.min(needM, there) - rollM : 0;
    return Math.ceil(Math.max(zone, air) / 10) * 10;
  }

  /**
   * Whether spot is clearly off the centre, to a metre as shown: by more than
   * CENTRE_SHARE of the runway's width, and than CENTRE_M. That is wide, as
   * add-on scenery may draw a runway beside the sim's data of it. Not where its
   * width isn't known.
   * @param {Spot} spot
   */
  function offCentre({ right, widthM, zoned }) {
    const most = Math.max(CENTRE_M, widthM * CENTRE_SHARE);
    return zoned && widthM > 0 && Math.round(Math.abs(right)) > most;
  }

  /**
   * Where across its runway spot is, for the drawing: null without a centre
   * line to land on, or a width.
   * @param {Spot} spot
   * @returns {Across | null}
   */
  function acrossOf(spot) {
    const { right, widthM, zoned } = spot;
    return zoned && widthM > 0
      ? { share: right / widthM, isFar: offCentre(spot) }
      : null;
  }

  /**
   * The landing l judged, by its figures as the page shows them, so that both
   * agree: null without a rate, and what isn't known costs nothing. Of a
   * bounce the hardest touch counts, and where it touched down first. The
   * crosswind is only told, and its airspeed counts for nothing, as nobody
   * knows the right one here. Where brief, as of several with their places
   * beside them, a good place isn't told, and how far off the centre is.
   * @param {Pick<Landing, "fpm" | "cross" | "notes">} l
   * @param {boolean} [brief]
   * @returns {Judged | null}
   */
  function judged(l, brief = false) {
    if (l.fpm === null) {
      return null;
    }
    const fpm = Math.round(l.fpm);
    const [less, rate] =
      fpm > TOO_HARD_FPM
        ? [3, "Too hard"]
        : fpm > HARD_FPM
          ? [2, "Hard"]
          : fpm > FIRM_FPM
            ? [1, "Firm"]
            : [0, fpm > VERY_SOFT_FPM ? "Soft" : "Very soft"];
    const cross = Math.round(l.cross || 0);
    const text = [
      rate +
        (cross >= STRONG_CROSS_KT ? " in " + cross + " kt of crosswind" : ""),
    ];
    let stars = 5 - less;
    const bounces = l.notes.filter((note) => note.bounced).length;
    const spot = spotOf(l.notes);
    if (spot && spot.zoned) {
      const m = toTen(spot.m);
      const past = m > zoneM(spot.end);
      const beside = offCentre(spot);
      if (m < 0 || past) {
        stars--;
        text.push(past ? "past the touchdown zone" : "short of the threshold");
      } else if (bounces === 0 && !beside && !brief) {
        text.push("in the touchdown zone");
      }
      if (beside) {
        stars--;
        const side = spot.right < 0 ? "left" : "right";
        text.push(brief ? besideText(spot) : "well " + side + " of centre");
      }
    }
    if (bounces > 0) {
      stars--;
      const times = ["once", "twice"][bounces - 1] || bounces + " times";
      text.push("bounced " + times);
    }
    return { stars: Math.max(1, stars), text: text.join(", ") };
  }

  /**
   * Tells the log on the PC, see keepNotes, how l went, see judged, with the
   * rate of each touch, TOUCHES_LOGGED at most, and of one after the first how long after the one
   * before, and how long the aircraft was seen in the air between them.
   * @param {Pick<Landing, "fpm" | "cross" | "notes">} l
   */
  function noteLanding(l) {
    const well = judged(l);
    const spot = spotOf(l.notes);
    const touches = l.notes
      .slice(0, TOUCHES_LOGGED)
      .map(
        (note, i) =>
          fpmOf(note).toFixed(0) +
          " ft/min" +
          (i > 0
            ? " after " +
              note.apart.toFixed(0) +
              " s, in the air for " +
              note.air.toFixed(0) +
              " s" +
              (note.bounced ? ", a bounce" : "")
            : ""),
      );
    const text =
      "landing: " +
      (spot ? "RWY " + spot.end.name + " of " + spot.airport + ": " : "") +
      (well ? well.stars + " stars: " + well.text : "not judged") +
      (touches.length > 0 ? "; touched down at " + touches.join("; ") : "");
    console.log("[SkyDemonConnect] " + text);
    keepNotes([text], false);
  }

  /**
   * The stars of a landing, its approach and the takeoff together: their mean,
   * to a half, but one more than the worst of them at most, so that it stays
   * seen. What wasn't judged is null, and left out.
   * @param {(number | null)[]} parts
   */
  function overall(...parts) {
    const all = parts.filter((n) => n !== null);
    const mean = all.reduce((sum, n) => sum + n, 0) / all.length;
    return Math.min(Math.round(2 * mean) / 2, Math.min(...all) + 1);
  }

  /** v to 10, as the page shows a place. */
  function toTen(/** @type {number} */ v) {
    return Math.round(v / 10) * 10;
  }

  // A star of a box of 24 by 24, its lines a round 2 wide, and how far the next
  // one is: all are as high as the text beside them, see .sdc-stars.
  const STAR = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 ? 4.9 : 10.5;
    const a = (i * Math.PI) / 5;
    return [12 + r * Math.sin(a), 13 - r * Math.cos(a)];
  });
  const STAR_PX = 24;
  const STAR_NEXT_PX = 27;

  /**
   * n of five stars, whole or a half more, as HTML, the others as outlines: in
   * words where the engine draws none, room null.
   * @param {number} n
   * @param {Room | null} room
   */
  function starsHtml(n, room) {
    const whole = Math.floor(n);
    const label = whole + (n > whole ? " and a half" : "") + " of 5 stars";
    if (!room) {
      return '<span class="sdc-stars">' + label + "</span>";
    }
    /** @type {Mark[]} */
    const marks = [];
    [0, 1, 2, 3, 4].forEach((i) => {
      const star = (/** @type {number[][]} */ points, stroke, fill) => {
        const d = lineOf(points.map(([x, y]) => [x + i * STAR_NEXT_PX, y]));
        marks.push(lineMark([], stroke, 2, { d: d + "Z", fill }));
      };
      if (i < whole) {
        star(STAR, DRAW.white, DRAW.white);
      } else {
        star(STAR, DRAW.grey, "none");
        if (i < n) {
          star(STAR.slice(5).concat([STAR[0]]), DRAW.white, DRAW.white);
        }
      }
    });
    return drawnHtml(
      "svg",
      {
        class: "sdc-stars",
        viewBox: [0, 0, 4 * STAR_NEXT_PX + STAR_PX, STAR_PX].join(" "),
        role: "img",
        "aria-label": label,
      },
      marksHtml(marks),
    );
  }
