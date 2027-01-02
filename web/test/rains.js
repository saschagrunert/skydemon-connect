/** The server of the rain radar, as the tests answer for it. */

export const RADAR = "https://maps.dwd.de/";

export const asksForRain = (request) => request.url().startsWith(RADAR);

/** A picture with rain in its middle, as the server sends them. */
export const RAINY = {
  contentType: "image/svg+xml",
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><circle cx="150" cy="150" r="60" fill="#1a6fdc"/><circle cx="160" cy="145" r="25" fill="#f5d21f"/></svg>`,
};
