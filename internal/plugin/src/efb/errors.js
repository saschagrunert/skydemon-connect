  // What pilots are told of a failure of the app's own code, rather than
  // of MSFS's, whose details go to the console.
  const OWN_ERROR_TEXT = "an error of this app";

  /** e, marked as a failure of the app's own code: see OWN_ERROR_TEXT. */
  function ownError(e) {
    const out = e && typeof e === "object" ? e : new Error(String(e));
    out.own = true;
    return out;
  }

  // What pilots are told when reading the aircraft's tanks, stations or
  // weights failed: MSFS's SimVars, or the app's code working on them.
  const READ_ERROR_TEXT = "the aircraft can't be read";

  /** What fn returns, a failure of it marked as one reading the aircraft. */
  function reading(fn) {
    try {
      return fn();
    } catch (e) {
      const out = e && typeof e === "object" ? e : new Error(String(e));
      out.reading = true;
      throw out;
    }
  }

  /**
   * A Sender's facs before a lookup: the sim's facilities at a route's
   * points, by its ID, by the names of its points it first came with,
   * see pointNames, looked up again from retryAt on if not 0, waitMs
   * after the failure before; result is found's once there.
   * @typedef {{ id: string | null, names: (string | undefined)[] | null, found: Promise<FacilitiesFound> | null, retryAt: number, waitMs: number, result: FacilitiesFound | null }} RouteFacilities
   */

  /**
   * No facilities looked up yet: see RouteFacilities.
   * @returns {RouteFacilities}
   */
  function noFacilities() {
    return {
      id: null,
      names: null,
      found: null,
      retryAt: 0,
      waitMs: 0,
      result: null,
    };
  }

  /**
   * SkyDemonConnect's answer to a POST to url, of body, without one for
   * undefined, within ms: its status, and its text, as it is and trimmed,
   * said. Only one proven to be SkyDemonConnect's: another is an error
   * for the pilot, logged by what, the console's name of the request. It
   * throws as fetchWithin does without an answer.
   * @param {string} url
   * @param {string} what
   * @param {number} ms
   * @param {string} [body]
   */
  async function postProven(url, what, ms, body) {
    /** @type {RequestInit} */
    const options = { method: "POST", headers: { [FILE_HEADER]: "1" } };
    if (body !== undefined) {
      options.body = body;
    }
    const asked = await fetchProven(url, options, ms);
    const status = asked.resp.status;
    if (!asked.proven) {
      console.error(
        "[SkyDemonConnect] " +
          what +
          ": HTTP " +
          status +
          " without SkyDemonConnect's proof",
      );
      throw pilotError("another program or an older SkyDemonConnect answers");
    }
    return {
      status,
      ok: asked.resp.ok,
      body: asked.body,
      said: asked.body.trim(),
    };
  }

  /**
   * The error for the pilot of an answer of postProven's that refuses,
   * why as SkyDemonConnect says it, logged by what.
   * @param {{ status: number, said: string }} answer
   * @param {string} what
   */
  function refusedError(answer, what) {
    console.error("[SkyDemonConnect] " + what + ": HTTP " + answer.status);
    return pilotError(answer.said || "SkyDemonConnect refused it");
  }

  /**
   * The JSON of an answer of postProven's: an error for the pilot, where
   * it can't be read, logged by what, or isn't what valid takes.
   * @param {{ body: string }} answer
   * @param {string} what
   * @param {(v: any) => boolean} [valid]
   * @returns {any}
   */
  function answerJson(answer, what, valid) {
    let v;
    try {
      v = JSON.parse(answer.body);
    } catch (e) {
      console.error("[SkyDemonConnect] " + what + ": " + errorText(e));
      throw pilotError("SkyDemonConnect's answer can't be read");
    }
    if (valid && !valid(v)) {
      throw pilotError("SkyDemonConnect's answer can't be read");
    }
    return v;
  }
