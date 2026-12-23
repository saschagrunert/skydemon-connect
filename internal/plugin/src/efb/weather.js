  // ---- The sim's METARs, for GDL90 ---------------------------------------

  // A station's code, as SkyDemonConnect takes it, see fisb.NewMETAR: 4
  // letters and digits, with a letter.
  const STATION = /^(?=[0-9]*[A-Z])[A-Z0-9]{4}$/;

  /**
   * Hands SkyDemonConnect the sim's METARs while it wants them, as its
   * answers tell, see tick, which it sends on with GDL90 as FIS-B: of the
   * route's aerodromes, of its alternate's, and of up to WEATHER_NEAR
   * stations, looked up at the airports nearest the aircraft within
   * WEATHER_NEAR_M, see lookUpNear, each by the station its METAR names,
   * with where its airport lies, see place, MAX_METARS at most, with the
   * sim's flight they are of; every WEATHER_MS, and as the route or the
   * flight changes, WEATHER_RETRY_MS later again where they didn't go, also
   * as they came too soon after the last, WEATHER_MS later where
   * SkyDemonConnect took too many in the last hour, TOO_MANY_METARS.
   * Keeps those it placed for the page's line of the nearest METAR, see
   * nearest, and looks up those of the airports nearest the aircraft
   * itself every NEAREST_METAR_MS for it, also while SkyDemonConnect
   * wants none, see gather. loader is the sim's facility loader, made
   * later. Never fails.
   * @param {() => FacilityLoader} loader
   */
  class SimWeather {
    constructor(loader) {
      this.loader = loader;
      // key is what the METARs were last handed over for, of the set, the
      // flights and the route, its alternates and airports, which come
      // once SkyDemonConnect has the sim's airports, at, null for none,
      // also once they didn't go;
      // running the hand-over running, null without; retryAt when one
      // may run again after one that failed, 0 for at once.
      /** @type {string | null} */
      this.key = null;
      this.at = 0;
      this.retryAt = 0;
      /** @type {Promise<void> | null} */
      this.running = null;
      // flight is the app's flight the positions below are of; hard and
      // towers the searches, see nearby, the second only while extended,
      // as nearClasses set the first's extended filter, which it needs;
      // found the airports of either, by icaoKey, each with where it
      // lies, null until looked up; places where the airports of
      // stations lie, by their codes, as found, see place. The SDK has no
      // way to end a search session, each kept for good: one goes on
      // across flights, a new one only where a search failed.
      /** @type {number | null} */
      this.flight = null;
      this.hard = newSearch("hard runways", (session) => {
        this.extended = nearClasses(session);
      });
      this.towers = newSearch("towers", towersOnly);
      this.extended = false;
      /** @type {Map<string, NearAirport>} */
      this.found = new Map();
      /** @type {Map<string, AirportPlace>} */
      this.places = new Map();
      // kept are the METARs looked up in this flight that were placed,
      // for the page's line of the nearest, see keep, keptAt when they
      // were last looked up, 0 for never, also by a lookup that found
      // none, or failed.
      /** @type {KeptMETAR[]} */
      this.kept = [];
      this.keptAt = 0;
      // noneAt is when the notes of a hand-over without METARs last went,
      // see tellNone, 0 for never, and noneOf the set and the sim's
      // flight they went for; nearNoted the notes of gatherNear logged
      // last, but for the count found, see FOUND_COUNT.
      this.noneAt = 0;
      this.noneOf = "";
      this.nearNoted = "";
    }

    /**
     * Starts flight, the app's, where it is another: where the airports
     * lie is looked up anew in each, and the METARs kept are dropped.
     * @param {number} flight
     */
    forFlight(flight) {
      if (flight === this.flight) {
        return;
      }
      this.flight = flight;
      for (const a of this.found.values()) {
        a.at = null;
      }
      this.places.clear();
      this.kept = [];
      this.keptAt = 0;
    }

    /**
     * Hands over the METARs, with an answer of SkyDemonConnect's whose
     * set, see countOf, says whether it wants them, 0 for not, and
     * changes as it dropped those it kept, of route, null for none, in the
     * app's flight, and simFlight, the sim's, as the answer tells it,
     * null for none: unless they went for the same within WEATHER_MS,
     * while a hand-over runs, or before retryAt, which an answer that
     * doesn't want them ends. Returns that hand-over, null for none.
     * @param {number} set
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {number | null} simFlight
     */
    tick(set, route, flight, simFlight) {
      if (set === 0 || simFlight === null) {
        this.key = null;
        this.retryAt = 0;
        return null;
      }
      const key = JSON.stringify([
        set,
        flight,
        simFlight,
        route ? route.id : "",
        (route && route.alternates) || [],
        (route && route.airports) || [],
      ]);
      if (
        this.running ||
        Date.now() < this.retryAt ||
        (key === this.key && Date.now() - this.at < WEATHER_MS)
      ) {
        return null;
      }
      this.forFlight(flight);
      this.key = key;
      this.at = Date.now();
      const done = () => {
        this.running = null;
      };
      this.running = this.handOver(route, flight, simFlight, set).then(
        done,
        done,
      );
      return this.running;
    }

    /**
     * Looks up the METARs of route and nearby, keeps them for the app's
     * flight, see keep, and posts them, of simFlight: where that fails, also where it found none, e.g. as the
     * sim's weather isn't loaded yet, or the answer isn't
     * SkyDemonConnect's, they go again after retryAt. How the lookups
     * went, see roundNotes, goes with them, for SkyDemonConnect's log,
     * which tells it as it changes, also without METARs, see tellNone.
     * @param {ServerRoute | null} route
     * @param {number} flight
     * @param {number} simFlight
     * @param {number} set The weather set at the start of the lookup,
     * so a late answer cannot enter another session's flight of the same
     * number.
     */
    async handOver(route, flight, simFlight, set) {
      let tooMany = false;
      try {
        const { metars, notes } = await this.collect(route);
        this.keep(metars, flight);
        if (metars.length === 0) {
          this.key = null;
          this.retryAt = Date.now() + WEATHER_RETRY_MS;
          console.log("[SkyDemonConnect] weather: no METAR of the sim's");
          await this.tellNone(set, simFlight, notes);
          return;
        }
        const asked = await postMETARs(set, simFlight, metars, notes);
        // The sim reconnected during the lookup. The next poll has
        // the new weather set, so it can start a fresh lookup at once.
        if (asked.status === 409) {
          this.key = null;
          this.retryAt = 0;
          return;
        }
        tooMany = asked.status === 429 && asked.said === TOO_MANY_METARS;
        if (!asked.ok) {
          throw new Error("HTTP " + asked.status + " " + asked.said);
        }
        console.log(
          "[SkyDemonConnect] weather: " + metars.map((m) => m.ident).join(", "),
        );
        this.retryAt = 0;
      } catch (e) {
        this.key = null;
        this.retryAt = Date.now() + (tooMany ? WEATHER_MS : WEATHER_RETRY_MS);
        console.error("[SkyDemonConnect] weather: " + errorText(e));
      }
    }

    /**
     * Posts notes, how the lookups of a hand-over that found no METAR
     * went, see roundNotes, without METARs, of simFlight and set, for
     * SkyDemonConnect's log, as that tells why: once every WEATHER_MS at
     * most, see noneAt, as the hand-over goes again every
     * WEATHER_RETRY_MS, and SkyDemonConnect takes a few an hour, but at
     * once for another set or flight of the sim's, whose first it logs
     * anew. Where that fails, it is logged, but a 409 of a set that
     * changed meanwhile, and the hand-over's retry stays as it is.
     * @param {number} set
     * @param {number} simFlight
     * @param {string} notes
     */
    async tellNone(set, simFlight, notes) {
      const of = set + " " + simFlight;
      if (of === this.noneOf && Date.now() - this.noneAt < WEATHER_MS) {
        return;
      }
      this.noneAt = Date.now();
      this.noneOf = of;
      try {
        const asked = await postMETARs(set, simFlight, [], notes);
        if (!asked.ok && asked.status !== 409) {
          throw new Error("HTTP " + asked.status + " " + asked.said);
        }
      } catch (e) {
        console.error("[SkyDemonConnect] weather: notes: " + errorText(e));
      }
    }

    /**
     * The METARs of route's aerodromes, then of its alternate's, see
     * ServerRoute.alternates, then of the airports nearby, see lookUp,
     * looked up for WEATHER_ROUND_MS at most, then placed, see place.
     * With them, how the lookups went, see roundNotes.
     * @param {ServerRoute | null} route
     * @returns {Promise<{ metars: SimMETAR[], notes: string }>}
     */
    async collect(route) {
      const loader = this.loader();
      /** @type {string[]} */
      const idents = [];
      for (const [i, p] of route ? route.points.entries() : []) {
        const code = (route && route.airports && route.airports[i]) || p.ident;
        if (p.aerodrome && code && !idents.includes(code)) {
          idents.push(code);
        }
      }
      for (const code of (route && route.alternates) || []) {
        if (AIRPORT_IDENT.test(code) && !idents.includes(code)) {
          idents.push(code);
        }
      }
      const round = newRound(WEATHER_ROUND_MS);
      /** @type {SimMETAR[]} */
      const out = [];
      await this.lookUp(loader, idents, out, round);
      await this.place(loader, out, round);
      return { metars: out, notes: roundNotes(round) };
    }

    /**
     * Places each METAR of out where its station's airport lies, see
     * SimMETAR: of places, by its code, else looked up, see airportPlace,
     * all at once, in what is left of round, SEARCH_MS at most, none once
     * it is over, and kept in places. So SkyDemonConnect sends each from a
     * ground station there, which SkyDemon shows, and those not placed,
     * which are logged, in one line, but where quiet, from the flight's;
     * those are looked up again the next time.
     * @param {FacilityLoader} loader
     * @param {SimMETAR[]} out
     * @param {METARRound} round
     * @param {boolean} [quiet]
     */
    async place(loader, out, round, quiet) {
      const left = Math.min(SEARCH_MS, round.end - Date.now());
      const missing = out.filter((m) => !this.places.has(m.ident));
      if (left > 0) {
        await Promise.all(
          missing.map(async (m) => {
            const at = await airportPlace(loader, airportIcao(m.ident), left);
            if (at) {
              this.places.set(m.ident, at);
            }
          }),
        );
      }
      /** @type {string[]} */
      const unplaced = [];
      for (const m of out) {
        const at = this.places.get(m.ident);
        if (at) {
          m.lat = at.lat;
          m.lon = at.lon;
        } else {
          unplaced.push(m.ident);
        }
      }
      if (unplaced.length > 0 && !quiet) {
        console.log(
          "[SkyDemonConnect] weather: no position of " +
            unplaced.join(", ") +
            (left > 0 ? "" : ": no time left") +
            ", from the flight's ground station",
        );
      }
    }

    /**
     * Adds to out the METARs of the airports of idents, then of the
     * airports nearby, nearest first, see nearby, as addMETAR adds them:
     * of the WEATHER_NEAR nearest of those whose METAR is of a station not
     * yet among them, of the WEATHER_LOOKUPS nearest looked up at most, as
     * most small airfields have none; none looked up, nor searched for,
     * once round is over. round notes how each went, see roundNotes: of
     * the airports of idents, those without a METAR of their own.
     * @param {FacilityLoader} loader
     * @param {string[]} idents
     * @param {SimMETAR[]} out
     * @param {METARRound} round
     */
    async lookUp(loader, idents, out, round) {
      for (const code of idents) {
        round.stop = stopText(out, round);
        if (round.stop) {
          return;
        }
        const got = await addMETAR(out, loader, code, round);
        if (got.what !== OWN_METAR) {
          round.route.push(code + " " + got.what);
        }
      }
      round.stop = stopText(out, round);
      if (round.stop) {
        return;
      }
      await lookUpNear(
        loader,
        await this.nearby(loader, round),
        idents,
        out,
        round,
        WEATHER_NEAR,
        WEATHER_LOOKUPS,
      );
    }

    /**
     * Keeps the METARs of out that were placed, see place, for the page's
     * line of the nearest, see nearest, with their stations' names, of
     * the app's flight, none of another, should a lookup end in the
     * next, which neither lets begin while it runs: each in place of the one of its station kept, the
     * others kept on, but those older than NEAREST_KEEP_MS, and, beyond
     * NEAREST_KEPT, the farthest from the aircraft, or without its
     * position, the oldest. So a lookup that found fewer, or none, drops
     * none found before.
     * @param {SimMETAR[]} out
     * @param {number} flight
     */
    keep(out, flight) {
      if (flight !== this.flight) {
        return;
      }
      const now = Date.now();
      /** @type {Map<string, KeptMETAR>} */
      const kept = new Map();
      for (const k of this.kept) {
        if (now - k.seen < NEAREST_KEEP_MS) {
          kept.set(k.ident, k);
        }
      }
      for (const m of out) {
        const at = this.places.get(m.ident);
        if (at) {
          kept.set(m.ident, {
            ident: m.ident,
            name: at.name,
            text: m.text,
            lat: at.lat,
            lon: at.lon,
            seen: now,
          });
        }
      }
      let all = Array.from(kept.values());
      if (all.length > NEAREST_KEPT) {
        const p = planePosition();
        /** @type {(k: KeptMETAR) => number} */
        const far = onGlobe(p)
          ? (k) => distanceM(p.lat, p.lon, k.lat, k.lon)
          : (k) => now - k.seen;
        all = all
          .map((k) => ({ k, far: far(k) }))
          .sort((a, b) => a.far - b.far)
          .slice(0, NEAREST_KEPT)
          .map((x) => x.k);
      }
      this.kept = all;
      this.keptAt = now;
    }

    /**
     * Looks up the METARs of the airports nearest the aircraft for the
     * page's line of the nearest, see nearest, in the app's flight: every
     * NEAREST_METAR_MS since they were last looked up, also by a
     * hand-over, see keep, WEATHER_MS after neither search nearby worked;
     * not while a hand-over runs, nor while one of these does, which tick
     * waits for, and only then of another flight, see forFlight, as tick
     * does, so that neither writes into the next what it found in the
     * last. Returns that lookup, null for none. Never fails, and never
     * posts them to SkyDemonConnect. code is the airport's the aircraft
     * arrives at, whose METAR is looked up too, "" for none.
     * @param {number} flight
     * @param {string} [code]
     */
    gather(flight, code = "") {
      if (this.running) {
        return null;
      }
      this.forFlight(flight);
      const failed =
        this.hard.why !== "" && !this.hard.session && !this.towers.session;
      const every = failed ? WEATHER_MS : NEAREST_METAR_MS;
      if (Date.now() - this.keptAt < every) {
        return null;
      }
      // Also where it fails: again a minute later, not with each tick.
      this.keptAt = Date.now();
      const done = () => {
        this.running = null;
      };
      this.running = this.gatherNear(flight, code)
        .catch((e) => {
          console.error("[SkyDemonConnect] nearest METAR: " + errorText(e));
        })
        .then(done);
      return this.running;
    }

    /**
     * The METARs of up to NEAREST_NEAR stations, looked up at the airports
     * nearest the aircraft, see nearby, each station once, see addMETAR, of
     * the NEAREST_LOOKUPS nearest looked up at most, as most small
     * airfields have none, for NEAREST_ROUND_MS at most, placed, see place,
     * and kept for flight: those that failed, or weren't placed, left out,
     * unlogged, as this runs every NEAREST_METAR_MS, as is a search that
     * failed as the last did. How the lookups went, see roundNotes, is
     * logged as it changes but for the count found, see FOUND_COUNT, which
     * changes as the aircraft flies, nearly each round, and is logged only
     * with another change; to the console only: it goes to SkyDemonConnect
     * with no request, which a hand-over's notes, of the same airports and
     * more, do while it wants the METARs. Then the one of code, see gather:
     * without its own, MSFS answers with a station's nearby.
     * @param {number} flight
     * @param {string} code
     */
    async gatherNear(flight, code) {
      const loader = this.loader();
      const round = newRound(NEAREST_ROUND_MS, NEAREST_METAR_M);
      /** @type {SimMETAR[]} */
      const out = [];
      await lookUpNear(
        loader,
        await this.nearby(loader, round, true),
        [],
        out,
        round,
        NEAREST_NEAR,
        NEAREST_LOOKUPS,
      );
      if (code && !out.some((m) => m.ident === code)) {
        await addMETAR(out, loader, code, round);
      }
      await this.place(loader, out, round, true);
      this.keep(out, flight);
      const notes = roundNotes(round);
      const noted = notes.replace(FOUND_COUNT, "");
      if (noted !== this.nearNoted) {
        this.nearNoted = noted;
        console.log("[SkyDemonConnect] nearest METAR: lookups: " + notes);
      }
    }

    /**
     * The METAR kept, see keep, of the station nearest p, the aircraft's
     * position, within NEAREST_METAR_M, with how far it is, in metres:
     * null without one, kept for NEAREST_KEEP_MS at most, or without p,
     * see onGlobe.
     * @param {{ lat: number, lon: number }} p
     * @returns {NearestMETAR | null}
     */
    nearest(p) {
      if (!onGlobe(p)) {
        return null;
      }
      // Not one kept longer than NEAREST_KEEP_MS, as keep drops them:
      // with the engines off no lookup runs, which would.
      const now = Date.now();
      /** @type {NearestMETAR | null} */
      let best = null;
      for (const k of this.kept) {
        if (now - k.seen >= NEAREST_KEEP_MS) {
          continue;
        }
        const m = distanceM(p.lat, p.lon, k.lat, k.lon);
        if (m <= NEAREST_METAR_M && (!best || m < best.m)) {
          best = { ident: k.ident, name: k.name, text: k.text, m };
        }
      }
      return best;
    }

    /**
     * The codes of the airports nearest the aircraft within
     * WEATHER_NEAR_M, nearest first, of AIRPORT_IDENT: the WEATHER_SEARCH
     * nearest of those nearClasses lets the sim's search find, and as many
     * with a tower, see towersOnly, by a search beside it, as the first
     * leaves out some that have a METAR, e.g. EDDP; each by where its
     * airport lies, looked up once a flight, those whose lookup failed
     * last, in the order found; where each lies goes to places too, by its
     * code. The searches and the lookups each within what is left of
     * round, SEARCH_MS at most, that of the towers within half of it, so
     * that one without an answer leaves time for what the first found;
     * none with less than WEATHER_NEARBY_MIN_MS left, before a search's
     * start or after it, which keeps it for the next round. None where
     * neither search works, those of the other where one doesn't. round
     * notes how many they found, which have a tower within its towersM,
     * and which were found by it only, those not located, and why a search
     * didn't work, see roundNotes. quiet: see open.
     * @param {FacilityLoader} loader
     * @param {METARRound} round
     * @param {boolean} [quiet]
     * @returns {Promise<string[]>}
     */
    async nearby(loader, round, quiet) {
      const p = planePosition();
      if (!onGlobe(p)) {
        round.stop = "no search nearby: no position of the aircraft";
        return [];
      }
      const left = () =>
        Math.max(0, Math.min(SEARCH_MS, round.end - Date.now()));
      const half = () => left() / 2;
      const { hard, towers } = this;
      const opened = await this.open(hard, loader, left, quiet);
      const [noHard, noTowers] = await Promise.all([
        opened || this.search(hard, p, left, quiet),
        this.extended
          ? this.open(towers, loader, half, quiet).then(
              (no) => no || this.search(towers, p, half, quiet),
            )
          : "",
      ]);
      if (noHard && (noTowers || !this.extended)) {
        round.stop = "no search nearby: " + noHard;
        return [];
      }
      if (noHard || noTowers) {
        round.missed =
          "search for " +
          (noHard ? hard : towers).of +
          ": " +
          (noHard || noTowers);
      }
      // Not those of a search for towers not run this round: the aircraft
      // may be elsewhere since its last.
      const towered = this.extended && !noTowers ? towers.found : new Map();
      for (const key of this.found.keys()) {
        if (!hard.found.has(key) && !towered.has(key)) {
          this.found.delete(key);
        }
      }
      for (const [key, icao] of [...hard.found, ...towered]) {
        if (!this.found.has(key)) {
          this.found.set(key, { icao, at: null });
        }
        if (towered.has(key)) {
          round.towered.add(icaoIdent(icao));
          if (!hard.found.has(key)) {
            round.byTower.add(icaoIdent(icao));
          }
        }
      }
      const found = Array.from(this.found.values());
      const ms = left();
      if (ms > 0) {
        await Promise.all(
          found
            .filter((a) => !a.at)
            .map(async (a) => {
              a.at = await airportPlace(loader, a.icao, ms);
            }),
        );
      }
      for (const a of found) {
        if (a.at) {
          this.places.set(icaoIdent(a.icao), a.at);
        }
      }
      const near = found
        .map((a) => ({
          code: icaoIdent(a.icao),
          m: a.at ? distanceM(p.lat, p.lon, a.at.lat, a.at.lon) : Infinity,
        }))
        .filter((a) => AIRPORT_IDENT.test(a.code))
        .sort((a, b) => a.m - b.m);
      round.found = near.length;
      for (const a of near) {
        if (a.m === Infinity) {
          round.unlocated.add(a.code);
        }
        if (a.m > round.towersM) {
          round.towered.delete(a.code);
        }
      }
      return near.map((a) => a.code);
    }

    /**
     * Starts the session of s, where it has none, within left's ms: ""
     * once it has one with time left to search, else why not, for
     * roundNotes. Where quiet, in the minute's lookups, one that failed
     * waits WEATHER_MS while the other works, as each start is a session
     * more in the sim.
     * @param {NearSearch} s
     * @param {FacilityLoader} loader
     * @param {() => number} left
     * @param {boolean} [quiet]
     */
    async open(s, loader, left, quiet) {
      if (
        quiet &&
        !s.session &&
        Date.now() - s.failedAt < WEATHER_MS &&
        (this.hard.session || this.towers.session)
      ) {
        return "failed (" + s.why + ")";
      }
      if (left() < WEATHER_NEARBY_MIN_MS) {
        return "time up";
      }
      if (!s.session) {
        try {
          const session = /** @type {NearestSearchSession} */ (
            await within(
              Promise.resolve(
                searchesValues(loader)
                  ? loader.startNearestSearchSessionWithIcaoStructs(
                      sdk.FacilitySearchType.Airport,
                    )
                  : loader.startNearestSearchSession(
                      sdk.FacilitySearchType.Airport,
                    ),
              ),
              left(),
            )
          );
          s.filter(session);
          s.session = session;
        } catch (e) {
          return searchFailed(s, e, quiet);
        }
      }
      // Kept for the next round: too little time left for its search.
      return left() < WEATHER_NEARBY_MIN_MS ? "time up" : "";
    }

    /**
     * Searches with the session of s, see open, around p, within left's
     * ms: "" once found has what it finds, else why not, for roundNotes.
     * @param {NearSearch} s
     * @param {{ lat: number, lon: number }} p
     * @param {() => number} left
     * @param {boolean} [quiet]
     */
    async search(s, p, left, quiet) {
      try {
        const diff = await within(
          /** @type {NearestSearchSession} */ (s.session).searchNearest(
            p.lat,
            p.lon,
            WEATHER_NEAR_M,
            WEATHER_SEARCH,
          ),
          left(),
        );
        for (const icao of diff.removed || []) {
          s.found.delete(icaoKey(icao));
        }
        for (const icao of diff.added || []) {
          s.found.set(icaoKey(icao), icao);
        }
        s.why = "";
        return "";
      } catch (e) {
        return searchFailed(s, e, quiet);
      }
    }
  }

  /**
   * A search of SimWeather.nearby's, for of, as the log names it: filter
   * sets the filters of its session, null before its first and once it
   * failed; found what it found, by icaoKey, by what each search adds and
   * removes; why it failed last, "" once it worked, and failedAt when, by
   * Date.now.
   * @typedef {{ of: string, filter: (session: NearestSearchSession) => void, session: NearestSearchSession | null, found: Map<string, unknown>, why: string, failedAt: number }} NearSearch
   */

  /**
   * A search for of, by the filters filter sets, see NearSearch.
   * @param {string} of
   * @param {(session: NearestSearchSession) => void} filter
   * @returns {NearSearch}
   */
  function newSearch(of, filter) {
    return {
      of,
      filter,
      session: null,
      found: new Map(),
      why: "",
      failedAt: 0,
    };
  }

  /**
   * Drops the session of s, which failed with e, and what it found, as a
   * new one finds all anew. Returns that it failed, with why, for
   * roundNotes; logged, but where quiet as it failed the last time too.
   * @param {NearSearch} s
   * @param {unknown} e
   * @param {boolean} [quiet]
   */
  function searchFailed(s, e, quiet) {
    if (!quiet || !s.why) {
      console.error(
        "[SkyDemonConnect] weather: no airports nearby of the search for " +
          s.of +
          ": " +
          errorText(e),
      );
    }
    s.session = null;
    s.found.clear();
    s.why = whyText(e);
    s.failedAt = Date.now();
    return "failed (" + s.why + ")";
  }

  /**
   * Where an airport lies, in degrees, north and east positive, and its
   * name, as the sim has it, see simText, "" for none.
   * @typedef {{ lat: number, lon: number, name: string }} AirportPlace
   */

  /**
   * An airport the weather's search found, by its ICAO, a V1 string or an
   * IcaoValue, and where it lies, null until looked up.
   * @typedef {{ icao: unknown, at: AirportPlace | null }} NearAirport
   */

  /**
   * A METAR kept for the page's line of the nearest, see SimWeather.keep:
   * its station, the name of the station's airport, "" for none, its
   * text, where the airport lies, and when it was looked up, by
   * Date.now.
   * @typedef {{ ident: string, name: string, text: string, lat: number, lon: number, seen: number }} KeptMETAR
   */

  /**
   * The METAR of the station nearest the aircraft, see
   * SimWeather.nearest: its station, the name of its airport, "" for
   * none, its text, and how far it is, in metres; favours, of the
   * destination's own, which runway its wind favours, see favourRunway.
   * @typedef {{ ident: string, name: string, text: string, m: number, favours?: FavouredRunway | null }} NearestMETAR
   */

  /**
   * The METAR of the station nearest the destination, see
   * Sender.metarThere, how far it is from there: of, the destination's name
   * in the pilot log, "" where the station is its own.
   * @typedef {NearestMETAR & { of: string }} METARThere
   */

  // The runway surfaces the SDK counts as hard, see RunwayUtils, but
  // Paint, whose bit, 32, no mask of the sim's has.
  const HARD_SURFACES = [
    "Asphalt",
    "Bituminous",
    "Brick",
    "Concrete",
    "Ice",
    "Macadam",
    "Planks",
    "SteelMats",
    "Tarmac",
    "Urban",
  ];

  // Whether nearClasses failed: once in the log is enough.
  let classesFailed = false;

  /**
   * Lets the weather's nearest-airport search session find only airports
   * with a runway of HARD_SURFACES, by its extended filter, not closed
   * ones, private ones too, e.g. military, which may have a METAR, but
   * not grass, gravel or water runways only, nor heliports, which hardly
   * ever have one: so the WEATHER_SEARCH nearest reach farther. Without
   * the extended filter, of an older SDK, or where it throws, by the
   * airports' classes: those with a hard runway, not private ones, which
   * may have any. A session without either, or where both throw,
   * searches airports of any kind. Returns whether the extended filter
   * was set, which towersOnly needs.
   */
  function nearClasses(session) {
    const s = /** @type {any} */ (session);
    const surfaces = sdk.RunwaySurfaceType;
    const classes = sdk.AirportClass;
    let hard = false;
    if (surfaces && typeof s.setExtendedAirportFilters === "function") {
      let mask = 0;
      for (const name of HARD_SURFACES) {
        mask |= 1 << surfaces[name];
      }
      // Any approach, towered or not, as the SDK's defaults, and any
      // runway's length.
      hard = filterNear(() =>
        s.setExtendedAirportFilters(mask, 0x7fffffff, 3, 0),
      );
    }
    if (classes && typeof s.setAirportFilter === "function") {
      const mask =
        (1 << classes.HardSurface) | (hard ? 1 << classes.Private : 0);
      filterNear(() => s.setAirportFilter(false, mask));
    }
    return hard;
  }

  /**
   * Lets a nearest-airport search session find only airports with a
   * tower, not closed ones, of any class, None, 0, to Private, and any
   * runway surface: few, and those most likely to have a METAR, also
   * where the sim has a surface or class nearClasses leaves out.
   */
  function towersOnly(session) {
    const s = /** @type {any} */ (session);
    s.setExtendedAirportFilters(0x7fffffff, 0x7fffffff, 2, 0);
    s.setAirportFilter(false, 0x3f);
  }

  /**
   * Sets a filter of nearClasses by set: whether it did, the first that
   * throws logged.
   * @param {() => void} set
   */
  function filterNear(set) {
    try {
      set();
      return true;
    } catch (e) {
      if (!classesFailed) {
        classesFailed = true;
        console.error(
          "[SkyDemonConnect] weather: an airport filter failed, the " +
            "nearest airports searched may be of any kind: " +
            errorText(e),
        );
      }
      return false;
    }
  }

  /**
   * Where the airport of icao, a V1 string or an IcaoValue, lies, and its
   * name, by its facility of the sim's, its data beyond that left out,
   * within ms: null where that fails, or it lies nowhere on the globe,
   * see onGlobe.
   * @param {FacilityLoader} loader
   * @param {unknown} icao
   * @param {number} ms
   * @returns {Promise<AirportPlace | null>}
   */
  async function airportPlace(loader, icao, ms) {
    const flags = sdk.AirportFacilityDataFlags;
    const fac = await within(
      Promise.resolve().then(() =>
        facility(
          loader,
          sdk.FacilityType.Airport,
          icao,
          flags ? flags.Minimal : undefined,
        ),
      ),
      ms,
    ).catch(() => null);
    return fac && onGlobe(fac)
      ? { lat: fac.lat, lon: fac.lon, name: simText(fac.name) }
      : null;
  }

  /**
   * The ident of an airport's ICAO, as the weather's search finds it: of
   * a V1 string, type, region and airport, 7 characters, before it, or of
   * an IcaoValue.
   */
  function icaoIdent(icao) {
    return typeof icao === "string"
      ? icao.substring(7).trim()
      : String((icao && /** @type {any} */ (icao).ident) || "").trim();
  }

  /**
   * Posts metars, the sim's, of simFlight, to SkyDemonConnect, as looked
   * up for set, see SimWeather.handOver, with notes, how the lookups went,
   * see roundNotes, as WEATHER_NOTES_PARAM, for its log: its answer, of
   * postProven, which fails without SkyDemonConnect's proof.
   * @param {number} set
   * @param {number} simFlight
   * @param {SimMETAR[]} metars
   * @param {string} notes
   */
  function postMETARs(set, simFlight, metars, notes) {
    const tell = notes
      ? "&" + WEATHER_NOTES_PARAM + "=" + queryValue(notes)
      : "";
    return postProven(
      WEATHER_URL + "?" + WEATHER_SET_PARAM + "=" + set + tell,
      "weather",
      FETCH_MS,
      JSON.stringify({ metars, simFlight }),
    );
  }

  /**
   * A round of lookups of METARs: until end, by Date.now, and for
   * roundNotes, how each went, see addMETAR, of the route's airports
   * without a METAR of their own, route, and of those nearby, near,
   * nearest first, as code and outcome, e.g. "EDDP EDAC's METAR"; how many
   * airports the searches nearby found, null before them, of these those
   * not located, see SimWeather.nearby, those with a tower within towersM
   * metres, for which lookUpNear keeps lookups, towered, and those only the
   * search for towers found, byTower; which search didn't work while
   * the other did, missed, "" for none; the airports not located not
   * looked up, left, and where the lookups stopped, "" while they go on.
   * @typedef {{ end: number, towersM: number, route: string[], near: string[], found: number | null, unlocated: Set<string>, towered: Set<string>, byTower: Set<string>, missed: string, left: string[], stop: string }} METARRound
   */

  /**
   * A new round of lookups, for ms from now, see METARRound: towersM where
   * METARs from farther away are of little use, else any airport's found.
   * @param {number} ms
   * @param {number} [towersM]
   * @returns {METARRound}
   */
  function newRound(ms, towersM = Infinity) {
    return {
      end: Date.now() + ms,
      towersM,
      route: [],
      near: [],
      found: null,
      unlocated: new Set(),
      towered: new Set(),
      byTower: new Set(),
      missed: "",
      left: [],
      stop: "",
    };
  }

  /**
   * Looks up the METARs of codes, the airports nearby, nearest first,
   * see SimWeather.nearby, but those of skip, into out, as addMETAR adds
   * them: until near were added, lookups looked up, out holds
   * MAX_METARS or round is over, which round notes, as it does how each
   * went, see roundNotes. Airports not of round.towered are passed over
   * once the lookups left are needed for those of it farther away, as many
   * as may still be added, so that small fields don't use them up.
   * @param {FacilityLoader} loader
   * @param {string[]} codes
   * @param {string[]} skip
   * @param {SimMETAR[]} out
   * @param {METARRound} round
   * @param {number} near
   * @param {number} lookups
   */
  async function lookUpNear(loader, codes, skip, out, round, near, lookups) {
    const wanted = codes.filter((c) => !skip.includes(c));
    const enough = "stopped after " + lookups + " lookups";
    /** @type {string[]} */
    const passed = [];
    let towers = wanted.filter((c) => round.towered.has(c)).length;
    let added = 0;
    let looked = 0;
    for (const [i, code] of wanted.entries()) {
      round.stop =
        added >= near
          ? "stopped at " + near + " METARs nearby"
          : looked >= lookups
            ? enough
            : stopText(out, round);
      if (round.stop) {
        passed.push(...wanted.slice(i));
        break;
      }
      if (round.towered.has(code)) {
        towers--;
      } else if (lookups - looked <= Math.min(towers, near - added)) {
        passed.push(code);
        continue;
      }
      looked++;
      const got = await addMETAR(out, loader, code, round);
      if (got.added) {
        added++;
      }
      round.near.push(
        code +
          " " +
          got.what +
          (round.byTower.has(code) ? " (by its tower)" : "") +
          (round.unlocated.has(code) ? " (not located)" : ""),
      );
    }
    round.left = passed.filter((c) => round.unlocated.has(c));
    round.stop = round.stop || (passed.length > 0 ? enough : "all looked up");
  }

  /**
   * Why lookups of round stop as out is: it holds MAX_METARS, or round
   * is over; "" while they go on.
   * @param {SimMETAR[]} out
   * @param {METARRound} round
   */
  function stopText(out, round) {
    if (out.length >= MAX_METARS) {
      return "stopped at " + MAX_METARS + " METARs";
    }
    return Date.now() >= round.end ? "stopped: time up" : "";
  }

  /**
   * How the lookups of round went, for SkyDemonConnect's log, see
   * SimWeather.handOver, of codes and the outcomes of addMETAR only,
   * never a METAR's text, WEATHER_NOTES_MAX characters at most, those
   * nearby farthest left out first, counted, e.g. "nearby, nearest
   * first: EDDP EDAC's METAR, EDAQ none; stopped after 30 lookups, of
   * 42 found within 50 NM; not located in time: EDYY".
   * @param {METARRound} round
   */
  function roundNotes(round) {
    const head =
      round.route.length > 0 ? "route: " + round.route.join(", ") + "; " : "";
    const radius =
      " found within " + Math.round(WEATHER_NEAR_M / METERS_PER_NM) + " NM";
    const tail =
      "; " +
      (round.found === null
        ? round.stop
        : round.found === 0
          ? "none" + radius
          : round.stop + ", of " + round.found + radius) +
      (round.missed ? "; " + round.missed : "") +
      (round.left.length > 0
        ? "; not located in time: " + round.left.join(", ")
        : "");
    const near = round.near.slice();
    let more = 0;
    for (;;) {
      const text =
        head +
        "nearby, nearest first: " +
        (near.length > 0 ? near.join(", ") : "none looked up") +
        (more > 0 ? ", and " + more + " more" : "") +
        tail;
      if (text.length <= WEATHER_NOTES_MAX || near.length === 0) {
        return text.slice(0, WEATHER_NOTES_MAX);
      }
      near.pop();
      more++;
    }
  }

  // How many airports the search found, in roundNotes, e.g. ", of 42
  // found within 50 NM", which gatherNear leaves out of the comparison,
  // as SkyDemonConnect's foundCount does of a hand-over's notes.
  const FOUND_COUNT = /, of \d+ found within \d+ NM/;

  // addMETAR's outcome of an airport's own METAR, see roundNotes.
  const OWN_METAR = "own METAR";

  /**
   * Why a lookup failed, for roundNotes: one without an answer in time
   * as such, else its error's text, 40 characters at most, so that
   * neither changes with the time it took.
   * @param {unknown} e
   */
  function whyText(e) {
    return e && /** @type {any} */ (e).timedOut
      ? "no answer in time"
      : errorText(e).slice(0, 40) || "no reason given";
  }

  /**
   * Adds to out the sim's METAR of the airport of code, see metarText, as
   * { ident, text }, of a STATION, of printable ASCII, MAX_METAR_TEXT
   * characters at most, unless out has one of its station: returns
   * whether it did, and how the lookup went, for roundNotes: OWN_METAR,
   * the airport's own, also one out had; "EDAC's METAR", another
   * station's, as MSFS gives where it has none of the airport's own, e.g.
   * with a weather injector that injects some stations only, also one
   * out had; "none"; "unusable METAR", e.g. of no STATION; or "failed
   * (why)", see whyText. Where its airport lies goes with it later, see
   * SimWeather.place.
   * @param {SimMETAR[]} out
   * @param {FacilityLoader} loader
   * @param {string} code
   * @param {METARRound} round
   * @returns {Promise<{ added: boolean, what: string }>}
   */
  async function addMETAR(out, loader, code, round) {
    const { text, why } = await metarText(loader, code, round);
    if (why) {
      return { added: false, what: "failed (" + why + ")" };
    }
    if (text === "") {
      return { added: false, what: "none" };
    }
    const station = text.replace(/^(METAR|SPECI) +/, "").split(" ")[0];
    if (
      !STATION.test(station) ||
      text.length > MAX_METAR_TEXT ||
      !/^[\x20-\x7E]+$/.test(text)
    ) {
      return { added: false, what: "unusable METAR" };
    }
    const added = !out.some((m) => m.ident === station);
    if (added) {
      out.push({ ident: station, text });
    }
    return {
      added,
      what: station === code ? OWN_METAR : station + "'s METAR",
    };
  }

  /**
   * The sim's METAR of the airport of code, by loader's getMetar, as its
   * text, on one line, within SEARCH_MS and before round ends: "" where it
   * has none, or fails, which round notes, with why, see whyText.
   * @param {FacilityLoader} loader
   * @param {string} code
   * @param {METARRound} round
   * @returns {Promise<{ text: string, why: string }>}
   */
  async function metarText(loader, code, round) {
    try {
      const metar = await within(
        Promise.resolve().then(() => loader.getMetar(code)),
        Math.min(SEARCH_MS, round.end - Date.now()),
      );
      const text =
        metar && typeof metar.metarString === "string"
          ? metar.metarString.replace(/\s+/g, " ").trim()
          : "";
      return { text, why: "" };
    } catch (e) {
      return { text: "", why: whyText(e) };
    }
  }
