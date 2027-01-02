/**
 * Serves the planner's page as GitHub Pages does, in a folder of its host
 * and with the types the browsers want: make web-serve runs it to look at
 * build/web on this PC, and the tests in a browser start it.
 *
 *   node serve.js <folder> <port>
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { argv } from "node:process";
import { pathToFileURL } from "node:url";

/** The folder of the host the page is in, as published. */
const FOLDER = "/skydemon-connect/";

const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".gz": "application/gzip",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

/**
 * Serves dir on this PC only, at port, 0 for any free one. It gives the
 * page's address and what stops it. Of the file that half names it gives half,
 * and the rest once half.rest is done. Files whose names are in refused are
 * answered 503, without a word, and it counts how often. asked has what it was
 * asked for, as the addresses have it below the page's.
 */
export async function serve(dir, port, half = null) {
  /** @type {Map<string, number>} */
  const refused = new Map();
  /** @type {string[]} */
  const asked = [];
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    if (pathname === "/") {
      response.writeHead(302, { Location: FOLDER }).end();
      return;
    }
    try {
      if (!pathname.startsWith(FOLDER)) {
        throw new Error("outside " + FOLDER);
      }
      asked.push(request.url.slice(FOLDER.length));
      const name =
        decodeURIComponent(pathname.slice(FOLDER.length)) || "index.html";
      const file = path.join(dir, name);
      if (path.relative(dir, file).startsWith("..")) {
        throw new Error("outside " + dir);
      }
      const times = refused.get(path.basename(name));
      if (times !== undefined) {
        refused.set(path.basename(name), times + 1);
        response.writeHead(503).end();
        return;
      }
      const data = await readFile(file);
      response.writeHead(200, {
        "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
        // As GitHub Pages has it, but for the page itself, whose links lead
        // to a build made anew at once.
        "Cache-Control": name === "index.html" ? "no-cache" : "max-age=600",
      });
      if (half?.name === path.basename(name)) {
        response.write(data.subarray(0, data.length / 2));
        await half.rest;
        response.end(data.subarray(data.length / 2));
        return;
      }
      response.end(data);
    } catch (e) {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("Not found: " + e.message);
    }
  });
  // Else it closes a connection after 5 seconds without a request, at times
  // just as the page asks for the next file, e.g. the ground, over it.
  server.keepAliveTimeout = 0;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    asked,
    refused,
    url: `http://127.0.0.1:${server.address().port}${FOLDER}`,
    stop() {
      server.close();
      server.closeAllConnections();
    },
  };
}

if (import.meta.url === pathToFileURL(argv[1] ?? "").href) {
  const { url } = await serve(argv[2], Number(argv[3]));
  console.log("The page is at " + url + ", until Ctrl+C.");
}
