  /**
   * What loading did, read back from the aircraft, see loadedParts:
   * { text, ok }.
   */
  function loadedText(plan) {
    const loaded = loadedParts(plan);
    return {
      text: "Loaded at " + zuluNow() + ": " + loaded.parts.join("; "),
      ok: loaded.ok,
    };
  }

  // A non-breaking space, which the page's lines never break at.
  const NBSP = "\u00a0";

  // The units a number keeps on its line, see keepTogether.
  const UNITS =
    "L|kg|lb|gal|imp|US|h|min|NM|mm|ft|kt|fpm|KIAS|TAS|true|plan|est|left|stations?|tanks?|E|W";

  /**
   * html, the page's, with no break in its text between a number and its
   * unit, e.g. "140 L", "(6 NM", "130° true" or "3° E", nor inside "imp gal"
   * and "US gal", nor between a short name in capitals and its number,
   * e.g. "HDG 128°M" or "TOW 1,038", nor inside openAIP's licence, whose
   * hyphen lines break at else; its tags as they are. For the page
   * only: the same texts go plain to the MFD and the log.
   * @param {string} html
   */
  function keepTogether(html) {
    const unit = new RegExp("(\\d[°%]?) (?=(?:" + UNITS + ")\\b)", "g");
    return html
      .split(/(<[^>]*>)/)
      .map((part, i) =>
        i % 2 === 1
          ? part
          : part
              .replace(unit, "$1" + NBSP)
              .replace(/\b(imp|US) gal\b/g, "$1" + NBSP + "gal")
              .replace(/\b([A-Z][A-Za-z]{1,3}) (?=\d)/g, "$1" + NBSP)
              .replace(
                /CC BY-NC\u00a04\.0/g,
                '<span class="sdc-whole">$&</span>',
              ),
      )
      .join("");
  }

  /**
   * A line of the page, HTML, that something is wrong, after its mark: level
   * "sdc-low", in a red band, where there isn't enough of something, else
   * "sdc-warn", amber, where it is worth a look, see STYLE.
   * @param {Exclude<LowFuel, "">} level
   * @param {string} html
   */
  function alertHtml(level, html) {
    return (
      '<div class="sdc-item sdc-alert ' +
      level +
      '">' +
      markHtml(level === "sdc-low" ? "bad" : "warn") +
      html +
      "</div>"
    );
  }

  /**
   * The mark of how something is, as HTML, see markedHtml, drawn by STYLE, each
   * of a shape of its own, as a colour alone is hard to tell at a distance.
   * @param {string} mark
   */
  function markHtml(mark) {
    return '<span class="sdc-mark' + (mark ? " " + mark : "") + '"></span>';
  }

  /**
   * parts, each HTML, as a list on the page, with " · " between them
   * where they share a line: each part goes to the next line whole,
   * unless wider than a line, and the dot before a line's first part is
   * hidden, so that no line starts or ends with one. Each part is an
   * inline block, sdc-part, the dot before it in its padding, sdc-sep;
   * the list's inner block starts one dot's width left of the list,
   * whose box hides what lies outside it, so that the dot before a
   * line's first part is out of sight, see STYLE. Copied, its text is the
   * parts with " · " between them.
   * "" without parts.
   * @param {string[]} parts
   */
  function listHtml(parts) {
    if (parts.length === 0) {
      return "";
    }
    const items = parts.map(
      (p, i) =>
        '<span class="sdc-part">' +
        (i > 0 ? '<span class="sdc-sep"> · </span>' : "") +
        p +
        "</span>",
    );
    return '<div class="sdc-dots"><div>' + items.join("") + "</div></div>";
  }

  /**
   * The lines of what a cockpit set-up did, see SetupTold, as HTML, each
   * escaped: from the route plugin, by way of SkyDemonConnect.
   * @param {string[]} lines
   */
  function setupHtml(lines) {
    return lines
      .map((l) => '<div class="sdc-dim">' + escapeHtml(l) + "</div>")
      .join("");
  }

  /**
   * What the app's own cockpit set-up did, at, e.g. 14:32Z, for the
   * status line, its parts and what the aircraft didn't take, failed,
   * as SetupTold has them, all of them, not shortened as for the MFD:
   * e.g. "Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, COM DEL/ATIS, fuel
   * and payload"; with again, of a set again, see CockpitSetup.again,
   * e.g. "Cockpit set again 14:40Z (the route changed): ALT FL110",
   * with sim, of the sim's airport data alone, "(changed in the sim)".
   * @param {[string, string][]} parts
   * @param {string[]} failed
   * @param {string} at
   * @param {boolean} [again]
   * @param {boolean} [sim]
   */
  function setupText(parts, failed, at, again, sim) {
    if (again) {
      return setupText(parts, failed, at + againCause(sim)).replace(
        /^Cockpit set(?:-up)?/,
        SET_AGAIN_HEAD,
      );
    }
    const load = (name) => {
      if (name === "PAYLOAD") {
        return "payload";
      }
      return name === "FUEL/PAYLOAD" || name === "LOAD"
        ? "fuel and payload"
        : name;
    };
    const shown = parts.map(([name, value]) =>
      value ? name + " " + value : load(name),
    );
    const notTaken = failed.map(load).join(", ");
    if (shown.length === 0) {
      return (
        "Cockpit set-up " +
        at +
        ": " +
        (notTaken ? "not taken: " + notTaken : "nothing set")
      );
    }
    return (
      "Cockpit set " +
      at +
      ": " +
      shown.join(", ") +
      (notTaken ? "; not taken: " + notTaken : "")
    );
  }

  /**
   * Why a set again set again, as the status line says it, see
   * setupText: sim, of the sim's airport data alone.
   * @param {boolean} [sim]
   */
  function againCause(sim) {
    return sim ? " (changed in the sim)" : " (the route changed)";
  }

  /**
   * What a route plugin's cockpit set-up did, its MFD's line, summary,
   * see setupSummary, as the status line says it, seen at, e.g. 14:32Z:
   * as setupText, but of the parts the MFD's line kept, a set again of
   * the COM radios' alone, its "…" of parts left out besides, of the
   * sim's airport data, unless one of its lines says it changed with the
   * route, e.g. as its rules did.
   * @param {string} summary
   * @param {string} at
   * @param {string[]} [lines]
   */
  function pluginSetupText(summary, at, lines) {
    const load = (text) =>
      text
        .replace(/\b(?:FUEL\/PAYLOAD|LOAD)\b/g, "fuel and payload")
        .replace(/\bPAYLOAD\b/g, "payload");
    const set = "Cockpit set: ";
    const notTaken = "Cockpit set-up not taken: ";
    const again = SET_AGAIN_HEAD;
    if (summary.startsWith(again)) {
      // As simOnly has it, of the summary's names.
      const items = summary
        .slice(again.length)
        .split(/[:;,]/)
        .map((x) => x.replace(/^\s*(?:not taken\s*)?/, ""))
        .filter((x) => x);
      return pluginSetupText(
        summary
          .replace(
            new RegExp("^" + again + "; (?=not taken: )"),
            "Cockpit set-up ",
          )
          .replace(again, "Cockpit set"),
        at +
          againCause(
            items.length > 0 &&
              items.every((x) => /^COM/.test(x) || x === "…") &&
              !(lines || []).some((l) => l.includes(CHANGED_WITH_ROUTE)),
          ),
      ).replace(/^Cockpit set(?:-up)?/, again);
    }
    if (summary.startsWith(set)) {
      return "Cockpit set " + at + ": " + load(summary.slice(set.length));
    }
    if (summary.startsWith(notTaken)) {
      return (
        "Cockpit set-up " +
        at +
        ": not taken: " +
        load(summary.slice(notTaken.length))
      );
    }
    return "Cockpit set-up " + at + ": nothing set";
  }

  /**
   * Whether a route plugin's cockpit set-up, its MFD's line, summary, see
   * setupSummary, and its lines, tells that the aircraft didn't take some
   * of it: of its text, all SkyDemonConnect hands on, its lines too, as
   * the line may be cut short. The app's own set-up tells by its failed,
   * see SetupTold.
   * @param {string} summary
   * @param {string[]} lines
   */
  function pluginSetupWarn(summary, lines) {
    return summary.includes("not taken:") || lines.some(warnsLine);
  }

  /**
   * Whether l, a line of what a cockpit set-up did, tells of something
   * the aircraft didn't take.
   * @param {string} l
   */
  function warnsLine(l) {
    return (
      l.includes(" not taken by this aircraft") ||
      l.startsWith(PARTLY_LOADED) ||
      // Gone back once read again, see CockpitSetup.recheck.
      l.includes(" after it was set, not set again: ") ||
      l.includes(" after it was set, also when set again: ") ||
      // Also with a note after it, see heldNote.
      /: not taken( \(|$)/.test(l)
    );
  }

  /**
   * Whether name is no more than a route's ends, from and to, as shown:
   * of any case, after a leading "SimBrief ", as earlier versions named
   * the files of SimBrief's plans, it is from, a separator, -, –, —, →, >,
   * _ or spaces, with spaces around it or not, and to, e.g. "EDKB-EDFE",
   * as SkyDemonConnect names the routes of an imported plan, or "SimBrief
   * EPZG – EPSC", or a round trip's from alone, e.g. "EDKB".
   * Each end is an ident of letters and digits, at least one a letter:
   * not a point by its position, see legsOf, nor one of digits only,
   * which a name has as a number.
   * @param {string} name
   * @param {string} from
   * @param {string} to
   */
  function namesEnds(name, from, to) {
    const f = from.toUpperCase();
    const t = to.toUpperCase();
    const ident = (/** @type {string} */ e) =>
      /^[A-Z0-9]+$/.test(e) && /[A-Z]/.test(e);
    if (!ident(f) || !ident(t)) {
      return false;
    }
    const text = String(name)
      .toUpperCase()
      .replace(/^SIMBRIEF /, "");
    if (f === t && text === f) {
      return true;
    }
    // The separator, empty where text is shorter than both: no match.
    const between = text.slice(f.length, text.length - t.length);
    return (
      text.startsWith(f) &&
      text.endsWith(t) &&
      /^( *[-–—→>_] *| +)$/.test(between)
    );
  }

  /**
   * What a route is besides its points, in one line, as HTML: which route of
   * its file it is, but where the page has them to pick, picks, the aircraft
   * and the rules. What it is planned with is below that line, see profileHtml.
   * @param {RouteDetails} d
   * @param {boolean} [picks]
   */
  function aboutHtml(d, picks = false) {
    const r = d.route;
    const a = r.aircraft || {};
    const about = [
      picks ? "" : routeOfText(r),
      [a.name, a.registration].filter(Boolean).join(" "),
      r.vfr ? "VFR" : "IFR",
    ].filter(Boolean);
    return listHtml(about.map(escapeHtml));
  }

  /**
   * The mass a route plans to take off with, of SkyDemon's aircraft: its
   * empty weight, the payload and the fuel less the taxi fuel, in kg, and
   * its maximum mass, 0 without: { kg, maxKg }, null where the route has
   * no empty weight, or fuel of no known mass, as in assumed litres or
   * without a density, or plans no payload, or no fuel for an aircraft
   * with tanks: that aboard then is the aircraft's own.
   * @param {ServerRoute} route
   */
  function takeoffMass(route) {
    /** @type {Partial<ServerProfile>} */
    const p = route.profile || {};
    const empty = Number(p.emptyKg);
    const payload = (route.loads || []).filter((x) => !x.fuel);
    const fuel = plannedFuel(route);
    // Tanks of no capacity known may still have unusable fuel.
    const tanks = Number(p.fuelCapacity) > 0 || Number(p.fuelUnusable) > 0;
    if (!(empty > 0) || payload.length === 0 || (fuel === null && tanks)) {
      return null;
    }
    let kg = empty;
    for (const l of payload) {
      kg += Number(l.amount) || 0;
    }
    if (fuel !== null) {
      const perUnit =
        fuelUnitText(route.fuelUnit) === "kg" ? 1 : Number(p.fuelKgPerL);
      if (assumedLitres(route) || !(perUnit > 0)) {
        return null;
      }
      kg += Math.max(fuel - taxiFuel(route), 0) * perUnit;
    }
    const max = Number(p.maxKg);
    return { kg, maxKg: max > 0 ? max : 0 };
  }

  /** By how many kg a mass, see takeoffMass, is over its maximum, whole. */
  function overKg(/** @type {{ kg: number, maxKg: number }} */ mass) {
    return Math.round(mass.kg) - Math.round(mass.maxKg);
  }

  /** How far a mass is from its maximum, over kg over it, below 0 below. */
  function marginText(/** @type {number} */ over) {
    return over === 0
      ? "at maximum"
      : thousands(Math.abs(over)) +
          " kg " +
          (over > 0 ? "above" : "below") +
          " maximum";
  }

  /**
   * The aircraft's mass of now, its fuel and payload with it, and its
   * maximum, from the sim, in whole kg: { kg, maxKg }, maxKg 0 without
   * one; null where the sim says none.
   */
  function totalMass() {
    const kg = (name) =>
      Number(SimVar.GetSimVarValue(name, "pounds")) / POUNDS_PER_KG;
    const total = kg("TOTAL WEIGHT");
    if (!(Number.isFinite(total) && total > 0)) {
      return null;
    }
    const max = kg("MAX GROSS WEIGHT");
    return {
      kg: Math.round(total),
      maxKg: Number.isFinite(max) && max > 0 ? Math.round(max) : 0,
    };
  }

  /**
   * What the aircraft holds, without SkyDemon's plan, as the page shows
   * it while no route counts for the flight, see Sender.countRoute:
   * gallons, its fuel on board, in US gallons, the sim's, NaN without;
   * mass, its mass of now, see totalMass.
   * @typedef {{ gallons: number, mass: { kg: number, maxKg: number } | null }} OwnLoads
   */

  /**
   * What the aircraft holds now, see OwnLoads, its fuel to a tenth of a
   * gallon.
   * @returns {OwnLoads}
   */
  function ownLoads() {
    const gallons = Number(
      SimVar.GetSimVarValue("FUEL TOTAL QUANTITY", "gallons"),
    );
    return {
      gallons:
        Number.isFinite(gallons) && gallons >= 0
          ? Math.round(gallons * 10) / 10
          : NaN,
      mass: totalMass(),
    };
  }

  /**
   * The fuel and payload without SkyDemon's plan, of own, see OwnLoads, as
   * values below their names, see figuresHtml: "Fuel on board", 40.0 gal,
   * and "Weight now", 1,121 kg, of 1,200 kg, in red above that: "" without
   * either.
   * @param {OwnLoads | null} own
   */
  function ownLoadsHtml(own) {
    if (!own) {
      return "";
    }
    /** @type {Figure[]} */
    const figures = [];
    if (Number.isFinite(own.gallons)) {
      figures.push({
        label: "Fuel on board",
        value: tenthText(own.gallons) + " gal",
      });
    }
    const m = own.mass;
    if (m) {
      const text = thousands(m.kg) + " kg";
      const above = m.maxKg > 0 && m.kg > m.maxKg;
      figures.push({
        label: "Weight now",
        value: above ? '<span class="sdc-low">' + text + "</span>" : text,
        note: m.maxKg > 0 ? "of " + thousands(m.maxKg) + " kg" : "",
      });
    }
    return figuresHtml(figures);
  }

  /**
   * The aircraft's mass of now, see totalMass, as HTML, with how far from its
   * maximum, an alert above that: "" without.
   */
  function massHtml(mass) {
    if (!mass) {
      return "";
    }
    const over = mass.maxKg > 0 ? overKg(mass) : 0;
    const text =
      "The aircraft now weighs " +
      thousands(mass.kg) +
      " kg" +
      (mass.maxKg > 0 ? ", " + marginText(over) : "");
    return over > 0 ? alertHtml("sdc-low", text) : text;
  }

  /**
   * A payload's mass as SkyDemon shows it: whole, else to a tenth, with
   * the thousands apart, 1,250 or 82.5; NaN for anything but a number.
   * Fuel is to a tenth always, see shownAmountText.
   */
  function amountText(v) {
    const n = Number(v);
    return Number.isInteger(n) ? thousands(n) : tenthText(n);
  }

  /**
   * A duration in seconds as 1:05, hours and minutes, as in a logbook: of
   * times flown. See timeText for the others.
   */
  function duration(sec) {
    const min = Math.round(sec / 60);
    return Math.floor(min / 60) + ":" + String(min % 60).padStart(2, "0");
  }

  /**
   * A time planned, or to go to a point after the next, in seconds, as
   * whole minutes, "16 min", from an hour on "1 h 05 min", as the web planner
   * has it.
   */
  function timeText(sec) {
    const min = Math.round(sec / 60);
    return min < 60
      ? min + " min"
      : Math.floor(min / 60) +
          " h " +
          String(min % 60).padStart(2, "0") +
          " min";
  }

  /** The time to go to the next point, as timeText, but "9:24 min". */
  function toGoText(sec) {
    const s = Math.round(sec);
    return s < 3600
      ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + " min"
      : timeText(s);
  }

  /** A UTC time of day in seconds as 14:32Z. */
  function zuluText(sec) {
    const min = Math.floor(sec / 60) % (SECONDS_PER_DAY / 60);
    return (
      String(Math.floor(min / 60)).padStart(2, "0") +
      ":" +
      String(min % 60).padStart(2, "0") +
      "Z"
    );
  }

  /**
   * How long it was from one UTC time of day to another, as duration, but
   * between their minutes, as zuluText shows them: in a logbook they add up.
   */
  function spanText(from, to) {
    const sec = (from % 60) + secondsBetween(from, to);
    return duration(sec - (sec % 60));
  }

  /**
   * An amount of route's fuel, in its fuel unit, as a number in the unit
   * it shows fuel in, see shownUnit, to a tenth, as every amount of fuel
   * shown: 30.0 gal, 120.0 L, 86.0 kg.
   * @param {ServerRoute} route
   */
  function shownAmountText(amount, route) {
    return tenthText(shownAmount(amount, route));
  }

  /**
   * An amount of route's fuel, in its fuel unit, as text in the unit it
   * shows fuel in, see shownAmountText, with the notes given: 120.5 L,
   * 30.0 gal.
   * @param {ServerRoute} route
   * @param {string[]} [notes]
   */
  function plannedText(amount, route, notes) {
    return withFuelUnit(
      shownAmountText(amount, route),
      shownUnit(route),
      notes || [],
    );
  }

  /**
   * A fuel burn per hour of route, in its fuel unit, as text in the unit
   * it shows fuel in, by volume with the gallons, see gallonsNote: 30.0
   * L/h (7.9 gal/h), 8.0 gal/h, 25.0 kg/h.
   * @param {ServerRoute} route
   */
  function burnText(burn, route) {
    const unit = shownUnit(route);
    const notes =
      route.fuelUnit === "kg"
        ? []
        : gallonsNote(gallonsOf(burn, "L", 0), unit, "/h");
    return (
      tenthText(shownAmount(burn, route)) +
      " " +
      fuelUnitText(unit) +
      "/h" +
      (notes.length > 0 ? " (" + notes.join(", ") + ")" : "")
    );
  }

  /**
   * The aircraft's performance planned with, as lines of HTML, with what
   * SkyDemon lacks for a climb or a descent to count, see slopeLacks, and,
   * where the page has the trip drawn, what that leaves out: "" without.
   * measured is the line of the cruise measured, below the one planned, see
   * measuredHtml.
   * @param {ServerRoute} route
   * @param {boolean} [drawn]
   * @param {string} [measured]
   */
  function profileHtml(route, drawn = false, measured = "") {
    const p = route.performance;
    if (!p) {
      return "";
    }
    const lines = [];
    const lacks = (kias, ...burns) => {
      const none = slopeLacks(kias, ...burns).join(" and ");
      return none && ", not counted without " + none;
    };

    const level = plannedLevel(route);
    const cruise = cruiseAt(p, level.feet);
    if (cruise && cruise.kt > 0) {
      lines.push(
        "Cruise " +
          escapeHtml(p.cruise || "") +
          ": " +
          Math.round(cruise.kt) +
          (p.trueAirspeed ? " kt TAS" : " KIAS") +
          (cruise.burn > 0 ? ", " + burnText(cruise.burn, route) : "") +
          (level.feet > 0
            ? " at " + levelText(level.feet, level.flightLevel)
            : ""),
      );
    }
    if (measured) {
      lines.push(measured);
    }
    if (p.climbFpm > 0) {
      lines.push(
        "Climb " +
          Math.round(p.climbFpm) +
          " fpm" +
          (p.climbFpmCeiling > 0 && p.ceilingFt > 0
            ? " (" +
              Math.round(p.climbFpmCeiling) +
              " fpm at " +
              thousands(p.ceilingFt) +
              " ft)"
            : "") +
          (p.climbKias > 0 ? " at " + Math.round(p.climbKias) + " KIAS" : "") +
          (p.climbBurn > 0 ? ", " + burnText(p.climbBurn, route) : "") +
          lacks(p.climbKias, p.climbBurn, p.climbBurnCeiling),
      );
    }
    if (p.descentFpm > 0) {
      lines.push(
        "Descent " +
          Math.round(p.descentFpm) +
          " fpm" +
          (p.descentKias > 0
            ? " at " + Math.round(p.descentKias) + " KIAS"
            : "") +
          (p.descentBurn > 0 ? ", " + burnText(p.descentBurn, route) : "") +
          lacks(p.descentKias, p.descentBurn),
      );
    }
    if (drawn && lines.length > 0) {
      lines.push("Drawn in still air, without terrain");
    }

    return lines.map((l) => '<div class="sdc-dim">' + l + "</div>").join("");
  }

  /** Whether names a and b are the same, trimmed, of any case. */
  function sameName(a, b) {
    const norm = (n) => String(n || "").trim();
    return norm(a).toUpperCase() === norm(b).toUpperCase();
  }

  /**
   * A point's name, escaped, as HTML that may break after each "/", e.g.
   * "ZIELONA GORA/<wbr>BABIMOST", where it is wider than its line, see
   * listHtml: Chromium breaks at no "/" by itself, but within a word.
   */
  function nameHtml(name) {
    return escapeHtml(name).split("/").join("/<wbr>");
  }

  /** A cell's second line, as HTML, of html, the smaller one. */
  function below(html) {
    return '<div class="sdc-pos">' + html + "</div>";
  }

  /**
   * A leg's altitude in the log, under a heading in feet: a flight level,
   * e.g. FL55, else feet without their unit, e.g. 4,500.
   */
  function altText(feet, flightLevel) {
    return flightLevel ? levelText(feet, true) : thousands(Math.round(feet));
  }

  /**
   * The elevation of the route's field at ft in the log's column of
   * altitudes, dim, as it is none to fly at; "" where it isn't known.
   */
  function fieldText(/** @type {number} */ ft, /** @type {boolean} */ known) {
    return known ? dimHtml(thousands(ft)) : "";
  }

  /** html, grey: what matters less than the text around it. */
  function dimHtml(/** @type {string} */ html) {
    return '<span class="sdc-dim">' + html + "</span>";
  }

  /** What limit says in words, its altitude and its speed, those it has. */
  function limitWords(/** @type {Limit} */ limit) {
    const { over, under, speed } = limit;
    const words = [];
    const text = (/** @type {LimitLevel} */ { ft, flightLevel }) =>
      levelText(ft, flightLevel);
    if (over && under) {
      words.push(
        isAt(limit)
          ? "At " + text(over)
          : "Between " + text(over) + " and " + text(under),
      );
    } else if (over || under) {
      words.push(
        (over ? "At or above " : "At or below ") +
          text(/** @type {LimitLevel} */ (over || under)),
      );
    }
    if (speed) {
      const kt = speed.kt + " kt";
      words.push(
        speed.kind === "u"
          ? kt + " or less"
          : speed.kind === "o"
            ? kt + " or more"
            : "at " + kt,
      );
    }
    return words;
  }

  /** Whether limit is at one altitude, not above it nor below. */
  function isAt(/** @type {Limit} */ { over, under }) {
    return !!over && !!under && over.ft === under.ft;
  }

  /**
   * The cell of limit in the log's column of altitudes, as a chart has it: a
   * line below an altitude not to be below, one above one not to be above,
   * both for one to be at, and of two the upper first; below them the speed,
   * to be at most unless it says min, or at, as only limitWords tells.
   */
  function limitCell(/** @type {Limit} */ limit) {
    const { over, under, speed } = limit;
    const line = (/** @type {LimitLevel | null} */ level, cls) =>
      level
        ? '<div class="sdc-limit"><span class="' +
          cls +
          '">' +
          altText(level.ft, level.flightLevel) +
          "</span></div>"
        : "";
    return (
      '<td class="sdc-limits" aria-label="' +
      limitWords(limit).join(", ") +
      '">' +
      (isAt(limit)
        ? line(over, "sdc-ceiling sdc-floor")
        : line(under, "sdc-ceiling") + line(over, "sdc-floor")) +
      (speed
        ? below((speed.kind === "o" ? "min " : "") + speed.kt + NBSP + "kt")
        : "") +
      "</td>"
    );
  }

  /**
   * A fuel amount, as HTML, red when below 0, else in the colour of low,
   * where it is too little, see Live.low.
   * @param {string} text
   * @param {number} amount
   * @param {LowFuel} [low]
   */
  function fuelHtml(text, amount, low = "") {
    const cls = amount < 0 ? "sdc-low" : low;
    return cls ? '<span class="' + cls + '">' + text + "</span>" : text;
  }

  /**
   * Which of its file's routes route is, e.g. Route 2 of 3, and whether
   * the pilot picked it, where the file holds several, one for each
   * flight of a plan with several landings: "" for one alone, also from
   * an older SkyDemonConnect, which says neither.
   * @param {ServerRoute} route
   */
  function routeOfText(route) {
    const n = route.routeNumber;
    const of = route.routeCount;
    return Number.isInteger(n) && Number.isInteger(of) && of > 1 && n >= 1
      ? "Route " + n + " of " + of + (route.picked ? ", picked by you" : "")
      : "";
  }

  /**
   * Whether live is a live log of route along its legs: one of the route
   * shown before stays for a tick.
   * @param {Live | null} live
   * @param {ServerRoute} route
   * @returns {live is Live & { legIndex: number }}
   */
  function logsLive(live, route) {
    return !!(live && live.legIndex !== null && live.routeId === route.id);
  }

  /**
   * A fuel unit, see fuelUnitText, as the pilot log's heading shows it:
   * "IG" for imperial gallons, as "imp gal" doesn't fit its column in a
   * window of about 530 px.
   */
  function headUnit(unit) {
    return unit === "IG" ? "IG" : fuelUnitText(unit);
  }

  /**
   * The fuel planned to be left at each point of d's route, its start
   * first, in the unit the route shows fuel in, see shownUnit: what it
   * takes, less the taxi fuel and each leg's; null where not known.
   * @param {RouteDetails} d
   * @returns {(number | null)[]}
   */
  function plannedLeft(d) {
    if (d.left) {
      return d.left;
    }
    const r = d.route;
    const planned = plannedFuel(r);
    let left = planned !== null ? shownAmount(planned - taxiFuel(r), r) : null;
    const out = [left];
    for (const leg of d.legs.legs) {
      left =
        left !== null && leg.fuel !== null
          ? left - shownAmount(leg.fuel, r)
          : null;
      out.push(left);
    }
    return out.map((v) => (v !== null && Number.isFinite(v) ? v : null));
  }

  /**
   * The alternate of d's route, see alternatePoint, null without one: its
   * name, its airport's code, else its position, its level, levelFt, with
   * flightLevel a flight level, how far it is from the destination, nm, and
   * what of the fuel planned is left there, in the unit the route shows fuel
   * in, flown on from the destination in still air, after a climb, see wayOn:
   * null where not known.
   * @param {RouteDetails} d
   */
  function alternateOf(d) {
    const r = d.route;
    const to = alternatePoint(r);
    if (!to) {
      return null;
    }
    const perf = r.performance;
    const { nm } = rhumbLine(r.points[r.points.length - 1], to);
    const way = wayOn(perf, { nm, levelFt: to.levelFt }, d.legs.toFt);
    const cruise = cruiseAt(perf, way.levelFt);
    const tas = trueAirspeed(perf, cruise, way.levelFt);
    const left = plannedLeft(d)[r.points.length - 1];
    const fuel =
      left !== null && tas > 0 && cruise.burn > 0
        ? left - shownAmount(way.fuel + (cruise.burn * way.nm) / tas, r)
        : null;
    const { levelFt, flightLevel } = to;
    return { name: to.code || position(to), levelFt, flightLevel, nm, fuel };
  }

  // The attribute of a row of routeHtml that tells its point, by its
  // number from the start, 0, and that of the row in place of the points
  // passed.
  const POINT_ATTR = "data-point";
  const PASSED_ATTR = "data-passed";
  // The classes of the rows of each part of the flight, see partsOf, which
  // give them its colour.
  /** @type {Record<string, string>} */
  const PART_CLASSES = {
    "": "",
    sid: "sdc-sid",
    star: "sdc-star",
    approach: "sdc-approach",
  };

  /**
   * How many points, from the start on, the pilot log of live shows as one
   * row, see routeHtml: those before the one flown to, but, while they are
   * folded, none from open on, a point whose details show, so that nothing
   * moves under the pilot's finger as it is passed: the view closes it at
   * the next one, see showDetails. 0 for one alone, nor in the log of a
   * route just flown, which has no way ahead.
   * @param {Live & { legIndex: number }} live
   * @param {number | null} open
   * @param {boolean} unfolded
   */
  function pointsPassed(live, open, unfolded) {
    const at = live.legIndex;
    const n = open !== null && !unfolded ? Math.min(at, open) : at;
    return live.at[at] && n > 1 ? n : 0;
  }

  /**
   * The route's pilot log, as HTML, with the live log in flight: a row
   * for each point, with the altitude, track and distance of the leg to
   * it, when the aircraft is over it, and the fuel left there: before
   * the flight after how long, in still air, and as planned, in flight
   * the time there, how long to go and the fuel estimated above the
   * planned, and of each point behind when it was passed, the takeoff at
   * the start. The row of the point flown to is marked. A tap on a row,
   * see POINT_ATTR, opens below it what else the leg has, see
   * pointMoreHtml: open is the point it is of, null for none, and tuned
   * what the last tap on a frequency there did. The fuel in the unit the
   * route shows it in, see shownUnit; the units are in the headings. The
   * points passed, see pointsPassed, are one row, which tells the last,
   * see PASSED_ATTR, to which unfolded, by a tap on it, adds them; null
   * shows them without it, as before the flight and once it is over. They
   * are dimmed only while there is a way ahead: over, the whole log is to
   * read. The headings name a time to go and an estimate only while a row
   * has one: none has either below MIN_LIVE_KT, e.g. taxiing. By the
   * avionics' flight plan, see logOf, it has a line each above the points of
   * the SID, the STAR and the approach, the points' marks, and both totals. So
   * it has with those SimBrief planned, see PlannedWay, dashed.
   * called is the point open by itself, see calledPoint, null for none. On a
   * diversion the alternate has a row of its own below the others, the one
   * marked then, by the way straight there, see StraightTo, and those not
   * passed are dimmed as well. The FIS, see fisParts, comes behind the last
   * one's frequencies while they are open, else below it.
   * @param {RouteDetails} d
   * @param {Live | null} live
   * @param {number | null} [open]
   * @param {Tuned | null} [tuned]
   * @param {boolean | null} [unfolded]
   * @param {CalledPoint | null} [called]
   */
  function routeHtml(
    d,
    live,
    open = null,
    tuned = null,
    unfolded = null,
    called = null,
  ) {
    return new PilotLogTable(d, live, open, tuned, unfolded, called).html();
  }

  /** The table of routeHtml, which tells what each part shows. */
  class PilotLogTable {
    /**
     * @param {RouteDetails} d
     * @param {Live | null} live
     * @param {number | null} open
     * @param {Tuned | null} tuned
     * @param {boolean | null} unfolded
     * @param {CalledPoint | null} called
     */
    constructor(d, live, open, tuned, unfolded, called) {
      const legs = d.legs.legs;
      this.d = d;
      this.live = live;
      this.open = open;
      this.tuned = tuned;
      this.unfolded = unfolded;
      this.called = called;
      this.unit = shownUnit(d.route);
      this.left = plannedLeft(d);
      this.allMagnetic = legs.every((leg) => leg.track.mag);
      this.parts = partsOf(d);
      // flown is live where it is of this route, else null; straight the way
      // to the alternate on a diversion, and alternate what is known of that.
      const flown = logsLive(live, d.route) ? live : null;
      this.flown = flown;
      this.straight = flown && divertsTo(flown);
      this.alternate = this.straight && alternateOf(d);
      // passed are how many points are one row, 0 for none, and ahead,
      // whether there is a way ahead: see pointsPassed.
      const folds = flown !== null && unfolded !== null;
      this.passed = folds ? pointsPassed(flown, open, unfolded) : 0;
      this.ahead = folds && !!flown.at[flown.legIndex];
      // next is the row flown to, null for none.
      this.next = this.alternate
        ? legs.length + 1
        : flown
          ? flown.legIndex
          : null;
      // last is the last row. The alternate's stays while it is called, e.g.
      // once down there.
      this.last = Math.max(
        legs.length + (this.alternate ? 1 : 0),
        called ? called.at : 0,
      );
      // estimated: a row has a fuel estimated.
      this.estimated =
        flown !== null && flown.at.some((a) => !!a && a.fuel !== null);
      // callsHtml has the FIS then.
      const arrives = called !== null && called.of !== "start";
      this.fis = arrives ? [] : fisParts(live && live.fis);
    }

    html() {
      const { d, live, flown, passed } = this;
      const legs = d.legs.legs;
      let rows = this.startRow();
      // After how long the aircraft is over each point, from the takeoff.
      /** @type {number | null} */
      let after = 0;
      legs.forEach((leg, n) => {
        after = after !== null && leg.sec !== null ? after + leg.sec : null;
        rows += procedureRows(d, n + 1, this.unfolded ? 0 : passed);
        rows += this.legRow(n + 1, after);
      });
      if (this.last > legs.length) {
        rows += this.row(
          this.last,
          alternateCells(this.alternate, this.called, live, this.unit),
        );
      }
      return (
        '<table class="sdc-legs">' +
        this.headRow() +
        (flown && passed > 0
          ? passedHtml(
              passed,
              legs[passed - 2].to,
              flown.passed[passed - 1],
              !!this.unfolded,
            )
          : "") +
        rows +
        moreRow(
          "",
          this.isOpen(this.last) ? "" : freqsHtml(this.fis, this.tuned),
        ) +
        '<tr class="sdc-total"><td colspan="6">' +
        totalHtml(d) +
        "</td></tr></table>" +
        creditsHtml(d.route.points, live && live.fis)
      );
    }

    /**
     * When point i was passed, null where it wasn't: of the alternate, when
     * the aircraft landed there.
     * @param {number} i
     */
    passedAt(i) {
      if (i > this.d.legs.legs.length) {
        return this.straight && this.straight.ata;
      }
      return this.flown ? this.flown.passed[i] : null;
    }

    /**
     * Whether point i is behind the aircraft. The destination is of the last
     * leg, which stays the one flown.
     * @param {number} i
     */
    isBehind(i) {
      return (
        this.flown !== null &&
        ((i > 0 && i < this.flown.legIndex) || this.passedAt(i) !== null)
      );
    }

    /** Whether what else there is to point i shows below its row. */
    isOpen(/** @type {number} */ i) {
      const { open, called } = this;
      return i === open || (called !== null && called.open && i === called.at);
    }

    /**
     * The row of point i with cells, and what is open below it: "" for one
     * of those passed that are one row.
     * @param {number} i
     * @param {string} cells
     */
    row(i, cells) {
      const { d, called, tuned } = this;
      if (i < this.passed && !this.unfolded) {
        return "";
      }
      const dimmed =
        this.isBehind(i) || (this.alternate && i <= d.legs.legs.length);
      const cls = [
        PART_CLASSES[this.parts[i]],
        isPlanned(d, i) && PLANNED_CLASS,
        dimmed ? this.ahead && "sdc-passed" : i === this.next && "sdc-active",
      ]
        .filter(Boolean)
        .join(" ");
      const fis = i === this.last ? this.fis : [];
      return (
        '<tr class="sdc-leg' +
        (cls ? " " + cls : "") +
        '" ' +
        POINT_ATTR +
        '="' +
        i +
        '">' +
        cells +
        "</tr>" +
        (this.isOpen(i) ? moreRow(cls, openHtml(d, i, called, tuned, fis)) : "")
      );
    }

    /** The row of the route's start. */
    startRow() {
      const { from, fromName, fromInfo, fromFt, fromKnown } = this.d.legs;
      const takeoff = this.passedAt(0);
      return this.row(
        0,
        pointCell(from, fromName, fromInfo) +
          logCell(fieldText(fromFt, fromKnown), "") +
          "<td></td>".repeat(2) +
          (takeoff !== null
            ? logCell(zuluText(takeoff), "ATD")
            : logCell("", "")) +
          this.fuelCell(0, null),
      );
    }

    /**
     * The row of point i, not the start, which the aircraft is over after
     * that many seconds from the takeoff, null where not known.
     * @param {number} i
     * @param {number | null} after
     */
    legRow(i, after) {
      const { d, flown } = this;
      const { track, nm } = d.legs.legs[i - 1];
      const at = flown && flown.at[i];
      const mark = (d.marks || [])[i] || "";
      // To a point ATC vectors the aircraft to, no one knows the way.
      const vectored = mark === VECTORS_MARK;
      // Under a heading of true tracks, should some be magnetic.
      const mag = !this.allMagnetic && track.mag ? "M" : "";
      return this.row(
        i,
        toCells(d, i, mark) +
          logCell(
            vectored ? "" : String(track.deg).padStart(3, "0") + mag,
            "",
          ) +
          // A short one, e.g. onto a runway's extended centreline, to a
          // tenth.
          logCell(vectored ? "" : nm.toFixed(nm < 0.5 ? 1 : 0), "") +
          this.overCell(i, after) +
          this.fuelCell(
            i,
            flown && at && at.fuel !== null
              ? fuelIn(at.fuel, this.unit, flown.lbsPerGallon)
              : null,
          ),
      );
    }

    /**
     * When the aircraft is over point i, see legRow, or was.
     * @param {number} i
     * @param {number | null} after
     */
    overCell(i, after) {
      const at = this.flown && this.flown.at[i];
      if (at && at.eta !== null) {
        const text = i === this.next ? toGoText : timeText;
        return logCell(zuluText(at.eta), at.ete !== null ? text(at.ete) : "");
      }
      if (this.isBehind(i)) {
        // Not where it didn't come near it.
        const ata = this.passedAt(i);
        return logCell(ata !== null ? zuluText(ata) : "", "");
      }
      // From an hour on "+1 h 05", as the web planner on a phone: the column
      // has no room for more.
      return logCell(
        after !== null
          ? "+" + timeText(after).replace(/( h \d+) min$/, "$1")
          : "",
        "",
      );
    }

    /**
     * The fuel left at point i, est as estimated, null where not, above the
     * planned, which is grey also where it stands alone among estimates.
     * @param {number} i
     * @param {number | null} est
     */
    fuelCell(i, est) {
      const plan = this.left[i];
      const planned = plan !== null ? fuelHtml(tenthText(plan), plan) : "";
      if (est === null || !this.live) {
        return logCell(
          this.estimated && planned ? dimHtml(planned) : planned,
          "",
        );
      }
      const low = i === this.d.legs.legs.length ? this.live.low : "";
      return logCell(
        fuelHtml(tenthText(est), est, low),
        planned && dimHtml(planned),
      );
    }

    /**
     * The headings: two lines to each, as to a cell, each naming the value on
     * its line in the cells below, its unit in parentheses, each line on one,
     * see sdc-heads.
     */
    headRow() {
      const timed =
        this.flown !== null &&
        [this.straight, ...this.flown.at].some(
          (a) => a !== null && a.eta !== null,
        );
      // Its column's width by the class, see STYLE.
      const head = (column, top, bottom) =>
        '<td class="sdc-' +
        column +
        '">' +
        top +
        (bottom ? below(bottom) : "") +
        "</td>";
      return (
        '<tr class="sdc-dim sdc-heads">' +
        head("point", escapeHtml(this.d.route.name), "") +
        // The leg's altitude, to the point, not the one the G1000 crosses
        // the point at, see levelConstraints in the route plugin.
        head("alt", "ft", "") +
        head("trk", "Trk " + (this.allMagnetic ? "°M" : "°T"), "") +
        head("dist", "NM", "") +
        head("over", "Over", timed ? "To go" : "") +
        head(
          "fuel",
          "Fuel (" + headUnit(this.unit) + ")",
          this.estimated ? "Est/plan" : "Plan",
        ) +
        "</tr>"
      );
    }
  }

  /**
   * A cell of the pilot log, of two lines of HTML, bottom "" for one.
   * @param {string} top
   * @param {string} bottom
   */
  function logCell(top, bottom) {
    return "<td>" + top + (bottom ? below(bottom) : "") + "</td>";
  }

  /**
   * The cells of point i of d's route, not its first, with mark, and of the
   * altitude of the leg to it, below which the last has its elevation.
   * @param {RouteDetails} d
   * @param {number} i
   * @param {string} mark
   */
  function toCells(d, i, mark) {
    const { legs, toFt, toKnown } = d.legs;
    const { to, toName, toInfo, levelFt, flightLevel } = legs[i - 1];
    const limit = (d.limits || [])[i];
    const planned = levelFt > 0 ? altText(levelFt, flightLevel) : "";
    const field = i === legs.length ? fieldText(toFt, toKnown) : "";
    const lands = !!planned && !!field;
    return (
      pointCell(to, toName, toInfo, mark, limit, !!planned, lands) +
      (limit && !planned
        ? limitCell(limit)
        : logCell(planned || field, planned && field))
    );
  }

  /**
   * What is open below the row of point i in the pilot log of d, as HTML, see
   * pointMoreHtml: of the alternate, also as the log's last point, what is
   * known of its airport while that is called.
   * @param {RouteDetails} d
   * @param {number} i
   * @param {CalledPoint | null} called
   * @param {Tuned | null} tuned
   * @param {Freq[]} fis
   */
  function openHtml(d, i, called, tuned, fis) {
    if (called && called.of === "alternate" && i === called.at) {
      return infoHtml([], called.info, tuned, fis);
    }
    return i > d.legs.legs.length
      ? infoHtml([], "", tuned, fis)
      : pointMoreHtml(d, i, tuned, fis);
  }

  /**
   * The cells of the alternate's row in the pilot log: to, see alternateOf,
   * flown straight to by live, the live log, null where not, else its name
   * alone, by called. See routeHtml, whose unit is given. Without a fuel
   * planned, as that is by the destination.
   * @param {ReturnType<typeof alternateOf>} to
   * @param {CalledPoint | null} called
   * @param {Live | null} live
   * @param {string} unit
   */
  function alternateCells(to, called, live, unit) {
    const name = to ? to.name : called ? called.name : "";
    const point = pointCell(name, "Alternate", "");
    const straight = divertsTo(live);
    if (!to || !straight || !live || !live.alternate) {
      return point + "<td></td>".repeat(5);
    }
    const { track, began, ata, eta, ete } = straight;
    const { fuel, low } = live.alternate;
    const est = fuel !== null ? fuelIn(fuel, unit, live.lbsPerGallon) : 0;
    const at = ata !== null ? ata : eta;
    return (
      point +
      logCell(to.levelFt > 0 ? altText(to.levelFt, to.flightLevel) : "", "") +
      logCell(String(track.deg).padStart(3, "0"), "") +
      logCell(began.nm.toFixed(0), "") +
      logCell(
        at !== null ? zuluText(at) : "",
        ata === null && ete !== null ? toGoText(ete) : "",
      ) +
      logCell(fuel !== null ? fuelHtml(tenthText(est), est, low) : "", "")
    );
  }

  /**
   * The row of the pilot log for html, what is open below a point's row, of
   * the class cls as that, each "" for none.
   * @param {string} cls
   * @param {string} html
   */
  function moreRow(cls, html) {
    return (
      html &&
      '<tr class="sdc-more' +
        (cls ? " " + cls : "") +
        '"><td colspan="6">' +
        html +
        "</td></tr>"
    );
  }

  /**
   * The rows of the pilot log above point i of d's route: of a SID, a STAR and
   * an approach that begin there, the first two unless all of their points are
   * among the first passed, folded. Of one SimBrief planned that isn't
   * followed there is another line where its points are left out, until the
   * next one is among those.
   * @param {RouteDetails} d
   * @param {number} i
   * @param {number} passed
   */
  function procedureRows({ loaded, approach, legs }, i, passed) {
    const rows = [];
    for (const p of loaded || []) {
      const { kind, name, at, end, planned } = p;
      if (i === at && end >= Math.max(at, passed)) {
        const way = procedureParts(kind, name, loadedWay(p), p.runway);
        rows.push(
          procedureRow(
            kind.toLowerCase(),
            way.concat(planned ? "SimBrief plan" : [], gpsParts(p)),
            planned ? PLANNED_CLASS : "",
          ),
        );
      }
      if (planned === "x" && i === end + 1 && i >= passed) {
        // Its last point there is, but for where the STAR begins.
        const flown = end - (kind === "STAR" ? 1 : 0) >= at;
        rows.push(
          procedureRow("", [
            namedHtml(kind, name),
            "SimBrief plan, not followed" +
              (flown ? " after " + nameHtml(legs.legs[end - 1].to) : ""),
            ...gpsParts(p, true),
          ]),
        );
      }
    }
    if (approach && i === approach.at) {
      rows.push(
        procedureRow("approach", [namedHtml("Approach", approach.name)]),
      );
    }
    return rows.join("");
  }

  /**
   * What the GPS flies to, e.g. "GPS to XX148", as p, SimBrief's, tells it, see
   * proceduresOf, as listHtml's parts: beside a SID planned whether that is
   * loaded, else, elsewhere, why it isn't followed.
   * @param {LoadedProcedure} p
   * @param {boolean} [elsewhere]
   */
  function gpsParts({ planned, gps, from }, elsewhere = false) {
    return gps && elsewhere === (planned === "x")
      ? ["GPS " + (from ? "from " + from + " " : "") + "to " + gps]
      : [];
  }

  // The class of the rows of a SID or a STAR SimBrief planned.
  const PLANNED_CLASS = "sdc-planned";

  /**
   * Whether point i of the pilot log d is of one, see PlannedWay.
   * @param {RouteDetails} d
   * @param {number} i
   */
  function isPlanned({ loaded }, i) {
    return (loaded || []).some((p) => p.planned && i >= p.at && i <= p.end);
  }

  /**
   * The row of the pilot log above the points of part, a SID, a STAR or an
   * approach, see partsOf, "" for none, by its parts, see listHtml, more a
   * class of its own.
   */
  function procedureRow(part, parts, more = "") {
    return (
      '<tr class="sdc-gap"><td colspan="6"></td></tr>' +
      '<tr class="' +
      ["sdc-procedure", PART_CLASSES[part], more].filter(Boolean).join(" ") +
      '"><td colspan="6">' +
      listHtml(parts) +
      "</td></tr>"
    );
  }

  /**
   * A procedure's kind, e.g. Approach, and its name, "" for one the avionics
   * don't name, as HTML.
   */
  function namedHtml(kind, name) {
    return (
      '<span class="sdc-kind">' +
      kind +
      "</span>" +
      (name ? ' <span class="sdc-name">' + escapeHtml(name) + "</span>" : "")
    );
  }

  /**
   * What the page says of a SID or a STAR, by kind, as listHtml's parts, the
   * same of SimBrief's plan and of the avionics: its name, its way, between
   * the points it starts, via, and ends at, to, and its runway, those known.
   * @param {string} kind
   * @param {string} name
   * @param {{ via?: string, to?: string }} way
   * @param {string} [runway]
   */
  function procedureParts(kind, name, { via, to }, runway) {
    // Not broken between the points on a narrow page, but before them.
    const way = [via && "via " + via, to && "to " + to]
      .filter(Boolean)
      .join(" ")
      .replace(/ /g, NBSP);
    return [namedHtml(kind, name) + (way ? " " + escapeHtml(way) : "")].concat(
      runway ? "runway " + escapeHtml(runway) : [],
    );
  }

  /**
   * The way of p, loaded in the avionics, see procedureParts: they tell where
   * a SID ends, and where a STAR begins, by which the pilot picks either.
   * @param {LoadedProcedure} p
   */
  function loadedWay(p) {
    return p.kind === "SID" ? { to: p.fix } : { via: p.fix };
  }

  /**
   * How far the pilot log of d goes, how long and with how much fuel, as
   * SkyDemon planned it; by the avionics' flight plan, see logOf, or with the
   * SID and the STAR SimBrief planned, how far that goes, above that.
   * @param {RouteDetails} d
   */
  function totalHtml(d) {
    const { nm, sec, fuel } = d.planned || d.legs;
    const parts = [
      (d.planned ? "SkyDemon's plan " : "Total ") + nm.toFixed(0) + " NM",
    ];
    if (sec !== null) {
      parts.push(timeText(sec));
    }
    if (fuel !== null) {
      parts.push(plannedText(fuel, d.route));
    }
    return d.planned
      ? longerText(d) + d.legs.nm.toFixed(0) + " NM" + below(listHtml(parts))
      : listHtml(parts);
  }

  /**
   * What makes the way of the pilot log d another than SkyDemon's: the
   * avionics' flight plan, or those of SimBrief's SID and STAR whose own points
   * it has.
   * @param {RouteDetails} d
   */
  function longerText({ loaded }) {
    const planned = (loaded || []).filter((p) => p.planned);
    if (planned.length === 0) {
      return "Avionics' flight plan ";
    }
    // One followed has the route's point there too, as has the STAR always.
    const kinds = planned
      .filter(
        ({ kind, at, end, planned: is }) =>
          end - at >= (kind === "STAR" || is === "p" ? 1 : 0),
      )
      .map(({ kind }) => kind);
    return "With the SimBrief plan's " + kinds.join(" and ") + " ";
  }

  /**
   * The row of the pilot log for the n points passed, the last called
   * name, at at, the sim's UTC, none where the aircraft didn't come near
   * it: as a line to tap, open while they show below it.
   * @param {number} n
   * @param {string} name
   * @param {number | null | undefined} at
   * @param {boolean} open
   */
  function passedHtml(n, name, at, open) {
    return (
      '<tr class="sdc-behind" ' +
      PASSED_ATTR +
      '="' +
      n +
      '"><td colspan="6"><div class="sdc-fold' +
      (open ? " open" : "") +
      '"><div class="sdc-grow">' +
      n +
      ' points passed, <span class="sdc-name">' +
      nameHtml(name) +
      "</span>" +
      (at !== null && at !== undefined ? " " + zuluText(at) : "") +
      '</div><div class="sdc-chevron"></div></div></td></tr>'
    );
  }

  /**
   * The cell of a point in the pilot log, as HTML: its name, and below it
   * full, its name in full, see fullName, unless it is name, and of a VOR
   * or NDB, by info, see facilityInfo, its frequency; then what its mark by
   * the avionics' flight plan says, see MARK_TEXTS. limit is that there: in
   * words before them all where the column of altitudes has the one planned,
   * else in that column, below which they don't run on then, nor far where
   * lands says that the elevation is there, too.
   * @param {string} name
   * @param {string} full
   * @param {string} info
   * @param {string} [mark]
   * @param {Limit} [limit]
   * @param {boolean} [planned]
   * @param {boolean} [lands]
   */
  function pointCell(
    name,
    full,
    info,
    mark = "",
    limit,
    planned = false,
    lands = false,
  ) {
    const parts = limit && planned ? limitWords(limit) : [];
    // Not the ident again, e.g. of the sim's waypoint OBOLA.
    if (full && !sameName(full, name)) {
      parts.push(nameHtml(full));
    }
    if (/^\d+(\.\d+)?( kHz)?$/.test(info)) {
      parts.push(escapeHtml(info));
    }
    if (mark) {
      parts.push(MARK_TEXTS[mark]);
    }
    return (
      '<td class="sdc-to' +
      (limit && !planned ? " sdc-beside" : lands ? " sdc-lands" : "") +
      '">' +
      nameHtml(name) +
      (parts.length > 0 ? below(listHtml(parts)) : "") +
      "</td>"
    );
  }

  // The attribute of a frequency's button on the page, see freqsHtml.
  const TUNE_ATTR = "data-tune";

  /**
   * The frequency of part, one of facilityInfo's, as Tuner.tune takes it:
   * "com 118.755" of "TWR 118.755", "atis 126.105" of "ATIS 126.105", also
   * an AWOS or ASOS, see WEATHER_KINDS, by the kind it is shown as, "nav
   * 115.95" of a VOR's "115.95"; "" where no radio of TAPPED_RADIOS tunes
   * it, e.g. an NDB's, an elevation or an ATIS on a VOR.
   * @param {string} part
   */
  function tunable(part) {
    const [, name, voice, vor] =
      /^(?:([A-Z]+) (\d{3}\.\d{3})|(\d{3}\.\d{2}))$/.exec(part) || [];
    const heard = WEATHER_KINDS.some((k) => k === name);
    const [kind, value] = voice
      ? [heard ? "atis" : "com", voice]
      : ["nav", vor];
    const r = TAPPED_RADIOS[kind];
    const mhz = Number(value);
    return mhz >= r.min && mhz < r.max ? kind + " " + value : "";
  }

  /**
   * A frequency to tap: of, as Tuner.tune takes it, see tunable, its text,
   * escaped, e.g. "TWR 118.755", and whom to call, where the text doesn't
   * say, escaped: told once tuned, and with the mouse on it.
   * @typedef {{ of: string, text: string, name?: string }} Freq
   */

  /**
   * Frequencies to tap, as HTML: parts, as buttons, which the page's one
   * listener takes, see tappedFrequency, and below them what the last tap
   * did, tuned, if on one of them; "" for none.
   * @param {Freq[]} parts
   * @param {Tuned | null} [tuned]
   */
  function freqsHtml(parts, tuned) {
    if (parts.length === 0) {
      return "";
    }
    return (
      '<div class="sdc-buttons sdc-freqs">' +
      parts.map((p) => freqButton(p, tuned)).join("") +
      "</div>" +
      tunedHtml(parts, tuned)
    );
  }

  /**
   * The button of a frequency to tap, as HTML, with the radio that has it, by
   * on of tuned, see radioWith: on its edge, so that it moves nothing. What it
   * is and its number look different, see STYLE.
   * @param {Freq} p
   * @param {Tuned | null} [tuned]
   */
  function freqButton(p, tuned) {
    const at = radioWith(p.of, tuned && tuned.on) || radioTuned(p.of, tuned);
    return (
      '<div class="sdc-button' +
      (at ? (at.active ? " sdc-active-on" : " sdc-standby-on") : "") +
      '" ' +
      TUNE_ATTR +
      '="' +
      p.of +
      (p.name ? '" title="' + p.name : "") +
      '">' +
      p.text.replace(
        /^([A-Z]+) ([\d.]+)$/,
        '<span class="sdc-what">$1</span> <span class="sdc-mhz">$2</span>',
      ) +
      (at
        ? '<span class="sdc-radio">' +
          (at.active ? "ACT " : "STBY ") +
          at.radio +
          "</span>"
        : "") +
      "</div>"
    );
  }

  // What the button of a frequency tapped tells by itself, see freqButton.
  const TUNED_PLAIN = /^(?:COM|NAV)\d standby [\d.]+\u2026?$/;

  /**
   * What the aircraft didn't take of the last tap, tuned, or took otherwise,
   * as HTML, else whom to call there, where that is known: that it took it its
   * button tells. "" if on none of parts.
   * @param {Freq[]} parts
   * @param {Tuned | null} [tuned]
   */
  function tunedHtml(parts, tuned) {
    const tapped = tuned && parts.find((p) => p.of === tuned.of);
    if (!tuned || !tapped) {
      return "";
    }
    if (tuned.warn) {
      return alertHtml("sdc-warn", escapeHtml(tuned.text));
    }
    const said = [
      TUNED_PLAIN.test(tuned.text) ? "" : escapeHtml(tuned.text),
      tapped.name || "",
    ].filter(Boolean);
    return said.length > 0 ? "<div>" + said.join(" \u00b7 ") + "</div>" : "";
  }

  /**
   * The frequency of the button of freqsHtml el is, or is in, as
   * Tuner.tune takes it, "" for none.
   * @param {any} el
   */
  function tappedFrequency(el) {
    return tappedAttribute(el, TUNE_ATTR);
  }

  /**
   * What else the pilot log knows of point i of d's route and the leg to
   * it, as HTML, below its row: its limit in words, see limitWords, the
   * leg's true airspeed, its time and fuel in still air, the point's
   * position, of one without a facility, else its elevation, where its row
   * hasn't got it, and its frequencies, see facilityInfo, those to tap in a
   * row of their own, with what the last tap did, tuned, see freqsHtml, and
   * behind them those of more, e.g. the FIS.
   * @param {RouteDetails} d
   * @param {number} i
   * @param {Tuned | null} [tuned]
   * @param {Freq[]} [more]
   */
  function pointMoreHtml(d, i, tuned, more) {
    const leg = i > 0 ? d.legs.legs[i - 1] : null;
    // Where a planned altitude has its column, the row says it already.
    const limit = leg && !(leg.levelFt > 0) && (d.limits || [])[i];
    const parts = limit ? limitWords(limit) : [];
    if (leg && leg.kt > 0) {
      parts.push("TAS " + Math.round(leg.kt) + " kt");
    }
    if (leg && leg.sec !== null) {
      parts.push("leg " + timeText(leg.sec));
    }
    if (leg && leg.fuel !== null) {
      parts.push(plannedText(leg.fuel, d.route));
    }
    const pos = leg ? leg.toPos : d.legs.fromPos;
    if (pos) {
      parts.push(escapeHtml(pos));
    }
    // An end's row says its elevation already, but where a limit has its place.
    const { legs, fromKnown, toKnown } = d.legs;
    const said = i > 0 ? i === legs.length && toKnown && !limit : fromKnown;
    const info = pointInfo(d, i)
      .split(" · ")
      .filter((part) => !said || !/ ft$/.test(part))
      .join(" · ");
    return infoHtml(parts, pos ? "" : info, tuned, more);
  }

  /** The facilityInfo of point i of d's route, "" for none. */
  function pointInfo(d, i) {
    return (i > 0 ? d.legs.legs[i - 1].toInfo : d.legs.fromInfo) || "";
  }

  /**
   * The frequencies of info, a point's, see facilityInfo, to tap.
   * @param {string} info
   * @returns {Freq[]}
   */
  function freqsOf(info) {
    return info
      .split(" · ")
      .filter(tunable)
      .map((part) => ({ of: tunable(part), text: escapeHtml(part) }));
  }

  /**
   * parts, as HTML, and those of info, a point's, see facilityInfo, e.g.
   * "TWR 118.755 · 189 ft", with more, as pointMoreHtml has them.
   * @param {string[]} parts
   * @param {string} info
   * @param {Tuned | null} [tuned]
   * @param {Freq[]} [more]
   */
  function infoHtml(parts, info, tuned, more = []) {
    const freqs = freqsOf(info);
    const said = parts.concat(
      info
        .split(" · ")
        .filter((part) => part && !tunable(part))
        .map(escapeHtml),
    );
    const known =
      listHtml(said) || (freqs.length > 0 ? "" : "Nothing else known");
    return known + freqsHtml(freqs.concat(more), tuned);
  }

  /**
   * The point of the pilot log open by itself, see calledPoint: Called, with
   * at, its number from the start, the alternate's one more than the last's
   * but where the log ends there, see alternatePoint, and open, as the
   * start's is unless the pilot closed it.
   * @typedef {Called & { at: number, open: boolean }} CalledPoint
   */

  /**
   * The point of d's route whose airport the pilot calls now, by called,
   * see FieldLooks.calling: the start's open, but where the pilot closed
   * that, shut, the others' not, as callsHtml has theirs; null for none, and
   * for one without a frequency to tap.
   * @param {RouteDetails} d
   * @param {Called | null} called
   * @param {string} shut
   * @returns {CalledPoint | null}
   */
  function calledPoint(d, called, shut) {
    if (!called) {
      return null;
    }
    const { of, name } = called;
    const last = d.legs.legs.length;
    const ends = !!d.route.alternate && alternatePoint(d.route) === null;
    const beyond = of === "alternate" && !ends;
    const at = of === "start" ? 0 : beyond ? last + 1 : last;
    const info = of === "alternate" ? called.info : pointInfo(d, at);
    return info.split(" · ").some(tunable)
      ? { of, name, info, at, open: of === "start" && of !== shut }
      : null;
  }

  /**
   * The frequencies of the airport the aircraft arrives at, called, on d's
   * route, and behind them the FIS, fis, above the pilot log, as HTML, with
   * what the last tap did, tuned: "" while it calls the start or none.
   * @param {RouteDetails} d
   * @param {CalledPoint | null} called
   * @param {AreaFis | null | undefined} fis
   * @param {Tuned | null} tuned
   */
  function callsHtml(d, called, fis, tuned) {
    if (!called || called.of === "start") {
      return "";
    }
    const name = called.name || d.legs.legs[d.legs.legs.length - 1].to;
    return (
      '<div class="sdc-label">' +
      escapeHtml(name) +
      "</div>" +
      freqsHtml(freqsOf(called.info).concat(fisParts(fis)), tuned)
    );
  }

  /**
   * Whether the page has the frequency of to tap, see tunable, at a point
   * of the route of d, see pointMoreHtml, at the alternate, called, as fis,
   * see fisParts, or of the approach flown, see approachFreqs, each null for
   * none, or in taxiIn, see TaxiIn.
   * @param {string} of
   * @param {RouteDetails | null} d
   * @param {AreaFis | null | undefined} fis
   * @param {Called | null} [called]
   * @param {ApproachShown | null} [approach]
   * @param {string} [taxiIn]
   */
  function offersFrequency(of, d, fis, called, approach, taxiIn = "") {
    const infos = [taxiIn].concat(
      d ? [d.legs.fromInfo, ...d.legs.legs.map((leg) => leg.toInfo)] : [],
    );
    if (called) {
      infos.push(called.info);
    }
    return (
      of !== "" &&
      ((!!fis && of === "com " + comText(fis.mhz)) ||
        (!!approach && approachFreqs(approach).some((p) => p.of === of)) ||
        infos.some((info) =>
          (info || "").split(" · ").some((part) => tunable(part) === of),
        ))
    );
  }

  // Whose names need no credit: a user waypoint's from SkyDemon, the
  // pilot's own, and the ident of the sim's waypoint, VOR or NDB a point
  // is, of the sim's navigation data.
  const UNCREDITED = new Set(["geonames", "skydemon", "sim"]);

  /**
   * The credits of the names of points shown, as HTML, as openAIP's and
   * GeoNames' data ask where it is shown: GeoNames' for a town's name from
   * it, none for a user waypoint's from SkyDemon nor the sim's fix's,
   * openAIP's for any other name; and openAIP's of the FIS shown, fis, null
   * for none, with its name, which its button has no room for; "" without
   * any. In one line, as nobody reads it twice.
   * @param {any[]} points
   * @param {AreaFis | null} [fis]
   */
  function creditsHtml(points, fis) {
    const named = points.filter((p) => p.name);
    const geoNames = named.some((p) => p.nameFrom === "geonames");
    const openAIP = named.some((p) => !UNCREDITED.has(p.nameFrom));
    const of = (openAIP ? ["Names"] : []).concat(
      fisParts(fis).map((p) => ("FIS " + (p.name || "")).trim()),
    );
    const said = [];
    if (of.length > 0) {
      said.push(
        of.join(", ") + ": &copy; openAIP (www.openaip.net), CC BY-NC 4.0",
      );
    }
    if (geoNames) {
      said.push("Town names: &copy; GeoNames (geonames.org), CC BY 4.0");
    }
    return said.length > 0
      ? '<div class="sdc-hint">' + listHtml(said) + "</div>"
      : "";
  }

  /**
   * What tells metar's station, see NearestMETAR: kind, "SPECI" for a special
   * report, else "METAR", and station, named by its airport, see airportName,
   * with its distance, see nmText, e.g. "Memmingen (EDJA), 14 NM", "EDJA, 14
   * NM" without a name, a field's own without it, e.g. "Memmingen (EDJA)",
   * another's for one with "from it", where known.
   * @param {NearestMETAR} metar
   */
  function metarHead({ ident, name, text, m, of }) {
    const airport = airportName(name, ident);
    return {
      kind: /^\s*SPECI\s/.test(String(text || "")) ? "SPECI" : "METAR",
      station:
        (airport ? airport + " (" + ident + ")" : ident) +
        (of === "" || !(m > 0) ? "" : ", " + nmText(m) + " NM") +
        (of && m > 0 ? " from it" : ""),
    };
  }

  /**
   * metar, the one the pilot needs, see FieldLooks.metar, in a card of its
   * own, as HTML: its station, see metarHead, and below it its text, see
   * metarTextHtml, e.g. "METAR Memmingen (EDJA)", "METAR for EDMK: Memmingen
   * (EDJA), 14 NM from it" and "151150Z 04003KT 9999 FEW040 05/M01 Q1028"; ""
   * without metar. Below it which runway its wind favours, where it has that,
   * see favourRunway, and what it warns of, see metarWarnings.
   * @param {NearestMETAR | null | undefined} metar
   */
  function metarHtml(metar) {
    if (!metar) {
      return "";
    }
    const { kind, station } = metarHead(metar);
    const head =
      kind + (metar.of ? " for " + metar.of + ":" : "") + " " + station;
    return (
      '<div class="sdc-label">' +
      keepTogether(escapeHtml(head)) +
      "</div><div>" +
      metarTextHtml(metar) +
      "</div>" +
      (metar.favours ? favoursHtml(metar.favours) : "") +
      metarWarnsHtml(metar)
    );
  }

  /**
   * The FIS where the aircraft flies, fis, see FlightFis, as freqsHtml takes
   * it, e.g. "FIS 126.950", Muenchen Information; none without one.
   * @param {AreaFis | null | undefined} fis
   * @returns {Freq[]}
   */
  function fisParts(fis) {
    if (!fis) {
      return [];
    }
    const mhz = comText(fis.mhz);
    const name = airportName(fis.name, "");
    return [
      {
        of: "com " + mhz,
        text: "FIS " + mhz,
        name: escapeHtml(name),
      },
    ];
  }

  /**
   * The FIS by itself where no pilot log shows, else see routeHtml, with
   * what the last tap did, tuned, and its credit, as HTML; "" without one.
   * @param {AreaFis | null | undefined} fis
   * @param {Tuned | null} [tuned]
   */
  function fisHtml(fis, tuned) {
    return fis
      ? '<div class="sdc-plain sdc-fis">' +
          freqsHtml(fisParts(fis), tuned) +
          creditsHtml([], fis) +
          "</div>"
      : "";
  }

  /**
   * metar's text, see metarBody, as HTML: as the sim gives it, but its time
   * last, and its wind and its QNH bold, not kept together, see keepTogether:
   * it wraps where a line ends, but not within a group, e.g. behind the minus
   * of "-SHRA", which would read as more rain.
   * @param {NearestMETAR} metar
   */
  function metarTextHtml({ text, ident }) {
    const groups = metarBody(text, ident).split(" ");
    // When it was made comes last: it matters least.
    const made = /^\d{6}Z$/.test(groups[0]) ? groups.splice(0, 1) : [];
    return groups
      .map((group) => {
        const html = escapeHtml(group);
        return METAR_BOLD.test(group)
          ? '<span class="sdc-name">' + html + "</span>"
          : /[-/]/.test(group)
            ? '<span class="sdc-whole">' + html + "</span>"
            : html;
      })
      .concat(made.map(dimHtml))
      .join(" ");
  }

  // The groups of a METAR a pilot looks for first: its wind and its QNH.
  const METAR_BOLD =
    /^(?:(?:\d{3}|VRB)\d{2,3}(?:G\d{2,3})?(?:KT|MPS)|[QA]\d{4})$/;

  /**
   * text, a METAR of the sim's, as the page shows it, see
   * metarHtml: on one line, after its station, ident, which the line's
   * head names, without "METAR" or "SPECI" before it, which the line
   * starts with instead, see metarHtml, nor the "=" at its end;
   * NEAREST_METAR_TEXT characters at most, one longer cut after a word,
   * with " …" after it, within them. A text of another station keeps
   * its own.
   * @param {string} text
   * @param {string} ident
   */
  function metarBody(text, ident) {
    let body = String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(METAR|SPECI) /, "")
      .replace(/ ?=$/, "");
    if (ident && (body === ident || body.startsWith(ident + " "))) {
      body = body.substring(ident.length + 1);
    }
    if (body.length > NEAREST_METAR_TEXT) {
      const cut = body.substring(0, NEAREST_METAR_TEXT - 2);
      const word = cut.lastIndexOf(" ");
      body = (word > 0 ? cut.substring(0, word) : cut) + " …";
    }
    return body;
  }

  // The words of airports' names that stay in capitals, see
  // airportName: those of military fields, e.g. "Edwards AFB" or "RAF
  // Brize Norton". Not every short word without a vowel: "ST", "MT" and
  // "FT" are words.
  const NAME_ACRONYMS = new Set([
    "AAF",
    "AB",
    "AFB",
    "ANG",
    "ANGB",
    "ARB",
    "CFB",
    "JRB",
    "MCAF",
    "MCAS",
    "NAF",
    "NAS",
    "NAWS",
    "RAAF",
    "RAF",
    "RCAF",
    "RNAS",
    "USAF",
  ]);

  /**
   * name, the sim's of the airport of ident, as the page shows it: one in
   * capitals alone, as many of the sim's are, e.g. "MEMMINGEN ALLGAEU",
   * with each word's first letter a capital, the rest small, e.g.
   * "Memmingen Allgaeu", "Frankfurt/Main" or "O'Hare", but the lone "s"
   * after an apostrophe, e.g. "Pilot's", the letters after a digit, e.g.
   * "1st", and NAME_ACRONYMS, e.g. "Edwards AFB"; one with small letters
   * as it is; "" for none, and for the ident again.
   * @param {string} name
   * @param {string} ident
   */
  function airportName(name, ident) {
    const text = String(name || "").trim();
    if (!text || sameText(text, ident)) {
      return "";
    }
    if (text !== text.toUpperCase()) {
      return text;
    }
    // Runs of letters, and of what lies between them, which casing
    // leaves as they are.
    /** @type {string[]} */
    const runs = [];
    let letters = false;
    for (const c of text) {
      const letter = c.toLowerCase() !== c.toUpperCase();
      if (runs.length === 0 || letter !== letters) {
        runs.push("");
        letters = letter;
      }
      runs[runs.length - 1] += c;
    }
    return runs
      .map((run, i) => {
        const before = i > 0 ? runs[i - 1].slice(-1) : "";
        if (/[0-9]/.test(before) || (run === "S" && /['’]/.test(before))) {
          return run.toLowerCase();
        }
        if (NAME_ACRONYMS.has(run)) {
          return run;
        }
        const chars = Array.from(run.toLowerCase());
        return chars[0].toUpperCase() + chars.slice(1).join("");
      })
      .join("");
  }

  const TIME_NAMES = [
    ["engineStart", "Engine start"],
    ["offBlocks", "Off blocks"],
    ["takeoff", "Takeoff"],
    ["landing", "Landing"],
    ["onBlocks", "On blocks"],
    ["engineStop", "Engine stop"],
  ];

  /**
   * The block times known so far, as HTML, see figuresHtml, with the
   * flight and block time, unless alone: "" before any. In groups of
   * three, or two and two, see STYLE: where one line doesn't hold them, no
   * time is left alone on the next.
   * @param {BlockTimes} t
   * @param {boolean} [alone]
   */
  function timesHtml(t, alone = false) {
    /** @type {Figure[]} */
    const figures = [];
    for (const [k, label] of TIME_NAMES) {
      if (t[k] !== null) {
        figures.push({ label, value: zuluText(t[k]) });
      }
    }
    const span = (label, from, to) => {
      if (!alone && from !== null && to !== null) {
        figures.push({ label, value: spanText(from, to) });
      }
    };
    span("Flight time", t.takeoff, t.landing);
    span("Block time", t.offBlocks, t.onBlocks);
    const size = figures.length === 4 ? 2 : 3;
    let html = "";
    for (let i = 0; i < figures.length; i += size) {
      html += figuresHtml(figures.slice(i, i + size), "sdc-times");
    }
    return html ? '<div class="sdc-lines">' + html + "</div>" : "";
  }

  /**
   * Where the fuel and payload go, as HTML, see fuelHeadHtml, with where
   * SkyDemon's aircraft and the sim's differ below, and why the balance isn't
   * known, unchecked, "" for nothing: "" without any.
   * @param {RouteDetails} d
   * @param {string} [unchecked]
   */
  function loadsHtml(d, unchecked) {
    const r = d.route;
    const loads = r.loads || [];
    const plan = d.plan;
    const differences = plan.differences || [];
    if (loads.length === 0 && differences.length === 0) {
      return "";
    }

    const amount = plannedFuel(r);
    let rows = "";
    if (amount !== null) {
      // A volume also as gallons, but in gallons; kg are gallons only by
      // the fuel's weight.
      const notes =
        r.fuelUnit === "kg"
          ? []
          : gallonsNote(gallonsOf(amount, "L", 0), shownUnit(r), "");
      if (assumedLitres(r)) {
        notes.push(ASSUMED_TEXT);
      }
      const planned = plannedText(amount, r, notes);
      rows +=
        "<tr><td>Fuel</td><td>" +
        planned +
        '</td><td class="sdc-dim">' +
        (plan.fuel
          ? "into " +
            plan.fuel.tanks.filter((t) => t.gallons >= TINY_GAL).length +
            " of " +
            plan.fuel.tanks.length +
            (plan.fuel.tanks.length === 1 ? " tank" : " tanks") +
            (plan.fuel.unmatched.length === 0
              ? ""
              : plan.fuel.unnamed
                ? " by total: the sim doesn't name its tanks"
                : " by total: no sim tanks for " +
                  plan.fuel.unmatched.map(escapeHtml).join(", "))
          : "no tanks found") +
        "</td></tr>";
      // At the cruise burn, without what taxiing takes and what is unusable.
      const cruise = cruiseAt(r.performance, plannedLevel(r).feet);
      const taxi = taxiFuel(r);
      const unusable = unusableFuel(r);
      const lasts = enduranceOf(r);
      if (lasts !== null) {
        rows +=
          "<tr><td>Endurance</td><td>" +
          timeText(lasts) +
          '</td><td class="sdc-dim">at ' +
          burnText(cruise.burn, r) +
          (taxi > 0 ? ", after " + plannedText(taxi, r) + " taxi fuel" : "") +
          (unusable > 0
            ? ", without " + plannedText(unusable, r) + " unusable"
            : "") +
          "</td></tr>";
      }
      for (const l of (plan.fuel && plan.fuel.byName) || []) {
        rows += fuelLoadRow(l, plan.fuel, r);
      }
    }
    for (const l of loads.filter((x) => !x.fuel)) {
      const stations = plan.stations.filter((s) => s.from.includes(l.name));
      rows +=
        "<tr><td>" +
        escapeHtml(l.name) +
        "</td><td>" +
        amountText(l.amount) +
        ' kg</td><td class="sdc-dim">' +
        (stations.length > 0
          ? "→ " + stations.map((s) => escapeHtml(s.name)).join(", ")
          : "no such seat") +
        "</td></tr>";
    }
    // What the plan leaves on the aircraft's other stations stays there.
    for (const s of plan.others || []) {
      rows +=
        "<tr><td>" +
        escapeHtml(s.name) +
        "</td><td>" +
        thousands(s.kg) +
        ' kg</td><td class="sdc-dim">the aircraft\'s own, not in the plan:' +
        " kept by Load fuel and payload</td></tr>";
    }

    return (
      (rows !== "" ? '<table class="sdc-loads">' + rows + "</table>" : "") +
      differencesHtml(differences) +
      (unchecked
        ? '<div class="sdc-hint sdc-check">' + escapeHtml(unchecked) + "</div>"
        : "")
    );
  }

  /**
   * A row of loadsHtml of a fuel load that went by name, l of fuel's
   * byName, see fuelByName: its amount, the tanks it went into, and what
   * they didn't hold, see overText, in the unit route shows fuel in.
   * @param {ServerRoute} route
   */
  function fuelLoadRow(l, fuel, route) {
    return (
      "<tr><td>" +
      escapeHtml(l.name) +
      "</td><td>" +
      plannedText(l.amount, route) +
      '</td><td class="sdc-dim">' +
      (l.tanks.length > 0
        ? "→ " + l.tanks.map((t) => escapeHtml(tankName(t))).join(", ")
        : "no such tank") +
      overText(l, fuel) +
      "</td></tr>"
    );
  }

  /**
   * What of a fuel load l of fuel's byName its tanks didn't hold, see
   * fuelByName, as fuelLoadRow says it: "" without; where it went into
   * the other tanks, and what none had room for, which isn't loaded,
   * unless the tanks are full with it of SkyDemon's unusable fuel, see
   * fullTanks, or hold all SkyDemon's as a volume, see fitsTanks.
   */
  function overText(l, fuel) {
    if (!(l.over > FUEL_TOLERANCE_GAL)) {
      return "";
    }
    const amount = (gallons) =>
      fuelText(gallons, fuel.shown, fuel.lbsPerGallon, false);
    const lost = l.over - l.spilled;
    const head = "; " + amount(l.over) + " more than they hold";
    if (!(lost > FUEL_TOLERANCE_GAL)) {
      return head + " into the other tanks";
    }
    let full = "";
    if (fullTanks(fuel)) {
      full = "full, SkyDemon counts the unusable fuel";
    } else if (fitsTanks(fuel)) {
      full = "full, they hold it as a volume by SkyDemon's density";
    }
    if (!(l.spilled > FUEL_TOLERANCE_GAL)) {
      return (
        head + (full ? ": " + full : ", not loaded: no other tank has room")
      );
    }
    return (
      head +
      ", " +
      amount(l.spilled) +
      " into the other tanks, " +
      amount(lost) +
      (full ? " more: " + full : " not loaded: no tank has room")
    );
  }

  /**
   * Where SkyDemon's aircraft and the sim's differ, as HTML, a line each:
   * "" where they agree.
   */
  function differencesHtml(differences) {
    if (differences.length === 0) {
      return "";
    }
    return (
      '<div class="sdc-check"><div class="sdc-dim">' +
      "SkyDemon's aircraft and the sim's differ:</div>" +
      differences.map((t) => alertHtml("sdc-warn", escapeHtml(t))).join("") +
      "</div>"
    );
  }

  // The attribute of a button of fileRoutesHtml that tells its route.
  const ROUTE_ATTR = "data-route";

  /**
   * The row of the routes of a file of several VATSIM's form and SimBrief's
   * page can be filled in with, routes, as HTML: a button for each, e.g. "1
   * EDMK-EDNV", or "Route 2" without a name, its number in ROUTE_ATTR, the one
   * picked, of that number, marked, and below it whether it is the one
   * SkyDemonConnect hands out, used, which a bar at its edge says too, and that
   * the avionics have it, sent, or that it was flown, see isFlown; "" for
   * none.
   * @param {ServerFormRoute[]} routes
   * @param {number} picked
   * @param {number} used
   * @param {boolean} sent
   * @param {ServerFormRoute[]} flown
   */
  function fileRoutesHtml(routes, picked, used, sent, flown) {
    return routes
      .map(
        (r) =>
          '<div class="sdc-button sdc-route' +
          (r.number === picked ? " sdc-picked" : "") +
          (r.number === used ? " sdc-used" : "") +
          '" ' +
          ROUTE_ATTR +
          '="' +
          r.number +
          '"><div class="sdc-name">' +
          escapeHtml(r.name ? r.number + " " + r.name : "Route " + r.number) +
          '</div><div class="sdc-hint">' +
          (r.number !== used
            ? isFlown(r, flown)
              ? "Flown"
              : "Not in use"
            : sent
              ? "In the avionics"
              : "For this flight") +
          "</div></div>",
      )
      .join("");
  }

  // The attribute of a button of flightsHtml that tells its flight, by its
  // number.
  const FLIGHT_ATTR = "data-flight";

  /**
   * The row of the earlier flights, see EarlierFlights, as HTML: a button for
   * each, e.g. "1 EDMS-EDMV", with when it landed, and one for the flight now,
   * by its name once it landed at landing, the one looked at marked, null for
   * the one now; "" without an earlier one.
   * @param {FlightsFlown} flights
   * @param {number | null} landing
   * @param {EarlierFlight | null} back
   */
  function flightsHtml({ earlier, name }, landing, back) {
    if (earlier.length === 0) {
      return "";
    }
    /** @type {(number: number, text: string, hint: string, on: boolean) => string} */
    const button = (number, text, hint, on) =>
      '<div class="sdc-button sdc-route' +
      (on ? " sdc-picked" : "") +
      '" ' +
      FLIGHT_ATTR +
      '="' +
      number +
      '"><div class="sdc-name">' +
      escapeHtml(text) +
      '</div><div class="sdc-hint">' +
      hint +
      "</div></div>";
    /** @type {(at: number | null) => string} */
    const landed = (at) => (at === null ? "Now" : "Landed " + zuluText(at));
    const now = earlier[earlier.length - 1].number + 1;
    return (
      earlier
        .map((f) =>
          button(
            f.number,
            f.number + " " + f.name,
            landed(f.times.landing),
            !!back && back.number === f.number,
          ),
        )
        .join("") +
      button(
        now,
        name ? now + " " + name : "This flight",
        landed(name ? landing : null),
        !back,
      )
    );
  }

  /**
   * The number the attribute attr has of the element el, or of one it is
   * in, e.g. of a button its text is tapped of, at least least, null for
   * none, e.g. between the buttons: see fileRoutesHtml and routeHtml.
   * @param {any} el
   * @param {string} attr
   * @param {number} least
   * @returns {number | null}
   */
  function tappedNumber(el, attr, least) {
    const text = tappedAttribute(el, attr);
    const n = text === "" ? NaN : Number(text);
    return Number.isInteger(n) && n >= least ? n : null;
  }

  /**
   * The attribute name of the nearest of el, an element or a text tapped,
   * and those it is in, that has it, "" for none.
   * @param {any} el
   * @param {string} name
   */
  function tappedAttribute(el, name) {
    for (let at = el; at; at = at.parentNode) {
      const value =
        typeof at.getAttribute === "function" ? at.getAttribute(name) : null;
      if (value) {
        return String(value);
      }
    }
    return "";
  }

  /**
   * What SkyDemonConnect made of the sim's aircraft, r, aircraft.Result's
   * JSON, as HTML, a line each: where the file is, how it gets into
   * SkyDemon, and what to fill in from the handbook, in the colour of a
   * warning, then, dimmed, what came from where; "" for none.
   * @param {AircraftResult | null} r
   */
  function createdHtml(r) {
    if (!r) {
      return "";
    }
    const line = (text, cls) =>
      "<div" +
      (cls ? ' class="' + cls + '"' : "") +
      ">" +
      escapeHtml(text) +
      "</div>";
    const list = (head, items) =>
      Array.isArray(items) && items.length > 0
        ? line(head + ": " + items.join("; ") + ".", "sdc-dim")
        : "";
    const skydemon = r.skydemonFolder
      ? "SkyDemon's Aircraft folder, " + r.skydemonFolder
      : "SkyDemon's Aircraft folder";
    return (
      line("Saved as " + r.file + " in " + r.folder + ".") +
      line(
        "To use it, close SkyDemon on the PC, copy the file into " +
          skydemon +
          ", and open SkyDemon: check and complete it in its aircraft setup" +
          " before you plan with it.",
      ) +
      (Array.isArray(r.handbook) && r.handbook.length > 0
        ? alertHtml(
            "sdc-warn",
            escapeHtml(
              "Fill in from the handbook before you plan with it: " +
                r.handbook.join("; ") +
                ".",
            ),
          )
        : "") +
      list("From the sim", r.fromSim) +
      (r.simBrief
        ? line("Nothing from SimBrief: " + r.simBrief + ".", "sdc-dim")
        : list("From SimBrief", r.fromSimBrief)) +
      list("Cruise measured in your flights", r.measured) +
      list("Defaults", r.defaults)
    );
  }

  /**
   * What an import of a SimBrief plan did, text, as HTML, see
   * SimBriefImporter: its first line after its mark, and each other, what
   * is left to do or to look at, after that of it. A plan that may not be
   * the one wanted, warns, says so first, then, as that is saved all the
   * same, what was saved, after a green tick. "" for no text.
   * @param {string} mark
   * @param {string} text
   */
  function importedHtml(mark, text) {
    const lines = text.split(/\n+/).filter(Boolean);
    const marks = mark === "warn" ? [mark, "ok"] : [mark];
    return lines
      .map((l, i) => markedHtml(i < marks.length ? marks[i] : "busy", l))
      .join("");
  }
