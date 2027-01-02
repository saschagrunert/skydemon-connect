  // ---- The descent called ------------------------------------------------

  // The pilot is told of the last descent from CALL_S seconds before it is to
  // begin, but for the last CALL_LAST_S, and that it has been due for DUE_S,
  // as many begin it a little late: none of less than CALL_FT, as in a circuit.
  const CALL_S = 120;
  const CALL_LAST_S = 30;
  const DUE_S = 60;
  const CALL_FT = 500;

  /**
   * The descent to where the trip ends, to, as the drawing of it tells it, see
   * TripDrawing.sayNext: in how many seconds it begins, sec, 0 once it is due,
   * and what it takes, says, "" where the elevation there isn't known.
   * @typedef {{ to: string, sec: number, says: string }} DescentAhead
   */

  /**
   * The descent ahead of the aircraft that flies d by live, level, see
   * DescentAhead. Null without one of CALL_FT, past the final approach fix of
   * approach, the one shown, or where the drawing tells no rate either: in the
   * last mile, or steeper than mostFpm.
   * @param {RouteDetails | null} d
   * @param {Live | null} live
   * @param {ApproachShown | null} approach
   * @returns {DescentAhead | null}
   */
  function descentAhead(d, live, approach) {
    const flying =
      d && live && logsLive(live, d.route) ? flyingOf(d, live) : null;
    const path = flying && flying.ahead;
    if (
      !d ||
      !live ||
      !flying ||
      flying.does !== "level" ||
      !path ||
      path.length < 2 ||
      !descentOf(path) ||
      toRunway(flying, approach, live.gs, d.legs).final
    ) {
      return null;
    }
    const { from, to } = turnsOn(path).slice(-1)[0];
    const due = from[0] < DUE_NM;
    const finalFt = d.legs.toFt + CLEAR_FT;
    const high = due ? flying.altFt - finalFt : from[1] - to[1];
    const fpm = (high / (to[2] - from[2])) * 60;
    return high < CALL_FT ||
      to[0] < LAST_NM ||
      (flying.known && !(fpm <= mostFpm(d.route)))
      ? null
      : {
          to: flying.to,
          sec: due ? 0 : from[2],
          says: flying.known ? rateText(fpm) + " to " + goalText(finalFt) : "",
        };
  }

  /**
   * Tells the pilot, as a notification, when to begin the descent: two minutes
   * before, and once more where it has been due for a while. Each once a
   * flight to the same place, as ATC may hold the aircraft up there, or have
   * it go down in steps.
   */
  class DescentCall {
    /** @param {(text: string, style: string) => unknown} notify */
    constructor(notify) {
      this.notify = notify;
      this.startOver(0);
    }

    /** For the flight of number flight, the app's. */
    startOver(/** @type {number} */ flight) {
      this.flight = flight;
      // told is what the pilot was told of each place, by its name, and
      // dueSince since when by the sim's time the descent is due, null before.
      /** @type {Map<string, "soon" | "due">} */
      this.told = new Map();
      /** @type {number | null} */
      this.dueSince = null;
    }

    /**
     * Looks at the way down, each second, as descentAhead does, in the app's
     * flight of number flight. On the ground the next flight begins.
     * @param {RouteDetails | null} d
     * @param {Live | null} live
     * @param {ApproachShown | null} approach
     * @param {number} flight
     */
    look(d, live, approach, flight) {
      const does = live && live.trip ? live.trip.does : "";
      if (flight !== this.flight || does === "starts" || does === "landed") {
        this.startOver(flight);
      }
      const ahead = descentAhead(d, live, approach);
      if (!ahead || ahead.sec > 0) {
        this.dueSince = null;
      }
      if (!ahead) {
        return;
      }
      const { to, sec, says } = ahead;
      const told = this.told.get(to);
      if (sec === 0) {
        const now = simTime();
        const since = this.dueSince === null ? now : this.dueSince;
        this.dueSince = since;
        if (told !== "due" && now - since >= DUE_S) {
          this.tell("due", "Descend now", to, says);
        }
      } else if (!told && sec <= CALL_S && sec > CALL_LAST_S) {
        const min = Math.round(sec / 60);
        this.tell("soon", "Descend in " + min + " min", to, says);
      }
    }

    /**
     * @param {"soon" | "due"} what
     * @param {string} when
     * @param {string} to
     * @param {string} says
     */
    tell(what, when, to, says) {
      this.told.set(to, what);
      const text = when + (says ? ": " + says + " at " : " for ") + to;
      this.notify(text, "info");
      keepNotes(["descent: " + text], false);
    }
  }
