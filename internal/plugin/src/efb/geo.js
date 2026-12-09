  /**
   * The rhumb line from one point to the next, as SkyDemon's legs are:
   * { nm, track }, the track true, in degrees.
   */
  function rhumbLine(a, b) {
    const rad = Math.PI / 180;
    const phi1 = a.lat * rad;
    const phi2 = b.lat * rad;
    const dPhi = phi2 - phi1;
    let dLambda = (b.lon - a.lon) * rad;
    if (Math.abs(dLambda) > Math.PI) {
      dLambda -= Math.sign(dLambda) * 2 * Math.PI;
    }
    const dPsi = Math.log(
      Math.tan(Math.PI / 4 + phi2 / 2) / Math.tan(Math.PI / 4 + phi1 / 2),
    );
    const q = Math.abs(dPsi) > 1e-12 ? dPhi / dPsi : Math.cos(phi1);
    const m = Math.sqrt(dPhi * dPhi + q * q * dLambda * dLambda);
    const track = (Math.atan2(dLambda, dPsi) / rad + 360) % 360;
    return { nm: (m * EARTH_RADIUS_M) / METERS_PER_NM, track };
  }

  /** A true track as magnetic where the sim knows the variation, 1 to 360. */
  function magnetic(track, lat, lon) {
    let out = track;
    let mag = false;
    if (sdk.MagVar && typeof sdk.MagVar.get === "function") {
      const v = sdk.MagVar.get(lat, lon);
      if (Number.isFinite(v)) {
        out = track - v;
        mag = true;
      }
    }
    const deg = Math.round((out + 360) % 360);
    return { deg: deg === 0 ? 360 : deg, mag };
  }

  /** A position as SkyDemon's user waypoints show: N5122.8 E01156.5. */
  function position(p) {
    const part = (v, pos, neg, digits) => {
      // In tenths of minutes first, so that 59.96' becomes the next degree.
      const tenths = Math.round(Math.abs(v) * 600);
      const deg = Math.floor(tenths / 600);
      const min = ((tenths - deg * 600) / 10).toFixed(1);
      return (
        (v >= 0 || tenths === 0 ? pos : neg) +
        String(deg).padStart(digits, "0") +
        min.padStart(4, "0")
      );
    };
    return part(p.lat, "N", "S", 2) + " " + part(p.lon, "E", "W", 3);
  }
