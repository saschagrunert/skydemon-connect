  // ---- The sim's METARs, for GDL90 ---------------------------------------

  // A station's code, as SkyDemonConnect takes it, see fisb.NewMETAR: 4
  // letters and digits, with a letter.
  const STATION = /^(?=[0-9]*[A-Z])[A-Z0-9]{4}$/;

  /**
   * Hands SkyDemonConnect the sim's METARs while it wants them, as its
   * answers tell, see tick, which it sends on with GDL90 as FIS-B: of the
   * route's aerodromes and of the WEATHER_NEAR airports nearest the
   * aircraft within WEATHER_NEAR_M, by the sim's nearest-airport search,
   * each by the station its METAR names, MAX_METARS at most, with the
   * sim's flight they are of; every WEATHER_MS, and as the route or the
   * flight changes, WEATHER_RETRY_MS later again where they didn't go,
   * also as they came too soon after the last, WEATHER_MS later where
   * SkyDemonConnect took too many in the last hour, TOO_MANY_METARS.
   * loader is the sim's facility loader, made later. Never fails.
   * @param {() => FacilityLoader} loader
   */
  class SimWeather {
    constructor(loader) {
      this.loader = loader;
      // key is what the METARs were last handed over for, of the set, the
      // flights and the route, at, null for none, also once they didn't go;
      // running the hand-over running, null without; retryAt when one
      // may run again after one that failed, 0 for at once.
      /** @type {string | null} */
      this.key = null;
      this.at = 0;
      this.retryAt = 0;
      /** @type {Promise<void> | null} */
      this.running = null;
      // flight is the flight the search below is of, and session and
      // found the search, each search reporting what changed since its
      // last, found the ICAOs it found, by icaoKey.
      /** @type {number | null} */
      this.flight = null;
      /** @type {NearestSearchSession | null} */
      this.session = null;
      /** @type {Map<string, unknown>} */
      this.found = new Map();
    }

    /**
     * Hands over the METARs, with an answer of SkyDemonConnect's whose
     * set, see weatherSetOf, says whether it wants them, 0 for not, and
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
      const key = [set, flight, simFlight, route ? route.id : ""].join(" ");
      if (
        this.running ||
        Date.now() < this.retryAt ||
        (key === this.key && Date.now() - this.at < WEATHER_MS)
      ) {
        return null;
      }
      if (flight !== this.flight) {
        this.flight = flight;
        this.session = null;
        this.found.clear();
      }
      this.key = key;
      this.at = Date.now();
      const done = () => {
        this.running = null;
      };
      this.running = this.handOver(route, simFlight).then(done, done);
      return this.running;
    }

    /**
     * Looks up the METARs of route and nearby, and posts them, of
     * simFlight: where that fails, they go again after retryAt.
     * @param {ServerRoute | null} route
     * @param {number} simFlight
     */
    async handOver(route, simFlight) {
      let tooMany = false;
      try {
        const metars = await this.collect(route);
        if (metars.length === 0) {
          console.log("[SkyDemonConnect] weather: no METAR of the sim's");
          return;
        }
        const asked = await fetchProven(
          WEATHER_URL,
          {
            method: "POST",
            headers: { [FILE_HEADER]: "1" },
            body: JSON.stringify({ metars, simFlight }),
          },
          FETCH_MS,
        );
        tooMany =
          asked.resp.status === 429 && asked.body.trim() === TOO_MANY_METARS;
        if (!asked.resp.ok) {
          throw new Error(
            "HTTP " + asked.resp.status + " " + asked.body.trim(),
          );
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
     * The METARs of route's aerodromes, then of the airports nearby, as
     * { ident, text }, of a STATION, of printable ASCII, MAX_METAR_TEXT
     * characters at most, each station once.
     * @param {ServerRoute | null} route
     * @returns {Promise<SimMETAR[]>}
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
      for (const code of await this.nearby(loader)) {
        if (!idents.includes(code)) {
          idents.push(code);
        }
      }
      /** @type {SimMETAR[]} */
      const out = [];
      for (const code of idents) {
        if (out.length >= MAX_METARS) {
          break;
        }
        const text = await metarText(loader, code);
        const station = text.replace(/^(METAR|SPECI) +/, "").split(" ")[0];
        if (
          STATION.test(station) &&
          text.length <= MAX_METAR_TEXT &&
          /^[\x20-\x7E]+$/.test(text) &&
          !out.some((m) => m.ident === station)
        ) {
          out.push({ ident: station, text });
        }
      }
      return out;
    }

    /**
     * The codes of the WEATHER_NEAR airports nearest the aircraft within
     * WEATHER_NEAR_M, of AIRPORT_IDENT, by a search of this flight's,
     * kept: none where it fails, which is logged.
     * @param {FacilityLoader} loader
     * @returns {Promise<string[]>}
     */
    async nearby(loader) {
      const p = planePosition();
      if (!onGlobe(p)) {
        return [];
      }
      try {
        let session = this.session;
        if (!session) {
          session = /** @type {NearestSearchSession} */ (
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
              SEARCH_MS,
            )
          );
          this.session = session;
        }
        const diff = await within(
          session.searchNearest(p.lat, p.lon, WEATHER_NEAR_M, WEATHER_NEAR),
          SEARCH_MS,
        );
        for (const icao of diff.removed || []) {
          this.found.delete(icaoKey(icao));
        }
        for (const icao of diff.added || []) {
          this.found.set(icaoKey(icao), icao);
        }
      } catch (e) {
        this.session = null;
        this.found.clear();
        console.error(
          "[SkyDemonConnect] weather: no airports nearby: " + errorText(e),
        );
        return [];
      }
      return Array.from(this.found.values(), (icao) =>
        typeof icao === "string"
          ? icao.substring(7).trim()
          : String(/** @type {any} */ (icao).ident || "").trim(),
      ).filter((code) => AIRPORT_IDENT.test(code));
    }
  }

  /**
   * The sim's METAR of the airport of code, by loader's getMetar, as its
   * text, on one line, within SEARCH_MS: "" where it has none, or fails,
   * which is logged.
   * @param {FacilityLoader} loader
   * @param {string} code
   */
  async function metarText(loader, code) {
    try {
      const metar = await within(
        Promise.resolve().then(() => loader.getMetar(code)),
        SEARCH_MS,
      );
      return metar && typeof metar.metarString === "string"
        ? metar.metarString.replace(/\s+/g, " ").trim()
        : "";
    } catch (e) {
      console.log(
        "[SkyDemonConnect] weather: no METAR of " + code + ": " + errorText(e),
      );
      return "";
    }
  }
