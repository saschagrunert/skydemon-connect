  /**
   * The avionics whose route plugin loads the routes, as SkyDemonConnect's
   * header names them, e.g. the G3000, the G1000 for "1"; "" for none.
   */
  function avionicsLoading(header) {
    if (!header) {
      return "";
    }
    return header === "1" ? "G1000" : String(header);
  }

  // Where the avionics ask LOAD or KEEP, but for the MFD.
  const ASKED_ON = { G3000: "the left GTC", "G3X Touch": "its display" };

  // What the route plugin did with a route it won't load by itself where
  // the aircraft is, see pluginRouteText.
  const LEFT_STATES = ["kept", "closed", "old", "none", "emptied"];

  /**
   * What the page says of what the route plugin of avionics did with
   * route, called name, by its state, as routeserver.RouteStates has them,
   * and what the MFD said of it, text, with what to do: "" for no state,
   * e.g. while it loads the route or of an older plugin, or one unknown,
   * and for one it failed to load for good, for which the server doesn't
   * name the avionics: see Sender.pluginRoute.
   * @param {string} avionics
   * @param {string} state
   * @param {string} text
   * @param {ServerRoute} route
   * @param {string} name
   */
  function pluginRouteText(avionics, state, text, route, name) {
    const on = ASKED_ON[avionics] || "the MFD";
    switch (state) {
      case "loaded":
        return "The " + avionics + ": " + (text || name + " loaded");
      case "asked":
        return (
          "The " +
          avionics +
          " asks whether to load " +
          name +
          ": answer LOAD or KEEP on " +
          on
        );
      case "busy":
        return (
          name +
          " not loaded yet: first answer the " +
          avionics +
          "'s own question on " +
          on
        );
      case "unasked":
        return (text || name + " not offered") + ", trying again";
      case "kept":
      case "closed":
        return (
          name +
          " not loaded: you chose KEEP or closed the question. To load it, tap Load in the " +
          avionics
        );
      case "emptied":
        return (
          name +
          " no longer loaded: the " +
          avionics +
          " emptied its flight plan as its power went off. To load it, tap Load in the " +
          avionics
        );
      case "old":
        return (
          name +
          " not loaded: saved before this flight, " +
          startText(route) +
          ". To load it, tap Load in the " +
          avionics
        );
      case "none":
        return (
          "The " +
          avionics +
          " has no route for this flight: your newest, " +
          name +
          ", " +
          startText(route) +
          ". To use it, tap Load in the " +
          avionics
        );
      case "tooMany":
        return (
          name +
          " not loaded: too many points for the " +
          avionics +
          ". Split it in SkyDemon"
        );
    }
    return "";
  }
