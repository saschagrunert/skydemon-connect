/**
 * Made-up facts of airfields: those of openAIP and DFS aren't for a test to hold
 * on to, and a build without them has none.
 */

/** Some of the airfields of the example's flights,. */
export const FACTS = {
  EDKB: "F136 L S\t- * 0600/1830;?\tC0FFEE",
  EDFE: "F16 L R26\t- * 0600/1900;?\tC0FFE1",
};

/** How many of a line's values are before its facts, its hours and its page. */
const BEFORE = 9;

/**
 * Has the page's list of airfields know these of them, by their codes, in place
 * of what it does: each the facts, the hours and the page of the AIP with a tab
 * between them, as in internal/webplan/airports.go.
 */
export const withFacts = (page, known) =>
  page.route("**/airports.txt", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll(/^.*$/gm, (line) => {
      const values = line.split("\t");
      const facts = known[values[1]];
      return facts
        ? [...values, "", "", ""].slice(0, BEFORE).concat(facts).join("\t")
        : line;
    });
    await route.fulfill({ response, body });
  });
