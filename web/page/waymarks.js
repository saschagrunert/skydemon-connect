/** Where the weather on the way is on the map, see onway.js. */

/** @import { Plan, RouteMap } from "../planner.d.ts" */
/** @import { WayMark } from "../draw/types.d.ts" */

/**
 * What the map has of the weather: a mark for each of these airports, and for
 * an airfield of the flight where there is something to look at.
 *
 * @param {RouteMap} map
 * @param {Pick<Plan, "onWay" | "fields">} plan
 * @returns {WayMark[]}
 */
export function marksOn({ world, fields }, plan) {
  const ends = plan.fields.flatMap(({ airfield, sky }) => {
    const place = fields.find(({ id }) => id === airfield.id);
    return place && sky.state === "look"
      ? [{ x: place.x, y: place.y, id: airfield.id, state: sky.state }]
      : [];
  });
  return [
    ...ends.map((one) => ({ ...one, isOwn: true })),
    ...(plan.onWay?.reports ?? []).map(({ x, y, metar, sky }) => {
      // Once around at most, for a map across 180°.
      const east = x - world.x;
      return {
        x: (east - Math.floor(east)) / world.across,
        y: (y - world.y) / world.down,
        id: metar.station,
        state: sky.state,
        isOwn: false,
      };
    }),
  ];
}
