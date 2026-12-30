  // ---- shared: cockpit ----
  /**
   * What the cockpit set-up tells the pilot of route: summary, one line
   * of what it set and of what the aircraft didn't take, for the MFD, ""
   * where it set nothing and nothing failed; lines, all it did, set or
   * not, with where each value came from, and why one wasn't set, for the
   * EFB app's page and the log; ok while the aircraft took all it set;
   * parts and failed, the summary's, see setupSummary, for the EFB app's
   * page, which has room for all of it; later, what to tell instead once
   * a value it set changed after its read back, or one not taken at first
   * was set again, see recheck, null where none did: never fails. Its
   * own later is what the set-up's late read again tells after it.
   * again: it set again what the route, saved again in SkyDemon or another
   * from the same start, changed, see CockpitSetup.again; sim, where all
   * its summary names, set or not taken, is of the COM radios, whose
   * frequencies the sim's airport data changed, see simOnly; late: it
   * loaded the fuel and payload the set-up left out, whose lines it has
   * all the same, see CockpitSetup.loadLate, or set the altitude the
   * avionics lost, see altitudeBack. same: only its lines are new, not
   * its summary, told before, with its time.
   * @typedef {{ summary: string, lines: string[], ok: boolean, route: ServerRoute, parts: [string, string][], failed: string[], later: Promise<SetupTold | null>, again?: boolean, sim?: boolean, late?: boolean, same?: boolean }} SetupTold
   */

  /**
   * What the cockpit set-up, or a set again, last put in the aircraft:
   * its steps, by key, as read back, the airport at its start; level,
   * whether the route had an altitude; before, the values of SETUP_VARS
   * right before the set-up, by key; alone, it set up the airport alone,
   * see airportRoute; told, what a set again last said stays, by step
   * key, see sayStays; vors, the route's, see vorLegs; reread, its first
   * read again read the values, and settled, its late one is over, see
   * CockpitSetup.wentBack.
   * @typedef {{ steps: Map<string, SetupStep>, departure: any, vfr: boolean, level: boolean, before: Record<string, number>, alone: boolean, told: Map<string, string>, vors: ReturnType<typeof vorLegs>, reread: boolean, settled: boolean }} SetupApplied
   */

  /**
   * Whether the aircraft has flown, as the cockpit set-up takes it, see
   * CockpitSetup.flown: false before it has flown in the flight, and again
   * from a turnaround on, until it flies again; on the ground after a
   * landing before the turnaround, why the set-up waits; else true.
   * @typedef {boolean | string} SetupFlew
   */

  /**
   * A route for the cockpit set-up, with the sim's facilities of its
   * points: departure, the airport at its first point, null without, and
   * fixes, those of the points after it, null for none; noDeparture, why a
   * route that starts at an aerodrome has no departure, once looked up
   * again, see CockpitSetup.withDeparture; renew, of a route sent with a
   * tap on Send after a set-up in the flight, see CockpitSetup.anew;
   * plugin, sent with a tap after a route plugin's set-up while the app
   * had no record of the fuel and payload, see CockpitSetup.loads; turned,
   * its set-up's why tells of the turnaround it sets up in, see
   * turnaroundWhy; tapped, sent or set up with a tap, see anew; still, the
   * aircraft stood still since, so that it doesn't wait for a turnaround,
   * see heldUp; afterAirport, a route's after a set-up of the airport
   * alone, see set; why, why it is set up, see armedLine; fis, the
   * departure's FIS of openAIP's, see CockpitSetup.withFis, null for none;
   * runway, the departure's the aircraft is lined up on, with HeadingBug's
   * switch on, null for none.
   * @typedef {{ route: ServerRoute, departure: any, fixes: any[], noDeparture?: string, renew?: SetupRenew, plugin?: boolean, turned?: boolean, tapped?: boolean, still?: boolean, afterAirport?: boolean, why?: string, fis?: { mhz: number, what: string, part: string, name: string, from: string } | null, runway?: LinedUp | null }} SetupFor
   */

  /**
   * A cockpit set-up to start over with a tap on Send, see
   * CockpitSetup.anew: told, that its wait for the avionics' power was
   * logged.
   * @typedef {{ told?: boolean }} SetupRenew
   */

  /**
   * The fuel and payload the aircraft holds, see loadsHeld: gallons, all
   * tanks together, lbs, all stations together, and stations, the
   * payload of each, by its index.
   * @typedef {{ gallons: number, lbs: number, stations: number[] }} LoadsHeld
   */

  /**
   * The fuel and payload the app followed since it last set up or loaded
   * them, see CockpitSetup.loads: as it left them, the fuel less what
   * burnt since, see CockpitSetup.lookLoads; ran, the engines ran at the
   * last look; at, the sim time of the last look, in seconds; own, what
   * the pilot changed, null for nothing: now, what the aircraft held as
   * it was first seen, was, the record then, or now null where a route
   * plugin's set-up left no record of them.
   * @typedef {LoadsHeld & { ran: boolean, at: number, own: { now: LoadsHeld | null, was: LoadsHeld | null } | null }} LoadsRecord
   */

  /**
   * The avionics' fuel totalizer, which the cockpit set-up sets once it
   * loaded the fuel, see CockpitSetup.totalizer: name, of the avionics,
   * e.g. "G1000"; gallons(), the fuel on board as the avionics count it,
   * e.g. all of it or the usable, in US gallons, which what names, e.g.
   * "the usable fuel on board"; set(gallons), sets its fuel remaining,
   * and returns what it set, e.g. "fuel totalizer", or the G3000's
   * "fuel totalizer and fuel on board".
   * @typedef {{ name: string, gallons: () => number, what: string, set: (gallons: number) => string }} FuelTotalizer
   */

  /**
   * A value the cockpit set-up sets: key, of SETUP_VARS; want, as read
   * back; set, how it is set, e.g. by a key event, see keySetter, which
   * never fails; group, the part of the summary it is in, part what it
   * adds there; label, its name as not taken there; keeper, what of the
   * aircraft holds it, e.g. "radio", for a value that went back, see
   * recheck; what, the value as the lines name it, e.g. "COM1 Delivery
   * 121.730", text, how they say a value of it, e.g. "121.730"; line,
   * what the page says once it was taken, notTaken once it wasn't.
   * result: "set", "not" or "" for changed meanwhile, once read back,
   * see readStep; got, what was read back, shown, the line said of it
   * since, and back, what the aircraft put back, or held as one not
   * taken at first, once set again, see recheck; byKnob: a KAS 297B's
   * knob clicked to set it, stepped: its key event's steps moved it but
   * stopped short, near: the nearest its steps reach, taken as want, see
   * altitudeSet, or the sim's sea-level pressure of the QNH's, see
   * qnhSteps, and inHg, the QNH told in inHg, unselected: the avionics'
   * altitude select still not initialised after it, see altitudeNudged.
   * side: what the other side of its radio held at the read back, of a
   * set-up and of a set again, see radioSide, which the pilot's flip is
   * told by, see radioFlipped, and a set again a fresh side's change by.
   * over: whether it is set over a value, any without, e.g. not over a
   * code ATC assigned, see transponderSteps.
   * byGps: NAV1's course, to the runway's though the route has a VOR, see
   * courseSteps.
   * @typedef {{ key: string, want: number, set: (live: () => boolean) => Promise<unknown>, group: string, part: string, label: string, keeper: string, what: string, text: (v: number) => string, line: string, notTaken: string, result?: string, got?: number, shown?: string, back?: number, byKnob?: boolean, stepped?: boolean, near?: number, inHg?: boolean, unselected?: boolean, side?: number, follows?: { key: string, vor: string }, byGps?: boolean, over?: (v: number) => boolean }} SetupStep
   */

  /**
   * A route whose set-up waits until the airport's alone has run, see
   * CockpitSetup.airportFirst, by what set was called with, and tap, its
   * tap, see CockpitSetup.anew.
   * @typedef {{ route: ServerRoute, departure: any, fixes: any[], current: () => boolean, why?: string, tap: { id: string, renew: SetupRenew, anew: boolean, plugin: boolean } | null }} SetupBehind
   */

  /**
   * What a set-up decided to set, see CockpitSetup.decide: w, the route
   * with its departure; now, what the aircraft held right before, by key;
   * alone, w is an airport alone, see airportOnly; steps, what it sets,
   * and skipped, the lines of what not; own, what the pilot changed since
   * the airport's set-up, see CockpitSetup.keepOwn; plan, the fuel and
   * payload to load, null for none, and loaded, what putting them in did
   * where that was before, see CockpitSetup.loadEarly, else null.
   * @typedef {{ w: SetupFor, now: Record<string, number>, alone: boolean, steps: SetupStep[], skipped: string[], own: { lines: string[], steps: SetupStep[] }, plan: ReturnType<typeof loadsPlan>, loaded: ReturnType<typeof loadedLine> | null }} SetupDecided
   */

  /**
   * The fuel and payload loaded before the avionics had power, see
   * CockpitSetup.loadEarly: route, whose they are; at, when, by Date.now;
   * plan and skipped, as loadsPlan has them, plan null for nothing to load;
   * back, its load's line once read back, null for none; lost, that the
   * aircraft put back its own since, see CockpitSetup.booting.
   * @typedef {{ route: ServerRoute, at: number, plan: ReturnType<typeof loadsPlan>, skipped: string[], back: { line: ReturnType<typeof loadedLine> | null } | null, lost: boolean }} EarlyLoads
   */

  // What a set again waits for as the avionics' power doesn't last yet, for
  // the log, see CockpitSetup.again.
  const AGAIN_NO_POWER = "for the avionics' power to last";

  /**
   * Sets up the cockpit for a route at its start, as the route plugin
   * loads it by itself there, or the EFB app sends it so: the fuel and
   * payload, the COM radios to the departure's ATIS and the frequencies
   * the pilot calls first there, see comSteps, the NAV radios to the
   * route's first VORs, see navaidSteps, the ADF's standby to its first
   * NDB, the heading bug to the first leg's course, the course selectors
   * to the course in to their VORs, see courseSteps, the altimeter to
   * QNH, and the autopilot's altitude to its level. Once a flight, so
   * that what the pilot sets after it stays, e.g. a clearance, also with
   * a route saved anew, but anew once the pilot sends the route with a
   * tap, see anew; only on the ground at the start, before the
   * aircraft has flown, or in a turnaround after a landing, on blocks
   * with every engine stopped, which starts it over, see flown, and
   * while on: the switch on the EFB app's page,
   * which SkyDemonConnect keeps and tells with each answer. Each value
   * is set whatever the aircraft held, also one the pilot set before,
   * e.g. while the route waited for the switch, the start or the end of
   * a taxi, or in a flight started with the avionics on: in the seconds
   * after the avionics' power came, the aircraft changes its own as it
   * boots, e.g. a GTN restoring its frequencies, which can't be told
   * from the pilot's. One whose radio or data is missing is left out,
   * said in its line. Without power for the
   * avionics yet, as cold and dark, the route waits for it to last, see
   * tick and watchPower. What it set is read back, and twice more a
   * while later, see recheck, each of which sets again, once, what didn't
   * stay or wasn't taken: one the pilot sets after the last stays. Each
   * step it takes is in state, which SkyDemonConnect logs as it changes:
   * never one that no longer holds. The fuel loaded sets the avionics'
   * fuel totalizer too, where it has one, see setTotalizer.
   */
  class CockpitSetup {
    /**
     * @param {() => FacilityLoader | null} [facLoader] the sim's facility
     * loader, null without one yet, to look the departure up again by:
     * see withDeparture.
     */
    constructor(facLoader) {
      this.facLoader = facLoader || (() => null);
      // fisAt: openAIP's FIS at an airport, see openaipFis, a test's.
      this.fisAt = openaipFis;
      // on: the switch, as SkyDemonConnect's last answer had it, loadsOn
      // the fuel and payload's own, refuelOn that of the fuel at a stop,
      // see keepsFuel. The rest is the flight's, see reset,
      // set here too for their types.
      this.on = true;
      this.loadsOn = true;
      this.refuelOn = true;
      // next: the frequency called next, on COM1's standby.
      this.next = new NextCall(this);
      // nextVor: the VOR flown to next, on NAV1's.
      this.nextVor = new NextVor(this);
      // bug: the heading bug, at takeoff and on final, with NAV1's course.
      this.bug = new HeadingBug(this);
      // looking: a set-up looks for its departure, see setUp.
      this.looking = false;
      /** @type {{ for: SetupFor, why: string } | null} */
      this.parked = null;
      /** @type {SetupBehind | null} */
      this.behind = null;
      this.generation = 0;
      this.polls = 0;
      this.waitedAt = 0;
      this.signals = "";
      this.state = "";
      this.done = false;
      this.why = "";
      /** @type {boolean | null} */
      this.powered = null;
      this.stable = false;
      this.busSeen = false;
      this.poweredAtStart = false;
      this.power = { text: "", key: "" };
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.stableTimer = null;
      /** @type {SetupFor | null} */
      this.waiting = null;
      /** @type {{ w: SetupFor, current: () => boolean } | null} */
      this.againFor = null;
      this.againSeq = 0;
      /** @type {{ id: string, renew: SetupRenew, anew: boolean, plugin: boolean } | null} */
      this.tap = null;
      /** @type {SetupFor | null} */
      this.lookingAnew = null;
      // onNotAnew: told why a set-up to start over with a tap gave up,
      // see giveUp, e.g. "taxiing"; the EFB app's Sender notifies.
      /** @type {(why: string) => void} */
      this.onNotAnew = (why) =>
        console.log("[SkyDemonConnect] Cockpit not set up anew: " + why);
      // loading: the EFB app's load running, with Load or a load again,
      // until its read back ended, null without, also in a route plugin:
      // a set-up waits for it, and the record isn't followed meanwhile,
      // see loadsLanded and lookLoads.
      /** @type {() => Promise<unknown> | null} */
      this.loading = () => null;
      // The EFB app forgets its previous load as this one goes in.
      /** @type {() => void} */
      this.onLoad = () => {};
      // totalizer: the avionics' fuel totalizer, null without, as in the
      // EFB app, see setTotalizer; a route plugin gives its avionics'.
      /** @type {() => FuelTotalizer | null} */
      this.totalizer = () => null;
      // altInitialized: whether the avionics' altitude select is
      // initialised, see altitudeSet, null where that can't be told, as
      // in the EFB app; a route plugin gives its avionics'.
      /** @type {() => boolean | null} */
      this.altInitialized = () => null;
      /** @type {{ done: Promise<unknown>, end: () => void } | null} */
      this.putting = null;
      this.reset();
    }

    /**
     * Forgets the route waiting, for the avionics' power or another
     * reason, if it is route's, or any with none, and what it waited for,
     * see why, but what was set up; a set again waiting, see againFor,
     * too, if it is route's, or any with none. With why, why it is
     * forgotten, e.g. "the flight was left", state says so and the log
     * too, else state goes; park keeps it to be set up again once that
     * ends, see rearm, but not one sent with a tap to start over a set-up
     * it would keep, see keepsEarlier: that one gives up, see giveUp, as
     * nothing checks the aircraft meanwhile.
     * @param {ServerRoute | null} [route]
     * @param {string} [why]
     * @param {boolean} [park]
     */
    forget(route, why, park) {
      // A set again waiting is forgotten too: another route may take
      // over. One queued or running only gives up for another route, see
      // set, as each route comes here first, also one saved again.
      const a = this.againFor;
      if (a && (!route || a.w.route.id === route.id)) {
        this.dropAgain();
      }
      if (this.behind && (!route || this.behind.route.id === route.id)) {
        this.behind = null;
      }
      const w = this.waiting;
      if (!w || (route && w.route.id !== route.id)) {
        return;
      }
      if (park && why && w.renew && this.keepsEarlier()) {
        this.parked = null;
        this.giveUp(w, why);
        return;
      }
      this.waiting = null;
      this.why = "";
      this.parked = park && why ? { for: w, why } : null;
      if (why) {
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            " forgotten: " +
            why +
            (park ? "; armed again once it is the route again" : ""),
        );
      }
      if (!this.done) {
        this.state = why
          ? "Cockpit set-up forgot " + w.route.name + ": " + why
          : "";
      }
    }

    /**
     * Sets up again for the route parked, see forget, once route, the
     * newest, is it again, nothing set up in this flight, or it was sent
     * with a tap on Send to start over, see anew, and none waits:
     * said in the log and state, see armedLine and keep.
     * @param {ServerRoute | null} route
     */
    rearm(route) {
      const p = this.parked;
      if (!p || this.waiting || (this.routeRan() && !p.for.renew) || !route) {
        return;
      }
      if (route.id !== p.for.route.id) {
        return;
      }
      this.parked = null;
      const why = "armed again after " + p.why;
      this.waiting = Object.assign({}, p.for, { route, why });
      console.log(
        "[SkyDemonConnect] cockpit set-up for " + route.name + ": " + why,
      );
    }

    /**
     * Keeps the set-up waiting by SkyDemonConnect's last answer, its
     * route, null for none, and reason, why, see noneKind: also while it
     * doesn't answer or tells nothing yet, so that the cockpit is set up
     * all the same. Forgotten once another route is the newest, none is
     * saved any more or SkyDemon routes are off, and set up again once
     * the route is the newest again, see rearm. With them off, nothing
     * waits for the next flight either, see waitsForNext. The airport
     * alone waits on with or without a route, but for routes off, after
     * which it is looked for again, see airportRetry: only a route's own
     * set-up takes its place, see set.
     * @param {ServerRoute | null} route
     * @param {string} reason
     */
    keep(route, reason) {
      const w = this.waiting;
      const kind = route ? "" : noneKind(reason);
      if (!w) {
        if (kind === "off") {
          this.dropNext();
        }
        this.rearm(route);
        return;
      }
      const alone = airportOnly(w.route);
      let why = "";
      if (kind === "off") {
        why = "SkyDemon routes were off";
        if (alone) {
          // As if its search went unanswered, see airportRetry.
          this.airportFails = 1;
        }
      } else if (kind === "none" && !alone) {
        why = "no route was saved any more";
      } else if (route && route.id !== w.route.id && !alone) {
        why = "another route came";
      }
      if (why) {
        this.forget(null, why, !alone);
      }
    }

    /**
     * The line of state that tells w's route and why it is set up, e.g.
     * "For EDSB-EDDS: sent by itself at its start", "" without.
     * @param {SetupFor | null} w
     */
    armedLine(w) {
      return w && w.why ? "\nFor " + w.route.name + ": " + w.why : "";
    }

    /** Starts over, for a new flight. */
    reset() {
      // over: done, tried or given up in this flight. stable: the
      // avionics' power lasted, see watchPower, false while they have
      // none; busSeen: the avionics bus or circuit had power, see
      // avionicsPowered; loads: the fuel and payload the app followed
      // since it last set up or loaded them in this flight, see
      // LoadsRecord, null before: taken by a set-up that loads none
      // where there is none yet, and at the end of each load, see
      // takeLoads, followed by lookLoads. polls counts the
      // flight's polls; stableTimer is the timer that tells once the
      // avionics' power lasted, null without. waiting: the route to
      // set up for once the avionics have power, null without; told: a
      // wait for power was logged in this flight, since waitedAt, by
      // Date.now, and signals: its power signals, see powerSignals, as
      // logged after SETUP_SIGNALS_MS, "" before.
      // state: what it does or did, as text, its first line a summary,
      // for the page and SkyDemonConnect's log, "" before it waits or
      // tells anything, see attempt; done: that state is what it set up,
      // see setupDoneText, not why it waits or didn't; why: why the route
      // waiting isn't set up now, e.g. "taxiing", "" while it waits for
      // the avionics' power or none waits.
      // generation counts the flights, and the set-ups started over, see
      // startOver, or by a route's after the airport's, see setUp, so that
      // a set-up of the flight before, or one started over, says nothing
      // more; parked: a route forgotten for a reason that may end,
      // { for, why }, see forget and rearm, null without, as a new flight
      // sends its route anew; behind: the route
      // that waits until the airport's set-up has run, see airportFirst,
      // null without; powered whether the avionics had power at the last
      // look, null before, and power what their power signals said as
      // their key last changed, see powerSummary.
      // applied: what the set-up, or a set again, last put in the
      // aircraft, null before; setupRoute: the route set up, or the one of
      // the same start since, null before; ranRoute: the one of them whose
      // set-up or set again ran, null before, see dropAgain; againFor: a
      // set again waiting for the set-up to have run, the switch, the
      // start, the end of a taxi or power, null without, againWhy what it last
      // waited for; againRun: the set again running, or the altitude's, see
      // altitudeBack, which the next waits for; againSeq counts the flights and the routes that took over,
      // see forgetAgain, so that a set again queued or running then gives
      // up. See again. latest: what the set-up, or a set again, last told,
      // see attempt, null before: only its recheck tells, see recheck, also
      // once tellMore told more of it.
      // freqs: the departure's frequencies in the sim, as the set-up
      // looked them up, see frequencyList, for SkyDemonConnect's log, ""
      // before.
      /** @type {SetupTold | null} */
      this.latest = null;
      // toldLast: what the pilot was told last, latest or what was told of
      // it since, see tellRecheck and tellMore; lateLoads: the route set up
      // without its fuel and payload, with a tap after a landing before its
      // turnaround, or with the parking brake off, see brakeHolds, and
      // whether it is the newest, null without, see loadLate.
      /** @type {SetupTold | null} */
      this.toldLast = null;
      this.freqs = "";
      // With its type here, though clear has it too.
      /** @type {ServerRoute | null} */
      this.setupRoute = null;
      // againSets: the lines of what the set again waiting for the
      // avionics' power, or running since, sets, none without, see again
      // and pending. dark: what the aircraft held at the last look
      // without that power, since a set-up, null once it lasted, and booted
      // what the avionics changed of it as they started, by key, see
      // noteBooted.
      /** @type {Promise<unknown>} */
      this.againRun = Promise.resolve();
      /** @type {Record<string, number> | null} */
      this.dark = null;
      /** @type {Map<string, { at: number, was: number }>} */
      this.booted = new Map();
      // landing: the landing, as Blocks counts them, the set-up started
      // over after, see flown, 0 before one, landedAt when, by Date.now,
      // and turned whether the aircraft stands in its turnaround, as last
      // looked at, see lookPower; turnedAt: the landing whose
      // turnaround it took, see flown, and rearmedAt the one whose newest
      // route was looked at, see rearms, 0 before; legFrom: where the
      // flight flown to that landing began, the first takeoff of
      // Blocks.takeoffs from legStart on, or from Blocks.flightTakeoff,
      // whichever is later, none for a flight started in the air, see
      // flewFrom, and legRoute the ID of the route flown to that landing,
      // see afterLanding, "" for none; legNewest: the newest route as that
      // flight took off, null without, see nextFromHere, and legNoted the
      // index of that takeoff, -1 before one, see flown; flying: the ID of
      // the route the avionics took last, see flies, "" for none; legStart,
      // the next flight's first; turnText: how the aircraft stands in the
      // turnaround, see turnaroundText, as of the last look after a
      // landing, "" before; movedFor: the landing after which the
      // aircraft moved on the ground since, see moved, 0 before.
      this.landing = 0;
      /** @type {number} */
      this.landedAt = 0;
      this.turned = false;
      this.movedFor = 0;
      /** @type {string} */
      this.turnText = "";
      this.turnedAt = 0;
      this.rearmedAt = 0;
      /** @type {{ lat: number, lon: number }[]} */
      this.legFrom = [];
      /** @type {ServerRoute | null} */
      this.legNewest = null;
      this.legNoted = -1;
      this.legRoute = "";
      this.flying = "";
      /** @type {number} */
      this.legStart = 0;
      this.powered = null;
      this.power = { text: "", key: "" };
      // over: a set-up ran in this flight, or since it started over;
      // overAt: where the aircraft stood as it started, see moved.
      /** @type {{ lat: number, lon: number } | null} */
      this.overAt = null;
      this.stable = false;
      this.busSeen = false;
      this.flightStarts();
      /** @type {LoadsRecord | null} */
      this.loads = null;
      // loadsRun counts the set-up's loads that ended: unlike loads, the
      // record, which is taken without one too.
      /** @type {number} */
      this.loadsRun = 0;
      // powerAt: when the power signals last changed, by Date.now, 0
      // before, see booting; early: the fuel and payload loaded before the
      // avionics had power, until the set-up told of them, null without,
      // see loadEarly.
      /** @type {number} */
      this.powerAt = 0;
      /** @type {EarlyLoads | null} */
      this.early = null;
      // putting: the set-up's load in flight, from its sends until its
      // read back ended, see putLoadsIn, with done, which resolves then,
      // and end, which resolves it, null without: the record isn't
      // followed meanwhile, and a set-up waits for it, see loadsLanded.
      // One of the flight before ends at once.
      if (this.putting) {
        this.putting.end();
      }
      /** @type {{ done: Promise<unknown>, end: () => void } | null} */
      this.putting = null;
      // tap: the tap on Send to take in by the next set of its route,
      // see anew, null without; lookingAnew: the route waiting whose
      // set-up to start over looks for its departure, see setUp, null
      // without.
      // ownHeld: what the aircraft held, by key, right before the
      // flight's first set-up that set it, never replaced, also not by a
      // set-up started over, see startOver; ownBack: the values it put back,
      // or held as one not taken at first, after it was set, by key, all
      // the flight's: the late read again tells the aircraft's own by
      // them, see recheckPass. tapped: the frequencies the pilot tapped
      // since the last set-up began to set, by key, see takeOwn.
      /** @type {Map<string, number[]>} */
      this.tapped = new Map();
      this.polls = 0;
      this.unpowered();
      this.clear();
      // arrivals: the destinations whose arrival presets were taken on in
      // this flight, until its turnaround, see nextFlight, by arrivalKey,
      // arrivalFails how often each failed, arrivalFor the ID of the
      // route they were last asked for, "" before, arrivalRoute that
      // route, null before, and arrivalAir whether in the air, or landed
      // on the way to its end: see arrive and arrivalOf.
      this.nextFlight();
      this.next.reset();
      this.nextVor.reset();
      this.bug.reset();
      // airportAt: the landing, as landing counts them, 0 for the
      // flight's start, whose turnaround the airport where the aircraft
      // stands was looked for in, to set up without a route, see airport,
      // -1 for none yet; airportFails: its searches in a row there that
      // the sim didn't answer, 1 too where it was forgotten as SkyDemon
      // routes went off, see keep, airportWhy why the last was asked,
      // airportTap whether with a tap, which it stays as asked again, and
      // airportSearch the search running, null without, see airport;
      // turnLooked: the landing whose turnaround was looked at, see
      // turnaroundNew, 0 before.
      this.airportAt = -1;
      /** @type {number} */
      this.airportFails = 0;
      this.airportWhy = "";
      this.airportTap = false;
      /** @type {object | null} */
      this.airportSearch = null;
      this.turnLooked = 0;
      // newest: the newest route of SkyDemonConnect's last answer, null
      // without, see refreshWaiting and nextFromHere.
      /** @type {ServerRoute | null} */
      this.newest = null;
    }

    /**
     * Whether the aircraft stands in a turnaround not looked at yet, see
     * flown, by blocks: true once a turnaround, at its first call there,
     * so that the caller decides then whether a route counts at the
     * stand, see airport. Call it after flown.
     * @param {Blocks} blocks
     */
    turnaroundNew(blocks) {
      const g = blocks.ground;
      if (
        !g ||
        this.landing === 0 ||
        g.landing !== this.landing ||
        this.turnedAt !== g.landing ||
        this.turnLooked === g.landing
      ) {
        return false;
      }
      this.turnLooked = g.landing;
      return true;
    }

    /**
     * Whether the turnaround after the last landing is yet to be decided,
     * see turnaroundNew. Call it after flown.
     */
    turnaroundDue() {
      return this.turnLooked !== this.landing;
    }

    /**
     * Starts the set-up over as the aircraft moved on the ground, without
     * having flown, farther than NEAR_START_M from where the caller last
     * decided which route counts, e.g. as MSFS put it at another airport
     * within the flight: where a set-up ran, as after a landing, see
     * afterLanding, so that the new place sets up once, as at a start,
     * but not where it ran here already, as it waited for this place and
     * the caller tells of the move only after it, see overAt;
     * else a route's set-up waiting waits on as usual, but one of the
     * airport alone, of the place left, is forgotten. Either way the
     * airport where the aircraft stands now may set up without a route,
     * see airport. After a landing, the flight flown to it ends for the
     * set-up: where it began is a start as any, see flewFrom, and what
     * sets up is no longer said to be after the landing, see
     * noteTurnaround. Returns whether the caller is to have it set up the
     * route at its start there anew: as it started over, or none ran or
     * waits, e.g. as the avionics were off at the place left.
     */
    moved() {
      this.airportAt = -1;
      this.legFrom = [];
      this.movedFor = this.landing;
      if (this.over) {
        const at = this.overAt;
        const here = planePosition();
        if (
          at &&
          distanceM(at.lat, at.lon, here.lat, here.lon) <= NEAR_START_M
        ) {
          return false;
        }
        this.afterLanding(true);
        return true;
      }
      if (this.early) {
        // As afterLanding: the new place may come with loads of its own.
        this.early = null;
        if (!this.inFlight()) {
          this.takeLoads();
        }
      }
      if (this.waiting && airportOnly(this.waiting.route)) {
        this.forget(this.waiting.route, "the aircraft moved");
      }
      return !this.waiting;
    }

    /**
     * Whether a route's set-up ran in this flight, see over: not one of
     * the airport alone, see airportRoute, after which a route still sets
     * up, see set.
     */
    routeRan() {
      return this.over && !airportOnly(this.setupRoute);
    }

    /**
     * Whether airport would look for the airport where the aircraft
     * stands now, by flew and tapped as there: so that a caller asks
     * only then. Also again where the sim didn't answer its search there,
     * or it waited for the next flight, see airportRetry. Tapped, also
     * after a landing before the turnaround, e.g. with the engine running,
     * see heldUp.
     * @param {SetupFlew} flew
     * @param {boolean} [tapped]
     */
    airportDue(flew, tapped) {
      return (
        (flew === false || (!!tapped && flew !== true)) &&
        !this.looking &&
        onGround() &&
        positionKnown() &&
        (!!tapped ||
          (!this.over &&
            !this.waiting &&
            (this.airportAt !== this.landing || !!this.airportRetry())))
      );
    }

    /**
     * Why the airport where the aircraft stands is to be looked for
     * again, see airport, as the sim didn't answer its search there, as
     * it may while it still loads the flight: ARRIVAL_TRIES times at
     * most, not while one runs; or as it was forgotten while it waited,
     * as SkyDemon routes went off, see keep; or as it waited for the next
     * flight, see waitsForNext, and does no more. "" where it isn't.
     */
    airportRetry() {
      const again =
        this.airportFails > 0 &&
        this.airportFails < ARRIVAL_TRIES &&
        !this.airportSearch;
      return this.airportAt === this.landing &&
        (again || (this.held && !this.waitsForNext()))
        ? this.airportWhy
        : "";
    }

    /**
     * Whether the airport's set-up, see airport, waits for the next flight
     * in a turnaround: the pilot has just shut down, needs none of it yet,
     * and what they tuned, and the QNH as it is then, would be gone or old
     * by the time they fly. Until the avionics have power again, having
     * been off in the turnaround, also from before it on, see watchPower,
     * or a route came to count there, see nextCame, which sets up itself
     * but where it starts elsewhere, or where the flight flown began, see
     * nextFromHere. Not once the aircraft moved on the ground since, see
     * moved, a start as any.
     */
    waitsForNext() {
      return (
        this.landing > 0 &&
        this.movedFor !== this.landing &&
        !this.nextHere &&
        !this.nextFromHere() &&
        !(this.wentOff && this.powered)
      );
    }

    /**
     * Whether the newest route is the next flight's though it starts where
     * the flight flown began, see flewFrom, e.g. after circuits, so that
     * it sets nothing up itself: saved, or picked, since the landing, also
     * the route flown once more, or another than the avionics took last
     * that leads elsewhere, e.g. one saved in the air, but not the newest
     * as that flight took off already, see legNewest, e.g. one answered
     * with KEEP before it.
     */
    nextFromHere() {
      const route = this.newest;
      const before = this.legNewest;
      return (
        !!route &&
        nearStart(route) &&
        this.flewFrom(route) &&
        (savedSince(route, this.landedAt) ||
          (route.id !== this.legRoute &&
            !nearEnd(route) &&
            !(
              before &&
              before.id === route.id &&
              before.savedAt === route.savedAt
            )))
      );
    }

    /**
     * Notes that a route came to count since the landing where the
     * aircraft stands, sent or loaded there, also one from elsewhere with
     * a tap, or that the pilot tapped to have the airport set up: the next
     * flight is at hand, see waitsForNext.
     */
    nextCame() {
      this.nextHere = true;
    }

    /**
     * Has the airport's set-up wait for the next flight, see waitsForNext,
     * why telling why no route counts, for the log, see sayNext.
     * @param {string} why
     */
    waitForNext(why) {
      this.airportAt = this.landing;
      this.airportFails = 0;
      this.airportWhy = why;
      this.held = true;
      this.sayNext();
    }

    /**
     * Says that the airport's set-up waits, see waitForNext: in state, and
     * once after a landing in the logs, but not with the set-up off, as
     * nothing ends that wait then.
     */
    sayNext() {
      if (!this.held) {
        return;
      }
      if (!this.on) {
        this.state = "Cockpit not set up: the set-up is off";
        return;
      }
      this.state = SETUP_NEXT_TEXT + "\n" + SETUP_NEXT_HOW;
      if (!this.heldSaid) {
        this.heldSaid = true;
        setupNote(
          "nothing set after the landing, " +
            this.airportWhy +
            "; waits for a route from here, or the avionics on again",
        );
      }
    }

    /**
     * Ends the airport's wait for the next flight, see waitForNext, where
     * its route is at the stand, or SkyDemon routes are off, or, with why,
     * the aircraft flies without one, which state says then: should it be
     * without a route at that stand once more, it waits anew.
     * @param {string} [why]
     */
    dropNext(why) {
      if (this.held) {
        this.held = false;
        // As if its search went unanswered, see airportRetry.
        this.airportFails = 1;
        this.state = why ? "Cockpit not set up: " + why : "";
      }
    }

    /**
     * Sets up the cockpit without a route, as no route counts for the
     * flight, e.g. the newest starts elsewhere, see startsElsewhere, or
     * none was saved: for the airport where the aircraft stands, see
     * airportHere and airportRoute, its QNH and COM radios, as a route's
     * set-up sets them at its departure, see attempt, nothing of a
     * route's. Once at the flight's start on the ground before the
     * aircraft has flown, as flew tells, see flown, and once in each
     * turnaround, there only as the next flight nears, see waitsForNext,
     * or after a move on the ground, see moved; not once a set-up ran or
     * waits there; tapped, with a tap on the EFB app's Send or Set up the
     * cockpit now, anew, see anew, also after one. It waits, sets, reads
     * back and reads again as a route's set-up does, see set;
     * why tells why, for the log and state, see armedLine. Without an
     * airport there, state says so, and where the sim didn't answer the
     * search, that, as it is asked again then, see airportRetry, up to
     * ARRIVAL_TRIES times in all, the last saying so, as does one tapped
     * after it. Asked again after a tap, it is still the tap's, by why too.
     * Returns what to tell, see attempt.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @param {string} why
     * @param {boolean} [tapped]
     * @returns {Promise<SetupTold | null>}
     */
    async airport(current, flew, why, tapped) {
      const loader = this.facLoader();
      if (!this.airportDue(flew, tapped) || !loader) {
        return null;
      }
      if (!tapped && this.waitsForNext()) {
        this.waitForNext(why);
        return null;
      }
      this.held = false;
      if (tapped) {
        // Asked again, see airportRetry, it waits no more either.
        this.nextCame();
      }
      const first = this.airportAt !== this.landing;
      if (first) {
        this.airportFails = 0;
      }
      this.airportAt = this.landing;
      if (tapped || first || !this.airportTap) {
        this.airportWhy = why;
        this.airportTap = !!tapped;
      }
      const asked = this.airportWhy;
      const search = {};
      this.airportSearch = search;
      const generation = this.generation;
      const radius = NEAR_START_M / METERS_PER_NM + " NM";
      let fac = null;
      let how = "none within " + radius + " of the aircraft";
      let answered = true;
      try {
        fac = await airportHere(loader, SETUP_LOOKUP_MS);
      } catch (e) {
        answered = false;
        how = "no answer to a search within " + radius + ": " + errorText(e);
      } finally {
        if (this.airportSearch === search) {
          this.airportSearch = null;
        }
      }
      if (generation !== this.generation || !current()) {
        return null;
      }
      this.airportFails = answered ? 0 : this.airportFails + 1;
      if (!fac) {
        // The last try says so, as it isn't asked again by itself, see
        // airportRetry, and so does one tapped after it, see airportDue,
        // with its count.
        const last = !answered && this.airportFails >= ARRIVAL_TRIES;
        const not = answered
          ? "Cockpit not set up: no airport where the aircraft stands"
          : "Cockpit not set up: the sim didn't answer the search for an airport" +
            (last
              ? ", not asked again after " + this.airportFails + " tries"
              : "");
        if (last) {
          console.error("[SkyDemonConnect] " + not + ", " + how);
        } else {
          console.log("[SkyDemonConnect] " + not + ", " + how);
        }
        if (!this.done && !this.waiting) {
          this.state = not + "\nWithout a route: " + how;
        }
        return null;
      }
      const route = airportRoute(fac);
      if (tapped) {
        this.anew(route, false, !!this.over);
      }
      const landed =
        !tapped && this.landing > 0 && this.movedFor !== this.landing;
      const again = !this.nextHere && this.wentOff && this.powered;
      return this.set(
        route,
        fac,
        [],
        current,
        flew,
        landed
          ? "after the landing, " + (again ? "the avionics on again" : asked)
          : asked,
      );
    }

    /**
     * Take the newest loads while waiting, e.g. for power, or for the
     * turnaround, see loadLate. A change to those alone keeps the ID, so
     * no new send or load arms the set-up. And route itself, see newest.
     * @param {ServerRoute | null} route
     */
    refreshWaiting(route) {
      this.newest = route;
      if (route && this.waiting && this.waiting.route.id === route.id) {
        this.waiting.route = route;
      }
      if (route && this.behind && this.behind.route.id === route.id) {
        this.behind.route = route;
      }
      const l = this.lateLoads;
      const set = this.setupRoute;
      if (l && route) {
        l.newest = !!set && set.id === route.id;
        l.route = l.newest ? route : l.route;
      }
    }

    /**
     * Takes in a tap on Send of route, see the EFB app's Sender.sendNow,
     * for its next set, see set: its fuel and payload load by the record
     * as it is then, see loads and loadsPlan, nothing of them taken at
     * the tap. With plugin, tapped after a route plugin's set-up while
     * the app has no record, they don't load, see setUp. With ran, as a
     * set-up ran in this flight, the app's own or a route plugin's, that
     * set-up starts over, but only once it can set: see setUp and
     * startOver. Until then what was set up stays, also its read again,
     * and, should the aircraft taxi, be away from the route's start, have
     * flown or the set-up be turned off before, it stays for good: see
     * giveUp.
     * @param {ServerRoute} route
     * @param {boolean} plugin
     * @param {boolean} ran
     */
    anew(route, plugin, ran) {
      const w = this.waiting;
      const earlier = (this.tap && this.tap.renew) || (w && w.renew);
      this.tap = {
        id: route.id,
        renew: earlier || {},
        anew: ran,
        plugin: plugin || !!(this.tap && this.tap.plugin) || !!(w && w.plugin),
      };
    }

    /**
     * Whether the aircraft has flown, as the set-up takes it, see
     * SetupFlew, by seen, the flight as flightSeen tells it, and blocks,
     * its block times, see Blocks: a turnaround, on blocks after a
     * landing with every engine stopped, is a new start, as the flight's
     * is, until the aircraft flies again: the newest route sets up then
     * at its start, by the same rules, once. Each landing after the
     * aircraft has flown starts the set-up over, once, see afterLanding,
     * as the aircraft slowed after it to taxiing, see Landed.stayed, not
     * at a touch and go or a bounce, which flies on as before, so that a
     * route that comes on the ground after it, e.g. the next of a plan
     * with several landings, sent or loaded as the aircraft taxies in,
     * waits for the turnaround, see setUp. Called with each poll, and as
     * a route comes, before the set-up is told whether it flew.
     * @param {FlightSeen} seen
     * @param {Blocks} blocks
     * @returns {SetupFlew}
     */
    flown(seen, blocks) {
      if (!seen.flew) {
        return false;
      }
      // The takeoff the flight flown began with, and the newest route then.
      const from = Math.max(this.legStart, blocks.flightTakeoff);
      if (this.legNoted !== from && from < blocks.takeoffs.length) {
        this.legNoted = from;
        this.legNewest = this.newest;
      }
      const g = blocks.ground;
      if (!g || !g.stayed) {
        this.dropNext("the aircraft has flown");
        return true;
      }
      if (g.landing !== this.landing) {
        this.landing = g.landing;
        this.landedAt = Date.now();
        this.afterLanding();
      }
      this.turned = g.turned;
      this.turnText = turnaroundText(blocks);
      // The flight flown ends at the turnaround: a takeoff after it is the
      // next's, as is one after a long stand on blocks with the engines
      // running, see Blocks.flightTakeoff.
      if (this.turnedAt !== g.landing) {
        this.legFrom = blocks.takeoffs.slice(from, from + 1);
      }
      if (!g.turned) {
        return "waiting until the aircraft is " + this.turnText;
      }
      if (this.turnedAt !== g.landing) {
        this.turnedAt = g.landing;
        this.legStart = blocks.takeoffs.length;
        this.nextFlight();
      }
      return false;
    }

    /**
     * Starts the next flight for the arrival presets, see arrive, the
     * frequency called next and the next VOR, see NextCall and NextVor, and
     * the heading bug, see HeadingBug, at a turnaround, see flown, or a takeoff after a long
     * stand on blocks with the engines running, see Blocks.flightTakeoff:
     * its destination is preset anew, also one reached before in this flight
     * of the sim's. Not at a landing alone, e.g. a touch and go, after which
     * the flight goes on. Also as the sim's flight starts, see reset.
     */
    nextFlight() {
      /** @type {Set<string>} */
      this.arrivals = new Set();
      /** @type {Map<string, number>} */
      this.arrivalFails = new Map();
      this.arrivalFor = "";
      /** @type {ServerRoute | null} */
      this.arrivalRoute = null;
      this.arrivalAir = false;
      this.next.nextFlight();
      this.nextVor.nextFlight();
      this.bug.nextFlight();
    }

    /**
     * The route whose destination the arrival presets are for, route
     * being the newest: route, but the one before it, until the avionics
     * took route, see flies, while the pilot picked route and they hold
     * another, e.g. the way back picked on the way out, or while route is
     * the next route after it, see nextRoute, by blocks, the flight's block
     * times, which came in the flight, until the landing at its start,
     * not one on the way.
     * @param {ServerRoute} route
     * @param {Blocks} blocks
     */
    arrivalOf(route, blocks) {
      const before = this.arrivalRoute;
      const kept =
        !!before &&
        this.flying !== route.id &&
        ((route.picked && !!this.flying) ||
          (this.arrivalAir && nextRoute(before, route, blocks.takeoffs)));
      const of = kept ? before : route;
      this.arrivalRoute = of;
      this.arrivalAir = !onGround() || (this.arrivalAir && !nearEnd(of));
      return of;
    }

    /**
     * Notes route as the one the avionics took last in the flight, sent
     * with a tap on the EFB app's Send or by itself, or loaded: the route
     * flown to the next landing, see afterLanding, e.g. circuits sent in
     * flight, not the one set up at its start, so that the next route of
     * a plan handed out after it sets up, see flewFrom. It stays the
     * avionics' route after the landing, until another. flewFrom tells
     * the route flown by its ID too.
     * @param {ServerRoute} route
     */
    flies(route) {
      this.flying = route.id;
    }

    /**
     * Whether route starts where the flight flown to the landing began, its
     * first takeoff, see legFrom, within TOOK_OFF_M, e.g. a circuit's,
     * or the route back to the departure after a touch and go at the
     * destination: the route flown, which no turnaround sets up again,
     * whether or not it was set up at its start. The route the avionics
     * took last, see legRoute, is told by its ID within NEAR_START_M of
     * that takeoff. A large airport's runway may lie farther than
     * TOOK_OFF_M from the aerodrome's position, where the route starts.
     * Not the next route from an airfield near the departure, e.g. after
     * a hop of a few NM, which the avionics take after the landing, nor
     * once the aircraft moved on the ground since, see moved, nor the
     * next route of a plan with several landings that SkyDemonConnect
     * hands out after the one flown to the landing, see legRoute, also
     * from the same airfield, e.g. after circuits. The airport alone,
     * see airportRoute, sets up all the same, see heldUp.
     * @param {ServerRoute} route
     */
    flewFrom(route) {
      if (route.follows && route.follows === this.legRoute) {
        return false;
      }
      const within = route.id === this.legRoute ? NEAR_START_M : TOOK_OFF_M;
      const start = route.points[0];
      return this.legFrom.some(
        (p) => distanceM(p.lat, p.lon, start.lat, start.lon) <= within,
      );
    }

    /**
     * Whether the set-up started over after a landing, see flown, and the
     * aircraft is still on the ground since, by blocks, see Blocks.ground,
     * with nothing set up since: what it said or did before is of the
     * route flown. Not in flight after a touch and go.
     * @param {Blocks} blocks
     */
    startedOver(blocks) {
      const g = blocks.ground;
      return (
        !!g && this.landing > 0 && g.landing === this.landing && !this.over
      );
    }

    /**
     * Whether route, the newest, is to be set up now in the turnaround,
     * see flown, by blocks, though it came before it, e.g. saved in
     * SkyDemon in the air for the next flight, or given up as the aircraft
     * flew once more after a landing: at its start, not one from where
     * the flight flown began, see flewFrom, where no route was set up since
     * and none waits, but the airport alone, nor busy, the caller about to
     * set it up itself. One set up, or waiting to be, with a tap before the
     * turnaround, see heldUp, is still to be sent or loaded where the
     * avionics don't hold it, as held says, which sets nothing up again,
     * see set. Looked at once a turnaround, see turnedAt, the first time a
     * route is there to look at.
     * @param {Blocks} blocks
     * @param {ServerRoute | null} route
     * @param {boolean} busy
     * @param {boolean} held
     */
    rearms(blocks, route, busy, held) {
      const g = blocks.ground;
      if (
        !route ||
        !g ||
        g.landing !== this.landing ||
        this.turnedAt !== g.landing ||
        this.rearmedAt === g.landing
      ) {
        return false;
      }
      this.rearmedAt = g.landing;
      const w = this.waiting;
      return (
        !busy &&
        (w && !airportOnly(w.route)
          ? !!w.tapped && !held
          : !this.routeRan() || !held) &&
        !this.flewFrom(route) &&
        atStart(route)
      );
    }

    /**
     * Starts the set-up over after a landing, see flown, for the next
     * route, as at the flight's start: what was set up, or set again,
     * what waited, was parked or tapped, and what the aircraft held as its
     * own, see ownHeld, are forgotten, as by reset, as the avionics may
     * boot anew in the turnaround; a set-up of the flight before, or its
     * read again, gives up, see generation. The record of the fuel and
     * payload, see loads, is taken anew of what the aircraft holds, see
     * takeLoads, also after a flight without one, e.g. without a route, so
     * that a change of the pilot's in the flight before, e.g. of the
     * payload before its takeoff, doesn't hold the next flight's load
     * back, but one after the landing, e.g. a refuel at the stand, does;
     * not while a load is in flight, whose end takes it, nor, without
     * one, after a move on the ground, see moved, whose new place may
     * come with loads of its own. The avionics' power as watched stays
     * the flight's, and the arrival presets until its turnaround, see
     * nextFlight. Nothing waits for the route just flown, whose ID is
     * kept, see legRoute: that of the route the avionics took last, see
     * flies, as each route is sent or loaded before it sets up.
     * @param {boolean} [moved]
     */
    afterLanding(moved) {
      if ((this.loads || !moved) && !this.inFlight()) {
        this.takeLoads();
      }
      this.legRoute = this.flying;
      this.clear();
    }

    /**
     * Forgets the set-up of the flight before, for a new flight or after
     * a landing, by the fields both clear: see reset for what each is, and
     * afterLanding for why.
     */
    clear() {
      this.generation++;
      this.over = false;
      this.looking = false;
      this.lookingAnew = null;
      /** @type {SetupApplied | null} */
      this.applied = null;
      /** @type {{ route: ServerRoute, newest: boolean } | null} */
      this.lateLoads = null;
      this.early = null;
      /** @type {ServerRoute | null} */
      this.ranRoute = null;
      this.forgetAgain();
      this.againWhy = "";
      this.waiting = null;
      this.parked = null;
      this.behind = null;
      this.tap = null;
      /** @type {Map<string, number>} */
      this.ownHeld = new Map();
      /** @type {Map<string, number[]>} */
      this.ownBack = new Map();
      this.told = false;
      this.waitedAt = 0;
      this.signals = "";
      // Since the landing: held, whether the airport's set-up waits for
      // the next flight, see waitForNext, and heldSaid, whether the log
      // said so; wentOff, whether the avionics were off in the turnaround,
      // see watchPower, and nextHere, whether a route came to count there,
      // see nextCame, either of which ends that wait, see waitsForNext.
      this.held = false;
      this.heldSaid = false;
      this.wentOff = false;
      this.nextHere = false;
      this.state = "";
      this.done = false;
      this.why = "";
    }

    /**
     * Starts the set-up over in this flight for a route sent with a tap
     * on Send, see anew, right before it sets, see setUp: what was set
     * up, or set again, is forgotten, as by reset, so that it sets
     * everything again, as at the route's start; one running, or its read
     * again, gives up, as does one looking for its departure, which may
     * have been the flight's first. The fuel and payload load by the
     * record, see loads, which stays.
     * The avionics' power as watched, the arrival presets, and what the
     * aircraft holds as its own, see ownHeld and ownBack, stay the
     * flight's.
     */
    startOver() {
      this.generation++;
      this.looking = false;
      this.applied = null;
      this.latest = null;
      this.toldLast = null;
      this.againFor = null;
      this.againSets = [];
      this.againWhy = "";
    }

    /**
     * Takes what the aircraft holds as the record of the fuel and
     * payload, see loads, nothing of it the pilot's, and returns it.
     * @returns {LoadsRecord}
     */
    takeLoads() {
      /** @type {LoadsRecord} */
      const r = Object.assign(loadsHeld(), {
        ran: !enginesOff(),
        at: simTime(),
        own: null,
      });
      this.loads = r;
      return r;
    }

    /**
     * Whether a load is in flight, see putting and loading, until its
     * read back ended.
     */
    inFlight() {
      return !!this.putting || !!this.loading();
    }

    /**
     * Marks the set-up's load in flight, see putting, as it sends it, and
     * returns what ends it once its read back ended, or where it was
     * started over before: the record is then what the aircraft holds,
     * see takeLoads, whatever it took, but not in a flight after it.
     * @returns {() => void}
     */
    putLoadsIn() {
      this.onLoad();
      /** @type {() => void} */
      let end = () => {};
      const done = new Promise((resolve) => {
        end = () => resolve(undefined);
      });
      const p = { done, end };
      this.putting = p;
      return () => {
        if (this.putting === p) {
          this.putting = null;
          this.loadsRun++;
          this.takeLoads();
        }
        p.end();
      };
    }

    /**
     * Waits for the loads in flight, see inFlight, at most SET_MS and
     * AP_VERIFY_MS, null for none: whether one still runs then.
     * @returns {Promise<boolean> | null}
     */
    loadsLanded() {
      /** @type {Promise<unknown>[]} */
      const waits = [];
      if (this.putting) {
        waits.push(this.putting.done);
      }
      const loading = this.loading();
      if (loading) {
        waits.push(loading.catch(() => {}));
      }
      if (waits.length === 0) {
        return null;
      }
      return within(Promise.all(waits), SET_MS + AP_VERIFY_MS).then(
        () => false,
        () => this.inFlight(),
      );
    }

    /**
     * Follows the record of the fuel and payload, see loads, with what
     * the aircraft holds now, also while the pilot's change is marked:
     * not without one, nor while a load is in flight, see inFlight. A
     * payload changed at any station, fuel added, or fuel gone with the
     * engines off at the look before faster than LOADS_BURN_GAL_MIN a
     * minute of sim time, is the pilot's, marked once, see LoadsRecord;
     * fuel gone with the engines running at the look before, or slower
     * with them off, as an APU burns it, burnt: the record follows it.
     * Stations added or gone are the aircraft's, taken as they are, and so
     * is what changed since the early load as the power came on, see
     * booting: the record is taken anew, and they are loaded once more.
     * Where the fuel is kept, see keepsFuel, any change of it is followed.
     */
    lookLoads() {
      const r = this.loads;
      if (!r || this.inFlight()) {
        return;
      }
      const now = loadsHeld();
      const running = !enginesOff();
      const at = simTime();
      const early = this.booting() ? this.early : null;
      let theirs = false;
      const mark = () => {
        if (!r.own && early) {
          theirs = true;
        } else if (!r.own) {
          r.own = {
            now,
            was: { gallons: r.gallons, lbs: r.lbs, stations: r.stations },
          };
        }
      };
      // The stations both have: the pilot's where changed. Others, added
      // or gone, e.g. as the aircraft changed its layout, the aircraft's,
      // taken as they are.
      const shared = Math.min(now.stations.length, r.stations.length);
      for (let i = 0; i < shared; i++) {
        if (Math.abs(now.stations[i] - r.stations[i]) > PAYLOAD_TOLERANCE_LBS) {
          mark();
        }
      }
      if (now.stations.length !== r.stations.length) {
        r.stations = r.stations
          .slice(0, shared)
          .concat(now.stations.slice(shared));
        r.lbs = r.stations.reduce((a, b) => a + b, 0);
      }
      // Fuel gone since the look before: with the engines running then,
      // burnt, followed; else only as much as an APU burns in the sim
      // time since, also where they started meanwhile, the rest carried
      // to the next look: more than the tolerance is the pilot's.
      const gone = r.gallons - now.gallons;
      if (this.keepsFuel()) {
        // The pilot's to refuel, with the payload still loaded.
        r.gallons = now.gallons;
      } else if (gone < -FUEL_TOLERANCE_GAL) {
        mark();
      } else if (gone > 0 && r.ran) {
        // Looked at each second then, see lookPower: no engine's burn.
        if (early && gone > FUEL_TOLERANCE_GAL) {
          mark();
        }
        r.gallons = now.gallons;
      } else if (gone > 0) {
        const minutes =
          Number.isFinite(at) && Number.isFinite(r.at)
            ? Math.max(0, at - r.at) / 60
            : 0;
        r.gallons -= Math.min(gone, LOADS_BURN_GAL_MIN * minutes);
        if (r.gallons - now.gallons > FUEL_TOLERANCE_GAL) {
          mark();
        }
      }
      r.ran = running;
      r.at = at;
      if (early && theirs) {
        early.lost = true;
        console.log(
          "[SkyDemonConnect] cockpit set-up: the aircraft changed the fuel and payload loaded as its power changed: " +
            (loadsChange(now, r, early.route) || "payload moved"),
        );
        this.takeLoads();
      }
    }

    /**
     * Whether a set-up to start over with a tap, see anew, has one before
     * it to keep, should it not get to set, see giveUp: the app's own,
     * which set up in this flight, see applied, or, where that never
     * started, a route plugin's. Not while the app's own sets and has set
     * nothing yet: the tap's then sets up as at the start.
     */
    keepsEarlier() {
      return !!this.applied || !this.over;
    }

    /**
     * Gives up the set-up of w, the route waiting, to start over with a
     * tap on Send, see anew, as why, e.g. "taxiing", says: what was set up
     * stays, and so does state; onNotAnew is told, unless silent, as a
     * tap after it told why already.
     * @param {SetupFor} w
     * @param {string} why
     * @param {boolean} [silent]
     */
    giveUp(w, why, silent) {
      if (this.waiting === w) {
        this.waiting = null;
      }
      this.why = "";
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          w.route.name +
          " not started over: " +
          why +
          "; what was set up stays",
      );
      if (!silent) {
        this.onNotAnew(why);
      }
    }

    /**
     * Logs once that w, the route waiting, sent with a tap on Send after
     * a set-up, waits for the avionics' power to start over, see setUp:
     * state still tells what was set up.
     * @param {SetupFor} w
     */
    waitAnew(w) {
      const r = w.renew;
      if (r && !r.told) {
        r.told = true;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            " waits for the avionics' power to start over; what was set up stays until then",
        );
      }
    }

    /** Whether a set-up runs, until it told what it did, or failed. */
    runs() {
      return this.over && this.state.startsWith(SETUP_RUNS_TEXT);
    }

    /**
     * What it is yet to do beside what a set-up did, "" for nothing: with
     * a tap, that it waits for the avionics' power to start over, see
     * waitAnew, or does; that one after it waits for their power, e.g. a
     * route's after the airport's alone, see set, or runs; that a set
     * again does, see again, with the lines of what it sets; and that it
     * loads the fuel and payload left out before the turnaround, see
     * loadLate, there once the avionics have power, but not where
     * something keeps it from it by then, see loadsHeldUp, e.g. the
     * parking brake off, as their line says. For the EFB app's page.
     */
    pending() {
      const waits = () =>
        SETUP_WAITS_TEXT + (this.powered ? " to last" : "") + ", ";
      const w = this.waiting;
      if (w && w.renew && w.renew.told) {
        return waits() + "to start over" + this.armedLine(w);
      }
      if (!this.done) {
        return this.state.startsWith(SETUP_RUNS_TEXT) ||
          this.state.startsWith(SETUP_WAITS_TEXT)
          ? this.state
          : "";
      }
      const l = this.lateLoads;
      const loads =
        !!l &&
        l.newest &&
        this.loadsOn &&
        (l.route.loads || []).length > 0 &&
        (this.turnedAt !== this.landing || !loadsHeldUp(l.route, this.loads));
      const a = this.againFor;
      if (this.againSets.length > 0 && !(a && this.whyNot(a.w.route))) {
        return setupDoneText({
          summary:
            (a ? waits() : SETUP_RUNS_TEXT + ", ") +
            AGAIN_YET_TEXT +
            (loads ? " and " + LOADS_YET_TEXT : ""),
          lines: this.againSets,
        });
      }
      if (!l || !loads) {
        return "";
      }
      return this.turnedAt === this.landing &&
        !this.stable &&
        !this.whyNot(l.route)
        ? waits() + LOADS_YET_TEXT
        : "Cockpit set-up has yet " + LOADS_YET_TEXT;
    }

    /**
     * w, the route waiting, sent with a tap on Send, see anew, with its
     * departure, see withDeparture, and returns it, once it is still the
     * route waiting and can set: else null. Looked up before the set-up
     * starts over, see startOver, so that what was set up stays should
     * the aircraft taxi meanwhile, see giveUp: where nothing was set up
     * yet, it waits as at the start, see setUp. A tap meanwhile takes
     * its place.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @returns {Promise<SetupFor | null>}
     */
    async lookAnew(w, current) {
      this.lookingAnew = w;
      const found = await this.withDeparture(w);
      // A load in flight ends first, before what was set up is
      // forgotten, see loadsLanded: should the aircraft taxi meanwhile,
      // it stays, as below.
      const waited = this.loadsLanded();
      const stillLoads = waited ? await waited : false;
      if (this.lookingAnew === w) {
        this.lookingAnew = null;
      }
      // Forgotten meanwhile, which forget logs, or the flight left.
      if (this.waiting !== w || !current()) {
        if (this.waiting && this.waiting.renew && current()) {
          this.supersededLog(w);
        }
        return null;
      }
      const keep = !!w.renew && this.keepsEarlier();
      const late = this.whyNot(w.route);
      if (late && keep) {
        this.giveUp(w, late);
        return null;
      }
      if (late) {
        this.triesAgain(late);
        return null;
      }
      if (stillLoads) {
        this.loadsLateLog();
      }
      return found;
    }

    /** Logs that a set-up loads none, as a load still runs after its wait. */
    loadsLateLog() {
      console.log(
        "[SkyDemonConnect] cockpit set-up: a load still runs after " +
          (SET_MS + AP_VERIFY_MS) / 1000 +
          " s, so it loads none",
      );
    }

    /**
     * Notes whether the avionics have power as the flight starts, see
     * watchPower: still on at its first poll, they weren't just turned
     * on. With reset, and again by a route plugin, whose first flight's
     * reset comes as the instrument loads, before the flight starts.
     */
    flightStarts() {
      this.poweredAtStart =
        typeof SimVar !== "undefined" && avionicsPowered(false);
    }

    /**
     * Sets up for route, just loaded or sent, with the sim's facilities
     * of its points, see SetupFor, and returns what to tell the pilot,
     * see attempt.
     * @param {ServerRoute} route
     * @param {any} departure
     * @param {any[]} fixes
     * why tells why it is set up, e.g. "sent by itself at its start",
     * which the log and state say, see armedLine.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @param {string} [why]
     * @returns {Promise<SetupTold | null>}
     */
    set(route, departure, fixes, current, flew, why) {
      // Sent with a tap on Send, see anew: of another route, the tap is
      // forgotten.
      const tap =
        this.tap && this.tap.id === route.id
          ? this.tap
          : this.waitingTap(route);
      this.tap = null;
      if (flew === false && !airportOnly(route)) {
        this.nextCame();
      }
      if (this.airportFirst(route, flew, !!tap)) {
        this.behind = { route, departure, fixes, current, why, tap };
        return Promise.resolve(null);
      }
      if (!airportOnly(route)) {
        this.behind = null;
        this.dropNext();
      }
      // None set up in this flight yet: as at the start.
      const renew = tap && tap.anew ? tap.renew : null;
      const plugin = !!tap && tap.plugin;
      // Once a flight: what the pilot set since stays, but what the
      // route, saved again or another from the same start, changed, see
      // again, and all with a tap. While a set-up looks for its
      // departure, it gives way to this one: see setUp.
      // After a set-up of the airport alone, see airport, a route sets
      // up as at the start, but what the pilot changed since stays, see
      // keepOwn: also where one of a route started since and gave way as
      // it looked for its departure, or stopped then, as it set nothing.
      const onAirport = this.over && airportOnly(this.setupRoute);
      const afterAirport =
        !airportOnly(route) &&
        (onAirport || (!!this.applied && this.applied.alone));
      if (
        this.over &&
        !this.looking &&
        !renew &&
        !(onAirport && afterAirport)
      ) {
        if (this.setupRoute && route.id === this.setupRoute.id) {
          // The same route again, e.g. sent once more: what waits stays.
          return Promise.resolve(null);
        }
        if (!sameStart(route, this.setupRoute)) {
          // From another start: a set again waiting is not of it.
          this.forgetAgain();
          return Promise.resolve(null);
        }
        // A tap's of the route before, still looking for its departure,
        // would set that one over this one: it gives up, as with the next
        // poll, see keep.
        const tapped = this.waiting;
        if (
          tapped &&
          tapped.renew &&
          tapped.route.id !== route.id &&
          !airportOnly(tapped.route)
        ) {
          this.giveUp(tapped, "another route came");
        }
        this.setupRoute = route;
        this.againFor = { w: { route, departure, fixes }, current };
        this.againSets = [];
        return this.tryAgain(flew);
      }
      /** @type {SetupFor} */
      const w = renew
        ? { route, departure, fixes, renew }
        : { route, departure, fixes };
      if (plugin) {
        w.plugin = true;
      }
      if (tap) {
        w.tapped = true;
        w.still = true;
      }
      if (afterAirport && !renew) {
        w.afterAirport = true;
      }
      this.waiting = w;
      this.parked = null;
      if (why) {
        w.why = why;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " + route.name + ": " + why,
        );
      }
      return this.attempt(current, flew);
    }

    /**
     * The tap which waits to start the set-up over, for route, null for
     * none: its own, as it comes once more, e.g. loaded again after the
     * avionics emptied their flight plan with their power, or that of the
     * airport alone, see airport: a route that comes from where the
     * aircraft stands takes the airport's place, as it does without a
     * tap, and all of it is set up anew as the pilot tapped for.
     * @param {ServerRoute} route
     */
    waitingTap(route) {
      const w = this.waiting;
      if (!w || !w.renew) {
        return null;
      }
      const same = w.route.id === route.id;
      return same ||
        (airportOnly(w.route) && !airportOnly(route) && nearStart(route))
        ? {
            id: route.id,
            renew: same ? w.renew : {},
            anew: true,
            plugin: !!w.plugin,
          }
        : null;
    }

    /**
     * Whether the airport's set-up alone, see airport, is still to run
     * where the aircraft stands, before it has flown, as flew tells, while
     * route starts elsewhere, e.g. one loaded with a tap cold and dark: it
     * goes first, as route's only waits for its start, see behind. So it
     * does where route starts where the flight flown began, see flewFrom,
     * which sets up nothing itself but tapped, see heldUp: said once the
     * airport's told what it did.
     * @param {ServerRoute} route
     * @param {SetupFlew} flew
     * @param {boolean} tapped
     */
    airportFirst(route, flew, tapped) {
      const w = this.waiting;
      return (
        flew === false &&
        !airportOnly(route) &&
        positionKnown() &&
        (!nearStart(route) || (!tapped && this.flewFrom(route))) &&
        (this.held ||
          !!this.airportSearch ||
          (!!w && airportOnly(w.route)) ||
          (airportOnly(this.setupRoute) &&
            (this.looking || (this.landing > 0 && this.runs()))))
      );
    }

    /**
     * Sets up for the route that waited until the airport's set-up has
     * run, see airportFirst, once it has, or the aircraft is near the
     * route's start: null while it waits, or for none.
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null> | null}
     */
    takeBehind(flew) {
      const b = this.behind;
      if (!b || this.airportFirst(b.route, flew, !!b.tap)) {
        return null;
      }
      this.tap = b.tap;
      return this.set(b.route, b.departure, b.fixes, b.current, flew, b.why);
    }

    /**
     * With each poll of a flight: watches the avionics' power, see
     * watchPower, and sets up for the route waiting for it, if it has
     * come, see attempt, also one behind the airport's, see takeBehind,
     * else sets again, see tryAgain, or the altitude the avionics lost,
     * see altitudeLost, or loads the fuel and payload left out, see
     * loadLate.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    tick(current, flew) {
      this.polls++;
      this.watchPower(this.polls === 1 && this.poweredAtStart);
      this.sayNext();
      return (this.takeBehind(flew) || this.attempt(current, flew))
        .then((told) => told || this.tryAgain(flew))
        .then(
          (told) =>
            told ||
            (this.altitudeLost(flew)
              ? this.altitudeBack(current, flew)
              : this.loadLate(current, flew)),
        );
    }

    /**
     * Watches the avionics' power between the polls too, each second, by
     * blocks after a landing while nothing is set up since or waits to
     * be: turned off and on again at once, they set the airport up all the
     * same, see waitsForNext, and so they do off as the engine stops. And
     * the fuel and payload loaded before that power, so that what the pilot
     * changed right before they switch it on isn't the aircraft's, see
     * lookLoads.
     * @param {Blocks} blocks
     */
    lookPower(blocks) {
      if (this.early) {
        this.lookLoads();
      }
      if (this.startedOver(blocks) && !this.waiting) {
        this.turned = !!blocks.ground && blocks.ground.turned;
        this.watchPower();
      }
    }

    /**
     * Whether the avionics put the autopilot's altitude the set-up set to
     * 0, not initialised, as their power came back, as the G3000 and the
     * G3X Touch do, see noteBooted and altInitialized: the PFD then shows
     * none, and the autopilot arms no altitude capture. Once their power
     * lasted, by flew before the aircraft has flown, where the set-up
     * would set at all, see whyNot, and once its own read again is over,
     * see recheck, also where that read the 0 before their power lasted
     * and told it as not taken. Not one the pilot changed before, or
     * dialled since.
     * @param {SetupFlew} flew
     */
    altitudeLost(flew) {
      const a = this.applied;
      const st = a && a.steps.get("alt");
      const booted = this.booted.get("alt");
      return (
        !!a &&
        !!st &&
        !!booted &&
        flew === false &&
        this.done &&
        a.reread &&
        st.result !== "kept" &&
        !!takenLine(st, booted.was) &&
        sameSetupVar("alt", booted.at, 0) &&
        sameSetupVar("alt", setupVar("alt"), 0) &&
        this.altInitialized() === false &&
        !SimVar.GetSimVarValue("AUTOPILOT ALTITUDE LOCK", "bool") &&
        !!this.setupRoute &&
        !this.whyNot(this.setupRoute) &&
        this.watchPower()
      );
    }

    /**
     * Sets the altitude again, see resetAltitude, after the set again
     * running, if any, where it is still lost then, and the next waits for
     * it: one read while it steps isn't the pilot's.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    altitudeBack(current, flew) {
      const run = this.againRun.then(() =>
        this.altitudeLost(flew) ? this.resetAltitude(current) : null,
      );
      this.againRun = run.catch(() => null);
      return run;
    }

    /**
     * Sets the autopilot's altitude once more, after altitudeLost, and
     * reads it back: said as by a read again, see RecheckPass, in its line.
     * Returns what to tell in place of what was told last, null for
     * nothing, e.g. as the flight was left or a set again set it since.
     * @param {() => boolean} current
     * @returns {Promise<SetupTold | null>}
     */
    async resetAltitude(current) {
      const st = this.applied && this.applied.steps.get("alt");
      const told = this.toldLast;
      const booted = this.booted.get("alt");
      this.booted.delete("alt");
      if (!st || !told || !booted) {
        return null;
      }
      // Not the 0 its own read again may have read, see altitudeLost.
      st.got = booted.was;
      const generation = this.generation;
      const pass = new RecheckPass(this, [st], false, current, generation);
      if (!pass.readSet(st, "")) {
        return null;
      }
      await st.set(() => !pass.replaced(st) && pass.live());
      await sleep(AP_VERIFY_MS);
      if (!pass.still() || pass.replaced(st)) {
        return null;
      }
      pass.readAgain(st, false);
      if (!pass.changed) {
        return null;
      }
      const not = st.result === "not";
      // What was told meanwhile, e.g. of the fuel and payload, stays.
      const base = this.toldLast || told;
      // Told as not taken before, by a read again: taken now, or still not.
      const missed = base.failed.includes(st.label);
      return this.tellMore(
        base,
        pass.linesIn(base.lines),
        not || missed
          ? summaryParts([st], false, base.route).concat(
              base.parts.filter(([name]) => name !== "ALT"),
            )
          : base.parts,
        base.failed.filter((f) => f !== st.label).concat(not ? st.label : []),
        base.route,
      );
    }

    /**
     * Tells what was done after base, what was told last: base with
     * lines, parts and failed in place of its own, of route, in state too,
     * and returns it for the pilot, see SetupTold's late and same. The
     * reads again of latest go on, and tell of it too, see tellRecheck.
     * @param {SetupTold} base
     * @param {string[]} lines
     * @param {[string, string][]} parts
     * @param {string[]} failed
     * @param {ServerRoute} route
     * @returns {SetupTold}
     */
    tellMore(base, lines, parts, failed, route) {
      const again = setupTold(route, lines, parts, failed, base.again);
      const same = again.summary === base.summary;
      const told = Object.assign({}, base, again, {
        sim: same && base.sim,
        late: true,
        same,
      });
      this.state = setupDoneText(told);
      this.toldLast = told;
      return told;
    }

    /**
     * Whether the parking brake alone, off, keeps route's fuel and payload
     * from being loaded, see loadsHeldUp: they load once it is set, see
     * loadLate.
     * @param {ServerRoute} route
     */
    brakeHolds(route) {
      return this.loadsOn && loadsHeldUp(route, this.loads) === BRAKE_OFF_WHY;
    }

    /**
     * Loads the fuel and payload of the route set up without them, see
     * lateLoads: with a tap after a landing before its turnaround, see
     * heldUp, e.g. as the engine ran, in that turnaround; with the parking
     * brake off, as it is set, see brakeHolds. Once, where and as its
     * set-up would then, see whyNot, watchPower and decideLoads, while the
     * route is the newest: with an engine running by then, or changed by
     * the pilot since, not at all. Returns what to tell in place of what
     * the set-up told, null for nothing new.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async loadLate(current, flew) {
      const l = this.lateLoads;
      if (
        !l ||
        !l.newest ||
        flew !== false ||
        !this.done ||
        !this.toldLast ||
        this.whyNot(l.route) ||
        this.inFlight() ||
        !this.watchPower()
      ) {
        return null;
      }
      const generation = this.generation;
      /** @type {string[]} */
      const skipped = [];
      // Told with this one, also where it is saved again meanwhile, see
      // refreshWaiting: that one's then still load, see the EFB app's
      // Sender.resync, but not with a route plugin, as after any set-up.
      const route = l.route;
      const w = { route, departure: null, fixes: [] };
      const plan = this.decideLoads(w, w, skipped);
      const load = plan ? this.sendLoad(plan, readBacks()) : null;
      try {
        if (load) {
          await load.sent;
        }
      } finally {
        // Until then still to come, see pending; a set-up since has its own.
        if (this.lateLoads === l && (plan || !this.brakeHolds(route))) {
          this.lateLoads = null;
        }
      }
      // As told by now, e.g. by a read again meanwhile.
      const base = this.toldLast;
      if (generation !== this.generation || !current() || !base) {
        return null;
      }
      const line = load && load.back.line;
      const loads = this.loadLines(plan, line);
      const news = loads.lines
        .concat(skipped)
        .filter((n) => !base.lines.includes(n));
      if (news.length === 0) {
        return null;
      }
      for (const n of news) {
        console[loads.bad.includes(n) ? "error" : "log"](
          "[SkyDemonConnect] cockpit set-up: " + n,
        );
      }
      return this.tellMore(
        base,
        base.lines.filter((b) => !b.startsWith(LOADS_NOT_TEXT)).concat(news),
        base.parts.concat(
          summaryParts([], !!line && line.ok, route, !!line && line.kept),
        ),
        base.failed.concat(line && !line.ok ? ["LOAD"] : []),
        route,
      );
    }

    /**
     * Forgets the set again waiting, see againFor, and has one queued or
     * running give up, see againSeq: another route took over, see set.
     */
    forgetAgain() {
      this.dropAgain();
      this.againSeq++;
    }

    /**
     * Drops the set again waiting, see againFor, or one that gave up: the
     * route set up is again the one before it, see ranRoute, so that its
     * own, should it come back, sets again what it changes, see set.
     */
    dropAgain() {
      this.againFor = null;
      /** @type {string[]} */
      this.againSets = [];
      this.setupRoute = this.ranRoute;
    }

    /**
     * Sets again for the route waiting to, see againFor, once the set-up
     * has run, the switch is on and the aircraft at the route's start,
     * not taxiing, as the set-up waits, see whyNot, after the set again
     * running, if any; and, where it has something to set, once the
     * avionics' power lasted, see again; given up once flown. With each
     * poll, see tick, and as the route comes, see set. Returns what to
     * tell, see again.
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    tryAgain(flew) {
      const p = this.againFor;
      if (!p) {
        return Promise.resolve(null);
      }
      const what =
        "[SkyDemonConnect] cockpit set-up for " +
        p.w.route.name +
        ", as the route changed: ";
      if (flew === true) {
        this.againFor = null;
        this.againSets = [];
        console.log(what + "not set again, the aircraft has flown");
        return Promise.resolve(null);
      }
      // Nor while it still reads back what it set, after one of the
      // airport alone, whose values applied still has.
      const why =
        !this.applied || this.applied.alone
          ? "the set-up hasn't run yet"
          : this.whyNot(p.w.route) ||
            (this.againSets.length > 0 && !this.watchPower()
              ? AGAIN_NO_POWER
              : "");
      if (why) {
        if (why !== this.againWhy) {
          this.againWhy = why;
          console.log(what + "waits, " + why);
        }
        return Promise.resolve(null);
      }
      this.againFor = null;
      this.againWhy = "";
      const seq = this.againSeq;
      const run = this.againRun
        .then(() => this.again(p.w, p.current, seq))
        .then((told) => {
          // Told by now, or nothing to: but while it waits.
          if (!this.againFor) {
            this.againSets = [];
          }
          return told;
        });
      this.againRun = run;
      return run;
    }

    /**
     * Whether the avionics' power is stable: from the flight's first
     * poll, first, on, as it was on already as the flight started, see
     * poweredAtStart, else once it lasted SETUP_POWER_MS, by a timer.
     * Cold and dark, as they boot, the radios may restore frequencies of
     * their own over what was set: also where they were turned on just
     * before the first poll. Power lost waits anew. Each change of the
     * power is logged, see notePower. What the aircraft holds without
     * it, after a set-up, is kept in dark, by which what the avionics
     * change until it lasted is told, see noteBooted. That they were off,
     * not only short of power, see avionicsOff, is kept in wentOff, but
     * not once they are on again before the turnaround: that was of the
     * flight flown.
     * @param {boolean} [first]
     */
    watchPower(first) {
      const had = this.powered;
      if (!this.notePower()) {
        this.wentOff = this.wentOff || avionicsOff();
        if (had) {
          // Also where it came, but went before it lasted.
          this.noteBooted();
        }
        this.unpowered();
        this.stable = false;
        this.dark = this.applied ? this.asBooted(this.values()) : null;
        return false;
      }
      this.wentOff = this.wentOff && this.turned;
      if (this.stable) {
        return true;
      }
      if (first) {
        this.stable = true;
        return true;
      }
      this.noteBooted();
      if (this.stableTimer === null) {
        this.stableTimer = setTimeout(() => {
          this.stableTimer = null;
          if (!avionicsPowered(this.busSeen)) {
            return;
          }
          this.stable = true;
          this.noteBooted();
          this.dark = null;
          console.log(
            "[SkyDemonConnect] the avionics' power lasted " +
              SETUP_POWER_MS / 1000 +
              " s",
          );
        }, SETUP_POWER_MS);
      }
      return false;
    }

    /**
     * Notes in booted, until the avionics' power lasted, what they changed
     * since the last look without it, see dark: as they start, the radios
     * may restore frequencies of their own, which the pilot didn't change
     * after the set-up. One the pilot changes in those seconds can't be
     * told apart, as before a set-up.
     */
    noteBooted() {
      const dark = this.dark;
      if (!dark) {
        return;
      }
      this.booted = new Map();
      for (const [key, at] of Object.entries(this.values())) {
        if (!sameSetupVar(key, at, dark[key])) {
          this.booted.set(key, { at, was: dark[key] });
        }
      }
    }

    /**
     * now, what the aircraft holds, by key, but where it still has what
     * the avionics changed as they started, see noteBooted, what it held
     * before: by which what the pilot changed since a set-up is told.
     * @param {Record<string, number>} now
     */
    asBooted(now) {
      const out = Object.assign({}, now);
      for (const [key, { at, was }] of this.booted) {
        if (sameSetupVar(key, now[key], at)) {
          out[key] = was;
        }
      }
      return out;
    }

    /**
     * Notes whether the avionics have power now, see avionicsPowered, and
     * returns it: logged, with the power signals, see powerSummary, as it
     * changes, and as first seen in a flight; power, kept, as the signals'
     * key changes.
     */
    notePower() {
      this.busSeen = this.busSeen || avionicsBusSeen();
      const powered = avionicsPowered(this.busSeen);
      const now = powerSummary();
      if (now.key !== this.power.key) {
        this.powerAt = this.power.key ? Date.now() : 0;
        this.power = now;
      }
      if (powered !== this.powered) {
        this.powered = powered;
        console.log(
          "[SkyDemonConnect] the avionics' power is " +
            (powered ? "on" : "off") +
            ": " +
            this.power.text,
        );
      }
      return powered;
    }

    /**
     * Whether the battery's or the avionics' power, see powerSummary, just
     * changed, up to SETUP_POWER_MS and a poll ago: an aircraft that keeps
     * its fuel and payload may put them back then, see lookLoads. One the
     * pilot changes in those seconds can't be told apart, see noteBooted.
     */
    booting() {
      return (
        powerSummary().key !== this.power.key ||
        Date.now() - this.powerAt < SETUP_POWER_MS + POLL_MS
      );
    }

    /**
     * Loads the fuel and payload of w, the route whose set-up waits for the
     * avionics' power, meanwhile: they need none, so that the pilot may
     * start the engine first and turn on the avionics after it. By the
     * set-up's own rules, see whyNot and loadsPlan, with the engines off
     * and the brake set: held up by either, the set-up says so. Once for
     * each fuel and payload, so again for a route saved with others while
     * it waits, and where the aircraft put back its own as its power
     * changed, see lookLoads, or didn't take all before it, once that
     * lasted. The set-up then tells what
     * it did, see earlyLoads, or loads them itself where it didn't. Not
     * with a tap after a route plugin's set-up, see decideLoads. Fails
     * never.
     * @param {SetupFor} w
     */
    loadEarly(w) {
      const { route } = w;
      const was = this.early;
      const line = was && was.back && was.back.line;
      const anew =
        !!was &&
        (was.lost || (!!line && !line.ok && this.powerAt > was.at)) &&
        !this.booting();
      if (
        !this.loadsOn ||
        w.plugin ||
        this.inFlight() ||
        (was && loadsKey(was.route) === loadsKey(route) && !anew) ||
        loadsHeldUp(route, this.loads)
      ) {
        return;
      }
      /** @type {string[]} */
      const skipped = [];
      const plan = loadsPlan(w, this.loads, skipped, this.keepsFuel());
      /** @type {EarlyLoads} */
      const early = {
        route,
        at: Date.now(),
        plan,
        skipped,
        back: null,
        lost: false,
      };
      this.early = early;
      if (!plan) {
        return;
      }
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          route.name +
          ": loads the fuel and payload before the avionics have power",
      );
      const { sent, back } = this.sendLoad(plan, readBacks());
      early.back = back;
      sent
        .then(() => {
          if (back.line && this.early === early) {
            console[back.line.ok ? "log" : "error"](
              "[SkyDemonConnect] cockpit set-up: " + back.line.line,
            );
          }
        })
        .catch((e) => {
          // The set-up loads them, see earlyLoads.
          early.back = null;
          console.error("[SkyDemonConnect] fuel and payload: " + errorText(e));
        })
        .then(() => {
          if (this.early === early && this.waiting === w && !this.why) {
            this.waitForPower();
          }
        });
    }

    /**
     * What was loaded of route before the avionics had power, see
     * loadEarly, null for nothing: nor where the pilot changed it since,
     * which the set-up then says, nor where that is to load it anew, as the
     * aircraft put back its own, or, with the engines off, didn't take all.
     * @param {ServerRoute} route
     */
    earlyLoads(route) {
      const e = this.early;
      const line = e && e.back && e.back.line;
      return e &&
        line &&
        loadsKey(e.route) === loadsKey(route) &&
        !e.lost &&
        !(this.loads && this.loads.own) &&
        (line.ok || !enginesOff())
        ? { plan: e.plan, skipped: e.skipped, line }
        : null;
    }

    /**
     * The number of the fuel and payload loaded before the avionics had
     * power, or being loaded, see loadEarly and loadsNumber, 0 for none: by
     * which the EFB app's page tells whose they are.
     */
    earlyPlan() {
      const e = this.early;
      return e && e.back ? loadsNumber(e.route) : 0;
    }

    /**
     * The line of state, while the set-up of w waits, that tells of its
     * fuel and payload loaded meanwhile, see loadEarly, or that the pilot
     * changed them since, "" without: by which the EFB app's page tells
     * them, see its Sender.loadsEarly.
     * @param {SetupFor | null} w
     */
    earlyLine(w) {
      const e = this.early;
      if (!w || !e || !e.back || loadsKey(e.route) !== loadsKey(w.route)) {
        return "";
      }
      const r = this.loads;
      if (r && r.own) {
        return "\n" + LOADS_NOT_TEXT + ownWhy(r, w.route);
      }
      return e.lost
        ? ""
        : "\n" + (e.back.line ? e.back.line.line : LOADS_RUN_TEXT);
    }

    /** Forgets the avionics' power: see watchPower. */
    unpowered() {
      if (this.stableTimer !== null) {
        clearTimeout(this.stableTimer);
        this.stableTimer = null;
      }
    }

    /** The values of SETUP_VARS by key, in the sim now. */
    values() {
      /** @type {Record<string, number>} */
      const out = {};
      for (const key of Object.keys(SETUP_VARS)) {
        out[key] = setupVar(key);
      }
      return out;
    }

    /**
     * Sets up for the route waiting and returns what to tell the pilot,
     * null for nothing: each value by its key event, as MSFS's standard
     * input sets it, the fuel and payload as the EFB app's Load puts
     * them, whatever the aircraft held, all read back AP_VERIFY_MS later.
     * One read back neither as set nor unchanged was changed meanwhile,
     * see readStep: its line says so, and the recheck sets it again, as
     * one not taken, see recheck.
     * Not while the aircraft taxies, faster than TAXI_OUT_KT, nor away
     * from the route's start, nor while it is off: the route waits then,
     * tried again with each poll, see tick, the reason in state, also on
     * the ground after a landing until the turnaround; given up once
     * flown. flew tells whether the aircraft has flown in this flight, see
     * SetupFlew, current whether the flight it was for still runs.
     * One that fails says so in state, in the flight it was for, and
     * rejects: it isn't left saying it sets up.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async attempt(current, flew) {
      const generation = this.generation;
      try {
        return await this.setUp(current, flew);
      } catch (e) {
        if (generation === this.generation) {
          this.state = "Cockpit not set up: " + errorText(e);
          this.done = false;
        }
        throw e;
      }
    }

    /**
     * attempt, without its failure said.
     * @param {() => boolean} current
     * @param {SetupFlew} flew
     * @returns {Promise<SetupTold | null>}
     */
    async setUp(current, flew) {
      const w = this.waiting;
      // Once a flight, but a tap's, see anew, while it doesn't look for
      // its departure yet.
      if (
        !w ||
        (this.over &&
          !w.renew &&
          !(w.afterAirport && airportOnly(this.setupRoute))) ||
        this.lookingAnew === w
      ) {
        return null;
      }
      // A tap's after a set-up waits only for the avionics' power: else
      // what was set up stays.
      const keep = !!w.renew && this.keepsEarlier();
      if (this.heldUp(w, flew, keep)) {
        return null;
      }
      this.noteTurnaround(w);
      if (!this.watchPower()) {
        if (keep) {
          this.waitAnew(w);
        } else {
          this.loadEarly(w);
          this.waitForPower();
        }
        return null;
      }
      /** @type {SetupFor | null} */
      let found = null;
      // Taken now: a set-up that gives way meanwhile drops it, see looked.
      const renew = w.renew;
      if (renew) {
        // What was set up stays until it can set, see startOver.
        found = await this.lookAnew(w, current);
        if (!found) {
          return null;
        }
        this.startOver();
      } else if (w.afterAirport) {
        // The airport's set-up, and its reads again, give up: this one's
        // values go in over them. What it set, see applied, stays for
        // keepOwn.
        this.generation++;
      }
      const generation = this.generation;
      this.over = true;
      this.overAt = positionKnown() ? planePosition() : null;
      this.waiting = null;
      this.setupRoute = w.route;
      this.ranRoute = w.route;
      const started =
        SETUP_RUNS_TEXT + ": the avionics' power lasted, setting up";
      console.log("[SkyDemonConnect] " + started);
      this.state = started + this.armedLine(w) + this.earlyLine(w);
      this.done = false;
      if (!found) {
        // Set meanwhile, a newer route waits instead, see set.
        this.looking = true;
        found = await this.withDeparture(w);
        // A load in flight ends first: the app's Load or load again, or
        // the load of a set-up before, see putting, as it still looks, so
        // that a tap meanwhile takes over as below. What the aircraft
        // holds then is what it compares with, see lookLoads. A tap's
        // waits before it starts over, see lookAnew.
        const waited = this.loadsLanded();
        const stillLoads = waited ? await waited : false;
        if (!this.looked(w, current, generation)) {
          return null;
        }
        if (stillLoads) {
          this.loadsLateLog();
        }
      }
      // What the aircraft held right before: a value read back as it was
      // is not taken, see recheck too.
      const now = this.values();
      // After the airport's alone, a tap since stays, see keepOwn.
      if (!w.afterAirport) {
        this.forgetTaps();
      }
      const d = this.decide(w, found, now);
      const { steps, plan } = d;

      // The set-up runs while its flight does: once it started, a route
      // that comes isn't set up in this flight, see set.
      const live = () => generation === this.generation && current();
      // Each read back after its own set, see readBacks.
      const after = readBacks();
      this.next.sets(steps);
      this.nextVor.sets(steps);
      this.bug.sets(steps, d.w.runway);
      const reading = setAndRead(steps, live, after);
      /** @type {Promise<unknown>[]} */
      const sends = reading.slice();
      const load = plan && !d.loaded ? this.sendLoad(plan, after) : null;
      if (load) {
        sends.push(load.sent);
      }
      await Promise.all(sends);
      const reads = await Promise.all(reading);
      // Also with nothing to read back: a flight left meanwhile, as the
      // sim may be out of it for a moment, may have read the aircraft
      // as having nothing to set, so it tries again, see aborted.
      if (sends.length === 0) {
        await sleep(AP_VERIFY_MS);
      }
      // Started over meanwhile, see startOver: the set-up after tells.
      if (generation !== this.generation && current()) {
        this.supersededLog(w);
        return null;
      }
      if (!current()) {
        this.aborted(w, generation, sends.length === 0);
        return null;
      }
      const line = d.loaded || (load && load.back.line);
      const told = this.tellSetUp(d, reads, line);
      told.later = this.recheck(told, steps, current, generation, true);
      return told;
    }

    /**
     * Whether something holds up the set-up of w, the route waiting, now,
     * see attempt, by flew: said in the log and state, or, where keep, of
     * a tap's whose set-up before stays, see keepsEarlier, it gives up.
     * @param {SetupFor} w
     * @param {SetupFlew} flew
     * @param {boolean} keep
     */
    heldUp(w, flew, keep) {
      // After a landing, why it waits for the turnaround, see flown, once
      // nothing else holds it up; never for a route from where the flight
      // flown began, see flewFrom, but with a tap, or the airport alone,
      // which sets up in each turnaround, also back at the departure. With
      // a tap it waits for none, e.g. as the engine runs on for the next
      // flight, while the aircraft stands still from the tap on: once it
      // moves, as on its way in, the turnaround sets it up.
      if (w.still && this.whyNot(w.route)) {
        w.still = false;
      }
      const untilTurnaround = typeof flew === "string" && !w.still ? flew : "";
      // Not with the set-up off, which whyNot says, as a tap sets
      // nothing up then.
      const flownFrom =
        this.on &&
        this.landing > 0 &&
        !w.tapped &&
        !w.renew &&
        !airportOnly(w.route) &&
        this.flewFrom(w.route)
          ? w.route.name + " starts near where the aircraft took off"
          : "";
      const why =
        flew === true
          ? "the aircraft has flown"
          : flownFrom || this.whyNot(w.route) || untilTurnaround;
      if (keep && why) {
        this.giveUp(w, why);
        return true;
      }
      if (why !== this.why && why) {
        console.log("[SkyDemonConnect] cockpit not set up: " + why);
      }
      this.why = why;
      if (!why) {
        return false;
      }
      // A route from where the flight flown began is left alone on
      // purpose: said so, and, in the EFB app, that a tap sets it up all
      // the same, see SET_UP_FLOWN_TEXT.
      this.state =
        (why === flownFrom
          ? "Cockpit left as it is: " + why + SET_UP_FLOWN_TEXT
          : "Cockpit not set up: " + why) +
        this.armedLine(w) +
        this.earlyLine(w);
      this.done = false;
      // Tried again with each poll, see tick, should the reason go,
      // e.g. the switch turned on, the aircraft settled at the start
      // as the flight starts or stopped taxiing, or stood on blocks
      // after a landing with every engine stopped: not once flown.
      if (flew === true || flownFrom) {
        this.waiting = null;
      }
      return true;
    }

    /**
     * Notes that w, the route waiting, sets up in a turnaround, see flown
     * and turnaroundWhy: said once, also while it waits for the avionics'
     * power; not once the aircraft moved on the ground since the landing,
     * see moved, where it sets up as at a start, nor with a tap before the
     * turnaround, see heldUp, nor the airport alone, which says itself why
     * it sets up then, see airport.
     * @param {SetupFor} w
     */
    noteTurnaround(w) {
      const landed =
        this.landing > 0 &&
        this.movedFor !== this.landing &&
        this.turnedAt === this.landing;
      if (landed && !w.turned && !w.renew && !airportOnly(w.route)) {
        w.turned = true;
        const turned = turnaroundWhy(w.route, this.turnText);
        w.why = turned;
        console.log(
          "[SkyDemonConnect] cockpit set-up for " +
            w.route.name +
            ": " +
            turned,
        );
      }
    }

    /**
     * Whether the set-up of w, begun in the flight of generation, see
     * setUp, still sets once it looked for its departure, which ends
     * here: where not, why is logged, and in state, see aborted and
     * stopped.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @param {number} generation
     */
    looked(w, current, generation) {
      // A flight left meanwhile reset it, and its next set-up may look.
      if (generation === this.generation) {
        this.looking = false;
      } else if (current()) {
        // Started over meanwhile, see startOver: the set-up after sets.
        this.supersededLog(w);
        return false;
      }
      if (!current()) {
        this.aborted(w, generation, true);
        return false;
      }
      // The lookup may have taken a while: not once the set-up was
      // turned off, the aircraft left the start or taxies, or a route
      // came, e.g. the same, sent again once its points were found.
      // Set meanwhile, see set, though cleared by setUp.
      const again = this.waiting;
      if (again && again.renew) {
        // Sent with a tap meanwhile: that one sets, see startOver, as
        // the flight's first, as this one set nothing.
        this.supersededLog(w);
        this.over = false;
        delete again.renew;
        return false;
      }
      let late = this.whyNot(w.route);
      if (again) {
        late =
          again.route.id === w.route.id
            ? "the route came again"
            : "a newer route came";
      }
      if (late) {
        this.stopped(w, generation, late);
        return false;
      }
      return true;
    }

    /**
     * Decides what the set-up of w sets, see SetupDecided, found being w
     * with its departure, by now, what the aircraft holds, and takes the
     * record of the fuel and payload, see loads, where there is none yet.
     * @param {SetupFor} w
     * @param {SetupFor} found
     * @param {Record<string, number>} now
     * @returns {SetupDecided}
     */
    decide(w, found, now) {
      /** @type {string[]} */
      const skipped = [];
      /** @type {SetupStep[]} */
      const steps = [];
      // The airport alone, see airport: its QNH and COM radios, nothing
      // of a route's.
      const alone = airportOnly(w.route);
      if (alone) {
        skipped.push(
          "Autopilot altitude, heading bug, courses, NAV, ADF and transponder not set, fuel and payload not loaded: no route",
        );
      } else {
        found.runway = this.bug.linedUpAt(found.departure);
        altitudeSteps(found, steps, skipped, () => this.altInitialized());
        courseSteps(found, steps, skipped);
      }
      qnhSteps(found, steps, skipped);
      // What the set-up picks the radios' frequencies from, for the log.
      this.freqs = frequencyList(found.departure);
      comSteps(found, steps, skipped);
      if (!alone) {
        navaidSteps(found, steps, skipped);
        transponderSteps(found, steps, skipped, this.transponderDone());
      }
      // What the pilot changed since the set-up of the airport alone.
      const own = w.afterAirport
        ? this.keepOwn(steps, now)
        : { lines: [], steps: [] };
      this.lookLoads();
      const early = this.earlyLoads(w.route);
      if (early) {
        skipped.push(...early.skipped);
      }
      const plan = early ? early.plan : this.decideLoads(w, found, skipped);
      const loaded = early && early.line;
      // With a tap before the turnaround, which loads them then, or with
      // the parking brake off, as it is set.
      this.lateLoads =
        !alone &&
        !plan &&
        ((this.landing > 0 && this.turnedAt !== this.landing) ||
          this.brakeHolds(w.route))
          ? { route: w.route, newest: true }
          : null;

      // What the aircraft held right before the flight's first set-up of
      // each, see ownHeld: of a set-up started over, the one before's.
      for (const s of steps) {
        if (!this.ownHeld.has(s.key)) {
          this.ownHeld.set(s.key, now[s.key]);
        }
      }
      return { w: found, now, alone, steps, skipped, own, plan, loaded };
    }

    /**
     * Whether the fuel aboard stays, and only the payload loads: at a stop,
     * after a landing of this flight and no move since, with the switch
     * Refuel at stops off. Load with a tap loads both all the same.
     */
    keepsFuel() {
      return (
        !this.refuelOn && this.landing > 0 && this.movedFor !== this.landing
      );
    }

    /**
     * Whether a set-up no longer sets the transponder: once in the flight,
     * not in a turnaround, see transponderSteps.
     */
    transponderDone() {
      return (
        this.ownHeld.has("xpdr") ||
        (this.landing > 0 && this.movedFor !== this.landing)
      );
    }

    /**
     * The fuel and payload the set-up of w loads, see loadsPlan, found
     * and skipped as decide has them, null for none.
     * @param {SetupFor} w
     * @param {SetupFor} found
     * @param {string[]} skipped
     * @returns {ReturnType<typeof loadsPlan>}
     */
    decideLoads(w, found, skipped) {
      const alone = airportOnly(w.route);
      /** @type {ReturnType<typeof loadsPlan>} */
      let plan = null;
      // Tapped after a route plugin's set-up, with no record: what the
      // aircraft holds is the pilot's, see LoadsRecord.
      if (w.plugin && !this.loads) {
        this.takeLoads().own = { now: null, was: null };
      }
      this.lookLoads();
      // The airport alone has nothing to load.
      if (!alone && !this.loadsOn && (w.route.loads || []).length > 0) {
        skipped.push(LOADS_NOT_TEXT + LOADS_OFF_WHY);
      } else if (!alone && this.inFlight()) {
        // Its own read back would see these as the pilot's change.
        skipped.push(LOADS_NOT_TEXT + LOAD_RUNS_WHY);
      } else if (!alone) {
        plan = loadsPlan(found, this.loads, skipped, this.keepsFuel());
      }
      // The flight's first set-up that loads none: what the aircraft
      // holds is the record from now on, also with the engines running;
      // not mid-load, whose end takes it. Not the airport's alone, which
      // has nothing of them: the route's after it takes it.
      if (!alone && !plan && !this.loads && !this.inFlight()) {
        this.takeLoads();
      }
      return plan;
    }

    /**
     * Puts plan's fuel and payload in, see putLoadsIn and putLoads, and
     * reads them back by after, see readBacks: sent, which ends then, or
     * fails as the load does, the load ended either way, also where started
     * over meanwhile: what the aircraft holds is the record, see takeLoads;
     * back, its line the load's once read back, null before.
     * @param {NonNullable<ReturnType<typeof loadsPlan>>} plan
     * @param {ReturnType<typeof readBacks>} after
     */
    sendLoad(plan, after) {
      /** @type {{ line: ReturnType<typeof loadedLine> | null }} */
      const back = { line: null };
      const end = this.putLoadsIn();
      const sent = after(putLoads(plan))
        .then(end, (e) => {
          end();
          throw e;
        })
        .then(() => {
          back.line = loadedLine(plan);
        });
      return { sent, back };
    }

    /**
     * Tells what a set-up did, as d decided it, by reads, what each of
     * its steps read back, and load, its load's line, null without: in
     * the log and state, and returns it for the pilot, see attempt. Sets
     * the avionics' fuel totalizer too, see setTotalizer, and notes what
     * was applied.
     * @param {SetupDecided} d
     * @param {{ got: number, side: number | undefined }[]} reads
     * @param {ReturnType<typeof loadedLine> | null} load
     * @returns {SetupTold}
     */
    tellSetUp(d, reads, load) {
      const { steps, own } = d;
      const route = d.w.route;
      const { lines, failed, bad } = readSteps(steps, d.now, reads);
      const loads = this.loadLines(d.plan, load);
      if (load && !load.ok) {
        failed.push("LOAD");
      }
      // For the airport alone, which and why first, e.g. "For EDDS,
      // without a route: your newest route starts 120 NM away". With a tap
      // of its own, that and when, which tells it from the one before.
      const head =
        d.alone || (d.w.why || "").startsWith(SET_UP_TAPPED)
          ? [this.armedLine(d.w).slice(1)].filter(Boolean)
          : [];
      const told = setupTold(
        route,
        head.concat(lines, loads.lines, own.lines, d.skipped),
        summaryParts(steps, !!load && load.ok, route, !!load && load.kept),
        failed,
      );
      this.tell(told, bad.concat(loads.bad));
      this.applied = {
        steps: new Map(steps.concat(own.steps).map((st) => [st.key, st])),
        departure: d.w.departure,
        vfr: !!route.vfr,
        level: !!firstLegLevel(route),
        before: d.now,
        alone: d.alone,
        told: new Map(),
        vors: vorLegs(d.w),
        reread: false,
        settled: false,
      };
      if (!d.alone) {
        this.early = null;
      }
      // The aircraft's own from before it are none since.
      this.booted = new Map();
      return told;
    }

    /**
     * Tells told, what a set-up, or a set again, did: its lines in the
     * log, those of bad as errors, and in state.
     * @param {SetupTold} told
     * @param {string[]} bad
     */
    tell(told, bad) {
      for (const line of told.lines) {
        console[bad.includes(line) ? "error" : "log"](
          "[SkyDemonConnect] cockpit set-up: " + line,
        );
      }
      this.state = setupDoneText(told);
      this.done = true;
      this.latest = told;
      this.toldLast = told;
    }

    /**
     * The lines of a load of plan, whose line, once read back, is load,
     * see loadedLine, null without one: its own and, for fuel loaded and
     * taken, that of the avionics' fuel totalizer, which it sets then, see
     * setTotalizer: with each load of a set-up, not of a set again nor of
     * a read again, which load none; not of one loaded before, see
     * loadEarly, with an engine running by now, which counts its burn. bad
     * are those to log as errors.
     * @param {ReturnType<typeof loadsPlan>} plan
     * @param {ReturnType<typeof loadedLine> | null} load
     * @returns {{ lines: string[], bad: string[] }}
     */
    loadLines(plan, load) {
      if (!plan || !load) {
        return { lines: [], bad: [] };
      }
      const own = { line: load.line, ok: load.ok };
      const totalizer =
        load.fuel && enginesOff() ? this.setTotalizer(plan) : null;
      const all = totalizer ? [own, totalizer] : [own];
      return {
        lines: all.map((l) => l.line),
        bad: all.filter((l) => !l.ok).map((l) => l.line),
      };
    }

    /**
     * Takes out of steps, a route's set-up's after a set-up of the airport
     * alone, see set, those the pilot changed since that set-up, of what
     * applied has of it: what the aircraft holds now, now, then stays, as
     * a route saved again keeps it, see again, and so does one it didn't
     * take, which the aircraft may have changed itself. Not one still as
     * set before the avionics started, see asBooted, nor one that went
     * back, see wentBack, nor one that holds what the route's sets
     * already, nor one the airport's didn't set, which is the route's own,
     * but what the pilot tapped since, see holdsTap. Returns their lines,
     * e.g. "COM1 121.900 stays, not set to 121.855: you changed it after
     * the set-up", and their steps, as kept, see again, for applied.
     * @param {SetupStep[]} steps
     * @param {Record<string, number>} now
     * @returns {{ lines: string[], steps: SetupStep[] }}
     */
    keepOwn(steps, now) {
      /** @type {{ lines: string[], steps: SetupStep[] }} */
      const out = { lines: [], steps: [] };
      const a = this.applied;
      if (!a) {
        return out;
      }
      const booted = this.asBooted(now);
      for (const st of steps.slice()) {
        const was = a.steps.get(st.key);
        const held = now[st.key];
        const tapped = this.holdsTap(st.key, held);
        if (
          sameSetupVar(st.key, held, st.want) ||
          (!tapped &&
            (!was ||
              (was.result !== "kept" &&
                ([held, booted[st.key]].some(
                  (v) => stillSet(was, v) || takenLine(was, v),
                ) ||
                  this.wentBack(a, was, held)))))
        ) {
          continue;
        }
        steps.splice(steps.indexOf(st), 1);
        out.lines.push(
          staysLine(st, held, changedSince(tapped ? undefined : was)),
        );
        out.steps.push(Object.assign({}, was || st, { result: "kept" }));
      }
      return out;
    }

    /**
     * Whether held, what the aircraft holds now of was, a step of a's, is
     * to be set again, as a's reads again would have done, see
     * recheckPass, had they not given up for the route's set-up: any
     * value until the first of them, then a radio's own that it put back,
     * until the last is over; not a radio flipped.
     * @param {SetupApplied} a
     * @param {SetupStep} was
     * @param {number} held
     */
    wentBack(a, was, held) {
      const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[was.key];
      return (
        !radioFlipped(was, a.steps.get(side)) &&
        (!a.reread || (!a.settled && !!side && this.isOwn(was.key, held)))
      );
    }

    /**
     * Whether got, of SETUP_VARS' key, is the aircraft's own: what it held
     * right before the flight's first set-up, see ownHeld, or what it put
     * back, or held as one not taken at first, in the flight, see ownBack.
     * @param {string} key
     * @param {number} got
     */
    isOwn(key, got) {
      const held = this.ownHeld.get(key);
      return (this.ownBack.get(key) || [])
        .concat(held === undefined ? [] : held)
        .some((v) => sameSetupVar(key, got, v));
    }

    /**
     * Takes want, tuned now into the radio of SETUP_VARS' key by a tap of
     * the pilot's on the EFB app's page, see its Tuner, for the pilot's
     * own, as a set again keeps it, see again: this set-up's, by a set
     * again or a read again, leaves it for the flight. Not where the
     * set-up set the same, or nothing there. A read again also leaves the
     * radio flipped to it, see holdsTap, and so does a route plugin's,
     * told by TAPPED_VARS, whose set-up clears them: what was tapped
     * before it is no more the pilot's here either. Returns what takes all
     * that back, for one the aircraft didn't take.
     * @param {string} key
     * @param {number} want
     * @returns {() => void}
     */
    takeOwn(key, want) {
      const { last } = TAPPED_VARS[key];
      const told = Number(SimVar.GetSimVarValue(last, "number")) > 0;
      const taps = (told && this.tapsOf(key)) || [];
      taps.push(want);
      this.tapped.set(key, taps);
      this.tellTaps(key, taps);
      const a = this.applied;
      const was = a && a.steps.get(key);
      let back = () => {};
      if (
        a &&
        was &&
        was.result !== "kept" &&
        !sameSetupVar(key, want, was.want)
      ) {
        const kept = Object.assign({}, was, { result: "kept" });
        a.steps.set(key, kept);
        back = () => {
          if (a.steps.get(key) === kept) {
            a.steps.set(key, was);
          }
        };
      }
      return () => {
        taps.splice(taps.indexOf(want), 1);
        this.tellTaps(key, taps);
        back();
      };
    }

    /**
     * Tells a route plugin which of taps, the ones of SETUP_VARS' key, the
     * radio may hold now, see TAPPED_VARS.
     * @param {string} key
     * @param {number[]} taps
     */
    tellTaps(key, taps) {
      const { last, active } = TAPPED_VARS[key];
      const there = radioSide(key);
      sendKey(last, "number", taps[taps.length - 1] || 0);
      sendKey(active, "number", isTapped(key, there, taps) ? there : 0);
    }

    /** Forgets what the pilot tapped before a set-up, see takeOwn. */
    forgetTaps() {
      this.tapped = new Map();
      for (const { last, active } of Object.values(TAPPED_VARS)) {
        for (const name of [last, active]) {
          if (Number(SimVar.GetSimVarValue(name, "number")) > 0) {
            sendKey(name, "number", 0);
          }
        }
      }
    }

    /**
     * What the pilot tapped into the radio of SETUP_VARS' key since the
     * last set-up began to set, see takeOwn: undefined for none. In the
     * route plugin, those of TAPPED_VARS alone.
     * @param {string} key
     * @returns {number[] | undefined}
     */
    tapsOf(key) {
      const own = this.tapped.get(key);
      const vars = TAPPED_VARS[key];
      if (own || !vars) {
        return own;
      }
      const told = [vars.last, vars.active]
        .map((name) => Number(SimVar.GetSimVarValue(name, "number")))
        .filter((v) => v > 0);
      return told.length > 0 ? told : undefined;
    }

    /**
     * Whether the radio of SETUP_VARS' key, at got, holds what the pilot
     * tapped into its standby, see takeOwn, also as the aircraft rounded
     * it: there, or flipped to its active, whose both sides are the
     * pilot's then.
     * @param {string} key
     * @param {number} got
     */
    holdsTap(key, got) {
      const side = /** @type {Record<string, string>} */ (RADIO_SIDES)[key];
      const own = this.tapsOf(key);
      const taps = own || this.tapsOf(side) || [];
      return (
        isTapped(key, got, taps) ||
        (!!own && isTapped(key, radioSide(key), taps))
      );
    }

    /**
     * Sets the avionics' fuel totalizer, see totalizer, to the fuel on
     * board as they count it, read now, once the set-up loaded plan's
     * fuel and read it back as taken, also where the tanks held it
     * already: it may count otherwise, e.g. the G1000's took a drop of a
     * load before for fuel used, or kept the flight before's. Returns its
     * line, in the unit the route shows fuel in, as the fuel's line, e.g.
     * { line: "G1000 fuel totalizer set to 66.0 gal: the fuel on board",
     * ok: true }, or "G3000 …: the usable fuel on board", or, not ok, why
     * it wasn't set, logged as an error; null for nothing, without such
     * avionics. Its failure to set is said, not thrown.
     * @param {NonNullable<ReturnType<typeof loadPlan>>} plan
     * @returns {{ line: string, ok: boolean } | null}
     */
    setTotalizer(plan) {
      const fuel = plan.fuel;
      const t = fuel ? this.totalizer() : null;
      if (!t || !fuel) {
        return null;
      }
      try {
        const now = t.gallons();
        const set = t.set(now);
        return {
          line:
            t.name +
            " " +
            set +
            " set to " +
            fuelText(now, fuel.shown, fuel.lbsPerGallon, true) +
            ": " +
            t.what,
          ok: true,
        };
      } catch (e) {
        return {
          line: t.name + " fuel totalizer not set: " + errorText(e),
          ok: false,
        };
      }
    }

    /**
     * Sets again, by itself, what w's route, the route set up saved again
     * or another from the same start, see sameStart, changed of what the
     * set-up put in the aircraft, see applied: the autopilot's altitude
     * of a new level, the heading and courses of a new first leg, the
     * NAV radios of new VORs, the ADF's standby of a new first NDB, and
     * a NAV radio's course of a new VOR or leg to it, with the radio on
     * that VOR; the NAV sides of VORs the route lost stay, and so do a
     * course to one with its radio still on it, and the altitude or the
     * ADF's standby of a route without either now; not QNH, nor the
     * fuel and payload, which the EFB app loads again, see its
     * Sender.resync; nor the COM frequencies of a departure found only
     * since, but those its airport's data in the sim changed, or the
     * route's rules, VFR or not, see departureCalls, with a radio's other
     * side the set-up didn't set. Also one the aircraft
     * didn't take. Only where the aircraft still holds what was put in,
     * or, of one not taken, what was last read, see stillSet: a value
     * the pilot changed since, after the set-up, stays for the flight,
     * which its line says once, but not one the avionics changed as they
     * started since, see noteBooted. Run by tryAgain, as the set-up would
     * set at all; with something to set and the avionics' power not
     * lasting, see watchPower, it waits for that, see againSets; read
     * back, and once more a while later, see recheck, which
     * leaves what this set, or kept, to it. Once for each save. Returns
     * what to tell, null for nothing, e.g. nothing changed, the flight
     * left, or another route took over, see forgetAgain. Never fails.
     * @param {SetupFor} w
     * @param {() => boolean} current
     * @param {number} seq againSeq as it was queued: forgotten since, it
     * gives up.
     * @returns {Promise<SetupTold | null>}
     */
    async again(w, current, seq) {
      const generation = this.generation;
      const what =
        "[SkyDemonConnect] cockpit set-up for " +
        w.route.name +
        ", as the route changed: ";
      try {
        const live = () =>
          seq === this.againSeq && generation === this.generation && current();
        const a = this.applied;
        if (!a || !live()) {
          return null;
        }
        const found = await this.withDeparture(
          Object.assign({}, w, { departure: w.departure || a.departure }),
        );
        if (!this.applied || !live()) {
          return null;
        }
        // The lookup may have taken a while: the aircraft may taxi now,
        // or the switch be off. Given up then, as the pilot moves on.
        const not = this.whyNot(w.route);
        if (not) {
          console.log(what + "not set again, " + not);
          if (this.setupRoute === w.route) {
            this.dropAgain();
          }
          return null;
        }
        const applied = this.applied;
        const now = this.values();
        found.runway = this.bug.linedUpAt(found.departure);
        const decided = (/** @type {SetupApplied} */ by) =>
          decideAgain(
            found,
            by,
            now,
            this.asBooted(now),
            () => this.altInitialized(),
            (key) => this.holdsTap(key, now[key]),
          );
        if (!this.watchPower()) {
          // Only tried, on a copy, as it is decided anew then.
          const tried = decided(
            Object.assign({}, applied, { steps: new Map(applied.steps) }),
          );
          if (tried.steps.length > 0) {
            // Not where another route has come since, which waits itself.
            if (this.setupRoute === w.route) {
              this.againFor = { w: found, current };
              this.againSets = tried.steps.map((st) => st.line);
              this.againWhy = AGAIN_NO_POWER;
              console.log(what + "waits, " + AGAIN_NO_POWER);
            }
            return null;
          }
        }
        this.ranRoute = w.route;
        const { steps, kept } = decided(applied);
        if (steps.length === 0 && kept.length === 0) {
          console.log(what + "nothing it set up changed");
          return null;
        }
        // What a set again after this one compares with, and what the
        // recheck of the set-up before leaves alone, see recheck.
        for (const st of steps) {
          applied.steps.set(st.key, st);
          this.booted.delete(st.key);
        }
        // Each read back after its own set, see readBacks.
        this.next.sets(steps);
        this.nextVor.sets(steps);
        this.bug.sets(steps, found.runway);
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        const told = this.tellAgain(w.route, steps, kept, now, reads);
        told.later = this.recheck(told, steps, current, generation);
        return told;
      } catch (e) {
        console.error(what + "not set again: " + errorText(e));
        return null;
      }
    }

    /**
     * Tells what a set again of route did, see again, by reads, what each
     * of steps read back, now being what the aircraft held before, and
     * kept, the lines of what stayed: in the log and state, and returns
     * it for the pilot.
     * @param {ServerRoute} route
     * @param {SetupStep[]} steps
     * @param {string[]} kept
     * @param {Record<string, number>} now
     * @param {{ got: number, side: number | undefined }[]} reads
     * @returns {SetupTold}
     */
    tellAgain(route, steps, kept, now, reads) {
      const { lines, failed, bad } = readSteps(steps, now, reads);
      const all = lines.concat(kept);
      const parts = summaryParts(steps, false, route);
      const told = setupTold(route, all, parts, failed, true);
      told.sim = simOnly(parts, failed, all);
      this.tell(told, bad);
      return told;
    }

    /**
     * w, with the airport at its route's start looked up again where it
     * has none though the route starts at an aerodrome, see airportAgain:
     * the lookup as the route came may have found none as the sim still
     * loaded the flight. How it was found is logged; without, why not is
     * in noDeparture, for the line of the COM radios. At most
     * SETUP_LOOKUP_MS, without a facility loader not at all. With the
     * departure's FIS of openAIP's, see withFis. Never fails.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async withDeparture(w) {
      return this.withFis(await this.departureAgain(w));
    }

    /**
     * w, with fis, its departure's FIS of openAIP's, see openaipFis,
     * where it would go on COM1's standby, see wantsOpenaipFis, of an
     * aircraft with a COM1, null for none; else, or with fis asked for
     * already, w as it is. At most FIS_MS. Never fails.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async withFis(w) {
      if (
        !w.departure ||
        w.fis !== undefined ||
        !SimVar.GetSimVarValue("COM AVAILABLE:1", "bool") ||
        !wantsOpenaipFis(w.departure, !!w.route.vfr)
      ) {
        return w;
      }
      return Object.assign({}, w, { fis: await this.fisAt(w.departure) });
    }

    /**
     * withDeparture, without the FIS.
     * @param {SetupFor} w
     * @returns {Promise<SetupFor>}
     */
    async departureAgain(w) {
      const p = w.route.points[0];
      if (w.departure || !p || !p.aerodrome) {
        return w;
      }
      const loader = this.facLoader();
      if (!loader) {
        return w;
      }
      const found = await airportAgain(
        loader,
        p,
        (w.route.airports || [])[0],
        SETUP_LOOKUP_MS,
      );
      const what =
        "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, ";
      if (!found.fac) {
        console.log(what + "nor now: " + found.how);
        return Object.assign({}, w, { noDeparture: found.how });
      }
      console.log(what + ident(found.fac) + " found now, " + found.how);
      return Object.assign({}, w, { departure: found.fac });
    }

    /**
     * Why the cockpit isn't set up for route now, as attempt and recheck
     * tell it, "" where it is: not while the set-up is off, nor away
     * from the route's start, nor at it on the ground at TAXI_KT or
     * more, e.g. on the takeoff run, nor while the aircraft taxies,
     * faster than TAXI_OUT_KT.
     * @param {ServerRoute} route
     */
    whyNot(route) {
      if (!this.on) {
        return "the set-up is off";
      }
      if (!atStart(route)) {
        return nearStart(route) && onGround()
          ? "the aircraft is rolling"
          : "not at the route's start";
      }
      return groundSpeedKt() > TAXI_OUT_KT ? "taxiing" : "";
    }

    /**
     * Why a tap on the EFB app's Set up the cockpit now sets nothing up
     * now, by flew, see SetupFlew, "" where it does: only on the ground,
     * standing still, before the aircraft has flown or after a landing,
     * there also before the turnaround, e.g. with the engine running.
     * @param {SetupFlew} flew
     */
    whyNoTap(flew) {
      if (!this.on) {
        return "the set-up is off";
      }
      if (flew === true) {
        return "the aircraft has flown";
      }
      if (!onGround()) {
        return "not on the ground";
      }
      if (!positionKnown()) {
        return "no position of the aircraft yet";
      }
      return groundSpeedKt() > TAXI_OUT_KT ? "taxiing" : "";
    }

    /**
     * Reads each value of steps that told, see attempt, has as set once
     * more, SETUP_RECHECK_MS after its read back, and returns what to tell
     * instead where one changed, null where none did, nor once its
     * flight was left, as current tells, or the set-up started over, see
     * startOver, as generation tells: an aircraft
     * whose radios boot slower than the avionics' power lasts, e.g. a TDS
     * GTN, may put back its own frequency a moment after the sim's radio
     * took what was set, also another than it held before, e.g. one it
     * stored. How, see recheckPass. With late, as for the set-up, not a
     * set again, each frequency taken by then is read once more about
     * SETUP_LATE_RECHECK_MS after the read back, see recheckPass, as a
     * GTN may finish booting only after the first: what that tells is
     * the later of what this returns, or, where the first told nothing,
     * what it returns. None after it. Never fails.
     * @param {SetupTold} told
     * @param {SetupStep[]} steps
     * @param {() => boolean} current
     * @param {number} generation
     * @param {boolean} [late]
     * @returns {Promise<SetupTold | null>}
     */
    async recheck(told, steps, current, generation, late) {
      const applied = this.applied;
      const first = await this.recheckPass(
        told,
        steps,
        false,
        current,
        generation,
        SETUP_RECHECK_MS,
      );
      if (!first || !late) {
        return first && first.later;
      }
      const lastly = () =>
        this.recheckPass(
          told,
          steps,
          true,
          current,
          generation,
          Math.max(0, SETUP_LATE_RECHECK_MS - first.waited),
        ).then((r) => {
          // See wentBack.
          if (applied && generation === this.generation) {
            applied.settled = true;
          }
          return r && r.later;
        });
      if (first.later) {
        first.later.later = lastly();
        return first.later;
      }
      return lastly();
    }

    /**
     * A read again of recheck, wait after the last, of each value of
     * steps that told has as set, and, but late, of each not taken at
     * the read back, or changed meanwhile, see readStep. Late, it reads
     * only the radios' frequencies, which a booting GTN puts back, and
     * sets again only one back at the aircraft's own, what it held right
     * before the set-up or put back since: that far after the set-up,
     * another may be the pilot's, as is a radio flipped, whose sides
     * swapped what was set, or held; both are left alone, only logged,
     * and so is one not set again, e.g. taxiing. Else, any value no
     * longer as set is set again, once, while the set-up is on and the
     * aircraft at the route's start, not taxiing, and read once more
     * SETUP_RECHECK_MS later: taken then, its line says so; changed
     * again, or not set again, it is not taken, logged as an error:
     * within the seconds of the set-up, the aircraft's own can't be told
     * from the pilot's. So is, by the same rules, each value not taken at
     * the read back, or changed meanwhile, e.g. by a GTN still booting:
     * as set by now, it is taken; else set again, once, and read once
     * more: taken then, its line says so; else it is not taken, its
     * notTaken line, or where the KAS 297B's knob left it between, a line
     * saying so. Not set again, its line stays. One a set again set
     * since, see again, is left to it. The summary and state follow, of
     * what was told last, see toldLast, unless a set again told since
     * told, see latest: then what this did is only logged. Returns later,
     * what to tell instead, null for nothing, and waited, how long it
     * waited; null once the flight was left or the set-up started over,
     * see startOver, or where there is nothing to read. Never fails.
     * @param {SetupTold} told
     * @param {SetupStep[]} steps
     * @param {boolean} late
     * @param {() => boolean} current
     * @param {number} generation
     * @param {number} wait
     * @returns {Promise<{ later: SetupTold | null, waited: number } | null>}
     */
    async recheckPass(told, steps, late, current, generation, wait) {
      const set = steps.filter(
        (s) =>
          s.result === "set" &&
          (!late || ["MHz", "KHz"].includes(SETUP_VARS[s.key].unit)),
      );
      // Not taken at the read back, or changed meanwhile, see readStep.
      const missed = late
        ? []
        : steps.filter((s) => s.result === "not" || s.result === "");
      if (set.length === 0 && missed.length === 0) {
        return null;
      }
      try {
        const pass = new RecheckPass(this, steps, late, current, generation);
        await sleep(wait);
        let waited = wait;
        if (!pass.still()) {
          return null;
        }
        // Set again only as the set-up would set at all, see attempt.
        const not =
          this.whyNot(told.route) ||
          (this.watchPower() ? "" : "the avionics' power is off or just came");
        const again = set
          .filter((s) => pass.readSet(s, not))
          .concat(missed.filter((s) => pass.readMissed(s, not)));
        if (this.applied) {
          // See wentBack.
          this.applied.reread = true;
        }

        if (again.length > 0) {
          // Not once a set again took it over, e.g. the KAS 297B's knob
          // still turning. How long it took counts as waited, in whole
          // seconds as the sleeps go, so that the late read again comes
          // about SETUP_LATE_RECHECK_MS after the read back.
          const setAt = Date.now();
          const sets = again.filter((s) => !pass.replaced(s));
          this.next.sets(sets);
          this.nextVor.sets(sets);
          this.bug.sets(sets);
          await Promise.all(
            again.map((s) => s.set(() => !pass.replaced(s) && pass.live())),
          );
          waited += Math.floor((Date.now() - setAt) / 1000) * 1000;
          await sleep(SETUP_RECHECK_MS);
          waited += SETUP_RECHECK_MS;
          if (!pass.still()) {
            return null;
          }
          for (const s of again) {
            if (!pass.replaced(s)) {
              pass.readAgain(s, missed.includes(s));
            }
          }
        }
        const later = pass.changed ? this.tellRecheck(told, pass) : null;
        return { later, waited };
      } catch (e) {
        console.error(
          "[SkyDemonConnect] cockpit set-up: not read again: " + errorText(e),
        );
        return null;
      }
    }

    /**
     * What to tell instead of told, as pass, a read again of it, see
     * recheckPass, said something: in state too, with what was told of it
     * since, e.g. of the fuel and payload loaded late, see tellMore; null,
     * only logged, where a set again told since.
     * @param {SetupTold} told
     * @param {RecheckPass} pass
     * @returns {SetupTold | null}
     */
    tellRecheck(told, pass) {
      if (this.latest !== told) {
        // A set again told since: its summary and state stand, not
        // this one's, of values it replaced.
        console.log(
          "[SkyDemonConnect] cockpit set-up: read again, not shown: set again since",
        );
        return null;
      }
      const base = this.toldLast || told;
      const { steps, generation } = pass;
      const lines = pass.linesIn(base.lines);
      const parts = summaryParts(steps, false, told.route).concat(
        base.parts.filter(([name]) => name.endsWith("PAYLOAD")),
      );
      // In the steps' order, as attempt has them, the fuel and payload's
      // last, or what tellMore told of another step.
      const labels = steps.map((s) => s.label);
      const failed = steps
        .filter((s) => s.result === "not")
        .map((s) => s.label)
        .concat(base.failed.filter((f) => !labels.includes(f)));
      const later = setupTold(base.route, lines, parts, failed, told.again);
      later.sim = simOnly(parts, failed, lines);
      if (generation === this.generation && this.done) {
        this.state = setupDoneText(later);
        this.toldLast = later;
      }
      return later;
    }

    /**
     * Notes that a set-up for w was left before its read back, as its
     * flight was, see attempt, the flight's generation: logged, and in
     * state while that flight runs. Where it set nothing, none, it waits
     * again in that flight, tried with the next poll, see tick; else not,
     * so that nothing is set twice. A new flight sets up anew.
     * @param {SetupFor} w
     * @param {number} generation
     * @param {boolean} none
     */
    aborted(w, generation, none) {
      const same = generation === this.generation;
      const again = same && none && !this.waiting;
      const text =
        "Cockpit set-up aborted: the flight was left before it read back" +
        (again ? "; it set nothing, so it tries again" : "");
      console.log("[SkyDemonConnect] " + text);
      if (!same) {
        return;
      }
      this.state = text + this.armedLine(w);
      this.done = false;
      if (again) {
        this.over = false;
        this.waiting = w;
      }
    }

    /**
     * Notes that a set-up for w stopped as it looked for its departure,
     * see setUp, why saying why, e.g. "taxiing" or "a newer route came",
     * in the flight of generation: logged, and in state. It set nothing,
     * so it waits again, tried with the next poll, see tick, or the newer
     * route does.
     * @param {SetupFor} w
     * @param {number} generation
     * @param {string} why
     */
    stopped(w, generation, why) {
      if (generation !== this.generation) {
        return;
      }
      this.over = false;
      if (!this.waiting) {
        this.waiting = w;
      }
      this.triesAgain(why);
    }

    /**
     * Notes why the set-up of the route waiting stopped as it looked for its
     * departure, having set nothing: logged, and in state.
     * @param {string} why
     */
    triesAgain(why) {
      this.why = why;
      console.log(
        "[SkyDemonConnect] cockpit not set up: " +
          why +
          ", as it looked for the departure; it set nothing, so it tries again",
      );
      this.state = "Cockpit not set up: " + why + this.armedLine(this.waiting);
      this.done = false;
    }

    /**
     * Logs that the set-up for w gave way, as it started over meanwhile,
     * see startOver, or is about to, as sent with a tap: the set-up after
     * it sets and tells.
     * @param {SetupFor} w
     */
    supersededLog(w) {
      console.log(
        "[SkyDemonConnect] cockpit set-up for " +
          w.route.name +
          " gave way: it started over",
      );
    }

    /**
     * Notes that it waits for the avionics' power, see attempt, or, with
     * power, for it to last, in state with the power signals, see
     * powerSummary: logged once a flight, and once more with the power
     * signals, see powerSignals, after SETUP_SIGNALS_MS.
     */
    waitForPower() {
      const waits = SETUP_WAITS_TEXT;
      if (!this.told) {
        this.told = true;
        this.waitedAt = Date.now();
        console.log("[SkyDemonConnect] " + waits);
      } else if (
        this.signals === "" &&
        Date.now() - this.waitedAt >= SETUP_SIGNALS_MS
      ) {
        this.signals =
          "Power after " +
          SETUP_SIGNALS_MS / 1000 +
          " s: " +
          powerSignals() +
          "; " +
          POWER_RULE;
        console.log("[SkyDemonConnect] " + waits + ": " + this.signals);
      }
      this.state =
        (this.powered ? waits + " to last" : waits) +
        this.armedLine(this.waiting) +
        this.earlyLine(this.waiting) +
        "\nPower: " +
        this.power.text +
        (this.signals ? "\n" + this.signals : "");
      this.done = false;
    }

    /**
     * Presets the COM radios' standby for the arrival at route's
     * destination, its last point, an aerodrome, a few minutes before it:
     * COM1's to the first frequency called inbound, COM2's to the ATIS,
     * see arrivalSteps, never an active frequency, nor one the COM radios
     * hold already, an active or a standby, which it tells; tells the
     * destination's QNH of the sim's METAR there, if the framework gives
     * one, never set. In flight, as the aircraft arrives there, see
     * arriving; while the set-up is on, once a destination in a flight, up
     * to its turnaround or a takeoff after a long stand on blocks with the
     * engines running, see arrivals and nextFlight: a route saved again in
     * flight with another destination presets it in turn. The destination is
     * looked up as the departure is, by its code, then by a search, see
     * airportAgain; none found, nothing is preset. Where its data in the sim
     * has nothing to call, nor a FIS, openAIP's FIS is asked for, see
     * openaipFis. One that didn't get to set, as the switch was turned off,
     * the aircraft landed, the flight was left or a newer route came
     * meanwhile, see arrivalFor, tries again with a later poll, and so does
     * one whose lookup failed, ARRIVAL_TRIES times at most. Once it set,
     * never again in that flight. What it set is read back AP_VERIFY_MS
     * later, taken or not, but not set again; said only in the flight it was
     * for. Its line, e.g. "Arrival EDDP: COM1 standby Approach 120.855, COM2
     * standby ATIS 126.405, QNH 1012", is logged and goes into state, see
     * withArrival. With each poll, of newest, the route SkyDemonConnect
     * serves, or the one before it, see arrivalOf, by the one of the EFB app
     * and the route plugin that sets up the cockpit; current tells whether
     * the flight it was for still runs. Returns what to tell, null for
     * nothing. Never fails.
     * @param {ServerRoute} newest
     * @param {Blocks} blocks
     * @param {() => boolean} current
     * @returns {Promise<ArrivalTold | null>}
     */
    async arrive(newest, blocks, current) {
      const route = this.arrivalOf(newest, blocks);
      this.arrivalFor = route.id;
      const last = route.points.length - 1;
      const dest = route.points[last];
      if (!this.on || !arriving(route)) {
        return null;
      }
      const code = (route.airports || [])[last] || undefined;
      const key = arrivalKey(dest);
      const loader = this.facLoader();
      // The flight's, as the next has its own: see reset and nextFlight.
      const arrivals = this.arrivals;
      const fails = this.arrivalFails;
      if (arrivals.has(key) || !loader) {
        return null;
      }
      arrivals.add(key);
      const generation = this.generation;
      const live = () =>
        generation === this.generation &&
        this.arrivalFor === route.id &&
        current();
      const what = "[SkyDemonConnect] arrival presets for " + route.name + ": ";
      let sent = false;
      // Not preset, why, for a later poll to try again; failed, as a
      // lookup failed, ARRIVAL_TRIES times at most.
      const again = (/** @type {string} */ why, failed = false) => {
        const n = (fails.get(key) || 0) + (failed ? 1 : 0);
        fails.set(key, n);
        if (n >= ARRIVAL_TRIES) {
          console.error(
            what + "not preset, " + why + ": not tried again after " + n,
          );
          return null;
        }
        arrivals.delete(key);
        console.log(what + "not preset, " + why + ": tried again");
        return null;
      };
      try {
        const found = await airportAgain(loader, dest, code, SETUP_LOOKUP_MS);
        if (!live()) {
          return again("the flight was left or a newer route came");
        }
        if (!found.fac) {
          const why =
            "no airport at the route's destination in the sim: " + found.how;
          // One the sim didn't answer for may yet be found.
          if (/no answer/.test(found.how)) {
            return again(why, true);
          }
          console.log(what + why);
          return null;
        }
        const name = ident(found.fac);
        const vfr = !!route.vfr;
        console.log(what + frequencyList(found.fac));
        // openAIP's FIS only where the airport has none of its own, nor
        // another to call, see arrivalCall.
        const fis =
          SimVar.GetSimVarValue("COM AVAILABLE:1", "bool") &&
          !arrivalCall(found.fac, vfr, null)
            ? await this.fisAt(found.fac)
            : null;
        const qnh = metarQnh(
          await destinationMetar(loader, found.fac),
          inHgAt(name, found.fac, found.fac),
        );
        // The lookups may have taken a while.
        if (!live()) {
          return again("the flight was left or a newer route came");
        }
        if (!this.on || onGround()) {
          return again(!this.on ? "the set-up is off" : "on the ground");
        }
        const now = this.values();
        /** @type {SetupStep[]} */
        const steps = [];
        /** @type {string[]} */
        const skipped = [];
        const items = arrivalSteps(found.fac, vfr, steps, skipped, now, fis);
        const tuned = /** @type {ArrivalTuned[]} */ (
          items.map((i) => i.tuned).filter(Boolean)
        );
        for (const line of skipped) {
          console.log(what + line);
        }
        if (steps.length === 0 && tuned.length === 0 && !qnh) {
          console.log(what + name + ": nothing to preset");
          return null;
        }
        // Set from here on, never again: said in its flight only.
        sent = true;
        // Each read back after its own set, see readBacks.
        this.next.sets(steps);
        const reads = await Promise.all(setAndRead(steps, live, readBacks()));
        if (generation !== this.generation || !current()) {
          return null;
        }
        const { failed } = readSteps(steps, now, reads);
        // In the arrival's order, COM1's call first.
        const parts = items.map((i) =>
          String(i.step ? i.step.shown : i.tuned && i.tuned.line),
        );
        if (qnh) {
          parts.push("QNH " + qnh);
        }
        // As the set-up counts them: one changed meanwhile isn't "not".
        const ok = failed.length === 0;
        const line = ARRIVAL_HEAD + name + ": " + parts.join(", ");
        console[ok ? "log" : "error"](
          "[SkyDemonConnect] cockpit set-up: " + line,
        );
        this.state = withArrival(
          this.state.split("\n"),
          line,
          SETUP_DONE_MAX,
        ).join("\n");
        return { line, summary: arrivalSummary(name, steps, tuned, qnh), ok };
      } catch (e) {
        if (sent) {
          console.error(what + "not said: " + errorText(e));
          return null;
        }
        return again(errorText(e), true);
      }
    }
  }
  // ---- end shared: cockpit ----
