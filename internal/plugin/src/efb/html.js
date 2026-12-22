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
    "L|kg|lb|gal|imp|US|h|min|NM|ft|kt|fpm|KIAS|TAS|true|plan|est|left|stations?|tanks?";

  /**
   * html, the page's, with no break in its text between a number and its
   * unit, e.g. "140 L", "(6 NM" or "130° true", nor inside "imp gal"
   * and "US gal", nor between a short name in capitals and its number,
   * e.g. "HDG 128°M" or "TOW 1,038"; its tags as they are. For the page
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
              .replace(/\b([A-Z][A-Za-z]{1,3}) (?=\d)/g, "$1" + NBSP),
      )
      .join("");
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
      l.startsWith("Fuel and payload only partly loaded") ||
      // Gone back once read again, see CockpitSetup.recheck.
      l.includes(" after it was set, not set again: ") ||
      l.includes(" after it was set, also when set again: ") ||
      // Also with a note after it, see heldNote.
      /: not taken( \(|$)/.test(l)
    );
  }

  /**
   * Whether name is no more than a route's ends, from and to, as shown:
   * of any case, after a leading "SimBrief ", as SkyDemonConnect names
   * an imported SimBrief plan, it is from, a separator, -, –, —, →, >, _
   * or spaces, with spaces around it or not, and to, e.g. "EDKB-EDFE" or
   * "SimBrief EPZG – EPSC", or a round trip's from alone, e.g. "EDKB".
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
   * What a route is besides its points, in one line, as HTML: which route
   * of its file it is, the aircraft and the rules. What it is planned
   * with is below that line, see profileHtml.
   * @param {RouteDetails} d
   */
  function aboutHtml(d) {
    const r = d.route;
    const a = r.aircraft || {};
    const about = [
      routeOfText(r),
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
   * without a density.
   * @param {ServerRoute} route
   */
  function takeoffMass(route) {
    /** @type {Partial<ServerProfile>} */
    const p = route.profile || {};
    const empty = Number(p.emptyKg);
    if (!(empty > 0)) {
      return null;
    }
    const loads = route.loads || [];
    let kg = empty;
    for (const l of loads.filter((x) => !x.fuel)) {
      kg += Number(l.amount) || 0;
    }
    const fuel = plannedFuel(route);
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
   * The line of the fuel and payload without SkyDemon's plan, of own,
   * see OwnLoads, e.g. "The aircraft's own: fuel 40.0 gal · 1,121 /
   * 1,200 kg", the mass in red above its maximum: "" without either.
   * @param {OwnLoads | null} own
   */
  function ownLoadsHtml(own) {
    if (!own) {
      return "";
    }
    const parts = [];
    if (Number.isFinite(own.gallons)) {
      parts.push("fuel " + tenthText(own.gallons) + " gal");
    }
    const m = own.mass;
    if (m) {
      const text =
        thousands(m.kg) +
        (m.maxKg > 0 ? " / " + thousands(m.maxKg) : "") +
        " kg";
      parts.push(
        m.maxKg > 0 && m.kg > m.maxKg
          ? '<span class="sdc-low">' + text + "</span>"
          : text,
      );
    }
    if (parts.length === 0) {
      return "";
    }
    parts[0] = "The aircraft's own: " + parts[0];
    return listHtml(parts);
  }

  /**
   * The aircraft's mass of now, see totalMass, as HTML, in red above its
   * maximum: "" without.
   */
  function massHtml(mass) {
    if (!mass) {
      return "";
    }
    const text =
      "The aircraft now weighs " +
      thousands(mass.kg) +
      (mass.maxKg > 0 ? " of " + thousands(mass.maxKg) : "") +
      " kg";
    return mass.maxKg > 0 && mass.kg > mass.maxKg
      ? '<span class="sdc-low">' + text + "</span>"
      : text;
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

  /** A duration in seconds as 1:05, hours and minutes. */
  function duration(sec) {
    const min = Math.round(sec / 60);
    return Math.floor(min / 60) + ":" + String(min % 60).padStart(2, "0");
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
   * The aircraft's performance planned with, as lines of HTML: "" without.
   * @param {ServerRoute} route
   */
  function profileHtml(route) {
    const p = route.performance;
    if (!p) {
      return "";
    }
    const lines = [];

    const level = plannedLevel(route);
    const cruise = cruiseAt(p, level);
    if (cruise && cruise.kt > 0) {
      lines.push(
        "Cruise " +
          escapeHtml(p.cruise || "") +
          ": " +
          Math.round(cruise.kt) +
          (p.trueAirspeed ? " kt TAS" : " KIAS") +
          (cruise.burn > 0 ? ", " + burnText(cruise.burn, route) : "") +
          (level > 0
            ? " at " + levelText(level, plannedFlightLevel(route))
            : ""),
      );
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
          (p.climbBurn > 0 ? ", " + burnText(p.climbBurn, route) : ""),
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
          (p.descentBurn > 0 ? ", " + burnText(p.descentBurn, route) : ""),
      );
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
   * A word after a fuel amount of the log, e.g. est, small: with a wide
   * one, e.g. 1,234.5, both fit the column.
   */
  function fuelWord(word) {
    return ' <span class="sdc-tag">' + word + "</span>";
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

  // The attribute of a row of routeHtml that tells its point, by its
  // number from the start, 0, and that of the row in place of the points
  // passed.
  const POINT_ATTR = "data-point";
  const PASSED_ATTR = "data-passed";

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
   * shows them without it, as before the flight and once it is over.
   * @param {RouteDetails} d
   * @param {Live | null} live
   * @param {number | null} [open]
   * @param {Tuned | null} [tuned]
   * @param {boolean | null} [unfolded]
   */
  function routeHtml(d, live, open = null, tuned = null, unfolded = null) {
    const r = d.route;
    const flying = logsLive(live, r);
    const unit = shownUnit(r);
    const legs = d.legs.legs;
    const left = plannedLeft(d);
    const allMagnetic = legs.every((leg) => leg.track.mag);
    const cell = (top, bottom) =>
      "<td>" + top + (bottom ? below(bottom) : "") + "</td>";
    const passed =
      flying && unfolded !== null ? pointsPassed(live, open, unfolded) : 0;
    const fuelCell = (i, est) => {
      const plan = left[i];
      const planned =
        plan !== null
          ? fuelHtml(tenthText(plan) + (flying ? fuelWord("plan") : ""), plan)
          : "";
      if (est === null || !live) {
        return cell(planned, "");
      }
      const text = tenthText(est) + fuelWord("est");
      return cell(
        fuelHtml(text, est, i === legs.length ? live.low : ""),
        planned,
      );
    };
    const row = (i, cells) => {
      if (i < passed && !unfolded) {
        return "";
      }
      // The destination is of the last leg, which stays the one flown.
      const at = flying ? live.passed[i] : null;
      const behind =
        flying &&
        ((i > 0 && i < live.legIndex) || (at !== null && at !== undefined));
      const cls = behind
        ? "sdc-passed"
        : flying && i === live.legIndex
          ? "sdc-active"
          : "";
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
        (i === open
          ? '<tr class="sdc-more' +
            (cls ? " " + cls : "") +
            '"><td colspan="6">' +
            pointMoreHtml(d, i, tuned) +
            "</td></tr>"
          : "")
      );
    };

    const takeoff = flying ? live.passed[0] : null;
    let rows = row(
      0,
      pointCell(d.legs.from, d.legs.fromName, d.legs.fromInfo) +
        "<td></td>".repeat(3) +
        (takeoff !== null && takeoff !== undefined
          ? cell(zuluText(takeoff), "ATD")
          : cell("", "")) +
        fuelCell(0, null),
    );
    // After how long the aircraft is over each point, from the takeoff.
    /** @type {number | null} */
    let after = 0;
    legs.forEach((leg, n) => {
      const i = n + 1;
      after = after !== null && leg.sec !== null ? after + leg.sec : null;
      const at = flying ? live.at[i] : null;
      const ata = flying ? live.passed[i] : null;
      let over;
      if (at && at.eta !== null) {
        over = cell(zuluText(at.eta), at.ete !== null ? duration(at.ete) : "");
      } else if (
        flying &&
        (i < live.legIndex || (ata !== null && ata !== undefined))
      ) {
        // Not where it didn't come near it.
        over = cell(ata !== null && ata !== undefined ? zuluText(ata) : "", "");
      } else {
        over = cell(after !== null ? "+" + duration(after) : "", "");
      }
      rows += row(
        i,
        pointCell(leg.to, leg.toName, leg.toInfo) +
          cell(
            leg.levelFt > 0 ? altText(leg.levelFt, leg.flightLevel) : "",
            "",
          ) +
          cell(
            String(leg.track.deg).padStart(3, "0") +
              // Under a heading of true tracks, should some be magnetic.
              (!allMagnetic && leg.track.mag ? "M" : ""),
            "",
          ) +
          // A short one, e.g. onto a runway's extended centreline, to a
          // tenth.
          cell(leg.nm.toFixed(leg.nm < 0.5 ? 1 : 0), "") +
          over +
          fuelCell(
            i,
            live && at && at.fuel !== null
              ? fuelIn(at.fuel, unit, live.lbsPerGallon)
              : null,
          ),
      );
    });

    // Two lines to a heading, as to a cell, each naming the value on its
    // line in the cells below, its unit in parentheses, each line on one,
    // see sdc-heads. Its column's width by the class, see STYLE.
    const head = (column, top, bottom) =>
      '<td class="sdc-' +
      column +
      '">' +
      top +
      (bottom ? below(bottom) : "") +
      "</td>";
    const total = [d.legs.nm.toFixed(0) + " NM"];
    if (d.legs.sec !== null) {
      total.push(duration(d.legs.sec));
    }
    if (d.legs.fuel !== null) {
      total.push(plannedText(d.legs.fuel, r));
    }
    return (
      '<table class="sdc-legs"><tr class="sdc-dim sdc-heads">' +
      head("point", escapeHtml(r.name), "") +
      // The leg's altitude, to the point, not the one the G1000 crosses
      // the point at, see levelConstraints in the route plugin.
      head("alt", "ft", "") +
      head("trk", "Trk " + (allMagnetic ? "°M" : "°T"), "") +
      head("dist", "NM", "") +
      head("over", "Over", flying ? "To go" : "") +
      head(
        "fuel",
        "Fuel (" + headUnit(unit) + ")",
        flying ? "Est/plan" : "Plan",
      ) +
      "</tr>" +
      (flying && passed > 0
        ? passedHtml(
            passed,
            legs[passed - 2].to,
            live.passed[passed - 1],
            !!unfolded,
          )
        : "") +
      rows +
      '<tr class="sdc-total"><td colspan="6">' +
      listHtml(["Total " + total[0]].concat(total.slice(1))) +
      "</td></tr></table>" +
      '<div class="sdc-hint">Tap a point for its leg and frequencies,' +
      " a frequency to tune it</div>" +
      creditsHtml(r.points)
    );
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
   * or NDB, by info, see facilityInfo, its frequency.
   */
  function pointCell(name, full, info) {
    const parts = [];
    // Not the ident again, e.g. of the sim's waypoint OBOLA.
    if (full && !sameName(full, name)) {
      parts.push(nameHtml(full));
    }
    if (/^\d+(\.\d+)?( kHz)?$/.test(info)) {
      parts.push(escapeHtml(info));
    }
    return (
      '<td class="sdc-to">' +
      nameHtml(name) +
      (parts.length > 0 ? below(listHtml(parts)) : "") +
      "</td>"
    );
  }

  // The attribute of a frequency's button on the page, see freqHtml.
  const TUNE_ATTR = "data-tune";

  /**
   * The frequency of part, one of facilityInfo's, as Tuner.tune takes it:
   * "com 118.755" of "TWR 118.755", "nav 115.95" of a VOR's "115.95"; ""
   * where neither COM1 nor NAV1 tunes it, e.g. an NDB's, an elevation or
   * an ATIS on a VOR.
   * @param {string} part
   */
  function tunable(part) {
    const [, voice, vor] =
      /^(?:[A-Z]+ (\d{3}\.\d{3})|(\d{3}\.\d{2}))$/.exec(part) || [];
    const [kind, value] = voice ? ["com", voice] : ["nav", vor];
    const r = TAPPED_RADIOS[kind];
    const mhz = Number(value);
    return mhz >= r.min && mhz < r.max ? kind + " " + value : "";
  }

  /**
   * Frequencies to tap, as HTML: parts, each its frequency, see tunable,
   * and its text, escaped, e.g. "TWR 118.755", as buttons, which the
   * page's one listener takes, see tappedFrequency, and below them what
   * the last tap did, tuned, if on one of them; "" for none.
   * @param {{ of: string, text: string }[]} parts
   * @param {Tuned | null} [tuned]
   */
  function freqsHtml(parts, tuned) {
    if (parts.length === 0) {
      return "";
    }
    return (
      '<div class="sdc-buttons sdc-freqs">' +
      parts
        .map(
          (p) =>
            '<div class="sdc-button" ' +
            TUNE_ATTR +
            '="' +
            p.of +
            '">' +
            p.text +
            "</div>",
        )
        .join("") +
      "</div>" +
      (tuned && parts.some((p) => p.of === tuned.of)
        ? "<div" +
          (tuned.warn ? ' class="sdc-warn"' : "") +
          ">" +
          escapeHtml(tuned.text) +
          "</div>"
        : "")
    );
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
   * it, as HTML, below its row: the leg's true airspeed, its time and
   * fuel in still air, the point's position, of one without a facility,
   * else its elevation and its frequencies, see facilityInfo, those to
   * tap in a row of their own, with what the last tap did, tuned, see
   * freqsHtml.
   * @param {RouteDetails} d
   * @param {number} i
   * @param {Tuned | null} [tuned]
   */
  function pointMoreHtml(d, i, tuned) {
    const leg = i > 0 ? d.legs.legs[i - 1] : null;
    const parts = [];
    if (leg && leg.kt > 0) {
      parts.push("TAS " + Math.round(leg.kt) + " kt");
    }
    if (leg && leg.sec !== null) {
      parts.push("leg " + duration(leg.sec));
    }
    if (leg && leg.fuel !== null) {
      parts.push(plannedText(leg.fuel, d.route));
    }
    const pos = leg ? leg.toPos : d.legs.fromPos;
    const info = leg ? leg.toInfo : d.legs.fromInfo;
    /** @type {{ of: string, text: string }[]} */
    const freqs = [];
    if (pos) {
      parts.push(escapeHtml(pos));
    } else if (info) {
      // Its parts, e.g. "TWR 118.755 · 189 ft", see facilityInfo.
      for (const part of info.split(" · ")) {
        const of = tunable(part);
        if (of) {
          freqs.push({ of, text: escapeHtml(part) });
        } else {
          parts.push(escapeHtml(part));
        }
      }
    }
    return listHtml(parts) + freqsHtml(freqs, tuned) || "Nothing else known";
  }

  /**
   * Whether the page has the frequency of to tap, see tunable, at a point
   * of the route of d, see pointMoreHtml, or as fis, see fisHtml, each
   * null for none.
   * @param {string} of
   * @param {RouteDetails | null} d
   * @param {AreaFis | null | undefined} fis
   */
  function offersFrequency(of, d, fis) {
    const infos = d
      ? [d.legs.fromInfo].concat(d.legs.legs.map((leg) => leg.toInfo))
      : [];
    return (
      of !== "" &&
      ((!!fis && of === "com " + comText(fis.mhz)) ||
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
   * openAIP's for any other name; "" without names.
   */
  function creditsHtml(points) {
    const named = points.filter((p) => p.name);
    const geoNames = named.some((p) => p.nameFrom === "geonames");
    const openAIP = named.some((p) => !UNCREDITED.has(p.nameFrom));
    return (
      (openAIP
        ? '<div class="sdc-hint">Names: &copy; openAIP (www.openaip.net), CC BY-NC 4.0</div>'
        : "") +
      (geoNames
        ? '<div class="sdc-hint">Town names: &copy; GeoNames (geonames.org), CC BY 4.0</div>'
        : "")
    );
  }

  /**
   * metar, the nearest METAR, see SimWeather.nearest, as HTML: its
   * station, named by its airport, see airportName, and its distance, see
   * nmText, and below it its text, see metarBody, e.g. "METAR Memmingen
   * (EDJA), 14 NM" and "151150Z 04003KT 9999 FEW040 05/M01 Q1028", "METAR
   * EDJA, 14 NM" without a name, "SPECI …" for a special report; ""
   * without metar. Its text as the sim gives it, not kept together, see
   * keepTogether: it wraps where a line ends.
   * @param {NearestMETAR | null | undefined} metar
   */
  function metarHtml(metar) {
    if (!metar) {
      return "";
    }
    const name = airportName(metar.name, metar.ident);
    const kind = /^\s*SPECI\s/.test(String(metar.text || ""))
      ? "SPECI"
      : "METAR";
    const head =
      kind +
      " " +
      (name ? name + " (" + metar.ident + ")" : metar.ident) +
      ", " +
      nmText(metar.m) +
      " NM";
    return (
      '<div class="sdc-label">' +
      keepTogether(escapeHtml(head)) +
      "</div><div>" +
      escapeHtml(metarBody(metar.text, metar.ident)) +
      "</div>"
    );
  }

  /**
   * The FIS where the aircraft flies, fis, see FlightFis, as the HTML of
   * its card: openAIP's credit, a button to tap, e.g.
   * "126.950 Muenchen Information", see freqsHtml, and tuned, what the
   * last tap did; "" without one.
   * @param {AreaFis | null | undefined} fis
   * @param {Tuned | null} [tuned]
   */
  function fisHtml(fis, tuned) {
    if (!fis) {
      return "";
    }
    const mhz = comText(fis.mhz);
    const name = airportName(fis.name, "");
    return (
      '<div class="sdc-label">FIS here, &copy; openAIP (www.openaip.net),' +
      " CC BY-NC 4.0</div>" +
      freqsHtml(
        [
          {
            of: "com " + mhz,
            text: mhz + (name ? " " + escapeHtml(name) : ""),
          },
        ],
        tuned,
      )
    );
  }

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
   * flight and block time, unless alone: "" before any.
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
        figures.push({ label, value: duration(secondsBetween(from, to)) });
      }
    };
    span("Flight time", t.takeoff, t.landing);
    span("Block time", t.offBlocks, t.onBlocks);
    return figuresHtml(figures, "sdc-times");
  }

  /**
   * Where the fuel and payload go, as HTML, see fuelHeadHtml, with where
   * SkyDemon's aircraft and the sim's differ below: "" without any.
   * @param {RouteDetails} d
   */
  function loadsHtml(d) {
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
      const cruise = cruiseAt(r.performance, plannedLevel(r));
      const taxi = taxiFuel(r);
      const unusable = unusableFuel(r);
      const lasts = enduranceOf(r);
      if (lasts !== null) {
        rows +=
          "<tr><td>Endurance</td><td>" +
          duration(lasts) +
          ' h</td><td class="sdc-dim">at ' +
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
      differencesHtml(differences)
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
      differences
        .map((t) => '<div class="sdc-warn">' + escapeHtml(t) + "</div>")
        .join("") +
      "</div>"
    );
  }

  // The attribute of a button of fileRoutesHtml that tells its route.
  const ROUTE_ATTR = "data-route";

  /**
   * The row of the routes of a file of several VATSIM's form and
   * SimBrief's page can be filled in with, routes, as HTML: a button for
   * each, e.g. "1 EDMK-EDNV", or "Route 2" without a name, its number in
   * ROUTE_ATTR, the one picked, of that number, marked, and below it
   * whether it is the one SkyDemonConnect hands out, used, and that the
   * avionics have it, sent; "" for none.
   * @param {ServerFormRoute[]} routes
   * @param {number} picked
   * @param {number} used
   * @param {boolean} sent
   */
  function fileRoutesHtml(routes, picked, used, sent) {
    return routes
      .map(
        (r) =>
          '<div class="sdc-button sdc-route' +
          (r.number === picked ? " sdc-picked" : "") +
          '" ' +
          ROUTE_ATTR +
          '="' +
          r.number +
          '"><div class="sdc-name">' +
          escapeHtml(r.name ? r.number + " " + r.name : "Route " + r.number) +
          '</div><div class="sdc-hint">' +
          (r.number !== used
            ? "Not in use"
            : sent
              ? "In the avionics"
              : "For this flight") +
          "</div></div>",
      )
      .join("");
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
   * JSON, as HTML: where the file is, how it gets into SkyDemon, and what
   * came from where, the handbook's part in the colour of a warning; ""
   * for none.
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
        ? line(head + ": " + items.join("; ") + ".")
        : "";
    const skydemon = r.skydemonFolder
      ? "SkyDemon's Aircraft folder, " + r.skydemonFolder
      : "SkyDemon's Aircraft folder";
    return (
      '<div class="sdc-check">' +
      line("Saved as " + r.file + " in " + r.folder + ".") +
      line(
        "To use it, close SkyDemon on the PC, copy the file into " +
          skydemon +
          ", and open SkyDemon: check and complete it in its aircraft setup" +
          " before you plan with it.",
        "sdc-dim",
      ) +
      list("From the sim", r.fromSim) +
      (r.simBrief
        ? line("Nothing from SimBrief: " + r.simBrief + ".", "sdc-dim")
        : list("From SimBrief", r.fromSimBrief)) +
      list("Cruise measured in your flights", r.measured) +
      list("Defaults", r.defaults) +
      (Array.isArray(r.handbook) && r.handbook.length > 0
        ? line(
            "Fill in from the handbook before you plan with it: " +
              r.handbook.join("; ") +
              ".",
            "sdc-warn",
          )
        : "") +
      "</div>"
    );
  }

  const STYLE =
    // Clear of the EFB's bar of the clock above, which lies over the app,
    // with the margin of the page's first part after its style.
    // Its spaces are margins: Coherent GT, the EFB's, leaves out a flex
    // box's gap. Its text FONT_PX, larger in a wider window, which
    // SkyDemonConnectView.measure sets, see fontFor: the rest in em of
    // it, also the columns' least widths. A word wider than its line, e.g.
    // a file's path, wraps within, as the page doesn't scroll sideways.
    ".skydemon-connect { display: flex; flex-direction: column;" +
    " padding: 52px 24px 0; color: white; font-size: 24px;" +
    " overflow-y: auto; height: 100%; box-sizing: border-box;" +
    " word-wrap: break-word; }" +
    // As high as their content, to scroll: Coherent GT shrinks a column's
    // items to its height, below their content, which then lies over the
    // next.
    ".skydemon-connect > * { flex-shrink: 0; }" +
    // No wider than 1400 px, centred, as longer lines read badly.
    ".skydemon-connect .sdc-main { width: 100%; max-width: 1400px;" +
    " margin-left: auto; margin-right: auto; }" +
    // The tabs of the pages, the current one filled: 60 px high of the
    // text's 28, to tap in VR.
    ".skydemon-connect .sdc-nav { display: flex; margin-top: 12px;" +
    " padding: 6px; border-radius: 14px;" +
    " background: rgba(255, 255, 255, 0.08); }" +
    ".skydemon-connect .sdc-tab { flex: 1; padding: 0.4em 0;" +
    " border-radius: 10px; text-align: center; font-weight: bold;" +
    " line-height: 1.35em; color: #c3c9d4; }" +
    ".skydemon-connect .sdc-tab + .sdc-tab { margin-left: 8px; }" +
    ".skydemon-connect .sdc-tab.sdc-on { background: #0078c0;" +
    " color: white; }" +
    // The status line, on every page, to tap: its dot and text, and a step
    // at its end; amber where something is wrong.
    ".skydemon-connect .sdc-status { display: flex; align-items: center;" +
    " min-height: 2.1em; box-sizing: border-box; margin: 10px 0 14px;" +
    " padding: 8px 14px; border-radius: 10px; }" +
    ".skydemon-connect .sdc-status.sdc-bad { background: #4a3c1c; }" +
    ".skydemon-connect .sdc-note { flex: none; margin-left: 16px;" +
    " color: #a0a8b8; font-size: 0.7857em; }" +
    // A page's parts in one column, or, from WIDE_PX on, in two of one
    // width, each as wide as the page's one column at about 530 px, see
    // WIDE_PX. The EFB's app area is of no fixed size: on its tablet 936
    // px wide and about 1370 px high, in portrait, in a window as narrow
    // as about 530 px, or wider.
    // Its parts are spaced below, not above, as any may be hidden: the
    // first shown then starts at the top.
    ".skydemon-connect .sdc-col > *, .skydemon-connect .sdc-steps-card {" +
    " margin-bottom: 20px; }" +
    ".skydemon-connect .sdc-wide .sdc-cols { display: flex;" +
    " align-items: flex-start; }" +
    ".skydemon-connect .sdc-wide .sdc-col { flex: 1; min-width: 17.5em; }" +
    ".skydemon-connect .sdc-wide .sdc-col + .sdc-col {" +
    " margin-left: 24px; }" +
    // The page's end clear of the EFB's buttons, which lie over the app:
    // an element, as an engine may leave a scrolling box's padding out at
    // its end.
    ".skydemon-connect .sdc-end { height: 92px; }" +
    // The sizes of text, of the page's 28 px on the tablet: a card's
    // title 36, a route's name 48, what flying needs most 46, a label 20,
    // a value 32, a hint 22.
    ".skydemon-connect .sdc-head { font-weight: bold; }" +
    ".skydemon-connect .sdc-title { font-size: 1.2857em; line-height: 1.2em;" +
    " font-weight: bold; }" +
    ".skydemon-connect .sdc-big { font-size: 1.7143em; line-height: 1.15em;" +
    " font-weight: bold; }" +
    ".skydemon-connect .sdc-label { color: #a0a8b8; font-size: 0.7143em; }" +
    ".skydemon-connect .sdc-dim { color: #a0a8b8; }" +
    // A short hint where a part says nothing else, smaller: a block of
    // its own lines, also as a line's text, which its line's larger text
    // would space out.
    ".skydemon-connect .sdc-hint { display: block; color: #a0a8b8;" +
    " font-size: 0.7857em; }" +
    ".skydemon-connect .sdc-name { font-weight: bold; }" +
    // Values, each below its name, with a note below, see figuresHtml:
    // spaced to the right and below, also as they wrap, the box as much
    // wider, and less below it.
    ".skydemon-connect .sdc-figures { display: flex; flex-wrap: wrap;" +
    " margin-right: -40px; margin-bottom: -16px; }" +
    ".skydemon-connect .sdc-label + .sdc-figures { margin-top: 14px; }" +
    ".skydemon-connect .sdc-figure { margin: 0 40px 16px 0; }" +
    ".skydemon-connect .sdc-value { font-size: 1.1429em; font-weight: bold; }" +
    // Those of the set-up in a grid of three; the live ones in pairs, see
    // pairsHtml, two beside each other or, in a narrow column, one above
    // the other, so that each value fits on its line: as large as the
    // text.
    ".skydemon-connect .sdc-three, .skydemon-connect .sdc-two {" +
    " margin-right: 0; }" +
    ".skydemon-connect .sdc-pairs { display: flex; flex-wrap: wrap;" +
    " margin-bottom: -16px; }" +
    ".skydemon-connect .sdc-pairs > .sdc-two { flex: 1 1 13em;" +
    " margin-bottom: 0; }" +
    ".skydemon-connect .sdc-three .sdc-figure { width: 33.33%;" +
    " box-sizing: border-box; margin-right: 0; padding-right: 12px; }" +
    ".skydemon-connect .sdc-two .sdc-figure { width: 50%;" +
    " box-sizing: border-box; margin-right: 0; padding-right: 8px; }" +
    ".skydemon-connect .sdc-two .sdc-value { white-space: nowrap; }" +
    ".skydemon-connect .sdc-three .sdc-value," +
    " .skydemon-connect .sdc-two .sdc-value { font-size: 1em; }" +
    ".skydemon-connect .sdc-times .sdc-value { font-size: 0.8571em;" +
    " font-weight: normal; }" +
    // Not set yet: what will be.
    ".skydemon-connect .sdc-coming .sdc-value { color: #a0a8b8; }" +
    // A list of parts with " · " between them, see listHtml: the dot,
    // in a box of 1 em, wider than " · " in most fonts, e.g. 0.85 em in
    // Inter, before each part but the first, in its padding, and
    // the list's inner block as much wider to the left, which hides the
    // dot before a line's first part. A part wider than a line wraps
    // within, also inside a word.
    ".skydemon-connect .sdc-dots { overflow: hidden; }" +
    ".skydemon-connect .sdc-dots > div { margin-left: -1em; }" +
    ".skydemon-connect .sdc-part { display: inline-block; max-width: 100%;" +
    " box-sizing: border-box; padding-left: 1em; vertical-align: top;" +
    " word-wrap: break-word; }" +
    ".skydemon-connect .sdc-sep { display: inline-block; width: 1em;" +
    " margin-left: -1em; text-align: center; white-space: pre; }" +
    // A card, its blocks 16 px apart, each spaced below, also the last,
    // which the card's padding there is less by; a heading closer to what
    // belongs to it.
    ".skydemon-connect .sdc-card { padding: 20px 24px 4px;" +
    " border-radius: 12px; background: rgba(255, 255, 255, 0.08); }" +
    ".skydemon-connect .sdc-card > * { margin-bottom: 16px; }" +
    ".skydemon-connect .sdc-card > .sdc-head { margin-bottom: 8px; }" +
    ".skydemon-connect .sdc-card > .sdc-figures { margin-bottom: 0; }" +
    // What stands beside the cards, without one, in line with their text.
    ".skydemon-connect .sdc-plain { padding: 0 24px; }" +
    // A line to tap, its triangle at its end, which points down while
    // what the line holds shows below it: drawn by borders, as the EFB's
    // font may lack one. Taps, not hovers: the EFB is also touched in VR.
    // The triangle beside the line's first line, also where it wraps: at
    // the middle of its capitals, as sdc-item's dot, its 18 px, or 12 px
    // open, centred there. With a padding, so that one line alone is 60
    // px high to tap on the tablet, which the margins take back.
    ".skydemon-connect .sdc-fold { display: flex; align-items: flex-start;" +
    " padding: 13px 0; }" +
    ".skydemon-connect .sdc-card > .sdc-fold { margin: -13px 0 3px; }" +
    ".skydemon-connect .sdc-fold > * + * { margin-left: 16px; }" +
    ".skydemon-connect .sdc-chevron { flex: none; width: 0; height: 0;" +
    " position: relative; top: 0.6em; margin-top: -9px;" +
    " border-top: 9px solid transparent; border-bottom: 9px solid transparent;" +
    " border-left: 12px solid #a0a8b8; }" +
    ".skydemon-connect .sdc-fold.open .sdc-chevron { margin-top: -6px;" +
    " border-left: 9px solid transparent; border-right: 9px solid transparent;" +
    " border-top: 12px solid #a0a8b8; border-bottom: 0; }" +
    ".skydemon-connect .sdc-status .sdc-chevron { top: 0; margin-top: 0;" +
    " margin-left: 16px; }" +
    ".skydemon-connect .sdc-grow { flex: 1; min-width: 0; }" +
    // A line after its dot, see markedHtml: drawn, as the EFB's font may
    // lack a check mark, its text right of it, so that its lines wrap
    // below its text: the dot placed in its padding, at the middle of its
    // first line's capitals.
    ".skydemon-connect .sdc-item { position: relative; padding-left: 28px; }" +
    ".skydemon-connect .sdc-mark { position: absolute; left: 0;" +
    " top: 0.6em; margin-top: -7px; width: 14px; height: 14px;" +
    " border-radius: 50%; background: #808898; }" +
    ".skydemon-connect .sdc-mark.ok { background: #30c060; }" +
    ".skydemon-connect .sdc-mark.warn { background: #ffc040; }" +
    ".skydemon-connect .sdc-mark.busy { background: #3aa0e0; }" +
    ".skydemon-connect .sdc-list > * + * { margin-top: 8px; }" +
    // The steps to a set cockpit, see stepsHtml: rings on a line, green
    // with a tick, drawn by two borders, where done, blue at the one to
    // do now.
    ".skydemon-connect .sdc-steps { display: flex; }" +
    ".skydemon-connect .sdc-step { flex: 1; min-width: 0;" +
    " text-align: center; }" +
    ".skydemon-connect .sdc-rings { display: flex; align-items: center; }" +
    ".skydemon-connect .sdc-line { flex: 1; height: 4px;" +
    " background: #5b6474; }" +
    ".skydemon-connect .sdc-line.sdc-done { background: #30c060; }" +
    ".skydemon-connect .sdc-line.sdc-none { background: none; }" +
    ".skydemon-connect .sdc-ring { flex: none; width: 52px; height: 52px;" +
    " box-sizing: border-box; border: 4px solid #5b6474;" +
    " border-radius: 50%; }" +
    ".skydemon-connect .sdc-step.sdc-done .sdc-ring {" +
    " border-color: #30c060; background: #30c060; }" +
    ".skydemon-connect .sdc-step.sdc-now .sdc-ring {" +
    " border-color: #3aa0e0; background: #1f4159; }" +
    ".skydemon-connect .sdc-tick { width: 10px; height: 20px;" +
    " margin: 7px 0 0 15px; border: solid #10301c; border-width: 0 5px 5px 0;" +
    " transform: rotate(45deg); }" +
    ".skydemon-connect .sdc-step .sdc-label { margin-top: 10px;" +
    " font-size: 0.7857em; }" +
    ".skydemon-connect .sdc-step.sdc-done .sdc-label { color: #c3c9d4; }" +
    ".skydemon-connect .sdc-step.sdc-now .sdc-label { color: white;" +
    " font-weight: bold; }" +
    ".skydemon-connect .sdc-seconds { display: flex; }" +
    ".skydemon-connect .sdc-second { flex: 1; height: 14px;" +
    " border-radius: 7px; background: #4a505c; }" +
    ".skydemon-connect .sdc-second + .sdc-second { margin-left: 8px; }" +
    ".skydemon-connect .sdc-second.sdc-on { background: #3aa0e0; }" +
    // Buttons, spaced below and to the right, also when they wrap, the row
    // as much wider: outlined, a little lighter than their card, but for
    // the one the page needs, sdc-needed, which is filled. A button too
    // wide for its row wraps its text, never sticking out.
    ".skydemon-connect .sdc-buttons { display: flex; flex-wrap: wrap;" +
    " margin-right: -12px; }" +
    ".skydemon-connect .sdc-card > .sdc-buttons { margin-bottom: 4px; }" +
    ".skydemon-connect .sdc-button { flex: 1 1 auto; max-width: 100%;" +
    " box-sizing: border-box; margin: 0 12px 12px 0; padding: 10px 20px;" +
    " border: 2px solid #8b95a6; border-radius: 10px;" +
    " background: rgba(255, 255, 255, 0.1); text-align: center; }" +
    // One beside a card's head, see SkyDemonConnectView.split, or below it,
    // as wide as the card, where the head would be less than 10 em wide:
    // the head takes nearly all of the room left.
    ".skydemon-connect .sdc-split { display: flex; flex-wrap: wrap;" +
    " align-items: center; margin-right: -16px; }" +
    ".skydemon-connect .sdc-split > * { margin-right: 16px; }" +
    ".skydemon-connect .sdc-split > .sdc-grow { flex: 1000 1 10em; }" +
    ".skydemon-connect .sdc-split > .sdc-aside { flex: 1 0 auto; }" +
    ".skydemon-connect .sdc-aside .sdc-button { margin: 6px 0; }" +
    ".skydemon-connect .sdc-button.sdc-needed { background: #0078c0;" +
    " border-color: #0078c0; }" +
    // The routes of a file of several, see fileRoutesHtml, the one picked
    // filled, not as a button that does something.
    ".skydemon-connect .sdc-button.sdc-route { text-align: left;" +
    " background: none; }" +
    ".skydemon-connect .sdc-button.sdc-route.sdc-picked {" +
    " border-color: #3aa0e0; background: #1f4159; }" +
    // A switch, see switchHtml: a knob on its track, at the right and
    // blue while on.
    ".skydemon-connect .sdc-switch { display: flex; align-items: center;" +
    " padding: 8px 0; }" +
    ".skydemon-connect .sdc-word { flex: none; margin: 0 16px; }" +
    ".skydemon-connect .sdc-track { flex: none; width: 76px; height: 42px;" +
    " box-sizing: border-box; padding: 3px; border-radius: 21px;" +
    " border: 2px solid #8b95a6; background: #5b6474; }" +
    ".skydemon-connect .sdc-track.sdc-on { padding-left: 37px;" +
    " background: #0078c0; }" +
    ".skydemon-connect .sdc-knob { width: 32px; height: 32px;" +
    " border-radius: 50%; background: white; }" +
    // The next point, see nextHtml, magenta as the leg flown on a map,
    // the leg's altitude at the end of its line.
    ".skydemon-connect .sdc-next { display: flex; align-items: baseline; }" +
    ".skydemon-connect .sdc-next .sdc-to { font-size: 1.6429em;" +
    " line-height: 1.1em; color: #f58cf5; }" +
    ".skydemon-connect .sdc-next .sdc-huge { flex: none; margin-left: 16px;" +
    " line-height: 1.1em; }" +
    ".skydemon-connect .sdc-row { display: flex; flex-wrap: wrap;" +
    " justify-content: space-between; }" +
    ".skydemon-connect .sdc-huge { font-size: 1.6429em; line-height: 1.2em;" +
    " font-weight: bold; white-space: nowrap; }" +
    // In two columns its three fit one line only smaller.
    ".skydemon-connect .sdc-wide .sdc-huge { font-size: 1.375em; }" +
    ".skydemon-connect .sdc-huge span { font-size: 0.5em;" +
    " font-weight: normal; }" +
    ".skydemon-connect .sdc-last { padding-top: 14px;" +
    " border-top: 1px solid #4a505c; }" +
    // The block times below what the landing's card sums up.
    ".skydemon-connect .sdc-rule { border-top: 1px solid #4a505c; }" +
    ".skydemon-connect table { border-collapse: collapse; }" +
    ".skydemon-connect td { padding: 4px 24px 4px 0; }" +
    // 6 columns, as wide as the page, fixed: they fit a column of about
    // 530 px, as the EFB's window may be, which can't scroll sideways,
    // each as wide as its heading's lines, which don't wrap. The points'
    // names may, also within a word.
    ".skydemon-connect .sdc-legs { font-size: 0.7857em; width: 100%;" +
    " table-layout: fixed; }" +
    ".skydemon-connect .sdc-legs td { padding: 8px 6px 8px 0;" +
    " white-space: nowrap; vertical-align: top; text-align: right; }" +
    ".skydemon-connect .sdc-legs .sdc-heads td { padding: 4px 6px 6px 0;" +
    " font-size: 0.9091em; }" +
    // A row to tap, as high as a finger needs, its left edge for the bar
    // of the one flown.
    ".skydemon-connect .sdc-legs .sdc-leg td { height: 2em; }" +
    ".skydemon-connect .sdc-legs td:first-child { text-align: left;" +
    " white-space: normal; word-wrap: break-word; padding-left: 8px;" +
    " border-left: 5px solid transparent; }" +
    // As wide as its cell, as Coherent GT makes a block in a cell as wide
    // as its text: else the line below sits left in a cell aligned right.
    // Aligned right in such a cell by itself too, should Coherent GT not
    // pass the cell's alignment on to it.
    ".skydemon-connect .sdc-legs .sdc-pos { width: 100%; }" +
    ".skydemon-connect .sdc-legs td:not(:first-child) .sdc-pos {" +
    " text-align: right; }" +
    ".skydemon-connect .sdc-point { width: 30%; }" +
    ".skydemon-connect .sdc-alt { width: 13%; }" +
    ".skydemon-connect .sdc-trk { width: 12%; }" +
    ".skydemon-connect .sdc-dist { width: 8%; }" +
    ".skydemon-connect .sdc-over { width: 15%; }" +
    ".skydemon-connect .sdc-fuel { width: 22%; }" +
    ".skydemon-connect .sdc-tag { font-weight: normal; font-size: 0.8em; }" +
    ".skydemon-connect .sdc-to { font-weight: bold; }" +
    // The second line of a cell of the pilot log.
    ".skydemon-connect .sdc-pos { font-weight: normal; font-size: 0.8889em; }" +
    // What a tap opens belongs to the row above it.
    ".skydemon-connect .sdc-legs .sdc-more td { padding-top: 0;" +
    " font-size: 0.8889em; }" +
    // Frequencies to tap, see freqsHtml: as buttons no wider than their
    // text, in the pilot log's smaller text 60 px high on the tablet, 50
    // px in a window of about 530.
    ".skydemon-connect .sdc-freqs .sdc-button { flex: 0 1 auto;" +
    " color: white; }" +
    ".skydemon-connect .sdc-more .sdc-freqs { margin-top: 10px;" +
    " white-space: normal; }" +
    ".skydemon-connect .sdc-more .sdc-button { padding: 0.55em 1em;" +
    " font-size: 1.25em; }" +
    ".skydemon-connect .sdc-legs .sdc-total td { padding-top: 10px;" +
    " border-top: 1px solid #a0a8b8; }" +
    ".skydemon-connect .sdc-passed { color: #99a1b0; }" +
    // The row of the points passed: a line to tap, 60 px high too.
    ".skydemon-connect .sdc-legs .sdc-behind td { padding: 0 6px 0 8px;" +
    " color: #a0a8b8; }" +
    ".skydemon-connect .sdc-behind .sdc-fold { padding: 17px 0; }" +
    ".skydemon-connect .sdc-active { background: #3b2f42; }" +
    ".skydemon-connect .sdc-legs .sdc-active td:first-child {" +
    " border-left-color: #f58cf5; }" +
    ".skydemon-connect .sdc-legs ~ .sdc-hint { margin: 8px 0 0 13px; }" +
    ".skydemon-connect .sdc-low { color: #ff6060; }" +
    // The fuel and payload's cells from their top, where a name or a note
    // wraps.
    ".skydemon-connect .sdc-loads { font-size: 0.8571em; }" +
    ".skydemon-connect .sdc-loads td { padding-right: 12px;" +
    " vertical-align: top; }" +
    // Below the table of the fuel and payload, in the page's flow.
    ".skydemon-connect .sdc-check { margin-top: 12px; }" +
    ".skydemon-connect .sdc-warn { color: #ffc040; }";
