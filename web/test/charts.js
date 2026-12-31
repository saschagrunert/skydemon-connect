/**
 * The server of the aeronautical chart's tiles, as the tests answer for it.
 */

export const TILES = "https://nwy-tiles-api.prod.newaydata.com/tiles/";

export const asksForTile = (request) => request.url().startsWith(TILES);

/** A tile with this in it, 512 px wide. */
export const tileOf = (content) => ({
  contentType: "image/svg+xml",
  headers: { "access-control-allow-origin": "*" },
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">${content}</svg>`,
});

/** What it answers where it has no chart: a clear picture. */
export const CLEAR = tileOf("");
