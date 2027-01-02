/**
 * EasyVFR's sign-in and its NOTAMs, made up as its documentation has them, as no
 * test asks it.
 */
import { createHash } from "node:crypto";
import { answered } from "./pilot.js";

const AUTH = "https://auth.easyvfr.app/oauth/";
const API = "https://dynam.easyvfr.stream/api/public/v1/";

/** The example's day, in which its flight is. */
export const TODAY = "2026-06-20";

/** One NOTAM as a record, with what it has otherwise than most. */
export const notam = (number, locations, text, more = {}) => {
  const { code = "QFAXX", raw, low, high, itemD, area, ...own } = more;
  return {
    _id: `EDDZ${number.replace("/", "")}`,
    ...(low && { lowerLimit: low }),
    ...(high?.value && { upperLimit: high }),
    ...area,
    easyvfr: {
      kind: "notam",
      format: "airport",
      scopes: ["en-route"],
      validFrom: "2026-06-18T06:00:00Z",
      validUntil: "2026-07-02T14:00:00Z",
      ...(low && { lowerLimitText: `FL${low.value}` }),
      ...(high && {
        upperLimitText: high.value ? `FL${high.value}` : high,
      }),
      links: { map: `https://notambriefing.com/notam/${number}` },
      ...own,
      notam: {
        nof: "EDDZ",
        number,
        locations,
        qCode: code,
        itemE: raw ?? text.toUpperCase(),
        itemEReadable: text,
        ...(itemD && { itemD }),
      },
    },
  };
};

/** Those of the example's flight. */
export const SOME = [
  notam("A1111/26", "EDKB", "Taxiway B closed."),
  notam("A1112/26", "EDKB", "Runway 11/29 closed for grass cutting.", {
    code: "QMRLC",
    itemD: "SAT 1200-1300",
  }),
  notam("D2221/26", "EDGG", "Restricted area ED-R 99 active.", {
    code: "QRRCA",
    low: { value: 20, unit: 6, referenceDatum: 2 },
    high: "FL80",
    estimated: true,
  }),
  notam("D2222/26", "EDGG", "Airway L 603 not available.", {
    topics: ["ifr-only"],
  }),
  notam("D2223/26", "EDGG", "Military exercise.", {
    low: { value: 245, unit: 6, referenceDatum: 2 },
  }),
];

/** Whose they are, as long as it is: wider than any phone. */
const CREDIT =
  "© EasyVFR · NOTAMbriefing.com · DYNAM Data API · data from EUROCONTROL EAD and NM B2B, and from the offices of several countries";

/** An outline between meridians and parallels. */
export const outline = (west, south, east, north) => ({
  geometrySource: "feeder",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
  },
});

/** A circle around a place, as high and as wide as so many degrees of latitude. */
export const circle = (lon, lat, radius) => ({
  geometrySource: "qline_circle",
  geometry: {
    type: "Polygon",
    coordinates: [
      Array.from({ length: 37 }, (_, i) => {
        const turn = ((i % 36) * Math.PI) / 18;
        return [
          lon + (radius * Math.sin(turn)) / Math.cos((lat * Math.PI) / 180),
          lat + radius * Math.cos(turn),
        ];
      }),
    ],
  },
});

export const level = (value) => ({ value, unit: 6, referenceDatum: 2 });

/**
 * Some with an area on the example's way: an outline the flight is in, a circle
 * it goes through, one of nothing to look at, one above it, and a whole region's.
 */
export const AREAS = [
  notam("D3331/26", "EDGG", "Restricted area ED-R 99 active.", {
    code: "QRRCA",
    format: "area",
    low: level(20),
    high: level(80),
    area: outline(7.9, 50.1, 8.2, 50.5),
  }),
  notam("D3332/26", "EDGG", "Temporary restricted area for a display.", {
    code: "QRTCA",
    high: level(40),
    area: circle(7.5, 50.58, 0.07),
  }),
  notam("D3333/26", "EDGG", "Parachute jumping will take place.", {
    code: "QWPLW",
    high: level(100),
    area: circle(8.2, 50.3, 0.1),
  }),
  notam("D3334/26", "EDGG", "Danger area ED-D 98 active.", {
    code: "QRDCA",
    low: level(100),
    high: level(200),
    area: outline(7.3, 50.4, 7.8, 50.9),
  }),
  notam("D3335/26", "EDGG", "Temporary restricted areas of the region.", {
    code: "QRTCA",
    area: circle(8, 50, 1.5),
  }),
];

/** A briefing with these, as it would be told. */
export const briefing = (
  records,
  { isWhole = true, more = 0, credit = CREDIT, scope = "static" } = {},
) =>
  answered(
    JSON.stringify({
      format: "briefing-v1",
      title: "EDKB → EDFE",
      links: { map: "https://notambriefing.com/?briefing=1" },
      sections: [
        {
          id: "notams",
          title: "NOTAMs",
          items: records.map((record) => ({ record, why: ["On the route"] })),
        },
      ],
      receipt: {
        checkedAt: `${TODAY}T13:40:00Z`,
        complete: isWhole,
        counts: { airspaces: 0, notams: records.length + more },
        leftOut: { checklistNotams: 1 },
      },
      meta: {
        scope,
        attribution: {
          text: credit,
          url: "https://notambriefing.com",
        },
      },
    }),
    200,
  );

