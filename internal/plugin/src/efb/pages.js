  // ---- The parts of the app's pages --------------------------------------

  /**
   * A value on a page with its name above it and maybe a note below, all
   * HTML, see figuresHtml, unless they are texts, see escapedFigures, and
   * maybe a class of its own, cls.
   * @typedef {{ label: string, value: string, note?: string, cls?: string }} Figure
   */

  /**
   * figures side by side, as HTML, wrapping where they don't fit, or, with
   * cls, as the class cls lays them out, see STYLE; "" for none.
   * @param {Figure[]} figures
   * @param {string} [cls]
   */
  function figuresHtml(figures, cls) {
    if (figures.length === 0) {
      return "";
    }
    return (
      '<div class="sdc-figures' +
      (cls ? " " + cls : "") +
      '">' +
      figures
        .map(
          (f) =>
            '<div class="sdc-figure' +
            (f.cls ? " " + f.cls : "") +
            '"><div class="sdc-label">' +
            f.label +
            '</div><div class="sdc-value">' +
            f.value +
            "</div>" +
            (f.note ? '<div class="sdc-label">' + f.note + "</div>" : "") +
            "</div>",
        )
        .join("") +
      "</div>"
    );
  }

  /**
   * figures of plain texts, see setupCells, as HTML, escaped.
   * @param {Figure[]} figures
   * @returns {Figure[]}
   */
  function escapedFigures(figures) {
    return figures.map((f) => ({
      label: escapeHtml(f.label),
      value: escapeHtml(f.value),
      note: escapeHtml(f.note || ""),
    }));
  }

  /**
   * figures in pairs, as HTML, two pairs beside each other where the
   * column is wide enough, see STYLE, of two columns not with imperial
   * gallons, but sdc-short with all else; "" for none.
   * @param {Figure[]} figures
   */
  function pairsHtml(figures) {
    const short = !figures.some((f) => f.value.includes(fuelUnitText("IG")));
    let pairs = "";
    for (let i = 0; i < figures.length; i += 2) {
      pairs += figuresHtml(figures.slice(i, i + 2), "sdc-two");
    }
    return pairs
      ? '<div class="sdc-pairs' +
          (short ? " sdc-short" : "") +
          '">' +
          pairs +
          "</div>"
      : "";
  }

  /**
   * A line of a page after its mark, see markHtml, as HTML, escaped: "ok", a
   * green tick, "busy", a blue ring, of a step to do or what goes on, or "",
   * a grey ring, of what is neither; and "warn", an amber triangle, and
   * "bad", a red disc, which alertHtml has.
   * @param {string} mark
   * @param {string} text
   */
  function markedHtml(mark, text) {
    const html = escapeHtml(text);
    return mark === "warn" || mark === "bad"
      ? alertHtml(mark === "bad" ? "sdc-low" : "sdc-warn", html)
      : '<div class="sdc-item">' + markHtml(mark) + html + "</div>";
  }

  /** What html says as the main thing of a card, in the size of a title. */
  function titleHtml(html) {
    return '<div class="sdc-title">' + html + "</div>";
  }

  // The time a cockpit set-up tells, e.g. "Cockpit set 14:32Z: …", see
  // setupText.
  const SET_AT = /\b\d\d:\d\dZ/;

  /**
   * What the page shows of the cockpit set-up, see
   * SkyDemonConnectView.setupShown: earlier, of a set again, what was set
   * before it, see Sender.setupEarlier; arrival, whether that is the
   * arrival presets alone, see Sender.setUpSaid.
   * @typedef {{ summary: string, lines: string[], earlier: string[], warn: boolean, waiting: boolean, arrival: boolean }} SetupShown
   */

  /**
   * Whether text, why the page offers Load fuel and payload, see
   * Sender.loadNeeded, tells that a set-up left them out, or some of
   * them: not where the pilot has their switch off, or the set-up's.
   * @param {string} text
   */
  function missedLoads(text) {
    return (
      /^(?:Not|Fuel (?:and payload )?(?:not|only partly)) loaded/.test(text) &&
      !text.includes(LOADS_OFF_WHY)
    );
  }

  // The line of a cockpit set-up that loaded neither fuel nor payload, or
  // not the fuel, with why. See PARTLY_LOADED too.
  const NOT_LOADED = /^Fuel (?:and payload )?not loaded: /;

  /**
   * Whether said, what a load said it did, see Loader.say, has what the
   * aircraft holds as line has it, one of PARTLY_LOADED: once is enough on
   * a page.
   * @param {string} said
   * @param {string} line
   */
  function saidPartly(said, line) {
    return (
      line.startsWith(PARTLY_LOADED) &&
      said.endsWith(line.slice(PARTLY_LOADED.length))
    );
  }

  // What a load says of fuel the aircraft didn't take as planned, see
  // loadedParts: what it holds and what was to go in, each in a unit as
  // fuelUnitText has them, and what of it stays to say beside the two: where
  // it holds less, with a bar of them, and where it holds more, "" where it
  // can't.
  /** @type {[pattern: RegExp, less: string, more: string][]} */
  const PARTLY_FUEL = [
    [
      /the aircraft holds ([\d.,]+)( (?:imp )?\S+)(?: \([^)]*\))? of fuel, not the ([\d.,]+) (?:imp )?\S+(?: \([^)]*\))? set: it/i,
      "only part of the fuel, the aircraft",
      "more fuel than planned, the aircraft",
    ],
    [
      /fuel ([\d.,]+)( (?:imp )?\S+)(?: \([^)]*\))?, all its tanks hold, not the ([\d.,]+) (?:imp )?\S+(?: \([^)]*\))? planned/i,
      "only part of the fuel, its tanks are full",
      "",
    ],
  ];

  /**
   * What a load said, text after its mark, as HTML, with a bar of the fuel
   * aboard of that planned in place of the words where it took only a part of
   * it, see PARTLY_FUEL; where it holds more than that, both without a bar.
   * @param {string} mark
   * @param {string} text
   */
  function loadSaidHtml(mark, text) {
    for (const [pattern, less, more] of PARTLY_FUEL) {
      const m = pattern.exec(text);
      if (m) {
        const [held, planned] = [m[1], m[3]].map((v) =>
          Number(v.replace(/,/g, "")),
        );
        const says = held < planned ? less : held > planned ? more : "";
        if (!says) {
          break;
        }
        const aboard =
          'Aboard <span class="sdc-name">' + m[1] + m[2] + "</span>";
        return (
          markedHtml(mark, sentence(text.replace(m[0], says))) +
          '<div class="sdc-aboard"><div>' +
          (held < planned
            ? aboard +
              " of " +
              m[3] +
              m[2] +
              ' planned</div><div class="sdc-bars"><div class="sdc-plan"><div ' +
              WIDTH_ATTR +
              '="' +
              ((100 * held) / planned).toFixed(2) +
              '"></div></div></div>'
            : aboard + ", planned " + m[3] + m[2] + "</div>") +
          "</div>"
        );
      }
    }
    return markedHtml(mark, text);
  }

  /**
   * Whether line, of a cockpit set-up, tells that the route planned no
   * fuel, or no payload, see loadsPlan, which loads has by now.
   * @param {string} line
   * @param {ServerLoad[]} loads
   */
  function nowPlanned(line, loads) {
    return loads.some(
      (l) =>
        line === (l.fuel ? "Fuel" : "Payload") + " not set: " + NO_LOADS_WHY,
    );
  }

  // What tells that a route loaded, or handed to the avionics, isn't
  // there as planned: that points or altitudes are missing, or that points
  // went as positions, or that sending it again failed, see
  // SkyDemonConnectRoutePlugin.sayLoaded and Sender.sendNow.
  const LOADED_BUT = / loaded without | not found|^Not sent \(/;

  // What tells that SkyDemonConnect can't read the routes, as its answers
  // say it, see noRouteYetText: a fault, not that none is saved yet, that
  // they are off, as the pilot chose, or are still being read.
  const ROUTES_FAULT =
    /^SkyDemonConnect: (?:SkyDemon's Routes folder |the route saved last can't be read|no Documents folder)/;

  /**
   * The mark of status, what happened to the newest route, see markedHtml:
   * amber where it was loaded only in part, or sent before and now not,
   * else green where it was sent or loaded for this flight, as sent says;
   * amber too where the routes can't be read.
   * @param {boolean} sent
   * @param {string} status
   */
  function sentMark(sent, status) {
    if (!sent) {
      return ROUTES_FAULT.test(status) ? "warn" : "";
    }
    return LOADED_BUT.test(status) ? "warn" : "ok";
  }

  /**
   * What the page says of a route to send or load, or that the avionics ask
   * about, see PageState, and its mark: that it ends here, see
   * Sender.swapped, amber where it warns, else status, blue.
   * @param {PageState} page
   * @param {string} status
   */
  function routeSaid(page, status) {
    const { swapped } = page;
    return {
      mark: swapped && swapped.warn ? "warn" : "busy",
      text: swapped ? swapped.text : status,
    };
  }

  /**
   * What the status line says on every page: the most urgent of what the app
   * has to say, else what happened to the route and the cockpit: mark, see
   * markHtml, and text; step, that it is the step to do now;
   * quiet, that its amber mark is enough, without the line in amber: what the
   * aircraft didn't take, from the takeoff on, when the pilot has set it by
   * hand; undefined of all else, see SkyDemonConnectView.warnsUntil; alert,
   * what it warns of, see Alert, the one given. next, whether the page says
   * what to do for the next route, see nextRouteHtml. status, page, steps and
   * taxi are the Sender's, taxiBad, whether taxi is of a balance outside its
   * envelope, sent, whether the avionics have the newest route,
   * for this flight, counts, whether that is one for it, see Sender.counts,
   * skyDemon, that SkyDemon isn't connected, "" for nothing, failing, whether
   * SkyDemonConnect doesn't answer, setup what the set-up did or does, see
   * SkyDemonConnectView.setupShown, and of what it is, see Sender.setupOf.
   * @param {{ alert: Alert | null, status: string, sent: boolean, counts: boolean, failing: boolean, taxi: string, taxiBad?: boolean, skyDemon: string, page: PageState, steps: StepsShown | null, setup: SetupShown, of: string, next: boolean }} s
   * @returns {{ mark: string, text: string, step?: boolean, quiet?: boolean, alert?: Alert }}
   */
  function statusOf(s) {
    const { alert, status, setup, steps } = s;
    // The fuel in flight before all else; the weight after an app that
    // doesn't answer.
    if (alert && alert.flies && (alert.page === "flight" || !s.failing)) {
      return { mark: alert.mark, text: alert.text, alert };
    }
    if (s.failing) {
      return { mark: "warn", text: status };
    }
    // Before takeoff the fuel and payload that differ, or the balance, as
    // red as its card has it.
    if (s.taxi) {
      return { mark: s.taxiBad ? "bad" : "warn", text: s.taxi };
    }
    if (alert) {
      return { mark: alert.mark, text: alert.text, alert };
    }
    // A tap on Set up the cockpit now, handed to the route plugin.
    if (s.page.asks) {
      return { mark: "busy", text: s.page.asks };
    }
    // The step, as the Cockpit page has it, e.g. for the airport alone
    // while the route starts elsewhere: how to have that loaded all the
    // same, or the avionics' question, its Route card says.
    if (steps && !steps.away) {
      return { mark: "busy", text: steps.short, step: true };
    }
    // Not over a route to send or load, whose button isn't on the page
    // Flight, shown while taxiing; over one that is none for this flight,
    // as the page said at the stand.
    const { send, asked, loading } = s.page;
    if (s.skyDemon && !asked && !loading && !(send && s.counts)) {
      return { mark: "warn", text: s.skyDemon };
    }
    // A route to send or load, or a tap that asked for it, or the
    // avionics' question.
    if (s.page.send || s.page.asked || s.page.loading) {
      const { mark, text } = routeSaid(s.page, status);
      return { mark, text };
    }
    // What a tap on Set up the cockpit now does, else nothing: not over what
    // the next route's card says, that it sets up once parked.
    if (s.page.setUp && setup.waiting && setup.summary && !s.next) {
      return { mark: "busy", text: setup.summary };
    }
    if (steps) {
      return { mark: "busy", text: status || steps.short };
    }
    // What the set-up said of them, which it won't do again by itself, see
    // Sender.loadsMissed: what the aircraft holds is by the button.
    if (s.page.load && s.page.missed && /^Fuel /.test(s.page.load)) {
      const partly = s.page.load.startsWith(PARTLY_LOADED);
      return {
        mark: "warn",
        text: partly ? PARTLY_LOADED : s.page.load,
      };
    }
    const mark = sentMark(s.sent, status);
    // Not a set-up of the route before, once the newest is none for this
    // flight: what happened to that instead.
    if (!setup.waiting && s.of !== "flown") {
      if (setup.warn) {
        return {
          mark: "warn",
          text: setup.arrival
            ? setup.summary
            : "This aircraft didn't take all of the cockpit set-up",
          quiet: s.page.flown,
        };
      }
      // Nor one of which nothing was taken, once warned of long enough.
      if (
        !setup.arrival &&
        !/: (?:nothing set$|not taken: )/.test(setup.summary)
      ) {
        const off = s.page.off && mark !== "warn";
        if ((mark === "ok" || off) && s.of === "route") {
          const at = SET_AT.exec(setup.summary);
          const time = at ? " " + at[0] : "";
          // Off again, the avionics may not have the route: see
          // Sender.avionicsOff.
          return off
            ? {
                mark: "",
                text: "Cockpit set" + time + ", avionics off",
              }
            : { mark, text: "Route loaded, cockpit set" + time };
        }
        if (!status) {
          return { mark: "", text: "Cockpit set" };
        }
      }
    }
    return { mark, text: status };
  }

  /**
   * The status line, as HTML, of what statusOf says, with an angle at its end
   * where more, that a tap opens more of it.
   * @param {ReturnType<typeof statusOf>} s
   * @param {boolean} more
   */
  function statusLineHtml(s, more) {
    return (
      '<div class="sdc-grow sdc-item">' +
      markHtml(s.mark) +
      escapeHtml(s.text) +
      "</div>" +
      (more ? '<div class="sdc-chevron"></div>' : "")
    );
  }

  /**
   * The steps to a set cockpit, as HTML, see StepsShown: a row of rings, ticked
   * where done, then, unless the status line above says it, as told tells, what
   * to do now, what comes of it, unless that is drawn, and, once the avionics
   * have power, how long it lasted, of the seconds it has to, as a bar; where
   * nothing tells of the power for long, that this aircraft may not.
   * @param {StepsShown} s
   * @param {boolean} [told]
   */
  function stepsHtml(s, told = false) {
    const last = s.steps.length - 1;
    const line = (shown, done) =>
      '<div class="sdc-line' +
      (!shown ? " sdc-none" : done ? " sdc-done" : "") +
      '"></div>';
    const row = s.steps
      .map((step, i) => {
        const cls = step.done ? " sdc-done" : i === s.at ? " sdc-now" : "";
        return (
          '<div class="sdc-step' +
          cls +
          '"><div class="sdc-rings">' +
          line(
            i > 0,
            i > 0 && s.steps[i - 1].done && (step.done || i === s.at),
          ) +
          '<div class="sdc-ring">' +
          (step.done ? '<div class="sdc-tick"></div>' : "") +
          "</div>" +
          line(
            i < last,
            step.done && i < last && (s.steps[i + 1].done || i + 1 === s.at),
          ) +
          '</div><div class="sdc-label">' +
          escapeHtml(step.label) +
          "</div></div>"
        );
      })
      .join("");
    const seconds = SETUP_POWER_MS / 1000;
    let bar = "";
    for (let i = 0; s.lasted !== null && i < seconds; i++) {
      bar +=
        '<div class="sdc-second' + (i < s.lasted ? " sdc-on" : "") + '"></div>';
    }
    return (
      '<div class="sdc-steps">' +
      row +
      "</div>" +
      (told ? "" : titleHtml(escapeHtml(s.title))) +
      (s.text ? "<div>" + escapeHtml(s.text) + "</div>" : "") +
      (bar ? '<div class="sdc-seconds">' + bar + "</div>" : "") +
      (s.stuck ? alertHtml("sdc-warn", escapeHtml(STUCK_TEXT)) : "")
    );
  }

  // What the page says where the battery or the avionics have shown no
  // power for SETUP_SIGNALS_MS: it can't tell an aircraft that tells
  // nothing of its power from one still off.
  const STUCK_TEXT =
    "On already? Then this aircraft doesn't tell the app that it has power," +
    " so the app can't set the cockpit: set it by hand";

  /**
   * The line of a route's alternate, see alternateOf, as HTML: its name, how
   * far on it is from the destination, as those above it are from the
   * aircraft, and, where known, the fuel left there, in the unit of route, in
   * the colour of low where that is too little.
   * @param {{ name: string, nm: number }} to
   * @param {number | null} fuel
   * @param {ServerRoute} route
   * @param {LowFuel} low
   */
  function alternateHtml(to, fuel, route, low) {
    const parts = [
      "Alternate " + escapeHtml(to.name),
      aheadText(to.nm) + " NM on",
    ];
    if (fuel !== null) {
      parts.push(leftText(fuel, route, low, " there"));
    }
    return '<div class="sdc-alternate">' + listHtml(parts) + "</div>";
  }

  /**
   * Whether a and b, SimBrief's and the sim's, name one SID or STAR, of any
   * case, without what is no letter or digit: navigation data has 6 of them
   * at most, and leaves out the last letter of a longer one's fix, e.g.
   * COLA1A for COLAX1A. Not with another number, as of another AIRAC cycle.
   */
  function sameProcedure(a, b) {
    const parts = (name) => {
      const text = String(name)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
      const m = /^([A-Z]{5})(\d[A-Z])$/.exec(text);
      return { text, short: m ? m[1].slice(0, 4) + m[2] : text };
    };
    const [one, other] = [parts(a), parts(b)];
    return (
      one.text !== "" &&
      (one.text === other.text ||
        one.short === other.text ||
        one.text === other.short)
    );
  }

  /**
   * What the avionics have loaded, there, beside the SID or the STAR SimBrief
   * planned, as HTML: that it is the same, and what of that they don't have,
   * else what it is. In no colour, as ATC may clear another. "" until they
   * tell its name.
   * @param {{ name?: string, fix?: string, runway?: string }} planned
   * @param {LoadedProcedure} there
   */
  function loadedHtml(planned, there) {
    if (!there.name) {
      return "";
    }
    const { fix = "", runway = "" } = planned;
    const same = (a, b) => a === "" || b === "" || sameName(a, b);
    // SimBrief's may lack the zero.
    const digits = (name) => name.replace(/^0/, "");
    const lacks = [
      fix && !there.fix ? "transition" : "",
      runway && !there.runway ? "runway" : "",
    ].filter(Boolean);
    const text =
      sameProcedure(planned.name || "", there.name) &&
      same(fix, there.fix) &&
      same(digits(runway), digits(there.runway))
        ? ["the same" + (lacks.length > 0 ? ", no " + lacks.join(", ") : "")]
        : procedureParts(
            there.kind,
            there.name,
            loadedWay(there),
            there.runway,
          );
    return (
      '<div class="sdc-loaded">' +
      listHtml(["Avionics: " + text[0]].concat(text.slice(1))) +
      "</div>"
    );
  }

  /**
   * The SID and the STAR SimBrief planned for route, which leaves them out,
   * as HTML, "" without any: below the words that they are SimBrief's plan,
   * as ATC may clear others, a line each, its name, the points it starts and
   * ends at, by which the pilot picks its transition in the avionics, and its
   * runway, those known. In place of one of the two that isn't known, its
   * runway alone: not that there is none, as the plan may have it without its
   * name. Below each what the avionics have, once it is loaded there, see
   * loadedHtml: had is proceduresOf's.
   * @param {ServerRoute} route
   * @param {ReturnType<typeof proceduresOf>} had
   */
  function proceduresHtml(route, had) {
    const p = route.procedures || {};
    if (!p.sid && !p.star) {
      return "";
    }
    const line = (end, kind, name, via, to, runway) => {
      const parts = name
        ? procedureParts(kind, name, { via, to }, runway)
        : runway
          ? [end + " runway " + escapeHtml(runway)]
          : [];
      const there =
        had.route === route.id && had.loaded.find((l) => l.kind === kind);
      return parts.length > 0
        ? '<div class="sdc-alternate">' +
            listHtml(parts) +
            (there
              ? loadedHtml(
                  { name, fix: kind === "SID" ? to : via, runway },
                  there,
                )
              : "") +
            "</div>"
        : "";
    };
    return (
      '<div><div class="sdc-label">SimBrief planned</div>' +
      line("Departure", "SID", p.sid, p.sidVia, p.sidTo, p.runway) +
      line("Arrival", "STAR", p.star, p.via, p.starTo, p.arrivalRunway) +
      "</div>"
    );
  }

  /**
   * The Plan page's route, as HTML: its name, its ends where the name
   * doesn't name them, see namesEnds, and their places, that it was saved
   * over a SimBrief plan, its distance, its time in still air and its
   * levels, those it has, the SID and the STAR SimBrief planned, with those
   * the avionics have, had, see proceduresHtml, its alternate, with the fuel
   * planned to be left there, and where MSFS has no airfield for it. With
   * trip, its drawing, see tripOf, that shows the levels: the distance and the
   * time stand beside the name, the levels too where one has no place in it.
   * @param {RouteDetails} d
   * @param {ReturnType<typeof proceduresOf>} [had]
   * @param {ReturnType<typeof tripOf>} [trip]
   */
  function planHtml(d, had = proceduresOf(""), trip = null) {
    const r = d.route;
    const legs = d.legs.legs;
    const last = legs[legs.length - 1];
    const from = d.legs.from;
    const end = last ? last.to : from;
    const places = [];
    if (!namesEnds(r.name, from, end)) {
      places.push(escapeHtml(from) + " → " + escapeHtml(end));
    }
    const named = [d.legs.fromName, last ? last.toName : ""];
    if (named[0] && named[1]) {
      places.push(named.map(nameHtml).join(" to "));
    }
    const figures = [];
    if (last) {
      figures.push({ label: "Distance", value: d.legs.nm.toFixed(0) + " NM" });
    }
    if (d.legs.sec !== null) {
      figures.push({ label: "Time", value: timeText(d.legs.sec) });
    }
    const levels = levelsText(r);
    if (levels && !(trip && trip.all)) {
      figures.push({ label: "Altitude", value: levels });
    }
    const to = alternateOf(d);
    const low = to && to.fuel !== null ? lowFuel(to.fuel, r, 0, true) : "";
    const name = '<div class="sdc-big">' + escapeHtml(r.name) + "</div>";
    const values = figures.map((f) => "<span>" + f.value + "</span>").join("");
    return (
      (trip
        ? '<div class="sdc-top">' +
          name +
          '<div class="sdc-value">' +
          values +
          "</div></div>"
        : name) +
      (places.length > 0
        ? '<div class="sdc-label">' + listHtml(places) + "</div>"
        : "") +
      (r.savedOver ? alertHtml("sdc-warn", escapeHtml(r.savedOver)) : "") +
      (trip
        ? '<div class="sdc-side">' + drawingHtml(trip) + "</div>"
        : figuresHtml(figures)) +
      proceduresHtml(r, had) +
      (to
        ? alternateHtml(to, to.fuel, r, low) + lowFuelHtml(low, r, to.name)
        : "") +
      (r.noAirfield ? alertHtml("sdc-warn", escapeHtml(r.noAirfield)) : "")
    );
  }

  /** What loads, those of the seats and the baggage, weigh together. */
  function payloadText(loads) {
    return (
      thousands(loads.reduce((sum, l) => sum + (Number(l.amount) || 0), 0)) +
      " kg"
    );
  }

  /**
   * The route's fuel, payload and takeoff weight, see takeoffMass, with how
   * far that is from its maximum, and the fuel left at landing, with how long
   * it lasts at the cruise burn, as HTML, those it has, and what is too much or
   * too little of them, also with the cruise measured, see measuredLow: ""
   * without any.
   * @param {RouteDetails | null} d
   * @param {string} [measured]
   */
  function fuelHeadHtml(d, measured = "") {
    const r = d && d.route;
    const loads = (r && r.loads) || [];
    if (!d || !r || loads.length === 0) {
      return "";
    }
    /** @type {Figure[]} */
    const figures = [];
    let alert = "";
    const fuel = plannedFuel(r);
    if (fuel !== null) {
      figures.push({
        label: "Fuel",
        value: plannedText(fuel, r),
        note:
          r.fuelUnit === "kg"
            ? ""
            : gallonsNote(gallonsOf(fuel, "L", 0), shownUnit(r), "").join(""),
      });
    }
    const payload = loads.filter((l) => !l.fuel);
    if (payload.length > 0) {
      const n = d.plan.stations.length;
      figures.push({
        label: "Payload",
        value: payloadText(payload),
        note: n > 0 ? n + (n === 1 ? " station" : " stations") : "",
      });
    }
    const mass = takeoffMass(r);
    if (mass) {
      const over = mass.maxKg > 0 ? overKg(mass) : 0;
      const text = thousands(mass.kg) + " kg";
      figures.push({
        label: "Takeoff weight",
        value: over > 0 ? '<span class="sdc-low">' + text + "</span>" : text,
        note:
          over > 0
            ? '<span class="sdc-low sdc-name">' + marginText(over) + "</span>"
            : mass.maxKg > 0
              ? marginText(over)
              : "",
      });
    }
    const legs = d.legs.legs;
    const left = legs.length > 0 ? plannedLeft(d)[legs.length] : null;
    if (left !== null) {
      const low = lowFuel(left, r, 0, true);
      const lasts = lastsFor(left, r);
      figures.push({
        label: "Left at landing",
        value: fuelHtml(
          tenthText(left) + " " + fuelUnitText(shownUnit(r)),
          left,
          low,
        ),
        note: lasts !== null ? timeText(lasts) + " in cruise" : "",
      });
      alert =
        lowFuelHtml(low, r, legs[legs.length - 1].to) +
        (measured && alertHtml("sdc-warn", escapeHtml(measured)));
    }
    return figuresHtml(figures) + alert;
  }

  // The lines of a cockpit set-up that tell a value it set, see
  // SetupStep.line, by what each value is called, its value and, of a
  // radio, what it is of: see setupCells.
  /** @type {[RegExp, (m: RegExpExecArray) => Figure][]} */
  const SETUP_VALUES = [
    [
      /^Autopilot altitude ([^:]+?)(?:: |$)/,
      (m) => ({ label: "Altitude", value: m[1] }),
    ],
    [
      /^Heading bug (\d+°)(?:, (.*)|: (runway \w+)'s)?/,
      (m) => ({ label: "Heading", value: m[1], note: m[2] || m[3] }),
    ],
    [
      /^(NAV[12]) course (\d+°)(?:, (.*)|: (runway \w+)'s)?/,
      (m) => ({ label: m[1] + " course", value: m[2], note: m[3] || m[4] }),
    ],
    [
      /^Altimeter (?:set to )?QNH ([\d.]+ \w+)/,
      (m) => ({ label: "QNH", value: m[1] }),
    ],
    [
      /^(COM[12](?: standby)?) (?:(\D+?) )?(\d{3}\.\d+)(?:: ([A-Z0-9]+)'s)?/,
      (m) => ({
        label: m[1],
        value: m[3],
        note: [m[4], m[2] === "guard" ? "Guard" : m[2]]
          .filter(Boolean)
          .join(" "),
      }),
    ],
    [
      /^(NAV[12](?: standby)?|ADF(?: standby)?) (\d+(?:\.\d+)?) ([^ :]+)/,
      (m) => ({ label: m[1], value: m[2], note: m[3] }),
    ],
    [
      /^Transponder (\d{4})\b/,
      (m) => ({ label: "Transponder", value: m[1], note: "VFR" }),
    ],
    [
      /^Fuel and payload, SkyDemon's: .*?\bfuel ([\d.,]+ [^;(]+?)(?: \(([^)]*)\))?(?:[;:,]|$)/,
      (m) => ({ label: "Fuel", value: m[1], note: m[2] }),
    ],
  ];

  // The transponder's line where a code ATC may have assigned stays, see
  // transponderSteps: its code, and why.
  const CODE_STAYS = /^Transponder (\d{4}) stays, not set to \d+: (.*)$/;

  // The transponder's line where the code was dialled in as the set-up set
  // its own, see meanwhileLine: what became of it.
  const CODE_CHANGED = /^Transponder \d{4}: (changed to \d{4} meanwhile)/;

  // The end of the line of a value the aircraft didn't take, without more to
  // say of it: see SetupStep.notTaken.
  const NOT_TAKEN = / not taken by this aircraft$/;

  // Why a set-up doesn't set something where there is nothing to do about it:
  // the aircraft, the route or its airport has none. It is below a tap: see
  // setupCells.
  const NONE_TO_SET =
    /^(?:no (?:route|autopilot|COM\d|NAV\d|NAV radio|ADF|ATIS in .*|(?:\w+ )?VOR on .*|NDB on .*|altimeter in .*)|a first leg of no length)$/;

  /**
   * The value l, a line of a cockpit set-up, tells, see SETUP_VALUES, null
   * for none.
   * @param {string} l
   * @returns {Figure | null}
   */
  function setupFigure(l) {
    for (const [pattern, figure] of SETUP_VALUES) {
      const m = pattern.exec(l);
      if (m) {
        return figure(m);
      }
    }
    return null;
  }

  /**
   * Which value l, a line of a set again, tells of, that stays as the
   * pilot, or the aircraft, has it since, by its label in SETUP_VALUES: by
   * the step's own, see staysLine, e.g. "ALT 7000 stays, not set to 6500:
   * …". "" for none.
   * @param {string} l
   */
  function labelOf(l) {
    const m =
      /^(ALT|HDG|QNH|CRS([12])|(?:COM|NAV)[12](?= STBY )|ADF(?= [\d.]+ stays)) /.exec(
        l,
      );
    if (!m) {
      const figure = setupFigure(l);
      return figure ? figure.label : "";
    }
    return m[2]
      ? "NAV" + m[2] + " course"
      : { ALT: "Altitude", HDG: "Heading", QNH: "QNH", ADF: "ADF standby" }[
          m[1]
        ] || m[1] + " standby";
  }

  /**
   * figures, those of a cockpit set-up, as the page has them: the courses with
   * the heading where they are the same, and the radios in the order of their
   * numbers, in the first one's place.
   * @param {Figure[]} figures
   * @returns {Figure[]}
   */
  function setupOrder(figures) {
    const heading = figures.find((f) => f.label === "Heading");
    const same = figures.filter(
      (f) => heading && / course$/.test(f.label) && f.value === heading.value,
    );
    if (heading && same.length > 0) {
      heading.label = "Heading, course";
    }
    const radio = (/** @type {Figure} */ f) =>
      /^(COM|NAV)[12]( standby)?$/.test(f.label);
    const radios = figures
      .filter(radio)
      .sort((a, b) => (a.label < b.label ? -1 : 1));
    const from = figures.findIndex(radio);
    const others = figures.filter((f) => !radio(f) && !same.includes(f));
    if (from >= 0) {
      others.splice(
        figures.slice(0, from).filter((f) => !same.includes(f)).length,
        0,
        ...radios,
      );
    }
    return others;
  }

  /**
   * lines, those of what a cockpit set-up did, see SetupTold, sorted for
   * the page: figures, texts, the values it set, see SETUP_VALUES and
   * setupOrder; hand, alike, those the aircraft didn't take, to set by hand;
   * bad, the lines of what else it didn't take, or not as it should; not, what
   * wasn't set, each with why, but where that asks for nothing, see
   * NONE_TO_SET. What none
   * of them has, is in the lines alone, which the page shows below a tap.
   * route is the one whose payload it put in, for its weight, null where
   * that isn't known. Of a set again, earlier has the lines of what was
   * set before it: figures has their values too, but those lines changed.
   * @param {string[]} lines
   * @param {Pick<ServerRoute, "loads"> | null} [route]
   * @param {string[]} [earlier]
   * @returns {{ figures: Figure[], hand: Figure[], bad: string[], not: string[] }}
   */
  function setupCells(lines, route, earlier = []) {
    /** @type {Figure[]} */
    const figures = [];
    /** @type {Figure[]} */
    let hand = [];
    let bad = [];
    let not = [];
    // The one a line tells anew, or that it didn't set, is gone, and a
    // new one takes its place.
    const at = (/** @type {string} */ label) =>
      figures.findIndex((f) => f.label === label);
    const drop = (/** @type {string} */ l) => {
      const i = at(labelOf(l));
      if (i >= 0) {
        figures.splice(i, 1);
      }
    };
    const all = earlier.concat(lines);
    for (const [n, l] of all.entries()) {
      // What wasn't taken or set before may be since.
      if (n === earlier.length) {
        hand = [];
        bad = [];
        not = [];
      }
      if (warnsLine(l)) {
        const missed =
          NOT_TAKEN.test(l) && setupFigure(l.replace(NOT_TAKEN, ""));
        if (missed) {
          hand.push(missed);
        } else {
          bad.push(l);
        }
        drop(l);
        continue;
      }
      const left = /^([^:]*) not (?:set|loaded): (.*)$/.exec(l);
      if (left && NONE_TO_SET.test(left[2])) {
        continue;
      }
      if (left) {
        // Of several in one line, e.g. "Heading bug and ADF not set, fuel
        // and payload not loaded: no route", each says so.
        not.push(
          left[1]
            .replace(/ not (?:set|loaded)(?=,)/g, "")
            .replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) +
            " (" +
            left[2] +
            ")",
        );
        continue;
      }
      const code = CODE_STAYS.exec(l);
      if (code) {
        not.push(
          "transponder, which stays at " + code[1] + " (" + code[2] + ")",
        );
        drop(l);
        continue;
      }
      const changed = CODE_CHANGED.exec(l);
      if (changed) {
        not.push("transponder (" + changed[1] + ")");
      }
      // One the pilot's or the aircraft's own since isn't as set: one set
      // again after it changed is, see RecheckPass.readAgain.
      if (
        / stays[,:]? |: changed to .* meanwhile| after it was set[,;] /.test(l)
      ) {
        // One that stays as set, for want of another, is still shown.
        if (!/ stays(?:: | as )/.test(l)) {
          drop(l);
        }
        continue;
      }
      const figure = setupFigure(l);
      // Not the heading bug's or NAV1's course's since, see withSince, which
      // say themselves what they were set to.
      const since = /^(?:Heading bug|NAV1 course) \d+°, /.test(l);
      if (figure && !since && earlier.length > 0 && n >= earlier.length) {
        figure.note = [figure.note, "changed"].filter(Boolean).join(", ");
      }
      const i = figure ? at(figure.label) : -1;
      if (figure && i >= 0) {
        figures[i] = figure;
      } else if (figure) {
        figures.push(figure);
      }
      const payload =
        /^Fuel and payload, SkyDemon's: .*\bpayload on (\d+ stations?)/.exec(l);
      const loads = ((route && route.loads) || []).filter((x) => !x.fuel);
      if (payload) {
        figures.push(
          loads.length > 0
            ? { label: "Payload", value: payloadText(loads), note: payload[1] }
            : { label: "Payload", value: payload[1] },
        );
      }
    }
    return { figures: setupOrder(figures), hand: setupOrder(hand), bad, not };
  }

  /**
   * lines, those of a cockpit set-up, with those of since, what the heading bug
   * and NAV1's course were set to since, see HeadingBug and CourseFollow, ""
   * for nothing, each in the place of theirs of it, else last.
   * @param {string[]} lines
   * @param {string[]} since
   */
  function withSince(lines, since) {
    return since.filter(Boolean).reduce((all, line) => {
      const label = labelOf(line.replace(NOT_TAKEN, ""));
      const at = all.findIndex((l) => labelOf(l) === label);
      const others = all.filter((l) => labelOf(l) !== label);
      others.splice(at < 0 ? others.length : at, 0, line);
      return others;
    }, lines);
  }

  /**
   * What a cockpit set-up of w will set, as far as it is known before it,
   * as the set-up works it out, see CockpitSetup.decide, by the sim's
   * facilities in w, its route airportRoute's for the airport alone:
   * figures, texts, the altitude, heading and QNH of now, the frequencies the
   * radios get, but on standby, the transponder's code, unless coded, that
   * it won't be set, see CockpitSetup.transponderDone, and, with loads, the
   * fuel and payload, the fuel but where it keeps that aboard, see
   * CockpitSetup.keepsFuel; not, why the transponder won't be, in words.
   * @param {SetupFor} w
   * @param {boolean} loads
   * @param {boolean} [coded]
   * @param {boolean} [keeps]
   * @returns {{ figures: Figure[], not: string[] }}
   */
  function comingCells(w, loads, coded = false, keeps = false) {
    const r = w.route;
    /** @type {SetupStep[]} */
    const steps = [];
    const alone = airportOnly(r);
    if (!alone) {
      altitudeSteps(w, steps, [], () => null);
      courseSteps(w, steps, []);
    }
    qnhSteps(w, steps, []);
    // Without its airport, COM2's guard alone would say too little.
    if (w.departure) {
      frequencySteps(w, steps, []);
    }
    /** @type {string[]} */
    const skipped = [];
    if (!alone) {
      navaidSteps(w, steps, []);
      transponderSteps(w, steps, skipped, coded);
    }
    // The standbys, of which COM1's takes a lookup, and the courses, which
    // are the headings' or the ways to the VORs, once they are set.
    const { figures } = setupCells(
      steps
        .filter((s) => !/^crs|^(?:com|nav)\ds$/.test(s.key))
        .map((s) => s.line),
    );
    const planned = loads ? r.loads || [] : [];
    const fuel = plannedFuel(r);
    if (loads && fuel !== null && !keeps) {
      figures.push({ label: "Fuel", value: plannedText(fuel, r) });
    }
    const payload = planned.filter((l) => !l.fuel);
    if (payload.length > 0) {
      figures.push({ label: "Payload", value: payloadText(payload) });
    }
    // Its region may be known only once the airport is looked up.
    const not = skipped
      .filter((l) => w.departure || !l.includes(" no VFR code known "))
      .map((l) =>
        l
          .replace(CODE_STAYS, "Not the transponder, which stays at $1: $2")
          .replace(/^Transponder not set: /, "Not the transponder: "),
      );
    return { figures, not };
  }

  /**
   * A switch of the page, as HTML: what it turns on, label, note, what
   * that does, and whether it is on, in words and as it looks.
   * @param {string} label
   * @param {string} note
   * @param {boolean} on
   */
  function switchHtml(label, note, on) {
    return (
      '<div class="sdc-grow"><div class="sdc-name">' +
      escapeHtml(label) +
      '</div><div class="sdc-hint">' +
      escapeHtml(note) +
      '</div></div><div class="sdc-word">' +
      (on ? "On" : "Off") +
      '</div><div class="sdc-track' +
      (on ? " sdc-on" : "") +
      '"><div class="sdc-knob"></div></div>'
    );
  }

  /**
   * What the page says of too little fuel at the airport name of route, its
   * destination or its alternate, low, see Live.low, as HTML, "" for none.
   * @param {LowFuel} low
   * @param {ServerRoute} route
   * @param {string} name
   */
  function lowFuelHtml(low, route, name) {
    return low && alertHtml(low, escapeHtml(lowFuelText(low, route, name)));
  }

  /** A distance ahead, in whole NM, below 10 to a tenth. */
  function aheadText(nm) {
    return nm.toFixed(nm < 9.95 ? 1 : 0);
  }

  /**
   * The fuel left there, in the unit route shows it in, in the colour of low,
   * as HTML, e.g. "98.0 L left", with there at its end.
   * @param {number} fuel
   * @param {ServerRoute} route
   * @param {LowFuel} low
   * @param {string} [there]
   */
  function leftText(fuel, route, low, there = "") {
    const unit = fuelUnitText(shownUnit(route));
    return fuelHtml(tenthText(fuel) + " " + unit + " left" + there, fuel, low);
  }

  /**
   * The next point of the route d flown, on a diversion its alternate, see
   * Tracker.diverts, and the destination, each as HTML, by live, the live log:
   * head, the next one's name and the leg's altitude, see crossingHtml, row,
   * how far it is, how long to it, and the heading to steer, without one, as
   * before the takeoff, the leg's track, and end, the destination in the same
   * columns: how far, how long, when, and the fuel left there, with how much
   * more or less that is than SkyDemon planned, as the next point without its
   * distance and time again; below it the sun there, see sunHtml, and the
   * alternate, see alternateHtml, until the landing. The status line says where
   * the fuel is too little, see fuelAlert. On a diversion end is the alternate
   * first, and the destination, without its plan, the small line below it. Null
   * while live follows no leg of d's.
   * @param {RouteDetails | null} d
   * @param {Live | null} live
   */
  function nextParts(d, live) {
    if (!d || !live || !logsLive(live, d.route)) {
      return null;
    }
    const i = live.legIndex;
    const legs = d.legs.legs;
    const leg = legs[i - 1];
    const at = live.at[i];
    if (!leg || !at) {
      return null;
    }
    const alternate = live.alternate ? alternateOf(d) : null;
    const straight = live.alternate ? live.alternate.to : undefined;
    const diverted =
      alternate && straight
        ? Object.assign(
            { to: alternate.name, toName: "" },
            { levelFt: alternate.levelFt, flightLevel: alternate.flightLevel },
            straight,
          )
        : null;
    const next =
      diverted || Object.assign({}, leg, at, { heading: live.heading });
    const big = (value, unit) =>
      '<div class="sdc-huge">' + value + "<span> " + unit + "</span></div>";
    const figures = [big(aheadText(next.nm), "NM")];
    if (next.ete !== null) {
      const [value, hours] = toGoText(next.ete)
        .replace(/ min$/, "")
        .split(" h ")
        .reverse();
      figures.push(
        big((hours ? hours + "<span> h </span>" : "") + value, "min to go"),
      );
    }
    // Neither to a point ATC vectors the aircraft to.
    if (next.heading || diverted || (d.marks || [])[i] !== VECTORS_MARK) {
      const steer = next.heading || next.track;
      figures.push(
        big(
          String(steer.deg).padStart(3, "0") + (steer.mag ? "°M" : "°T"),
          next.heading ? "HDG" : "TRK",
        ),
      );
    }
    const end = live.at[legs.length];
    const to = legs[legs.length - 1];
    const amount = (/** @type {number | null} */ gallons) =>
      gallons !== null
        ? fuelIn(gallons, shownUnit(d.route), live.lbsPerGallon)
        : null;
    /** @type {(name: string, nm: string, times: string[], fuel: string) => string} */
    const lastRow = (name, nm, times, fuel) =>
      times.length > 0 || fuel || nm
        ? '<div class="sdc-row sdc-there">' +
          [
            '<span class="sdc-name">' + nameHtml(name) + "</span>" + nm,
            listHtml(times),
            fuel,
          ]
            .map((html) => "<div>" + html + "</div>")
            .join("") +
          "</div>"
        : "";
    const goesOn = !!end && (i < legs.length || !!diverted);
    const nm = end && goesOn ? aheadText(end.nm) + " NM" : "";
    const times = end
      ? (goesOn && end.ete !== null ? [timeText(end.ete)] : []).concat(
          end.eta !== null ? zuluText(end.eta) : [],
        )
      : [];
    const fuel = end && amount(end.fuel);
    const there = live.alternate ? amount(live.alternate.fuel) : null;
    let below;
    if (diverted && live.alternate) {
      const { low } = live.alternate;
      const small = [
        '<span class="sdc-name">' + nameHtml(to.to) + "</span>",
        nm,
      ]
        .concat(times, fuel !== null ? leftText(fuel, d.route, live.low) : [])
        .filter(Boolean);
      below =
        lastRow(
          diverted.to,
          "",
          diverted.eta !== null ? [zuluText(diverted.eta)] : [],
          there !== null ? leftText(there, d.route, low) : "",
        ) +
        sunHtml(live.sun, d.route) +
        '<div class="sdc-alternate">' +
        listHtml(small) +
        "</div>";
    } else {
      const plan = plannedLeft(d)[legs.length];
      below =
        lastRow(
          to.to,
          nm && " " + nm,
          times,
          fuel !== null
            ? leftText(fuel, d.route, live.low) +
                (plan !== null ? moreHtml(fuel, plan, live.low) : "")
            : "",
        ) +
        sunHtml(live.sun, d.route) +
        // On a last leg below 30 kt, the alternate alone.
        (alternate && live.alternate
          ? alternateHtml(alternate, there, d.route, live.alternate.low)
          : "");
    }
    const head =
      '<div class="sdc-grow">' +
      '<span class="sdc-label">Next</span> <span class="sdc-to">' +
      nameHtml(next.to) +
      "</span>" +
      (next.toName && !sameName(next.toName, next.to)
        ? ' <span class="sdc-label">' + nameHtml(next.toName) + "</span>"
        : "") +
      "</div>" +
      (next.levelFt > 0
        ? offHtml(live) +
          '<div class="sdc-huge sdc-planned"><span>plan </span>' +
          altText(next.levelFt, next.flightLevel) +
          (next.flightLevel ? "" : "<span> ft</span>") +
          "</div>"
        : diverted
          ? ""
          : crossingHtml(d, i));
    return { head, row: figures.join(""), end: below };
  }

  /**
   * By how much fuel is more or less than plan, as HTML, in the colour of low,
   * both as shown, so that they add up.
   * @param {number} fuel
   * @param {number} plan
   * @param {LowFuel} low
   */
  function moreHtml(fuel, plan, low) {
    const by = Number(tenthText(fuel - plan).replace(/,/g, ""));
    const shown = Number(fuel.toFixed(1)) - Number(plan.toFixed(1));
    const more = Math.abs(by - shown) < 0.01 ? by : shown;
    return (
      ' <span class="sdc-more-than ' +
      (low || "sdc-dim") +
      '">' +
      signedText(Math.round(more * 10), tenthText(Math.abs(more))) +
      "</span>"
    );
  }

  /**
   * How far the aircraft is off the altitude planned, to 100 ft, by live, as
   * HTML, after an arrow up above it and down below it: from OFF_PLAN_FT on,
   * but not below it while it climbs, or goes down, on its way there; "" else.
   */
  function offHtml(/** @type {Live} */ live) {
    const { trip } = live;
    const off = trip && trip.legFt > 0 ? trip.altFt - trip.legFt : NaN;
    const flies = trip && trip.does !== "starts" && trip.does !== "landed";
    const below = off < 0;
    return !trip ||
      !flies ||
      !(Math.abs(off) > OFF_PLAN_FT) ||
      (below && trip.does !== "level")
      ? ""
      : '<div class="sdc-off" title="' +
          (below ? "Below" : "Above") +
          ' it"><span class="sdc-arrow sdc-' +
          (below ? "down" : "up") +
          '"></span>' +
          thousands(Math.round(Math.abs(off) / 100) * 100) +
          "</div>";
  }

  // From this far off the altitude planned the page says so: the G1000 warns
  // from 200 ft on.
  const OFF_PLAN_FT = 250;

  /**
   * What the chart limits the aircraft to at point i of d, on its way there,
   * as HTML, in the colour of the part it is of, in place of an altitude
   * planned, which such a point has none of: as limitCell has it, a line below
   * an altitude not to be below and one above one not to be above, and its
   * speed alone without any. "" without a limit.
   * @param {RouteDetails} d
   * @param {number} i
   */
  function crossingHtml(d, i) {
    const limit = (d.limits || [])[i];
    if (!limit) {
      return "";
    }
    const { over, under, speed } = limit;
    const level = (/** @type {LimitLevel} */ { ft, flightLevel }, cls) =>
      '<div class="sdc-bound ' +
      cls +
      '">' +
      altText(ft, flightLevel) +
      "</div>";
    const unit = (/** @type {LimitLevel} */ { flightLevel }) =>
      flightLevel ? "" : "<span> ft</span>";
    let html = "";
    if (over && under) {
      html = isAt(limit)
        ? "<span>at </span>" + level(over, "sdc-ceiling sdc-floor") + unit(over)
        : level(over, "sdc-floor") +
          "<span> to </span>" +
          level(under, "sdc-ceiling") +
          unit(under);
    } else if (over) {
      html = "<span>min </span>" + level(over, "sdc-floor") + unit(over);
    } else if (under) {
      html = "<span>max </span>" + level(under, "sdc-ceiling") + unit(under);
    } else if (speed) {
      const word = { u: "max", o: "min" }[speed.kind] || "at";
      html = "<span>" + word + " </span>" + speed.kt + "<span> kt</span>";
    }
    return (
      html &&
      '<div class="sdc-huge ' +
        PART_CLASSES[partsOf(d)[i]] +
        '" aria-label="' +
        limitWords(limit).join(", ") +
        '">' +
        html +
        "</div>"
    );
  }

  /**
   * The line below the wind, as HTML: its parts, along, null for none, in
   * whole knots, each after an arrow the way it blows on the aircraft, its
   * nose up, e.g. down for a headwind, with the words as its title. One of
   * 0 kt is left out, and without any the line is blank, so that nothing
   * below it moves.
   * @param {WindAlong | null} along
   */
  function windNote(along) {
    const parts = !along
      ? []
      : [
          along.head < 0
            ? { kt: -along.head, to: "up", text: "Tailwind" }
            : { kt: along.head, to: "down", text: "Headwind" },
          along.cross < 0
            ? { kt: -along.cross, to: "right", text: "From left" }
            : { kt: along.cross, to: "left", text: "From right" },
        ];
    const shown = parts
      .map((p) => Object.assign(p, { kt: Math.round(p.kt) }))
      .filter((p) => p.kt > 0);
    return shown.length === 0
      ? "&nbsp;"
      : '<span class="sdc-wind">' +
          shown
            .map(
              (p) =>
                '<span title="' +
                p.text +
                " " +
                p.kt +
                ' kt"><span class="sdc-arrow sdc-' +
                p.to +
                '"></span>' +
                p.kt +
                "</span>",
            )
            .join(" ") +
          " kt</span>";
  }

  // Below the fuel on board, as it hardly falls then.
  const UNLIMITED_TEXT = "MSFS: unlimited fuel is on";

  /**
   * What the aircraft does now, by live: its ground speed, the sim's
   * wind, the fuel on board and its flow, in unit, the one the route
   * shows fuel in, see shownUnit, with the gallons, see gallonsNote, and
   * that MSFS's unlimited fuel is on, see Tracker.unlimited: none before
   * its engines run. In cruise it has the true airspeed and the flow beside
   * those planned, see Tracker.besidePlan, in the unit above them, the flow in
   * amber where it is much more. low colours the fuel, as it is too little
   * where it goes.
   * @param {Live | null} live
   * @param {string} unit
   * @param {LowFuel} [low]
   * @returns {Figure[]}
   */
  function liveFigures(live, unit, low = "") {
    if (!live) {
      return [];
    }
    const fuel = (gallons, per) => ({
      value:
        tenthText(fuelIn(gallons, unit, live.lbsPerGallon)) +
        " " +
        fuelUnitText(unit) +
        per,
      note: gallonsNote(gallons, unit, per).join(""),
    });
    /** @type {Figure[]} */
    const figures = [{ label: "GS", value: Math.round(live.gs) + " kt" }];
    const { cruise } = live;
    if (cruise && cruise.planTas > 0) {
      const [tas, plan] = [cruise.tas, cruise.planTas].map(Math.round);
      figures[0].note = listHtml(["TAS " + tas, "plan " + plan]);
    }
    const wind = live.wind;
    if (wind && Number.isFinite(wind.kt) && Number.isFinite(wind.dir)) {
      const dir = Math.round((wind.dir + 360) % 360) || 360;
      const kt = Math.round(wind.kt);
      figures.push({
        label: "Wind, true",
        value:
          kt > 0 ? String(dir).padStart(3, "0") + "°/" + kt + " kt" : "Calm",
        note: windNote(kt > 0 ? live.along : null),
      });
    }
    const fob = fuel(live.fob, "");
    fob.value = fuelHtml(fob.value, live.fob, low);
    if (live.unlimited) {
      fob.note = listHtml((fob.note ? [fob.note] : []).concat(UNLIMITED_TEXT));
    }
    figures.push(Object.assign({ label: "Fuel" }, fob));
    if (live.flow > 0) {
      const flow = fuel(live.flow, "/h");
      if (cruise && cruise.planFlow > 0) {
        const planned = fuelIn(cruise.planFlow, unit, live.lbsPerGallon);
        const parts = ["plan " + tenthText(planned)];
        flow.note = listHtml(parts.concat(flow.note || []));
        if (cruise.over) {
          flow.value = '<span class="sdc-warn">' + flow.value + "</span>";
        }
      }
      figures.push(Object.assign({ label: "Flow" }, flow));
    }
    return figures;
  }

  /**
   * To change tanks, below the fuel, as HTML, see TankWatch: "" where not.
   * @param {Live | null} live
   */
  function tanksHtml(live) {
    return live && live.tanks
      ? alertHtml("sdc-warn", escapeHtml(live.tanks))
      : "";
  }

  /**
   * The airport the aircraft landed at, a route's destination or another:
   * its name, that in full, and its facilityInfo.
   * @typedef {{ name: string, full: string, info: string }} LandedAt
   */

  /**
   * Where and when the aircraft landed, at, null where no airport is near, and
   * the flight summed up, see Measured, as the HTML of the page Flight's first
   * card: of a route flown from its start to its destination beside what that
   * planned, see comparedHtml, else each value alone; above it how the takeoff,
   * the approach and the landing went, see ratingOf, of several landings each,
   * see landingsHtml, then how hard the one was, see rateHtml, the approach and
   * the runways drawn, below them the figures, and the block times t, for the
   * logbook; "" until it is summed up, flown null, so that the page stays as it
   * is at a touch and go. room is that of the drawings, see starsHtml and
   * touchedHtml, null where the engine draws none.
   * @param {BlockTimes} t
   * @param {LandedAt | null} at
   * @param {Flown | null} flown
   * @param {Room | null} [room]
   */
  function landedHtml(t, at, flown, room = null) {
    if (t.landing === null || !flown) {
      return "";
    }
    const said = [zuluText(t.landing)];
    if (at && at.full && !sameName(at.full, at.name)) {
      said.push(nameHtml(at.full));
    }
    const landings = flown.landings;
    const takeoff = flown.takeoff || null;
    // Of several landings the last one's, as the takeoff was another circuit's.
    const rating = ratingOf(
      landings[landings.length - 1],
      landings.length > 1 ? null : takeoff,
    );
    if (landings.length > 1) {
      said.push(
        landings.length + " landings" + (rating ? ", stars for the last" : ""),
      );
    }
    /** @type {Figure[]} */
    const figures = [];
    const figure = (label, value, note = "") =>
      figures.push({ label, value, note });
    const drawn = touchedHtml(landings, room);
    const lands = spotOf(landings[landings.length - 1].notes);
    const keyed = !!drawn && !!lands && lands.end.verdict !== "none";
    const alone = !flown.planned;
    if (alone && t.takeoff !== null) {
      figure("Flight time", spanText(t.takeoff, t.landing));
    }
    if (alone && t.offBlocks !== null && t.onBlocks !== null) {
      figure("Block time", spanText(t.offBlocks, t.onBlocks));
    }
    if (alone && flown.fuelGal !== null) {
      const unit = shownUnit(flown.route || NO_ROUTE);
      const off = flowText(flown);
      figure(
        "Fuel used",
        fuelText(flown.fuelGal, unit, flown.lbsPerGallon, false),
        off && '<span class="sdc-warn">' + off + "</span>",
      );
    }
    if (alone && flown.nm !== null) {
      figure("Distance", Math.round(flown.nm) + " NM");
    }
    return (
      '<div class="sdc-rated">' +
      titleHtml("Landed" + (at ? " at " + nameHtml(at.name) : "")) +
      (rating ? starsHtml(rating, room) : "") +
      "</div>" +
      '<div class="sdc-label">' +
      listHtml(said) +
      "</div>" +
      (takeoff ? partHtml("Takeoff", takeoff, takeoff.more, room) : "") +
      (landings.length === 1
        ? partsHtml(landings[0], room, !drawn, !!takeoff) +
          rateHtml(landings[0])
        : landingsHtml(t.landing, landings, room)) +
      drawn +
      (takeoff ? rolledHtml(takeoff.spot, room, !keyed) : "") +
      (alone
        ? figuresHtml(figures) + cruiseHtml(flown)
        : comparedHtml(t, flown)) +
      '<div class="sdc-rule"></div>' +
      timesHtml(t, true)
    );
  }

  /**
   * The approach to the last of landings, where it was judged, see finalOn, and
   * the runway that was on, as HTML, drawn as what its landing
   * needed is, with where the aircraft touched down, that time and, of those
   * landingsHtml shows, on the same runway before; below it the figure of what
   * was needed, told as calculated, as nobody measures how far the aircraft
   * rolled: "" where the runway isn't known, or without room, as the engine
   * draws none.
   * @param {Landing[]} landings
   * @param {Room | null} room
   */
  function touchedHtml(landings, room) {
    const spots = landings.slice(-LANDINGS_SHOWN).map((l) => spotOf(l.notes));
    const last = spots[spots.length - 1];
    if (!last || !room) {
      return "";
    }
    const { verdict, availableM } = last.end;
    /** @type {number[]} */
    const touched = [];
    /** @type {(Across | null)[]} */
    const across = [];
    for (const s of spots) {
      if (s && s.airport === last.airport && s.end.name === last.end.name) {
        touched.push(s.m);
        across.push(acrossOf(s));
      }
    }
    const { flown } = last;
    return (
      '<div class="sdc-touched">' +
      (flown
        ? drawingHtml(finalOn(flown, last.end, last.m, room)) +
          finalKeyHtml(flown)
        : "") +
      drawingHtml(
        runwayOf(last.end, true, room, touched, besideText(last), across),
      ) +
      (verdict === "none"
        ? ""
        : '<div class="sdc-hint">Calculated: needs ' +
          neededText(last.end) +
          " of" +
          NBSP +
          metresText(availableM) +
          "</div>") +
      runwayKeyHtml(last.end) +
      "</div>"
    );
  }

  /**
   * The runway of the takeoff at spot, see TakenOff, as HTML, drawn from where
   * the aircraft began to roll, with where it left the ground and how far beside
   * the centre line it was at most, on what that was calculated to need; keyed
   * whether what its parts are is told below, as a landing's drawing has it
   * already. "" without room, as the engine draws none.
   * @param {Spot} spot
   * @param {Room | null} room
   * @param {boolean} keyed
   */
  function rolledHtml(spot, room, keyed) {
    if (!room) {
      return "";
    }
    const { end, m } = spot;
    const beside = besideText(spot).replace(/^(?=\d)/, "up to ");
    const need = neededText(end) + NBSP + "m to" + NBSP + "50" + NBSP + "ft";
    return (
      '<div class="sdc-touched"><div class="sdc-label">Takeoff' +
      (spot.airport ? " at " + escapeHtml(spot.airport) : "") +
      "</div>" +
      drawingHtml(runwayOf(end, false, room, [m], beside, [acrossOf(spot)])) +
      (end.verdict === "none"
        ? ""
        : '<div class="sdc-hint">Calculated: ' +
          (end.rollM > 0 ? metresText(end.rollM) + " on the ground, " : "") +
          need +
          "</div>") +
      (keyed ? runwayKeyHtml(end) : "") +
      "</div>"
    );
  }

  /**
   * The rate of the touchdown l, as HTML, its figure beside a scale from soft
   * to too hard, see judged, with a needle there: "" without a rate.
   * @param {Landing} l
   */
  function rateHtml(l) {
    if (l.fpm === null) {
      return "";
    }
    const fpm = Math.round(l.fpm);
    const share = (/** @type {number} */ v) =>
      " " + WIDTH_ATTR + '="' + ((100 * v) / RATE_FPM).toFixed(2) + '"';
    /** @type {[string, number][]} */
    const zones = [
      ["soft", FIRM_FPM],
      ["firm", HARD_FPM],
      ["hard", TOO_HARD_FPM],
      ["", RATE_FPM],
    ];
    let from = 0;
    const bar = zones.map(([name, to], i) => {
      const width = share(to - from);
      from = to;
      return (
        '<div class="sdc-zone' + (i + 1) + '"' + width + ">" + name + "</div>"
      );
    });
    return (
      '<div class="sdc-rate"><div class="sdc-value">' +
      touchdownText(l.fpm) +
      ' <span class="sdc-label">ft/min</span></div><div class="sdc-scale">' +
      bar.join("") +
      '<div class="sdc-needle"' +
      share(Math.min(fpm, RATE_FPM)) +
      "></div></div></div>"
    );
  }

  // Where the scale of the touchdown's rate ends, in ft/min.
  const RATE_FPM = 600;

  // The units fuel is shown in without a route.
  const NO_ROUTE = /** @type {ServerRoute} */ ({ fuelUnit: "L" });

  /** n with its sign before text, n's amount, "0" for none. */
  function signedText(n, text) {
    return n === 0 ? "0" : (n > 0 ? "+" : "\u2212") + text;
  }

  /** n whole minutes as a difference, e.g. "+9 min". */
  function signedMin(n) {
    return signedText(n, Math.abs(n) + " min");
  }

  /** gallons in the unit the flight f's fuel shows in, without the unit. */
  function usedText(gallons, f) {
    const unit = shownUnit(f.route || NO_ROUTE);
    return tenthText(fuelIn(gallons, unit, f.lbsPerGallon));
  }

  /**
   * What the engines' fuel flow says of the fuel the flight f used, where
   * that is off, see flowOff, "" where not.
   * @param {Flown} f
   */
  function flowText(f) {
    return f.fuelGal !== null && flowOff(f.fuelGal, f.flowGal)
      ? "What the tanks lost: the fuel flow says " + flowSays(f, f.flowGal, "")
      : "";
  }

  /** What the flow makes of it, gallons, per "/h" for a burn. */
  function flowSays(f, gallons, per) {
    const unit = shownUnit(f.route || NO_ROUTE);
    const us = gallonsNote(gallons, unit, per).join("");
    return (
      usedText(gallons, f) +
      " " +
      fuelUnitText(unit) +
      per +
      (us ? " (" + us + ")" : "")
    );
  }

  /** How the approach to l went, null where it wasn't judged. */
  function approachOfLanding(/** @type {Landing} */ l) {
    const spot = spotOf(l.notes);
    return spot && spot.flown;
  }

  /**
   * The stars of the landing l, its approach and the takeoff, null for none,
   * together, see overall, null where the landing has none.
   * @param {Landing} l
   * @param {TakenOff | null} takeoff
   */
  function ratingOf(l, takeoff) {
    const how = judged(l);
    const flown = approachOfLanding(l);
    return (
      how && overall(takeoff && takeoff.stars, flown && flown.stars, how.stars)
    );
  }

  /**
   * How a part of the flight went, as HTML, a line: its name, its stars, what
   * it was, and small more, HTML, what tells that. "" for a name leaves out the
   * stars too.
   * @param {string} name
   * @param {Judged} how
   * @param {string[]} more
   * @param {Room | null} room
   */
  function partHtml(name, { stars, text }, more, room) {
    return (
      '<div class="sdc-judged">' +
      (name
        ? '<div class="sdc-label">' + name + "</div>" + starsHtml(stars, room)
        : "") +
      "<div>" +
      (name && !room ? ": " : "") +
      escapeHtml(text) +
      '<div class="sdc-label">' +
      listHtml(more) +
      "</div></div></div>"
    );
  }

  /**
   * How the one landing l of a flight and its approach went, as HTML: a line
   * for each, its stars, what it was, and small what tells that, the approach's
   * misses and the touchdown's figures but its rate, see rateHtml, with its
   * place where told. Without an approach judged, or another part, more, its
   * stars are those beside the title alone. "" for neither.
   * @param {Landing} l
   * @param {Room | null} room
   * @param {boolean} told
   * @param {boolean} more
   */
  function partsHtml(l, room, told, more) {
    const flown = approachOfLanding(l);
    const how = judged(l);
    const spot = spotOf(l.notes);
    const figures =
      l.fpm === null
        ? []
        : (spot && told
            ? [spotHtml(spot)].concat(besideText(spot) || [])
            : []
          ).concat(touchdownNotes(l));
    return (
      (flown
        ? partHtml("Approach", flown, flown.more.map(escapeHtml), room)
        : "") +
      (how ? partHtml(flown || more ? "Landing" : "", how, figures, room) : "")
    );
  }

  /**
   * How the landing l and its approach went, for the table of several, as HTML,
   * a line for each, its stars first, the landing's with its place: "" where
   * nothing is known.
   * @param {Landing} l
   * @param {Room | null} room
   */
  function judgedHtml(l, room) {
    const flown = approachOfLanding(l);
    const how = judged(l, true);
    const spot = spotOf(l.notes);
    const line = (
      /** @type {string} */ name,
      /** @type {Judged | null} */ it,
      /** @type {string[]} */ more,
    ) =>
      '<div class="sdc-stage">' +
      (flown ? "<div>" + name + "</div>" : "") +
      (it ? starsHtml(it.stars, room) : "") +
      listHtml(
        (it ? [(room ? "" : ": ") + escapeHtml(it.text)] : []).concat(more),
      ) +
      "</div>";
    return (
      (flown ? line("Approach", flown, []) : "") +
      (how || spot ? line("Landing", how, spot ? [spotHtml(spot)] : []) : "")
    );
  }

  /** A touchdown's rate of descent as the page shows it, to 1 ft/min. */
  function touchdownText(fpm) {
    return thousands(Math.round(fpm));
  }

  /**
   * How fast the aircraft flew as it touched down, and the wind then.
   * @param {Landing} l
   */
  function touchdownNotes(l) {
    const notes = [];
    if (l.kias !== null) {
      notes.push(Math.round(l.kias) + " KIAS");
    }
    return notes.concat(windNotes(l));
  }

  /**
   * The wind across the way of the aircraft and along it.
   * @param {Pick<Landing, "cross" | "head">} wind
   */
  function windNotes({ cross, head }) {
    const notes = [];
    if (cross !== null) {
      notes.push(Math.round(cross) + " kt crosswind");
    }
    if (head !== null) {
      const kt = Math.round(head);
      notes.push(Math.abs(kt) + " kt " + (kt < 0 ? "tailwind" : "headwind"));
    }
    return notes;
  }

  /**
   * The flight f by a route, flown beside planned, as HTML, a row for each
   * value known: their difference is that of the two as shown, so that each row
   * adds up, and below the time and the fuel a bar each, see barsHtml. t are
   * its block times. Below, what the cruise measured is to SkyDemon's cruise
   * profile, see profileHint.
   * @param {BlockTimes} t
   * @param {Flown} f
   */
  function comparedHtml(t, f) {
    const route = f.route || NO_ROUTE;
    const perf = route.performance;
    const unit = shownUnit(route);
    const shown = headUnit(unit);
    const planned = f.planned || { sec: null, fuel: null, taxi: 0, nm: null };
    let html =
      '<table class="sdc-table"><tr class="sdc-label"><td></td>' +
      "<td>Flown</td><td>Planned</td><td>Difference</td></tr>";
    /** @type {(label: string, unit: string, texts: string[], note: string, warn?: boolean) => void} */
    const row = (label, of, texts, note, warn = false) => {
      html +=
        "<tr><td>" +
        label +
        (of ? ' <span class="sdc-label">' + of + "</span>" : "") +
        "</td>" +
        texts.map((text) => "<td>" + text + "</td>").join("") +
        "</tr>" +
        (note
          ? '<tr class="sdc-label"><td colspan="4"' +
            (warn ? ' class="sdc-warn"' : "") +
            ">" +
            note +
            "</td></tr>"
          : "");
    };
    // A value flown and planned, null for none, in steps of 1 or 0.1.
    /** @type {(flown: number, plan: number | null, tenths: boolean) => string[]} */
    const values = (flown, plan, tenths) => {
      const text = tenths ? tenthText : thousands;
      if (plan === null) {
        return [text(flown), "\u2013", ""];
      }
      // Rounded as text does: 31.15 is 31.1.
      const round = (/** @type {number} */ v) =>
        Number(v.toFixed(tenths ? 1 : 0));
      const n = round(flown) - round(plan);
      return [text(flown), text(plan), signedText(n, text(Math.abs(n)))];
    };
    /** @type {(flown: number, plan: number | null) => void} */
    const bars = (is, plan) => {
      if (plan !== null && plan > 0) {
        const cells = '<tr class="sdc-label"><td colspan="4">';
        html += cells + barsHtml(is, plan) + "</td></tr>";
      }
    };

    if (t.takeoff !== null && t.landing !== null) {
      const sec = secondsBetween(t.takeoff, t.landing);
      const plan = planned.sec;
      const by = plan === null ? 0 : minutes(sec) - minutes(plan);
      row(
        "Flight time",
        "",
        [
          // Beside a plan rounded as that, so that one flown as planned
          // isn't a minute off it.
          plan === null ? spanText(t.takeoff, t.landing) : duration(sec),
          plan === null ? "\u2013" : duration(plan),
          plan === null ? "" : signedMin(by),
        ],
        splitHtml(f.parts, by),
      );
      bars(sec, plan);
    }
    if (t.offBlocks !== null && t.onBlocks !== null) {
      const span = spanText(t.offBlocks, t.onBlocks);
      row("Block time", "", [span, "\u2013", ""], "");
    }
    if (f.fuelGal !== null) {
      const plan =
        planned.fuel === null ? null : shownAmount(planned.fuel, route);
      const off = flowText(f);
      const used = fuelIn(f.fuelGal, unit, f.lbsPerGallon);
      // The pilot log's total is without it.
      const taxi =
        planned.taxi > 0
          ? shownAmountText(planned.taxi, route) + " of the plan is taxi fuel"
          : "";
      const texts = values(used, plan, true);
      row("Fuel used", shown, texts, off || (plan && taxi) || "", off !== "");
      bars(used, plan);
    }
    if (f.nm !== null) {
      row("Distance", "NM", values(f.nm, planned.nm, false), "");
    }
    // The longest level alone: the others would push the next route off the
    // tablet's page, see nextRouteHtml.
    const level = f.levels.slice().sort((a, b) => b.minutes - a.minutes)[0];
    let hint = "";
    if (level) {
      const cruise = cruiseAt(perf, level.altFt);
      // SkyDemon's cruise profile has its speeds as indicated or as true.
      const indicated = !!perf && !perf.trueAirspeed;
      const speed = indicated ? "KIAS" : "kt TAS";
      const kt = indicated ? level.kias : level.kt;
      const planKt = cruise && cruise.kt > 0 ? cruise.kt : null;
      const burn = fuelIn(level.gph, unit, f.lbsPerGallon);
      const planBurn =
        cruise && cruise.burn > 0 ? shownAmount(cruise.burn, route) : null;
      const alt = thousands(level.altFt) + " ft";
      const off = flowOff(level.gph, level.flowGph);
      row("Cruise", speed, values(kt, planKt, false), "");
      row(
        "Fuel burn",
        shown + "/h",
        values(burn, planBurn, true),
        off
          ? "By the tanks: the fuel flow says " +
              flowSays(f, level.flowGph, "/h")
          : "at " + alt + ", over " + level.minutes + " min",
        off,
      );
      hint = off || flowText(f) ? "" : profileHint(level, f);
    }
    return html + "</table>" + hint;
  }

  /**
   * A bar as long as is, what was flown, below one as long as plan, as HTML.
   * @param {number} is
   * @param {number} plan
   */
  function barsHtml(is, plan) {
    const bar = (/** @type {number} */ v, /** @type {string} */ cls) =>
      '<div class="' +
      cls +
      '" ' +
      WIDTH_ATTR +
      '="' +
      ((100 * v) / Math.max(is, plan)).toFixed(2) +
      '"></div>';
    return (
      '<div class="sdc-bars">' +
      bar(plan, "sdc-plan") +
      bar(is, "sdc-flown") +
      "</div>"
    );
  }

  /**
   * What the profile p of route has at the level flown, flown beside planned:
   * kt the airspeed measured, true or indicated as p has them, burn what it
   * burnt, in the unit shown, and ktOff and burnOff how far off p's they are,
   * as a share of those, each null where p has none.
   * @param {ServerCruiseProfile} p
   * @param {CruiseLevel} level
   * @param {Flown} f
   */
  function besideProfile(p, level, f) {
    const route = f.route || NO_ROUTE;
    const plan = cruiseAt(p, level.altFt);
    const kt = p.trueAirspeed ? level.kt : level.kias;
    const burn = fuelIn(level.gph, shownUnit(route), f.lbsPerGallon);
    /** @type {(is: number, by: number) => number | null} */
    const off = (is, by) => (by > 0 ? Math.abs(is - by) / by : null);
    return {
      name: p.cruise,
      speed: p.trueAirspeed ? "kt TAS" : "KIAS",
      kt,
      burn,
      ktOff: plan && off(kt, plan.kt),
      burnOff: plan && off(burn, shownAmount(plan.burn, route)),
    };
  }

  /**
   * Of others, the aircraft's other cruise profiles beside the flight, see
   * besideProfile, the one flown rather than the one planned with, where that
   * one's burn is off: whose burn is within PROFILE_FIT and no more than half as
   * far off, and whose airspeed is no farther off than that one's, as it is
   * where only the sim's burn differs. Of twins, see PROFILE_TWIN, the one
   * nearest in airspeed. null for none.
   * @param {ReturnType<typeof besideProfile>} planned
   * @param {ReturnType<typeof besideProfile>[]} others
   */
  function profileFlown(planned, others) {
    if (planned.burnOff === null || planned.burnOff <= PROFILE_BURN_OFF) {
      return null;
    }
    const most = Math.min(PROFILE_FIT, planned.burnOff / 2);
    const far = (/** @type {number | null} */ off) =>
      off === null ? Infinity : off;
    const fit = others.filter(
      (o) => far(o.burnOff) <= most && far(o.ktOff) <= far(planned.ktOff),
    );
    const least = Math.min(...fit.map((o) => far(o.burnOff)));
    return fit
      .filter((o) => far(o.burnOff) <= least + PROFILE_TWIN)
      .reduce(
        (best, o) => (best && far(best.ktOff) <= far(o.ktOff) ? best : o),
        /** @type {ReturnType<typeof besideProfile> | null} */ (null),
      );
  }

  /**
   * What the cruise measured at level is to SkyDemon's cruise profiles, as
   * HTML: which one was flown, where another than planned with, see
   * profileFlown, and what to type into that one, where the cruise is off it by
   * more than PROFILE_TAS_OFF or PROFILE_BURN_OFF. "" for neither.
   * @param {CruiseLevel} level
   * @param {Flown} f
   */
  function profileHint(level, f) {
    const route = f.route || NO_ROUTE;
    const perf = route.performance;
    if (!perf) {
      return "";
    }
    const planned = besideProfile(perf, level, f);
    const flown = profileFlown(
      planned,
      (perf.others || []).map((p) => besideProfile(p, level, f)),
    );
    const { name, speed, kt, burn, ktOff, burnOff } = flown || planned;
    const text = [];
    if (flown) {
      text.push(
        "You flew " +
          (/^\d/.test(name) ? "at about " : "about as with ") +
          name +
          ", planned with " +
          (perf.cruise || "another cruise profile"),
      );
    }
    if ((ktOff || 0) > PROFILE_TAS_OFF || (burnOff || 0) > PROFILE_BURN_OFF) {
      text.push(
        "To plan with it, type " +
          Math.round(kt) +
          " " +
          speed +
          " and " +
          tenthText(burn) +
          " " +
          fuelUnitText(shownUnit(route)) +
          "/h at " +
          thousands(level.altFt) +
          " ft into SkyDemon's cruise profile" +
          (name ? " " + name : ""),
      );
    } else if (flown) {
      text.push("Plan with the one flown: its figures fit, nothing to type");
    }
    return text.length > 0
      ? '<div class="sdc-hint">' +
          escapeHtml(text.join(". ").replace(/ %/g, "\u00a0%")) +
          "</div>"
      : "";
  }

  /** sec in whole minutes, as duration shows it. */
  function minutes(sec) {
    return Math.round(sec / 60);
  }

  /**
   * Why a flight, or its way between two points, took by minutes longer
   * than planned, or shorter, as HTML, the largest first: by parts, in whole
   * minutes that add up to by; "" for less than SPLIT_MIN, or where not
   * known.
   * @param {TimeParts | null} parts
   * @param {number} by
   */
  function splitHtml(parts, by) {
    if (!parts || Math.abs(by) < SPLIT_MIN) {
      return "";
    }
    const of = [
      { min: parts.wind / 60, more: "headwind", less: "tailwind" },
      { min: parts.way / 60, more: "longer way", less: "shorter way" },
      { min: parts.climb / 60, more: "climb", less: "climb" },
      { min: parts.speed / 60, more: "slower", less: "faster" },
      { min: parts.paused / 60, more: "paused", less: "paused" },
    ]
      // Without a pause or a climb, none gets what the others leave.
      .filter((p) => p.min !== 0)
      .map((p) => Object.assign({ n: Math.trunc(p.min) }, p));
    // What the whole minutes leave goes to those they are farthest off of.
    let rest = by - of.reduce((sum, p) => sum + p.n, 0);
    // One not known, e.g. in the window, to an older EFB app: the loop below
    // wouldn't end. Nor has it any to go through where none took any time.
    if (!Number.isFinite(rest) || of.length === 0) {
      return "";
    }
    while (rest !== 0) {
      const d = Math.sign(rest);
      const left = (/** @type {typeof of[number]} */ p) => d * (p.min - p.n);
      of.reduce((a, p) => (left(p) > left(a) ? p : a)).n += d;
      rest -= d;
    }
    return listHtml(
      of
        .filter((p) => p.n !== 0)
        .sort((a, b) => Math.abs(b.n) - Math.abs(a.n))
        .map((p) => (p.n > 0 ? p.more : p.less) + " " + signedMin(p.n)),
    );
  }

  /**
   * The points of the route flown, planned against flown, see PointFlown,
   * after a takeoff at takeoff, as { line, more }, HTML to unfold, see
   * SkyDemonConnectView.fold: line names the way to a point that differed
   * most, from SPLIT_MIN minutes on. "" for none.
   * @param {number | null} takeoff
   * @param {Flown | null} flown
   */
  function pointsHtml(takeoff, flown) {
    const points = flown && flown.points;
    if (!flown || !points || takeoff === null) {
      return { line: "", more: "" };
    }
    const route = flown.route || NO_ROUTE;
    const cell = (/** @type {string} */ a, /** @type {string} */ b) =>
      "<td>" + a + (b ? below(b) : "") + "</td>";
    let rows = "";
    let was = 0;
    let most = 0;
    let to = "";
    points.forEach((p, i) => {
      const so = p.sec === null ? was : minutes(p.sec) - minutes(p.plan);
      const here = so - was;
      was = so;
      if (Math.abs(here) > Math.abs(most)) {
        most = here;
        to = p.name;
      }
      // The time planned is as far from the one flown as the difference.
      const at = p.sec === null ? null : timeOfDay(takeoff + p.sec);
      const plan = at === null ? takeoff + p.plan : at - 60 * so;
      const full = p.full && !sameName(p.full, p.name) ? nameHtml(p.full) : "";
      rows +=
        '<tr><td class="sdc-to">' +
        nameHtml(p.name) +
        (full ? below(full) : "") +
        "</td>" +
        cell(
          at === null ? "\u2013" : zuluText(at),
          i === 0 ? "takeoff" : zuluText(timeOfDay(plan)),
        ) +
        cell(
          i === 0 || at === null ? "" : signedText(so, String(Math.abs(so))),
          "",
        ) +
        cell(
          p.gal === null ? "\u2013" : usedText(p.gal, flown),
          p.left === null ? "" : tenthText(p.left),
        ) +
        "</tr>";
      const why = splitHtml(p.parts, here);
      if (why) {
        rows += '<tr class="sdc-label"><td colspan="4">' + why + "</td></tr>";
      }
    });
    const largest =
      Math.abs(most) < SPLIT_MIN
        ? ""
        : ' <span class="sdc-most">largest ' +
          signedMin(most) +
          ", to " +
          nameHtml(to) +
          "</span>";
    return {
      line: "Point by point" + largest,
      more:
        '<table class="sdc-table sdc-points"><tr class="sdc-label"><td>' +
        escapeHtml(route.name) +
        "</td>" +
        cell("Over", "Plan") +
        cell("Diff.", "min") +
        cell("Fuel left (" + headUnit(shownUnit(route)) + ")", "Plan") +
        "</tr>" +
        rows +
        "</table>",
    };
  }

  /**
   * The landings of a flight, the last at landing, as HTML, the latest
   * LANDINGS_SHOWN: a value not known is a dash, a tailwind below 0. Below
   * each, how it went and where it touched down, as far as that is known.
   * @param {number} landing
   * @param {Landing[]} landings
   * @param {Room | null} room
   */
  function landingsHtml(landing, landings, room) {
    const head = (/** @type {string} */ a, /** @type {string} */ b) =>
      "<td>" + a + below(b) + "</td>";
    const whole = (/** @type {number | null} */ v) => {
      const n = v === null ? 0 : Math.round(v);
      return v === null
        ? "\u2013"
        : n < 0
          ? signedText(n, String(-n))
          : String(n);
    };
    return (
      '<div class="sdc-head">Landings</div>' +
      '<table class="sdc-table sdc-landings"><tr class="sdc-label"><td></td>' +
      head("Touchdown", "ft/min") +
      head("Speed", "KIAS") +
      head("Crosswind", "kt") +
      head("Headwind", "kt") +
      "</tr>" +
      landings
        .slice(-LANDINGS_SHOWN)
        .map((l) => {
          const below = judgedHtml(l, room);
          return (
            "<tr>" +
            [
              zuluText(timeOfDay(landing - l.ago)),
              l.fpm === null ? "\u2013" : touchdownText(l.fpm),
              whole(l.kias),
              whole(l.cross),
              whole(l.head),
            ]
              .map((text) => "<td>" + text + "</td>")
              .join("") +
            "</tr>" +
            (below
              ? '<tr class="sdc-label"><td colspan="5">' + below + "</td></tr>"
              : "")
          );
        })
        .join("") +
      "</table>"
    );
  }

  /**
   * The cruise measured in the flight f, one by no route from start to
   * destination, a value for each altitude, below it SkyDemon's own figures
   * there, in the units its cruise profile has, as HTML: "" without any.
   * @param {Flown} f
   */
  function cruiseHtml(f) {
    const route = f.route || NO_ROUTE;
    const perf = route.performance;
    const unit = shownUnit(route);
    const indicated = !!perf && !perf.trueAirspeed;
    const speed = (/** @type {number} */ kt) =>
      Math.round(kt) + (indicated ? " KIAS" : " kt TAS");
    return figuresHtml(
      f.levels.map((l) => {
        const cruise = cruiseAt(perf, l.altFt);
        const said = [];
        if (cruise && cruise.kt > 0) {
          said.push(speed(cruise.kt));
        }
        if (cruise && cruise.burn > 0) {
          said.push(burnText(cruise.burn, route));
        }
        /** @type {string[]} */
        const notes = [];
        if (perf && said.length > 0) {
          notes.push(
            "SkyDemon's " +
              escapeHtml(perf.cruise || "cruise") +
              ": " +
              said.join(", "),
          );
        }
        if (flowOff(l.gph, l.flowGph)) {
          notes.push(
            '<span class="sdc-warn">By the tanks: the fuel flow says ' +
              flowSays(f, l.flowGph, "/h") +
              "</span>",
          );
        }
        return {
          label: "At " + thousands(l.altFt) + " ft, over " + l.minutes + " min",
          value:
            speed(indicated ? l.kias : l.kt) +
            ", " +
            usedText(l.gph, f) +
            " " +
            fuelUnitText(unit) +
            "/h",
          note: listHtml(notes),
        };
      }),
    );
  }

  /**
   * What the page says of the next route after a landing, see
   * Sender.nextRoute: its name by its airports, as its file's may be of
   * the plan's others too, text what the pilot does for it, "" for
   * nothing, and gal the fuel on board, in gallons.
   * @typedef {{ name: string, text: string, gal: number, lbsPerGallon: number }} NextRoute
   */

  /**
   * The next route, d's, once the aircraft landed at its start, as HTML, a
   * strip above the flight summed up: where it goes, unless its name says
   * no less, how long it is, what fuel it plans, and what to do for it. "" for
   * none, next null.
   * @param {RouteDetails | null} d
   * @param {NextRoute | null} next
   */
  function nextRouteHtml(d, next) {
    if (!d || !next) {
      return "";
    }
    const r = d.route;
    const legs = d.legs.legs;
    const of = routeOfText(r);
    const name = (/** @type {string} */ full, /** @type {string} */ ident) =>
      nameHtml(full || ident);
    const figures = [Math.round(d.legs.nm) + " NM"];
    if (d.legs.sec !== null) {
      figures.push(timeText(d.legs.sec));
    }
    const fuel = plannedFuel(r);
    if (fuel !== null) {
      figures.push(
        plannedText(fuel, r) +
          " planned" +
          (Number.isFinite(next.gal)
            ? ", " +
              fuelText(next.gal, shownUnit(r), next.lbsPerGallon, false) +
              " on board"
            : ""),
      );
    }
    const last = legs[legs.length - 1];
    const { from, fromName } = d.legs;
    const about = of ? [of] : [];
    if (fromName || last.toName || !namesEnds(next.name, from, last.to)) {
      about.push(name(fromName, from) + " to " + name(last.toName, last.to));
    }
    return (
      titleHtml("Next: " + escapeHtml(next.name)) +
      (about.length > 0
        ? '<div class="sdc-label">' + listHtml(about) + "</div>"
        : "") +
      "<div>" +
      listHtml(figures) +
      "</div>" +
      (next.text ? markedHtml("busy", next.text) : "")
    );
  }
