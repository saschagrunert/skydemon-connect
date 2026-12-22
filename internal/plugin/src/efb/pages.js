  // ---- The parts of the app's pages --------------------------------------

  /**
   * A value on a page with its name above it and maybe a note below, all
   * HTML, see figuresHtml, unless they are texts, see escapedFigures.
   * @typedef {{ label: string, value: string, note?: string }} Figure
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
            '<div class="sdc-figure"><div class="sdc-label">' +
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
   * column is wide enough, see STYLE; "" for none.
   * @param {Figure[]} figures
   */
  function pairsHtml(figures) {
    let pairs = "";
    for (let i = 0; i < figures.length; i += 2) {
      pairs += figuresHtml(figures.slice(i, i + 2), "sdc-two");
    }
    return pairs ? '<div class="sdc-pairs">' + pairs + "</div>" : "";
  }

  /**
   * A line of a page after its dot, as HTML, escaped: mark "ok", green,
   * "warn", amber, "busy", blue, or "", grey.
   * @param {string} mark
   * @param {string} text
   */
  function markedHtml(mark, text) {
    return (
      '<div class="sdc-item"><span class="sdc-mark' +
      (mark ? " " + mark : "") +
      '"></span>' +
      escapeHtml(text) +
      "</div>"
    );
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
  // not the fuel, with why.
  const NOT_LOADED = /^Fuel (?:and payload )?not loaded: /;

  // What tells that a route loaded, or handed to the avionics, isn't
  // there as planned: that points or altitudes are missing, or that points
  // went as positions, see SkyDemonConnectRoutePlugin.sayLoaded and
  // Sender.sendNow.
  const LOADED_BUT = / loaded without | not found/;

  // What tells that SkyDemonConnect can't read the routes, as its answers
  // say it, see noRouteYetText: a fault, not that none is saved yet, that
  // they are off, as the pilot chose, or are still being read.
  const ROUTES_FAULT =
    /^SkyDemonConnect: (?:SkyDemon's Routes folder |the route saved last can't be read|no Documents folder)/;

  /**
   * The dot of status, what happened to the newest route, see markedHtml:
   * amber where it was loaded only in part, else green where it was sent
   * or loaded for this flight, as sent says; amber too where the routes
   * can't be read.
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
   * What the status line says on every page: the most urgent of what the
   * app has to say, else what happened to the route and the cockpit:
   * mark, its dot's, see markedHtml, text, and note, at its end, which
   * step, "" for none; quiet, that its amber dot is enough, without the
   * line in amber: what the aircraft didn't take, from the takeoff on,
   * when the pilot has set it by hand. status, page, steps and taxi are the
   * Sender's, sent, whether the avionics have the newest route, for this
   * flight, failing, whether SkyDemonConnect doesn't answer, setup what
   * the set-up did or does, see SkyDemonConnectView.setupShown, and of
   * what it is, see Sender.setupOf.
   * @param {{ status: string, sent: boolean, failing: boolean, taxi: string, page: PageState, steps: StepsShown | null, setup: SetupShown, of: string }} s
   * @returns {{ mark: string, text: string, note: string, quiet?: boolean }}
   */
  function statusOf(s) {
    const { status, setup, steps } = s;
    if (s.failing) {
      return { mark: "warn", text: status, note: "" };
    }
    // Before takeoff the fuel and payload that differ.
    if (s.taxi) {
      return { mark: "warn", text: s.taxi, note: "" };
    }
    // A tap on Set up the cockpit now, handed to the route plugin.
    if (s.page.asks) {
      return { mark: "busy", text: s.page.asks, note: "" };
    }
    // The step, as the Cockpit page has it, e.g. for the airport alone
    // while the route starts elsewhere: how to have that loaded all the
    // same, or the avionics' question, its Route card says.
    if (steps && !steps.away) {
      return stepOf(steps, steps.short);
    }
    // A route to send or load, or a tap that asked for it, or the
    // avionics' question.
    if (s.page.send || s.page.asked || s.page.loading) {
      return { mark: "busy", text: status, note: "" };
    }
    // What a tap on Set up the cockpit now does, else nothing.
    if (s.page.setUp && setup.waiting && setup.summary) {
      return { mark: "busy", text: setup.summary, note: "" };
    }
    if (steps) {
      return stepOf(steps, status || steps.short);
    }
    // What the set-up said of them, which it won't do again by itself, see
    // Sender.loadsMissed.
    if (s.page.load && s.page.missed && /^Fuel /.test(s.page.load)) {
      return { mark: "warn", text: s.page.load, note: "" };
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
          note: "",
          quiet: s.page.flown,
        };
      }
      if (!setup.arrival && !setup.summary.endsWith("nothing set")) {
        if (mark === "ok" && s.of === "route") {
          const at = SET_AT.exec(setup.summary);
          return {
            mark,
            text: "Route loaded, cockpit set" + (at ? " " + at[0] : ""),
            note: "",
          };
        }
        if (!status) {
          return { mark: "", text: "Cockpit set", note: "" };
        }
      }
    }
    return { mark, text: status, note: "" };
  }

  /**
   * What the status line says while the page has steps, see statusOf:
   * text, and which step it is.
   * @param {StepsShown} steps
   * @param {string} text
   */
  function stepOf(steps, text) {
    return {
      mark: "busy",
      text,
      note: "Step " + (steps.at + 1) + " of " + steps.steps.length,
    };
  }

  /**
   * The status line, as HTML, of what statusOf says, with a triangle at
   * its end where more, that a tap opens more of it.
   * @param {ReturnType<typeof statusOf>} s
   * @param {boolean} more
   */
  function statusLineHtml(s, more) {
    return (
      '<div class="sdc-grow">' +
      markedHtml(s.mark, s.text) +
      "</div>" +
      (s.note ? '<div class="sdc-note">' + escapeHtml(s.note) + "</div>" : "") +
      (more ? '<div class="sdc-chevron"></div>' : "")
    );
  }

  /**
   * The steps to a set cockpit, as HTML, see StepsShown: a row of rings,
   * ticked where done, then what to do now, in full, and, once the
   * avionics have power, how long it lasted, of the seconds it has to, as
   * a bar; where nothing tells of the power for long, that this aircraft
   * may not.
   * @param {StepsShown} s
   */
  function stepsHtml(s) {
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
      titleHtml(escapeHtml(s.title)) +
      "<div>" +
      escapeHtml(s.text) +
      "</div>" +
      (bar ? '<div class="sdc-seconds">' + bar + "</div>" : "") +
      (s.stuck
        ? '<div class="sdc-warn">' + escapeHtml(STUCK_TEXT) + "</div>"
        : "")
    );
  }

  // What the page says where the battery or the avionics have shown no
  // power for SETUP_SIGNALS_MS: it can't tell an aircraft that tells
  // nothing of its power from one still off.
  const STUCK_TEXT =
    "On already? Then this aircraft doesn't tell the app that it has power," +
    " so the app can't set the cockpit: set it by hand";

  /**
   * The Plan page's route, as HTML: its name, its ends where the name
   * doesn't name them, see namesEnds, and their places, its distance, its
   * time in still air and its level, those it has.
   * @param {RouteDetails} d
   */
  function planHtml(d) {
    const r = d.route;
    const legs = d.legs.legs;
    const last = legs[legs.length - 1];
    const from = d.legs.from;
    const to = last ? last.to : from;
    const places = [];
    if (!namesEnds(r.name, from, to)) {
      places.push(escapeHtml(from) + " → " + escapeHtml(to));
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
      figures.push({ label: "Time", value: duration(d.legs.sec) });
    }
    const level = plannedLevel(r);
    if (level > 0) {
      figures.push({
        label: "Altitude",
        value: levelText(level, plannedFlightLevel(r)),
      });
    }
    return (
      '<div class="sdc-big">' +
      escapeHtml(r.name) +
      "</div>" +
      (places.length > 0
        ? '<div class="sdc-label">' + listHtml(places) + "</div>"
        : "") +
      figuresHtml(figures)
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
   * The route's fuel, payload and takeoff mass, see takeoffMass, as HTML,
   * the mass in red above its maximum, those it has: "" without any.
   * @param {RouteDetails | null} d
   */
  function fuelHeadHtml(d) {
    const r = d && d.route;
    const loads = (r && r.loads) || [];
    if (!d || !r || loads.length === 0) {
      return "";
    }
    /** @type {Figure[]} */
    const figures = [];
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
      const over =
        mass.maxKg > 0 && Math.round(mass.kg) > Math.round(mass.maxKg);
      const text = thousands(mass.kg) + " kg";
      figures.push({
        label: "Takeoff mass",
        value: over ? '<span class="sdc-low">' + text + "</span>" : text,
        note: mass.maxKg > 0 ? "of " + thousands(mass.maxKg) + " kg" : "",
      });
    }
    return figuresHtml(figures);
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
    [/^Heading bug (\d+°)/, (m) => ({ label: "Heading", value: m[1] })],
    [
      /^(NAV[12]) course (\d+°)/,
      (m) => ({ label: m[1] + " course", value: m[2] }),
    ],
    [
      /^Altimeter set to QNH ([\d.]+ \w+)/,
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
   * lines, those of what a cockpit set-up did, see SetupTold, sorted for
   * the page: figures, texts, the values it set, see SETUP_VALUES, the courses
   * with the heading where they are the same; bad, the lines of what the
   * aircraft didn't take; not, what wasn't set, each with why. What none
   * of them has, is in the lines alone, which the page shows below a tap.
   * route is the one whose payload it put in, for its weight, null where
   * that isn't known. Of a set again, earlier has the lines of what was
   * set before it: figures has their values too, but those lines changed.
   * @param {string[]} lines
   * @param {Pick<ServerRoute, "loads"> | null} [route]
   * @param {string[]} [earlier]
   * @returns {{ figures: Figure[], bad: string[], not: string[] }}
   */
  function setupCells(lines, route, earlier = []) {
    /** @type {Figure[]} */
    const figures = [];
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
        bad = [];
        not = [];
      }
      if (warnsLine(l)) {
        bad.push(l);
        drop(l);
        continue;
      }
      const left = /^([^:]*) not (?:set|loaded): (.*)$/.exec(l);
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
      // again after it changed is, see RecheckPass.readSetAgain.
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
      if (figure && earlier.length > 0 && n >= earlier.length) {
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
    const heading = figures.find((f) => f.label === "Heading");
    const same = figures.filter(
      (f) => heading && / course$/.test(f.label) && f.value === heading.value,
    );
    if (heading && same.length > 0) {
      heading.label = "Heading, course";
    }
    // The radios in the order of their numbers, in the first one's place.
    const radio = (f) => /^(COM|NAV)[12]( standby)?$/.test(f.label);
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
    return {
      figures: others,
      bad,
      not,
    };
  }

  /**
   * What a cockpit set-up of w will set, as far as it is known before it,
   * as the set-up works it out, see CockpitSetup.decide, by the sim's
   * facilities in w, its route airportRoute's for the airport alone:
   * figures, texts, the altitude, heading and QNH of now, the frequencies the
   * radios get, but on standby, the transponder's code, unless coded, that
   * it won't be set, see CockpitSetup.transponderDone, and, with loads, the
   * fuel and payload; not, why the transponder won't be, in words.
   * @param {SetupFor} w
   * @param {boolean} loads
   * @param {boolean} [coded]
   * @returns {{ figures: Figure[], not: string[] }}
   */
  function comingCells(w, loads, coded = false) {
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
    if (loads && fuel !== null) {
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

  // What the page says of too little fuel at the destination, by its
  // colour, see Live.low.
  const LOW_FUEL_TEXT = {
    "sdc-low": "No usable fuel left there",
    "sdc-warn": "Less than " + RESERVE_MIN + " min of usable fuel left there",
  };

  /** A distance ahead, in whole NM, below 10 to a tenth. */
  function aheadText(nm) {
    return nm.toFixed(nm < 9.95 ? 1 : 0);
  }

  /**
   * The next point of the route d flown and the destination, as HTML, by
   * live, the live log: the next one's name and the leg's altitude, as
   * planned, how far it is, how long to it, and the heading to steer,
   * without one, as before the takeoff, the leg's track; the destination,
   * how far, when, and the fuel left there, with SkyDemon's plan, on the
   * last leg without its name and distance again, and in words where that
   * is too little, see Live.low. "" while live follows no leg of d's.
   * @param {RouteDetails | null} d
   * @param {Live | null} live
   */
  function nextHtml(d, live) {
    if (!d || !live || !logsLive(live, d.route)) {
      return "";
    }
    const i = live.legIndex;
    const legs = d.legs.legs;
    const leg = legs[i - 1];
    const at = live.at[i];
    if (!leg || !at) {
      return "";
    }
    const big = (value, unit) =>
      '<div class="sdc-huge">' + value + "<span> " + unit + "</span></div>";
    const figures = [big(aheadText(at.nm), "NM")];
    if (at.ete !== null) {
      figures.push(big(duration(at.ete), "to go"));
    }
    const steer = live.heading || leg.track;
    figures.push(
      big(
        String(steer.deg).padStart(3, "0") + (steer.mag ? "°M" : "°T"),
        live.heading ? "HDG" : "TRK",
      ),
    );
    const end = live.at[legs.length];
    const to = legs[legs.length - 1];
    /** @type {string[]} */
    const last = [];
    /** @type {LowFuel} */
    let low = "";
    if (end && i < legs.length) {
      last.push(
        '<span class="sdc-name">' + nameHtml(to.to) + "</span>",
        aheadText(end.nm) + " NM",
      );
    }
    if (end && end.eta !== null) {
      last.push(zuluText(end.eta));
    }
    if (end && end.fuel !== null) {
      const unit = shownUnit(d.route);
      const fuel = fuelIn(end.fuel, unit, live.lbsPerGallon);
      const plan = plannedLeft(d)[legs.length];
      const text = tenthText(fuel) + " " + fuelUnitText(unit) + " left";
      low = live.low;
      last.push(
        fuelHtml(text, fuel, low) +
          (plan !== null
            ? ' <span class="sdc-dim">(plan ' + tenthText(plan) + ")</span>"
            : ""),
      );
    }
    return (
      '<div class="sdc-next"><div class="sdc-grow">' +
      '<span class="sdc-label">Next</span> <span class="sdc-to">' +
      nameHtml(leg.to) +
      "</span>" +
      (leg.toName && !sameName(leg.toName, leg.to)
        ? ' <span class="sdc-label">' + nameHtml(leg.toName) + "</span>"
        : "") +
      "</div>" +
      (leg.levelFt > 0
        ? '<div class="sdc-huge"><span>plan </span>' +
          altText(leg.levelFt, leg.flightLevel) +
          (leg.flightLevel ? "" : "<span> ft</span>") +
          "</div>"
        : "") +
      '</div><div class="sdc-row">' +
      figures.join("") +
      "</div>" +
      (last.length > 0
        ? '<div class="sdc-last">' +
          listHtml(last) +
          (low
            ? '<div class="' + low + '">' + LOW_FUEL_TEXT[low] + "</div>"
            : "") +
          "</div>"
        : "")
    );
  }

  // Below the fuel on board, as it hardly falls then.
  const UNLIMITED_TEXT = "MSFS: unlimited fuel is on";

  /**
   * What the aircraft does now, by live: its ground speed, the sim's
   * wind, the fuel on board and its flow, in unit, the one the route
   * shows fuel in, see shownUnit, with the gallons, see gallonsNote, and
   * that MSFS's unlimited fuel is on, see Tracker.unlimited: none before
   * its engines run.
   * @param {Live | null} live
   * @param {string} unit
   * @returns {Figure[]}
   */
  function liveFigures(live, unit) {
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
    const wind = live.wind;
    if (wind && Number.isFinite(wind.kt) && Number.isFinite(wind.dir)) {
      const dir = Math.round((wind.dir + 360) % 360) || 360;
      const calm = Math.round(wind.kt) < 1;
      figures.push({
        label: "Wind",
        value: calm
          ? "Calm"
          : String(dir).padStart(3, "0") + "°/" + Math.round(wind.kt),
        note: calm ? "" : "true, kt",
      });
    }
    const fob = fuel(live.fob, "");
    if (live.unlimited) {
      fob.note = listHtml((fob.note ? [fob.note] : []).concat(UNLIMITED_TEXT));
    }
    figures.push(Object.assign({ label: "Fuel" }, fob));
    if (live.flow > 0) {
      figures.push(Object.assign({ label: "Flow" }, fuel(live.flow, "/h")));
    }
    return figures;
  }

  /**
   * The destination of a route the aircraft landed at: its name, and that
   * in full.
   * @typedef {{ name: string, full: string }} LandedAt
   */

  /**
   * Where and when the aircraft landed, at, null elsewhere than at the
   * route's destination, and the flight summed up, see Measured, as the
   * HTML of the page Flight's first card: how long it flew and was off
   * blocks, by the block times t, the fuel used and the touchdown, beside
   * what the route planned, each where known, the block times
   * themselves, for the logbook, and the cruise measured; "" until it is
   * summed up, flown null, so that the page stays as it is at a touch and
   * go.
   * @param {BlockTimes} t
   * @param {LandedAt | null} at
   * @param {Flown | null} flown
   */
  function landedHtml(t, at, flown) {
    if (t.landing === null || !flown) {
      return "";
    }
    const place =
      at && at.full && !sameName(at.full, at.name) ? nameHtml(at.full) : "";
    const planned = flown.planned || { sec: null, fuel: null };
    /** @type {Figure[]} */
    const figures = [];
    if (t.takeoff !== null) {
      figures.push({
        label: "Flight time",
        value: duration(secondsBetween(t.takeoff, t.landing)),
        note: planned.sec !== null ? "planned " + duration(planned.sec) : "",
      });
    }
    if (t.offBlocks !== null && t.onBlocks !== null) {
      figures.push({
        label: "Block time",
        value: duration(secondsBetween(t.offBlocks, t.onBlocks)),
      });
    }
    if (flown.fuelGal !== null) {
      const route = flown.route || NO_ROUTE;
      const unit = shownUnit(route);
      figures.push({
        label: "Fuel used",
        value: fuelText(flown.fuelGal, unit, flown.lbsPerGallon, false),
        note:
          planned.fuel !== null
            ? "planned " + plannedText(planned.fuel, route)
            : gallonsNote(flown.fuelGal, unit, "").join(""),
      });
    }
    if (flown.touchdownFpm !== null) {
      figures.push({
        label: "Touchdown",
        value: thousands(Math.round(flown.touchdownFpm / 10) * 10) + " ft/min",
      });
    }
    return (
      titleHtml("Landed" + (at ? " at " + nameHtml(at.name) : "")) +
      '<div class="sdc-label">' +
      listHtml([zuluText(t.landing)].concat(place ? [place] : [])) +
      "</div>" +
      figuresHtml(figures) +
      '<div class="sdc-rule"></div>' +
      timesHtml(t, true) +
      cruiseHtml(flown)
    );
  }

  // The units fuel is shown in without a route.
  const NO_ROUTE = /** @type {ServerRoute} */ ({ fuelUnit: "L" });

  /**
   * The cruise measured in the flight f, a value for each altitude, with
   * SkyDemon's own figures there below, in the units its cruise profile
   * has, as HTML: "" without any.
   * @param {Flown} f
   */
  function cruiseHtml(f) {
    if (f.levels.length === 0) {
      return "";
    }
    const route = f.route || NO_ROUTE;
    const perf = route.performance;
    // SkyDemon's cruise profile has its speeds as indicated or as true.
    const indicated = !!perf && !perf.trueAirspeed;
    const speed = (kt) => Math.round(kt) + (indicated ? " KIAS" : " kt TAS");
    // With the gallons also of fuel in kg, whose burn burnText leaves so,
    // as the fuel and the flow of the aircraft have them, see liveFigures.
    const burn = (gph) =>
      burnText(fuelIn(gph, route.fuelUnit, f.lbsPerGallon), route) +
      (route.fuelUnit === "kg"
        ? " (" + gallonsNote(gph, shownUnit(route), "/h").join("") + ")"
        : "");
    return (
      '<div class="sdc-head">Cruise measured</div>' +
      figuresHtml(
        f.levels.map((l) => {
          const cruise = cruiseAt(perf, l.altFt);
          const said = [];
          if (cruise && cruise.kt > 0) {
            said.push(speed(cruise.kt));
          }
          if (cruise && cruise.burn > 0) {
            said.push(burnText(cruise.burn, route));
          }
          const notes = [];
          if (perf && said.length > 0) {
            notes.push(
              "SkyDemon's " +
                (perf.cruise || "cruise") +
                ": " +
                said.join(", "),
            );
          }
          if (
            l.flowGph > 0 &&
            Math.abs(l.gph - l.flowGph) > FLOW_OFF * l.flowGph
          ) {
            notes.push("by the tanks; the fuel flow says " + burn(l.flowGph));
          }
          return {
            label:
              "At " + thousands(l.altFt) + " ft, over " + l.minutes + " min",
            value: speed(indicated ? l.kias : l.kt) + ", " + burn(l.gph),
            note: listHtml(notes.map(escapeHtml)),
          };
        }),
      ) +
      '<div class="sdc-hint">For the weight, power and temperature flown. To' +
      " plan with it, type it into the cruise profile of your SkyDemon" +
      " aircraft.</div>"
    );
  }
