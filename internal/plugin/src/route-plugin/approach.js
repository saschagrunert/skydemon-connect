  // ---- The approach loaded, for the EFB app's card ---------------------------

  // The approaches flown by a NAV radio, of the sim's ApproachType, by what
  // the text calls the station, BC a localizer's back course, and those by GPS
  // alone.
  /** @type {Record<number, string>} */
  const RADIO_APPROACHES = {
    2: "VOR",
    4: "ILS",
    5: "LOC",
    6: "SDF",
    7: "LDA",
    8: "VOR",
    11: "BC",
  };
  const GPS_APPROACHES = [1, 10];
  // Those with a glidepath, where their localizer has one.
  const GLIDEPATHS = ["ILS", "LDA", "SDF"];
  // FixTypeFlags.FAF, the final approach fix, and VorType.ILS, a localizer.
  const FINAL_FIX = 8;
  const LOCALIZER = 6;
  // At most this long: MaxProcedures has room for it behind
  // PROCEDURES_TEXT_MAX, as contract_internal_test.go checks.
  const APPROACH_TEXT_MAX = 256;
  const HOLDS = [LEG.HM, LEG.HA, LEG.HF];
  // The legs that end at an altitude, and the restrictions to climb to, At
  // and AtOrAbove.
  const TO_ALTITUDE = [LEG.CA, LEG.FA, LEG.VA];
  const CLIMBS = [AT, 2];
  // What a glidepath's angle and a hold's leg, in minutes or NM, are within.
  const GLIDEPATH_DEG = [2, 10];
  const HOLD_LEG_MAX = 30;

  /**
   * The published approach loaded into fpl, by its airport and its index
   * there, null for none, nor for the avionics' own visual one: not by the
   * destination, which the pilot may change after. The G3X Touch
   * keeps its own in the flight plan's data, one not activated yet apart.
   * @param {FlightPlan} fpl
   * @returns {{ icao: string, index: number } | null}
   */
  function loadedApproach(fpl) {
    const data = (key) =>
      typeof fpl.getUserData === "function"
        ? /** @type {any} */ (fpl.getUserData(key))
        : undefined;
    const details = fpl.procedureDetails || {};
    const { approachIndex } = details;
    const loaded = data("g3x_loaded_approach");
    const flown = data("vfr_approach_data");
    if (!(approachIndex >= 0) && loaded) {
      return {
        icao: fixIcaoOf({
          fixIcao: loaded.airportIcao,
          fixIcaoStruct: loaded.airportIcaoStruct,
        }),
        index: loaded.approachIndex,
      };
    }
    const index =
      approachIndex >= 0 ? approachIndex : flown && flown.approachIndex;
    const icao = fixIcaoOf({
      fixIcao: details.approachFacilityIcao,
      fixIcaoStruct: details.approachFacilityIcaoStruct,
    });
    return index >= 0
      ? { icao: icao || airportIcaoOf(fpl, "destination"), index }
      : null;
  }

  /**
   * The runway of the avionics' own visual approach in fpl, by its name of two
   * digits, "" for none: an older framework tells it alone. It stays there as
   * the pilot changes the destination, so none but of an approach there.
   * @param {FlightPlan} fpl
   */
  function visualRunway(fpl) {
    const { approachFacilityIcao, approachFacilityIcaoStruct } =
      fpl.procedureDetails || {};
    const icao = fixIcaoOf({
      fixIcao: approachFacilityIcao,
      fixIcaoStruct: approachFacilityIcaoStruct,
    });
    if (
      typeof fpl.getUserData !== "function" ||
      icao === "" ||
      icao !== airportIcaoOf(fpl, "destination")
    ) {
      return "";
    }
    const { runwayDesignation = "" } =
      /** @type {any} */ (fpl.getUserData("visual_approach_data")) || {};
    return runwayText(runwayDesignation || fpl.getUserData("visual_approach"));
  }

  /**
   * How far fms is on the approach in fpl, as its own flight phase has it, see
   * Fms.updateFlightPhase: "a" before the leg to the final approach fix, "f"
   * on it, "p" past it, "m" on the missed approach. The last such leg, as a
   * Direct-To to the fix flies to a copy.
   * @param {Fms} fms
   * @param {FlightPlan} fpl
   */
  function approachPhase(fms, fpl) {
    const planner = fms.flightPlanner;
    if (planner && planner.activePlanIndex !== PRIMARY_PLAN) {
      return "a";
    }
    let before = 0;
    for (const { segmentType, legs } of fpl.segments()) {
      const at = fpl.activeLateralLeg - before;
      if (segmentType === sdk.FlightPlanSegmentType.Approach && legs.length) {
        const fix = legs
          .map((d) => !!(d.leg.fixTypeFlags & FINAL_FIX) && !(d.flags & MISSED))
          .lastIndexOf(true);
        return at <= 0
          ? "a"
          : legs[Math.min(at, legs.length - 1)].flags & MISSED
            ? "m"
            : fix < 0 || at < fix
              ? "a"
              : at === fix
                ? "f"
                : "p";
      }
      before += legs.length;
    }
    return "a";
  }

  /** A magnetic course as the text has it, e.g. 079, "" for none. */
  function courseText(deg) {
    return deg >= 0 && deg <= 360
      ? String(Math.round(deg) % 360 || 360).padStart(3, "0")
      : "";
  }

  /** The ident of a facility's ICAO string, "" for one the text can't have. */
  function identText(icao) {
    const ident = icao.substring(7).trim();
    return /^[A-Z0-9]{1,8}$/.test(ident) ? ident : "";
  }

  /**
   * The altitude leg, one of a missed approach, climbs to, in tens of ft: 0
   * without one, null for one that isn't to climb to, at or below or between
   * two.
   */
  function climbOf(leg) {
    const ft = Math.round(leg.altitude1 / METERS_PER_FT / 10) * 10;
    if (!(ft >= LIMIT_FT[0] && ft <= LIMIT_FT[1])) {
      return 0;
    }
    if (legIs(leg, TO_ALTITUDE) || CLIMBS.includes(leg.altDesc)) {
      return ft / 10;
    }
    return LIMIT_KINDS[leg.altDesc] ? null : 0;
  }

  /**
   * The missed approach of legs as the text's parts: the altitude it first
   * climbs to, in tens of ft, the points it flies to before its hold, and that:
   * its fix, its inbound course, L or R for its turns, its leg in tenths of a
   * minute or an NM and its altitude, each left out where not known.
   * @param {any[]} legs
   */
  function missedParts(legs) {
    const first = legs.map(climbOf).find((ft) => ft !== 0);
    const last = legs.findIndex((leg) => legIs(leg, HOLDS));
    const points = (last < 0 ? legs : legs.slice(0, last))
      .filter((leg) => legIs(leg, TO_FIX) && fixIcaoOf(leg).charAt(0) !== "R")
      .map((leg) => identText(fixIcaoOf(leg)))
      .filter((ident, i, all) => ident !== "" && ident !== all[i - 1]);
    const leg = legs[last];
    const fix = leg ? identText(fixIcaoOf(leg)) : "";
    if (fix === "") {
      return [first || "", points.join("."), ""];
    }
    if (points[points.length - 1] === fix) {
      points.pop();
    }
    const long = leg.distanceMinutes
      ? leg.distance
      : leg.distance / METERS_PER_NM;
    const to = legs[last - 1];
    const hold = [
      fix,
      leg.trueDegrees ? "" : courseText(leg.course),
      ["", "L", "R"][leg.turnDirection] || "",
      long > 0 && long < HOLD_LEG_MAX
        ? Math.round(long * 10) + (leg.distanceMinutes ? "m" : "n")
        : "",
      climbOf(leg) ||
        (to && fixIcaoOf(to) === fixIcaoOf(leg) && climbOf(to)) ||
        "",
    ];
    return [first || "", points.join("."), hold.join(".")];
  }

  /**
   * The station that approach, of airport, is flown by, with its course and
   * glidepath, those known, as the text has them: null without one, or where
   * the avionics' data name another or none. The avionics tune the same, see
   * ApproachUtils.getReferenceFacility. The localizer's figures are its own in
   * MSFS 2024, else those of the runway, of the same frequency.
   * @param {any} approach
   * @param {any} airport
   * @param {(icao: string) => any} facilityOf
   */
  function stationOf(approach, airport, facilityOf) {
    const kind = RADIO_APPROACHES[approach.approachType];
    const legs = approach.finalLegs;
    const at = legs.findIndex((leg) => leg.fixTypeFlags & FINAL_FIX);
    const icao =
      kind && at >= 0
        ? fixIcaoOf({
            fixIcao: legs[at].originIcao,
            fixIcaoStruct: legs[at].originIcaoStruct,
          })
        : "";
    const station = icao.charAt(0) === "V" ? facilityOf(icao) : null;
    const mhz = station ? station.freqMHz : 0;
    const isVor = kind === "VOR";
    if (
      !(mhz >= NAV_MIN_MHZ && mhz < NAV_MAX_MHZ) ||
      (!isVor && station.type !== LOCALIZER)
    ) {
      return null;
    }
    const tuned = [kind, navText(mhz), identText(icao)];
    if (isVor) {
      const on = legs[at + 1];
      const known = on && legIs(on, [LEG.CF]) && !on.trueDegrees;
      return tuned.concat(known ? courseText(on.course) : "", "");
    }
    const R = sdk.RunwayUtils;
    const end =
      R && typeof R.matchOneWayRunway === "function"
        ? R.matchOneWayRunway(
            airport,
            approach.runwayNumber,
            approach.runwayDesignator,
          )
        : null;
    const ils =
      [station.ils, end && end.ilsFrequency].find(
        (of) => of && Math.abs(of.freqMHz - mhz) < FREQ_TOLERANCE_MHZ,
      ) || {};
    const deg = ils.glideslopeAngle;
    return tuned.concat(
      courseText(ils.localizerCourse),
      ils.hasGlideslope &&
        GLIDEPATHS.includes(kind) &&
        deg >= GLIDEPATH_DEG[0] &&
        deg < GLIDEPATH_DEG[1]
        ? deg.toFixed(1)
        : "",
    );
  }

  /**
   * The approach loaded, as approachText and finalOf take it, null for none,
   * or one whose airport isn't known yet: in fpl, airport's, its ICAO icao,
   * flown by station, see stationOf; of the avionics' own visual one only
   * its runway, visual, "" of the others.
   * @typedef {{ fpl: FlightPlan, visual: string, icao: string, airport: any, approach: any, station: string[] | null }} ApproachOn
   */

  /**
   * @param {Fms} fms
   * @param {{ facilityOf(fms: Fms, icao: string): any }} plan
   * @returns {ApproachOn | null}
   */
  function approachOn(fms, plan) {
    const fpl = fms.hasPrimaryFlightPlan() ? fms.getPrimaryFlightPlan() : null;
    const loaded = fpl && loadedApproach(fpl);
    const visual = fpl && !loaded ? visualRunway(fpl) : "";
    const none = { airport: null, approach: null, station: null };
    if (fpl && visual) {
      const icao = airportIcaoOf(fpl, "destination");
      return Object.assign({ fpl, visual, icao }, none);
    }
    if (!fpl || !loaded || !loaded.icao) {
      return null;
    }
    const facilityOf = (icao) => plan.facilityOf(fms, icao);
    const airport = facilityOf(loaded.icao);
    const approach = airport && (airport.approaches || [])[loaded.index];
    const station = approach && stationOf(approach, airport, facilityOf);
    return approach
      ? { fpl, visual: "", icao: loaded.icao, airport, approach, station }
      : null;
  }

  /**
   * The final of the approach on, called name, for the heading bug, see
   * HeadingBug.atFinal: from its final approach fix, the last one, as a
   * Direct-To to it flies to a copy, to the end of its last leg before the
   * missed approach. Its course is the station's, of a back course the way
   * flown, not its front course, else that of the leg after the fix, as the
   * avionics worked it out: null without either, nor without such legs, e.g.
   * of one without a fix, or while they aren't worked out. UNCONFIRMED: that
   * the avionics' own visual approach has them, which the framework builds
   * so.
   * @param {Fms} fms
   * @param {ApproachOn} on
   * @param {string} name
   * @returns {ApproachFinal | null}
   */
  function finalOf(fms, { fpl, visual, icao, station }, name) {
    for (const { segmentType, legs } of fpl.segments()) {
      if (segmentType !== sdk.FlightPlanSegmentType.Approach) {
        continue;
      }
      const flown = legs.filter((d) => !(d.flags & MISSED));
      const fix = flown
        .map((d) => !!(d.leg.fixTypeFlags & FINAL_FIX))
        .lastIndexOf(true);
      const [from, on, last] = [fix, fix + 1, flown.length - 1].map(
        (i) => /** @type {any} */ ((flown[i] && flown[i].calculated) || {}),
      );
      const at = { lat: from.endLat, lon: from.endLon };
      const end = { lat: last.endLat, lon: last.endLon };
      const [kind, , , said] = station || ["", "", "", ""];
      const back = kind === "BC" ? 180 : 0;
      const magnetic = said
        ? heading360(Number(said) + back)
        : back
          ? NaN
          : Number(on.initialDtk);
      const lengthM = distanceM(at.lat, at.lon, end.lat, end.lon);
      return fix >= 0 && lengthM > 0 && Number.isFinite(magnetic)
        ? {
            key: [icao, name, at.lat.toFixed(4), at.lon.toFixed(4)].join(" "),
            name: visual ? "visual " + visual : name,
            at,
            course: initialCourse(at, end),
            lengthM,
            magnetic: Math.round(magnetic) % 360 || 360,
            missed: approachPhase(fms, fpl) === "m",
          }
        : null;
    }
    return null;
  }

  /**
   * What the EFB app's card shows of the approach loaded, see approachOf
   * there, as text, "" for none, one whose airport isn't known yet or too long
   * a text, e.g.
   *
   *     nf_50.0000_8.0000_ILS_110.30_IFSW_257_3.0_80_FRANK_TAGIL.079.L.10m.400_EDFE_26_ILS 26
   *
   * What the CDI is to be on for it, n a NAV radio, g GPS, x for not known or
   * by GPS whatever it is, as the G3X Touch flies all, and approachPhase's; its
   * final approach fix, else, with x, its airport; stationOf's, or without its
   * course the final's; missedParts'; its airport, its runway, "" for a
   * circling one, and its name. Of the avionics' own visual approach, which
   * has no card, only its airport and its runway, after a v. It needs no route
   * of SkyDemon's.
   * @param {Fms} fms
   * @param {ApproachOn | null} loaded
   * @param {ApproachFinal | null} final
   * @param {{ ownFirst: boolean, positionOf(fms: Fms, p: any): { lat: number, lon: number } | null, nameOf(approach: any): string }} plan
   */
  function approachText(fms, loaded, final, plan) {
    if (!loaded) {
      return "";
    }
    const { fpl, visual, icao, airport, approach, station } = loaded;
    if (visual) {
      return (
        "va_0.0_0.0" + "_".repeat(9) + identText(icao) + "_" + visual + "_"
      );
    }
    const fix = approach.finalLegs.find((leg) => leg.fixTypeFlags & FINAL_FIX);
    const at =
      fix && plan.positionOf(fms, { at: { leg: fix }, icao: fixIcaoOf(fix) });
    const [kind, mhz, ident, course, path] = station || ["", "", "", "", ""];
    // Of a back course the text has the front one, which finalOf turned.
    const flown = final && kind !== "BC" ? courseText(final.magnetic) : "";
    const needs =
      !at || plan.ownFirst
        ? "x"
        : station
          ? "n"
          : GPS_APPROACHES.includes(approach.approachType)
            ? "g"
            : "x";
    const { lat, lon } = at || airport;
    const text = [
      needs + approachPhase(fms, fpl),
      lat.toFixed(4),
      lon.toFixed(4),
    ]
      .concat(
        [kind, mhz, ident, course || flown, path],
        missedParts(approach.missedLegs || []),
        identText(icao),
        // Without a name of it, it is a circling one to the avionics too.
        approach.runway === ""
          ? ""
          : runwayText(
              approach.runwayNumber +
                (RUNWAY_LETTERS[approach.runwayDesignator] || ""),
            ),
        plan.nameOf(approach).trim(),
      )
      .join("_");
    return text.length <= APPROACH_TEXT_MAX ? text : "";
  }
