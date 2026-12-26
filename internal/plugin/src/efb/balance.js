  // ---- The balance as planned --------------------------------------------

  // The drawing, in the EFB's px: how high it is, how far the envelope is from
  // its top and its bottom, where the weight and the ends are named, and how
  // far a flight beyond the envelope is from its sides at least, of how wide
  // the envelope is.
  const ENVELOPE_PX = 196;
  const ENVELOPE_ENDS_PX = 30;
  const ENVELOPE_BESIDE = 0.03;
  // Its text, of the page's: what the limits are, and the flight's places.
  const ENVELOPE_TEXT = 0.7143;
  const PLACE_TEXT = 0.7857;
  // How far a place's name is from its middle, two names from each other, and
  // a name from the limits above and below it and from the drawing's top.
  // Places closer than ONE_PLACE_PX are drawn as one.
  const PLACE_PX = 22;
  const NAMES_PX = 26;
  const NAME_TOP_PX = 16;
  const NAME_LEAST_PX = 12;
  const ONE_PLACE_PX = 17;

  /**
   * A route's balance as SkyDemonConnect answered it, of the route of the ID.
   * @typedef {{ id: string, answer: BalanceAnswer }} RouteBalance
   */

  /**
   * Asks SkyDemonConnect for the balance of the newest route, see
   * serveBalance in routeserver, once for each save of it, for each change of
   * its aircraft and for each elevation the sim tells of its ends: what it
   * answered is in balance.
   * Without an answer there is none, and it is asked again.
   */
  class BalanceAsker {
    constructor() {
      /** @type {Subject<RouteBalance | null>} */
      this.balance = emptySubject();
      // asked: what it was asked for last, "" for nothing, retryAt from when
      // on it is again, Infinity while it isn't, and waitMs how long it
      // waited, longer each time, as for the facilities of a route.
      this.asked = "";
      this.retryAt = Infinity;
      this.waitMs = 0;
      // olderBy: the version of a SkyDemonConnect that doesn't know the
      // request, null without: no more is asked of that.
      /** @type {string | null} */
      this.olderBy = null;
    }

    /**
     * Asks for the balance of d's route where it wasn't yet, of the
     * SkyDemonConnect of version. A route without fuel and payload has none.
     * What was answered for the same route stays until the next answer.
     * @param {RouteDetails | null} d
     * @param {string} version
     */
    follow(d, version) {
      if (
        !d ||
        (d.route.loads || []).length === 0 ||
        this.olderBy === version
      ) {
        return;
      }
      const { id, savedAt, aircraftKey } = d.route;
      const { fromFt, toFt } = d.legs;
      const asked = JSON.stringify([id, savedAt, aircraftKey, fromFt, toFt]);
      const again = asked === this.asked;
      if (again && Date.now() < this.retryAt) {
        return;
      }
      this.asked = asked;
      this.retryAt = Infinity;
      this.waitMs = again ? this.waitMs : 0;
      const ends = { [FROM_PARAM]: fromFt, [TO_PARAM]: toFt };
      const query = Object.keys(ends).map(
        (name) => "&" + name + "=" + Math.round(ends[name]),
      );
      const url =
        BALANCE_URL + "?" + ROUTE_PARAM + "=" + queryValue(id) + query.join("");
      askBalance(url).then(({ answer, why, older, lasts }) => {
        if (older) {
          this.olderBy = version;
        }
        // Not when another was asked for meanwhile.
        if (this.asked !== asked) {
          return;
        }
        if (why !== "") {
          this.failed(why, lasts);
        }
        this.show(answer && { id, answer });
      });
    }

    /** Has balance shown, unless it is as it is. */
    show(/** @type {RouteBalance | null} */ balance) {
      if (JSON.stringify(balance) !== JSON.stringify(this.balance.get())) {
        this.balance.set(balance);
      }
    }

    /**
     * Has it asked again later, but where that would tell the same, lasts.
     * Logged as it first fails.
     * @param {string} why
     * @param {boolean} lasts
     */
    failed(why, lasts) {
      if (this.waitMs === 0) {
        console.log("[SkyDemonConnect] no balance: " + why);
      }
      if (!lasts) {
        this.waitMs = Math.min(
          this.waitMs * 2 || LOOKUP_RETRY_MS,
          LOOKUP_RETRY_MAX_MS,
        );
        this.retryAt = Date.now() + this.waitMs;
      }
    }

    /**
     * What there is to say of route's balance before the takeoff, see
     * balanceWarning.
     * @param {ServerRoute} route
     */
    warning(route) {
      return balanceWarning(balanceFor(this.balance.get(), route));
    }
  }

  /**
   * What SkyDemonConnect answers at url, see BALANCE_URL: answer, null
   * without, and then why, whether it is an older one, which doesn't know the
   * request, and whether to ask again would tell the same, lasts. Never fails.
   * @param {string} url
   * @returns {Promise<{ answer: BalanceAnswer | null, why: string, older: boolean, lasts: boolean }>}
   */
  async function askBalance(url) {
    try {
      const { resp, body, proven } = await fetchProven(url);
      const known = proven && resp.status !== 404 && resp.status !== 405;
      const said = known && resp.ok ? JSON.parse(body) || {} : {};
      if ("balance" in said) {
        const answer = {
          balance: said.balance || null,
          missing: textOf(said.missing),
        };
        return { answer, why: "", older: false, lasts: true };
      }
      const older = !known || resp.ok;
      return {
        answer: null,
        why:
          "HTTP " +
          resp.status +
          (older ? ", this SkyDemonConnect tells none" : ""),
        older,
        // Of a route that is gone, 409, or as SkyDemon routes are off, not.
        lasts: older || resp.status === 400,
      };
    } catch (e) {
      return { answer: null, why: errorText(e), older: false, lasts: false };
    }
  }

  /**
   * The answer of balance where it is route's, null without.
   * @param {RouteBalance | null} balance
   * @param {ServerRoute | null} route
   */
  function balanceFor(balance, route) {
    return balance && route && balance.id === route.id ? balance.answer : null;
  }

  /**
   * What the status line says before the takeoff of a balance outside its
   * envelope, "" for nothing.
   * @param {BalanceAnswer | null} answer
   */
  function balanceWarning(answer) {
    const warn = answer && answer.balance && answer.balance.warn;
    return warn ? "Before takeoff: " + warn : "";
  }

  // How the words of a balance look, by its tone.
  const BALANCE_TONES = { ok: "", warn: "sdc-warn", bad: "sdc-low" };

  /**
   * The balance among the figures of the fuel and payload, see fuelHeadHtml,
   * where there is room for a fourth: its margin is below it.
   * @param {BalancePicture} b
   * @returns {Figure}
   */
  function balanceFigure(b) {
    const tone = b.state === "later" ? "" : BALANCE_TONES[b.tone];
    const [value, note] = b.brief.map(escapeHtml);
    return {
      label: "Balance",
      value: tone ? '<span class="' + tone + '">' + value + "</span>" : value,
      note,
      cls: "sdc-roomy",
    };
  }

  /**
   * The balance where there is no room for its figure, see balanceFigure,
   * where it is outside, as HTML, else "".
   * @param {BalancePicture} b
   */
  function balanceLine(b) {
    return b.state === "outside"
      ? '<div class="sdc-low sdc-tightly">Balance ' +
          escapeHtml(b.says) +
          "</div>"
      : "";
  }

  /**
   * The balance in words, as HTML: when or where, and what is so there.
   * @param {BalancePicture} b
   */
  function balanceSaid(b) {
    return (
      '<div class="sdc-grow sdc-dim">' +
      escapeHtml(b.where) +
      '</div><div class="sdc-rest ' +
      BALANCE_TONES[b.tone] +
      '">' +
      escapeHtml(b.says) +
      "</div>"
    );
  }

  /**
   * What a tap on the balance opens, as HTML: the aircraft at the takeoff, at
   * the landing and without fuel, each with its mark in the drawing where that
   * is drawn, its mass, its arm and the limits at that mass, and what they are
   * worked out with.
   * @param {BalancePicture} b
   * @param {boolean} drawn
   */
  function balanceTable(b, drawn) {
    const colour = (/** @type {BalancePlace} */ at) =>
      at.out ? DRAW.red : DRAW.white;
    const ring = {
      fill: "none",
      stroke: colour(b.landing),
      "stroke-width": 3.5,
    };
    /** @type {[string, BalancePlace, Record<string, string | number>][]} */
    const rows = [
      ["Takeoff", b.takeoff, { r: 7, fill: colour(b.takeoff) }],
      ["Landing", b.landing, Object.assign({ r: 6 }, ring)],
      ["No fuel", b.noFuel, { r: 4, fill: DRAW.grey }],
    ];
    const key = (at) =>
      '<svg class="sdc-key" viewBox="0 0 18 18">' +
      marksHtml([{ tag: "circle", at: Object.assign({ cx: 9, cy: 9 }, at) }]) +
      "</svg>";
    const cell = (/** @type {number} */ v, /** @type {boolean} */ out) =>
      "<td" + (out ? ' class="sdc-low"' : "") + ">" + thousands(v) + "</td>";
    return (
      '<table class="sdc-table sdc-arms"><tr class="sdc-label"><td></td>' +
      "<td>kg</td><td>mm</td><td>Limits, mm</td></tr>" +
      rows
        .map(
          ([name, { kg, mm, limits, outMm, outKg }, mark]) =>
            "<tr><td>" +
            (drawn ? key(mark) : "") +
            name +
            "</td>" +
            cell(kg, outKg) +
            cell(mm, outMm) +
            "<td>" +
            limits.map(thousands).join(" to ") +
            "</td></tr>",
        )
        .join("") +
      '</table><div class="sdc-hint">' +
      escapeHtml(b.note) +
      "</div>"
    );
  }

  /**
   * b drawn in room, whole with the way on until no fuel is left, null where
   * nothing is drawn.
   * @param {BalancePicture} b
   * @param {boolean} whole
   * @param {Room | null} room
   * @returns {Drawing | null}
   */
  function envelopeOf(b, whole, room) {
    return room ? new EnvelopeDrawing(b, whole, room).drawing() : null;
  }

  /**
   * An aircraft's envelope, its arm to the right and its mass upwards, with
   * the flight in it: the limit that counts is bold, with a line from there to
   * where the flight is nearest to it, or the furthest beyond it.
   */
  class EnvelopeDrawing {
    /**
     * @param {BalancePicture} b
     * @param {boolean} whole
     * @param {Room} room
     */
    constructor(b, whole, room) {
      this.b = b;
      this.room = room;
      this.rests = whole || b.state === "later";
      this.small = Math.max(ENVELOPE_TEXT * room.font, DRAW_TEXT_PX);
      this.named = Math.max(PLACE_TEXT * room.font, DRAW_TEXT_PX);
      const flown = b.way.reduce(
        (all, part) => all.concat(part.at),
        /** @type {ArmAndMass[]} */ ([]),
      );
      const dry = b.rest[b.rest.length - 1];
      const edge = b.outline.map((p) => p[0]);
      const places = flown.concat(this.rests ? [dry] : []);
      const arms = places.map((p) => p[0]);
      const beside = ENVELOPE_BESIDE * (Math.max(...edge) - Math.min(...edge));
      this.fromMM = Math.min(...edge, Math.min(...arms) - beside);
      this.toMM = Math.max(...edge, Math.max(...arms) + beside);
      const masses = b.outline.concat(places).map((p) => p[1]);
      this.fromKg = Math.min(...masses);
      this.toKg = Math.max(...masses);
      this.takeoff = this.spot(flown[0]);
      this.landing = this.spot(flown[flown.length - 1]);
      this.dry = this.spot(dry);
      // The names stand on the side away from the limit that counts.
      this.upright = b.limit === "forward" || b.limit === "aft";
      this.left = this.upright
        ? b.limit === "aft"
        : this.takeoff[0] > room.w / 2;
      /** @type {Mark[]} */
      this.marks = [];
    }

    /** Where a place is in the drawing: 3 px within, as wide as lines are. */
    spot(/** @type {ArmAndMass} */ [mm, kg]) {
      const { fromMM, toMM, fromKg, toKg } = this;
      const high = ENVELOPE_PX - 2 * ENVELOPE_ENDS_PX;
      return [
        3 + ((mm - fromMM) / (toMM - fromMM)) * (this.room.w - 6),
        ENVELOPE_ENDS_PX + ((toKg - kg) / (toKg - fromKg)) * high,
      ];
    }

    drawing() {
      const { b } = this;
      this.drawEnvelope();
      this.drawWay();
      this.drawPlaces();
      this.nameEnds();
      this.namePlaces();
      return {
        w: this.room.w,
        h: ENVELOPE_PX,
        scale: this.room.scale,
        label: "Balance: " + b.says + ", " + b.where,
        marks: this.marks,
      };
    }

    /**
     * A line along places, see lineMark.
     * @param {ArmAndMass[]} places
     * @param {string} stroke
     * @param {number} width
     * @param {Record<string, string>} [more]
     */
    line(places, stroke, width, more) {
      this.marks.push(
        lineMark(
          places.map((p) => this.spot(p)),
          stroke,
          width,
          Object.assign({ "stroke-linecap": "round" }, more),
        ),
      );
    }

    /**
     * @param {number[]} spot
     * @param {number} r
     * @param {string} fill
     * @param {Record<string, string | number>} [more]
     */
    dot([cx, cy], r, fill, more) {
      const at = Object.assign({ cx, cy, r, fill }, more);
      this.marks.push({ tag: "circle", at });
    }

    text(x, y, text, fill, anchor, size) {
      this.marks.push(textMark(x, y, [[text, fill]], anchor, size));
    }

    drawEnvelope() {
      const { outline, cut, edge, ruler } = this.b;
      // Cut below what is of no use: without a line there, as it is no limit.
      const all = lineOf(outline.map((p) => this.spot(p))) + "Z";
      this.marks.push({ tag: "path", at: { d: all, fill: DRAW.room } });
      this.line(cut ? outline : outline.concat([outline[0]]), DRAW.grey, 2);
      this.line(edge, DRAW.white, 5);
      this.line(ruler, DRAW.white, 2);
    }

    /** Its way, red beyond a limit, and until no fuel is left. */
    drawWay() {
      const { way, rest } = this.b;
      if (this.rests) {
        this.line(rest, this.restColour(DRAW.grey), 3, {
          "stroke-dasharray": "3 8",
        });
      }
      for (const { past, at } of way) {
        this.line(at, past ? DRAW.red : DRAW.sky, 5);
      }
    }

    /** What is said of the way after the landing: amber where that is told. */
    restColour(/** @type {string} */ quiet) {
      return this.b.state === "later" ? DRAW.amber : quiet;
    }

    /**
     * A dot for the takeoff and a ring for the landing, or, where they are too
     * close for that, a ring around both with the dot in it.
     */
    drawPlaces() {
      const { b, takeoff, landing } = this;
      const colour = (/** @type {BalancePlace} */ at) =>
        at.out ? DRAW.red : DRAW.white;
      const [x, y] = [landing[0] - takeoff[0], landing[1] - takeoff[1]];
      if (Math.sqrt(x * x + y * y) < ONE_PLACE_PX) {
        // Of some length, as an engine may leave out a line without.
        const both = [takeoff, [landing[0] + 0.1, landing[1]]];
        const round = { "stroke-linecap": "round" };
        this.marks.push(
          lineMark(both, DRAW.card, 27, round),
          lineMark(both, colour(b.landing), 22, round),
          lineMark(both, DRAW.card, 14, round),
        );
        this.dot(takeoff, 5, colour(b.takeoff));
      } else {
        this.dot(landing, 9, DRAW.card, {
          stroke: colour(b.landing),
          "stroke-width": 4,
        });
        this.dot(takeoff, 9, colour(b.takeoff), {
          stroke: DRAW.card,
          "stroke-width": 3,
        });
      }
      if (this.rests) {
        this.dot(this.dry, 5, this.restColour(DRAW.grey));
      }
    }

    /** What the most mass is, and which way is forward. */
    nameEnds() {
      const { small } = this;
      const { outline, topKg } = this.b;
      const { w } = this.room;
      const { pale } = DRAW;
      const xs = (kg) =>
        outline.filter((p) => p[1] === kg).map((p) => this.spot(p)[0]);
      const top = xs(topKg);
      const most = thousands(topKg) + NBSP + "kg";
      const [start, end] = [Math.min(...top), Math.max(...top)];
      const anchor = this.mostAt(start, end, wideAs(most, small));
      if (anchor) {
        const x = anchor === "start" ? start : end;
        this.text(x, this.topY() - 9, most, pale, anchor, small);
      }
      const foot = xs(Math.min(...outline.map((p) => p[1])));
      const y = ENVELOPE_PX - 4;
      const from = Math.max(0, Math.min(...foot) - 3);
      this.text(from, y, "Forward", pale, "start", small);
      const to = Math.min(w, Math.max(...foot) + 3);
      this.text(to, y, "Aft", pale, "end", small);
    }

    /**
     * At which end of the envelope's top, from start to end, the most mass is
     * named, so wide: on the side of the names, but, where they are above it,
     * too heavy, clear of them, "" where neither end is.
     */
    mostAt(
      /** @type {number} */ start,
      /** @type {number} */ end,
      /** @type {number} */ wide,
    ) {
      const { left, takeoff, landing, named } = this;
      const ends = left ? ["start", "end"] : ["end", "start"];
      if (this.b.limit !== "heavy") {
        return ends[0];
      }
      const names = PLACE_PX + wideAs("Takeoff", named);
      const from = Math.min(takeoff[0], landing[0]) - (left ? names : 14);
      const to = Math.max(takeoff[0], landing[0]) + (left ? 14 : names);
      return (
        ends.find((at) =>
          at === "start" ? start + wide < from : end - wide > to,
        ) || ""
      );
    }

    /** The height of the most mass. */
    topY() {
      const { outline, topKg } = this.b;
      return this.spot([outline[0][0], topKg])[1];
    }

    /**
     * The heights of the names of the takeoff and the landing, which is below:
     * clear of each other, of the envelope's top and of what is below its foot,
     * above its top where the aircraft is too heavy.
     */
    nameHeights() {
      const top = this.topY();
      const { limit, edge } = this.b;
      let from = this.takeoff[1];
      let to = this.landing[1];
      if (to - from < NAMES_PX) {
        const middle = (from + to) / 2;
        from = middle - NAMES_PX / 2;
        to = middle + NAMES_PX / 2;
      }
      if (this.upright && from < top + NAME_TOP_PX) {
        from = top + NAME_TOP_PX;
        to = Math.max(to, from + NAMES_PX);
      }
      const most = this.upright
        ? ENVELOPE_PX - ENVELOPE_ENDS_PX - 4
        : this.spot(edge[0])[1] - NAME_TOP_PX;
      const over = Math.max(0, to - most);
      from = Math.min(from, most - NAMES_PX);
      to -= over;
      if (limit === "heavy" && from < NAME_LEAST_PX) {
        from = NAME_LEAST_PX;
        to = Math.max(to, from + NAMES_PX);
        // No room for both above it.
        to = to > top - 14 ? top + 18 : to;
      }
      return [from, to];
    }

    /**
     * How far to the right the limit that counts is where a name is, whose
     * middle is at y: -Infinity but for the forward one, which goes up to the
     * right.
     */
    forwardAt(/** @type {number} */ y) {
      const { limit, edge } = this.b;
      if (limit !== "forward") {
        return -Infinity;
      }
      const over = y - this.named / 2;
      const spots = edge.map((p) => this.spot(p));
      const xs = spots.filter((spot) => spot[1] >= over).map((spot) => spot[0]);
      spots.slice(1).forEach(([x, high], i) => {
        const [before, low] = spots[i];
        if (high < over && low > over) {
          xs.push(before + ((low - over) / (low - high)) * (x - before));
        }
      });
      return Math.max(...xs);
    }

    /**
     * The names of the takeoff, the landing and, with the way on after it, the
     * aircraft without fuel, beside their marks and clear of the limit that
     * counts.
     */
    namePlaces() {
      const { b, takeoff, landing, left, named } = this;
      const heights = this.nameHeights();
      const limit = this.aftX();
      const xs = [takeoff[0], landing[0]].map((x, i) =>
        left
          ? Math.min(x, limit + 4) - PLACE_PX
          : Math.max(x + PLACE_PX, this.forwardAt(heights[i]) + 8),
      );
      if (heights[1] - heights[0] < 40) {
        xs.fill(left ? Math.min(...xs) : Math.max(...xs));
      }
      /** @type {[string, BalancePlace][]} */ ([
        ["Takeoff", b.takeoff],
        ["Landing", b.landing],
      ]).forEach(([name, { out }], i) =>
        this.text(
          xs[i],
          heights[i] + named * 0.36,
          name,
          out ? DRAW.red : DRAW.white,
          left ? "end" : "start",
          named,
        ),
      );
      if (this.rests) {
        this.nameRest(xs, heights);
      }
    }

    /** How far to the left the aft limit is, Infinity unless it counts. */
    aftX() {
      const { limit, edge } = this.b;
      return limit === "aft"
        ? Math.min(...edge.map((p) => this.spot(p)[0]))
        : Infinity;
    }

    /**
     * The name of the aircraft without fuel, unless it is too close to those of
     * the takeoff and the landing, which begin or end at xs, at their heights.
     */
    nameRest(/** @type {number[]} */ xs, /** @type {number[]} */ heights) {
      const { left, named } = this;
      const [x, y] = this.dry;
      const aft = this.aftX();
      const beyond = x > aft;
      const from = Math.max(x + 14, this.forwardAt(y) + 8);
      const right =
        from + named * 4 < Math.min(this.room.w, beyond ? Infinity : aft);
      const at = right ? from : Math.min(x - 14, beyond ? aft - 12 : Infinity);
      const wide = wideAs("Landing", named);
      const middle = at + (right ? wide : -wide) / 2;
      const close = xs.some(
        (end, i) =>
          Math.abs(y - heights[i]) <= 24 &&
          Math.abs(middle - end - (left ? -wide : wide) / 2) <= wide,
      );
      if (close) {
        return;
      }
      const low = y > ENVELOPE_PX - ENVELOPE_ENDS_PX - 12;
      this.text(
        at,
        y + (low ? 4 : named * 0.36),
        "No fuel",
        this.restColour(DRAW.dim),
        right ? "start" : "end",
        named,
      );
    }
  }
