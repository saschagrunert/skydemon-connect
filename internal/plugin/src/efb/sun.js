  // ---- The sun at the landing --------------------------------------------

  // By the formulas of internal/webplan's sun.go, as the planner has them:
  // good to a minute or two, which efb-sun.test.js checks. SUN_RIM is how high
  // the middle of the sun is, in degrees, as its upper limb is just at the
  // horizon, and SUN_DEEP as the civil twilight ends: below that it is night by
  // the rules of the air. The sunset is told up to SUN_SOON_MS before.
  const SUN_RIM = -0.833;
  const SUN_DEEP = -6;
  const SUN_SOON_MS = 3600000;
  const MINUTE_MS = 60000;
  const DAY_MS = 86400000;
  // Of the formulas, which count centuries from noon of the first day of 2000,
  // so many days after 1970 began.
  const DAYS_PER_CENTURY = 36525;
  const EPOCH_DAYS = 10957.5;
  // The sim counts the seconds of its clock from the year 1 on, of which 1970
  // is so many later. UNCONFIRMED on the tablet, so the log tells what came of
  // it: the SDK's avionics read their date of this. Before the year 1900 it is
  // none.
  const SIM_EPOCH_S = 62135596800;
  const FIRST_DATE_MS = -70 * 365 * DAY_MS;

  /**
   * The sun where and when the aircraft lands: set, whether the sunset is the
   * nearer one, else the sunrise, at when that is, the sim's UTC in seconds of
   * the day, null where neither is, as in the polar night, min how many minutes
   * after it the landing is, below 0 before it, night, whether that is at night
   * by the rules of the air, and late, whether that of a flight begun earlier,
   * not at night.
   * @typedef {{ set: boolean, at: number | null, min: number, night: boolean, late: boolean }} SunThen
   */

  /**
   * Where the sun is at ms, a time in milliseconds since 1970: how far north it
   * stands, and how far west of the meridian of Greenwich, in degrees.
   * @param {number} ms
   * @returns {[number, number]}
   */
  function sunAt(ms) {
    const sin = (/** @type {number} */ deg) => Math.sin((deg * Math.PI) / 180);
    const cos = (/** @type {number} */ deg) => Math.cos((deg * Math.PI) / 180);
    const days = ms / DAY_MS;
    const c = (days - EPOCH_DAYS) / DAYS_PER_CENTURY;
    const mean = 280.46646 + c * (36000.76983 + c * 0.0003032);
    const anomaly = 357.52911 + c * (35999.05029 - c * 0.0001537);
    const ellipse = 0.016708634 - c * (0.000042037 + c * 0.0000001267);
    const center =
      sin(anomaly) * (1.914602 - c * (0.004817 + c * 0.000014)) +
      sin(2 * anomaly) * (0.019993 - c * 0.000101) +
      sin(3 * anomaly) * 0.000289;
    const node = 125.04 - 1934.136 * c;
    const long = mean + center - 0.00569 - 0.00478 * sin(node);
    const tilt = 23.439291 - 0.0130042 * c + 0.00256 * cos(node);
    const half = Math.pow(Math.tan((tilt * Math.PI) / 360), 2);
    // ahead is by how much the sun's own time is ahead of the clock's.
    const ahead =
      half * sin(2 * mean) -
      2 * ellipse * sin(anomaly) +
      4 * ellipse * half * sin(anomaly) * cos(2 * mean) -
      ((half * half) / 2) * sin(4 * mean) -
      1.25 * ellipse * ellipse * sin(2 * anomaly);
    return [
      (Math.asin(sin(tilt) * sin(long)) * 180) / Math.PI,
      (days - Math.floor(days) - 0.5) * 360 + (ahead * 180) / Math.PI,
    ];
  }

  /**
   * Whether the middle of the sun is deg degrees high at a place, or higher.
   * @param {number} deg
   * @param {{ lat: number, lon: number }} place
   * @param {number} ms
   */
  function isSunAbove(deg, { lat, lon }, ms) {
    const rad = Math.PI / 180;
    const [north, west] = sunAt(ms);
    const high =
      Math.sin(lat * rad) * Math.sin(north * rad) +
      Math.cos(lat * rad) *
        Math.cos(north * rad) *
        Math.cos((west + lon) * rad);
    return high >= Math.sin(deg * rad);
  }

  /**
   * When the sun sets or rises at place between light and dark, a time it is
   * up and one it isn't, to the minute.
   * @param {{ lat: number, lon: number }} place
   * @param {number} light
   * @param {number} dark
   */
  function sunTurns(place, light, dark) {
    while (Math.abs(dark - light) > 1000) {
      const middle = (light + dark) / 2;
      if (isSunAbove(SUN_RIM, place, middle)) {
        light = middle;
      } else {
        dark = middle;
      }
    }
    return Math.round(light / MINUTE_MS) * MINUTE_MS;
  }

  /**
   * The sun at place as the aircraft lands there at ms: null by day, unless it
   * sets within SUN_SOON_MS.
   * @param {{ lat: number, lon: number }} place
   * @param {number} ms
   * @returns {SunThen | null}
   */
  function sunThen(place, ms) {
    const isLight = (/** @type {number} */ at) =>
      isSunAbove(SUN_RIM, place, at);
    /** @type {{ set: boolean, ms: number }[]} */
    const turns = [];
    if (isLight(ms)) {
      if (isLight(ms + SUN_SOON_MS)) {
        return null;
      }
      turns.push({ set: true, ms: sunTurns(place, ms, ms + SUN_SOON_MS) });
    } else {
      // The noon before, by the sun, and the one after.
      const west = sunAt(ms)[1] + place.lon;
      const noon = ms - ((((west % 360) + 360) % 360) / 360) * DAY_MS;
      for (const set of [true, false]) {
        const light = set ? noon : noon + DAY_MS;
        if (isLight(light)) {
          turns.push({ set, ms: sunTurns(place, light, ms) });
        }
      }
    }
    const off = (/** @type {{ ms: number }} */ turn) => Math.abs(turn.ms - ms);
    const near = turns.sort((a, b) => off(a) - off(b))[0];
    const night = !isSunAbove(SUN_DEEP, place, ms);
    return near
      ? {
          set: near.set,
          at: timeOfDay(near.ms / 1000),
          // As the page shows both times, which is without their seconds.
          min: Math.floor(ms / MINUTE_MS) - near.ms / MINUTE_MS,
          night,
          late: night,
        }
      : { set: true, at: null, min: 0, night, late: night };
  }

  /**
   * The sim's clock in milliseconds since 1970: zulu, its UTC in seconds of the
   * day, which the page shows all times by, on the day it has. Null where the
   * sim tells no day.
   * @param {number} zulu
   * @returns {number | null}
   */
  function simClock(zulu) {
    const told =
      (Number(SimVar.GetSimVarValue("E:ABSOLUTE TIME", "seconds")) -
        SIM_EPOCH_S) *
      1000;
    if (!(told > FIRST_DATE_MS && told < Infinity)) {
      return null;
    }
    const days = Math.round((told - zulu * 1000) / DAY_MS);
    return days * DAY_MS + zulu * 1000;
  }

  /**
   * Tells of the sun where and when the aircraft lands, see SunThen, and the
   * log on the PC once a flight by which date.
   */
  class SunWatch {
    constructor() {
      // flight is the app's flight looked at last, takeoff its takeoff then,
      // and landed whether it landed since: the next one begins with another
      // takeoff, or waits for one, see look. noted is whether the log was told
      // of it, and dark whether it took off at night, where a landing at night
      // is no surprise.
      this.flight = -1;
      /** @type {number | null} */
      this.takeoff = null;
      this.landed = false;
      this.noted = false;
      this.dark = false;
    }

    /**
     * The sun at the end of d, by live, or at its alternate on a diversion, in
     * the app's flight of number flight, which took off at takeoff, null before
     * and where not known, zulu the sim's UTC: null where the time there or the
     * date isn't known, after the landing, and by day.
     * @param {RouteDetails | null} d
     * @param {Live} live
     * @param {number} zulu
     * @param {number} flight
     * @param {number | null} takeoff
     * @returns {SunThen | null}
     */
    look(d, live, zulu, flight, takeoff) {
      const { trip } = live;
      if (trip && trip.does === "landed") {
        this.landed = true;
        return null;
      }
      if (!d || !logsLive(live, d.route) || !trip) {
        return null;
      }
      const { points } = d.route;
      const last = points.length - 1;
      const to = live.alternate ? live.alternate.to : undefined;
      const place = to ? alternatePoint(d.route) : points[last];
      const there = to || live.at[last];
      if (!place || !there || there.ete === null) {
        return null;
      }
      const now = simClock(zulu);
      const lands = now === null ? NaN : now + there.ete * 1000;
      const sun = now === null ? null : sunThen(place, lands);
      const starts = trip.does === "starts";
      const other = takeoff !== this.takeoff;
      const next = flight !== this.flight || (this.landed && (starts || other));
      if (next || starts || other) {
        const ago = takeoff === null ? 0 : secondsBetween(takeoff, zulu);
        this.dark =
          now !== null && !isSunAbove(SUN_DEEP, points[0], now - ago * 1000);
        this.takeoff = takeoff;
      }
      if (next) {
        this.flight = flight;
        this.landed = false;
        this.noted = false;
      }
      if (!this.noted) {
        this.noted = true;
        const says = sun ? sunParts(sun).join(", ") : "by day";
        const text =
          now === null
            ? "MSFS tells no date"
            : new Date(lands).toISOString().slice(0, 16) + "Z: " + says;
        keepNotes(["the sun at the landing: " + text], false);
      }
      return sun && Object.assign(sun, { late: sun.night && !this.dark });
    }
  }

  /** What the page says of sun, in parts, below where the aircraft lands. */
  function sunParts(/** @type {SunThen} */ { set, at, min, night }) {
    if (at === null) {
      return ["Polar night"];
    }
    const off = timeText(Math.abs(min) * 60);
    return [
      (set ? "Sunset " : "Sunrise ") + zuluText(at),
      (min === 0
        ? "lands right then"
        : "lands " + off + (min < 0 ? " before" : " after")) +
        (night ? ", at night" : ""),
    ];
  }

  /**
   * sun as the HTML of a line of the page, in amber where a VFR flight begun
   * before the night lands in it.
   * @param {SunThen | null | undefined} sun
   * @param {ServerRoute} route
   */
  function sunHtml(sun, route) {
    return sun
      ? '<div class="sdc-alternate' +
          (sun.late && route.vfr ? " sdc-warn" : "") +
          '">' +
          listHtml(sunParts(sun)) +
          "</div>"
      : "";
  }

  /**
   * What looks at the flight each second, see Sender.tick: the FIS where the
   * aircraft flies, when to change tanks, whether the fuel runs low, when to
   * begin the descent, and the sun at the landing.
   */
  class FlightWatch {
    /** @param {(text: string, style: string) => unknown} notify */
    constructor(notify) {
      this.fis = new FlightFis();
      this.tanks = new TankWatch(notify);
      this.fuel = new FuelAlerts(notify);
      this.descent = new DescentCall(notify);
      this.sun = new SunWatch();
    }
  }
