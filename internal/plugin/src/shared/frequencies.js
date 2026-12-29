  // ---- shared: frequencies ----
  /**
   * The ICAO type of a facility, by its IcaoValue, else by its ICAO
   * string's first character: "V" for a VOR, "N" for an NDB, "A" for an
   * airport.
   */
  function icaoType(fac) {
    const v = icaoValueOf(fac);
    return v ? String(v.type) : String((fac && fac.icao) || "").charAt(0);
  }

  // The VorTypes without a VOR to tune, by what they are: a DME alone, a
  // TACAN and an ILS.
  const NO_VOR_TYPES = new Map([
    [3, "a DME"],
    [4, "a TACAN"],
    [6, "an ILS"],
  ]);

  /**
   * Whether fac, the facility of a route's point, is a VOR the NAV radios
   * tune, on a frequency of theirs.
   */
  function tunableVor(fac) {
    const f = fac ? Number(fac.freqMHz) : NaN;
    return (
      icaoType(fac) === "V" &&
      f >= NAV_MIN_MHZ &&
      f < NAV_MAX_MHZ &&
      !NO_VOR_TYPES.has(fac.type)
    );
  }

  /** The frequency of fac, a VOR, in MHz, to 10 kHz. */
  function vorMhz(/** @type {any} */ fac) {
    return Math.round(Number(fac.freqMHz) * 100) / 100;
  }

  /**
   * Whether mhz is a localizer's: 108.10 to 111.95, its tenths odd.
   * @param {number} mhz
   */
  function localizerMhz(mhz) {
    const tenths = Math.floor(mhz * 10 + 0.01);
    return tenths > 1080 && tenths < 1120 && tenths % 2 === 1;
  }

  /**
   * Why the route's point p, its nth, a radio aid, gives the NAV radios
   * no VOR, fac the sim's facility of it, null for none, e.g. as the
   * sim's search found no VOR or NDB there, or didn't answer: "point 12
   * RDG: " and "loaded as a user waypoint", "a TACAN, no VOR", "no
   * frequency" or "frequency 114700, not a NAV one", as read, to 3
   * decimals; "" for a VOR to tune,
   * or an NDB, which is the ADF's. n counts from 1, as SkyDemonConnect's
   * log and the plugin's own do, see nearestFix, from the departure. The
   * point is named by the sim's ident, else by its own for the avionics,
   * ServerPoint's ident, if any: its name comes with it, or not at all.
   * @param {ServerPoint} p
   */
  function vorMiss(p, n, fac) {
    const type = fac ? icaoType(fac) : "U";
    if (type === "N" || tunableVor(fac)) {
      return "";
    }
    const id = type === "V" ? ident(fac) : p.ident;
    const point = "point " + n + (id ? " " + id : "") + ": ";
    if (!fac) {
      return point + "loaded as a user waypoint";
    }
    // A radio aid's facility is a VOR or an NDB: another type would be
    // icaoType's misreading of it, said as the type it read.
    if (type !== "V") {
      return point + "no VOR (ICAO type " + JSON.stringify(type) + ")";
    }
    if (NO_VOR_TYPES.has(fac.type)) {
      return point + NO_VOR_TYPES.get(fac.type) + ", no VOR";
    }
    const f = Number(fac.freqMHz);
    return Number.isFinite(f) && f > 0
      ? point + "frequency " + Number(f.toFixed(3)) + ", not a NAV one"
      : point + "no frequency";
  }

  // How many radio aids noVorText tells of, the line kept short: the
  // set-up's text for SkyDemonConnect ends at the first line that
  // doesn't fit, see setupDoneText.
  const NO_VOR_MAX = 2;

  /**
   * Why route has no VOR the NAV radios tune, fixes the sim's facilities
   * of its points after the first, see SetupFor: why each of its radio
   * aids after the first gives none, see vorMiss, up to NO_VOR_MAX of
   * them, and how many more, else "no VOR on the route".
   * @param {ServerRoute} route
   * @param {any[]} fixes
   */
  function noVorText(route, fixes) {
    const why = [];
    route.points.forEach((p, i) => {
      // The route plugin's fixes end before an airport at the end.
      if (i === 0 || i > fixes.length || !isRadioAid(p)) {
        return;
      }
      const miss = vorMiss(p, i + 1, fixes[i - 1]);
      if (miss) {
        why.push(miss);
      }
    });
    if (why.length === 0) {
      return "no VOR on the route";
    }
    const more = why.length - NO_VOR_MAX;
    return (
      why.slice(0, NO_VOR_MAX).join("; ") +
      (more > 0 ? "; and " + count(more, "more radio aid") : "")
    );
  }

  /**
   * Whether fac, the facility of a route's point, is an NDB the ADF
   * tunes: an NDB's freqMHz is in kHz.
   */
  function tunableNdb(fac) {
    const f = fac ? Number(fac.freqMHz) : NaN;
    return icaoType(fac) === "N" && f >= ADF_MIN_KHZ && f <= ADF_MAX_KHZ;
  }

  /**
   * The VORs and NDBs of fixes, the facilities of a route's points after
   * the first, null for none, in their order, each once: { vors, ndbs }.
   */
  function routeNavaids(fixes) {
    const vors = [];
    const ndbs = [];
    const seen = new Set();
    for (const fac of fixes) {
      const kind = tunableVor(fac) ? vors : tunableNdb(fac) ? ndbs : null;
      if (kind && !seen.has(icaoOf(fac))) {
        seen.add(icaoOf(fac));
        kind.push(fac);
      }
    }
    return { vors, ndbs };
  }

  // The kinds of an airport's frequencies, FacilityFrequencyType's,
  // should an older framework not export them.
  const FREQUENCY =
    sdk.FacilityFrequencyType ||
    /** @type {typeof sdk.FacilityFrequencyType} */ ({
      ATIS: 1,
      Multicom: 2,
      Unicom: 3,
      CTAF: 4,
      Ground: 5,
      Tower: 6,
      Clearance: 7,
      Approach: 8,
      Departure: 9,
      Center: 10,
      FSS: 11,
      AWOS: 12,
      ASOS: 13,
    });

  /**
   * The frequency in MHz that mhz, a COM radio's value, tunes, by how
   * 8.33 kHz channels are named: in each block of 25 kHz, from B, the
   * 25 kHz channel B and the 8.33 kHz channels B+5, B+10 and B+15 tune
   * B, B, B+8.33 and B+16.67, e.g. 135.155 tunes 135.150, 132.130
   * 132.125 and 135.160 135.1583. Any other value, e.g. B+20, which
   * names no channel, tunes itself.
   * @param {number} mhz
   */
  function comFrequency(mhz) {
    const khz = Math.round(mhz * 1000);
    const off = khz % 25;
    const tunes = [0, 0, 25 / 3, 50 / 3][off / 5];
    return Math.abs(mhz * 1000 - khz) < 0.01 && tunes !== undefined
      ? (khz - off + tunes) / 1000
      : mhz;
  }

  /**
   * Whether a and b, COM radios' values, are the same frequency: they
   * tune the same, see comFrequency, e.g. 135.150 and the 8.33 kHz
   * channel 135.155, but not 135.160.
   * @param {number} a
   * @param {number} b
   */
  function sameComFrequency(a, b) {
    return Math.abs(comFrequency(a) - comFrequency(b)) < COM_SAME_MHZ;
  }

  /**
   * Whether mhz, a COM radio's value, is on the 25 kHz grid: one of 8.33
   * kHz spacing is not, e.g. 135.155 or 135.160.
   * @param {number} mhz
   */
  function onComGrid(mhz) {
    return Math.abs(mhz * 40 - Math.round(mhz * 40)) < 0.0004;
  }

  /**
   * The value of mhz, one of an airport's frequencies, of all, the
   * values of all of them, as the station publishes it: where the sim's
   * data lists it twice, on the 25 kHz grid and as an 8.33 kHz channel
   * of the same frequency, see sameComFrequency, as at EDAQ its Tower
   * 135.150 and its FSS 135.155, the channel's, 135.155; else mhz.
   * @param {number} mhz
   * @param {number[]} all
   */
  function publishedChannel(mhz, all) {
    const channel = onComGrid(mhz)
      ? all.find((m) => !onComGrid(m) && sameComFrequency(m, mhz))
      : undefined;
    return channel === undefined ? mhz : channel;
  }

  /**
   * The frequencies of airport, a facility of the sim's, of a kind, see
   * FREQUENCY, of any without type, that the COM radios tune, in the
   * sim's order: { mhz, name, type }, name the sim's, e.g. "ATIS DEP",
   * "" without; none without the airport's frequencies. mhz is the
   * published channel, see publishedChannel, of those the radios tune:
   * EDAQ's Tower 135.150 is 135.155.
   * @param {any} airport
   * @param {number} [type]
   */
  function airportFrequencies(airport, type) {
    /** @type {{ mhz: number, name: string, type: number }[]} */
    const all = [];
    for (const f of (airport && airport.frequencies) || []) {
      const mhz = Number(f && f.freqMHz);
      if (f && mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ) {
        all.push({ mhz, name: String(f.name || ""), type: f.type });
      }
    }
    const values = all.map((f) => f.mhz);
    return all
      .filter((f) => type === undefined || f.type === type)
      .map((f) => Object.assign(f, { mhz: publishedChannel(f.mhz, values) }));
  }

  /**
   * The first frequency of airport of a kind, see airportFrequencies, in
   * MHz: NaN without one.
   */
  function airportFrequency(airport, type) {
    const f = airportFrequencies(airport, type)[0];
    return f ? f.mhz : NaN;
  }

  /**
   * What the sim's data has of airport's frequencies, for the log: e.g.
   * "EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground
   * APRON 121.705, Tower TOWER N 118.705", each by its kind as
   * FacilityFrequencyType names it, the sim's name, if any, and its
   * frequency, of all the COM radios tune, in the sim's order, at most
   * FREQS_MAX characters, those that don't fit counted, e.g. "and 4
   * more"; without any, e.g. "EDXY has no COM frequencies in the sim";
   * "" without airport. It tells what the set-up picks from, see
   * departureCalls and airportAtis.
   */
  function frequencyList(airport) {
    const kinds = /** @type {Record<string, unknown>} */ (
      /** @type {unknown} */ (FREQUENCY)
    );
    /** @type {string[]} */
    const all = [];
    for (const f of (airport && airport.frequencies) || []) {
      const mhz = Number(f && f.freqMHz);
      if (!f || !(mhz >= COM_MIN_MHZ && mhz < COM_MAX_MHZ)) {
        continue;
      }
      const kind =
        Object.keys(kinds).find((k) => kinds[k] === f.type) || "type " + f.type;
      const name = String(f.name || "").trim();
      all.push(kind + (name ? " " + name : "") + " " + comText(mhz));
    }
    if (!airport) {
      return "";
    }
    if (all.length === 0) {
      return ident(airport) + " has no COM frequencies in the sim";
    }
    const head = ident(airport) + "'s frequencies in the sim: ";
    // Room for the count of those left out, e.g. ", and 99 more".
    const room = FREQS_MAX - 16;
    let text = head;
    let n = 0;
    for (const f of all) {
      const next = text + (n > 0 ? ", " : "") + f;
      if (next.length > room) {
        break;
      }
      text = next;
      n++;
    }
    return n < all.length ? text + ", and " + (all.length - n) + " more" : text;
  }

  /** A COM frequency as the radios show it: 121.855. */
  function comText(mhz) {
    return mhz.toFixed(3);
  }

  /** A NAV frequency as the radios show it: 115.00. */
  function navText(mhz) {
    return mhz.toFixed(2);
  }

  /** An ADF frequency in kHz as the radios show it: 340, or 340.5. */
  function adfText(khz) {
    return Number.isInteger(khz) ? String(khz) : khz.toFixed(1);
  }

  /** n, whole, as BCD32, its decimal digits as hex digits. */
  function bcd32(n) {
    return parseInt(String(Math.round(n)), 16);
  }
  // ---- end shared: frequencies ----