/**
 * An area as a record, by its number of EasyVFR's types: with a status, and when
 * it is active, each as "13:00-16:00" of the example's day.
 */
export const restricted = (code, type, area, more = {}) => {
  const { low, high, status, hours = [], ...mapping } = more;
  return {
    _id: `ED${code}`,
    name: `${code} MADE-UP`,
    type,
    ...(low && { lowerLimit: low }),
    ...(high && { upperLimit: high }),
    ...area,
    geometrySource: "airspace",
    easyvfr: {
      kind: "airspace",
      designator: code,
      lowerLimitText: low ? `FL${low.value}` : "GND",
      upperLimitText: high ? `FL${high.value}` : "UNL",
      links: { map: `https://notambriefing.com/airspace/${code}` },
      ...(status && {
        dynamicAirspaceMapping: {
          status,
          activations: hours.map((one) => activation(one)),
          ...mapping,
        },
      }),
    },
  };
};

/** A time an area is active in, with what it has otherwise than most. */
export function activation(hours, more = {}) {
  const [start, end] = hours.split("-").map((at) => `${TODAY}T${at}:00Z`);
  return { start, end, source: "aup", role: "activation", ...more };
}

/** A page of areas, and where the next one is. */
export const found = (records, nextCursor = undefined) =>
  answered(
    JSON.stringify({
      data: records,
      page: { limit: 100, ...(nextCursor && { nextCursor }) },
      meta: { scope: "dynam" },
    }),
    200,
  );

/** A word of why not. */
export const refused = (status, code) =>
  answered(
    JSON.stringify({ status, code, detail: "", retryable: false }),
    status,
  );

/**
 * EasyVFR as a browser test's answer: its sign-in page lets the pilot in at
 * once, or not, by enter. Each access is another one, and with one that isn't
 * the newest nothing comes.
 */
export class EasyVFR {
  /** What was asked for, as it came. */
  asked = [];
  /** The grants given, by their type. */
  grants = [];
  revoked = [];
  /** What a briefing is answered with. */
  brief = () => briefing(SOME);
  /** What was asked for of areas, and what it is answered with. */
  looked = [];
  find = () => found([]);
  /** What the sign-in page does: sends the pilot back with these. */
  enter = () => ({ code: "c1" });
  /** What a grant is refused with, null for none. */
  refuse = () => null;
  /** How long it takes for a grant, ms. */
  takes = 0;
  #challenge = "";
  #renew = "";
  #access = "";

  answer(request) {
    const url = request.url();
    if (request.method() === "OPTIONS") {
      return this.#allowed();
    }
    if (url.startsWith(`${AUTH}authorize?`)) {
      return this.#authorize(new URL(url).searchParams);
    }
    const sent = request.postData() ?? "";
    if (url === `${AUTH}token`) {
      const given = this.#grant(new URLSearchParams(sent));
      return new Promise((resolve) => setTimeout(resolve, this.takes, given));
    }
    if (url === `${AUTH}revoke`) {
      this.revoked.push(new URLSearchParams(sent).get("token"));
      return answered("{}", 200);
    }
    const what = url.startsWith(API) && url.slice(API.length);
    if (what !== "briefings" && what !== "features/query") {
      return null;
    }
    if (request.headers().authorization !== `Bearer ${this.#access}`) {
      return refused(401, "invalid_token");
    }
    const body = JSON.parse(sent);
    if (what === "features/query") {
      this.looked.push(body);
      return this.find(body);
    }
    this.asked.push(body);
    return this.brief(body);
  }

  /** Has the access given last be worth nothing any more. */
  expire() {
    this.#access = "";
  }

  #allowed() {
    return {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "Content-Type,Authorization,Accept",
        "access-control-allow-methods": "GET,POST,OPTIONS",
      },
    };
  }

  #authorize(asked) {
    this.#challenge = asked.get("code_challenge");
    this.scope = asked.get("scope");
    const back = new URL(asked.get("redirect_uri"));
    this.back = back.href;
    for (const [name, value] of Object.entries({
      state: asked.get("state"),
      ...this.enter(),
    })) {
      back.searchParams.set(name, value);
    }
    // Not by a redirect, which Playwright doesn't follow for an answer made up.
    return {
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><title>EasyVFR</title><a href="${back.href.replaceAll("&", "&amp;")}">Allow</a>`,
    };
  }

  #grant(given) {
    const type = given.get("grant_type");
    this.grants.push(type);
    const no = this.refuse(type);
    if (no) {
      return no;
    }
    const hash = createHash("sha256")
      .update(given.get("code_verifier") ?? "")
      .digest("base64url");
    const isRight =
      type === "refresh_token"
        ? given.get("refresh_token") === this.#renew
        : given.get("code") === "c1" &&
          hash === this.#challenge &&
          given.get("redirect_uri") === this.back;
    if (!isRight) {
      return answered(JSON.stringify({ error: "invalid_grant" }), 400);
    }
    const number = this.grants.length;
    this.#access = `access-${number}`;
    this.#renew = `renew-${number}`;
    return answered(
      JSON.stringify({
        access_token: this.#access,
        refresh_token: this.#renew,
        expires_in: 3600,
        token_type: "Bearer",
      }),
      200,
    );
  }
}
