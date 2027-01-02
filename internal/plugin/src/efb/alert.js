  // ---- What is wrong, on every page --------------------------------------

  /**
   * Something wrong that the status line says on every page: mark, "bad"
   * where there isn't enough of something, "warn" where it is tight, see
   * markedHtml; text; page and part, where a tap on it leads, by the names
   * SkyDemonConnectView has; and flies, whether it is of the flight or of the
   * aircraft as it is, not of its plan.
   * @typedef {{ mark: "warn" | "bad", text: string, page: string, part: string, flies: boolean }} Alert
   */

  /** The worst of all, the first of those as bad, null for none. */
  function worstAlert(/** @type {Alert[]} */ all) {
    return all.find((a) => a.mark === "bad") || all[0] || null;
  }

  /**
   * That the fuel left at the airport name is too little by low, see
   * lowFuel, for route, in words, "" for enough.
   * @param {LowFuel} low
   * @param {ServerRoute} route
   * @param {string} name
   */
  function lowFuelText(low, route, name) {
    return !low
      ? ""
      : low === "sdc-low"
        ? "No usable fuel left at " + name
        : "Less than " +
          reserveMinutes(route) +
          " min of usable fuel left at " +
          name;
  }

  /**
   * What is wrong with the fuel in flight, along d by live: at the
   * destination or the alternate, on a diversion at that alone. null for
   * nothing.
   * @param {RouteDetails | null} d
   * @param {Live | null} live
   * @returns {(Alert & { name: string }) | null}
   */
  function fuelAlert(d, live) {
    if (!d || !live || !logsLive(live, d.route)) {
      return null;
    }
    const legs = d.legs.legs;
    /** @type {[string, LowFuel][]} */
    const ends = [];
    const to = live.alternate ? alternateOf(d) : null;
    if (!(to && live.alternate && live.alternate.to)) {
      ends.push([legs[legs.length - 1].to, live.low]);
    }
    if (to && live.alternate) {
      ends.push([to.name, live.alternate.low]);
    }
    const [name, low] = ends.reduce((a, b) =>
      LOW_FUEL.indexOf(b[1]) > LOW_FUEL.indexOf(a[1]) ? b : a,
    );
    return low
      ? {
          mark: low === "sdc-low" ? "bad" : "warn",
          text: lowFuelText(low, d.route, name),
          page: "flight",
          part: "nextCard",
          flies: true,
          name,
        }
      : null;
  }

  /**
   * That the aircraft weighs more than its maximum, by mass, its mass of now
   * as the page Plan says it once loaded, see massHtml, or without a route,
   * see ownLoadsHtml: null for not, or without either.
   * @param {{ kg: number, maxKg: number } | null} mass
   * @returns {Alert | null}
   */
  function massAlert(mass) {
    const over = mass && mass.maxKg > 0 ? overKg(mass) : 0;
    return over > 0
      ? {
          mark: "bad",
          text: "Weight now " + marginText(over),
          page: "plan",
          part: "fuelCard",
          flies: true,
        }
      : null;
  }

  /**
   * The worst of what is wrong with the plan d as the page Plan shows it, for
   * before the engine start: the fuel at its end, its weight, a runway of f,
   * see FieldLooks.shown, and answer, its balance. null for nothing. That of
   * the alternate is worth a look at most, as nobody plans to go there.
   * @param {RouteDetails} d
   * @param {FieldsShown | null} f
   * @param {BalanceAnswer | null} answer
   */
  function plannedAlert(d, f, answer) {
    const { route } = d;
    /** @type {Alert[]} */
    const found = [];
    const add = (
      /** @type {boolean} */ bad,
      /** @type {string} */ text,
      /** @type {string} */ part,
    ) => {
      const mark = bad ? "bad" : "warn";
      found.push({ mark, text, page: "plan", part, flies: false });
    };
    const legs = d.legs.legs;
    const left = plannedLeft(d)[legs.length];
    const low = left !== null ? lowFuel(left, route, 0, true) : "";
    if (low) {
      const text = lowFuelText(low, route, legs[legs.length - 1].to);
      add(low === "sdc-low", text, "fuelCard");
    }
    const mass = takeoffMass(route);
    const over = mass && mass.maxKg > 0 ? overKg(mass) : 0;
    if (over > 0) {
      add(true, "Takeoff weight " + marginText(over), "fuelCard");
    }
    const rows = f && f.route === route.id ? f.rows : [];
    rows.forEach((row, at) => {
      const end = row && row.sums.ends[0];
      if (row && end && (end.verdict === "short" || end.verdict === "tight")) {
        add(
          end.verdict === "short" && at < 2,
          row.name +
            " runway " +
            end.name +
            ": " +
            leftWords(end).toLowerCase(),
          "fieldsCard",
        );
      }
      const cross = crossText(row);
      if (cross) {
        add(false, cross, "fieldsCard");
      }
    });
    const b = answer && answer.balance;
    if (b && b.tone !== "ok") {
      // One sentence of what its card says in two parts, each with a capital.
      const lower = (/** @type {string} */ t) =>
        t[0].toLowerCase() + t.slice(1);
      add(
        b.tone === "bad",
        balanceWarning(answer) ||
          "Balance: " + lower(b.says) + " " + lower(b.where),
        "balanceCard",
      );
    }
    return worstAlert(found);
  }

  /**
   * Tells the pilot once a flight, as a notification, that the fuel runs low
   * at an airport, and once more that none is left there, see fuelAlert: the
   * page alone isn't looked at all the time.
   */
  class FuelAlerts {
    /** @param {(text: string, style: string) => unknown} notify */
    constructor(notify) {
      this.notify = notify;
      this.flight = 0;
      // told are the marks told of each airport in this flight, by its name.
      /** @type {Map<string, string>} */
      this.told = new Map();
    }

    /**
     * Looks at alert, fuelAlert's, in the app's flight of number flight.
     * @param {ReturnType<typeof fuelAlert>} alert
     * @param {number} flight
     */
    look(alert, flight) {
      if (flight !== this.flight) {
        this.flight = flight;
        this.told.clear();
      }
      const was = alert && this.told.get(alert.name);
      if (!alert || was === "bad" || was === alert.mark) {
        return;
      }
      this.told.set(alert.name, alert.mark);
      this.notify(alert.text, alert.mark === "bad" ? "error" : "warning");
    }
  }
