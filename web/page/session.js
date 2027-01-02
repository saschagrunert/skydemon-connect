/**
 * What is open in the Go part: the pilot's own files with the aircraft
 * kept on this device, or the example, never both, so that the example
 * shows no aircraft of theirs, nor theirs one of the example's.
 */

/**
 * @import {
 *   Listing,
 *   Mine,
 *   NamedPoint,
 *   Opened,
 *   Problem,
 *   ReportAsk,
 *   Winds,
 * } from "../planner.d.ts"
 */
/** @import { FilesOpened, Source } from "./types.d.ts" */
/** @import { Answer } from "./fetch.js" */
/** @import { StoredFile, StoredReport, StoredWinds } from "./store.js" */

import { MOST } from "./fetch.js";
import { allWritten } from "./lastkept.js";
import { LoadError, load, loadUngzipped } from "./load.js";
import { isCurrency, usualCurrency } from "./money.js";
import { after, breather, drawn } from "./pace.js";
import { CallError, Planner, startPlanner } from "./planner.js";
import {
  aircraftKept,
  filesKeptInTab,
  keepCurrency,
  keepFilesInTab,
  keepMine,
  keepNames,
  keepReportsInTab,
  keepWindsInTab,
  keepsMine,
  keepsNames,
  keptCurrency,
  keptMine,
  keptNames,
  openByLink,
  reportsKeptInTab,
  storedAircraft,
  windsKeptInTab,
} from "./store.js";

/** The example's files, in the order opened: its flight's route first. */
const EXAMPLE = [
  "EDKB-EDFE.flightplan",
  "EDKB-EDFE Rhine.flightplan",
  "EDKB-EDFE north.flightplan",
  "EDFE-EDKB.flightplan",
  "Cessna 172 (D-EYYY).aircraft",
];

/** The airfields and radio aids, and a list of none, in place of others. */
const AIRPORTS = "airports.txt";
const NO_AIRPORTS = Uint8Array.from("airports\t2000-01-01\n", (letter) =>
  letter.charCodeAt(0),
);

/** How long a first drawing waits for the airports' names, ms. */
const PATIENCE = 1500;

/** How many forecasts there are at most, as the Go part has it: see winds. */
const FORECASTS = 12;

/** How many METARs and TAFs are kept for a reload: those of some flights. */
const REPORTS = 64;

/** @type {Mine} */
const NOTHING_OWN = {
  distances: [],
  runways: [],
  rates: [],
  prices: [],
  powers: [],
  minima: [],
};

/** The kinds of files that have names of points, see OpenFile.kind. */
const BRINGS_NAMES = new Set(["names", "simbrief"]);

/**
 * What a session tells the page by itself, not as an answer.
 *
 * @typedef {object} Told
 * @property {() => void} changed what is open has other names
 * @property {(share: number) => void} coming how much of the Go part came
 * @property {() => void} left the example was closed for the pilot's own
 *   files, or they for the example: nothing on the page is open any more
 * @property {(error: unknown) => void} nameless the names of places can't
 *   be loaded, or anything else is gone with an older version of the page
 * @property {() => void} townless those of towns can't be loaded
 * @property {() => void} terrain what was asked for of the ground or the
 *   airspace came, or didn't
 */

/**
 * The files of a folder beside the page, which the call of its name reads:
 * whether some are on their way, those asked for last, and whether some of them
 * didn't come.
 *
 * @typedef {{
 *   of: "terrain" | "airspace" | "peaks",
 *   isComing: boolean,
 *   for: string,
 *   lacks: boolean,
 * }} Tiles
 */

/**
 * @param {Tiles["of"]} of
 * @returns {Tiles}
 */
const tilesOf = (of) => ({ of, isComing: false, for: "", lacks: false });

export class Session {
  /** The Go part, null until it runs. */
  planner = /** @type {Planner | null} */ (null);

