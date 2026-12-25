/** What the tests of the aircraft page do there, and read of it. */
import {
  DA40,
  PLAN,
  act,
  answerOf,
  headline,
  importAs,
  open,
  tap,
  textOf,
} from "./pilot.js";

/** SimBrief's answer with the example's plan. */
export const answer = () => answerOf(PLAN);

/** Waits for the page's headline to say so. */
export const says = (page, text) => headline(page).getByText(text).waitFor();

/** The aircraft page with the example's DA40 opened. */
export async function withDA40(page, url) {
  await page.goto(url + "#aircraft");
  await says(page, "No aircraft yet");
  await open(page, DA40);
  await says(page, "Diamond DA40D");
}

/** The aircraft page with SimBrief's plan, imported there. */
export async function withPlan(page) {
  await tap(page, "import");
  await importAs(page, "pilot");
  await page.locator(".cmp").getByText("its plan EDKB-EDFE").waitFor();
}

/** Texts of a row of the comparison, by its name. */
export const row = (page, name) =>
  page
    .locator(".cmp .r")
    .filter({ has: page.locator(".k").getByText(name, { exact: true }) });

/** What stands below a name, of the aircraft alone. */
export const cell = (page, name) =>
  page
    .locator(".cells > div")
    .filter({ has: page.locator("dt").getByText(name, { exact: true }) });

/** What the page says, in a line. */
export const said = async (locator) => (await textOf(locator)).trim();

/** What it is compared with, picked by its name. */
export async function compareWith(page, name) {
  const list = act(page, "beside");
  const option = list.locator("option", { hasText: name });
  await list.selectOption(await option.getAttribute("value"));
}
