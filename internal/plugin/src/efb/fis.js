  // ---- The FIS where the aircraft flies ----------------------------------

  /**
   * Whom to call where the aircraft flies, for the page, see
   * fisHtml: the FIS of openAIP's sector there, as SkyDemonConnect
   * answers it, see askFis, asked for in flight only, every FIS_ASK_MS at
   * most: again once the aircraft moved FIS_MOVED_M, or FIS_CLIMBED_FT up
   * or down, or as far as the nearest edge or limit of a sector was, as it
   * may be in another sector then; without one, e.g. without an openAIP key,
   * every FIS_ASK_MS. None until it is answered, on the ground, and where
   * the last answer had none, or none came. Never fails.
   */
  class FlightFis {
    constructor() {
      // asked is where the FIS found was asked for, { lat, lon, ft, m,
      // upFt }, m how far, and upFt how far up or down, until it is asked
      // for again, null for none found;
      // askedAt when it last was, null for never in this flight, of the
      // app's flight; and asking counts the asks.
      /** @type {{ lat: number, lon: number, ft: number, m: number, upFt: number } | null} */
      this.asked = null;
      /** @type {number | null} */
      this.askedAt = null;
      this.flight = 0;
      this.asking = 0;
      /** @type {AreaFis | null} */
      this.fis = null;
    }

    /**
     * The FIS for the aircraft at p, ft above the sea, in flight or not,
     * in flight, the app's, asked for again where it is time: null for
     * none.
     * @param {{ lat: number, lon: number }} p
     * @param {number} ft
     * @param {boolean} aloft
     * @param {number} flight
     * @returns {AreaFis | null}
     */
    here(p, ft, aloft, flight) {
      if (flight !== this.flight) {
        this.flight = flight;
        this.asking++;
        this.fis = null;
        this.asked = null;
        this.askedAt = null;
      }
      if (!aloft || !onGlobe(p) || !Number.isFinite(ft)) {
        return null;
      }
      const now = Date.now();
      const a = this.asked;
      if (
        (this.askedAt === null || now - this.askedAt >= FIS_ASK_MS) &&
        (!a ||
          distanceM(p.lat, p.lon, a.lat, a.lon) >= a.m ||
          Math.abs(ft - a.ft) >= a.upFt)
      ) {
        this.askedAt = now;
        this.ask(p, ft);
      }
      return this.fis;
    }

    /** Asks for the FIS at p, ft above the sea, see here. */
    async ask(p, ft) {
      const n = ++this.asking;
      const found = await askFis(
        "the aircraft in flight",
        p,
        "&alt=" + Math.round(ft),
      );
      if (n !== this.asking) {
        return;
      }
      this.fis = found && { mhz: found.mhz, name: found.name };
      this.asked = found && {
        lat: p.lat,
        lon: p.lon,
        ft,
        m: Math.min(FIS_MOVED_M, found.edgeNm * METERS_PER_NM),
        upFt: Math.min(FIS_CLIMBED_FT, found.limitFt),
      };
    }
  }