  /** Whose files are open: "" for none's yet. */
  #whose = /** @type {"" | "own" | "example"} */ ("");
  /** How often own was, for example to know that it was meanwhile. */
  #ownAsked = 0;
  /**
   * The contents of the pilot's open files, by OpenFile.id: also while the
   * example is open in their place, for own to open them again.
   */
  #contents = /** @type {Map<string, StoredFile>} */ (new Map());
  /**
   * The forecasts the Go part has, the one got last at the end: of the
   * example's flights too, as they are nobody's.
   */
  #winds = /** @type {{ read: Winds, kept: StoredWinds }[]} */ ([]);
  /** The METARs and TAFs got last, the newest at the end. */
  #reports = /** @type {StoredReport[]} */ ([]);
  /** The names of points as kept last, null until they are read. */
  #names = /** @type {NamedPoint[] | null} */ (null);
  /** The pilot's own of all kinds, see App.mine, null until they are read. */
  #mine = /** @type {Mine | null} */ (null);
  /** Those tried in the example, which go with the page. */
  #tried = NOTHING_OWN;
  /** The currency, for each of them, null for none picked. */
  #currency = /** @type {string | null} */ (null);
  #triedCurrency = /** @type {string | null} */ (null);
  /** The names the kept aircraft are stored under, by Aircraft.id. */
  #stored = /** @type {Map<string, string>} */ (new Map());
  /** The contents of the example's files, null until they are asked for. */
  #example = /** @type {Promise<Uint8Array[]> | null} */ (null);
  /** Done once all of the Go part came, by #came. */
  #came = () => {};
  #hasCome = /** @type {Promise<void>} */ (
    new Promise((resolve) => {
      this.#came = resolve;
    })
  );
  /** Done once the airports came or didn't, null where nobody asks. */
  #asking = /** @type {Promise<void> | null} */ (null);
  /** The airports, null until they are there. */
  #airports = /** @type {Uint8Array | null} */ (null);
  /** Why they aren't, null for no reason yet. */
  #nameless = /** @type {unknown} */ (null);
  /** Whether the Go part has them. */
  #named = false;
  /** Whether files were opened without them, for they took too long. */
  #isWaited = false;
  /** Whether the towns' names are on their way, see nameTowns. */
  #isNaming = false;
  /** What was open as they were asked for last. */
  #townsFor = "";
  /**
   * The files of the ground, of the airspace, and of the mountains' names, see
   * fetchTiles.
   */
  #terrain = tilesOf("terrain");
  #airspace = tilesOf("airspace");
  #peaks = tilesOf("peaks");
  /** The files that came for a route without sw.js, see loadAgain. */
  #late = /** @type {Set<string>} */ (new Set());
  /** Done once what was asked for last is: one thing after the other. */
  #turn = /** @type {Promise<unknown>} */ (Promise.resolve());

  /** @param {Told} told */
  constructor(told) {
    this.told = told;
    this.started = startPlanner((share) => {
      told.coming(share);
      if (share === 1) {
        this.#came();
      }
    }).then((go) => {
      this.planner = new Planner(go);
      return this.planner;
    });
    // Whoever needs it is told: this only keeps the browser from saying
    // that nobody listened.
    this.started.catch(() => {});
  }

  /** Whether the example is what is open. */
  get isExample() {
    return this.#whose === "example";
  }

  /** Whether the pilot's own files and aircraft are, be it none. */
  get isOwn() {
    return this.#whose === "own";
  }

  /**
   * The Go part with the pilot's own: the example is closed, and the
   * aircraft kept on this device are there.
   */
  own() {
    this.#ownAsked++;
    return this.#inTurn(async () => this.#own(await this.started));
  }

  /**
   * The same with the airports too, by which the page knows the codes of
   * airfields: where these don't come it fails. Files don't wait for them.
   */
  async named() {
    await this.own();
    await this.fetchNames();
    return this.#inTurn(async () => {
      const planner = await this.#own(await this.started);
      if (!this.#named) {
        throw this.#nameless;
      }
      return planner;
    });
  }

  /**
   * Opens files beside the pilot's own, one after the other, and remembers
   * them for a reload, each in the place of the version of it that was open
   * before. All in one turn, as the example asked for meanwhile would close
   * those opened so far. First all are read, which may take long: until then
   * what was open before is open.
   *
   * @param {Source[]} sources
   * @param {(done: number) => void} step called now and then, once the
   *   page may show how many are done
   * @param {(list: Listing, replaced: FilesOpened["replaced"]) => void} [took]
   *   called with what is open by then, and with the versions replaced so
   *   far, before the pilot's turn comes: what is tapped is asked of that.
   *   Not after each file, as many would each draw the page
   * @param {(before: Listing) => boolean} [isAlone] whether the flights open
   *   before are closed, but where none of the files can be opened: asked
   *   once it is the turn of these, as others may be opened until then
   * @returns {Promise<FilesOpened>}
   */
  open(sources, step, took = () => {}, isAlone = () => false) {
    return this.#inTurn(async () => {
      const planner = await this.started;
      return this.#open(planner, sources, step, took, (before) =>
        this.#putAside(
          planner,
          isAlone(before)
            ? before.files.filter(({ flights }) => flights.length > 0)
            : [],
        ),
      );
    });
  }

  /**
   * Opens the files of a link in place of all that is open, but for where none
   * of them can be, and has the tab be one of a link, see isByLink of store.js.
   * It is null where something of the pilot's is open that they weren't asked
   * about: nothing is done then.
   *
   * @param {Source[]} sources
   * @param {boolean} isAsked
   * @param {(done: number) => void} step as open's
   * @param {(list: Listing, replaced: FilesOpened["replaced"]) => void} took
   * @returns {Promise<FilesOpened | null>}
   */
  openLinked(sources, isAsked, step, took) {
    return this.#inTurn(async () => {
      const planner = await this.started;
      // Also while the example is open in their place.
      if (this.#contents.size > 0 && !isAsked) {
        return null;
      }
      return this.#open(planner, sources, step, took, ({ files }) =>
        this.#makeWay(planner, files),
      );
    });
  }

  /**
   * open, within a turn.
   *
   * @param {Planner} planner
   * @param {Source[]} sources
   * @param {(done: number) => void} step
   * @param {(list: Listing, replaced: FilesOpened["replaced"]) => void} took
   * @param {(before: Listing) => Promise<() => void> | (() => void)} close
   *   closes what is to give way of what was open, and gives the way back, for
   *   where none of the files can be opened
   * @returns {Promise<FilesOpened>}
   */
  async #open(planner, sources, step, took, close) {
    await this.#waitForNames();
    const files = await Promise.all(sources.map(readOne));
    if (this.isExample) {
      const wrong = this.#wrongOf(planner, files);
      if (wrong.length === sources.length) {
        const list = planner.ask("list", {});
        return {
          ...{ opened: [], replaced: [], wrong, nameless: null },
          ...{ keepsNames: keepsNames(), before: list, list },
        };
      }
    }
    const wasOwn = this.isOwn;
    const breathe = breather();
    await this.#own(planner);
    // All airports may have been read by that.
    await breathe();
    if (wasOwn) {
      // Another tab may have kept more names since, or forgotten all.
      this.#recall(planner);
      this.#recallMine(planner);
    }
    const before = planner.ask("list", {});
    const reopen = await close(before);
    /** @type {Opened[]} */
    const opened = [];
    /** @type {FilesOpened["replaced"]} */
    const replaced = [];
    /** @type {FilesOpened["wrong"]} */
    const wrong = [];
    /** @type {Map<Opened, StoredFile>} */
    const named = new Map();
    for (const file of files) {
      await breathe(() => {
        // Not before one of them is there, as all may come back, see reopen.
        if (opened.length > 0) {
          took(planner.ask("list", {}), replaced);
        }
        step(opened.length + wrong.length);
      });
      const { name, saved } = file;
      const one = openOne(planner, file);
      if (one.answer?.names) {
        opened.push(one.answer);
        named.set(one.answer, { name, bytes: one.bytes });
      } else if (one.answer) {
        opened.push(one.answer);
        const content = { name, bytes: one.bytes, saved };
        const before = this.#put(one.answer, content);
        replaced.push(...(before ? [before] : []));
      } else {
        wrong.push({ name, problem: one.problem });
      }
    }
    if (sources.length > 1) {
      // The routes the names are for may have been opened after them.
      for (const [answer, { name, bytes }] of named) {
        Object.assign(answer, planner.ask("open", { name }, bytes));
      }
    }
    if (opened.length === 0) {
      reopen();
    }
    this.keep();
    if (opened.some(({ file }) => BRINGS_NAMES.has(file.kind))) {
      this.#names = planner.ask("names", {}).names;
      keepNames(this.#names);
    }
    return {
      opened,
      replaced,
      wrong,
      nameless: this.#named ? null : this.#nameless,
      keepsNames: keepsNames(),
      before,
      list: planner.ask("list", {}),
    };
  }

  /**
   * Closes files, and gives the way back.
   *
   * @param {Planner} planner
   * @param {Listing["files"]} files
   */
  #putAside(planner, files) {
    const contents = files.flatMap(({ id }) => {
      const content = this.#contents.get(id);
      planner.ask("close", { file: id });
      this.#contents.delete(id);
      return content ?? [];
    });
    return () => {
      for (const file of contents) {
        const { answer } = openOne(planner, file);
        if (answer) {
          this.#put(answer, file);
        }
      }
    };
  }

  /**
   * Has the tab be one of a link, with nothing open and no names but those the
   * browser keeps, and gives the way back.
   *
   * @param {Planner} planner
   * @param {Listing["files"]} files those open
   */
  async #makeWay(planner, files) {
    // What the pilot did last may still be on its way there.
    await Promise.race([allWritten(), after(PATIENCE)]);
    const names = this.#names;
    const leaveLink = openByLink();
    const reopen = this.#putAside(planner, files);
    this.#names = null;
    this.#recall(planner);
    return () => {
      leaveLink();
      this.#names = names;
      this.#recall(planner);
      reopen();
    };
  }

  /**
   * Has the aircraft kept on this device be those the browser has by now, as
   * another tab may have changed them.
   */
  recallAircraft() {
    return this.#inTurn(async () => {
      const planner = await this.started;
      if (!this.isOwn) {
        return;
      }
      const stored = await aircraftKept();
      if (!stored) {
        // That says nothing of what there is: all stays as it was.
        return;
      }
      const names = stored.map(({ name }) => name);
      for (const { id, kept } of planner.ask("list", {}).aircraft) {
        if (kept === "same" && !names.includes(this.storedName(id))) {
          planner.ask("forget", { aircraft: id });
        }
      }
      for (const { name, bytes } of stored) {
        this.#restore(planner, name, bytes);
      }
    });
  }

  /**
   * The content of a file of the pilot's that is open, null for none.
   *
   * @param {string} id OpenFile.id
   */
  contentOf(id) {
    return this.#contents.get(id) ?? null;
  }

  /**
   * Those of the files that can't be opened, up to the first that can, with
   * which the example is closed: without one it stays.
   *
   * @param {Planner} planner
   * @param {FileRead[]} files
   */
  #wrongOf(planner, files) {
    /** @type {FilesOpened["wrong"]} */
    const wrong = [];
    for (const file of files) {
      const { answer, problem = null } = openOne(planner, file);
      if (answer) {
        this.#clear(planner);
        break;
      }
      wrong.push({ name: file.name, problem });
    }
    return wrong;
  }

  /**
   * Has the Go part know the names of points kept on this device, as far as
   * this version of the page can read them, or this tab's where the browser
   * doesn't keep them.
   *
   * @param {Planner} planner
   */
  #recall(planner) {
    if (this.#names === null || keepsNames()) {
      this.#names = keptNames();
    }
    try {
      planner.ask("remember", { names: this.#names });
    } catch {
      this.#names = [];
    }
  }

  /**
   * The same for the pilot's own distances, runways, rates, prices, powers
   * and minima.
   *
   * @param {Planner} planner
   */
  #recallMine(planner) {
    if (this.#mine === null || keepsMine()) {
      this.#mine = keptMine();
    }
    planner.ask("mine", this.#mine);
  }

  /** The currency of all costs, see App.currency. */
  get currency() {
    const picked = this.isExample
      ? this.#triedCurrency
      : (this.#currency ?? keptCurrency());
    return isCurrency(picked) ? picked : usualCurrency();
  }

  /**
   * Changes it, see App.changeCurrency. It says whether the browser keeps it,
   * as far as it is to.
   *
   * @param {string} currency
   */
  changeCurrency(currency) {
    if (this.isExample) {
      this.#triedCurrency = currency;
      return true;
    }
    this.#currency = currency;
    return keepCurrency(currency);
  }

  /** What of the pilot's own counts, see App.mine. */
  get mine() {
    return (this.isExample ? this.#tried : this.#mine) ?? NOTHING_OWN;
  }

  /**
   * Changes them, see App.changeMine: on top of what another tab may have
   * kept since. It says whether the browser keeps them, as far as it is to.
   *
   * @param {(mine: Mine) => Mine} change
   */
  changeMine(change) {
    let isKept = true;
    if (this.isExample) {
      this.#tried = change(this.#tried);
    } else {
      this.#mine = change(keepsMine() ? keptMine() : this.mine);
      isKept = keepMine(this.#mine);
    }
    this.planner?.ask("mine", this.mine);
    return isKept;
  }

  /**
   * Notes the content of a file that is open now, and gives that of the
   * version it took the place of, null for none.
   *
   * @param {Opened} opened
   * @param {StoredFile} file
   */
  #put({ file: { id }, again, replaced }, file) {
    if (again) {
      // The Go part has what was opened first: another content may have its ID.
      const { name, bytes } = this.#contents.get(id) ?? file;
      this.#contents.set(id, { ...file, name, bytes });
      return null;
    }
    const before = replaced === null ? null : this.#contents.get(replaced);
    if (replaced === null || !before) {
      this.#contents.set(id, file);
      return null;
    }
    this.#contents = new Map(
      [...this.#contents].map(([other, content]) =>
        other === replaced ? [id, file] : [other, content],
      ),
    );
    return { was: replaced, now: id, file: before };
  }

  /**
   * The Go part with the example, or null while the pilot has a flight open,
   * or where own was asked for before the example's files came. It fails
   * where these can't be loaded. An aircraft alone gives way to it, and is
   * there again with own.
   */
  async example() {
    if (this.#hasFlight()) {
      return null;
    }
    const asked = this.#ownAsked;
    // Not in a turn: the pilot's own files don't wait for the example's.
    this.#example ??= Promise.all(
      [AIRPORTS, ...EXAMPLE].map((name) => load("example/" + name)),
    );
    const [airports, ...files] = await this.#example.catch((error) => {
      this.#example = null;
      throw error;
    });
    return this.#inTurn(async () => {
      const planner = await this.started;
      if (this.#whose === "example") {
        return planner;
      }
      if (this.#hasFlight() || this.#ownAsked !== asked) {
        return null;
      }
      this.#clear(planner);
      // The first calls take long: between them, and before the page is drawn
      // with them, the browser has its turn.
      const breathe = breather();
      planner.ask("airports", {}, airports);
      for (const [i, bytes] of files.entries()) {
        await breathe();
        planner.ask("open", { name: EXAMPLE[i] }, bytes);
      }
      await breathe();
      this.#whose = "example";
      planner.ask("mine", this.mine);
      return planner;
    });
  }

  /** Whether the pilot has a flight open, which the example would close. */
  #hasFlight() {
    return this.isOwn && this.planner?.ask("list", {}).flights.length !== 0;
  }

  /**
   * Takes what this tab had open before a reload for own to open, where the
   * example is what it shows.
   */
  keepOpen() {
    for (const [i, file] of filesKeptInTab().files.entries()) {
      this.#contents.set(String(i), file);
    }
  }

  /**
   * Opens again what this tab had open before a reload, null for nothing.
   * lost are the names of files that aren't open any more.
   *
   * @param {(done: number) => void} step as open's
   */
  async reopen(step) {
    const { files, lost } = filesKeptInTab();
    if (files.length + lost.length === 0) {
      return null;
    }
    const sources = files.map(({ name, bytes, saved }) =>
      sourceOf(name, bytes, saved),
    );
    const { wrong, ...opening } = await this.open(sources, step);
    // They were fine before: a newer version of the page may say no.
    return { ...opening, lost: [...lost, ...wrong.map(({ name }) => name)] };
  }

  /**
   * Has the Go part read what Open-Meteo answered, and keeps it for a
   * reload. In a turn, as files being opened may change the flights it is
   * for. It throws a CallError where that is no forecast.
   *
   * @param {string} url what was asked
   * @param {Answer} answer
   * @param {{ url: string, answer: Answer } | null} fields the same of the
   *   airfields' own one
   */
  forecast(url, { status, bytes }, fields) {
    const got = Date.now();
    return this.#inTurn(async () => {
      const planner = await this.started;
      const read = planner.ask("winds", { url, status, got }, bytes);
      const kept = { url, got, answer: new TextDecoder().decode(bytes) };
      const more = this.#fieldWinds(planner, read, fields);
      this.#know(read, more ? { ...kept, fields: more } : kept);
      keepWindsInTab(this.#winds.map(({ kept }) => kept));
      return read;
    });
  }

  /**
   * Has the Go part read the airfields' own forecast into the one it goes
   * with, which does without where it can't.
   *
   * @param {Planner} planner
   * @param {Winds} winds
   * @param {{ url: string, answer: Answer } | null} fields
   * @returns {StoredWinds["fields"]} to keep for a reload, undefined for none
   */
  #fieldWinds(planner, { id }, fields) {
    if (!fields) {
      return undefined;
    }
    const { url, answer } = fields;
    const { status, bytes } = answer;
    try {
      planner.ask("fieldWinds", { winds: id, url, status }, bytes);
      return { url, answer: new TextDecoder().decode(bytes) };
    } catch (error) {
      if (error instanceof CallError) {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Has the Go part read the forecasts again that this tab had before a
   * reload, but for one that this version of the page can't.
   */
  async recallWinds() {
    const all = windsKeptInTab();
    const planner = all.length > 0 ? await this.started : null;
    if (!planner) {
      return;
    }
    for (const kept of all) {
      const { url, got, answer, fields } = kept;
      const bytes = new TextEncoder().encode(answer);
      try {
        const read = planner.ask("winds", { url, status: 200, got }, bytes);
        this.#know(read, kept);
        if (fields) {
          const again = new TextEncoder().encode(fields.answer);
          this.#fieldWinds(planner, read, {
            url: fields.url,
            answer: { status: 200, bytes: again },
          });
        }
      } catch {
        // A flight in it goes on in still air, see checkAir in air.js.
      }
    }
  }

  /**
   * Has the Go part read what metars.eu answered for a station, and keeps it
   * for a reload. Not in a turn: whatever files are open, it is the same. It
   * throws a CallError where that is no METAR or TAF.
   *
   * @param {ReportAsk} ask
   * @param {Answer} answer
   * @param {number} got when it came
   */
  report({ kind, station }, { status, bytes }, got) {
    this.#read({ kind, station, got }, status, bytes);
    keepReportsInTab(this.#reports);
  }

  /**
   * @param {Omit<StoredReport, "kept">} its
   * @param {number} status
   * @param {Uint8Array} bytes
   */
  #read(its, status, bytes) {
    const { kind, station } = its;
    const read = this.planner?.ask("report", { ...its, status }, bytes);
    this.#reports = [
      ...this.#reports.filter(
        (one) => one.kind !== kind || one.station !== station,
      ),
      ...(read ? [{ ...its, kept: read.kept }] : []),
    ].slice(-REPORTS);
  }

  /** As recallWinds, for the METARs and TAFs. */
  async recallReports() {
    const all = reportsKeptInTab();
    if (all.length === 0) {
      return;
    }
    await this.started;
    for (const { kept, ...its } of all) {
      try {
        const bytes = new TextEncoder().encode(kept);
        this.#read(its, kept ? 200 : 404, bytes);
      } catch {
        // It is asked for again.
      }
    }
  }

  /**
   * Notes a forecast as the newest, and forgets the one that is too many.
   *
   * @param {Winds} read
   * @param {StoredWinds} kept
   */
  #know(read, kept) {
    this.#winds = [
      ...this.#winds.filter((one) => one.read.id !== read.id),
      { read, kept },
    ].slice(-FORECASTS);
  }

  /**
   * A forecast, null for one that isn't here any more.
   *
   * @param {string} id Winds.id
   */
  winds(id) {
    return this.#winds.find(({ read }) => read.id === id)?.read ?? null;
  }

  /** Done once all of the Go part came: nothing starts without that. */
  get hasCome() {
    return this.#hasCome;
  }

  /**
   * Begins to load the airports' names, as the Go part knows only positions
   * of a pilot's file without them: a file of over 1 MB, so not before the
   * pilot is about to open a flight or to type one. Only behind the Go part,
   * which a slow connection would else bring later.
   *
   * @returns {Promise<void>} done once they came or didn't
   */
  fetchNames() {
    this.#asking ??= this.#hasCome
      .then(() => this.#loadLate(AIRPORTS, load))
      .then(
        (bytes) => {
          this.#airports = bytes;
          this.#nameless = null;
          void this.#toldLate(() => {
            if (this.planner && this.#name(this.planner)) {
              this.told.changed();
            } else if (this.#nameless) {
              this.told.nameless(this.#nameless);
            }
          });
        },
        (error) => {
          // The next file asks again.
          this.#asking = null;
          this.#nameless = error;
          void this.#toldLate(() => this.told.nameless(error));
        },
      );
    return this.#asking;
  }

  /** Loads the names once more, for files that are open without them. */
  retryNames() {
    this.#isWaited = true;
    this.fetchNames();
  }

  /** Waits for the airports' names, but not long. */
  async #waitForNames() {
    if (this.#airports) {
      return;
    }
    this.#nameless = null;
    this.fetchNames();
    await Promise.race([this.#asking, after(PATIENCE)]);
    this.#isWaited = !this.#airports && !this.#nameless;
  }

  /**
   * Tells of the names where files were opened without waiting for them any
   * longer: for others, open does.
   *
   * @param {() => void} tell
   */
  #toldLate(tell) {
    return this.#inTurn(async () => {
      if (this.#isWaited && this.isOwn) {
        this.#isWaited = false;
        tell();
      }
    });
  }

  /**
   * Has the towns of the open routes named, and the place an alternate
   * without a name is near, where there are any: by a file of 3 MB that most
   * routes don't need, so only once the browser has drawn the page. Where
   * that fails they stay as they are, and the page asks again once other
   * files are open.
   *
   * @param {Listing} list what is open
   */
  async nameTowns(list) {
    const files = list.files.map(({ id }) => id).join(" ");
    if (!list.towns || this.#isNaming || files === this.#townsFor) {
      return;
    }
    this.#isNaming = true;
    this.#townsFor = files;
    try {
      await drawn();
      const bytes = await this.#loadLate("places.bin.gz");
      // Not while a finger's tap or a pick's movement waits for it.
      await drawn();
      await this.#inTurn(async () => {
        if (this.planner?.ask("list", {}).towns) {
          this.planner.ask("towns", {}, bytes);
          this.told.changed();
        }
      });
    } catch (error) {
      // They stay as they are, without a word of why.
      this.told.townless();
      this.#tellGone(error);
    } finally {
      this.#isNaming = false;
    }
  }

  /**
   * Tells of a file that is gone with its version, which only a reload brings.
   *
   * @param {unknown} error
   */
  #tellGone(error) {
    if (error instanceof LoadError && error.why === "gone") {
      this.told.nameless(error);
    }
  }

  /**
   * Loads files of the ground below a flight, see Tiles.
   *
   * @param {string[]} files PlanTerrain.files
   */
  fetchTerrain(files) {
    return this.#fetchTiles(this.#terrain, files);
  }

  /**
   * Loads files of the airspace on its way.
   *
   * @param {string[]} files Spaces.files
   */
  fetchAirspace(files) {
    return this.#fetchTiles(this.#airspace, files);
  }

  /**
   * Loads files of the names of the mountains on its way.
   *
   * @param {string[]} files PeakNames.files
   */
  fetchPeaks(files) {
    return this.#fetchTiles(this.#peaks, files);
  }

  /**
   * Loads files of a folder, once the browser has drawn the flight. Those that
   * don't come aren't asked for again with each pick, but see tilesAgain, and
   * nobody is told, unless there is a new version: the page then says nothing of
   * what is in them, but that it isn't checked.
   *
   * @param {Tiles} tiles
   * @param {string[]} files
   */
  async #fetchTiles(tiles, files) {
    const wanted = files.join(" ");
    if (!wanted || tiles.isComing || wanted === tiles.for) {
      return;
    }
    tiles.isComing = true;
    tiles.for = wanted;
    try {
      await drawn();
      const all = await Promise.all(
        files.map((name) => this.#loadLate(`${tiles.of}/${name}`)),
      );
      for (const bytes of all) {
        this.planner?.ask(tiles.of, {}, bytes);
      }
      tiles.lacks = false;
    } catch (error) {
      // Drawn all the same: another flight may wait for its own meanwhile.
      tiles.lacks = true;
      this.#tellGone(error);
    } finally {
      tiles.isComing = false;
    }
    this.told.terrain();
  }

  /**
   * Loads files of the ground for a flight that isn't there yet, whose altitude
   * goes by it, but doesn't wait for them for long: without them it is flown
   * without.
   *
   * @param {string[]} files PastedFile.terrain
   */
  async loadGround(files) {
    const all = await Promise.race([
      Promise.all(files.map((name) => this.#loadLate("terrain/" + name))),
      after(PATIENCE).then(() => []),
    ]).catch(() => []);
    for (const bytes of all) {
      this.planner?.ask("terrain", {}, bytes);
    }
  }

  /**
   * A file for a flight, which sw.js is to keep, also where it was asked for
   * before the first visit's worker was there.
   *
   * @param {string} name
   * @param {(name: string) => Promise<Uint8Array>} [get]
   */
  async #loadLate(name, get = loadUngzipped) {
    const isKept = () => Boolean(navigator.serviceWorker?.controller);
    const wasKept = isKept();
    const bytes = await get(name);
    if (!wasKept) {
      this.#late.add(name);
      if (isKept()) {
        this.loadAgain();
      }
    }
    return bytes;
  }

  /**
   * Loads the files that came without sw.js once more, from the browser's own
   * store as a rule, so that it can keep them.
   */
  loadAgain() {
    for (const name of this.#late) {
      load(name).catch(() => {});
    }
    this.#late.clear();
  }

  /** Has the files that didn't come asked for once more, as next drawn. */
  tilesAgain() {
    for (const tiles of [this.#terrain, this.#airspace, this.#peaks]) {
      if (tiles.lacks) {
        tiles.for = "";
      }
    }
  }

  /**
   * Closes files.
   *
   * @param {string[]} ids OpenFile.id of each
   */
  close(ids) {
    for (const id of ids) {
      this.planner?.ask("close", { file: id });
      this.#contents.delete(id);
    }
    this.keep();
  }

  /**
   * Remembers what an aircraft kept on this device is stored under.
   *
   * @param {string} id Aircraft.id
   * @param {string} name Kept.name
   */
  setStored(id, name) {
    for (const [other, stored] of this.#stored) {
      if (stored === name) {
        this.#stored.delete(other);
      }
    }
    this.#stored.set(id, name);
  }

  /**
   * What an aircraft kept on this device is stored under, "" for none.
   *
   * @param {string} id Aircraft.id
   */
  storedName(id) {
    return this.#stored.get(id) ?? "";
  }

  /**
   * Does something once all before it is done, as the calls of one change
   * of what is open must not come between those of another.
   *
   * @template T
   * @param {() => Promise<T>} act
   * @returns {Promise<T>}
   */
  #inTurn(act) {
    const turn = this.#turn.then(act);
    this.#turn = turn.catch(() => {});
    return turn;
  }

  /**
   * own, within a turn.
   *
   * @param {Planner} planner
   */
  async #own(planner) {
    if (this.#whose !== "own") {
      const stored = await storedAircraft();
      this.#clear(planner);
      this.#recall(planner);
      this.#recallMine(planner);
      for (const { name, bytes } of stored) {
        this.#restore(planner, name, bytes);
      }
      const files = [...this.#contents.values()];
      this.#contents.clear();
      for (const file of files) {
        // They were open before, but maybe in an older version of the page.
        const { answer } = openOne(planner, file);
        if (answer) {
          this.#put(answer, file);
        }
      }
      this.#whose = "own";
    }
    this.#name(planner);
    return planner;
  }

  /**
   * Closes and forgets all in the Go part, which is nobody's then.
   *
   * @param {Planner} planner
   */
  #clear(planner) {
    const list = planner.ask("list", {});
    for (const { id } of list.files) {
      planner.ask("close", { file: id });
    }
    for (const { id, kept } of list.aircraft) {
      if (kept === "same") {
        planner.ask("forget", { aircraft: id });
      }
    }
    // The example's names of places are its own, and it needs no others.
    planner.ask("airports", {}, NO_AIRPORTS);
    planner.ask("remember", { names: [] });
    planner.ask("mine", NOTHING_OWN);
    this.#named = false;
    this.#stored.clear();
    if (this.#whose) {
      this.#whose = "";
      this.told.left();
    }
  }

  /**
   * @param {Planner} planner
   * @param {string} name
   * @param {Uint8Array} bytes
   */
  #restore(planner, name, bytes) {
    try {
      const { aircraft } = planner.ask("restore", { name }, bytes);
      this.setStored(aircraft.id, name);
    } catch {
      // Of another version of the page: it stays, for that one.
    }
  }

  /**
   * Gives the Go part the airports for the pilot's own files, once they
   * are there. It says whether it did.
   *
   * @param {Planner} planner
   */
  #name(planner) {
    if (!this.#airports || this.#named || !this.isOwn) {
      return false;
    }
    try {
      planner.ask("airports", {}, this.#airports);
      this.#named = true;
    } catch (error) {
      // E.g. a hotel's sign-in page in their place: the files open without
      // them, and the next one asks again.
      this.#airports = null;
      this.#asking = null;
      this.#nameless = error;
    }
    return this.#named;
  }

  /** Keeps the open files, the forecasts and the reports for a reload. */
  keep() {
    // None of these takes the room of a file.
    keepReportsInTab([]);
    keepWindsInTab([]);
    keepFilesInTab([...this.#contents.values()]);
    keepWindsInTab(this.#winds.map(({ kept }) => kept));
    keepReportsInTab(this.#reports);
  }
}

/**
 * A file whose content is there already.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @param {number | null} [saved] Source.saved
 * @returns {Source}
 */
export const sourceOf = (name, bytes, saved) => ({
  name,
  size: bytes.length,
  saved: saved ?? undefined,
  read: async () => bytes,
});

/**
 * A file with its content, null for one that is too large, and for one whose
 * content the device doesn't give, e.g. of a folder, or of a file in a cloud
 * without a connection.
 *
 * @typedef {{
 *   name: string,
 *   bytes: Uint8Array | null,
 *   size?: number,
 *   saved?: number,
 *   open?: Source["open"],
 * }} FileRead
 */

/**
 * @param {Source} source
 * @returns {Promise<FileRead>}
 */
const readOne = async ({ name, size, saved, read, open }) => ({
  ...{ name, size, saved, open },
  bytes: size > MOST ? null : await read().catch(() => null),
});

/**
 * Has the Go part open a file. It gives a problem for one that can't be,
 * null for one whose content the device doesn't give.
 *
 * @param {Planner} planner
 * @param {FileRead} file
 * @returns {{ answer: Opened, bytes: Uint8Array, problem?: undefined }
 *   | { answer: null, problem: Problem | null }}
 */
function openOne(planner, { name, bytes, size = 0, open = openFile }) {
  /** @param {Problem["code"]} code */
  const problem = (code, detail = "") => ({
    answer: null,
    problem: { code, detail, file: name, max: null },
  });
  if (size > MOST) {
    return problem("too-large");
  }
  if (!bytes) {
    return { answer: null, problem: null };
  }
  try {
    return { answer: open(planner, bytes, name), bytes };
  } catch (error) {
    return error instanceof CallError
      ? { answer: null, problem: error.problem }
      : problem("internal", String(error));
  }
}

/** @type {NonNullable<Source["open"]>} */
const openFile = (planner, bytes, name) => planner.ask("open", { name }, bytes);
