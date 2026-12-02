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
