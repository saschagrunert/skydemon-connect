  // ---- shared: power ----
  // The SimVars that tell the avionics' power, see avionicsPowered, with
  // their units and their names in powerSummary, which powerSignal reads
  // them by, and the general panel's circuit, which only powerSignals and
  // powerSummary tell: it has power with the battery, before the avionics
  // do.
  const POWER_SIGNALS = [
    ["ELECTRICAL AVIONICS BUS VOLTAGE", "volts", "avionics bus"],
    ["CIRCUIT AVIONICS ON", "bool", "avionics circuit"],
    ["ELECTRICAL MAIN BUS VOLTAGE", "volts", "main bus"],
    ["AVIONICS MASTER SWITCH:1", "bool", "avionics master"],
    ["CIRCUIT GENERAL PANEL ON", "bool", "general panel"],
  ];

  // What counts as the avionics' power, see avionicsPowered, for the log.
  const POWER_RULE =
    "powered from the avionics bus at " +
    AP_POWER_V +
    " V, the avionics circuit on, or, where neither had power yet, the main bus at " +
    AP_POWER_V +
    " V with the avionics master switch on";

  /**
   * Whether the avionics, and with them the autopilot and the radios,
   * have power: by their bus's voltage, or the avionics circuit,
   * whichever the aircraft's electrical system has, else by the main
   * bus's voltage with the avionics master switch on, for an aircraft
   * whose own electrical system fills neither, as far as seen: not once
   * either had power in this flight, busSeen, see avionicsBusSeen, e.g.
   * as its avionics bus is off by a switch or breaker of its own.
   * Without, they may drop the key events.
   * @param {boolean} busSeen
   */
  function avionicsPowered(busSeen) {
    return (
      powerSignal("avionics bus") >= AP_POWER_V ||
      !!powerSignal("avionics circuit") ||
      (!busSeen &&
        powerSignal("main bus") >= AP_POWER_V &&
        !!powerSignal("avionics master"))
    );
  }

  /**
   * Whether the aircraft's own electrical system fills the avionics bus
   * or circuit: either has power now, the bus 1 V or more.
   */
  function avionicsBusSeen() {
    return (
      powerSignal("avionics bus") >= 1 || !!powerSignal("avionics circuit")
    );
  }

  /**
   * Whether the avionics are off where they have no power, see
   * avionicsPowered: not where it only dropped, e.g. as the starter draws
   * on a weak battery, their bus still at 1 V or more, or the main bus
   * pulled down below AP_POWER_V with the avionics master switch on. With
   * the main bus up, they are off by a switch or breaker of their own.
   */
  function avionicsOff() {
    const main = powerSignal("main bus");
    const pulled =
      main >= 1 && main < AP_POWER_V && !!powerSignal("avionics master");
    return !avionicsBusSeen() && !pulled;
  }

  /**
   * The SimVar of POWER_SIGNALS named label there, in its unit, now: a
   * switch or circuit 1 while on. NaN where the sim gives none.
   * @param {string} label
   */
  function powerSignal(label) {
    for (const [name, unit, l] of POWER_SIGNALS) {
      if (l === label) {
        return Number(SimVar.GetSimVarValue(name, unit));
      }
    }
    return NaN;
  }

  /**
   * What the SimVars of POWER_SIGNALS say, as text for the log, e.g.
   * "ELECTRICAL AVIONICS BUS VOLTAGE 0 V, CIRCUIT AVIONICS ON 0, …":
   * what an aircraft whose avionics never count as powered fills.
   */
  function powerSignals() {
    return POWER_SIGNALS.map(([name, unit]) => {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      const shown = Number.isFinite(v) ? String(Math.round(v * 10) / 10) : "?";
      return name + " " + shown + (unit === "volts" ? " V" : "");
    }).join(", ");
  }

  /**
   * What the SimVars of POWER_SIGNALS say, short, for the page and the
   * log while the cockpit set-up waits for the avionics' power: a
   * voltage in whole volts, a switch or circuit on or off, e.g.
   * "avionics bus 0 V, avionics circuit off, main bus 24 V, …"; and key,
   * which changes only as a voltage reaches 1 V or AP_POWER_V, or falls
   * below, or a switch or circuit turns, so that a voltage wavering by a
   * little says nothing new: { text, key }.
   */
  function powerSummary() {
    const text = [];
    let key = "";
    for (const [name, unit, label] of POWER_SIGNALS) {
      const v = Number(SimVar.GetSimVarValue(name, unit));
      if (!Number.isFinite(v)) {
        text.push(label + " ?");
        key += "?";
      } else if (unit === "volts") {
        text.push(label + " " + Math.round(v) + " V");
        key += v >= AP_POWER_V ? "2" : v >= 1 ? "1" : "0";
      } else {
        text.push(label + (v ? " on" : " off"));
        key += v ? "1" : "0";
      }
    }
    return { text: text.join(", "), key };
  }
  // ---- end shared: power ----
