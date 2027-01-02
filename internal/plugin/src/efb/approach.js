  // ---- The approach loaded in the avionics -------------------------------

  // What the route plugin tells of it, see approachText there.
  const APPROACH = new RegExp(
    [
      /^([ngxv])([afpm])/, // the CDI's need and the phase
      /(-?\d+\.\d+)_(-?\d+\.\d+)/,
      /(?:(ILS|LOC|LDA|SDF|BC|VOR)_(\d{3}\.\d\d)_([A-Z0-9]*)|__)/, // the station
      /(\d{3})?/, // its course
      /(\d\.\d)?/, // its glidepath
      /(\d*)/, // the missed approach's first altitude
      /([A-Z0-9.]*)/, // its points
      /(?:([A-Z0-9]+)\.(\d{3})?\.([LR])?\.(?:(\d+)([mn]))?\.(\d*))?/, // its hold
      /([A-Z0-9]*)/, // the airport
      /(\d\d[A-Z]?)?/, // its runway
      /([^_]*)$/, // the name
    ]
      .map((part) => part.source)
      .join("_"),
  );
  // On final: from this near its fix on, in NM, not on a Direct-To past it
  // from elsewhere, e.g. to the runway. Not anymore this far, in ft, above the
  // lowest since: a go-around, which has the CDI go back to GPS, and which the
  // avionics may not tell of. What is wrong with the CDI counts once it was at
  // this many looks in a row, a second apart. Design values.
  const FINAL_FIX_NM = 2;
  const WENT_AROUND_FT = 300;
  const WRONG_LOOKS = 3;
  // What a glidepath of an ILS may be, in degrees, as the route plugin has it,
  // and a knot in ft a minute.
  const ILS_DEG = [2, 10];
  const FPM_PER_KT = METERS_PER_NM / METERS_PER_FT / 60;
  // The framework's MinimumsMode, by what the page calls it, and the SimVar of
  // each, in ft.
  /** @type {Record<number, { name: string, simVar: string }>} */
  const MINIMUMS = {
    1: { name: "Baro minimum", simVar: "DECISION ALTITUDE MSL" },
    2: { name: "Radio minimum", simVar: "DECISION HEIGHT" },
  };

  /**
   * The hold of a missed approach: at fix, course its inbound one, magnetic, L
   * or R its turns, leg in unit, m minutes or n NM, and ft its altitude; ""
   * or 0 for what isn't known.
   * @typedef {{ fix: string, course: string, turn: string, leg: number, unit: string, ft: number }} MissedHold
   */

  /**
   * An approach as the route plugin tells it: needs and phase, see its
   * approachText, at its final approach fix, else its airport; the station it
   * is flown by, kind "" without, with its frequency, its ident, its course
   * and its glidepath; the missed approach, climbFt, points and hold; airport,
   * runway, "" for a circling one, and name. "", 0 or null for what isn't
   * known.
   * @typedef {{ needs: string, phase: string, at: { lat: number, lon: number }, kind: string, freq: string, ident: string, course: string, path: string, climbFt: number, points: string[], hold: MissedHold | null, airport: string, runway: string, name: string }} Approach
   */

  /**
   * What the page shows of the approach: as told, with the minimums set in the
   * avionics, null for none, what is wrong with the CDI for it, "" for
   * nothing, warn on final, and past, whether the aircraft is on its final to
   * a runway, past its final approach fix: see ApproachCheck. Of an ILS alone,
   * see ilsShown, down is the rate it takes down its glidepath, at kt over the
   * ground, null without one.
   * @typedef {Approach & { minimum: { name: string, ft: number } | null, cdi: string, warn: boolean, past: boolean, down?: { kt: number, fpm: number } | null }} ApproachShown
   */

  /**
   * text, an answer's procedures, by its parts: the SID, the STAR and the
   * limits, see proceduresOf, and behind them the approach, see approachOf.
   * @param {string} text
   */
  function proceduresApart(text) {
    const parts = text.split("~");
    return {
      procedures: parts.slice(0, 4).join("~"),
      approach: parts[4] || "",
    };
  }

  /**
   * The approach text tells, null for none or one with anything odd in it.
   * @param {string} text
   * @returns {Approach | null}
   */
  function approachOf(text) {
    const m = APPROACH.exec(text);
    if (!m) {
      return null;
    }
    const said = (/** @type {number} */ i) => m[i] || "";
    return {
      needs: m[1],
      phase: m[2],
      at: { lat: Number(m[3]), lon: Number(m[4]) },
      kind: said(5),
      freq: said(6),
      ident: said(7),
      course: said(8),
      path: said(9),
      climbFt: Number(m[10]) * 10,
      points: m[11].split(".").filter((name) => name !== ""),
      hold: m[12]
        ? {
            fix: m[12],
            course: said(13),
            turn: said(14),
            leg: Number(said(15)) / 10,
            unit: said(16),
            ft: Number(said(17)) * 10,
          }
        : null,
      airport: m[18],
      runway: said(19),
      name: m[20],
    };
  }

  /**
   * What the CDI is on that approach a isn't flown by, or that no NAV radio
   * has its station: early while there is time, late on final. null for
   * nothing, or where the sim doesn't tell. NAV2 is as good as NAV1. It
   * switches nothing.
   * @param {Approach} a
   * @returns {{ early: string, late: string } | null}
   */
  function wrongCDI(a) {
    const gps = SimVar.GetSimVarValue("GPS DRIVES NAV1", "bool");
    const nav = SimVar.GetSimVarValue("AUTOPILOT NAV SELECTED", "number");
    if (!gps && ![1, 2].includes(nav)) {
      return null;
    }
    // The NAV radio it is on, 0 for GPS.
    const on = gps ? 0 : nav;
    const from = on === 0 ? "GPS" : "NAV" + on;
    const switches = (/** @type {string} */ to) => ({
      early: "CDI on " + from + " now, " + to + " for final",
      late: "CDI still on " + from + ": switch to " + to,
    });
    if (a.needs === "g") {
      return on === 0 ? null : switches("GPS");
    }
    const mhz = [1, 2].map((n) =>
      SimVar.GetSimVarValue("NAV ACTIVE FREQUENCY:" + n, "MHz"),
    );
    if (!mhz.some((f) => f > 0)) {
      return null;
    }
    const tuned = [1, 2].filter(
      (n) => Math.abs(mhz[n - 1] - Number(a.freq)) < FREQ_TOLERANCE_MHZ,
    );
    if (tuned.includes(on)) {
      return null;
    }
    if (tuned.length === 0) {
      const radio = "NAV" + (on || 1);
      return {
        early: radio + " not on " + a.freq + " yet",
        late: radio + " isn't on " + a.freq,
      };
    }
    return switches((a.kind === "VOR" ? "VOR" : "LOC") + tuned[0]);
  }

  /**
   * Whether the CDI is on what the approach needs, looked at each second near
   * it: said quietly before final, amber on final, see FINAL_FIX_NM, until it
   * was right past the fix, or the aircraft went around or landed. And until
   * the latter whether it is past the fix, for the trip: see toRunway.
   */
  class ApproachCheck {
    constructor() {
      // failedIn is the flight a look failed in, see Sender.lookFailed.
      this.failedIn = -1;
      this.restart("");
    }

    /** Starts over, for the approach of. */
    restart(of) {
      this.of = of;
      this.leaveFinal();
      /** @type {number} */
      this.wrong = 0;
    }

    /** Before final: what was said of the last one counts no more. */
    leaveFinal() {
      this.final = false;
      // over: the aircraft went around or landed; done: the CDI is the pilot's.
      this.over = false;
      this.done = false;
      /** @type {number} */
      this.lowest = Infinity;
    }

    /**
     * What to say of a, told as text, with nm to its fix, at ft.
     * @param {Approach} a
     * @param {string} text
     * @param {number} nm
     * @param {number} ft
     */
    look(a, text, nm, ft) {
      const of = text.charAt(0) + text.slice(2);
      if (this.of !== of) {
        this.restart(of);
      }
      if (a.phase === "m") {
        return { cdi: "", warn: false, past: false };
      }
      const near = nm <= FINAL_FIX_NM;
      if (a.phase === "a" || (a.phase === "f" && !near)) {
        this.leaveFinal();
      }
      this.final = this.final || (a.phase !== "a" && near);
      if (this.final) {
        this.lowest = Math.min(this.lowest, ft);
      }
      this.over = this.over || ft > this.lowest + WENT_AROUND_FT;
      const past =
        this.final && a.phase === "p" && a.runway !== "" && !this.over;
      return Object.assign({ past }, this.lookAtCDI(a));
    }

    /** What to say of the CDI on a. */
    lookAtCDI(/** @type {Approach} */ a) {
      const wrong = a.needs === "x" ? null : wrongCDI(a);
      this.wrong = wrong ? this.wrong + 1 : 0;
      this.done = this.done || this.over || (a.phase === "p" && !wrong);
      if (this.done || !wrong) {
        return { cdi: "", warn: false };
      }
      return this.final && this.wrong >= WRONG_LOOKS
        ? { cdi: wrong.late, warn: true }
        : { cdi: wrong.early, warn: false };
    }
  }

  /** The minimums set in the avionics, null for none. */
  function minimumSet() {
    const of = MINIMUMS[SimVar.GetSimVarValue("L:WT_MINIMUMS_MODE", "number")];
    if (!of) {
      return null;
    }
    const ft = SimVar.GetSimVarValue(of.simVar, "feet");
    return ft > 0 ? { name: of.name, ft: Math.round(ft) } : null;
  }

  /**
   * What the page shows now of the approach told, see approachOf, with what
   * check says of it: null for none or a visual one, and but in the air within
   * ARRIVAL_PRESET_NM of its final approach fix.
   * @param {string} told
   * @param {ApproachCheck} check
   * @returns {ApproachShown | null}
   */
  function approachNow(told, check) {
    const a = approachOf(told);
    const landed = onGround();
    // Until the next approach, also after a touch-and-go.
    check.over = check.over || landed;
    if (!a || a.needs === "v" || landed || !positionKnown()) {
      return null;
    }
    const { nm } = rhumbLine(planePosition(), a.at);
    if (!(nm <= ARRIVAL_PRESET_NM)) {
      return null;
    }
    const ft = SimVar.GetSimVarValue("PLANE ALTITUDE", "feet");
    return Object.assign(a, check.look(a, told, nm, ft), {
      minimum: minimumSet(),
    });
  }

  /**
   * The ILSs of runways, an airport's in the sim, each with its runway's name
   * and course, see runwaySides, and its frequency as the radios show it.
   * @param {any[]} runways
   */
  function ilsSides(runways) {
    return runwaySides(runways || [], planePosition())
      .map(({ r, i, name, course }) => {
        const ils = [r.primaryILSFrequency, r.secondaryILSFrequency][i];
        const mhz = ils ? ils.freqMHz : 0;
        const freq =
          mhz >= NAV_MIN_MHZ && mhz < NAV_MAX_MHZ ? navText(mhz) : "";
        return { name, course, ils, freq };
      })
      .filter((s) => s.freq !== "");
  }

  /**
   * The ILS of side, see ilsSides, at the airport fac, as the page shows it: as
   * an approach of which nothing else is known, with the rate it takes now.
   * @param {ReturnType<typeof ilsSides>[0]} side
   * @param {FieldPlace["fac"]} fac
   * @returns {ApproachShown}
   */
  function ilsShown({ name, ils, freq }, fac) {
    const [deg, course] = [ils.glideslopeAngle, ils.localizerCourse];
    const path = !!ils.hasGlideslope && deg >= ILS_DEG[0] && deg < ILS_DEG[1];
    const kind = path ? "ILS" : "LOC";
    const kt = Math.round(SimVar.GetSimVarValue("GROUND VELOCITY", "knots"));
    const fpm = kt * FPM_PER_KT * Math.tan((deg * Math.PI) / 180);
    const called = ils.icaoStruct || ils.icao ? ident(ils) : "";
    return {
      needs: "n",
      phase: "",
      at: { lat: fac.lat, lon: fac.lon },
      kind,
      freq,
      ident: /^[A-Z0-9]{1,8}$/.test(called) ? called : "",
      course:
        course >= 0 && course <= 360
          ? String(Math.round(course) % 360 || 360).padStart(3, "0")
          : "",
      path: path ? deg.toFixed(1) : "",
      climbFt: 0,
      points: [],
      hold: null,
      airport: ident(fac),
      runway: name,
      name: kind + " " + name,
      minimum: null,
      cdi: "",
      warn: false,
      past: false,
      down:
        path && kt >= MIN_LIVE_KT
          ? { kt, fpm: Math.round(fpm / 10) * 10 }
          : null,
    };
  }

  /**
   * The frequency of a's station to tap, see freqButton, none without one.
   * @param {ApproachShown} a
   * @returns {Freq[]}
   */
  function approachFreqs({ freq, ident }) {
    const of = freq ? tunable(freq) : "";
    return of ? [{ of, text: (freq + " " + ident).trim() }] : [];
  }

  /**
   * The hold drawn, north up, as flown: its inbound leg white, with an arrow to
   * the fix; "" where its course or its turns aren't known, or without room,
   * see drawsSvg.
   * @param {MissedHold} hold
   * @param {Room | null} room
   */
  function holdDrawing({ fix, course, turn }, room) {
    if (!room || !course || !turn) {
      return "";
    }
    const [size, half, r] = [84, 22, 14];
    const side = turn === "R" ? 1 : -1;
    const rad = (Number(course) * Math.PI) / 180;
    // [x, y] to the right of the inbound track and along it, from the middle.
    const at = (/** @type {number} */ x, /** @type {number} */ y) => [
      size / 2 + x * Math.cos(rad) + y * Math.sin(rad),
      size / 2 + x * Math.sin(rad) - y * Math.cos(rad),
    ];
    const [from, to] = [at(-side * r, -half), at(-side * r, half)];
    const [out, back] = [at(side * r, half), at(side * r, -half)];
    const [point, away, abeam, start] = [to, out, back, from].map((p) =>
      p.map(drawnValue).join(" "),
    );
    const turns = ["A" + r, r, 0, 0, side > 0 ? 1 : 0, ""].join(" ");
    const around = {
      d: "M" + point + turns + away + "L" + abeam + turns + start,
      stroke: DRAW.grey,
      "stroke-width": 3,
      fill: "none",
    };
    const [fixX, fixY] = to;
    return drawnHtml(
      "svg",
      {
        class: "sdc-hold",
        viewBox: "0 0 " + size + " " + size,
        role: "img",
        "aria-label": "Hold at " + fix,
      },
      marksHtml([
        { tag: "path", at: around },
        lineMark([from, to], DRAW.white, 3),
        lineMark(
          [at(-side * r - 7, -8), at(-side * r, 1), at(-side * r + 7, -8)],
          DRAW.white,
          3,
        ),
        { tag: "circle", at: { cx: fixX, cy: fixY, r: 6, fill: DRAW.white } },
      ]),
    );
  }

  /**
   * The missed approach of a as HTML: the altitude it first climbs to, the
   * points it flies to and its hold, drawn too, see holdDrawing; "" for one
   * the avionics' data have nothing of.
   * @param {ApproachShown} a
   * @param {Room | null} room
   */
  function missedHtml({ climbFt, points, hold }, room) {
    const value = (/** @type {string} */ text) =>
      '<span class="sdc-name">' + text + "</span>";
    const feet = (/** @type {number} */ ft) =>
      value(altText(ft, false) + " ft");
    const said = (/** @type {string} */ words) =>
      '<span class="sdc-dim">' + words + "</span> ";
    const way = (climbFt > 0 ? [said("Climb to") + feet(climbFt)] : []).concat(
      points.map(value),
    );
    const flown = [];
    if (hold) {
      way.push(
        said(way.length > 0 ? "hold at" : "Hold at") +
          value(hold.fix) +
          (hold.ft > 0 ? " " + feet(hold.ft) : ""),
      );
      const turns = hold.turn && (hold.turn === "L" ? "left" : "right");
      flown.push(
        hold.course && "inbound " + hold.course + "°M",
        [
          turns && turns + " turns",
          hold.leg > 0 ? hold.leg + (hold.unit === "m" ? " min" : " NM") : "",
        ]
          .filter((text) => text !== "")
          .join(", "),
      );
    }
    const known = flown.filter((text) => text !== "");
    return way.length > 0
      ? '<div class="sdc-abreast"><div class="sdc-grow">' +
          '<div class="sdc-label">Missed approach</div>' +
          listHtml(way) +
          (known.length > 0
            ? '<div class="sdc-dim">' + below(listHtml(known)) + "</div>"
            : "") +
          "</div>" +
          (hold ? holdDrawing(hold, room) : "") +
          "</div>"
      : "";
  }

  /**
   * The approach a as HTML, "" for null: its name and airport, the button of
   * its station's frequency, what is wrong with the CDI and what the last tap
   * did, tuned, its course, its glidepath and the minimums, and the missed
   * approach, see missedHtml.
   * @param {ApproachShown | null} a
   * @param {Tuned | null} tuned
   * @param {Room | null} room
   */
  function approachHtml(a, tuned, room) {
    if (!a) {
      return "";
    }
    const freqs = approachFreqs(a);
    /** @type {Figure[]} */
    const figures = [];
    if (a.course) {
      figures.push({
        label: a.kind === "BC" ? "Front course" : "Course",
        value: a.course + "°M",
      });
    }
    if (a.path) {
      figures.push({ label: "Glidepath", value: a.path + "°" });
    }
    if (a.down) {
      figures.push({
        label: "At " + a.down.kt + " kt",
        value: thousands(a.down.fpm) + " ft/min",
      });
    }
    // Nobody knows the minimums of an ILS alone.
    if (a.down === undefined) {
      figures.push(
        a.minimum
          ? {
              label: a.minimum.name,
              value: altText(a.minimum.ft, false) + " ft",
            }
          : {
              label: "Minimums",
              value: '<span class="sdc-dim">Not set</span>',
            },
      );
    }
    return (
      '<div class="sdc-abreast"><div class="sdc-grow sdc-title sdc-approach">' +
      '<span class="sdc-kind">' +
      escapeHtml(a.name || "Approach") +
      "</span>" +
      (a.airport ? ' <span class="sdc-dim">' + a.airport + "</span>" : "") +
      "</div>" +
      freqs.map((p) => freqButton(p, tuned)).join("") +
      "</div>" +
      (a.cdi
        ? a.warn
          ? alertHtml("sdc-warn", escapeHtml(a.cdi))
          : '<div class="sdc-dim">' + markedHtml("", a.cdi) + "</div>"
        : "") +
      tunedHtml(freqs, tuned) +
      figuresHtml(figures, "sdc-three") +
      missedHtml(a, room)
    );
  }
