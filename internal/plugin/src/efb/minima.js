  // ---- What the METAR on the way in warns of -----------------------------

  // What a VFR flight needs to land in a control zone, SERA.5005, as the
  // planner has it for a pilot without own minima. IFR has none here.
  const VFR_CEILING_FT = 1500;
  const VFR_VISIBILITY_M = 5000;
  // As far as this another station's clouds and visibility count for a field,
  // as the planner has it.
  const SKY_NEAR_M = 15 * METERS_PER_NM;
  // An altimeter this far off the QNH, in hPa, is told, but not one on STD
  // from this high above the field on, where a flight level may be flown, nor
  // at the one the leg is planned at, see flightLevelFlown.
  const ALTIMETER_OFF_HPA = 2;
  const ALTIMETER_STD_FT = 5000;
  const METERS_PER_SM = 1609.344;
  // Where what a METAR says of now ends.
  const TREND = / (?:TEMPO|BECMG|NOSIG|RMK)\b/;

  /**
   * What the page warns of by a METAR: text, for the status line on every
   * page, and more, for below the METAR itself.
   * @typedef {{ text: string, more: string }} MetarWarning
   */

  /**
   * The wind of a METAR as it blows, true, in knots: dir null from any side,
   * gust null for none, and turns, from and to where it varies, null for not
   * told.
   * @typedef {{ dir: number | null, kt: number, gust: number | null, turns: [number, number] | null }} Blows
   */

  /**
   * The wind of metar, by its text, see Blows: null where it tells none.
   * @param {Pick<NearestMETAR, "ident" | "text">} metar
   * @returns {Blows | null}
   */
  function metarBlows(metar) {
    // After the time and e.g. "AUTO", not of a trend's after them.
    const m =
      /^(?:\d{6}Z )?(?:[A-Z]+ )?(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)(?: (\d{3})V(\d{3}))?(?: |$)/.exec(
        metarBody(metar.text, metar.ident),
      );
    if (!m) {
      return null;
    }
    const times = m[4] === "MPS" ? KT_PER_MPS : 1;
    return {
      dir: m[1] === "VRB" ? null : Number(m[1]),
      kt: Number(m[2]) * times,
      gust: m[3] ? Number(m[3]) * times : null,
      turns: m[5] ? [Number(m[5]), Number(m[6])] : null,
    };
  }

  /**
   * The crosswind on end, in words, where it is over limitKt, in gusts and as
   * the wind turns too, e.g. "crosswind 10 kt left, 21 in gusts, over your
   * 15": "" for none over it, or where it isn't known. blows is the wind that
   * counts there, null for one as end has it alone, and course the runway's,
   * true.
   * @param {Pick<DistancesEndSums, "crossKt">} end
   * @param {number | null} course
   * @param {Blows | null} blows
   * @param {number} limitKt
   */
  function overCross(end, course, blows, limitKt) {
    const over = ", over your " + limitKt;
    const strongest = blows ? Math.max(blows.kt, blows.gust || 0) : 0;
    if (blows && blows.dir === null) {
      const most = Math.round(strongest);
      return most > limitKt ? "crosswind up to " + most + " kt" + over : "";
    }
    if (end.crossKt === null) {
      return "";
    }
    const across = (/** @type {number} */ dir) => {
      const along = windAlong({ dir, kt: strongest }, course);
      return along ? Math.round(along.cross) : 0;
    };
    const cross = Math.round(end.crossKt);
    const gust = blows && blows.dir !== null ? across(blows.dir) : 0;
    const gusts = Math.abs(gust) > Math.abs(cross);
    if (Math.max(Math.abs(cross), Math.abs(gust)) > limitKt) {
      return (
        "crosswind " +
        Math.abs(cross) +
        " kt " +
        ((cross || gust) > 0 ? "right" : "left") +
        (gusts ? ", " + Math.abs(gust) + " in gusts" : "") +
        over
      );
    }
    let most = 0;
    if (blows && blows.turns) {
      const [from, to] = blows.turns;
      for (let by = 0; by <= (to - from + 360) % 360; by++) {
        most = Math.max(most, Math.abs(across(from + by)));
      }
    }
    return most > limitKt ? "crosswind up to " + most + " kt" + over : "";
  }

  /**
   * What a METAR says of the sky: ceilingFt, its lowest broken or overcast
   * layer or its vertical visibility, above the station, null for none, or for
   * one it has no height of; sightM, its visibility in metres, null where it
   * tells none, and sight, that in its own words; known, whether it says both.
   * @typedef {{ ceilingFt: number | null, sightM: number | null, sight: string, known: boolean }} Sky
   */

  /**
   * The sky of metar, by its text up to its trend and remarks, see Sky.
   * @param {Pick<NearestMETAR, "ident" | "text">} metar
   * @returns {Sky}
   */
  function skyOf(metar) {
    const [body] = metarBody(metar.text, metar.ident).split(TREND);
    const clear = / CAVOK(?= |$)/.test(body);
    /** @type {Sky} */
    const sky = { ceilingFt: null, sightM: null, sight: "", known: false };
    const metres = / (\d{4})(?:NDV)?(?= |$)/.exec(body);
    const miles =
      / ([PM]?)(?:(\d{1,2}) )?(?:(\d{1,2})|(\d)\/(\d{1,2}))SM(?= |$)/.exec(
        body,
      );
    if (clear) {
      sky.sightM = 10000;
    } else if (metres) {
      sky.sightM = Number(metres[1]);
      sky.sight = metresText(sky.sightM);
    } else if (miles) {
      const [, than, whole, all, part, of] = miles;
      const sm = all ? Number(all) : Number(whole || 0) + +part / +of;
      sky.sightM = sm * METERS_PER_SM;
      sky.sight =
        (than === "M" ? "under " : "") +
        (all || (whole ? whole + " " : "") + part + "/" + of) +
        NBSP +
        "SM";
    }
    let told = clear || / (?:NSC|NCD|SKC|CLR)(?= |$)/.test(body);
    let hidden = false;
    for (const group of body.split(" ")) {
      const layer = /^(FEW|SCT|BKN|OVC|VV)(\d{3}|\/\/\/)/.exec(group);
      if (layer) {
        told = true;
        if (/^(?:BKN|OVC|VV)/.test(group)) {
          const ft = Number(layer[2]) * 100;
          hidden = hidden || !Number.isFinite(ft);
          if (ft < (sky.ceilingFt === null ? Infinity : sky.ceilingFt)) {
            sky.ceilingFt = ft;
          }
        }
      }
    }
    sky.known = told && !hidden && sky.sightM !== null;
    return sky;
  }

  /**
   * What of sky is below what VFR needs: says, in words, and than, what each is
   * below.
   * @param {Sky} sky
   */
  function belowVfr({ ceilingFt, sightM, sight }) {
    const says = [];
    const than = [];
    if (ceilingFt !== null && ceilingFt < VFR_CEILING_FT) {
      says.push(
        "ceiling " +
          (ceilingFt > 0 ? thousands(ceilingFt) : "under 100") +
          NBSP +
          "ft",
      );
      than.push(thousands(VFR_CEILING_FT) + NBSP + "ft");
    }
    if (sightM !== null && sightM < VFR_VISIBILITY_M) {
      says.push("visibility " + sight);
      than.push(VFR_VISIBILITY_M / 1000 + NBSP + "km");
    }
    return { says, than };
  }

  /**
   * How the alternate name is by metar, null for none near it, beside a
   * destination below what VFR needs.
   * @param {string} name
   * @param {FieldMetar | null} metar
   */
  function alternateSky(name, metar) {
    const sky = metar && countsFor(metar) ? skyOf(metar) : null;
    const { says } = sky ? belowVfr(sky) : { says: [] };
    return (
      "alternate " +
      name +
      ": " +
      (!sky
        ? "no METAR"
        : says.length > 0
          ? says.join(", ")
          : sky.known
            ? "fine"
            : "not known")
    );
  }

  /** Whether the sky of metar counts for its field: see SKY_NEAR_M. */
  function countsFor(/** @type {FieldMetar} */ metar) {
    return metar.own || (metar.m > 0 && metar.m <= SKY_NEAR_M);
  }

  /**
   * What an altimeter at set reads where it should be at qnh, both in hPa, in
   * feet, below 0 for too low, by the standard atmosphere.
   */
  function altimeterError(
    /** @type {number} */ set,
    /** @type {number} */ qnh,
  ) {
    const ft = (/** @type {number} */ hpa) =>
      145366.45 * (1 - Math.pow(hpa / STD_HPA, 0.190284));
    return ft(qnh) - ft(set);
  }

  /**
   * What the page says where the first altimeter is ALTIMETER_OFF_HPA or more
   * off metar's QNH, that of p, a field on the way in, in its unit: e.g.
   * "Altimeter 1015 · EDFE 1021: reads 160 ft low". "" where it isn't, either
   * isn't known, or the altimeter is on STD still high above p, or not below
   * levelFt, the flight level to fly, 0 for none.
   * @param {FieldPlace} p
   * @param {FieldMetar} metar
   * @param {number} levelFt
   */
  function altimeterText(p, metar, levelFt) {
    const set = altimeterHpa(1);
    const inHg = inHgAt(ident(p.fac), p.fac, p.fac);
    const shown = inHg ? metar.inHg : metar.qnh === null ? "" : metar.qnh;
    const qnh = Number(shown) * (inHg ? HPA_PER_INHG : 1);
    if (!(set >= QNH_MIN_HPA && set <= QNH_MAX_HPA && qnh > 0)) {
      return "";
    }
    const up =
      SimVar.GetSimVarValue("PLANE ALTITUDE", "feet") - elevationFt(p.fac);
    const standard = SimVar.GetSimVarValue("PRESSURE ALTITUDE", "feet");
    const high =
      up > ALTIMETER_STD_FT ||
      (levelFt > 0 && standard >= levelFt - LEVEL_APART_FT);
    if (
      Math.abs(set - qnh) < ALTIMETER_OFF_HPA - QNH_TOLERANCE_HPA ||
      (Math.abs(set - STD_HPA) <= QNH_TOLERANCE_HPA && high)
    ) {
      return "";
    }
    const off = altimeterError(set, qnh);
    return (
      "Altimeter " +
      qnhNumber(set, inHg) +
      " · " +
      metar.ident +
      " " +
      shown +
      ": reads " +
      thousands(Math.round(Math.abs(off) / 10) * 10) +
      NBSP +
      "ft " +
      (off < 0 ? "low" : "high")
    );
  }

  /**
   * The flight level, in ft, that the leg flown of d by live, or on a diversion
   * the way to the alternate, is planned at, 0 for none: a leg without an
   * altitude has that of the leg before.
   * @param {RouteDetails | null} d
   * @param {Live} live
   */
  function flightLevelFlown(d, live) {
    if (!d || !logsLive(live, d.route)) {
      return 0;
    }
    const diverts = !!live.alternate && !!live.alternate.to;
    const points = diverts
      ? [alternatePoint(d.route)]
      : d.route.points.slice(1, Number(live.legIndex) + 1).reverse();
    const p = points.find((to) => !!to && to.levelFt > 0);
    return p && p.flightLevel ? p.levelFt : 0;
  }

  /**
   * What metar, the page's, see FieldLooks.metar, warns of in flight, of looks
   * and its route's details d, the most urgent first: near its field, that the
   * altimeter isn't at its QNH, unless at the flight level levelFt, see
   * altimeterText, and, VFR, a ceiling or a visibility below what that needs,
   * with how the alternate is.
   * @param {FieldLooks} looks
   * @param {RouteDetails | null} d
   * @param {NearestMETAR | null} metar
   * @param {number} levelFt
   * @returns {MetarWarning[]}
   */
  function metarWarnings(looks, d, metar, levelFt) {
    const at = Number(metar && metar.at);
    const p = looks.places[at];
    const of = at > 0 && p && !onGround() ? looks.metarOf(p) : null;
    if (!d || !p || !of) {
      return [];
    }
    /** @type {MetarWarning[]} */
    const out = [];
    const altimeter = looks.near().includes(at)
      ? altimeterText(p, of, levelFt)
      : "";
    if (altimeter) {
      out.push({ text: altimeter, more: altimeter });
    }
    const { says, than } =
      d.route.vfr && countsFor(of)
        ? belowVfr(skyOf(of))
        : { says: [], than: [] };
    if (says.length > 0) {
      const said = says.join(", ");
      const other = at === 1 ? alternatePoint(d.route) : null;
      const [, , place] = looks.places;
      out.push({
        text: p.name + ": " + said + (of.own ? "" : " at " + of.ident),
        more:
          sentence(said + ": below " + than.join(" and ") + " for VFR") +
          (other
            ? " " +
              sentence(
                alternateSky(
                  other.code || position(other),
                  place && looks.metarOf(place),
                ),
              )
            : ""),
      });
    }
    return out;
  }

  /** What a METAR warns of, see metarWarnings, as HTML, below it. */
  function metarWarnsHtml(/** @type {NearestMETAR} */ { warns = [] }) {
    return warns
      .map((w) => alertHtml("sdc-warn", keepTogether(escapeHtml(w.more))))
      .join("");
  }

  /**
   * What the weather warns of on the way, for the status line, see Alert: in
   * the air what the METAR of live, the live log, does, see metarWarnings, and
   * there and before the takeoff the crosswind on the runway of f to take next,
   * see FieldsShown.next. null for nothing.
   * @param {FieldsShown | null} f
   * @param {Live | null} live
   * @param {boolean} airborne
   * @returns {Alert | null}
   */
  function weatherAlert(f, live, airborne) {
    const metar = live && live.metar;
    const now = f ? f.now : [];
    const alert = (/** @type {string} */ text, /** @type {number} */ at) => ({
      mark: /** @type {const} */ ("warn"),
      text,
      page: "flight",
      part: now.includes(at) ? "fieldNow" : "metarCard",
      // Before the takeoff what differs from the plan comes first.
      flies: airborne,
    });
    const [warns] = (airborne && metar && metar.warns) || [];
    if (metar && warns) {
      return alert(warns.text, Number(metar.at));
    }
    const at = f ? f.next : null;
    const text = f && at !== null ? crossText(f.rows[at]) : "";
    return at !== null && text && (at === 0) !== airborne
      ? alert(text, at)
      : null;
  }

  /**
   * That the crosswind on the runway taken at row is over the pilot's limit,
   * for the status line, "" where not.
   * @param {FieldRow | null} row
   */
  function crossText(row) {
    const end = row && row.sums.ends[0];
    const over = end && row.over && row.over[end.name];
    return over ? row.name + " runway " + end.name + ": " + over : "";
  }

  /** text with a capital at its start. */
  function capital(/** @type {string} */ text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
