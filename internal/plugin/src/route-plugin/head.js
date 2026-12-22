/**
 * SkyDemonConnect's route plugin.
 *
 * A global plugin for Working Title's Garmin avionics in MSFS 2024: the MFD
 * of the G1000 NXi, both versions, v2 (target AS1000v2_MFD) and v1, the
 * copy of MSFS 2020's (AS1000_MFD); a GTC of the G3000 (WTG3000v2_GTC), the
 * left one that controls the MFD; and the first display of a G3X Touch
 * without an external navigator (G3XTouchv2). Every few seconds it asks
 * SkyDemonConnect on this PC for the route last saved in SkyDemon, and
 * loads it into the active flight plan: on the ground near its start
 * right away, otherwise, if saved during the flight, after asking. The G1000 is the one meant where the
 * comments say the G1000 or its MFD: the others do the same, but where an
 * avionics' part says otherwise, see avionicsOf.
 *
 * Plain JavaScript on purpose: it uses the avionics framework the avionics
 * already loaded (window.msfssdk, window.garminsdk, and the G3X Touch's
 * window.g3xtouch), so it needs no build.
 */
(function () {
  "use strict";

  const sdk = window.msfssdk;
  const garmin = window.garminsdk;
  if (!sdk || typeof sdk.registerPlugin !== "function" || !sdk.AvionicsPlugin) {
    console.error("[SkyDemonConnect] no avionics framework, plugin not loaded");
    reportStart("route-plugin", "no avionics framework, plugin not loaded");
    return;
  }
