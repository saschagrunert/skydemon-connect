  // ---- shared: loads ----
  // How SkyDemon's fuel and payload go into the aircraft: the EFB app's
  // Load puts them there, and so does the cockpit set-up at the route's
  // start, the route plugin's or the EFB app's, see CockpitSetup.

  /** The sim's simvar of a string, "" without one. */
  function simString(name) {
    const v = SimVar.GetSimVarValue(name, "string");
    return typeof v === "string" ? v : "";
  }

  /**
   * The aircraft's fuel tanks with their capacity in gallons, of the fuel
   * system it uses, in groups filled one after the other:
   * [[{ simvar, capacity }]].
   */
  function simTanks() {
    if (SimVar.GetSimVarValue("NEW FUEL SYSTEM", "bool")) {
      const all = [];
      for (let i = 1; i <= MAX_FUELSYSTEM_TANKS; i++) {
        const capacity = SimVar.GetSimVarValue(
          "FUELSYSTEM TANK CAPACITY:" + i,
          "gallons",
        );
        if (capacity > 0) {
          all.push({ simvar: "FUELSYSTEM TANK QUANTITY:" + i, capacity });
        }
      }
      return [all];
    }
    return LEGACY_TANKS.map((group) => {
      const out = [];
      for (const tank of group) {
        const capacity = SimVar.GetSimVarValue(
          "FUEL TANK " + tank + " CAPACITY",
          "gallons",
        );
        if (capacity > 0) {
          out.push({ simvar: "FUEL TANK " + tank + " QUANTITY", capacity });
        }
      }
      return out;
    });
  }

  /**
   * Fuel into groups of tanks, each group full before the next, within a
   * group by the tanks' capacity: [{ simvar, gallons }], every tank.
   */
  function fillTanks(groups, gallons) {
    const out = [];
    let left = gallons;
    for (const group of groups) {
      const capacity = group.reduce((s, t) => s + t.capacity, 0);
      const into = Math.min(left, capacity);
      left -= into;
      for (const t of group) {
        out.push({
          simvar: t.simvar,
          gallons: capacity > 0 ? (into * t.capacity) / capacity : 0,
        });
      }
    }
    return out;
  }

  /** A payload station's name as the sim shows it, from its config's. */
  function stationName(raw) {
    if (
      raw.startsWith("TT:") &&
      typeof Utils !== "undefined" &&
      typeof Utils.Translate === "function"
    ) {
      const t = Utils.Translate(raw);
      if (t && t !== raw) {
        return t;
      }
    }
    const words = raw
      .replace(/^TT:MENU\.PAYLOAD\./i, "")
      .replace(/[._]+/g, " ")
      .trim()
      .toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  /**
   * A tank's name of the simvar of its quantity, as simTanks has it:
   * "Left main tank" of the legacy fuel system's FUEL TANK LEFT MAIN
   * QUANTITY, "Tank 3" of the modular one's FUELSYSTEM TANK QUANTITY:3,
   * which says nothing of its kind.
   */
  function tankName(simvar) {
    const n = /:(\d+)$/.exec(simvar);
    if (n) {
      return "Tank " + n[1];
    }
    const words = simvar
      .replace(/^FUEL TANK /, "")
      .replace(/ QUANTITY$/, "")
      .toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1) + " tank";
  }

  /**
   * A loading point's name of name, as aircraft.PointNames makes it: what
   * INVISIBLE_SPANS has, and a lone surrogate, which SkyDemonConnect gets
   * as U+FFFD, as a space, the spaces single, none at either end, at most
   * MAX_POINT_NAME characters.
   */
  function loadingPointName(name) {
    const chars = Array.from(name, (c) => {
      const code = c.codePointAt(0);
      const lone = c.length === 1 && code >= 0xd800 && code <= 0xdfff;
      return lone || INVISIBLE_SPANS.some((s) => code >= s[0] && code <= s[1])
        ? " "
        : c;
    });
    return cutName(chars.join("").replace(/\s+/g, " ").trim(), MAX_POINT_NAME);
  }

  /** name of at most n characters, without a space at its end. */
  function cutName(name, n) {
    const chars = Array.from(name);
    return chars.length > n ? chars.slice(0, n).join("").trim() : name;
  }

  /**
   * The names of the loading points of tanks and stations, by their
   * names, as aircraft.PointNames makes them, as SkyDemonConnect names a
   * SkyDemon aircraft's of the sim's: { tanks, stations }, each as
   * loadingPointName makes it, "Tank 1" or "Station 2" for one without, by its
   * number, each once, the tanks first: one named as one before gets " 2",
   * " 3" and so on, its name cut to fit MAX_POINT_NAME with it.
   */
  function loadingPointNames(tanks, stations) {
    const taken = new Set();
    const named = (raw, kind, i) => {
      const n = loadingPointName(raw) || kind + " " + (i + 1);
      let out = n;
      for (let k = 2; taken.has(out); k++) {
        const suffix = " " + k;
        out = cutName(n, MAX_POINT_NAME - suffix.length) + suffix;
      }
      taken.add(out);
      return out;
    };
    return {
      tanks: tanks.map((t, i) => named(t, "Tank", i)),
      stations: stations.map((s, i) => named(s, "Station", i)),
    };
  }

  // The first row of seats, e.g. "Row 1" or "1st row", in a name as
  // kindOf and rowOf have it.
  const FIRST_ROW = /\b(row ?1|1st row|first row)\b/;

  /**
   * A station's or a load's name as kindOf and the others have it: in
   * lower case, its punctuation as spaces, one between words and one at
   * either end, so that words are told apart, e.g. "aft" not in
   * "aircraft", "pilot" not in "autopilot"; a number apart from the word
   * before, e.g. "seat 1" of "Seat1".
   */
  function seatWords(name) {
    return (
      " " +
      name
        .toLowerCase()
        .replace(/([a-z])(\d)/g, "$1 $2")
        .replace(/[._\-:&+/,()]+/g, " ")
        .replace(/\s+/g, " ")
        .trim() +
      " "
    );
  }

  /**
   * What kind of seat or hold a name is: pilot, front, rear-left,
   * rear-right, rear, passenger, baggage, or null. The first row, e.g.
   * "Row 1", is the front one, its left seat the pilot's, as in most
   * aircraft, unless behind: the names it is among, of the aircraft's
   * stations or SkyDemon's loads, have the pilot or the front seats
   * apart, as SkyDemon's DA40 has "Pilot", "Front Passenger" and "Row 1
   * Left", the row behind them; see frontApart. A pilot is the pilot's
   * also on the right, e.g. "Pilot (Right Front)", as in helicopters,
   * whose pilot sits right: the station is told by its name, and left or
   * right only matters for rows. A hook, sling or hoist is no hold.
   */
  function kindOf(name, behind) {
    const n = seatWords(name);
    if (TANK_NAME.test(n) || /\b(hook|sling|hoist)\b/.test(n)) {
      return null;
    }
    if (
      /\b(bags?|baggage|luggage|cargo|freight|hold|storage|nose cone)\b/.test(n)
    ) {
      return "baggage";
    }
    if (/\b(co ?pilot|first officer)\b/.test(n)) {
      return "front";
    }
    if (/\b(pilots?|captain)\b/.test(n)) {
      return "pilot";
    }
    if (/\bfront\b/.test(n)) {
      return "front";
    }
    const left = /\b(left|l)\b/.test(n);
    const right = /\b(right|r)\b/.test(n);
    if (!behind && FIRST_ROW.test(n)) {
      return left ? "pilot" : "front";
    }
    if (/\b(rear|rows?|back|aft|middle|bench)\b/.test(n)) {
      return left ? "rear-left" : right ? "rear-right" : "rear";
    }
    if (/\b(pass\w*|pax|seats?|jump ?seats?|occupants?)\b/.test(n)) {
      return "passenger";
    }
    return null;
  }

  /**
   * Whether names, of the aircraft's stations or SkyDemon's loads, have a
   * pilot's or a front seat's apart from the rows: see kindOf.
   */
  function frontApart(names) {
    return names.some((n) => {
      const kind = kindOf(n, true);
      return kind === "pilot" || kind === "front";
    });
  }

  /**
   * The row of seats a payload is for, as SkyDemon may plan a row as one:
   * "front" for the pilot and the seat beside, "rear" for the seats behind,
   * else null. A seat of its own isn't one, e.g. "Pilot" or "Row 1 Left";
   * two of them are, e.g. "Pilot & Instructor", "Pilots" or "Seats 1 & 2",
   * the first two the front ones. The first row is the front one unless
   * behind: see kindOf.
   */
  function rowOf(name, behind) {
    const n = seatWords(name);
    if (
      TANK_NAME.test(n) ||
      /\b(bags?|baggage|luggage|cargo|freight)\b/.test(n) ||
      /\b(left|l|right|r)\b/.test(n)
    ) {
      return null;
    }
    const seats = seatNumbers(name);
    if (seats.length >= 2) {
      return Math.min.apply(null, seats) <= 2 ? "front" : "rear";
    }
    // The pilot with another: "Pilot & passenger", "Pilot and co-pilot".
    const others = n.replace(/\bpilot\b/, "");
    if (
      (others !== n &&
        /\b(pass\w*|pax|co ?pilot|front|instructor|student|occupants?)\b/.test(
          others,
        )) ||
      /\b(pilots|crew)\b/.test(n) ||
      /\bfront (seats?|row|bench|passengers|occupants)\b/.test(n) ||
      (!behind && FIRST_ROW.test(n))
    ) {
      return "front";
    }
    if (
      /\b(rear|back|aft|middle) (seats|row|bench|passengers|occupants)\b/.test(
        n,
      ) ||
      /\b(row ?\d+|\d+[a-z]{2} row|row)( (seats|passengers|occupants))? $/.test(
        n,
      ) ||
      /\bbench\b/.test(n)
    ) {
      return "rear";
    }
    return null;
  }

  /** The number of the row a name has, e.g. 2 of "Row 2", else null. */
  function rowNumber(name) {
    const n = seatWords(name);
    const m = /\brow ?(\d+)\b/.exec(n) || /\b(\d+)[a-z]{2} row\b/.exec(n);
    return m ? Number(m[1]) : null;
  }

  /**
   * The numbers of the seats a name has, e.g. [1, 2] of "Seats 1 & 2" or
   * [3] of "Seat 3", else [].
   */
  function seatNumbers(name) {
    const m = /\bseats? (\d+(?: (?:and )?\d+)*) /.exec(seatWords(name));
    return m ? m[1].split(/ (?:and )?/).map(Number) : [];
  }

  // The kinds of station each row is split over, one station of each
  // entry, the first kind found: the pilot and the seat beside, else any
  // passenger's, or the two seats of a first row; behind, left and right,
  // else two rear ones.
  const ROW_KINDS = {
    front: [
      ["pilot", "front"],
      ["front", "passenger"],
    ],
    rear: [["rear-left"], ["rear-right"], ["rear"], ["rear"]],
  };

  /**
   * The free stations of the row of a load named name, one of each of
   * ROW_KINDS, those of the row it numbers first, e.g. Row 2's for "Row
   * 2", or the seats it numbers, e.g. "Seat 1" and "Seat 2" for "Seats 1
   * & 2": [] if fewer than two, as a row on one station is no row.
   */
  function rowStations(sim, row, name) {
    const free = sim.filter((x) => x.from.length === 0);
    const seats = seatNumbers(name);
    const numbered = [];
    for (const n of seats) {
      const s = free.find((x) => x.seat === n && !numbered.includes(x));
      if (s) {
        numbered.push(s);
      }
    }
    if (seats.length >= 2 && numbered.length === seats.length) {
      return numbered;
    }
    const number = rowNumber(name);
    const out = [];
    for (const kinds of ROW_KINDS[row]) {
      for (const kind of kinds) {
        const fits = (x) => x.kind === kind && !out.includes(x);
        const s =
          (number !== null && free.find((x) => fits(x) && x.row === number)) ||
          free.find(fits);
        if (s) {
          out.push(s);
          break;
        }
      }
      // A front row whose pilot's seat is taken, e.g. by a load "Pilot",
      // is the seat beside only: never one behind, e.g. "Passenger 3".
      if (row === "front" && (out.length === 0 || out[0].kind !== "pilot")) {
        break;
      }
    }
    return out.length >= 2 ? out.slice(0, 2) : [];
  }

  // The seats of each row that a load of the row empties: see rowPartners.
  const ROW_SEATS = {
    front: ["pilot", "front"],
    rear: ["rear-left", "rear-right", "rear"],
  };

  /**
   * The free stations of the row that a load of it, see rowOf, went onto,
   * placed: the seats beside, which the aircraft may hold an occupant of
   * its own on by default, e.g. a C172's pilot of 170 lb, which a row
   * planned as one replaces. Of the same row number where placed has
   * one; without, only the front row's, as the rear may be many rows.
   */
  function rowPartners(sim, row, placed) {
    const numbers = placed.map((s) => s.row).filter((r) => r !== null);
    if (numbers.length === 0 && row !== "front") {
      return [];
    }
    return sim.filter(
      (s) =>
        s.from.length === 0 &&
        ROW_SEATS[row].includes(s.kind) &&
        (numbers.length === 0 || numbers.includes(s.row)),
    );
  }

  // Where each kind goes, best first: the pilot onto a first row's seat in
  // an aircraft without a pilot's station, else the first seat of any
  // passenger's, e.g. "Seat 1" or "Left Seat"; a passenger last onto the
  // pilot's, e.g. "Row 1 Left" where no pilot is planned.
  const KIND_FALLBACK = {
    pilot: ["pilot", "front", "passenger"],
    front: ["front", "passenger", "pilot"],
    "rear-left": ["rear-left", "rear", "passenger"],
    "rear-right": ["rear-right", "rear", "passenger"],
    rear: ["rear", "rear-left", "rear-right", "passenger"],
    passenger: [
      "passenger",
      "front",
      "rear",
      "rear-left",
      "rear-right",
      "pilot",
    ],
    baggage: ["baggage"],
  };

  /**
   * A fuel amount of route's aircraft profile, in its fuel unit, as
   * gallons, a volume, as the aircraft check compares the fuel capacity,
   * see fuelCapacityText, and fullTanks the tanks: kg by SkyDemon's
   * density of its fuel, the profile's fuelKgPerL, as the sim's fuel
   * weight may be another fuel's, e.g. Jet A's for a diesel; without
   * one, by lbsPerGallon, see gallonsOf.
   * @param {number} amount
   * @param {ServerRoute} route
   * @param {number} lbsPerGallon
   */
  function profileGallons(amount, route, lbsPerGallon) {
    const density = route.profile ? Number(route.profile.fuelKgPerL) : NaN;
    if (route.fuelUnit === "kg" && density > 0) {
      return amount / density / LITRES_PER_GALLON;
    }
    return gallonsOf(amount, route.fuelUnit, lbsPerGallon);
  }

  /**
   * A fuel amount in unit, a route's fuel unit, "L" or "kg", as gallons,
   * the kg by lbsPerGallon, the aircraft's fuel weight, else Jet A's.
   */
  function gallonsOf(amount, unit, lbsPerGallon) {
    if (unit === "kg") {
      return (
        (amount * POUNDS_PER_KG) /
        (lbsPerGallon > 0 ? lbsPerGallon : DEFAULT_LBS_PER_GALLON)
      );
    }
    return amount / LITRES_PER_GALLON;
  }

  /**
   * Gallons as an amount in unit, a route's fuel unit or the unit it shows
   * fuel in, see shownUnit, the kg and lb by lbsPerGallon, as gallonsOf:
   * the reverse of gallonsOf.
   */
  function fuelIn(gallons, unit, lbsPerGallon) {
    const perGallon = lbsPerGallon > 0 ? lbsPerGallon : DEFAULT_LBS_PER_GALLON;
    switch (unit) {
      case "kg":
        return (gallons * perGallon) / POUNDS_PER_KG;
      case "lb":
        return gallons * perGallon;
      case "USG":
        return gallons;
      case "IG":
        return (gallons * LITRES_PER_GALLON) / LITRES_PER_IMPERIAL_GALLON;
      default:
        return gallons * LITRES_PER_GALLON;
    }
  }

  // What one of a route's fuel unit, of its amounts, is in each unit fuel
  // may be shown in, by the route's fuelShown: by volume or by mass, as
  // the unit, never across.
  const SHOWN_PER_UNIT = {
    L: { L: 1, USG: 1 / LITRES_PER_GALLON, IG: 1 / LITRES_PER_IMPERIAL_GALLON },
    kg: { kg: 1, lb: POUNDS_PER_KG },
  };

  /**
   * The unit a route shows its fuel in, SkyDemon's of its aircraft: "L",
   * "USG" or "IG" of fuel in litres, "kg" or "lb" of fuel in kg; its fuel
   * unit for any other, e.g. from an older SkyDemonConnect, which sends
   * none.
   * @param {ServerRoute} route
   */
  function shownUnit(route) {
    const unit = route.fuelUnit === "kg" ? "kg" : "L";
    const shown = String(route.fuelShown || "");
    return Object.prototype.hasOwnProperty.call(SHOWN_PER_UNIT[unit], shown)
      ? shown
      : unit;
  }

  /**
   * An amount of a route's fuel, in its fuel unit, in the unit it shows
   * fuel in, see shownUnit.
   * @param {ServerRoute} route
   */
  function shownAmount(amount, route) {
    const unit = route.fuelUnit === "kg" ? "kg" : "L";
    return amount * SHOWN_PER_UNIT[unit][shownUnit(route)];
  }

  /**
   * A fuel unit, a route's or one it shows fuel in, as the page shows it:
   * gal for US gallons, imp gal for imperial ones, kg, lb, else L.
   */
  function fuelUnitText(unit) {
    switch (unit) {
      case "kg":
      case "lb":
        return unit;
      case "USG":
        return "gal";
      case "IG":
        return "imp gal";
      default:
        return "L";
    }
  }

  /**
   * v to a tenth, with the thousands apart, see thousands, as every
   * amount of fuel shown: 1,250.0. Anything but a number is NaN, never
   * HTML.
   */
  function tenthText(v) {
    return Number(v)
      .toFixed(1)
      .replace(/^(-?)(\d+)/, (m, sign, whole) => sign + thousands(whole));
  }

  /**
   * An amount of fuel, as text, in unit, see fuelUnitText, with the notes
   * given in parentheses after it: 120.5 L (31.8 gal).
   */
  function withFuelUnit(text, unit, notes) {
    return (
      text +
      " " +
      fuelUnitText(unit) +
      (notes.length > 0 ? " (" + notes.join(", ") + ")" : "")
    );
  }

  /**
   * Gallons as the note after fuel shown in unit: none where it is shown
   * in gallons, US gal after imperial ones, else gal, as the sim has
   * them: 31.8 gal. per is "/h" of a burn, else "".
   */
  function gallonsNote(gallons, unit, per) {
    if (unit === "USG") {
      return [];
    }
    return [tenthText(gallons) + (unit === "IG" ? " US gal" : " gal") + per];
  }

  /**
   * Gallons as text in unit, see fuelIn, to a tenth, e.g. 120.5 L, with
   * the gallons after it with withGallons, see gallonsNote: 120.5 L (31.8
   * gal).
   */
  function fuelText(gallons, unit, lbsPerGallon, withGallons) {
    return withFuelUnit(
      tenthText(fuelIn(gallons, unit, lbsPerGallon)),
      unit,
      withGallons ? gallonsNote(gallons, unit, "") : [],
    );
  }

  /**
   * The fuel a route plans, all tanks together, in its unit: null without.
   * @param {ServerRoute} route
   */
  function plannedFuel(route) {
    const fuel = (route.loads || []).filter((l) => l.fuel);
    return fuel.length > 0
      ? fuel.reduce((sum, l) => sum + Number(l.amount), 0)
      : null;
  }

  /**
   * How SkyDemon's fuel and payload go into the aircraft:
   * - fuel: { gallons, volume, capacity, skyDemon, unusable,
   *   unusableShown, kgPerL, tanks: [{ simvar, gallons }], byName,
   *   unmatched, unnamed, assumed, unit, shown, lbsPerGallon }, null
   *   without fuel planned or tanks, volume the gallons planned as a
   *   volume, skyDemon and unusable those of its profile's capacity and
   *   unusable fuel, 0 without, see profileGallons, unusableShown the
   *   profile's unusable fuel in the unit shown, see shownAmount, kgPerL
   *   its fuel's density, 0 without, byName, unmatched and unnamed as
   *   fuelByName has them, assumed as assumedLitres, unit the route's,
   *   shown the unit it shows fuel in, see shownUnit, and lbsPerGallon
   *   the aircraft's;
   * - noTanks: whether fuel is planned but the aircraft has no tanks;
   * - stations: [{ index, name, kg, from: [load names] }];
   * - unplaced: payloads with no station of their kind;
   * - others: [{ index, name, kg }], the stations none of the plan goes
   *   onto with a payload of the aircraft's own, e.g. a copilot of 170 lb
   *   by default, kept as it is.
   * @param {ServerRoute} route
   */
  function loadPlan(route) {
    const payloads = (route.loads || []).filter((l) => !l.fuel);
    return Object.assign(fuelPlan(route), stationPlan(payloads));
  }

  /**
   * What a name says of the tanks it is, see TANK_KINDS: { kinds, side },
   * e.g. ["main"] of "Main Tanks" or "Left main tank", side "left" or
   * "right" of a name of one side only, e.g. "Left Main" or "L Tank",
   * else null.
   */
  function tankKinds(name) {
    const n = seatWords(name);
    const left = /\b(left|l|lh)\b/.test(n);
    const right = /\b(right|r|rh)\b/.test(n);
    return {
      kinds: Object.keys(TANK_KINDS).filter((k) => TANK_KINDS[k].test(n)),
      side: left === right ? null : left ? "left" : "right",
    };
  }

  /**
   * The tanks, of fuelByName's, a fuel load of name goes into: those of
   * its kinds, of its side where they have one, e.g. LEFT MAIN of "Left
   * Main" but CENTER of "Left Center"; of a name of a side only, e.g.
   * "Left Tank", that side's; else none.
   */
  function tanksOf(name, tanks) {
    const want = tankKinds(name);
    if (want.kinds.length === 0) {
      return want.side === null
        ? []
        : tanks.filter((t) => t.side === want.side);
    }
    return tanks.filter(
      (t) =>
        t.kinds.some((k) => want.kinds.includes(k)) &&
        (want.side === null || t.side === null || t.side === want.side),
    );
  }

  /**
   * SkyDemon's fuel loads, [{ name, amount, gallons }], the amount in the
   * route's unit, into the tanks of their names, groups simTanks', where
   * it plans more than one, as for an aircraft with mains and tips,
   * rather than all together into the groups in turn: { tanks: [{ simvar,
   * gallons }], every tank as fillTanks has them, byName: [{ name,
   * amount, gallons, tanks: [simvar], over, spilled }] }, over the
   * gallons more than its tanks hold, none below TINY_GAL, spilled the
   * part of it that went into the others, as fillTanks fills them, once
   * every load is in its own; the rest no tank holds. A route of an
   * aircraft made of the sim's, see loadingPointNames, whose every load
   * names a tank and every tank has one, goes tank by tank; any other by
   * the kinds and sides of the names, see tanksOf. Each load fills its
   * tanks as fillTanks does, group by group, e.g. a "Left Tank" the left
   * main before the left tip, within a group by what they still hold,
   * i.e. by their capacity unless another load shares one, the loads of
   * fewer tanks first. Where a load with fuel has no tanks, e.g.
   * "Auxiliary" in an aircraft without, none goes by name, so that no
   * fuel is lost: { unmatched: [names], unnamed }, each name once,
   * unnamed whether no tank has a kind, as the modular fuel system's
   * have none.
   */
  function fuelByName(loads, groups) {
    const all = [];
    const byGroup = groups.map((group) =>
      group.map((t) => {
        const tank = Object.assign(tankKinds(tankName(t.simvar)), {
          simvar: t.simvar,
          capacity: t.capacity,
          gallons: 0,
        });
        all.push(tank);
        return tank;
      }),
    );
    // gallons into tanks, of all, as fillTanks fills their groups, each
    // tank's capacity the room it still has: what went in.
    const fill = (tanks, gallons) => {
      const subsets = byGroup.map((g) => g.filter((t) => tanks.includes(t)));
      const into = fillTanks(
        subsets.map((g) =>
          g.map((t) => ({
            simvar: t.simvar,
            capacity: Math.max(0, t.capacity - t.gallons),
          })),
        ),
        gallons,
      );
      let placed = 0;
      subsets
        .reduce((flat, g) => flat.concat(g), [])
        .forEach((t, i) => {
          t.gallons += into[i].gallons;
          placed += into[i].gallons;
        });
      return placed;
    };
    const points = loadingPointNames(
      all.map((t) => tankName(t.simvar)),
      [],
    ).tanks;
    const names = new Set(loads.map((l) => l.name));
    const own =
      loads.every((l) => points.includes(l.name)) &&
      points.every((p) => names.has(p));
    const placed = loads.map((l) => ({
      name: l.name,
      amount: l.amount,
      gallons: l.gallons,
      tanks: own
        ? all.filter((t, i) => points[i] === l.name)
        : tanksOf(l.name, all),
      over: 0,
      spilled: 0,
    }));
    const unmatched = placed
      .filter((p) => p.gallons > 0 && p.tanks.length === 0)
      .map((p) => p.name);
    if (unmatched.length > 0) {
      return {
        unmatched: Array.from(new Set(unmatched)),
        unnamed: all.every((t) => t.kinds.length === 0),
      };
    }
    // The loads of fewer tanks first, e.g. "Left Main" before "Mains",
    // else in SkyDemon's order, so that the profile's order doesn't
    // matter. No stable sort in the sim's ES2017.
    const order = placed
      .map((p, i) => ({ p, i }))
      .sort((a, b) => a.p.tanks.length - b.p.tanks.length || a.i - b.i)
      .map((x) => x.p);
    for (const p of order) {
      const over = p.gallons - fill(p.tanks, p.gallons);
      p.over = over >= TINY_GAL ? over : 0;
    }
    for (const p of order) {
      p.spilled = fill(all, p.over);
    }
    return {
      tanks: all.map((t) => ({ simvar: t.simvar, gallons: t.gallons })),
      byName: placed.map((p) => ({
        name: p.name,
        amount: p.amount,
        gallons: p.gallons,
        tanks: p.tanks.map((t) => t.simvar),
        over: p.over,
        spilled: p.spilled,
      })),
    };
  }

  /**
   * The fuel and noTanks of a route's loadPlan.
   * @param {ServerRoute} route
   */
  function fuelPlan(route) {
    const amount = plannedFuel(route);
    if (amount === null) {
      return { fuel: null, noTanks: false };
    }
    const lbsPerGallon = SimVar.GetSimVarValue(
      "FUEL WEIGHT PER GALLON",
      "pounds",
    );
    const gallons = gallonsOf(amount, route.fuelUnit, lbsPerGallon);
    const groups = simTanks();
    // No flat(): the sim's engine is ES2017.
    const capacity = groups.reduce(
      (sum, group) => group.reduce((s, t) => s + t.capacity, sum),
      0,
    );
    if (!(capacity > 0)) {
      return { fuel: null, noTanks: true };
    }
    // Each load in its own amount, as SkyDemon saves each tank's.
    // Some, as plannedFuel found fuel in them.
    const loads = (route.loads || [])
      .filter((l) => l.fuel)
      .map((l) => {
        const amount = Number(l.amount) || 0;
        return {
          name: l.name,
          amount,
          gallons: gallonsOf(amount, route.fuelUnit, lbsPerGallon),
        };
      });
    const named = loads.length > 1 ? fuelByName(loads, groups) : {};
    // The profile's, in its unit, and as gallons as the aircraft check has
    // them.
    const own = (name) => {
      const v = (route.profile && Number(route.profile[name])) || 0;
      return v > 0 ? v : 0;
    };
    const profile = (name) => profileGallons(own(name), route, lbsPerGallon);
    return {
      fuel: {
        gallons,
        volume: profileGallons(amount, route, lbsPerGallon),
        capacity,
        skyDemon: profile("fuelCapacity"),
        unusable: profile("fuelUnusable"),
        unusableShown: shownAmount(own("fuelUnusable"), route),
        kgPerL: own("fuelKgPerL"),
        tanks: named.tanks || fillTanks(groups, gallons),
        byName: named.byName || null,
        unmatched: named.unmatched || [],
        unnamed: !!named.unnamed,
        assumed: assumedLitres(route),
        unit: route.fuelUnit,
        shown: shownUnit(route),
        lbsPerGallon,
      },
      noTanks: false,
    };
  }

  /**
   * The stations, unplaced and others of a loadPlan of payloads, a
   * route's loads but its fuel.
   */
  function stationPlan(payloads) {
    const stations = simCount("PAYLOAD STATION COUNT", MAX_STATIONS);
    const sim = [];
    for (let i = 1; i <= stations; i++) {
      const raw = simString("PAYLOAD STATION NAME:" + i);
      sim.push({ index: i, raw, name: stationName(raw), kg: 0, from: [] });
    }
    const behind = frontApart(
      sim.map((s) => s.raw).concat(sim.map((s) => s.name)),
    );
    for (const s of sim) {
      s.kind = kindOf(s.raw, behind) || kindOf(s.name, behind);
      const row = rowNumber(s.raw);
      s.row = row !== null ? row : rowNumber(s.name);
      const seats = seatNumbers(s.raw).concat(seatNumbers(s.name));
      s.seat = seats.length > 0 ? seats[0] : null;
    }
    const loadsBehind = frontApart(payloads.map((l) => l.name));
    // Each station's name as a SkyDemon aircraft made of the sim's names
    // its loading point, see loadingPointNames, after the tanks'. Where every
    // load is named so and every station has a load of its name, the
    // aircraft was made of this one: each goes onto the station of its name
    // first, as kinds and rows may tell them otherwise, e.g. "Row 3" as the
    // rear row of "Row 2". An aircraft of SkyDemon's own whose loads only
    // happen to be named as some stations, e.g. "Rear seats" of two, goes
    // by kind and row as before.
    const tanks = simTanks()
      .reduce((all, group) => all.concat(group), [])
      .map((t) => tankName(t.simvar));
    const points = loadingPointNames(
      tanks,
      sim.map((s) => s.name),
    ).stations;
    sim.forEach((s, i) => {
      s.point = points[i];
    });
    const loadNames = new Set(payloads.map((l) => l.name));
    const ownNames =
      payloads.every((l) => sim.some((s) => s.point === l.name)) &&
      sim.every((s) => loadNames.has(s.point));

    const unplaced = [];
    // The rows planned as one, as { row, name, placed }: see rowPartners.
    const rows = [];
    for (const load of payloads) {
      // A number, also should the route have none.
      const amount = Number(load.amount) || 0;
      const free = sim.filter((s) => s.from.length === 0);
      const named = free.find((s) => s.point === load.name);
      if (ownNames && named) {
        named.kg += amount;
        named.from.push(load.name);
        continue;
      }
      // A row of seats, split evenly over the row's stations.
      const row = rowOf(load.name, loadsBehind);
      const seats = row ? rowStations(sim, row, load.name) : [];
      if (seats.length > 0) {
        for (const s of seats) {
          s.kg += amount / seats.length;
          s.from.push(load.name);
        }
        rows.push({ row, name: load.name, placed: seats });
        continue;
      }

      const kind = kindOf(load.name, loadsBehind);
      const order = kind ? KIND_FALLBACK[kind] : [];
      const byKind = (/** @type {typeof sim} */ of) =>
        order.map((k) => of.find((s) => s.kind === k)).find(Boolean);
      // A station of its own first, else one shared, else the free one of
      // its very name, as a SkyDemon aircraft made of the sim's has them,
      // also one of no kind, e.g. "Station 3".
      const station = byKind(free) || byKind(sim) || named;
      if (!station) {
        if (amount > 0) {
          unplaced.push(load.name);
        }
        continue;
      }
      station.kg += amount;
      station.from.push(load.name);
      if (row) {
        rows.push({ row, name: load.name, placed: [station] });
      }
    }
    // Once all are placed, the seats beside a row's are emptied, of
    // nothing of the plan: see rowPartners.
    for (const r of rows) {
      for (const s of rowPartners(sim, r.row, r.placed)) {
        s.from.push(r.name);
      }
    }

    const others = [];
    for (const s of sim.filter((x) => x.from.length === 0)) {
      const lbs = SimVar.GetSimVarValue(
        "PAYLOAD STATION WEIGHT:" + s.index,
        "pounds",
      );
      if (lbs > PAYLOAD_TOLERANCE_LBS) {
        others.push({ index: s.index, name: s.name, kg: lbs / POUNDS_PER_KG });
      }
    }

    return {
      stations: sim
        .filter((s) => s.from.length > 0)
        .map((s) => ({ index: s.index, name: s.name, kg: s.kg, from: s.from })),
      unplaced,
      others,
    };
  }

  /**
   * Whether fuel, of a loadPlan, filled its tanks with what they don't
   * take of it, up to its unusable fuel, where the sim's tanks hold
   * SkyDemon's usable fuel to all of it, all as volumes, as the aircraft
   * check has them, see fuelCapacityText and profileGallons: the sim's
   * tanks may hold the usable fuel only, SkyDemon's all of it, e.g. the
   * C182T's 87 gal of SkyDemon's 92 gal, 5 gal unusable. Such full tanks
   * are as planned; those of a smaller aircraft than SkyDemon's aren't.
   * The tanks must also have spilled some of the sim's gallons: else the
   * volumes differ only by the two densities, e.g. kg of Jet by
   * SkyDemon's 0.80 kg/L and the sim's 6.7 lb/gal, of tanks filled in
   * part.
   */
  function fullTanks(fuel) {
    const placed = fuel.tanks.reduce((sum, t) => sum + t.gallons, 0);
    const left = fuel.volume - placed;
    return (
      capacityAgrees(fuel) &&
      fuel.gallons - placed > FUEL_TOLERANCE_GAL &&
      left > FUEL_TOLERANCE_GAL &&
      left <= fuel.unusable + FUEL_TOLERANCE_GAL
    );
  }

  /**
   * Whether the sim's tanks, of fuel of a loadPlan, hold SkyDemon's usable
   * fuel to all of it, as volumes, as the aircraft check has them, see
   * fuelCapacityText: false without SkyDemon's capacity.
   */
  function capacityAgrees(fuel) {
    return (
      fuel.skyDemon > 0 &&
      fuel.capacity >=
        (fuel.skyDemon - fuel.unusable) * (1 - CHECK_TOLERANCE) &&
      fuel.capacity <= fuel.skyDemon * (1 + CHECK_TOLERANCE)
    );
  }

  /**
   * Whether fuel, of a loadPlan, by mass, fills its tanks with some of the
   * sim's gallons left over, yet fits them as a volume, by SkyDemon's
   * density of its fuel, see profileGallons, as the aircraft check has
   * them: the sim's fuel is the lighter, e.g. Jet A's 6.7 lb/gal for
   * SkyDemon's diesel of 0.84 kg/L. Such full tanks hold all SkyDemon
   * plans, where they agree with its capacity, see capacityAgrees, and it
   * plans no more than that; fullTanks those that hold all but some of
   * its unusable fuel.
   */
  function fitsTanks(fuel) {
    const placed = fuel.tanks.reduce((sum, t) => sum + t.gallons, 0);
    return (
      capacityAgrees(fuel) &&
      fuel.gallons - placed > FUEL_TOLERANCE_GAL &&
      fuel.volume <= placed + FUEL_TOLERANCE_GAL &&
      fuel.volume <= fuel.skyDemon + FUEL_TOLERANCE_GAL
    );
  }

  /**
   * Whether the fuel is taken as litres for want of the aircraft, which the
   * route only refers to: it may be kg.
   * @param {ServerRoute} route
   */
  function assumedLitres(route) {
    return !!route.fuelUnitAssumed && route.fuelUnit !== "kg";
  }

  /**
   * A route's fuel and payload, as one text to tell them by: see the
   * EFB app's Loader.putIn.
   * @param {ServerRoute} route
   */
  function loadsKey(route) {
    return JSON.stringify([
      route.loads || [],
      route.fuelUnit || "",
      assumedLitres(route),
    ]);
  }

  /**
   * loadsKey as a number above 0, by which a route plugin tells the EFB
   * app the fuel and payload its set-up was to load, see
   * routeserver.SetupPlanParam: short, as each request has it.
   * @param {ServerRoute} route
   */
  function loadsNumber(route) {
    let n = 0;
    for (const c of loadsKey(route)) {
      n = (n * 31 + /** @type {number} */ (c.codePointAt(0))) % 4294967291;
    }
    return n + 1;
  }

  /**
   * Whether the set-up or a load again leaves out the planned fuel, see
   * loadsPlan. Only Load itself puts in fuel of an unknown unit.
   * @param {ServerRoute} route
   */
  function skipsFuel(route) {
    return assumedLitres(route) && plannedFuel(route) !== null;
  }

  // Said where the EFB app loaded, with Load or a load again of a route
  // saved again, as a set-up was to load.
  const LOAD_RUNS_WHY =
    "the app was loading them just then, so what it put in stays";
  // Why a set-up, or a load again, after a route plugin's set-up, which
  // left the app no record of the fuel and payload, loads none, see
  // CockpitSetup.loads.
  const NO_RECORD_WHY =
    "you may have changed them since the last set-up, so they stay";

  // Why a set-up, or a load again, loads none while the pilot has the fuel
  // and payload's own switch off, see CockpitSetup.loadsOn.
  const LOADS_OFF_WHY = "left to you, as their switch is off";

  // Said where the fuel unit is a guess.
  const ASSUMED_TEXT =
    "assumed litres: the aircraft is neither in the route nor in SkyDemon's Aircraft folder";

  // Why the fuel stays as it is at a stop, see CockpitSetup.keepsFuel.
  const KEPT_WHY = "Refuel at stops is off";

  /**
   * A loadPlan as the set-up, or a load again, loads it, see loadsPlan:
   * kept, its fuel where that aboard is kept, fuel null then.
   * @typedef {ReturnType<typeof loadPlan> & { kept?: ReturnType<typeof loadPlan>["fuel"] }} LoadsPlan
   */

  /** The stations of a plan's others, as text: Copilot 77 kg, … */
  function othersText(others) {
    return others.map((s) => s.name + " " + thousands(s.kg) + " kg").join(", ");
  }

  /**
   * Puts plan, of loadPlan, into the aircraft: the fuel into its tanks,
   * the payload onto its stations. The sim's SetSimVarValue answers with
   * a promise, also when it refuses or takes long: each is logged, and
   * what the aircraft holds is read back all the same, see loadedParts,
   * as some may be set. Never fails.
   */
  async function putLoads(plan) {
    const sets = [];
    const set = (name, unit, value) => {
      sets.push(
        within(
          Promise.resolve().then(() =>
            SimVar.SetSimVarValue(name, unit, value),
          ),
          SET_MS,
        ).catch((e) => {
          console.error(
            "[SkyDemonConnect] " + name + " not set: " + errorText(e),
          );
        }),
      );
    };
    if (plan.fuel) {
      for (const t of plan.fuel.tanks) {
        set(t.simvar, "gallons", t.gallons);
      }
    }
    for (const s of plan.stations) {
      set("PAYLOAD STATION WEIGHT:" + s.index, "pounds", s.kg * POUNDS_PER_KG);
    }
    await Promise.all(sets);
  }

  /**
   * What putting plan into the aircraft did, read back from it:
   * { parts, ok, fuel }, parts what it holds now, as plain text, fuel
   * whether its tanks hold plan's fuel as set. Some aircraft keep their
   * own fuel or payload and take none.
   */
  function loadedParts(plan) {
    const out = [];
    let ok = true;
    let fuelTaken = false;

    if (plan.kept) {
      const held = plan.kept.tanks.reduce(
        (sum, t) => sum + SimVar.GetSimVarValue(t.simvar, "gallons"),
        0,
      );
      out.push(
        "fuel " +
          fuelText(held, plan.kept.shown, plan.kept.lbsPerGallon, true) +
          ", kept: " +
          KEPT_WHY,
      );
    } else if (plan.fuel) {
      let held = 0;
      let set = 0;
      for (const t of plan.fuel.tanks) {
        held += SimVar.GetSimVarValue(t.simvar, "gallons");
        set += t.gallons;
      }
      // In the unit the route shows fuel in, as planned.
      const fuel = (gallons) =>
        fuelText(gallons, plan.fuel.shown, plan.fuel.lbsPerGallon, true);
      fuelTaken = Math.abs(held - set) <= FUEL_TOLERANCE_GAL;
      if (!fuelTaken) {
        ok = false;
        out.push(
          "the aircraft holds " +
            fuel(held) +
            " of fuel, not the " +
            fuel(set) +
            " set: it may manage its fuel itself",
        );
      } else if (fullTanks(plan.fuel) || fitsTanks(plan.fuel)) {
        // SkyDemon's by its own figures, by mass with their volumes, by its
        // density, after them: the volumes add up, the kg of the two
        // densities may not.
        const shown = plan.fuel.shown;
        const skyDemons = (amount, gallons) =>
          withFuelUnit(
            tenthText(amount),
            shown,
            plan.fuel.unit === "kg" ? gallonsNote(gallons, shown, "") : [],
          );
        const planned = fuelIn(
          plan.fuel.gallons,
          shown,
          plan.fuel.lbsPerGallon,
        );
        const unusable = skyDemons(plan.fuel.unusableShown, plan.fuel.unusable);
        // All of SkyDemon's fuel where the tanks hold it as a volume;
        // else its less its unusable fuel where that is what they hold;
        // else, short of SkyDemon's full, more than they hold by no more
        // than it.
        let why;
        if (fitsTanks(plan.fuel)) {
          why =
            "SkyDemon's " +
            withFuelUnit(tenthText(planned), shown, []) +
            " is " +
            tenthText(plan.fuel.volume) +
            " gal by its " +
            plan.fuel.kgPerL.toFixed(2) +
            " kg/L";
        } else if (
          Math.abs(plan.fuel.volume - plan.fuel.unusable - set) <=
          FUEL_TOLERANCE_GAL
        ) {
          why =
            "SkyDemon's " +
            skyDemons(planned, plan.fuel.volume) +
            " less its " +
            unusable +
            " unusable";
        } else {
          why =
            "SkyDemon's " +
            skyDemons(planned, plan.fuel.volume) +
            ", more than they hold by no more than its " +
            unusable +
            " unusable";
        }
        out.push("fuel " + fuel(set) + ", full: " + why);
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
    return { parts: out, ok, fuel: fuelTaken };
  }
  // ---- end shared: loads ----
