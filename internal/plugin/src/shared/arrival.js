  // ---- shared: arrival ----
  /**
   * What the arrival presets tell, see CockpitSetup.arrive: line, all of
   * it, for the EFB's notification, the page and the log; summary, for
   * the MFD, see arrivalSummary; ok where the aircraft took all it set,
   * as the set-up counts it, see readStep.
   * @typedef {{ line: string, summary: string, ok: boolean }} ArrivalTold
   */

  /**
   * What keys a route's destination, its last point p, for the arrival
   * presets once a destination: its position alone, never the sim's
   * code of it, which SkyDemonConnect may serve with one answer and not
   * with another, e.g. before MSFS gave it its airports.
   * @param {ServerPoint} p
   */
  function arrivalKey(p) {
    return p.lat.toFixed(3) + "," + p.lon.toFixed(3);
  }

  /**
   * The sim's METAR at airport, by loader's getMetar, within SEARCH_MS:
   * null where the framework has none, or gives none, which is logged.
   * Never fails.
   * @param {FacilityLoader} loader
   * @param {any} airport
   */
  async function destinationMetar(loader, airport) {
    if (typeof loader.getMetar !== "function") {
      return null;
    }
    try {
      const metar = await within(
        Promise.resolve().then(() => loader.getMetar(airport)),
        SEARCH_MS,
      );
      return metar || null;
    } catch (e) {
      console.error(
        "[SkyDemonConnect] no METAR of " + ident(airport) + ": " + errorText(e),
      );
      return null;
    }
  }

  /**
   * The COM radios' standby for the arrival at airport, the route's
   * destination in the sim, see CockpitSetup.arrive: COM1's to the first
   * frequency called inbound, see arrivalCall, COM2's to its ATIS for
   * arrivals, see arrivalAtis. Only standby: the active frequencies stay
   * as they are, for the pilot to flip-flop. A radio the aircraft lacks,
   * or the airport's frequency of it, is left out, which skipped says.
   * One the COM radios hold already, an active or a standby, see
   * comTuned, by now, what the aircraft holds, is left out too, told as
   * tuned, see ArrivalTuned, e.g. after ATC handed the aircraft to the
   * Approach; and a standby that holds the other of the two, also of a
   * radio the aircraft lacks, is never set, so that what the pilot set
   * for the next call stays: the one for it goes on the other radio's
   * standby then, whose own is tuned,
   * e.g. the ATIS on COM1's with the Approach on COM2's, else it is
   * left out, which skipped says. Returns the arrival's parts, COM1's
   * call first, each a step, pushed to steps, or tuned; a step's line is
   * the arrival's part of it, e.g. "COM1 standby Approach 120.855". The
   * call is openaip, openAIP's FIS, see openaipFis, where the airport's
   * data in the sim has neither a call nor a FIS, null without. vfr: the
   * route's rules, which order the calls.
   * @param {any} airport
   * @param {boolean} vfr
   * @param {SetupStep[]} steps
   * @param {string[]} skipped
   * @param {Record<string, number>} now
   * @param {{ mhz: number } | null} [openaip]
   * @returns {{ step?: SetupStep, tuned?: ArrivalTuned }[]}
   */
  function arrivalSteps(airport, vfr, steps, skipped, now, openaip) {
    const has = (/** @type {number} */ n) =>
      !!SimVar.GetSimVarValue("COM AVAILABLE:" + n, "bool");
    /** @type {{ n: number, f: { mhz: number, what: string, part: string, of?: string } }[]} */
    const wants = [];
    const call = arrivalCall(airport, vfr, openaip || null);
    const atis = arrivalAtis(airport);
    // Both, also for a radio the aircraft lacks, as a standby that holds
    // either stays; the ATIS once, where it is the call's frequency too.
    const both = [call, atis].filter(
      (f, i) => f && !(i === 1 && call && sameComFrequency(f.mhz, call.mhz)),
    );
    if (!has(1)) {
      skipped.push("COM1 standby not preset: no COM1");
    } else if (!call) {
      skipped.push(
        "COM1 standby not preset: no Approach, Tower, CTAF, Unicom, Multicom or FIS in the sim's airport data, nor openAIP's FIS",
      );
    } else {
      wants.push({ n: 1, f: call });
    }
    if (!has(2)) {
      skipped.push("COM2 standby not preset: no COM2");
    } else if (!atis) {
      skipped.push(
        "COM2 standby not preset: no ATIS in the sim's airport data",
      );
    } else if (both.includes(atis)) {
      wants.push({ n: 2, f: atis });
    } else {
      skipped.push(
        "COM2 standby not preset: the " +
          atis.part +
          " is on the call's frequency",
      );
    }
    // The one of both radio n's standby holds, if any.
    const holds = (/** @type {number} */ n) => {
      const got = Number(now["com" + n + "s"]);
      return has(n) && got > 0
        ? both.find((f) => !!f && sameComFrequency(got, f.mhz))
        : undefined;
    };
    /** @type {{ step?: SetupStep, tuned?: ArrivalTuned }[]} */
    const items = [];
    for (const { n, f } of wants) {
      // A FIS's lines say where it came from, with openAIP's credit.
      const from = f.of ? " " + f.of : "";
      const on = comTuned(f.mhz, now, has);
      if (on) {
        // As the radio shows it, where that differs, e.g. a 25 kHz
        // radio's 120.850 for the channel 120.855.
        const as =
          Math.abs(on.got - f.mhz) < COM_SAME_MHZ
            ? ""
            : " (as " + comText(on.got) + ")";
        items.push({
          tuned: {
            line:
              f.what +
              " " +
              comText(f.mhz) +
              from +
              " on " +
              on.radio +
              " already" +
              as,
            part: f.part,
            mhz: f.mhz,
          },
        });
        continue;
      }
      const held = holds(n);
      const other = 3 - n;
      const to = !held ? n : has(other) && !holds(other) ? other : 0;
      if (held && !to) {
        skipped.push(
          "COM" +
            n +
            " standby not preset with " +
            f.what +
            " " +
            comText(f.mhz) +
            from +
            ": it holds the " +
            held.what +
            " " +
            comText(held.mhz),
        );
        continue;
      }
      const what = "COM" + to + " standby " + f.what + " " + comText(f.mhz);
      const step = {
        key: "com" + to + "s",
        want: f.mhz,
        set: keySetter(
          to === 1 ? "K:COM_STBY_RADIO_SET_HZ" : "K:COM2_STBY_RADIO_SET_HZ",
          "Hz",
          Math.round(f.mhz * 1000) * 1000,
        ),
        group: "ARR",
        part: f.part,
        label: "COM" + to + " STBY",
        keeper: "radio",
        what,
        text: comText,
        line: what + from,
        notTaken: what + " not taken by this aircraft",
      };
      steps.push(step);
      items.push({ step });
    }
    return items;
  }

  /**
   * Where mhz, an arrival frequency, is on the COM radios already, by
   * now, what the aircraft holds, see CockpitSetup.values: { radio, got },
   * radio "COM1" or "COM2", an active, before "COM1 standby" or "COM2
   * standby", got what it holds, the same frequency, see
   * sameComFrequency, e.g. 135.150 for the channel 135.155; null where
   * none holds it. Only a radio the aircraft has, by has.
   * @param {number} mhz
   * @param {Record<string, number>} now
   * @param {(n: number) => boolean} has
   */
  function comTuned(mhz, now, has) {
    for (const [key, n, side] of /** @type {[string, number, string][]} */ ([
      ["com1", 1, ""],
      ["com2", 2, ""],
      ["com1s", 1, " standby"],
      ["com2s", 2, " standby"],
    ])) {
      const got = Number(now[key]);
      if (has(n) && got > 0 && sameComFrequency(got, mhz)) {
        return { radio: "COM" + n + side, got };
      }
    }
    return null;
  }

  /**
   * An arrival frequency the COM radios hold already, see arrivalSteps:
   * line, as the arrival's line says it, e.g. "Approach 120.855 on COM1
   * already", or "Approach 120.855 on COM2 already (as 120.850)"; part,
   * as the MFD's line names it, e.g. "APP", and mhz, see arrivalSummary.
   * @typedef {{ line: string, part: string, mhz: number }} ArrivalTuned
   */

  /**
   * The frequency of airport the pilot calls first inbound, for COM1's
   * standby: its Approach, the arrival radar, else its Tower, each the
   * first of its kind of airportFrequencies, else its own station, see
   * fieldStation, which of a VFR route, vfr, goes before the Approach at
   * a field of that alone, see fieldAlone, as the pilot tells the traffic
   * there; else its FIS, see fisFrequencies, the first, else openaip,
   * openAIP's, see openaipFis, null for none:
   * { mhz, what, part, of }, what as the lines say it, part as the MFD's
   * line does, of, of a FIS, where it came from, as its line says it,
   * e.g. "of the sim's airport data"; null without.
   * @param {any} airport
   * @param {boolean} vfr
   * @param {{ mhz: number } | null} [openaip]
   * @returns {{ mhz: number, what: string, part: string, of?: string } | null}
   */
  function arrivalCall(airport, vfr, openaip) {
    const station = fieldStation(airport);
    if (station && vfr && fieldAlone(airport)) {
      return station;
    }
    const approach = airportFrequency(airport, FREQUENCY.Approach);
    if (approach > 0) {
      return { mhz: approach, what: "Approach", part: "APP" };
    }
    const tower = airportFrequency(airport, FREQUENCY.Tower);
    if (tower > 0) {
      return { mhz: tower, what: "Tower", part: "TWR" };
    }
    if (station) {
      return station;
    }
    const own = fisFrequencies(airport)[0];
    if (own) {
      return {
        mhz: own.mhz,
        what: "FIS",
        part: "FIS",
        of: "of the sim's airport data",
      };
    }
    return openaip
      ? { mhz: openaip.mhz, what: "FIS", part: "FIS", of: OPENAIP_PART }
      : null;
  }

  /**
   * The ATIS of airport for arrivals, for COM2's standby, of
   * airportFrequencies: one the sim names an arrival's, else one of
   * neither, else a departure's, each the first, see atisKind, one of
   * both, e.g. "ARR/DEP ATIS", an arrival's: { mhz, what, part }, what
   * as the lines say it, e.g. "arrival ATIS"; without one its AWOS or
   * ASOS, see weatherStation, null without.
   */
  function arrivalAtis(airport) {
    const all = airportFrequencies(airport, FREQUENCY.ATIS).map((f) => {
      const kind = atisKind(f.name, "arrival");
      return { mhz: f.mhz, kind, what: kind ? kind + " ATIS" : "ATIS" };
    });
    for (const kind of ["arrival", "", "departure"]) {
      const f = all.find((x) => x.kind === kind);
      if (f) {
        return { mhz: f.mhz, what: f.what, part: "ATIS" };
      }
    }
    return weatherStation(airport);
  }

  /**
   * The destination's QNH of metar, the sim's METAR there, see
   * FacilityLoader.getMetar, as qnhSteps tells the departure's: rounded
   * down, in inHg to 0.01, e.g. "29.93", or in whole hPa, e.g. "1012", by
   * its altimeter setting in that unit, else in the other; "" without
   * either, or without metar.
   * @param {{ altimeterQ?: number, altimeterA?: number } | null | undefined} metar
   * @param {boolean} inHg
   */
  function metarQnh(metar, inHg) {
    const q = Number(metar && metar.altimeterQ) || 0;
    const a = Number(metar && metar.altimeterA) || 0;
    const value = inHg ? a || q / HPA_PER_INHG : q || a * HPA_PER_INHG;
    if (!(value > 0)) {
      return "";
    }
    return qnhDown(value, inHg);
  }

  /**
   * The MFD's line of the arrival presets at the airport named name, of
   * steps, read back, see readStep, tuned, the frequencies the COM
   * radios held already, see arrivalSteps, and qnh, the destination's,
   * see metarQnh: e.g. "Arrival EDDP: STBY APP 120.855, ATIS 126.405,
   * QNH 1012", "Arrival EDDP: STBY ATIS 126.405, TUNED APP 120.855", or
   * "Arrival EDDP: STBY APP 120.855; not taken: COM2 STBY"; at most
   * SETUP_SUMMARY_MAX characters, without the frequencies tuned already,
   * then without any, where it would be longer, cut as a last resort.
   * @param {string} name
   * @param {SetupStep[]} steps
   * @param {ArrivalTuned[]} tuned
   * @param {string} qnh
   */
  function arrivalSummary(name, steps, tuned, qnh) {
    const set = steps.filter((s) => s.result === "set");
    // As the set-up counts them: one changed meanwhile isn't "not".
    const failed = steps.filter((s) => s.result === "not").map((s) => s.label);
    /**
     * @param {boolean} full with the frequencies set
     * @param {boolean} fullTuned with those tuned already
     */
    const text = (full, fullTuned) => {
      const parts = set.map((s) =>
        full ? s.part + " " + s.text(s.want) : s.part,
      );
      const held = tuned.map((t) =>
        fullTuned ? t.part + " " + comText(t.mhz) : t.part,
      );
      const all = (parts.length > 0 ? ["STBY " + parts.join(", ")] : [])
        .concat(held.length > 0 ? ["TUNED " + held.join(", ")] : [])
        .concat(qnh ? ["QNH " + qnh] : []);
      return (
        ARRIVAL_HEAD +
        name +
        (all.length > 0 ? ": " + all.join(", ") : "") +
        (failed.length > 0 ? "; not taken: " + failed.join(", ") : "")
      );
    };
    // Those tuned already lose theirs first: the pilot has them.
    for (const [full, fullTuned] of [
      [true, true],
      [true, false],
      [false, false],
    ]) {
      const line = text(full, fullTuned);
      if (line.length <= SETUP_SUMMARY_MAX) {
        return line;
      }
    }
    return text(false, false).slice(0, SETUP_SUMMARY_MAX - 1) + "…";
  }

  /**
   * lines, of what a cockpit set-up does or did, with line, of the
   * arrival presets, see CockpitSetup.arrive, last, in place of one
   * before: without empty lines. With max, as one text, see
   * setupDoneText, at most max characters, the lines before it left out
   * from the last but the first, the summary.
   * @param {string[]} lines
   * @param {string} line
   * @param {number} [max]
   */
  function withArrival(lines, line, max) {
    const out = lines.filter((l) => l !== "" && !l.startsWith(ARRIVAL_HEAD));
    const size = () => out.join("\n").length + 1 + line.length;
    while (max && out.length > 1 && size() > max) {
      out.pop();
    }
    return out.concat([line]);
  }
  // ---- end shared: arrival ----
