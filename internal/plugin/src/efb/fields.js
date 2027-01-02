  // ---- What is needed to take off and to land ----------------------------

  // The route's fields, by their places in what goes to SkyDemonConnect
  // and comes back: its start, its destination and its alternate.
  const FIELD_PLACES = /** @type {const} */ (["from", "to", "alternate"]);

  // What a tap on them does, see FieldLooks.pick: "0 rwy 11", "0 is water"
  // and "0 less 50", of the field 0, 1 or 2, "own takeoff 10", 10 m more of
  // the pilot's own figure, "own book", the handbook's again, "own cross 1",
  // 1 kt more of the crosswind the pilot wants at most, and "own anycross", no
  // such limit. The page in a browser sums up the steps tapped while one is on
  // its way, see its page.js: up to 1000 m or kt.
  const FIELD_TAP =
    /^(?:([012]) (rwy [0-9A-Z]{1,8}|is (?:dry|wet|water|wetsnow|drysnow)|less -?(?:50|[1-9][05]0|1000))|own (book|anycross|cross -?(?:[1-9]\d{0,2}|1000)|(?:takeoff|landing) -?(?:[1-9]\d?0|1000)))$/;
  const LESS_STEP_M = 50;
  // As many runways as SkyDemonConnect takes of a field, see
  // routeserver.parseDistances.
  const FIELD_ENDS = 80;
  // The least and the most of the pilot's own figures, as the package
  // distances takes them, and where one starts without a handbook's.
  const OWN_MIN_M = 50;
  const OWN_MAX_M = 5000;
  const OWN_START_M = 500;
  // The same of the most crosswind the pilot wants, in knots.
  const CROSS_MIN_KT = 1;
  const CROSS_MAX_KT = 99;
  const CROSS_START_KT = 10;

  // The METAR phenomena that wet a runway, or cover it with snow or hail, by
  // the SDK's MetarPhenomenonType: drizzle, rain and showers; snow grains
  // and snow; hail, small hail and ice pellets. And the bits of AMBIENT
  // PRECIP STATE.
  const SHOWERS = 18;
  const RAINS = [4, 15, SHOWERS];
  const SNOWS = [17, 19];
  const HAILS = [8, 9, 12];
  const SIM_RAIN = 4;
  const SIM_SNOW = 8;
  // After so many asks in a row without an answer, the last one is too old
  // for the Flight page: see FieldLooks.now.
  const FIELDS_LOST = 2;
  // An aircraft lighter by this much, in kg, is asked for anew.
  const FIELDS_KG = 10;
  // A field without a METAR has the wind at the aircraft once that is in
  // flight within NEAR_WIND_M of it and NEAR_WIND_FT above it, as it was
  // until it is off by NEAR_WIND_KT, so that not every gust is a change.
  const NEAR_WIND_M = 10 * METERS_PER_NM;
  const NEAR_WIND_FT = 3000;
  const NEAR_WIND_KT = 3;

  /**
   * What the weather leaves on a runway: state as the package distances has
   * it, and why, "rain", "snow", "hail" or "ice". On ice, whatever the
   * state, there is no figure: see FieldLooks.ask.
   * @typedef {{ state: DistancesState, why: string }} Fallen
   */

  /**
   * A field of the route: its name, as the pilot log has it, the sim's
   * airport, its runways, see runwayEnds, as SkyDemonConnect takes them,
   * ends, and its METAR, null without one, seen at seenAt, looked up last at
   * askedAt.
   * @typedef {{ name: string, fac: any, runways: RunwayEnd[], ends: DistancesEnd[], metar: FieldMetar | null, seenAt: number, askedAt: number }} FieldPlace
   */

  /**
   * The METAR for a field, own whether it is its own, else of the station
   * ident, by the name of its airport, m metres away, 0 where that isn't
   * known, and its text; blows, its wind with its gusts, and inHg, its QNH in
   * inHg, "" for none.
   * @typedef {{ ident: string, name: string, text: string, own: boolean, m: number, wind: Wind | null, blows: Blows | null, tempC: number | null, qnh: number | null, inHg: string, fallen: Fallen | null }} FieldMetar
   */

  /**
   * What the pilot picked for a field: pick a runway, "" for none, state
   * what lies on it, "" for none, and lessM how much of it isn't counted.
   * @typedef {{ pick: string, state: DistancesState | "", lessM: number }} FieldPick
   */

  /**
   * A field as the page shows it: what it was asked with, why its state is
   * that, a Fallen's, "picked" or "", whose METAR counted, "" for its own,
   * nearby, its wind is the one at the aircraft, see FieldLooks.windNear, the
   * answer, and speed the handbook's, see speedAt. Its state is "" for ice.
   * loaded: the runway planned is that of the approach loaded in the avionics,
   * and against says that it is against the wind, "" where not, see
   * againstWind. over has what the page says of each runway with more crosswind
   * than the pilot wants, by its name, see overCross.
   * @typedef {{ name: string, op: string, state: string, why: string, lessM: number, note: string, nearby: boolean, loaded: boolean, against: string, over?: Record<string, string>, sums: DistancesSums, speed: FieldSpeed | null }} FieldRow
   */

  /**
   * A handbook's speed at a field, kt in KIAS, e.g. "50\u201360", to do what,
   * "rotate" or "final", with the flaps as setting says, e.g. "flaps T/O".
   * @typedef {{ setting: string, what: string, kt: string }} FieldSpeed
   */

  /**
   * The pilot's own figures of the aircraft: its distances, and crossLimitKt,
   * the most crosswind the pilot wants with it, in knots, 0 for no limit, none
   * of an older SkyDemonConnect, which keeps none.
   * @typedef {DistancesOwn & { crossLimitKt?: number }} OwnFigures
   */

  /**
   * What the page shows of the takeoff and the landing: route, its ID;
   * rows, the fields of FIELD_PLACES, null for one the route hasn't; now,
   * which of them count at this moment, for the Flight page, and next, the
   * first of them, also of an aircraft without figures, null for none; known,
   * what the aircraft's figures are; crossLimitKt as OwnFigures has it, as kept;
   * own, the pilot's own as tapped, until they are kept, null then; named,
   * whether the aircraft has a name to keep them by; and said, why they aren't
   * kept, "" else.
   * @typedef {{ route: string, rows: (FieldRow | null)[], now: number[], next: number | null, known: DistancesKnown, crossLimitKt?: number, own: OwnFigures | null, named: boolean, said: string }} FieldsShown
   */

  /**
   * v, a number of the sim's, to the next whole step, null where it is none
   * or isn't between least and most, which SkyDemonConnect takes.
   * @param {unknown} v
   * @param {number} least
   * @param {number} most
   * @param {number} step
   */
  function stepped(v, least, most, step) {
    if (v === null || v === undefined) {
      return null;
    }
    const n = Number(v);
    return Number.isFinite(n) && n >= least && n <= most
      ? Math.round(n / step) * step + 0
      : null;
  }

  // What noteSurfaces told already.
  /** @type {Set<string>} */
  const surfacesTold = new Set();

  /**
   * Tells the log on the PC, see keepNotes, the sim's numbers of the surfaces
   * of runways, at name, that SURFACES lacks, once each: they count as grass.
   * @param {string} name
   * @param {RunwayEnd[]} runways
   */
  function noteSurfaces(name, runways) {
    const unknown = runways.filter((r) => !SURFACES[r.surface]);
    if (unknown.length > 0) {
      const said = unknown.map((r) => r.name + " has " + r.surface);
      const text = "surface not known at " + name + ": " + said.join(", ");
      if (!surfacesTold.has(text)) {
        surfacesTold.add(text);
        keepNotes([text], false);
      }
    }
  }

  /**
   * runways, see runwayEnds, as SkyDemonConnect takes them.
   * @param {RunwayEnd[]} runways
   * @returns {DistancesEnd[]}
   */
  function distancesEnds(runways) {
    return runways.slice(0, FIELD_ENDS).map((r) => {
      const surface = SURFACES[r.surface] || "";
      return {
        name: r.name,
        course: Math.round(r.course * 10) / 10,
        lengthM: r.lengthM,
        thresholdM: r.thresholdM,
        surface: surface === "dirt" ? "earth" : surface,
        upPercent:
          stepped(r.upPercent, -100, 100, 1) === null ? null : r.upPercent,
        own: false,
      };
    });
  }

  /**
   * What the page warns of where the runway of sums, planned, has a tailwind
   * of FAVOURS_KT or more, and which of runways wind, as SkyDemonConnect takes
   * it, favours: "" else, and for one the pilot picked, who knows. One beyond
   * the handbook has no figure, and says that it is a tailwind already.
   * @param {DistancesSums} sums
   * @param {RunwayEnd[]} runways
   * @param {DistancesField["wind"]} wind
   */
  function againstWind(sums, runways, wind) {
    const [end] = sums.ends;
    if (
      sums.why !== "planned" ||
      !end ||
      !wind ||
      end.headKt === null ||
      end.headKt > -FAVOURS_KT
    ) {
      return "";
    }
    const best = favouredRunway(runways, { dir: wind.deg, kt: wind.kt });
    const { name = "" } = best || {};
    return end.verdict === "none" && name
      ? "The wind favours " + name
      : "Tailwind" + (name && ": the wind favours " + name);
  }

  /**
   * What snow leaves at tempC, wet from 0 °C on, or not known, else dry.
   * @param {number | null} tempC
   * @returns {Fallen}
   */
  function snowed(tempC) {
    return {
      state: tempC !== null && tempC < 0 ? "drysnow" : "wetsnow",
      why: "snow",
    };
  }

  /**
   * What rain and snow leave at tempC, null for not known, the worse of
   * them, null for neither: rain ice below 0 °C, or where it is told to be
   * freezing.
   * @param {boolean} rain
   * @param {boolean} snow
   * @param {number | null} tempC
   * @param {boolean} freezing
   * @returns {Fallen | null}
   */
  function fallenBy(rain, snow, tempC, freezing) {
    if (rain && (freezing || (tempC !== null && tempC < 0))) {
      return { state: "dry", why: "ice" };
    }
    if (snow) {
      return snowed(tempC);
    }
    return rain ? { state: "wet", why: "rain" } : null;
  }

  /**
   * What phenomena, a METAR's, leave at its field, the worst of them, null
   * for nothing: not those in its vicinity, or that come and go. Showers
   * with snow are of that, not of rain.
   * @param {any} phenomena
   * @param {number | null} tempC
   * @returns {Fallen | null}
   */
  function fallenOf(phenomena, tempC) {
    const there = (Array.isArray(phenomena) ? phenomena : []).filter(
      (p) => p && !p.vicinity && !p.tempo,
    );
    const some = (of) => there.some((p) => of.includes(p.phenom));
    const freezing = there.some((p) => RAINS.includes(p.phenom) && p.freezing);
    if (freezing || !some(HAILS)) {
      const snow = some(SNOWS);
      const rain = some(snow ? RAINS.filter((of) => of !== SHOWERS) : RAINS);
      return fallenBy(rain, snow, tempC, freezing);
    }
    return { state: "wetsnow", why: "hail" };
  }

  /**
   * The METAR for a field of a station m metres away, as the page has it
   * by its text alone, see SimWeather.nearest: its temperature and QNH up
   * to its trend and remarks. Not what falls there, as it may not here.
   * @param {NearestMETAR} metar
   * @returns {FieldMetar}
   */
  function stationMetar(metar) {
    const [body] = metarBody(metar.text, metar.ident).split(TREND);
    const temp = / (M?)(\d{2})\/(?:M?\d{2})?(?: |$)/.exec(body);
    const q = / Q(\d{4})(?: |$)/.exec(body);
    const a = / A(\d{4})(?: |$)/.exec(body);
    const altimeter = {
      altimeterQ: q ? Number(q[1]) : 0,
      altimeterA: a ? Number(a[1]) / 100 : 0,
    };
    return {
      ident: metar.ident,
      name: metar.name,
      text: metar.text,
      own: false,
      m: metar.m,
      wind: metarWind(metar),
      blows: metarBlows(metar),
      tempC: temp ? (temp[1] ? -1 : 1) * Number(temp[2]) : null,
      qnh: Number(metarQnh(altimeter, false)) || null,
      inHg: metarQnh(altimeter, true),
      fallen: null,
    };
  }

  /**
   * What the trip of d's route burns, in kg: null where it isn't known.
   * @param {RouteDetails} d
   */
  function tripKg(d) {
    const r = d.route;
    const perUnit =
      r.fuelUnit === "kg" ? 1 : Number((r.profile || {}).fuelKgPerL);
    return d.legs.fuel !== null && !assumedLitres(r) && perUnit > 0
      ? d.legs.fuel * perUnit
      : null;
  }

  /**
   * What the aircraft burns until its route's end by live, the live log, in
   * kg: null where it isn't known.
   * @param {Live | null} live
   */
  function burnKg(live) {
    const there = live && live.at[live.at.length - 1];
    return live && there && there.fuel !== null && live.fob >= there.fuel
      ? fuelIn(live.fob - there.fuel, "kg", live.lbsPerGallon)
      : null;
  }

  /**
   * The way straight to the route's alternate by live, the live log, null
   * unless the aircraft diverts to it, see Tracker.diverts.
   * @param {Live | null} live
   */
  function divertsTo(live) {
    return (live && live.alternate && live.alternate.to) || null;
  }

  /**
   * How far the alternate is by live, the live log, NM, on the way to it, also
   * where the pilot log ends there, see Live: null else.
   * @param {Live | null} live
   */
  function divertedNm(live) {
    const to =
      divertsTo(live) ||
      (live && live.endsAtAlternate && live.at[live.at.length - 1]);
    return to ? to.nm : null;
  }

  /**
   * Whether the aircraft of live, the live log, is on the last leg of route,
   * back to its start, within ARRIVAL_PRESET_NM of it, in flight: see
   * arriving, which never is there, as it can't tell the way out from the
   * way back.
   * @param {ServerRoute} route
   * @param {Live | null} live
   */
  function comingHome(route, live) {
    const start = route.points[0];
    const end = route.points[route.points.length - 1];
    const last = live ? live.at.length - 1 : 0;
    const there = live && last > 0 && live.legIndex === last && live.at[last];
    return (
      !!there &&
      there.nm <= ARRIVAL_PRESET_NM &&
      !onGround() &&
      !!end.aerodrome &&
      distanceM(start.lat, start.lon, end.lat, end.lon) <= AERODROME_MATCH_M
    );
  }

  /**
   * The airport the pilot calls now, for the pilot log, whose point is open
   * by itself then, see calledPoint: of, the route's "start", "end", or
   * "alternate", of which the log has no point: name and info, see
   * facilityInfo, are its, "" of the others.
   * @typedef {{ of: string, name: string, info: string }} Called
   */

  /**
   * Asks SkyDemonConnect for the distances at fields, in FIELD_PLACES'
   * order, for the route of id, and has it keep own first, where given:
   * its answer's status, 0 without one, its sums, null without, and what it
   * said. Never fails.
   * @param {string} id
   * @param {OwnFigures | null} own
   * @param {(DistancesField | null)[]} fields
   * @returns {Promise<{ status: number, answer: DistancesAnswer | null, said: string }>}
   */
  async function askDistances(id, own, fields) {
    /** @type {DistancesAsk} */
    const ask = {
      route: id,
      own: own && { takeoffM: own.takeoffM, landingM: own.landingM },
      from: fields[0],
      to: fields[1],
      alternate: fields[2],
    };
    // Not to an older SkyDemonConnect, which refuses what it doesn't know.
    if (own && own.crossLimitKt !== undefined) {
      ask.crossLimitKt = own.crossLimitKt;
    }
    try {
      const got = await postProven(
        DISTANCES_URL,
        "distances",
        FETCH_MS,
        JSON.stringify(ask),
      );
      const { status, said } = got;
      const answer = got.ok ? answerJson(got, "distances") : null;
      return { status, answer, said };
    } catch (e) {
      console.log("[SkyDemonConnect] distances: " + errorText(e));
      return {
        status: 0,
        answer: null,
        said: "SkyDemonConnect doesn't answer",
      };
    }
  }

  /**
   * The handbook's speed on final that answer has for the field of name, null
   * for none, and for a takeoff. An older SkyDemonConnect tells none.
   * @param {DistancesAnswer} answer
   * @param {typeof FIELD_PLACES[number]} name
   */
  function finalAt(answer, name) {
    return (name !== "from" && answer.finals && answer.finals[name]) || null;
  }

  /**
   * The handbook's speed that answer has for the field of name, for the page:
   * with the flaps its distance is with. null for none.
   * @param {DistancesAnswer} answer
   * @param {typeof FIELD_PLACES[number]} name
   * @returns {FieldSpeed | null}
   */
  function speedAt(answer, name) {
    const takes = name === "from";
    const book = takes
      ? (answer.rotates || []).find((r) => !!r.setting)
      : finalAt(answer, name);
    return book
      ? {
          setting: book.setting,
          what: takes ? "rotate" : "final",
          kt: rangeText(book),
        }
      : null;
  }

  /**
   * Gathers what is known of the route's fields, of the air there and of
   * the aircraft's mass, and asks SkyDemonConnect what the aircraft needs
   * there to take off and to land, again as that changes: for the page, in
   * shown, see fieldsHtml. The start's stays as it was once the aircraft
   * took off, and the others' once it landed, until the next flight, also
   * of the same route, see flightTimes, but where that is over away from its
   * start: as flown then, until the aircraft is there again or off blocks for
   * another flight. The last answer stays while SkyDemonConnect gives none,
   * but not on the Flight page, see now; one that doesn't know the question,
   * as an older one, isn't asked again for the route, and nothing shows.
   */
  class FieldLooks {
    /** @param {Sender} sender */
    constructor(sender) {
      this.sender = sender;
      /** @type {Subject<FieldsShown | null>} */
      this.shown = emptySubject();
      /** @type {Subject<Called | null>} */
      this.called = emptySubject();
      /** @type {ReturnType<typeof setTimeout> | null} */
      this.ownTimer = null;
      this.asks = 0;
      // failedIn is the flight a look failed in, see Sender.lookFailed.
      this.failedIn = -1;
      this.start("", 0);
    }

    /**
     * Starts over, for the route of id in flight, the app's.
     * @param {string} id
     * @param {number} flight
     */
    start(id, flight) {
      /** @type {string} */
      this.id = id;
      this.flight = flight;
      /** @type {RouteDetails | null} */
      this.d = null;
      /** @type {Live | null} */
      this.live = null;
      // facs are the sim's facilities of the route's points, null before,
      // and places its fields.
      /** @type {any[] | null} */
      this.facs = null;
      /** @type {(FieldPlace | null)[]} */
      this.places = [null, null, null];
      this.alternateAsked = false;
      /** @type {LookupTries} */
      this.tries = new LookupTries();
      this.unknown = false;
      // own are the pilot's own figures to keep, null for none, not before
      // ownAt, and ownSaid why the last weren't.
      /** @type {OwnFigures | null} */
      this.own = null;
      /** @type {number} */
      this.ownAt = 0;
      /** @type {string} */
      this.ownSaid = "";
      this.endOwnTimer();
      this.forget();
      this.shown.set(null);
      this.called.set(null);
    }

    /**
     * Forgets what was asked and answered, and what the pilot picked, as
     * for another flight: that was for the one before.
     */
    forget() {
      // What is asked of each field, but for what the pilot picked, and
      // that: see FieldPick. approaches are the runways of the approach last
      // loaded for each, "" for none yet, see plannedAt.
      /** @type {({ field: DistancesField, why: string, note: string, nearby: boolean, loaded: boolean, blows: Blows | null } | null)[]} */
      this.base = [null, null, null];
      // winds are the winds at the aircraft near each, see windNear.
      /** @type {(Wind | null)[]} */
      this.winds = [null, null, null];
      /** @type {FieldPick[]} */
      this.picks = FIELD_PLACES.map(() => ({ pick: "", state: "", lessM: 0 }));
      /** @type {string[]} */
      this.approaches = FIELD_PLACES.map(() => "");
      // flew: the aircraft took off on this flight, see flightTimes, and over:
      // that is over, away from the route's start, see gather.
      this.flew = false;
      this.over = false;
      // asks counts the asks, so that a late answer is dropped, busy is set
      // while one is under way, and again once a tap came meanwhile; askAt
      // is when the next may go out, and key what the last was answered
      // for. lost counts the asks since without an answer.
      this.asks++;
      this.busy = false;
      this.again = false;
      /** @type {number} */
      this.askAt = 0;
      this.key = "";
      /** @type {number} */
      this.lost = 0;
      /** @type {{ rows: (Omit<FieldRow, "sums" | "loaded" | "speed"> | null)[], answer: DistancesAnswer } | null} */
      this.told = null;
    }

    /**
     * The block times that tell where the flight is. Once it is over, a
     * turnaround done, or off blocks again after a long stand with the
     * engines running, those of the next one: the sender's are still the
     * last's then, see Blocks. By them, not by SIM ON GROUND alone, which
     * drops for a moment as the aircraft settles or over a bump.
     * @returns {Pick<BlockTimes, "offBlocks" | "takeoff" | "landing">}
     */
    flightTimes() {
      const s = this.sender;
      const times = s.times.get();
      const { ground, nextOffBlocks } = s.tracker.blocks;
      return (times.takeoff !== null || times.landing !== null) &&
        ((ground && ground.turned) || nextOffBlocks !== null)
        ? { offBlocks: nextOffBlocks, takeoff: null, landing: null }
        : times;
    }

    /** The own figures don't go out by the last tap's timer. */
    endOwnTimer() {
      if (this.ownTimer !== null) {
        clearTimeout(this.ownTimer);
        this.ownTimer = null;
      }
    }

    /**
     * Looks at the route of d, which counts for this flight, null for none,
     * each second of it, with live, the live log, null before the engines
     * run, and the approach loaded in the avionics as the route plugin tells
     * it, "" for none, see approachOf.
     * @param {RouteDetails | null} d
     * @param {Live | null} live
     * @param {string} [approach]
     */
    look(d, live, approach = "") {
      const s = this.sender;
      const id = d ? d.route.id : "";
      if (id !== this.id || s.flight !== this.flight) {
        this.start(id, s.flight);
      }
      this.d = d;
      this.live = live;
      if (!d) {
        this.tell();
        return;
      }
      // The sender's are the newest route's, which is the next one's once
      // the pilot saved that in flight.
      if (s.facs.id === id && s.facs.result) {
        this.facs = s.facs.result.facs;
      }
      // Also for an older SkyDemonConnect, see unknown: their METARs show.
      if (this.facs) {
        this.gather(d, live, this.facs, approachOf(approach));
        this.ask(false);
      }
      this.tell();
    }

    /**
     * Finds the fields of d's route, facs the sim's facilities of its
     * points, and looks up their METARs where it is time.
     * @param {RouteDetails} d
     * @param {any[]} facs
     */
    findPlaces(d, facs) {
      const { points } = d.route;
      this.place(0, facs[0], d.legs.from);
      if (points.length > 1) {
        this.place(1, facs[points.length - 1], destinationOf(d).name);
      }
      const alternate = alternatePoint(d.route);
      if (alternate && !this.alternateAsked && this.tries.due("alternate")) {
        this.alternateAsked = true;
        this.findAlternate(alternate);
      }
      const now = Date.now();
      for (const p of this.places) {
        if (p && now - p.askedAt >= FIELD_METAR_MS) {
          p.askedAt = now;
          this.lookUpMetar(p);
        }
      }
    }

    /**
     * Takes fac, the sim's facility at the place at, null for none, as the
     * field there, if it is an airport.
     * @param {number} at
     * @param {any} fac
     * @param {string} name
     */
    place(at, fac, name) {
      const was = this.places[at];
      if (!fac || !Array.isArray(fac.runways)) {
        this.places[at] = null;
      } else if (!was || was.fac !== fac) {
        const runways = runwayEnds(fac);
        noteSurfaces(name, runways);
        this.places[at] = {
          name,
          fac,
          runways,
          ends: distancesEnds(runways),
          metar: null,
          seenAt: -Infinity,
          askedAt: -Infinity,
        };
      }
    }

    /**
     * Looks up the sim's airport at to, the route's alternate, once a
     * route, but again where the sim didn't answer, see LookupTries.
     * @param {NonNullable<ReturnType<typeof alternatePoint>>} to
     */
    async findAlternate(to) {
      const { id, flight } = this;
      const { fac, how } = await airportAgain(
        this.sender.facLoader,
        to,
        to.code,
        SEARCH_MS,
      );
      if (id !== this.id || flight !== this.flight) {
        return;
      }
      if (fac) {
        this.place(2, fac, to.code || ident(fac));
      } else if (/\banswer\b/.test(how)) {
        this.tries.fail("alternate");
        this.alternateAsked = false;
      }
    }

    /**
     * Looks up the METAR of p, of the station the sim has it from, none
     * farther than NEAREST_METAR_M: one that fails leaves the last, see
     * metarOf.
     * @param {FieldPlace} p
     */
    async lookUpMetar(p) {
      const loader = this.sender.facLoader;
      const metar = await destinationMetar(loader, p.fac);
      if (!metar) {
        return;
      }
      const station = String(metar.icao || "").trim() || ident(p.fac);
      const own = station === ident(p.fac);
      const at = own
        ? null
        : await airportPlace(loader, airportIcao(station), SEARCH_MS);
      const m = at ? distanceM(p.fac.lat, p.fac.lon, at.lat, at.lon) : 0;
      if (m > NEAREST_METAR_M) {
        return;
      }
      const tempC = stepped(metar.temp, -100, 100, 1);
      const text = String(metar.metarString || "");
      const said = { ident: station, name: "", text, m: 0 };
      p.metar = {
        ident: station,
        name: own ? simText(p.fac.name) : at ? at.name : "",
        text,
        own,
        m,
        wind: metarWind(said),
        blows: metarBlows(said),
        tempC,
        qnh: Number(metarQnh(metar, false)) || null,
        inHg: metarQnh(metar, true),
        fallen: own ? fallenOf(metar.phenomena, tempC) : null,
      };
      p.seenAt = Date.now();
    }

    /**
     * The METAR for p, its own, else of the station nearest it of those the
     * app has: null for none.
     * @param {FieldPlace} p
     */
    metarOf(p) {
      if (p.metar && Date.now() - p.seenAt < NEAREST_KEEP_MS) {
        return p.metar;
      }
      const near = this.sender.weather.nearest(p.fac);
      const own = !!near && near.ident === ident(p.fac);
      return near && Object.assign(stationMetar(near), { own });
    }

    /**
     * The one METAR of the page Flight, for the airfield the pilot needs it
     * of, see metarOf: near the start of d's route that until the takeoff,
     * also of the next one's after the landing, then its destination, on a
     * diversion its alternate. Without one for that, without a route, d null,
     * and before a takeoff elsewhere, e.g. at the alternate before the next
     * route, the one of the station nearest the aircraft. null for none. live
     * is the live log.
     * @param {RouteDetails | null} d
     * @param {Live} live
     * @returns {NearestMETAR | null}
     */
    metar(d, live) {
      const { weather, tracker, times } = this.sender;
      const here = weather.nearest(planePosition());
      if (!d || !d.legs || d.legs.legs.length === 0 || d.route.id !== this.id) {
        return here;
      }
      const { takeoff, landing } = times.get();
      const flew =
        takeoff !== null || landing !== null || tracker.blocks.airStart;
      const starts = nearStart(d.route) && (!flew || onGround());
      if (!flew && !starts) {
        return here;
      }
      const at = starts ? 0 : divertedNm(live) !== null ? 2 : 1;
      const p = this.places[at];
      const to = destinationOf(d);
      const other = alternatePoint(d.route);
      const alternate = (other && (other.code || position(other))) || "";
      const { name, code, point } = [
        { name: d.legs.from, code: d.legs.from, point: d.route.points[0] },
        { name: to.name, code: to.code, point: to.at },
        { name: alternate, code: alternate, point: other },
      ][at];
      const m = p ? this.metarOf(p) : point && weather.nearest(point);
      if (!m) {
        return here;
      }
      const own = m.ident === (p ? ident(p.fac) : code);
      const of = own ? "" : p ? p.name : name;
      return { ident: m.ident, name: m.name, text: m.text, m: m.m, of, at };
    }

    /**
     * The runways of the airfield metar, see metar, is of, for the one its
     * wind favours: null where that is another station's, or not on the way
     * in, see near.
     * @param {NearestMETAR | null} metar
     */
    favourable(metar) {
      const at = metar && metar.of === "" ? Number(metar.at) : 0;
      const p = this.places[at];
      return at > 0 && p && this.near().includes(at) ? p.runways : null;
    }

    /**
     * Works out what to ask of each field, by what is known now, but the
     * start once the aircraft took off, and any once it landed after that:
     * d the route's details, live the live log, facs as findPlaces has
     * them, approach the one loaded in the avionics, null for none.
     * @param {RouteDetails} d
     * @param {Live | null} live
     * @param {any[]} facs
     * @param {Approach | null} approach
     */
    gather(d, live, facs, approach) {
      const ground = onGround();
      const { offBlocks, takeoff, landing } = this.flightTimes();
      const flies = takeoff !== null || landing !== null;
      // Flown, and neither at its start again nor off blocks for another
      // flight: all stays as flown.
      const over =
        this.flew && !flies && offBlocks === null && !nearStart(d.route);
      const flew = flies || over;
      if (this.flew && (!flew || (this.over && flies))) {
        this.forget();
      }
      this.flew = flew;
      this.over = over;
      this.findPlaces(d, facs);
      // As planned until off blocks, and the next flight's too.
      const { airStart } = this.sender.tracker.blocks;
      const goes =
        landing === null &&
        (offBlocks !== null || takeoff !== null || airStart);
      const planned = takeoffMass(d.route);
      const mass = totalMass();
      const start = planned || mass;
      const now = goes && mass ? mass : start;
      // Until the takeoff the live log may not know yet what is burned, e.g.
      // while taxiing: the plan does.
      const left = goes ? burnKg(live) : null;
      const isLeft = goes && (left !== null || flew || airStart);
      const burn = isLeft ? left : tripKg(d);
      const [from, to, alternate] = this.places;
      const { runway, arrivalRunway } = d.route.procedures || {};
      if (from && !((flew || !ground) && this.base[0])) {
        this.base[0] = this.ofPlace(
          from,
          "takeoff",
          this.heldKg(0, (ground && now ? now : start || { kg: 0 }).kg),
          runway,
          ground && nearStart(d.route),
        );
      }
      // On a diversion the alternate's is what the aircraft weighs now: the
      // way back to the destination isn't flown, and the fuel counted to the
      // alternate, see Tracker.burnTo, is rather too much, which would have
      // the aircraft land too light.
      const at = now ? now.kg : 0;
      const kg = at - (burn || 0);
      const diverts = goes && divertsTo(live) !== null;
      for (const [i, p, planned] of /** @type {const} */ ([
        [1, to, arrivalRunway],
        [2, alternate, ""],
      ])) {
        if (p && !(flew && (ground || over) && this.base[i])) {
          const held = this.heldKg(i, i === 2 && diverts ? at : kg);
          const loaded = this.plannedAt(i, p, approach);
          const runway = loaded || planned;
          const wind = this.windNear(i, p, ground);
          this.base[i] = this.ofPlace(p, "landing", held, runway, false, wind);
          this.base[i].loaded = loaded !== "";
        }
      }
    }

    /**
     * The runway of p, the field at, that approach, loaded in the avionics,
     * null for none, is to: "" for none, a circling one and one the sim's
     * airport doesn't have. The one just loaded is newer than what the pilot
     * picked, so that goes, but not as the same is loaded again.
     * @param {number} at
     * @param {FieldPlace} p
     * @param {Approach | null} approach
     */
    plannedAt(at, p, approach) {
      const { airport = "", runway = "" } = approach || {};
      if (airport !== ident(p.fac) || !p.ends.some((e) => e.name === runway)) {
        return "";
      }
      const picked = this.picks[at];
      if (this.approaches[at] !== runway) {
        this.approaches[at] = runway;
        picked.lessM = picked.pick === runway ? picked.lessM : 0;
        picked.pick = picked.pick === runway ? runway : "";
      }
      return runway;
    }

    /**
     * The wind at the aircraft for p, the field at, while it flies near it,
     * see NEAR_WIND_M, and once it is on the ground, ground, as it was last:
     * null elsewhere.
     * @param {number} at
     * @param {FieldPlace} p
     * @param {boolean} ground
     */
    windNear(at, p, ground) {
      if (ground) {
        return this.winds[at];
      }
      const read = SimVar.GetSimVarValue;
      const here = planePosition();
      const up = read("PLANE ALTITUDE", "feet") - elevationFt(p.fac);
      const now = simWind(read);
      const near =
        positionKnown() &&
        distanceM(here.lat, here.lon, p.fac.lat, p.fac.lon) <= NEAR_WIND_M &&
        up <= NEAR_WIND_FT &&
        Number.isFinite(now.dir) &&
        Number.isFinite(now.kt);
      const was = this.winds[at];
      const held = was && windsApart(was, now) < NEAR_WIND_KT ? was : now;
      this.winds[at] = near ? held : null;
      return this.winds[at];
    }

    /**
     * What the field at was asked with, while kg is less by less than
     * FIELDS_KG, else kg, whole: so that not every litre burnt is a
     * change, but no kilogram more is left out, nor one too many for its
     * figures kept.
     * @param {number} at
     * @param {number} kg
     */
    heldKg(at, kg) {
      const whole = Math.round(kg);
      const b = this.base[at];
      const row = this.told && this.told.answer[FIELD_PLACES[at]];
      const none = row && row.ends.every((e) => e.verdict === "none");
      return b && !none && whole <= b.field.kg && b.field.kg - whole < FIELDS_KG
        ? b.field.kg
        : whole;
    }

    /**
     * What to ask of p for op with kg, by the sim's air where the aircraft
     * stands there, else by the METAR for it, with planned, the runway of the
     * approach loaded or of SimBrief's plan, if any: rounded, so that not
     * every tenth of a degree is a change, but the mass, see heldKg, to the
     * kilogram, as the planner has it, as a full aircraft is one within its
     * table. Without a METAR its wind is near, see windNear.
     * @param {FieldPlace} p
     * @param {"takeoff" | "landing"} op
     * @param {number} kg
     * @param {string | undefined} planned
     * @param {boolean} there
     * @param {Wind | null} [near]
     */
    ofPlace(p, op, kg, planned, there, near = null) {
      const metar = this.metarOf(p);
      const read = SimVar.GetSimVarValue;
      const simTemp = there ? read("AMBIENT TEMPERATURE", "celsius") : null;
      const simQnh = there ? read("SEA LEVEL PRESSURE", "millibars") : null;
      const tempC = stepped(simTemp, -100, 100, 1);
      const qnh = stepped(simQnh, 800, 1200, 1);
      const fell = there ? Number(read("AMBIENT PRECIP STATE", "mask")) : 0;
      const fallen = there
        ? fallenBy(!!(fell & SIM_RAIN), !!(fell & SIM_SNOW), tempC, false)
        : metar && metar.fallen;
      const wind =
        (metar && metar.wind) ||
        (there ? simWind(read) : metar ? null : near) ||
        null;
      const deg = wind && stepped(wind.dir, 0, 360, 10);
      const kt = wind && stepped(wind.kt, 0, 300, 1);
      const heard = metar || { wind: null, tempC: null, qnh: null };
      /** @type {DistancesField} */
      const field = {
        op,
        kg: stepped(kg, 0, 1e6, 1) || 0,
        elevationFt: stepped(elevationFt(p.fac), -2000, 30000, 1),
        qnh: qnh !== null ? qnh : stepped(heard.qnh, 800, 1200, 1),
        tempC: tempC !== null ? tempC : stepped(heard.tempC, -100, 100, 1),
        wind: deg !== null && kt !== null ? { deg, kt } : null,
        state: fallen ? fallen.state : "dry",
        ends: p.ends,
        pick: "",
        planned: String(planned || "").replace(/^(?=\d(?!\d))/, "0"),
        lessM: 0,
      };
      const of = [
        ...(heard.wind ? ["wind"] : []),
        ...(heard.tempC !== null && tempC === null ? ["temperature"] : []),
        ...(heard.qnh !== null && qnh === null ? ["QNH"] : []),
      ];
      return {
        field,
        why: fallen ? fallen.why : "",
        note: metar && !metar.own ? stationNote(of, metar) : "",
        nearby: !metar && !there && wind !== null,
        loaded: false,
        // As long as the wind is the METAR's, or none is known.
        blows: metar && (metar.wind || !wind) ? metar.blows : null,
      };
    }

    /**
     * Asks SkyDemonConnect, if anything changed since its last answer:
     * at once after a tap, else once askAt is over. While an ask is under
     * way, the newer waits for its end.
     * @param {boolean} atOnce
     */
    ask(atOnce) {
      if (this.busy) {
        this.again = this.again || atOnce;
        return;
      }
      const now = Date.now();
      if (this.unknown || (!atOnce && now < this.askAt)) {
        return;
      }
      const own = now >= this.ownAt ? this.own : null;
      /** @type {(DistancesField | null)[]} */
      const fields = this.base.map((b, i) => {
        const { pick, state, lessM } = this.picks[i];
        if (!b) {
          return null;
        }
        // Ice is a surface to SkyDemonConnect, for which it has no figure,
        // until the pilot says what else lies there.
        const ends =
          b.why === "ice" && !state
            ? b.field.ends.map((e) => Object.assign({}, e, { surface: "ice" }))
            : b.field.ends;
        return Object.assign({}, b.field, {
          pick,
          state: state || b.field.state,
          lessM,
          ends,
        });
      });
      const key = JSON.stringify(fields);
      if (fields.some(Boolean) && (own || key !== this.key)) {
        this.send(fields, key, own);
      }
    }

    /**
     * Sends fields, key their text, with own, the figures to keep, null for
     * none, and takes the answer, see ask. Never fails.
     * @param {(DistancesField | null)[]} fields
     * @param {string} key
     * @param {OwnFigures | null} own
     */
    async send(fields, key, own) {
      const n = ++this.asks;
      this.busy = true;
      this.askAt = Date.now() + FIELDS_ASK_MS;
      const rows = fields.map((f, i) => {
        const p = this.places[i];
        const b = this.base[i];
        const why = this.picks[i].state ? "picked" : b && b.why;
        return f && p && b
          ? {
              name: p.name,
              op: i === 2 ? "alternate" : f.op,
              state: why === "ice" ? "" : f.state,
              why: why || "",
              lessM: f.lessM,
              note: b.note,
              nearby: b.nearby,
              against: "",
            }
          : null;
      });
      const runways = this.places.map((p) => (p ? p.runways : []));
      const { status, answer, said } = await askDistances(this.id, own, fields);
      if (n !== this.asks) {
        return;
      }
      this.busy = false;
      this.lost = answer ? 0 : this.lost + 1;
      const { route } = this.sender;
      if (answer) {
        this.key = key;
        rows.forEach((row, i) => {
          const [f, sums] = [fields[i], answer[FIELD_PLACES[i]]];
          if (row && f && sums) {
            row.against = againstWind(sums, runways[i], f.wind);
          }
        });
        this.told = { rows, answer };
        if (own) {
          this.ownSaid = "";
          this.own = this.own === own ? null : this.own;
        }
      } else if (status === 404) {
        this.unknown = true;
      } else if (own) {
        // Without them at once, and with them later.
        this.ownSaid = said;
        this.ownAt = Date.now() + FIELDS_RETRY_MS;
        this.again = this.again || status !== 0;
      } else if (status === 0) {
        this.askAt = Date.now() + FIELDS_RETRY_MS;
      } else if (status !== 409) {
        // Refused as it is: not asked so again.
        console.log("[SkyDemonConnect] distances: refused: " + said);
        this.key = key;
        this.lost = FIELDS_LOST;
      } else if (!route || route.id !== this.id) {
        // Not known, as SkyDemonConnect was started again since the pilot
        // saved the next route: what it told is old, and no tap would do
        // anything. Else another is the newest by now, and comes with the
        // next answer.
        this.told = null;
        this.askAt = Date.now() + FIELDS_RETRY_MS;
      }
      if (this.again) {
        this.again = false;
        this.ask(true);
      }
      this.tell();
    }

    /**
     * Which fields count now, by their places, see FieldsShown: none of
     * answers too old for it, see FIELDS_LOST, those of near, else the start
     * from off blocks, or as the engine runs, see Sender.ready, to the
     * takeoff.
     */
    now() {
      const { offBlocks, takeoff, landing } = this.flightTimes();
      if (this.lost >= FIELDS_LOST) {
        return [];
      }
      const near = this.near();
      const flew = takeoff !== null || landing !== null;
      const goes = offBlocks !== null || this.sender.ready();
      return near.length === 0 && goes && !flew && onGround() ? [0] : near;
    }

    /**
     * Whose frequencies the pilot needs, see Called, d the route's details:
     * the start's from the engine start to the takeoff, near it, not by SIM
     * ON GROUND alone, see flightTimes, then on a diversion the alternate's,
     * whose row in the pilot log is the one flown to, else the destination's
     * of near, also once down there, until the turnaround, see Landed: the
     * block times' on blocks is also a stop clear of the runway, as to call
     * the Ground. None while the aircraft taxies in, as the page has those of
     * where it is above all then, see TaxiIn.
     * @param {RouteDetails} d
     * @returns {Called | null}
     */
    calling(d) {
      const { takeoff, landing } = this.flightTimes();
      const [, , alternate] = this.places;
      if (alternate && !onGround() && divertedNm(this.live) !== null) {
        const info = facilityInfo(alternate.fac, false, !!d.route.vfr);
        return { of: "alternate", name: alternate.name, info };
      }
      if (this.near().includes(1)) {
        return { of: "end", name: "", info: "" };
      }
      const flew = takeoff !== null || landing !== null;
      const was = this.called.get();
      const start = !!was && was.of === "start";
      if (!flew && !onGround()) {
        return start ? was : null;
      }
      if (this.sender.taxiing.due) {
        return null;
      }
      if (!flew && this.live && nearStart(d.route)) {
        return { of: "start", name: "", info: "" };
      }
      const { ground } = this.sender.tracker.blocks;
      return !start && onGround() && ground && !ground.turned ? was : null;
    }

    /**
     * The fields the aircraft arrives at, by their places: the destination
     * and the alternate, on a diversion that first, and the destination only
     * while it is near as well; none elsewhere.
     */
    near() {
      const { takeoff, landing } = this.flightTimes();
      const { d, live } = this;
      const flew = takeoff !== null || landing !== null;
      const { airStart } = this.sender.tracker.blocks;
      const near =
        !!d &&
        (arriving(d.route) ||
          ((flew || airStart) && comingHome(d.route, live)));
      const nm = divertedNm(live);
      if (nm !== null && nm <= ARRIVAL_PRESET_NM && !onGround()) {
        return near ? [2, 1] : [2];
      }
      return near ? [1, 2] : [];
    }

    /**
     * What a landing on each runway of the destination and of the alternate
     * needs, as told last, for the flight's summary: see findSpot. None of an
     * answer too old, as in now.
     * @returns {LandingNeeds[]}
     */
    landings() {
      return this.needs([1, 2]);
    }

    /**
     * What the takeoff needs on each runway of the start, and the handbook's
     * speeds to rotate at, for the flight's summary: see Leaving.
     * @returns {Leaving}
     */
    leaving() {
      const told = this.lost < FIELDS_LOST ? this.told : null;
      return {
        rotates: (told && told.answer.rotates) || [],
        ends: this.needs([0]),
      };
    }

    /**
     * What is needed on each runway of the fields at places, as told last.
     * @param {number[]} places
     */
    needs(places) {
      /** @type {LandingNeeds[]} */
      const out = [];
      for (const i of this.lost < FIELDS_LOST ? places : []) {
        const p = this.places[i];
        const answer = this.told && this.told.answer;
        const sums = answer && answer[FIELD_PLACES[i]];
        if (p && answer && sums) {
          const airport = ident(p.fac);
          const final = finalAt(answer, FIELD_PLACES[i]);
          sums.ends.forEach((e) =>
            out.push({ airport, end: drawnEnd(e), final }),
          );
        }
      }
      return out;
    }

    /**
     * The ILS the page shows as the aircraft arrives, for avionics that tell of
     * no approach, e.g. TDS's: of a field of near that which a NAV radio is on,
     * active or on standby, of several with the frequency the one of the runway
     * shown, else the one most ahead; else, for an IFR route, that of the
     * runway shown, to tune. null for none, and on the ground.
     * @returns {ApproachShown | null}
     */
    ils() {
      const places = this.d && !onGround() ? this.near() : [];
      const { nav } = this.sender.radios.get() || { nav: [] };
      const track = Number(
        SimVar.GetSimVarValue("GPS GROUND TRUE TRACK", "degrees"),
      );
      const all = places.map((i) => {
        const p = this.places[i];
        const sums = this.told && this.told.answer[FIELD_PLACES[i]];
        const shown = sums && sums.ends[0] ? sums.ends[0].name : "";
        const sides = p ? ilsSides(p.fac.runways) : [];
        return { p, shown, sides };
      });
      for (const { p, shown, sides } of all) {
        const [on] = sides
          .filter((s) => nav.some((has) => has.includes(s.freq)))
          .sort(
            (a, b) =>
              Number(b.name === shown) - Number(a.name === shown) ||
              degreesApart(a.course, track) - degreesApart(b.course, track),
          );
        if (p && on) {
          return ilsShown(on, ident(p.fac));
        }
      }
      const [first] = all;
      const planned =
        first && this.d && !this.d.route.vfr
          ? first.sides.find((s) => s.name === first.shown)
          : null;
      return first && first.p && planned
        ? ilsShown(planned, ident(first.p.fac))
        : null;
    }

    /** Sets what the page shows, where it changed. */
    tell() {
      const { told, d } = this;
      const called = d && this.calling(d);
      if (JSON.stringify(called) !== JSON.stringify(this.called.get())) {
        this.called.set(called);
      }
      /** @type {FieldsShown | null} */
      let shown = null;
      if (told && d && !this.unknown) {
        const { crossLimitKt } = told.answer;
        const limitKt = (this.own || { crossLimitKt }).crossLimitKt || 0;
        const rows = FIELD_PLACES.map((name, i) => {
          const row = told.rows[i];
          const sums = told.answer[name];
          const b = this.base[i];
          const [end] = sums ? sums.ends : [];
          // Not of a runway told before the approach was.
          const loaded =
            !!b && b.loaded && !!end && end.name === b.field.planned;
          const speed = speedAt(told.answer, name);
          const over = this.overAt(i, sums, limitKt);
          return row && sums
            ? Object.assign({ sums, loaded, speed }, over && { over }, row)
            : null;
        });
        const now = this.now();
        const { name, registration } = d.route.aircraft || {};
        shown = {
          route: this.id,
          rows,
          // For an aircraft without figures only the Plan page says so.
          now: now.filter((i) => {
            const row = rows[i];
            return row && row.sums.by !== "";
          }),
          next: now.length > 0 ? now[0] : null,
          known: told.answer.known,
          crossLimitKt,
          own: this.own,
          named: !!(name || registration),
          said: this.ownSaid,
        };
      }
      if (JSON.stringify(shown) !== JSON.stringify(this.shown.get())) {
        this.shown.set(shown);
      }
    }

    /**
     * What the page says of the runways of sums, of the field at, with more
     * crosswind than limitKt, see FieldRow: null for none, or without a limit.
     * @param {number} at
     * @param {DistancesSums | null} sums
     * @param {number} limitKt
     */
    overAt(at, sums, limitKt) {
      const b = this.base[at];
      /** @type {Record<string, string>} */
      const over = {};
      for (const end of (limitKt > 0 && sums && sums.ends) || []) {
        const is = b && b.field.ends.find((e) => e.name === end.name);
        const text = overCross(
          end,
          is ? is.course : null,
          b && b.blows,
          limitKt,
        );
        if (text) {
          over[end.name] = text;
        }
      }
      return Object.keys(over).length > 0 ? over : null;
    }

    /**
     * What the pilot sees picked for each field as they tap, for the window
     * in the browser: its runway, and what lies on it. A step of its length
     * picks the one taken, which is no other one.
     */
    seen() {
      const f = this.shown.get();
      return this.picks.map((p, i) => {
        const row = f && f.rows[i];
        const end = row && row.sums.ends[0];
        return [p.pick || (end ? end.name : ""), p.state];
      });
    }

    /**
     * Whether the page has the tap of, see FIELD_TAP: of a field, or a
     * runway, it shows.
     * @param {string} of
     */
    offers(of) {
      const tap = FIELD_TAP.exec(of);
      const f = this.shown.get();
      if (!tap || !f) {
        return false;
      }
      if (tap[3]) {
        return f.named;
      }
      const row = f.rows[Number(tap[1])];
      const [what, name] = tap[2].split(" ");
      return (
        !!row &&
        row.sums.ends.length > 0 &&
        (what !== "rwy" || row.sums.ends.some((e) => e.name === name))
      );
    }

    /**
     * Does the tap of, see FIELD_TAP, and asks at once: a runway, or what
     * lies on it, picked already is no longer picked, and one of another
     * length starts whole.
     * @param {string} of
     */
    pick(of) {
      const tap = FIELD_TAP.exec(of);
      if (!tap || !this.offers(of)) {
        return;
      }
      if (tap[3]) {
        this.pickOwn(tap[3]);
        return;
      }
      const at = Number(tap[1]);
      const picked = this.picks[at];
      const [what, to] = tap[2].split(" ");
      const shown = /** @type {FieldsShown} */ (this.shown.get());
      const taken = /** @type {FieldRow} */ (shown.rows[at]).sums.ends[0].name;
      if (what === "rwy") {
        picked.lessM = picked.pick === to || to !== taken ? 0 : picked.lessM;
        picked.pick = picked.pick === to ? "" : to;
      } else if (what === "is") {
        const state = /** @type {DistancesState} */ (to);
        picked.state = picked.state === state ? "" : state;
      } else {
        picked.lessM = Math.max(
          0,
          Math.min(picked.lessM + Number(to), this.mostLess(at, taken)),
        );
        // Of this runway, also once the wind favours another.
        picked.pick = picked.lessM > 0 ? taken : picked.pick;
      }
      this.ask(true);
    }

    /**
     * How much of the runway name of the field at can be left out, in steps
     * of LESS_STEP_M, so that RUNWAY_MIN_M are left.
     * @param {number} at
     * @param {string} name
     */
    mostLess(at, name) {
      const b = this.base[at];
      const end = b && b.field.ends.find((e) => e.name === name);
      if (!b || !end) {
        return 0;
      }
      const m = end.lengthM - (b.field.op === "landing" ? end.thresholdM : 0);
      return Math.floor((m - RUNWAY_MIN_M) / LESS_STEP_M) * LESS_STEP_M;
    }

    /**
     * Changes the pilot's own figures by what, "book", "anycross" or e.g.
     * "takeoff 10", kept OWN_AFTER_MS after the last tap: the one tapped alone,
     * from the handbook's on where there is one.
     * @param {string} what
     */
    pickOwn(what) {
      const shown = /** @type {FieldsShown} */ (this.shown.get());
      const { known } = shown;
      const [op, by] = what.split(" ");
      const own = ownNow(shown);
      if (op === "book") {
        this.own = Object.assign(own, { takeoffM: 0, landingM: 0 });
      } else if (op === "anycross") {
        this.own = Object.assign(own, { crossLimitKt: 0 });
      } else if (op === "cross") {
        const kt = (own.crossLimitKt || CROSS_START_KT) + Number(by);
        own.crossLimitKt = Math.max(CROSS_MIN_KT, Math.min(kt, CROSS_MAX_KT));
        this.own = own;
      } else {
        const of = op === "takeoff" ? "takeoffM" : "landingM";
        own[of] = Math.max(
          OWN_MIN_M,
          Math.min(ownFrom(own, known, of) + Number(by), OWN_MAX_M),
        );
        this.own = own;
      }
      this.ownSaid = "";
      this.ownAt = Date.now() + OWN_AFTER_MS;
      this.endOwnTimer();
      this.ownTimer = setTimeout(() => {
        this.ownTimer = null;
        this.ask(true);
      }, OWN_AFTER_MS);
      this.tell();
    }
  }

  /**
   * What is told of metar, another station's, of which of was taken, e.g.
   * "Wind and QNH of METAR EDDK, 6 NM", "" for nothing.
   * @param {string[]} of
   * @param {FieldMetar} metar
   */
  function stationNote(of, metar) {
    if (of.length === 0) {
      return "";
    }
    const last = of[of.length - 1];
    const text =
      of.length > 1 ? of.slice(0, -1).join(", ") + " and " + last : last;
    const nm = Math.max(1, Math.round(metar.m / METERS_PER_NM));
    return (
      text.charAt(0).toUpperCase() +
      text.slice(1) +
      " of METAR " +
      metar.ident +
      (metar.m > 0 ? ", " + nm + " NM" : "")
    );
  }

  /** How far the winds a and b are apart, in knots. */
  function windsApart(/** @type {Wind} */ a, /** @type {Wind} */ b) {
    const turn = (degreesApart(a.dir, b.dir) * Math.PI) / 180;
    return Math.hypot(a.kt - b.kt * Math.cos(turn), b.kt * Math.sin(turn));
  }

  /**
   * The pilot's own figures as f shows them: as tapped, else as kept.
   * @param {FieldsShown} f
   * @returns {OwnFigures}
   */
  function ownNow({ own, known, crossLimitKt }) {
    return Object.assign(
      {},
      own || known.own,
      !own && crossLimitKt !== undefined && { crossLimitKt },
    );
  }

  /**
   * The figure of own a tap goes on from: the pilot's, else the handbook's,
   * else OWN_START_M.
   * @param {DistancesOwn} own
   * @param {DistancesKnown} known
   * @param {"takeoffM" | "landingM"} of
   */
  function ownFrom(own, known, of) {
    return own[of] || known.book[of] || OWN_START_M;
  }

  // The attribute of what a tap on a field picks, see FIELD_TAP, and of the
  // row it opens, by its place.
  const FIELD_ATTR = "data-field";
  const FIELD_ROW_ATTR = "data-row";
  // The attribute of a part of a runway, how wide it is, in percent:
  // SkyDemonConnectView sets it by script, as the window in the browser
  // takes no style in HTML.
  const WIDTH_ATTR = "data-w";

  // What may lie on a runway, by its state, and why, see FieldRow.
  const STATE_NAMES = /** @type {const} */ ([
    ["dry", "Dry"],
    ["wet", "Wet"],
    ["water", "Water or slush"],
    ["wetsnow", "Wet snow"],
    ["drysnow", "Dry snow"],
  ]);
  /** @type {Record<string, string>} */
  const STATE_WHYS = {
    rain: ", as it rains there",
    snow: ", as it snows there",
    hail: ", as it hails there",
    ice: ": ice, as rain freezes there",
    picked: ", your pick",
  };

  // What the card says last, wherever it stands.
  const FIELDS_GUIDE = "A guide: your handbook and the AIP decide.";

  /** m metres, on one line, e.g. "1,400 m". */
  function metresText(m) {
    return thousands(m) + NBSP + "m";
  }

  /**
   * What is needed on end, in metres, without the unit: where the temperature
   * isn't known, from a cooler day's to a hot one's, with to between them.
   * @param {Pick<DistancesEndSums, "needM" | "coolM">} end
   * @param {string} [to]
   */
  function neededText({ needM, coolM }, to = "\u2013") {
    return (coolM ? thousands(coolM) + to : "") + thousands(needM);
  }

  /**
   * text of SkyDemonConnect's as HTML, with no break between a number and
   * the sign of its unit, which keepTogether leaves.
   * @param {string} text
   */
  function sumsHtml(text) {
    return escapeHtml(text)
      .replace(/(\d) (?=[°%]|m\b|hPa)/g, "$1" + NBSP)
      .replace(/% (?=up|down)/g, "%" + NBSP);
  }

  /**
   * Whether surface is snow or ice, as which any counts where rain freezes,
   * see FieldLooks.ask: nothing says what lies below it.
   */
  function frozenGround(/** @type {string} */ surface) {
    return surface === "snow" || surface === "ice";
  }

  /** Whether surface is a known one, neither paved nor frozen, e.g. grass. */
  function softGround(/** @type {string} */ surface) {
    return !(
      ["", "asphalt", "concrete", "paved"].includes(surface) ||
      frozenGround(surface)
    );
  }

  /**
   * The runway end where the engine doesn't draw, see runwayOf, as the
   * aircraft takes it, from the left, lands whether to land, as HTML: over it
   * what is needed, on the ground and in the air, and, paler, what is advised
   * beyond that. Where that is more than there is, the runway is shorter than
   * the row, and what lies past its end in the colours of a warning.
   * @param {DistancesEndSums} end
   * @param {boolean} lands
   */
  function runwayHtml(end, lands) {
    const there = end.availableM;
    const needs = end.verdict === "none" ? 0 : end.needM;
    const all = Math.max(there, needs && end.advisedM, needs, 1);
    const width = (m) =>
      " " + WIDTH_ATTR + '="' + ((100 * m) / all).toFixed(2) + '"';
    const roll = ["", Math.min(end.rollM, needs)];
    const air = [end.rollM > 0 ? "sdc-air" : "", needs - Number(roll[1])];
    /** @type {[string, number][]} */
    const parts = /** @type {any} */ (
      (lands ? [air, roll] : [roll, air]).concat([
        ["sdc-spare", Math.max(end.advisedM, needs) - needs],
      ])
    );
    let from = 0;
    let on = "";
    for (const [cls, m] of needs ? parts : []) {
      const over = Math.max(0, from + m - Math.max(there, from));
      for (const [part, past] of [
        [m - over, ""],
        [over, cls === "sdc-spare" ? "sdc-past" : "sdc-past sdc-need"],
      ]) {
        if (Number(part) > 0) {
          const classes = [cls, past].filter(Boolean).join(" ");
          on +=
            "<div" +
            (classes ? ' class="' + classes + '"' : "") +
            width(part) +
            "></div>";
        }
      }
      from += m;
    }
    const soft = softGround(end.surface)
      ? " sdc-soft"
      : end.surface === ""
        ? " sdc-unknown"
        : "";
    return (
      '<div class="sdc-rwy"><div class="sdc-strip' +
      soft +
      '"' +
      width(there) +
      "><div></div></div>" +
      (on && '<div class="sdc-needs">' + on + "</div>") +
      '<div class="sdc-edge"' +
      width(there) +
      '></div><div class="sdc-number">' +
      escapeHtml(end.name) +
      "</div></div>"
    );
  }

  /** How much is left of the runway end, in words, as its verdict is. */
  function leftWords(/** @type {DistancesEndSums} */ end) {
    const left = metresText(end.leftM) + " left";
    return (
      {
        none: "No figure",
        short: metresText(-end.leftM) + " too short",
        tight: "Tight, " + left,
      }[end.verdict] || left
    );
  }

  /**
   * How much is left of the runway end, as HTML, after the mark of its
   * verdict, and in its colour where it is short or tight.
   * @param {DistancesEndSums} end
   */
  function leftHtml(end) {
    const [cls, mark] = {
      none: [" sdc-dim", ""],
      short: [" sdc-alert sdc-low", "bad"],
      tight: [" sdc-alert sdc-warn", "warn"],
    }[end.verdict] || [" sdc-fine", "ok"];
    return (
      '<div class="sdc-item sdc-rest' +
      cls +
      '">' +
      markHtml(mark) +
      leftWords(end) +
      "</div>"
    );
  }

  /**
   * The line below the runway end, as HTML: what is needed of what is
   * there, less lessM, and the wind along it, or why there is no figure for
   * it: for the aircraft at all, the card says once, see fieldsHtml. room is
   * null where the engine draws nothing.
   * @param {DistancesEndSums} end
   * @param {number} lessM
   * @param {Room | null} room
   */
  function needsHtml(end, lessM, room) {
    const there =
      metresText(end.availableM) +
      (lessM > 0
        ? ", " + metresText(lessM) + NBSP + "left" + NBSP + "out"
        : "");
    const figure = end.verdict !== "none";
    return (
      '<div class="sdc-sum' +
      (end.coolM ? " sdc-range" : "") +
      '"><div class="sdc-grow sdc-dim">' +
      (figure
        ? 'Needs <span class="sdc-value">' +
          neededText(end) +
          "</span> of" +
          NBSP +
          there
        : there + " there") +
      "</div>" +
      windOnHtml(end, room) +
      "</div>" +
      (figure ? "" : hintHtml(sumsHtml(end.reason)))
    );
  }

  /** speed as HTML, e.g. "Flaps T/O \u00b7 rotate 59 KIAS", "" for null. */
  function speedHtml(/** @type {FieldSpeed | null} */ speed) {
    return speed
      ? '<div class="sdc-speed sdc-dim">' +
          escapeHtml(speed.setting.replace(/^./, (c) => c.toUpperCase())) +
          " \u00b7 " +
          speed.what +
          NBSP +
          '<span class="sdc-value">' +
          escapeHtml(speed.kt) +
          "</span>" +
          NBSP +
          "KIAS</div>"
      : "";
  }

  /** html as a hint, "" for none. */
  function hintHtml(/** @type {string} */ html) {
    return html && '<div class="sdc-hint">' + html + "</div>";
  }

  /**
   * A button that does of, see FIELD_TAP, as HTML.
   * @param {string} of
   * @param {string} html
   * @param {boolean} [picked]
   */
  function fieldButton(of, html, picked) {
    return (
      '<div class="sdc-button sdc-route' +
      (picked ? " sdc-picked" : "") +
      '" ' +
      FIELD_ATTR +
      '="' +
      escapeHtml(of) +
      '">' +
      html +
      "</div>"
    );
  }

  /**
   * Buttons below what they are for, as HTML.
   * @param {string} label
   * @param {string} buttons
   */
  function pickHtml(label, buttons) {
    return (
      '<div class="sdc-pick"><div class="sdc-label">' +
      label +
      '</div><div class="sdc-buttons">' +
      buttons +
      "</div></div>"
    );
  }

  /**
   * Why the runway of row is the one taken, for the label of its picks.
   * @param {FieldRow} row
   */
  function runwayWhy({ sums, loaded }) {
    const { name } = sums.ends[0];
    switch (sums.why) {
      case "picked":
        return ", your pick";
      case "planned":
        return loaded ? ", of the approach loaded" : ", as SimBrief plans it";
      case "wind":
        return ", the wind favours " + escapeHtml(name);
      case "longest":
        return ", the longest";
      case "ahead":
        return ", more of the wind from ahead";
      default:
        return "";
    }
  }

  // The arrow of the wind on a runway, in the EFB's px.
  const BLOWS_PX = 30;

  /**
   * The wind along end in words, "" where it isn't known, without what is
   * 0 kt: e.g. "7 kt head · 10 left", the first with its unit.
   * @param {DistancesEndSums} end
   */
  function windWords({ headKt, crossKt }) {
    if (headKt === null || crossKt === null) {
      return "";
    }
    const [head, cross] = [headKt, crossKt].map(Math.round);
    const said = [
      { kt: head, more: "head", less: "tail" },
      { kt: cross, more: "right", less: "left" },
    ]
      .filter((p) => p.kt !== 0)
      .map(
        (p, i) =>
          Math.abs(p.kt) +
          (i === 0 ? " kt " : " ") +
          (p.kt > 0 ? p.more : p.less),
      );
    return said.length > 0 ? said.join(" · ") : "no wind";
  }

  /**
   * The wind on end, as HTML, "" where it isn't known: an arrow the way it
   * blows over the runway as that is drawn, from the left, unless room is
   * null, as the engine draws none, and windWords.
   * @param {DistancesEndSums} end
   * @param {Room | null} room
   */
  function windOnHtml(end, room) {
    const words = windWords(end);
    if (!words) {
      return "";
    }
    const [head, cross] = [Number(end.headKt), Number(end.crossKt)];
    const kt = Math.sqrt(head * head + cross * cross);
    let arrow = "";
    if (room && kt >= 0.5) {
      // From the left of the drawing the aircraft goes to its right, so that
      // what comes from its left comes from above.
      const [dx, dy] = [-head / kt, -cross / kt];
      const mid = BLOWS_PX / 2;
      const at = (/** @type {number} */ on, /** @type {number} */ off) => [
        mid + on * dx - off * dy,
        mid + on * dy + off * dx,
      ];
      const ends = { "stroke-linecap": "round" };
      arrow =
        '<svg class="sdc-blows" viewBox="0 0 ' +
        BLOWS_PX +
        " " +
        BLOWS_PX +
        '">' +
        marksHtml([
          lineMark([at(-12, 0), at(12, 0)], DRAW.white, 3, ends),
          lineMark([at(4, -7), at(12, 0), at(4, 7)], DRAW.white, 3, ends),
        ]) +
        "</svg>";
    }
    return (
      '<div class="sdc-blow">' +
      arrow +
      keepTogether(escapeHtml(words)) +
      "</div>"
    );
  }

  /**
   * What a tap on row, the field at, opens, as HTML: its runways, what may
   * lie on them, less of one, and how the figure comes about.
   * @param {FieldRow} row
   * @param {number} at
   */
  function fieldMoreHtml(row, at) {
    const { sums } = row;
    const [end] = sums.ends;
    // In the order of their numbers, so that a pick moves none.
    const ends = sums.ends.slice().sort((a, b) => (a.name < b.name ? -1 : 1));
    const step = (s) =>
      "<tr><td>" +
      sumsHtml(s.text) +
      "</td><td>" +
      (s.total || s.m === 0 ? "" : s.m < 0 ? "\u2212" : "+") +
      metresText(Math.abs(s.m)) +
      "</td></tr>";
    return (
      pickHtml(
        "Runway" + runwayWhy(row),
        ends
          .map((e) =>
            fieldButton(
              at + " rwy " + e.name,
              '<span class="sdc-name">' +
                escapeHtml(e.name) +
                "</span> " +
                (row.over && row.over[e.name]
                  ? '<span class="sdc-warn">' +
                    keepTogether(escapeHtml(windWords(e))) +
                    "</span>"
                  : keepTogether(escapeHtml(windWords(e)))) +
                hintHtml(
                  metresText(
                    e.lengthM - (row.op === "takeoff" ? 0 : e.thresholdM),
                  ) + (e.surface ? " " + escapeHtml(e.surface) : ""),
                ),
              e.name === end.name,
            ),
          )
          .join(""),
      ) +
      hintHtml("Slope: " + sumsHtml(end.slope || "not known, none counted")) +
      pickHtml(
        "On it" + (STATE_WHYS[row.why] || ""),
        STATE_NAMES.map(([state, name]) =>
          fieldButton(at + " is " + state, name, state === row.state),
        ).join(""),
      ) +
      pickHtml(
        row.op === "takeoff"
          ? "From an intersection, or for less of it"
          : "Its length, for less of it",
        fieldButton(at + " less 50", "\u2212" + NBSP + metresText(50)) +
          '<div class="sdc-here">' +
          metresText(end.availableM) +
          "</div>" +
          fieldButton(at + " less -50", "+" + NBSP + metresText(50)),
      ) +
      (end.steps && end.steps.length > 0
        ? '<table class="sdc-table sdc-made">' +
          end.steps.map(step).join("") +
          "</table>"
        : "") +
      hintHtml(
        [
          end.verdict !== "none" && end.rollM === 0
            ? "How much of it is on the ground isn't known"
            : "",
          row.note,
          sums.source,
          sums.by,
        ]
          .filter(Boolean)
          .map((text) => sumsHtml(sentence(text)))
          .join(" "),
      )
    );
  }

  /**
   * A field, row, at its place at, as HTML: a line with what is left, with the
   * runway's slope where it is known and there is room, see STYLE, the runway
   * drawn, and what is needed of it, all of it to tap for fieldMoreHtml, open
   * whether that shows; brief, that line alone, until opened, and inFlight,
   * below the drawing the wind and the handbook's speed alone until then. room
   * is that of the drawing, null where the engine draws none, and metar what is
   * below the line, as HTML, "" for nothing.
   * @param {FieldRow} row
   * @param {number} at
   * @param {boolean} open
   * @param {Room | null} room
   * @param {boolean} brief
   * @param {boolean} inFlight
   * @param {string} metar
   */
  function fieldHtml(row, at, open, room, brief, inFlight, metar) {
    const { sums } = row;
    const end = sums.ends[0];
    const lands = row.op !== "takeoff";
    const short = brief && !open;
    const line =
      '<div class="sdc-grow"><span class="sdc-to">' +
      escapeHtml(row.name) +
      '</span> <span class="sdc-dim">' +
      escapeHtml(row.op) +
      (end && !short ? ", " + sumsHtml(end.ground) : "") +
      (end && !short && end.slope
        ? '<span class="sdc-slope">, ' + sumsHtml(end.slope) + "</span>"
        : "") +
      "</span></div>";
    if (!end) {
      return (
        '<div class="sdc-field"><div class="sdc-fold">' +
        line +
        "</div>" +
        hintHtml(sumsHtml(sums.reason)) +
        metar +
        "</div>"
      );
    }
    const nearby = row.nearby ? ["wind as in flight near it"] : [];
    const assumed = nearby
      .concat((!inFlight || open ? sums.assumed : null) || [])
      .join("; ");
    const wind = windOnHtml(end, room);
    const speed = inFlight || open ? speedHtml(row.speed) : "";
    return (
      '<div class="sdc-field"><div ' +
      FIELD_ROW_ATTR +
      '="' +
      at +
      '"><div class="sdc-fold' +
      (open ? " open" : short ? " sdc-brief" : "") +
      '">' +
      line +
      leftHtml(end) +
      '<div class="sdc-chevron"></div></div>' +
      (short
        ? ""
        : (room
            ? drawingHtml(runwayOf(end, lands, room))
            : runwayHtml(end, lands)) +
          (inFlight && !open && end.verdict !== "none"
            ? wind + speed &&
              '<div class="sdc-sum sdc-both">' + wind + speed + "</div>"
            : needsHtml(end, row.lessM, room) + speed) +
          (row.against ? alertHtml("sdc-warn", escapeHtml(row.against)) : "") +
          (row.over && row.over[end.name]
            ? alertHtml(
                "sdc-warn",
                keepTogether(escapeHtml(capital(row.over[end.name]))),
              )
            : "") +
          hintHtml(assumed && sumsHtml(sentence(assumed)))) +
      "</div>" +
      metar +
      (open ? (room ? runwayKeyHtml(end) : "") + fieldMoreHtml(row, at) : "") +
      "</div>"
    );
  }

  /**
   * metar, see FieldLooks.metar, below what is needed at its field, as HTML,
   * which has its name: of its own station without that, of another by its
   * code and how far it is alone, so that it fits a line, and without the
   * runway its wind favours, as the one drawn is.
   * @param {NearestMETAR} metar
   */
  function fieldMetarHtml(metar) {
    const { kind } = metarHead(metar);
    const nm = aheadText(metar.m / METERS_PER_NM);
    const of = metar.of ? " " + metar.ident + ", " + nm + " NM" : "";
    return (
      '<div class="sdc-metar"><span class="sdc-label">' +
      keepTogether(escapeHtml(kind + of)) +
      "</span> " +
      metarTextHtml(metar) +
      "</div>" +
      metarWarnsHtml(metar)
    );
  }

  /**
   * The fields of f at places, as HTML, the one of open opened, null for
   * none, then why there are no figures for the aircraft, and that they are a
   * guide: whose they are an opened one says, see fieldMoreHtml. room is that
   * of the drawings, see fieldHtml; inFlight, for the page Flight: each but the
   * first in a line, e.g. the alternate on the way to the destination, and no
   * more than the pilot needs there; metar, the METAR of one of them, see
   * fieldMetarHtml, null for none.
   * @param {FieldsShown} f
   * @param {number[]} places
   * @param {number | null} open
   * @param {Room | null} room
   * @param {boolean} [inFlight]
   * @param {NearestMETAR | null} [metar]
   */
  function fieldsHtml(f, places, open, room, inFlight = false, metar = null) {
    const rows = places.filter((at) => f.rows[at]);
    const of = rows.map((at) => /** @type {FieldRow} */ (f.rows[at]));
    const figures = of.some((row) => row.sums.by);
    // Of a field without a runway, its row says so.
    const why = of.map((row) => (row.sums.ends[0] ? row.sums.reason : ""));
    const said = Array.from(new Set(why)).filter(Boolean);
    return of.length === 0
      ? ""
      : of
          .map((row, i) =>
            fieldHtml(
              row,
              rows[i],
              rows[i] === open,
              room,
              inFlight && i > 0,
              inFlight,
              metar && metar.at === rows[i] ? fieldMetarHtml(metar) : "",
            ),
          )
          .join("") +
          hintHtml(
            said
              .map((text) => sumsHtml(sentence(text)))
              .concat(figures && !inFlight ? [FIELDS_GUIDE] : [])
              .join(" "),
          );
  }

  /**
   * What the line of the pilot's own figures opens, as HTML: each distance
   * with its steps, and the handbook's again, then the most crosswind the pilot
   * wants; "" for an aircraft without a name, which they are kept by.
   * @param {FieldsShown} f
   */
  function ownHtml(f) {
    if (!f.named) {
      return "";
    }
    const { known } = f;
    const own = ownNow(f);
    const limitKt = own.crossLimitKt;
    const figure = (label, op, of) =>
      pickHtml(
        label,
        fieldButton("own " + op + " -100", "\u2212" + NBSP + "100") +
          fieldButton("own " + op + " -10", "\u2212" + NBSP + "10") +
          '<div class="sdc-here' +
          (own[of] ? "" : " sdc-dim") +
          '">' +
          (own[of] || known.book[of]
            ? metresText(ownFrom(own, known, of))
            : "none") +
          "</div>" +
          fieldButton("own " + op + " 10", "+" + NBSP + "10") +
          fieldButton("own " + op + " 100", "+" + NBSP + "100"),
      );
    return (
      figure("Takeoff over 50 ft", "takeoff", "takeoffM") +
      figure("Landing from 50 ft", "landing", "landingM") +
      hintHtml(
        "At " +
          (known.maxKg > 0
            ? thousands(known.maxKg) + NBSP + "kg"
            : "its maximum weight") +
          sumsHtml(", sea level, 15 °C, no wind, paved, dry and level."),
      ) +
      (own.takeoffM || own.landingM
        ? '<div class="sdc-buttons sdc-book">' +
          fieldButton(
            "own book",
            known.by ? "Use the handbook" : "Use none of your own",
          ) +
          "</div>"
        : "") +
      (limitKt === undefined
        ? ""
        : pickHtml(
            "Most crosswind, gusts too",
            [-5, -1]
              .map((by) => crossButton(by))
              .concat(
                '<div class="sdc-here' +
                  (limitKt ? "" : " sdc-dim") +
                  '">' +
                  (limitKt ? limitKt + NBSP + "kt" : "no limit") +
                  "</div>",
                crossButton(1),
                crossButton(5),
                limitKt ? fieldButton("own anycross", "No limit") : "",
              )
              .join(""),
          )) +
      (f.said ? alertHtml("sdc-warn", escapeHtml(sentence(f.said))) : "")
    );
  }

  /** The button for by more, or less, of the most crosswind the pilot wants. */
  function crossButton(/** @type {number} */ by) {
    return fieldButton(
      "own cross " + by,
      (by < 0 ? "\u2212" : "+") + NBSP + Math.abs(by),
    );
  }
