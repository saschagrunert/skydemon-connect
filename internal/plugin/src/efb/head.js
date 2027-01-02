/**
 * SkyDemonConnect's EFB app.
 *
 * Every few seconds it asks SkyDemonConnect on this PC for the route last
 * saved in SkyDemon, and shows it: the aircraft, the legs with their
 * altitudes, tracks and distances, and the fuel and payload planned.
 *
 * It sends the route to the avionics as the EFB's Send to Avionics does,
 * the fallback for avionics without a plugin of their own, such as the
 * GNS 430 and 530 of MSFS 2024: on the ground near its start right away,
 * otherwise, if saved during the flight, when the pilot taps Send. In an
 * aircraft whose G1000, G3000 or G3X Touch runs SkyDemonConnect's route
 * plugin, which loads routes itself, the G1000's and the G3000's with
 * their altitudes, it sends nothing.
 *
 * On the ground, Load puts SkyDemon's fuel and payload into the aircraft:
 * the fuel spread over its tanks by their capacity, each payload onto the
 * aircraft's station of the same kind, e.g. the pilot's seat.
 *
 * File on VATSIM asks SkyDemonConnect to open VATSIM's flight plan form,
 * filled in with the route, in the browser on the PC, and Plan in SimBrief
 * SimBrief's dispatch page, for the pilot's own SimBrief account. Open in
 * Navigraph Charts has Charts make a flight of the route there.
 *
 * Create SkyDemon aircraft asks SkyDemonConnect to make a starter SkyDemon
 * aircraft of the aircraft in the sim, of its SimVars, in SkyDemonConnect's
 * own folder on the PC.
 *
 * Import latest SimBrief plan asks SkyDemonConnect to save the pilot's
 * latest SimBrief plan as a SkyDemon route on the PC, as its tray does,
 * which then comes here as the newest route.
 *
 * Use this route asks SkyDemonConnect to hand out another route of the
 * newest file, picked in the row of them, which then comes here too.
 *
 * Plain JavaScript like the route plugin: it uses the avionics framework
 * and the app registry the EFB already loaded (window.msfssdk,
 * window.EFB_API), so it needs no build. The EFB loads it as
 * efb_apps/<name>/<name>.js.
 */
(function () {
  "use strict";

  const sdk = window.msfssdk;
  const efb = window.EFB_API;
  if (!sdk || !sdk.DisplayComponent || !efb || typeof efb.use !== "function") {
    console.error("[SkyDemonConnect] no EFB, app not loaded");
    reportStart("efb", "no EFB, app not loaded");
    return;
  }
