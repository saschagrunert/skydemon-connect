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
  // ---- end shared: names ----
