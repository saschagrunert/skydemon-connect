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
    "L|kg|lb|gal|imp|US|h|min|NM|ft|kt|fpm|KIAS|TAS|true|rem|left|stations?|tanks?";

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
   * line's first part is out of sight, see STYLE. Copied, its text is the parts with " · " between them.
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
    return (
      summary.includes("not taken:") ||
      lines.some(
        (l) =>
          l.includes(" not taken by this aircraft") ||
          l.startsWith("Fuel and payload only partly loaded") ||
          // Gone back once read again, see CockpitSetup.recheck.
          l.includes(" after it was set, not set again: ") ||
          l.includes(" after it was set, also when set again: ") ||
          // Also with a note after it, see heldNote.
          /: not taken( \(|$)/.test(l),
      )
    );
  }

  /**
   * The status line, as HTML: what happened to the route in the
   * avionics, status, and what the cockpit set-up did, setup, "" for
   * nothing, each on its own line, after a dot, its text wrapped below
   * its text, see sdc-item, green where it went, sent, or the set-up
   * set all it set, amber where the aircraft didn't take some of it,
   * warn, and grey else, also where setup is what it does, waiting, e.g.
   * that it waits for the avionics' power.
   * @param {string} status
   * @param {boolean} sent
   * @param {string} setup
   * @param {boolean} warn
   * @param {boolean} [waiting]
   */
  function statusHtml(status, sent, setup, warn, waiting) {
    const part = (mark, text) =>
      '<div class="sdc-item"><span class="sdc-mark' +
      (mark ? " " + mark : "") +
      '"></span>' +
      escapeHtml(text) +
      "</div>";
    const parts = [];
    if (status) {
      parts.push(part(sent ? "ok" : "", status));
    }
    if (setup) {
      parts.push(
        part(
          waiting
            ? ""
            : warn
              ? "warn"
              : setup.endsWith("nothing set")
                ? ""
                : "ok",
          setup,
        ),
      );
    }
    return parts.join("");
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
   * The route in one line, as HTML: its name, its first and last point
   * unless the name names them, see namesEnds, its level and the fuel
   * planned, those it has.
   * @param {RouteDetails} d
   */
  function routeSummaryHtml(d) {
    const r = d.route;
    const legs = d.legs.legs;
    const from = d.legs.from;
    const to = legs.length > 0 ? legs[legs.length - 1].to : from;
    const parts = ['<span class="sdc-name">' + escapeHtml(r.name) + "</span>"];
    if (!namesEnds(r.name, from, to)) {
      parts.push(escapeHtml(from) + " → " + escapeHtml(to));
    }
    const level = plannedLevel(r);
    if (level > 0) {
      parts.push(levelText(level, plannedFlightLevel(r)));
    }
    const fuel = plannedFuel(r);
    if (fuel !== null) {
      parts.push("fuel " + plannedText(fuel, r));
    }
    return listHtml(parts);
  }

  /**
   * What the route's line leaves out, as HTML: which route of its file
   * it is, the aircraft, the rules, and the performance planned with,
   * see profileHtml.
   * @param {RouteDetails} d
   */
  function routeMoreHtml(d) {
    const r = d.route;
    const a = r.aircraft || {};
    const about = [
      routeOfText(r),
      [a.name, a.registration].filter(Boolean).join(" "),
      r.vfr ? "VFR" : "IFR",
    ].filter(Boolean);
    return (
      '<div class="sdc-dim">' +
      listHtml(about.map(escapeHtml)) +
      "</div>" +
      profileHtml(r)
    );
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
   * The fuel and payload in one line, as HTML: the fuel planned, the
   * payload and the takeoff mass, see takeoffMass, in red above its
   * maximum, and where SkyDemon's aircraft and the sim's differ, that
   * they do, as a warning; "" without any. Before takeoff, taxi, what
   * differs from SkyDemon's fuel and payload, see Sender.checkTaxi, in
   * its place, as a warning.
   * @param {RouteDetails | null} d
   */
  function fuelSummaryHtml(d, taxi) {
    if (taxi) {
      return '<span class="sdc-warn">' + escapeHtml(taxi) + "</span>";
    }
    if (!d) {
      return "";
    }
    const r = d.route;
    const loads = r.loads || [];
    const differences = d.plan.differences || [];
    if (loads.length === 0 && differences.length === 0) {
      return "";
    }
    const parts = [];
    const fuel = plannedFuel(r);
    if (fuel !== null) {
      parts.push("Fuel " + plannedText(fuel, r));
    }
    const payload = loads.filter((l) => !l.fuel);
    if (payload.length > 0) {
      const kg = payload.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
      parts.push("Payload " + thousands(kg) + " kg");
    }
    // Of loads only: without, it is the empty weight alone.
    const mass = loads.length > 0 ? takeoffMass(r) : null;
    if (mass) {
      const text =
        "TOW " +
        thousands(mass.kg) +
        (mass.maxKg > 0 ? " / " + thousands(mass.maxKg) : "") +
        " kg";
      parts.push(
        mass.maxKg > 0 && Math.round(mass.kg) > Math.round(mass.maxKg)
          ? '<span class="sdc-low">' + text + "</span>"
          : text,
      );
    }
    if (parts.length === 0) {
      parts.push("Fuel and payload");
    }
    if (differences.length > 0) {
      parts.push('<span class="sdc-warn">the aircraft differs</span>');
    }
    return listHtml(parts);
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

  /**
   * A point of the log, as HTML: its name, and below it full, openAIP's,
   * GeoNames' or SkyDemon's name of it in full, or MSFS's of the sim's
   * VOR or NDB it is, see fullName, but where it is name, and pos or info
   * if given,
   * its position or what facilityInfo shows. The position stays on one
   * line, after the name where the column has room, else below it.
   */
  function pointHtml(name, pos, info, full) {
    const parts = [];
    // Not the ident again, e.g. of the sim's waypoint OBOLA.
    if (full && !sameName(full, name)) {
      parts.push(nameHtml(full));
    }
    if (pos) {
      parts.push('<span class="sdc-nowrap">' + escapeHtml(pos) + "</span>");
    } else if (info) {
      // Its parts, e.g. "TWR 118.755 · 189 ft", see facilityInfo.
      parts.push(...info.split(" · ").map(escapeHtml));
    }
    return nameHtml(name) + (parts.length > 0 ? below(listHtml(parts)) : "");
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

  /** A fuel amount of the log, red when below 0. */
  function fuelHtml(text, amount) {
    return amount < 0 ? '<span class="sdc-low">' + text + "</span>" : text;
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
   * The route's pilot log, as HTML, below its line, see routeSummaryHtml,
   * with the live log in flight: as a paper pilot log, each leg with its
   * time and fuel in still air, the fuel planned to be left at each
   * point, after the taxi fuel, and in flight the time to each point
   * ahead, the time there, the time each point behind was passed, the
   * takeoff at the start, and the fuel left there, in the unit the route
   * shows fuel in, see shownUnit. The units are in the headings.
   * @param {RouteDetails} d
   * @param {Live | null} live
   */
  function routeHtml(d, live) {
    const r = d.route;
    const flying = logsLive(live, r);
    const empty = "<td></td>";
    const unit = shownUnit(r);
    // Fuel of the route's, in its fuel unit, as shown.
    const tenths = (v) => (v !== null ? tenthText(shownAmount(v, r)) : "");
    // The fuel planned to be left at each point, null without, as shown.
    const planned = plannedFuel(r);
    let left = planned !== null ? shownAmount(planned - taxiFuel(r), r) : null;
    const leftHtml = () =>
      left !== null && Number.isFinite(left)
        ? below(fuelHtml(tenthText(left) + " rem", left))
        : "";
    const takeoff = flying ? live.passed[0] : null;
    const off = takeoff !== null && takeoff !== undefined;
    // A cell of top and the lines below it, those given: under an empty
    // top, they stay below, as under their headings.
    const cell = (top, ...lines) => {
      const rest = lines.join("");
      return "<td>" + (top || (rest ? "&nbsp;" : "")) + rest + "</td>";
    };

    let rows =
      "<tr" +
      (off ? ' class="sdc-passed"' : "") +
      '><td class="sdc-to">' +
      pointHtml(d.legs.from, d.legs.fromPos, d.legs.fromInfo, d.legs.fromName) +
      "</td>" +
      empty.repeat(3) +
      // ATD on top, its time on the line of the ATAs below it.
      cell(
        off ? '<span class="sdc-dim">ATD</span>' : "",
        off ? below(zuluText(takeoff)) : "",
      ) +
      cell("", leftHtml()) +
      "</tr>";
    const allMagnetic = d.legs.legs.every((leg) => leg.track.mag);
    d.legs.legs.forEach((leg, n) => {
      const i = n + 1;
      const passed = flying && i < live.legIndex;
      const at = flying ? live.at[i] : null;
      const ata = flying ? live.passed[i] : null;
      left =
        left !== null && leg.fuel !== null
          ? left - shownAmount(leg.fuel, r)
          : null;
      const fob =
        flying && at && at.fuel !== null
          ? fuelIn(at.fuel, unit, live.lbsPerGallon)
          : null;
      // Each cell a planned value, and below it the next column's of a
      // paper log, or the live one: narrow enough for the EFB's window.
      rows +=
        "<tr" +
        (passed ? ' class="sdc-passed"' : "") +
        '><td class="sdc-to">' +
        pointHtml(leg.to, leg.toPos, leg.toInfo, leg.toName) +
        "</td>" +
        cell(
          leg.levelFt > 0 ? altText(leg.levelFt, leg.flightLevel) : "",
          leg.kt > 0 ? below(String(Math.round(leg.kt))) : "",
        ) +
        cell(
          String(leg.track.deg).padStart(3, "0") +
            // Under a heading of true tracks, should some be magnetic.
            (!allMagnetic && leg.track.mag ? "M" : ""),
          // A short one, e.g. onto a runway's extended centreline, to a
          // tenth.
          below(leg.nm.toFixed(leg.nm < 0.5 ? 1 : 0)),
        ) +
        cell(
          leg.sec !== null ? duration(leg.sec) : "",
          at && at.ete !== null ? below(duration(at.ete)) : "",
        ) +
        cell(
          at && at.eta !== null ? zuluText(at.eta) : "",
          ata !== null && ata !== undefined ? below(zuluText(ata)) : "",
        ) +
        cell(
          tenths(leg.fuel),
          leftHtml(),
          fob !== null ? below(fuelHtml(tenthText(fob) + " left", fob)) : "",
        ) +
        "</tr>";
    });

    // Two lines to a heading, as to a cell, each naming the value on its
    // line in the cells below, its unit in parentheses, each line on one,
    // see sdc-heads; the second empty where the heading has none. Its
    // column's width by the class, see STYLE.
    const head = (column, top, bottom) =>
      '<td class="sdc-' +
      column +
      '">' +
      (top ? top + below(bottom || "&nbsp;") : "") +
      "</td>";

    return (
      '<table class="sdc-legs"><tr class="sdc-dim sdc-heads">' +
      head("point", "", "") +
      // The leg's altitude, to the point, not the one the G1000 crosses
      // the point at, see levelConstraints in the route plugin.
      head("alt", "Alt (ft)", "TAS (kt)") +
      head("trk", "Trk (" + (allMagnetic ? "°M" : "°T") + ")", "Dist (NM)") +
      // The leg's time, and below it in flight the time to go, which the
      // heading leaves to the cells.
      head("time", "Time", "") +
      head("eta", "ETA", "ATA") +
      head("fuel", "Fuel (" + headUnit(unit) + ")", "Rem/left") +
      "</tr>" +
      rows +
      '<tr class="sdc-total"><td>Total</td><td></td>' +
      cell("", below(d.legs.nm.toFixed(0))) +
      cell(d.legs.sec !== null ? duration(d.legs.sec) : "") +
      "<td></td>" +
      cell(tenths(d.legs.fuel)) +
      "</tr></table>" +
      creditsHtml(r.points)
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
   * What the aircraft does now, as parts of text, the fuel in unit, the one the
   * route shows fuel in, see shownUnit, and gallons, see gallonsNote, the
   * sim's wind and the heading to steer on the leg flown with it: none
   * before its engines run.
   * @param {Live | null} live
   * @param {string} unit
   * @returns {string[]}
   */
  function liveParts(live, unit) {
    if (!live) {
      return [];
    }
    const parts = [
      "GS " + Math.round(live.gs) + " kt",
      "fuel " + fuelText(live.fob, unit, live.lbsPerGallon, true) + " on board",
    ];
    if (live.flow > 0) {
      const notes = gallonsNote(live.flow, unit, "/h");
      parts.push(
        tenthText(fuelIn(live.flow, unit, live.lbsPerGallon)) +
          " " +
          fuelUnitText(unit) +
          "/h" +
          (notes.length > 0 ? " (" + notes.join(", ") + ")" : ""),
      );
    }
    const wind = live.wind;
    if (wind && Number.isFinite(wind.kt) && Number.isFinite(wind.dir)) {
      const dir = Math.round((wind.dir + 360) % 360) || 360;
      parts.push(
        Math.round(wind.kt) < 1
          ? "wind calm"
          : "wind " +
              String(dir).padStart(3, "0") +
              "°T " +
              Math.round(wind.kt) +
              " kt",
      );
    }
    if (live.heading) {
      parts.push(
        "HDG " +
          String(live.heading.deg).padStart(3, "0") +
          (live.heading.mag ? "°M" : "°T") +
          " on this leg",
      );
    }
    return parts;
  }

  /**
   * The live card's line of metar, the nearest METAR, see
   * SimWeather.nearest, as HTML: its station, named by its airport, see
   * airportName, its distance, see nmText, and its text, see metarBody,
   * e.g. "METAR Memmingen (EDJA), 14 NM: 151150Z 04003KT 9999 FEW040
   * 05/M01 Q1028", "METAR EDJA, 14 NM: …" without a name, "SPECI …"
   * for a special report; "" without metar. Its text as the sim gives
   * it, unlike the live line's parts, each of which keeps to its line,
   * see keepTogether: it wraps where a line ends.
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
      " NM:";
    return (
      '<div class="sdc-metar"><span class="sdc-dim">' +
      keepTogether(escapeHtml(head)) +
      "</span> " +
      escapeHtml(metarBody(metar.text, metar.ident)) +
      "</div>"
    );
  }

  /**
   * text, a METAR of the sim's, as the live card's line shows it, see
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

  // The block times go in rows of this many, each below its name: all
  // eight in one row don't fit the EFB's window, see STYLE.
  const TIMES_PER_ROW = 4;

  /**
   * The block times, and the flight and block time, as HTML: "" before
   * any.
   * @param {BlockTimes} t
   */
  function timesHtml(t) {
    if (!TIME_NAMES.some(([k]) => t[k] !== null)) {
      return "";
    }
    const span = (from, to) =>
      from !== null && to !== null ? duration(secondsBetween(from, to)) : "-";
    const times = TIME_NAMES.map(([k, name]) => [
      name,
      t[k] === null ? "-" : zuluText(t[k]),
    ]).concat([
      ["Flight", span(t.takeoff, t.landing)],
      ["Block", span(t.offBlocks, t.onBlocks)],
    ]);
    const cells = (row, i) => row.map((c) => "<td>" + c[i] + "</td>").join("");
    let html = '<table class="sdc-times">';
    for (let i = 0; i < times.length; i += TIMES_PER_ROW) {
      const row = times.slice(i, i + TIMES_PER_ROW);
      html +=
        '<tr class="sdc-dim' +
        (i > 0 ? " sdc-next" : "") +
        '">' +
        cells(row, 0) +
        "</tr><tr>" +
        cells(row, 1) +
        "</tr>";
    }
    return html + "</table>";
  }

  /**
   * The fuel and payload in full, below their line, see fuelSummaryHtml,
   * as HTML, with where SkyDemon's aircraft and the sim's differ below:
   * "" without any.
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
   * ROUTE_ATTR, the one picked, of that number, marked; "" for none.
   * @param {ServerFormRoute[]} routes
   * @param {number} picked
   */
  function fileRoutesHtml(routes, picked) {
    return routes
      .map(
        (r) =>
          '<div class="sdc-button sdc-route' +
          (r.number === picked ? " sdc-picked" : "") +
          '" ' +
          ROUTE_ATTR +
          '="' +
          r.number +
          '">' +
          escapeHtml(r.name ? r.number + " " + r.name : "Route " + r.number) +
          "</div>",
      )
      .join("");
  }

  /**
   * The number of the route of the button of fileRoutesHtml el is, or is
   * in, e.g. its text, null for none, e.g. the row between the buttons.
   * @param {any} el
   * @returns {number | null}
   */
  function tappedRoute(el) {
    for (let at = el; at; at = at.parentNode) {
      const n =
        typeof at.getAttribute === "function"
          ? Number(at.getAttribute(ROUTE_ATTR))
          : 0;
      if (Number.isInteger(n) && n >= 1) {
        return n;
      }
    }
    return null;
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
    ".skydemon-connect > * + * { margin-top: 20px; }" +
    // Its parts in one column, see SkyDemonConnectView.arrange, or, from
    // WIDE_PX on, two: the cards on the left, the pilot log, the live
    // card and the block times on the right, the wider. The EFB's app
    // area is of no fixed size: on its tablet 936 px wide and about 1370
    // px high, in portrait, in a window as narrow as about 530 px, or
    // wider. No wider than 1400 px, centred, as longer lines read badly.
    ".skydemon-connect .sdc-main { width: 100%; max-width: 1400px;" +
    " margin-left: auto; margin-right: auto; }" +
    ".skydemon-connect .sdc-col > * + * { margin-top: 20px; }" +
    ".skydemon-connect .sdc-main.sdc-wide { display: flex;" +
    " align-items: flex-start; }" +
    // The left column at least as wide as its widest button, the right
    // one as the page's one column at about 530 px, see WIDE_PX.
    ".skydemon-connect .sdc-wide > .sdc-col { flex: 2; min-width: 17.5em; }" +
    ".skydemon-connect .sdc-wide > .sdc-side { flex: 3; min-width: 20em;" +
    " margin-left: 24px; }" +
    // The page's end clear of the EFB's buttons, which lie over the app:
    // an element, as an engine may leave a scrolling box's padding out at
    // its end.
    ".skydemon-connect .sdc-end { height: 92px; }" +
    // 28 px of 24, as the hint's 20, the legs' 18 and the positions' 16.
    ".skydemon-connect .sdc-head { font-size: 1.1667em; }" +
    ".skydemon-connect .sdc-dim { color: #a0a8b8; }" +
    // A short hint where a part says nothing else, smaller: a block of
    // its own lines, also as a line's text, as the plan card's, which
    // its line's larger text would space out.
    ".skydemon-connect .sdc-hint { display: block; color: #a0a8b8;" +
    " font-size: 0.8333em; }" +
    ".skydemon-connect .sdc-name { font-weight: bold; }" +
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
    // The live card's line of the nearest METAR, see metarHtml, below the
    // live line, as small as a hint: it wraps where a line ends, also
    // inside a word wider than one.
    ".skydemon-connect .sdc-metar { font-size: 0.8333em;" +
    " word-wrap: break-word; }" +
    ".skydemon-connect .sdc-card { display: flex; align-items: center;" +
    " padding: 16px 20px; border-radius: 10px;" +
    " background: rgba(255, 255, 255, 0.08); }" +
    // A line to tap, its triangle at its end, which points down while
    // what the line holds shows below it: drawn by borders, as the EFB's
    // font may lack one. Taps, not hovers: the EFB is also touched in VR.
    // The triangle beside the line's first line, also where it wraps or
    // has several, as the status line's parts: at the middle of its
    // capitals, as sdc-item's dot, its 18 px, or 12 px open, centred there.
    // With a padding, so that one line alone is 44 px high to tap, which
    // the margins take back: the first in its card or box, it is spaced
    // as without.
    ".skydemon-connect .sdc-fold { display: flex; align-items: flex-start;" +
    " padding: 8px 0; margin-top: -8px; margin-bottom: -8px; }" +
    ".skydemon-connect .sdc-fold > * + * { margin-left: 16px; }" +
    ".skydemon-connect .sdc-chevron { flex: none; width: 0; height: 0;" +
    " position: relative; top: 0.6em; margin-top: -9px;" +
    " border-top: 9px solid transparent; border-bottom: 9px solid transparent;" +
    " border-left: 12px solid #a0a8b8; }" +
    ".skydemon-connect .sdc-fold.open .sdc-chevron { margin-top: -6px;" +
    " border-left: 9px solid transparent; border-right: 9px solid transparent;" +
    " border-top: 12px solid #a0a8b8; border-bottom: 0; }" +
    ".skydemon-connect .sdc-grow { flex: 1; min-width: 0; }" +
    // The status line's dots, each before its part, see sdc-item: drawn,
    // as the EFB's font may lack a check mark.
    ".skydemon-connect .sdc-mark { display: inline-block; width: 14px;" +
    " height: 14px; margin-right: 10px; border-radius: 50%;" +
    " background: #808898; }" +
    ".skydemon-connect .sdc-mark.ok { background: #30c060; }" +
    ".skydemon-connect .sdc-mark.warn { background: #ffc040; }" +
    // A part of the status line, its text right of its dot, so that its
    // lines wrap below its text: the dot placed in its padding, at the
    // middle of its first line's capitals.
    ".skydemon-connect .sdc-item { position: relative; padding-left: 24px; }" +
    ".skydemon-connect .sdc-item > .sdc-mark { position: absolute; left: 0;" +
    " top: 0.6em; margin-top: -7px; }" +
    ".skydemon-connect .sdc-item + .sdc-item { margin-top: 8px; }" +
    // The route's line, what it leaves out and its pilot log, one part
    // of the page: spaced below the first two, as they may be hidden,
    // where a margin above the log would pass up through the box and
    // set it lower than the other column's first part. The line's
    // padding, see sdc-fold, all above it, in the page's 20 px there: its
    // margin below runs into the next part's where it is all that shows.
    ".skydemon-connect .sdc-box > .sdc-fold," +
    " .skydemon-connect .sdc-box > .sdc-list { margin-bottom: 12px; }" +
    ".skydemon-connect .sdc-box > .sdc-fold { padding: 16px 0 0;" +
    " margin-top: -16px; }" +
    // The page's spaces: 20 px between its parts, 12 between a part's
    // blocks, its text, tables and rows of buttons, 8 between the lines
    // of a list, as the status line's parts. What a line shows below it,
    // see sdc-fold, is such a list, but for a hint, a row of buttons and
    // what follows the row, 12 px off, as in a card.
    ".skydemon-connect .sdc-list > * + * { margin-top: 8px; }" +
    ".skydemon-connect .sdc-list > * + .sdc-hint," +
    " .skydemon-connect .sdc-list > * + .sdc-buttons," +
    " .skydemon-connect .sdc-list > .sdc-buttons + * { margin-top: 12px; }" +
    // Text above, buttons below: in a column of about 530 px, two
    // don't fit beside the text, and one, e.g. Load fuel and payload, would
    // leave the text a narrow column of 100 to 130 px. Narrower, two fit
    // side by side there, and wrap in a narrower one.
    ".skydemon-connect .sdc-card.sdc-stack { flex-direction: column;" +
    " align-items: stretch; }" +
    ".skydemon-connect .sdc-card.sdc-stack > * + * { margin-top: 12px; }" +
    // Spaced below and to the right, also when they wrap, the row as much
    // wider and the card's padding less as much below: its top margin
    // the card's or list's, see sdc-list.
    ".skydemon-connect .sdc-buttons { display: flex; flex-wrap: wrap;" +
    " margin-right: -12px; margin-bottom: -12px; }" +
    // A button too wide for its row wraps its text, never sticking out.
    ".skydemon-connect .sdc-buttons .sdc-button { padding: 10px 20px;" +
    " margin: 0 12px 12px 0; flex: none; max-width: 100%;" +
    " box-sizing: border-box; }" +
    ".skydemon-connect .sdc-button { padding: 10px 28px; border-radius: 8px;" +
    " background: #0078c0; color: white; }" +
    // The routes of a file of several for the forms, see fileRoutesHtml:
    // smaller, outlined, the one picked filled lighter than a button, and
    // bold, so that it isn't taken for one that opens something.
    ".skydemon-connect .sdc-buttons .sdc-route { padding: 6px 14px;" +
    " background: none; border: 2px solid #0078c0; }" +
    ".skydemon-connect .sdc-buttons .sdc-route.sdc-picked {" +
    " background: rgba(0, 120, 192, 0.35); font-weight: bold; }" +
    ".skydemon-connect table { border-collapse: collapse; }" +
    ".skydemon-connect td { padding: 4px 24px 4px 0; }" +
    ".skydemon-connect .sdc-legs td:not(:first-child) { text-align: right; }" +
    // 6 columns, as wide as the page, fixed, their cells of two lines, the
    // fuel's of three in flight: they fit a column of about 530 px, as
    // the EFB's window may be, which can't scroll sideways, each as wide
    // as its heading's lines, e.g. "Dist (NM)", which don't wrap. Lines
    // below the first may wrap, and the points', also within a word, e.g.
    // a long name, but for a position.
    ".skydemon-connect .sdc-legs { font-size: 0.75em; width: 100%;" +
    " table-layout: fixed; }" +
    ".skydemon-connect .sdc-legs td { padding-right: 6px; white-space: nowrap;" +
    " vertical-align: top; }" +
    // As wide as its cell, as Coherent GT makes a block in a cell as wide
    // as its text: else the line below sits left in a cell aligned right.
    // Aligned right in such a cell by itself too, should Coherent GT not
    // pass the cell's alignment on to it.
    ".skydemon-connect .sdc-legs .sdc-pos { white-space: normal;" +
    " width: 100%; }" +
    ".skydemon-connect .sdc-legs td:not(:first-child) .sdc-pos {" +
    " text-align: right; }" +
    // A heading's lines, each on one, never wrapping in a narrow column.
    ".skydemon-connect .sdc-legs .sdc-heads .sdc-pos { white-space: nowrap; }" +
    ".skydemon-connect .sdc-legs .sdc-to { white-space: normal;" +
    " word-wrap: break-word; }" +
    ".skydemon-connect .sdc-point { width: 28%; }" +
    ".skydemon-connect .sdc-alt { width: 14%; }" +
    ".skydemon-connect .sdc-trk { width: 17%; }" +
    ".skydemon-connect .sdc-time { width: 10%; }" +
    ".skydemon-connect .sdc-eta { width: 13%; }" +
    ".skydemon-connect .sdc-fuel { width: 18%; }" +
    // A position on one line, e.g. N5046.1 E00709.8, where the pilot
    // log has room for it, see LOG_ROOM_PX: in a narrower one, its column
    // is narrower than the position.
    ".skydemon-connect .sdc-roomy .sdc-nowrap { white-space: nowrap; }" +
    ".skydemon-connect .sdc-to { font-weight: bold; }" +
    // In a cell of the pilot log: 16 px of its 18.
    ".skydemon-connect .sdc-pos { font-weight: normal; font-size: 0.8889em; }" +
    // The totals' rule 8 px below the last row and 8 px above them, as
    // the rows below each other.
    ".skydemon-connect .sdc-legs tr:nth-last-child(2) td {" +
    " padding-bottom: 8px; }" +
    ".skydemon-connect .sdc-total td { border-top: 1px solid #a0a8b8;" +
    " padding-top: 8px; }" +
    // The names' credits 12 px below the log's last line, its cells'
    // padding with it, as the box's other blocks.
    ".skydemon-connect .sdc-legs + .sdc-hint { margin-top: 8px; }" +
    ".skydemon-connect .sdc-passed { color: #868e9e; }" +
    ".skydemon-connect .sdc-low { color: #ff6060; }" +
    // The fuel and payload's cells from their top, as the pilot log's,
    // where a name or a note wraps.
    ".skydemon-connect .sdc-loads td { padding-right: 12px;" +
    " vertical-align: top; }" +
    // The fuel and payload's table in the left column of two, about 16
    // em inside its card, smaller: its amounts and units don't break.
    ".skydemon-connect .sdc-wide .sdc-loads { font-size: 0.8333em; }" +
    // Below the table of the fuel and payload, in the page's flow.
    ".skydemon-connect .sdc-check { margin-top: 12px; }" +
    ".skydemon-connect .sdc-warn { color: #ffc040; }" +
    // The block times in rows of four, as wide as the page, fixed, at the
    // legs' size: eight in one row, or the page's size, don't fit a
    // column of about 530 px. A name too long wraps.
    ".skydemon-connect .sdc-times { font-size: 0.75em; width: 100%;" +
    " table-layout: fixed; }" +
    ".skydemon-connect .sdc-times td { width: 25%; padding-right: 6px; }" +
    ".skydemon-connect .sdc-times .sdc-next td { padding-top: 12px; }";
