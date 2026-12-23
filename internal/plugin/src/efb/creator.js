  // ---- Create SkyDemon aircraft ------------------------------------------

  /** A SimVar's number, 0 for none, below 0 or not finite. */
  function simNumber(name, unit) {
    const v = Number(SimVar.GetSimVarValue(name, unit));
    return isFinite(v) && v > 0 ? v : 0;
  }

  /** A SimVar's text as sent to SkyDemonConnect, MAX_SENT_TEXT of it. */
  function sentText(name) {
    return Array.from(simString(name)).slice(0, MAX_SENT_TEXT).join("");
  }

  /**
   * The aircraft loaded in the sim, as SkyDemonConnect makes a SkyDemon
   * aircraft of it, aircraft.Sim's JSON: its title, registration (ATC
   * ID) and ATC model, masses, engine type, fuel, the tanks of the fuel
   * system in use with their capacity, the payload stations with their
   * weights now, the tanks and stations by their loading points' names,
   * see loadingPointNames, and its design speeds, cruise altitude and fuel flow
   * at cruise, of all engines. The sim's units: pounds, gallons, knots
   * and feet; a number it doesn't give is 0.
   * @returns {SimAircraft}
   */
  function simAircraft() {
    const engines = Math.min(
      Math.round(simNumber("NUMBER OF ENGINES", "number")),
      MAX_ENGINES,
    );
    let flow = 0;
    for (let i = 1; i <= engines; i++) {
      flow += simNumber("ESTIMATED FUEL FLOW:" + i, "pounds per hour");
    }
    const tanks = [];
    for (const group of simTanks()) {
      for (const t of group) {
        tanks.push({ name: tankName(t.simvar), gal: t.capacity });
      }
    }
    const capacity = tanks.reduce((sum, t) => sum + t.gal, 0);
    const stations = [];
    const count = Math.min(
      Math.round(simNumber("PAYLOAD STATION COUNT", "number")),
      MAX_STATIONS,
    );
    for (let i = 1; i <= count; i++) {
      stations.push({
        name: stationName(simString("PAYLOAD STATION NAME:" + i)),
        lbs: simNumber("PAYLOAD STATION WEIGHT:" + i, "pounds"),
      });
    }
    const names = loadingPointNames(
      tanks.map((t) => t.name),
      stations.map((s) => s.name),
    );
    tanks.forEach((t, i) => {
      t.name = names.tanks[i];
    });
    stations.forEach((s, i) => {
      s.name = names.stations[i];
    });
    // 0 piston, 1 jet, 2 none, 3 helicopter turbine, 4 unsupported, 5
    // turboprop, 6 electric in MSFS 2024: any other is taken as
    // unsupported.
    const type = Number(SimVar.GetSimVarValue("ENGINE TYPE", "enum"));
    return {
      title: sentText("TITLE"),
      atcId: sentText("ATC ID"),
      atcModel: sentText("ATC MODEL"),
      emptyLbs: simNumber("EMPTY WEIGHT", "pounds"),
      maxGrossLbs: simNumber("MAX GROSS WEIGHT", "pounds"),
      engineType: Number.isInteger(type) && type >= 0 && type <= 6 ? type : 4,
      fuelLbsPerGal: simNumber("FUEL WEIGHT PER GALLON", "pounds"),
      // No more than the tanks taken hold.
      unusableGal: Math.min(
        simNumber("UNUSABLE FUEL TOTAL QUANTITY", "gallons"),
        capacity,
      ),
      tanks,
      stations,
      climbKt: simNumber("DESIGN SPEED CLIMB", "knots"),
      cruiseKt: simNumber("DESIGN SPEED VC", "knots"),
      cruiseAltFt: simNumber("DESIGN CRUISE ALT", "feet"),
      fuelFlowPph: flow,
    };
  }

  /**
   * Asks SkyDemonConnect to make a SkyDemon aircraft of the aircraft in
   * the sim, and says how it went: status what happened, mark the dot of
   * that, see markedHtml, set before it, as the page shows both on
   * status, result what it made, as SkyDemonConnect tells it,
   * aircraft.Result's JSON, null without.
   */
  class AircraftCreator {
    constructor() {
      this.status = sdk.Subject.create("");
      this.mark = sdk.Subject.create("");
      this.result = /** @type {Subject<AircraftResult | null>} */ (
        sdk.Subject.create(null)
      );
      // running is the request running, null without; madeAt when one
      // last made an aircraft, in milliseconds since 1970, and madeText
      // what the page said of it.
      this.running = null;
      this.madeAt = 0;
      this.madeText = "";
    }

    /** Says text in status, with mark, its dot's: see the class. */
    say(text, mark) {
      this.mark.set(mark);
      this.status.set(text);
    }

    /**
     * Asks SkyDemonConnect to make the aircraft, unless a tap before is
     * asking, or made it within CREATE_AGAIN_MS: a second tap asks
     * nothing, and then says when it was made, so that the tap shows it
     * was taken.
     */
    create() {
      if (this.running) {
        return this.running;
      }
      if (Date.now() - this.madeAt < CREATE_AGAIN_MS) {
        this.say(this.madeText + ": see the file there", "ok");
        return Promise.resolve();
      }
      const done = () => {
        this.running = null;
      };
      this.running = this.ask().then(done, done);
      return this.running;
    }

    /** create's request, also when it gets no answer: see fetchWithin. */
    async ask() {
      this.result.set(null);
      this.say("Creating the SkyDemon aircraft on the PC…", "busy");
      try {
        // Read before asking: a failure is the aircraft's, not the PC's.
        const body = reading(() => JSON.stringify(simAircraft()));
        const what = "aircraft";
        const answer = await postProven(AIRCRAFT_URL, what, AIRCRAFT_MS, body);
        if (answer.status === 429 && answer.said === BEING_CREATED) {
          this.say("Being created on the PC", "busy");
          return;
        }
        if (answer.status === 429 && answer.said === JUST_CREATED) {
          this.say("Created a moment ago: see the file on the PC", "ok");
          return;
        }
        if (!answer.ok) {
          // SkyDemonConnect says why, e.g. that the sim gives no
          // registration.
          throw refusedError(answer, what);
        }
        const made = answerJson(answer, what);
        this.result.set(made);
        this.madeAt = Date.now();
        this.madeText = "Created on the PC at " + zuluNow();
        this.say(this.madeText, "ok");
      } catch (e) {
        this.say(
          "Not created (" +
            pilotText(
              e,
              e && e.reading
                ? READ_ERROR_TEXT
                : "SkyDemonConnect didn't answer",
              "no answer in " + AIRCRAFT_MS / 1000 + " s",
            ) +
            ")",
          "warn",
        );
      }
    }
  }
