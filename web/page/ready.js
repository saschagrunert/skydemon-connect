/**
 * The ready-made aircraft, for a pilot without SkyDemon: the Go part has them,
 * see internal/webplan/ready.go, and their names stand here, too, as the start
 * page offers them before that is there.
 */

/** What each has behind its name. */
const ONLY = " (sim only)";

/** Their names as their files have them, the one offered first at the start. */
export const READY = [
  "Cessna 172S",
  "Cessna 182T",
  "Diamond DA20-A1",
  "Diamond DA40-180",
  "Diamond DA40 D",
  "Beechcraft A36TC",
].map((name) => name + ONLY);

/**
 * Whether an aircraft of the name is ready-made: no pilot's own is called so.
 *
 * @param {string} name
 */
export const isReadyMade = (name) => READY.includes(name);

/** @param {string} name */
export const shortOf = (name) => name.replace(ONLY, "");
