  /**
   * What loading did, read back from the aircraft: { text, ok }. Some
   * aircraft keep their own fuel or payload and take none.
   */
  function loadedText(plan) {
    const out = [];
    let ok = true;

    if (plan.fuel) {
      let held = 0;
      let set = 0;
      for (const t of plan.fuel.tanks) {
        held += SimVar.GetSimVarValue(t.simvar, "gallons");
        set += t.gallons;
      }
      // In the route's unit, as planned.
      const fuel = (gallons) =>
        fuelText(gallons, plan.fuel.unit, plan.fuel.lbsPerGallon, true);
      if (Math.abs(held - set) > FUEL_TOLERANCE_GAL) {
        ok = false;
        out.push(
          "the aircraft holds " +
            fuel(held) +
            " of fuel, not the " +
            fuel(set) +
            " set: it may manage its fuel itself",
        );
      } else if (plan.fuel.gallons > plan.fuel.capacity + FUEL_TOLERANCE_GAL) {
        ok = false;
        out.push(
          "fuel " +
            fuel(set) +
            ", all its tanks hold, not the " +
            fuel(plan.fuel.gallons) +
            " planned",
        );
      } else {
        out.push("fuel " + fuel(set));
      }
      if (plan.fuel.assumed) {
        out.push("fuel " + ASSUMED_TEXT);
      }
    } else if (plan.noTanks) {
      ok = false;
      out.push("fuel not loaded: no tanks found");
    }

    const missed = plan.stations.filter(
      (s) =>
        Math.abs(
          SimVar.GetSimVarValue("PAYLOAD STATION WEIGHT:" + s.index, "pounds") -
            s.kg * POUNDS_PER_KG,
        ) > PAYLOAD_TOLERANCE_LBS,
    );
    if (missed.length > 0 || plan.unplaced.length > 0) {
      ok = false;
    }
    if (plan.stations.length > 0) {
      const n = plan.stations.length;
      out.push(
        missed.length === 0
          ? "payload on " + n + (n === 1 ? " station" : " stations")
          : "payload not taken by " + missed.map((s) => s.name).join(", "),
      );
    }
    if (plan.unplaced.length > 0) {
      out.push("no seat for " + plan.unplaced.join(", "));
    }
    if (plan.others.length > 0) {
      out.push(
        "the aircraft's own payload kept, not in the plan: " +
          othersText(plan.others),
      );
    }

    return {
      text: "Loaded at " + zuluNow() + ": " + out.join("; "),
      ok,
    };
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
   * The aircraft's mass of now, see totalMass, as HTML, in red above its
   * maximum: "" without.
   */
  function massHtml(mass) {
    if (!mass) {
      return "";
    }
    const text =
      "The aircraft now weighs " +
      mass.kg +
      (mass.maxKg > 0 ? " of " + mass.maxKg : "") +
      " kg";
    return mass.maxKg > 0 && mass.kg > mass.maxKg
      ? '<span class="sdc-low">' + text + "</span>"
      : text;
  }

  /** The stations of a plan's others, as text: Copilot 77 kg, … */
  function othersText(others) {
    return others
      .map((s) => s.name + " " + Math.round(s.kg) + " kg")
      .join(", ");
  }

  /**
   * 4300 as 4,300, whole: the sim's browser engine may know no locales.
   * Anything but a number, as from another program than SkyDemonConnect,
   * is NaN, never HTML.
   */
  function thousands(v) {
    return String(Math.round(Number(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  /**
   * A weight or volume as SkyDemon shows it: whole, else to a tenth; NaN
   * for anything but a number.
   */
  function amountText(v) {
    const n = Number(v);
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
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

  /** A fuel burn per hour, in the route's fuel unit. */
  function burnText(burn, unit) {
    return unit === "kg"
      ? burn.toFixed(1) + " kg/h"
      : burn.toFixed(1) +
          " L/h (" +
          (burn / LITRES_PER_GALLON).toFixed(1) +
          " gal/h)";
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
    const unit = route.fuelUnit;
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
          (cruise.burn > 0 ? ", " + burnText(cruise.burn, unit) : "") +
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
          (p.climbBurn > 0 ? ", " + burnText(p.climbBurn, unit) : ""),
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
          (p.descentBurn > 0 ? ", " + burnText(p.descentBurn, unit) : ""),
      );
    }

    return lines.map((l) => '<div class="sdc-dim">' + l + "</div>").join("");
  }

  /**
   * A point of the log, as HTML: its name, and below it full, openAIP's,
   * GeoNames' or SkyDemon's name of it in full, and pos or info if given,
   * its position or what facilityInfo shows.
   */
  function pointHtml(name, pos, info, full) {
    const line = [full, pos || info].filter(Boolean).join(" · ");
    return escapeHtml(name) + (line ? below(escapeHtml(line)) : "");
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
   * Which of its file's routes route is, e.g. Route 2 of 3, where the
   * file holds several, one for each flight of a plan with several
   * landings: "" for one alone, also from an older SkyDemonConnect, which
   * says neither.
   * @param {ServerRoute} route
   */
  function routeOfText(route) {
    const n = route.routeNumber;
    const of = route.routeCount;
    return Number.isInteger(n) && Number.isInteger(of) && of > 1 && n >= 1
      ? "Route " + n + " of " + of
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
   * The route's part of the page, as HTML, with the live log in flight: as
   * a paper pilot log, each leg with its time and fuel in still air, the
   * fuel planned to be left at each point, after the taxi fuel, and in
   * flight the time to each point ahead, the time there, the time each
   * point behind was passed, the takeoff at the start, and the fuel left
   * there, in the route's unit. The units are in the headings.
   * @param {RouteDetails} d
   * @param {Live | null} live
   */
  function routeHtml(d, live) {
    const r = d.route;
    const a = r.aircraft || {};
    const about = [
      routeOfText(r),
      [a.name, a.registration].filter(Boolean).join(" "),
      r.vfr ? "VFR" : "IFR",
    ].filter(Boolean);
    const flying = logsLive(live, r);
    const empty = "<td></td>";
    const unit = fuelUnitText(r.fuelUnit);
    const tenths = (v) => (v !== null ? v.toFixed(1) : "");
    // The fuel planned to be left at each point, null without.
    const planned = plannedFuel(r);
    let left = planned !== null ? planned - taxiFuel(r) : null;
    const leftHtml = () =>
      left !== null && Number.isFinite(left)
        ? below(fuelHtml(left.toFixed(1) + " rem", left))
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
      left = left !== null && leg.fuel !== null ? left - leg.fuel : null;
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
          fob !== null ? below(fuelHtml(fob.toFixed(1) + " left", fob)) : "",
        ) +
        "</tr>";
    });

    // Two lines to a heading, as to a cell, its column's width by the
    // class, see STYLE.
    const head = (column, top, bottom) =>
      '<td class="sdc-' +
      column +
      '">' +
      top +
      (bottom ? below(bottom) : "") +
      "</td>";

    return (
      '<div class="sdc-title">' +
      escapeHtml(r.name) +
      "</div>" +
      '<div class="sdc-dim">' +
      escapeHtml(about.join(" · ")) +
      "</div>" +
      profileHtml(r) +
      '<table class="sdc-legs"><tr class="sdc-dim">' +
      head("point", "", "") +
      // The leg's altitude, to the point, not the one the G1000 crosses
      // the point at, see levelConstraints in the route plugin.
      head("alt", "Leg alt", "ft, TAS kt") +
      head("trk", "Trk " + (allMagnetic ? "°M" : "°T"), "NM") +
      head("time", "Time", "to go") +
      head("eta", "ETA", "ATA") +
      head("fuel", "Fuel " + unit, "rem, left") +
      "</tr>" +
      rows +
      '<tr class="sdc-total"><td></td><td></td>' +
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
        ? '<div class="sdc-dim">Names: &copy; openAIP (www.openaip.net), CC BY-NC 4.0</div>'
        : "") +
      (geoNames
        ? '<div class="sdc-dim">Town names: &copy; GeoNames (geonames.org), CC BY 4.0</div>'
        : "")
    );
  }

  /**
   * What the aircraft does now, as text, the fuel in unit, the route's,
   * and gallons, the sim's wind and the heading to steer on the leg flown
   * with it: "" before its engines run.
   * @param {Live | null} live
   * @param {string} unit
   */
  function liveText(live, unit) {
    if (!live) {
      return "";
    }
    const u = fuelUnitText(unit);
    const parts = [
      "GS " + Math.round(live.gs) + " kt",
      "fuel " + fuelText(live.fob, u, live.lbsPerGallon, true) + " on board",
    ];
    if (live.flow > 0) {
      parts.push(
        fuelIn(live.flow, u, live.lbsPerGallon).toFixed(1) +
          " " +
          u +
          "/h (" +
          live.flow.toFixed(1) +
          " gal/h)",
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
    return parts.join(" · ");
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
   * The fuel and payload part of the page, as HTML, with where SkyDemon's
   * aircraft and the sim's differ below: "" without any.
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
      // Litres also as gallons; kg are gallons only by the fuel's weight.
      const notes =
        fuelUnitText(r.fuelUnit) === "kg"
          ? []
          : [gallonsOf(amount, "L").toFixed(1) + " gal"];
      if (assumedLitres(r)) {
        notes.push(ASSUMED_TEXT);
      }
      const planned = withFuelUnit(amountText(amount), r.fuelUnit, notes);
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
      // At the cruise burn, without what taxiing takes.
      const cruise = cruiseAt(r.performance, plannedLevel(r));
      const taxi = taxiFuel(r);
      const lasts = enduranceOf(r);
      if (lasts !== null) {
        rows +=
          "<tr><td>Endurance</td><td>" +
          duration(lasts) +
          ' h</td><td class="sdc-dim">at ' +
          burnText(cruise.burn, r.fuelUnit) +
          (taxi > 0
            ? ", after " +
              withFuelUnit(amountText(taxi), r.fuelUnit, []) +
              " taxi fuel"
            : "") +
          "</td></tr>";
      }
      for (const l of (plan.fuel && plan.fuel.byName) || []) {
        rows += fuelLoadRow(l, plan.fuel);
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
        Math.round(s.kg) +
        ' kg</td><td class="sdc-dim">the aircraft\'s own, not in the plan:' +
        " kept by Load</td></tr>";
    }

    return (
      '<div class="sdc-head">Fuel and payload</div>' +
      (rows !== "" ? '<table class="sdc-loads">' + rows + "</table>" : "") +
      differencesHtml(differences)
    );
  }

  /**
   * A row of loadsHtml of a fuel load that went by name, l of fuel's
   * byName, see fuelByName: its amount, the tanks it went into, and what
   * they didn't hold, see overText, in the route's unit.
   */
  function fuelLoadRow(l, fuel) {
    return (
      "<tr><td>" +
      escapeHtml(l.name) +
      "</td><td>" +
      withFuelUnit(amountText(l.amount), fuel.unit, []) +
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
   * the other tanks, and what none had room for, which isn't loaded.
   */
  function overText(l, fuel) {
    if (!(l.over > FUEL_TOLERANCE_GAL)) {
      return "";
    }
    const amount = (gallons) =>
      fuelText(gallons, fuel.unit, fuel.lbsPerGallon, false);
    const lost = l.over - l.spilled;
    const head = "; " + amount(l.over) + " more than they hold";
    if (!(lost > FUEL_TOLERANCE_GAL)) {
      return head + " into the other tanks";
    }
    if (!(l.spilled > FUEL_TOLERANCE_GAL)) {
      return head + ", not loaded: no other tank has room";
    }
    return (
      head +
      ", " +
      amount(l.spilled) +
      " into the other tanks, " +
      amount(lost) +
      " not loaded: no tank has room"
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
    // box's gap.
    ".skydemon-connect { display: flex; flex-direction: column;" +
    " padding: 52px 24px 0; color: white; font-size: 24px;" +
    " overflow-y: auto; height: 100%; box-sizing: border-box; }" +
    // As high as their content, to scroll: Coherent GT shrinks a column's
    // items to its height, below their content, which then lies over the
    // next.
    ".skydemon-connect > * { flex-shrink: 0; }" +
    ".skydemon-connect > * + * { margin-top: 20px; }" +
    // The page's end clear of the EFB's buttons, which lie over the app:
    // an element, as an engine may leave a scrolling box's padding out at
    // its end.
    ".skydemon-connect .sdc-end { height: 92px; }" +
    ".skydemon-connect .sdc-title { font-size: 34px; }" +
    ".skydemon-connect .sdc-head { font-size: 28px; margin-top: 8px; }" +
    ".skydemon-connect .sdc-dim { color: #a0a8b8; }" +
    ".skydemon-connect .sdc-card { display: flex; align-items: center;" +
    " padding: 16px 20px; border-radius: 10px;" +
    " background: rgba(255, 255, 255, 0.08); }" +
    // The send card's dot beside its text.
    ".skydemon-connect .sdc-row { display: flex; align-items: center; }" +
    ".skydemon-connect .sdc-row > * + * { margin-left: 24px; }" +
    ".skydemon-connect .sdc-dot { width: 18px; height: 18px; flex: none;" +
    " border-radius: 50%; background: #808898; }" +
    ".skydemon-connect .sdc-dot.sent { background: #30c060; }" +
    ".skydemon-connect .sdc-grow { flex: 1; }" +
    // Text above, buttons below: in the EFB's window of about 530 px, two
    // don't fit beside the text, and one, e.g. Load fuel and payload, would
    // leave the text a narrow column of 100 to 130 px. Narrower, two fit
    // side by side there, and wrap in a narrower one.
    ".skydemon-connect .sdc-card.sdc-stack { flex-direction: column;" +
    " align-items: stretch; }" +
    ".skydemon-connect .sdc-card.sdc-stack > * + * { margin-top: 12px; }" +
    // Spaced below and to the right, also when they wrap, the row as much
    // wider and the card's padding less as much below.
    ".skydemon-connect .sdc-buttons { display: flex; flex-wrap: wrap;" +
    " margin: 0 -12px -12px 0; }" +
    ".skydemon-connect .sdc-buttons .sdc-button { padding: 10px 20px;" +
    " margin: 0 12px 12px 0; }" +
    ".skydemon-connect .sdc-button { padding: 10px 28px; border-radius: 8px;" +
    " background: #0078c0; color: white; white-space: nowrap; }" +
    ".skydemon-connect table { border-collapse: collapse; }" +
    ".skydemon-connect td { padding: 4px 24px 4px 0; }" +
    ".skydemon-connect .sdc-legs td:not(:first-child) { text-align: right; }" +
    // 6 columns, as wide as the page, fixed, their cells of two lines, the
    // fuel's of three in flight: they fit the EFB's window of about 530
    // px, which can't scroll sideways. Lines below the first may wrap, and
    // the points', also within a word, e.g. a long name or a position.
    ".skydemon-connect .sdc-legs { font-size: 18px; width: 100%;" +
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
    ".skydemon-connect .sdc-legs .sdc-to { white-space: normal;" +
    " word-wrap: break-word; }" +
    ".skydemon-connect .sdc-point { width: 28%; }" +
    ".skydemon-connect .sdc-alt { width: 16%; }" +
    ".skydemon-connect .sdc-trk { width: 11%; }" +
    ".skydemon-connect .sdc-time { width: 12%; }" +
    ".skydemon-connect .sdc-eta { width: 15%; }" +
    ".skydemon-connect .sdc-fuel { width: 18%; }" +
    ".skydemon-connect .sdc-to { font-weight: bold; }" +
    ".skydemon-connect .sdc-pos { font-weight: normal; font-size: 16px; }" +
    ".skydemon-connect .sdc-total td { border-top: 1px solid #a0a8b8; }" +
    ".skydemon-connect .sdc-passed { color: #6a7282; }" +
    ".skydemon-connect .sdc-low { color: #ff6060; }" +
    // Below what loading said, in the load card.
    ".skydemon-connect .sdc-mass { margin-top: 8px; }" +
    // Below the table of the fuel and payload, in the page's flow.
    ".skydemon-connect .sdc-check { margin-top: 12px; }" +
    ".skydemon-connect .sdc-warn { color: #ffc040; }" +
    // The block times in rows of four, as wide as the page, fixed, at the
    // legs' size: eight in one row, or the page's size, don't fit the
    // EFB's window of about 530 px. A name too long wraps.
    ".skydemon-connect .sdc-times { font-size: 18px; width: 100%;" +
    " table-layout: fixed; }" +
    ".skydemon-connect .sdc-times td { width: 25%; padding-right: 6px; }" +
    ".skydemon-connect .sdc-times .sdc-next td { padding-top: 12px; }";
