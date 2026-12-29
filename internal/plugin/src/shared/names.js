  // ---- shared: names ----
  /**
   * A route's name on the MFD and in the EFB app's messages: DEP-DEST by
   * the sim's airports at its first and last point where both are, else
   * the name of its file.
   * @param {ServerRoute} route
   */
  function routeName(route, departure, destination) {
    return departure && destination
      ? ident(departure) + "-" + ident(destination)
      : route.name;
  }

  /** n of a thing, e.g. 1 point or 3 points. */
  function count(n, thing) {
    return n + " " + thing + (n === 1 ? "" : "s");
  }

  /**
   * That MSFS didn't find n points of a route yet, kept as user waypoints
   * or positions at their place, see facilitiesOf: 2 points not found yet,
   * or with bare, after a count of points, 2 not found yet.
   */
  function notFoundText(n, bare) {
    return (bare ? String(n) : count(n, "point")) + " not found yet";
  }

  /** Whether names or idents a and b are the same, trimmed, of any case. */
  function sameText(a, b) {
    const norm = (n) =>
      String(n || "")
        .trim()
        .toUpperCase();
    return norm(a) === norm(b);
  }

  /** Whether fac is the sim's VOR or NDB. */
  function navaidOf(fac) {
    const type = icaoType(fac);
    return !!fac && (type === "V" || type === "N");
  }

  /**
   * The name of fac, the sim's VOR or NDB, as its facility has it, e.g.
   * RODING of RDG: on one line, in the sim's own case, translated where
   * it is a key of the sim's texts, "TT:…", as the avionics show it; ""
   * for any other facility, none, a key without a text, and the ident
   * again, e.g. an NDB named DR. A key is no name also where the sim's
   * Utils, which translates it, isn't there, as it may not be in the EFB
   * app's instrument: SkyDemonConnect has no name of it either, as MSFS's
   * list of its VORs and NDBs, which names the points, has their idents
   * only, see docs/names.md.
   */
  function navaidName(fac) {
    if (!navaidOf(fac)) {
      return "";
    }
    const name = simText(fac.name);
    return sameText(name, ident(fac)) ? "" : name;
  }

  /**
   * A text of a facility of the sim's, e.g. its name, on one line, in
   * the sim's own case, translated where it is a key of the sim's texts,
   * "TT:…"; "" for none, and for a key without a text, also where the
   * sim's Utils, which translates it, isn't there, as it may not be in
   * the EFB app's instrument.
   */
  function simText(raw) {
    let text = String(raw || "");
    if (text.startsWith("TT:")) {
      text =
        typeof Utils !== "undefined" && typeof Utils.Translate === "function"
          ? String(Utils.Translate(text) || "")
          : "";
    }
    text = text.replace(/\s+/g, " ").trim();
    return text.startsWith("TT:") ? "" : text;
  }

  /**
   * The name in full of the station fac, the sim's VOR or NDB at p, a
   * point of a route: the name SkyDemonConnect gave p, e.g. openAIP's,
   * where it names p by fac's ident, so that one of another station there
   * isn't taken as fac's, or p has no ident, as a route of SkyDemon's own
   * names its points, else MSFS's of fac, see navaidName; the first
   * that isn't the ident again, "" without. The sim's name of p is its
   * ident, so that MSFS's goes in its place.
   * @param {ServerPoint | undefined} p
   */
  function navaidFullName(p, fac) {
    const id = ident(fac);
    const own =
      p && (!p.ident || sameText(p.ident, id)) ? String(p.name || "") : "";
    return [own, navaidName(fac)].find((n) => n && !sameText(n, id)) || "";
  }

  // The most characters of a station's name in the cockpit set-up's lines,
  // see navaidText: their text for SkyDemonConnect drops the lines that
  // don't fit, see setupDoneText, and the NAV and ADF lines come late.
  const STATION_NAME_MAX = 20;

  /**
   * The VOR or NDB fac, the sim's facility of one of the points of w's
   * route, as the cockpit set-up's lines name it: by its ident, and its
   * name in full, see navaidFullName, e.g. "RDG (RODING)", one longer than
   * STATION_NAME_MAX cut with an ellipsis; its ident alone without, e.g.
   * "DR". The MFD's line keeps the ident.
   * @param {SetupFor} w
   */
  function navaidText(w, fac) {
    const at = w.fixes.indexOf(fac);
    return stationText(at >= 0 ? w.route.points[at + 1] : undefined, fac);
  }

  /**
   * navaidText of fac, at p, a point of the route, undefined for none.
   * @param {ServerPoint | undefined} p
   * @param {any} fac
   */
  function stationText(p, fac) {
    const id = ident(fac);
    let name = navaidFullName(p, fac);
    if (name.length > STATION_NAME_MAX) {
      name = name.substring(0, STATION_NAME_MAX - 1).replace(/\s+$/, "") + "…";
    }
    return name ? id + " (" + name + ")" : id;
  }
  // ---- end shared: names ----
