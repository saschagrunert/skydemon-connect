/**
 * EasyVFR's sign-in and its NOTAMs, made up as its documentation has them, as no
 * test asks it.
 */
import { createHash } from "node:crypto";
import { answered } from "./pilot.js";

const AUTH = "https://auth.easyvfr.app/oauth/";
const BRIEFINGS = "https://dynam.easyvfr.stream/api/public/v1/briefings";

/** The example's day, in which its flight is. */
export const TODAY = "2026-06-20";

/** One NOTAM as a record, with what it has otherwise than most. */
export const notam = (number, locations, text, more = {}) => {
  const { code = "QFAXX", raw, low, high, itemD, ...own } = more;
  return {
    _id: `EDDZ${number.replace("/", "")}`,
    ...(low && { lowerLimit: low }),
    easyvfr: {
      kind: "notam",
      format: "airport",
      scopes: ["en-route"],
      validFrom: "2026-06-18T06:00:00Z",
      validUntil: "2026-07-02T14:00:00Z",
      ...(low && { lowerLimitText: `FL${low.value}` }),
      ...(high && { upperLimitText: high }),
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

/** A briefing with these, as it would be told. */
export const briefing = (
  records,
  { isWhole = true, more = 0, credit = CREDIT } = {},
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
        scope: "static",
        attribution: {
          text: credit,
          url: "https://notambriefing.com",
        },
      },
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
  /** What the sign-in page does: sends the pilot back with these. */
  enter = () => ({ code: "c1" });
  /** What a grant is refused with, null for none. */
  refuse = () => null;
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
      return this.#grant(new URLSearchParams(sent));
    }
    if (url === `${AUTH}revoke`) {
      this.revoked.push(new URLSearchParams(sent).get("token"));
      return answered("{}", 200);
    }
    if (url !== BRIEFINGS) {
      return null;
    }
    if (request.headers().authorization !== `Bearer ${this.#access}`) {
      return refused(401, "invalid_token");
    }
    const body = JSON.parse(sent);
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
