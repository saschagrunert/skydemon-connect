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
