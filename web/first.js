/**
 * The page's first script, which needs none of the others: it keeps what
 * goes wrong until the page stands, so that a page that doesn't start can
 * say why, see .stuck in index.html. That may be an error of an extension's
 * script, or of ours by what one did. From then on page/errors.js tells of
 * errors. It also has the start page be as it stays from the start.
 */
{
  const { src } = /** @type {HTMLScriptElement} */ (document.currentScript);
  /** The address of the folder of the page's own files. */
  const folder = src.slice(0, src.lastIndexOf("/") + 1);
  // As they are now, whatever becomes of them.
  const all = document.querySelectorAll.bind(document);
  const answers = performance.getEntriesByType.bind(performance, "resource");
  /** The notice, and its line for what is known. */
  const [notice, why] = /** @type {NodeListOf<HTMLElement>} */ (
    all(".stuck, .stuck .why")
  );

  /** How many letters of an error are enough, and how many names of files. */
  const LETTERS = 160;
  const NAMES = 3;
  /** A place in a script, as in the stack of an error. */
  const PLACE = /[\w-]+:\/\/[^\s)]+?:\d+(?=[\s:)]|$)/;

  /** The first error, and the page's files that failed. */
  let error = "";
  const failed = /** @type {Set<string>} */ (new Set());

  const isOurs = (/** @type {string} */ address) => address.startsWith(folder);
  const nameOf = (/** @type {string} */ address) =>
    address.slice(folder.length);

  /**
   * Keeps the first error in the browser's words, but for what these quote,
   * as page/errors.js does, and where it was: of an address of others only
   * its kind and its last name.
   *
   * @param {any} thrown
   * @param {string} at the script's address and the line, "" for unknown
   */
  const keep = (thrown, at) => {
    const place = at || (PLACE.exec(String(thrown?.stack))?.[0] ?? "");
    const where = isOurs(place)
      ? nameOf(place)
      : place.replace(/:\/\/.*\//, "://…/");
    const words = String(thrown)
      .replace(/"[^]*"|"[^]*$/, "…")
      .replace(/\.$/, "");
    error ||= `${where && where + ": "}${words.slice(0, LETTERS)}.`;
    tell();
  };

  /** @param {any} element one that loads a file */
  const addressOf = ({ src, href }) => String(src ?? href);

  /**
   * The scripts and styles that index.html asks for: app.js, also where
   * its element is gone, and what make web adds.
   */
  const asked = new Set([
    folder + "app.js",
    ...[...all("script[src], link:not([as])")].map(addressOf),
  ]);

  /** Finds those that haven't come, and keeps those that failed. */
  const missing = () => {
    const came = new Set();
    for (const answer of answers()) {
      const { name, responseStatus = 200 } =
        /** @type {PerformanceResourceTiming & { responseStatus?: number }} */ (
          answer
        );
      came.add(name);
      if (isOurs(name) && (responseStatus === 0 || responseStatus >= 400)) {
        failed.add(nameOf(name));
      }
    }
    return [...asked]
      .filter((address) => isOurs(address) && !came.has(address))
      .map(nameOf)
      .filter((name) => !failed.has(name));
  };

  /**
   * @param {string} what
   * @param {string[]} names
   */
  const listed = (what, names) => {
    const more = names.length - NAMES;
    const first = names.slice(0, NAMES).join(", ");
    return first && `${what}: ${first}${more > 0 ? ` and ${more} more` : ""}.`;
  };

  /** Writes what is known into the notice, until app.js takes that away. */
  const tell = () => {
    if (!notice?.isConnected) {
      return;
    }
    const late = listed("No answer", missing());
    const lost = listed("Not loaded", [...failed]);
    const words =
      [error, lost, late].filter(Boolean).join(" ") ||
      // One from before this script ran isn't known.
      "All files came. No error was heard of.";
    // Only new words: an extension that hears of each change here and
    // throws on it would be told of by the next, without end.
    if (why.textContent !== words) {
      why.textContent = words;
    }
    // The page has loaded, so app.js would have run before.
    notice.classList.toggle("at-once", document.readyState === "complete");
  };

  // What goes wrong, and what comes. Listening may be refused, too.
  try {
    addEventListener(
      "error",
      (event) => {
        const { target, message, filename, lineno } = event;
        if (target === window) {
          keep(event.error ?? message, filename && `${filename}:${lineno}`);
          return;
        }
        // That of a file is its element's.
        const address = addressOf(target);
        if (isOurs(address)) {
          failed.add(nameOf(address));
          tell();
        }
      },
      { capture: true },
    );
    addEventListener("unhandledrejection", ({ reason }) => keep(reason, ""));
    addEventListener("load", tell);
    // Those of the files don't get to the window.
    document.addEventListener("load", tell, { capture: true });
  } catch (thrown) {
    keep(thrown, "");
  }

  // Whoever was here before has their last flights in place of what is for
  // the first time, see .again and .soon in style/start.css: how many
  // page/store.js knows. From the start, so that nothing moves as the scripts
  // come. Not once app.js has taken the notice away: it has taken .soon away,
  // too.
  try {
    const { classList, style } = document.documentElement;
    const key = "skydemonconnect.planner.flights";
    const count = Number(localStorage.getItem(key));
    if (notice && count > 0) {
      classList.add("again", "soon");
      style.setProperty("--flights", String(count));
    }
  } catch {
    // Refused: then there are none.
  }

  // As the style shows the notice.
  if (notice) {
    notice.onanimationstart = tell;
  }
  tell();
}
