/**
 * Made-up airspace on the way of the example's flights, in a file as
 * internal/airspace writes one: openAIP's own isn't for a test to hold on to,
 * and a build without its key has none.
 */
import { gzipSync } from "node:zlib";

/** The folder of the files, and the one with the example's flights. */
export const FILES = "**/airspace/*";
export const CENTRAL_EUROPE = "N40E000.gz";

/** How many corners of a degree are to one of the file. */
const UNIT = 3600;

/** A number as the file has it, and a length. */
const varint = (v) => uvarint(v < 0 ? -2 * v - 1 : 2 * v);
function uvarint(v) {
  const out = [];
  for (; v >= 128; v = Math.floor(v / 128)) {
    out.push((v % 128) + 128);
  }
  return [...out, v];
}

/** One between two meridians, from north of the way to south of it. */
function bytesOf({ kind, name, lower, upper, west, east }) {
  const corners = [
    [49, west],
    [49, east],
    [52, east],
    [52, west],
  ].map((at) => at.map((degrees) => Math.round(degrees * UNIT)));
  const text = [...Buffer.from(name)];
  return [
    ...[kind, lower[0], upper[0]].map((letter) => letter.charCodeAt(0)),
    ...varint(lower[1]),
    ...varint(upper[1]),
    ...uvarint(text.length),
    ...text,
    ...uvarint(corners.length),
    ...corners.flatMap(([lat, lon], i) => {
      const [fromLat, fromLon] = corners[i - 1] ?? [0, 0];
      return [...varint(lat - fromLat), ...varint(lon - fromLon)];
    }),
  ];
}

/**
 * The file of Central Europe with airspaces, each of a kind by its letter in
 * Go, with limits above the sea "M", the ground "G" or as a level "F". What
 * isn't known is said of the cells east of a meridian.
 */
export function airspaceFile(spaces, unknownFrom = 20) {
  const known = Array.from({ length: 400 }, (_, i) =>
    Number(i % 20 < unknownFrom),
  );
  return gzipSync(
    Buffer.from([
      ...Buffer.from("SDCAIRSPACE\u0001"),
      ...[2, 0],
      ...known,
      ...uvarint(spaces.length),
      ...spaces.flatMap(bytesOf),
    ]),
  );
}

/**
 * What the example's flights, from 7.16° to 8.64° east, lead through: high up
 * class C and D, low a control zone, and what nobody asks for.
 */
export const SPACES = [
  { kind: "C", name: "West", lower: ["M", 5000], upper: ["F", 10000] },
  { kind: "Q", name: "Danger", lower: ["G", 0], upper: ["M", 6000] },
  { kind: "Z", name: "Middle", lower: ["G", 0], upper: ["M", 3000] },
  { kind: "D", name: "East", lower: ["M", 3500], upper: ["F", 6500] },
  { kind: "M", name: "End", lower: ["G", 0], upper: ["G", 1500] },
].map((space, i) => ({
  ...space,
  ...[
    { west: 7, east: 7.55 },
    { west: 7.6, east: 7.7 },
    { west: 7.75, east: 7.95 },
    { west: 8, east: 8.4 },
    { west: 8.5, east: 8.8 },
  ][i],
}));

/**
 * Has the page or context get them, and gives the names of the files it asked
 * for: with others, or for answer to say.
 */
export async function withAirspace(
  page,
  answer = (route) => route.fulfill({ body: airspaceFile(SPACES) }),
) {
  const asked = [];
  await page.route(FILES, async (route) => {
    asked.push(route.request().url().split("/").at(-1));
    await answer(route);
  });
  return asked;
}
