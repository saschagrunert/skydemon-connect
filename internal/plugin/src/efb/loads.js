  // ---- Fuel and payload --------------------------------------------------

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

  /** Gallons as an amount in unit: the reverse of gallonsOf. */
  function fuelIn(gallons, unit, lbsPerGallon) {
    if (unit === "kg") {
      return (
        (gallons * (lbsPerGallon > 0 ? lbsPerGallon : DEFAULT_LBS_PER_GALLON)) /
        POUNDS_PER_KG
      );
    }
    return gallons * LITRES_PER_GALLON;
  }

  /** A route's fuel unit as the page shows it: kg, else L. */
  function fuelUnitText(unit) {
    return unit === "kg" ? "kg" : "L";
  }

  /**
   * An amount of fuel, as text, in unit, a route's, with the notes given
   * in parentheses after it: 120.5 L (31.8 gal).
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
   * Gallons as text in unit, to a tenth, e.g. 120.5 L, with the gallons
   * after it with withGallons: 120.5 L (31.8 gal).
   */
  function fuelText(gallons, unit, lbsPerGallon, withGallons) {
    return withFuelUnit(
      fuelIn(gallons, unit, lbsPerGallon).toFixed(1),
      unit,
      withGallons ? [gallons.toFixed(1) + " gal"] : [],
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
   * The fuel a route plans for taxiing, in its unit: 0 without.
   * @param {ServerRoute} route
   */
  function taxiFuel(route) {
    return (route.performance && Number(route.performance.taxiFuel)) || 0;
  }

  /**
   * How long the fuel planned, less the taxi fuel, lasts at the cruise
   * burn of the planned level, in seconds: null without a burn or more
   * fuel than taxiing takes. As VATSIM's form has it, see vatsim.go's
   * endurance, which contract.test.js checks.
   * @param {ServerRoute} route
   */
  function enduranceOf(route) {
    const amount = plannedFuel(route);
    const cruise = cruiseAt(route.performance, plannedLevel(route));
    const taxi = taxiFuel(route);
    if (amount === null || !cruise || !(cruise.burn > 0) || !(amount > taxi)) {
      return null;
    }
    return ((amount - taxi) / cruise.burn) * 3600;
  }

  /**
   * How SkyDemon's fuel and payload go into the aircraft:
   * - fuel: { gallons, capacity, tanks: [{ simvar, gallons }], byName,
   *   unmatched, unnamed, assumed, unit, lbsPerGallon }, null without
   *   fuel planned or tanks, byName, unmatched and unnamed as fuelByName
   *   has them, assumed as assumedLitres, unit the route's and
   *   lbsPerGallon the aircraft's;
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
   * Whether SkyDemon's mass or fuel capacity a and the sim's b differ by
   * more than CHECK_TOLERANCE.
   */
  function differ(a, b) {
    return Math.abs(a - b) > CHECK_TOLERANCE * Math.max(a, b);
  }

  /** A mass in kg as text, whole: 795 kg. */
  function kgText(kg) {
    return Math.round(kg) + " kg";
  }

  /**
   * Where SkyDemon's aircraft, the route's, and the sim's differ, as plain
   * text, [] where they agree: the empty weight, the maximum mass and the
   * envelope's highest, and the fuel capacity, each only where both say
   * one. The loading points and stations aren't, as the page's fuel and
   * payload show which go where; nor are lever arms: SkyDemon's and the
   * sim's datums differ.
   * @param {ServerRoute} route
   */
  function aircraftCheck(route) {
    const out = [];
    /** @type {Partial<ServerProfile>} */
    const p = route.profile || {};
    const kg = (name) => SimVar.GetSimVarValue(name, "pounds") / POUNDS_PER_KG;

    const empty = kg("EMPTY WEIGHT");
    const emptyKg = Number(p.emptyKg);
    if (emptyKg > 0 && empty > 0 && differ(emptyKg, empty)) {
      out.push(
        "SkyDemon's empty weight " +
          kgText(emptyKg) +
          ", the sim's " +
          kgText(empty),
      );
    }

    const max = kg("MAX GROSS WEIGHT");
    const maxKg = Number(p.maxKg);
    const envelopeKg = Number(p.envelopeMaxKg);
    const maxDiffers = maxKg > 0 && max > 0 && differ(maxKg, max);
    if (maxDiffers) {
      out.push(
        "SkyDemon's maximum mass " +
          kgText(maxKg) +
          ", the sim's " +
          kgText(max),
      );
    }
    // Unless the maximum mass said as much.
    if (
      envelopeKg > 0 &&
      max > 0 &&
      differ(envelopeKg, max) &&
      !(maxDiffers && !differ(envelopeKg, maxKg))
    ) {
      out.push(
        "SkyDemon's envelope up to " +
          kgText(envelopeKg) +
          ", the sim's maximum mass " +
          kgText(max),
      );
    }

    const fuel = fuelCapacityText(route, p);
    if (fuel) {
      out.push(fuel);
    }
    return out;
  }

  /**
   * Where SkyDemon's fuel capacity, of its profile p, and the sim's tanks
   * differ, as text, else "". They are compared as volumes: fuel by mass by
   * SkyDemon's density of its fuel, both sides, as the sim's fuel weight
   * may be another fuel's, e.g. Jet A's for a diesel. The sim's capacity
   * may count the unusable fuel or not: it agrees anywhere from SkyDemon's
   * usable fuel to all its tanks hold. Fuel in assumed litres, see
   * assumedLitres, isn't compared: it may be kg.
   * @param {ServerRoute} route
   */
  function fuelCapacityText(route, p) {
    const capacity = Number(p.fuelCapacity);
    const byMass = fuelUnitText(route.fuelUnit) === "kg";
    const density = Number(p.fuelKgPerL);
    if (!(capacity > 0) || (byMass && !(density > 0)) || assumedLitres(route)) {
      return "";
    }
    const gallons = simTanks().reduce(
      (sum, group) => group.reduce((s, t) => s + t.capacity, sum),
      0,
    );
    if (!(gallons > 0)) {
      return "";
    }
    // In litres, and SkyDemon's in its unit.
    const toLitres = byMass ? 1 / density : 1;
    const litres = gallons * LITRES_PER_GALLON;
    // No more than the capacity, as SkyDemonConnect sends it.
    const usable = capacity - (Number(p.fuelUnusable) || 0);
    if (
      litres >= usable * toLitres * (1 - CHECK_TOLERANCE) &&
      litres <= capacity * toLitres * (1 + CHECK_TOLERANCE)
    ) {
      return "";
    }
    return (
      "SkyDemon's fuel capacity " +
      withFuelUnit(
        amountText(capacity),
        route.fuelUnit,
        usable < capacity ? [amountText(usable) + " usable"] : [],
      ) +
      ", the sim's " +
      withFuelUnit((litres / toLitres).toFixed(1), route.fuelUnit, [
        gallons.toFixed(1) + " gal",
      ])
    );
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
    return {
      fuel: {
        gallons,
        capacity,
        tanks: named.tanks || fillTanks(groups, gallons),
        byName: named.byName || null,
        unmatched: named.unmatched || [],
        unnamed: !!named.unnamed,
        assumed: assumedLitres(route),
        unit: route.fuelUnit,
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
    const stations = SimVar.GetSimVarValue("PAYLOAD STATION COUNT", "number");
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
    const tanks = [];
    for (const group of simTanks()) {
      for (const t of group) {
        tanks.push(tankName(t.simvar));
      }
    }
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
      const own = ownNames
        ? sim.find((s) => s.from.length === 0 && s.point === load.name)
        : null;
      if (own) {
        own.kg += amount;
        own.from.push(load.name);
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
      // A station of its own first, else one shared.
      /** @type {(typeof sim)[number] | null | undefined} */
      let station = null;
      for (const k of order) {
        station = sim.find((s) => s.kind === k && s.from.length === 0);
        if (station) {
          break;
        }
      }
      if (!station) {
        for (const k of order) {
          station = sim.find((s) => s.kind === k);
          if (station) {
            break;
          }
        }
      }
      // Else the free station of its very name, as a SkyDemon aircraft
      // made of the sim's has them, also one of no kind, e.g. "Station 3".
      if (!station) {
        station =
          sim.find((s) => s.from.length === 0 && s.point === load.name) || null;
      }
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
   * Whether the fuel is taken as litres for want of the aircraft, which the
   * route only refers to: it may be kg.
   * @param {ServerRoute} route
   */
  function assumedLitres(route) {
    return !!route.fuelUnitAssumed && route.fuelUnit !== "kg";
  }

  // Said where the fuel unit is a guess.
  const ASSUMED_TEXT =
    "assumed litres: the aircraft is neither in the route nor in SkyDemon's Aircraft folder";

  /**
   * loadPlan, or nothing to load where the aircraft can't tell, as the page
   * shows it: with differences, where SkyDemon's aircraft and the sim's
   * differ, see aircraftCheck, [] where it can't tell. quiet: failures
   * aren't logged.
   * @param {ServerRoute} route
   * @param {boolean} [quiet]
   */
  function safeLoadPlan(route, quiet) {
    let plan;
    try {
      plan = loadPlan(route);
    } catch (e) {
      if (!quiet) {
        console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
      }
      plan = {
        fuel: null,
        noTanks: false,
        stations: [],
        unplaced: [],
        others: [],
      };
    }
    try {
      plan.differences = aircraftCheck(route);
    } catch (e) {
      if (!quiet) {
        console.error("[SkyDemonConnect] aircraft check: " + errorText(e));
      }
      plan.differences = [];
    }
    return plan;
  }
