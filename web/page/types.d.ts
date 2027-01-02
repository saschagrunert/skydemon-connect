// What the modules of the page hand each other, see ../app.js. What they
// get of the Go part is of ../planner.d.ts.

import type {
  Air,
  FieldPick,
  Flight,
  Listing,
  Mine,
  MyPower,
  Opened,
  PartialPicks,
  PlanField,
  Problem,
  Question,
  ReportAsk,
  Winds,
} from "../planner.d.ts";
import type { Asked } from "../draw/types.d.ts";
import type { Child } from "./dom.js";
import type { Answer } from "./fetch.js";
import type { Planner } from "./planner.js";
import type { StoredFile } from "./store.js";

/** The pages, each with its address: "", "#plan" and "#aircraft". */
export type PageName = "start" | "plan" | "aircraft";

/**
 * The page's state: what is shown is made of it alone. Change it by the
 * functions of App, or here and call draw.
 */
export interface State {
  page: PageName;
  /** All that is open and kept, as the Go part said last. */
  list: Listing;
  /** Flight.id of the flight on the plan page, "" for none. */
  flight: string;
  /** What the pilot did with a flight, by Flight.id, see App.flightState. */
  flights: Record<string, FlightState>;
  /** Aircraft.id shown on the aircraft page, "" for none picked yet. */
  aircraft: string;
  /** How each aircraft is shown there, by its ID, also after a reload. */
  looks: Record<string, Look>;
  /** What there is to say of what was done, above the page until closed. */
  notice: Notice | null;
  /** What the page waits for, one quiet line, "" for nothing. */
  busy: string;
  /** How many of it are done, e.g. files opened, 0 for not said. */
  done: number;
  /** Whether the example is open, instead of the pilot's own files. */
  example: boolean;
  /** Whether this browser keeps aircraft: false once it refused one. */
  keeps: boolean;
  /** Whether the names of towns couldn't be loaded, see Listing.towns. */
  townless: boolean;
}

/** How an aircraft is shown on its page, see AircraftPageArg. */
export interface Look {
  /** What it is compared with, null for not picked. */
  beside: string | null;
  /** The flight and its picks that levelFt and power are stepped from. */
  of: string;
  /** The altitude stepped to, null for the first one. */
  levelFt: number | null;
  /** The power two aircraft are compared at, "" for the first one. */
  power: string;
  /** Whether all its powers are shown, not only those there is room for. */
  all: boolean;
  /** Whether what is the same in SimBrief is shown too. */
  same: boolean;
}

/** What the pilot did with a flight. */
export interface FlightState {
  /** The question the drawing shows, null for its first. */
  question: Asked | null;
  /** What is picked otherwise than planned, nothing else. */
  picks: PartialPicks;
  /**
   * The power picked here for an aircraft, and the one kept for that before,
   * "" for none, or saved since, to take it back, see powers.js. null without
   * one.
   */
  power: (MyPower & { before: string }) | null;
  /** What is picked for its airfields, nothing else, see runways.js. */
  fields: Partial<Record<PlanField["role"], FieldPicked>>;
  /** The wind it is counted in, null for still air, see air.js. */
  air: Air | null;
  /**
   * When the pilot wants to leave, null where that is left to the route. In a
   * trip it may not count, see setAside in air.js: the wind is for air's.
   */
  departure: number | null;
  /**
   * Whether the pilot put it back to still air, or stopped its forecast: then
   * it gets none by itself, see always.js.
   */
  isStill?: boolean;
  /**
   * Whether its route leaves at another time since, as it was opened again:
   * then the wind follows, see checkAir in air.js.
   */
  isMoved?: boolean;
  /** When it was opened in SimBrief last, null if not. */
  simbrief: Done | null;
  /** The file for SkyDemon made of it last, null for none. */
  skydemon: Done | null;
  /** Its figures as they were shown last, see sincewords.js. */
  looked?: Looked | null;
  /** Those of before that these are compared with, null once that is read. */
  since?: Looked | null;
}

/** The figures of a flight as they were shown, for what changed since. */
export interface Looked {
  /** When they came: with a forecast when that did, see got. */
  at: number;
  /** When the forecast came, null in still air. */
  got: number | null;
  /** The departure it was for, likewise. */
  leaves: number | null;
  /** What was picked, see keyOf. */
  key: string;
  nm: number;
  /** Choice.name of its altitude, e.g. "5,500 ft". */
  level: string;
  /** Of all fuel here. */
  unit: string;
  minutes: number | null;
  left: number | null;
  /** All fuel in the tanks at the start. */
  aboard: number | null;
  /** What it weighs without its fuel. */
  loadKg: number | null;
  /** By which its weather was marked, see Plan.minima. */
  minima: string;
  /** In the order of Plan.fields, name "" for an airfield without one. */
  fields: {
    name: string;
    runway: string;
    sky: string;
    marks: string;
    /** Those that count there, "METAR", "TAF" or both. */
    reports: string[];
  }[];
}

/**
 * What is picked for an airfield, by the Airfield.id it is of: with another
 * route picked, or its file opened again, the alternate may be another one.
 */
export interface FieldPicked extends FieldPick {
  at: string;
}

/**
 * What was open together, a flight or a trip, as this device keeps it, see
 * last.js.
 */
export interface LastFlight {
  /** Of its files, see idOf of lastwords.js. */
  id: string;
  /** When it was shown last. */
  used: number;
  /** Flight.id of its flight that was. */
  shown: string;
  files: {
    /** OpenFile.id. */
    id: string;
    name: string;
    /** See Source.saved, of a SimBrief plan when it was made. */
    saved: number | null;
    /** Its content, only where it is read to be opened. */
    bytes?: Uint8Array;
    /** How large that is, where it isn't. */
    size?: number;
  }[];
  /** Its flights, those of a trip in the order flown. */
  flights: LastPart[];
  /** What the pilot did with them, by Flight.id. */
  did: Record<string, FlightState>;
  /** The aircraft picked in that, by Aircraft.id. */
  crafts: Record<string, { name: string; registration: string }>;
}

/** What is known of a flight without opening it, as Flight has it. */
export interface LastPart {
  id: string;
  title: string;
  /** Airfield.id. */
  from: string;
  to: string;
  simulatorOnly: boolean;
  routes: {
    id: string;
    file: string;
    nm: number;
    source: "skydemon" | "simbrief";
    /** See Route.wayBack: not there in one kept by an older page. */
    wayBack?: boolean;
    /** The same of Route.direct. */
    direct?: boolean;
    /** And of Route.changed. */
    changed?: boolean;
    /** And of Route.pasted. */
    pasted?: boolean;
    /** The aircraft's. */
    name: string;
    registration: string;
    /** Whether the file has all of it, see RouteAircraft.from. */
    isWhole: boolean;
  }[];
}

/** A hand-over, for the button's place to say it. */
export interface Done {
  at: number;
  /** What was picked then: with other picks it is a hand-over still to do. */
  picks: PartialPicks;
  /** The departure on the page then, null for none, as told to SimBrief. */
  departure?: number | null;
  /** The file's name, "" for none. */
  name: string;
  /** Whether SkyDemon got the aircraft with it, true for a link. */
  whole: boolean;
  /** Whether the file went to the device's share sheet, see Saved. */
  shared?: boolean;
  /** Whether it went into SkyDemon's Routes folder, see folder.js. */
  inFolder?: boolean;
}

/**
 * How a file left the page: to the browser's downloads, to the share sheet
 * of a tablet or phone, where the pilot chose an app for it, or, "", not at
 * all, as the pilot closed that sheet.
 */
export type Saved = "saved" | "shared" | "";

/** What went wrong, or what to know, and the ways on. */
export interface Notice {
  /** Whether nothing went wrong: then it isn't marked in amber. */
  isFine?: boolean;
  /** Whether it says what to do next, and so stays, though it is fine. */
  stays?: boolean;
  /** One line for each, e.g. of a file that can't be read. */
  lines: Child[];
  /** What to do about it, "" for nothing. */
  more: Child;
  /** Beside "Close". */
  ways: Way[];
  /** Says it anew once points have other names, where that changes it. */
  anew?(): Notice | null;
  /** What it said before the wind went: that counts again once one came. */
  before?: Notice | null;
}

export interface Way {
  label: string;
  /**
   * What it does, or where it leads, which needs no script: "" for the page
   * anew, else in a tab of its own.
   */
  act?: () => void;
  href?: string;
  /** Whether that can't be done yet: its button holds the place. */
  isWaiting?: boolean;
}

/** How much room there is, and what the device can do. */
export interface Room {
  /** Up to 17em: a phone with very large text. */
  readonly tiny: boolean;
  /** Up to 23em: a small phone, or one with large text. */
  readonly narrow: boolean;
  /** From 45em on: an upright tablet. */
  readonly tablet: boolean;
  /** From 64em on: a tablet on its side, or a PC: two columns, no bar. */
  readonly big: boolean;
  /** From 85em on: a PC with room for one more column of words. */
  readonly roomy: boolean;
  /** Whether a finger points: then it is "tap", not "click". */
  readonly touch: boolean;
  /** Whether that is on an iPhone or iPad. */
  readonly apple: boolean;
  /** Whether it is in Safari there. */
  readonly safari: boolean;
}

/** A page as its module makes it, for app.js to show. */
export interface View {
  /** For the browser's tab, "" for the page's own title. */
  title: string;
  /**
   * Where what is shown is from, e.g. "3 SkyDemon routes": in the header
   * of a small screen. "" for the page's name.
   */
  from: string;
  /** What the main part holds. */
  readonly main: Child[];
  /**
   * The buttons at the foot of a small screen, above the tabs. A big one
   * has no bar: there the page has them in its right column itself. It is
   * read with each draw, so make them there where they change.
   */
  readonly acts: Child[];
  /** Called once it stands in the page, e.g. to measure. */
  shown?(): void;
  /**
   * Shows what changed in the state without making all anew. It returns
   * false where it can't, then the page is made again.
   */
  update?(): boolean;
  /**
   * Shows the ground as it came. Alone, as it comes by itself, so that the
   * rest isn't made anew while the pilot uses it.
   */
  updateTerrain?(): void;
  /** Called before it goes. */
  gone?(): void;
}

/** What each module gets: the state, and what it can do with it. */
export interface App {
  readonly state: State;
  readonly room: Room;
  /** The Go part, null until it runs. */
  readonly planner: Planner | null;
  /** Whether flights of the pilot's are being opened again after a reload. */
  readonly isReopening: boolean;
  /** Whether all is open again that this tab had before a reload. */
  readonly isReady: boolean;
  /** Whether what is open is the pilot's own, be it nothing. */
  readonly isOwn: boolean;
  /** How much of the Go part came, e.g. "40 %", "" for nothing to say. */
  readonly comes: string;
  /**
   * The Go part once it runs, with all open again that this tab had. It
   * fails where that can't be loaded, which the page then says itself.
   */
  ready(): Promise<Planner>;
  /** The Go part with the pilot's own files, once it runs: an example is
   * closed, the kept aircraft are there. Before anything of theirs. */
  own(): Promise<Planner>;
  /**
   * The same once it has the airports too, for what the pilot types as an
   * airfield's code. It throws why they didn't come: nameless has the words.
   */
  named(): Promise<Planner>;
  /**
   * The Go part with the example open, once both are loaded, null where the
   * pilot opened something of their own meanwhile. Where it fails noExample
   * has the words.
   */
  example(): Promise<Planner | null>;

  /**
   * Goes to a page, from its top: a step the browser's Back undoes.
   * Without a flight the plan is the start page.
   */
  go(page: PageName, change?: Partial<State>, isTab?: boolean): void;
  /**
   * Shows the state after a change, where the page is scrolled to and with
   * the focus where it was. It also remembers the state for a reload.
   */
  draw(): void;
  /** Draws what the pilot didn't ask for just now, see unpressed. */
  drawLate(): void;
  /**
   * As draw, but only once the browser has painted: for a pick, which the
   * drawing shows by itself, and which is to answer the finger before the
   * rest of the page follows. The state is remembered at once, and whatever
   * the pilot does next finds the page drawn.
   */
  drawSoon(): void;
  /** Takes what the Go part said is open and kept, and draws. */
  take(list: Listing): void;
  /**
   * The same without drawing: what was picked goes along, see carry.js,
   * which says what it returns.
   */
  relist(list: Listing, replaced?: FilesOpened["replaced"]): string;
  /**
   * Opens files beside the pilot's own, also SimBrief's answer, see
   * Session.open: showOpened of files.js then shows what they are.
   */
  open(
    sources: Source[],
    step?: (done: number) => void,
    isAlone?: (list: Listing) => boolean,
  ): Promise<Opening>;
  /**
   * Opens the files of a link in place of what is open, see
   * Session.openLinked: null where the pilot is to be asked first.
   */
  openLinked(
    sources: Source[],
    isAsked: boolean,
    step: (done: number) => void,
  ): Promise<Opening | null>;
  /** Has the aircraft be those the browser keeps by now. */
  recallAircraft(): Promise<void>;
  /** An open file as it was opened, by OpenFile.id, null for none. */
  contentOf(file: string): StoredFile | null;
  /** Shows what the page waits for, and how much is done: see State. */
  wait(busy: string, done?: number): void;
  /** What the pilot did with a flight, made if new. */
  flightState(flight: string): FlightState;
  /** Takes what the pilot did with flights before, by Flight.id. */
  takeFlights(flights: Record<string, FlightState>): void;
  /**
   * Picks an answer of a question for the flight shown, see pickFor, and
   * pickPower.
   */
  pick(question: Question, id: string): void;

  /**
   * Says something in answer to a tap, null for nothing: as draw, but with
   * the notice in view, wherever the page is scrolled to.
   */
  tell(notice: Notice | null): void;
  /**
   * What to say where the names of places can't be loaded, null for no
   * error: see Opening.nameless.
   */
  nameless(error: unknown): Notice | null;
  /**
   * Begins to load the names of places, as the pilot is about to open files or
   * to type a route: see Session.fetchNames.
   */
  fetchNames(): void;
  /**
   * Loads files of the ground, PlanTerrain.files, and then has the page show
   * it, see View.updateTerrain and Session.fetchTerrain.
   */
  fetchTerrain(files: string[]): void;
  /** The same of the airspace, Spaces.files. */
  fetchAirspace(files: string[]): void;
  /** The same of the names of mountains and passes, PeakNames.files. */
  fetchPeaks(files: string[]): void;
  /** Loads some for a flight to be made, but not for long, and shows nothing. */
  loadGround(files: string[]): Promise<void>;
  /** What to say where the example can't be opened, by what example threw. */
  noExample(error: unknown): Notice;
  /**
   * Reads what Open-Meteo answered, and keeps it for a reload, see
   * Session.forecast. It throws a CallError where that is no forecast, but
   * not for fields, the airfields' own one: null for none.
   */
  readWinds(
    url: string,
    answer: Answer,
    fields: { url: string; answer: Answer } | null,
  ): Promise<Winds>;
  /** A forecast by Winds.id, null for one that isn't here any more. */
  winds(id: string): Winds | null;
  /**
   * Reads what metars.eu answered to one of Plan.asks at a time, and keeps it
   * for a reload, see Session.report. It throws a CallError where that is no
   * METAR or TAF, and draws nothing.
   */
  readReport(ask: ReportAsk, answer: Answer, got: number): void;
  /**
   * The pilot's own distances, runways, rates, prices, powers and minima, or
   * those tried in the example.
   */
  mine(): Mine;
  /**
   * Changes them, and keeps them in this browser, but not the example's. It
   * says whether the browser keeps those it is to, and draws nothing.
   */
  changeMine(change: (mine: Mine) => Mine): boolean;
  /**
   * The currency of all costs, as the pilot picked it, else that of where the
   * browser is, e.g. "EUR", "" for none: see money.js.
   */
  readonly currency: string;
  /** Changes it, as changeMine does. */
  changeCurrency(currency: string): boolean;
  /** Closes files by OpenFile.id, and gives what is open then. */
  close(files: string[]): Listing;
  /** What a kept aircraft is stored under, by Aircraft.id, "" for none. */
  storedName(id: string): string;
  setStored(id: string, name: string): void;
  /**
   * Saves a file to the browser's downloads, or hands it to the share sheet
   * of a tablet or phone that shares such a file, and says which.
   */
  save(name: string, bytes: Uint8Array): Promise<Saved>;

  /**
   * Opens a sheet over the page, or shows it anew: make is called again
   * with each draw while it is open. Escape, "Close" and a tap beside it
   * close it, after which closed is called, but not after closeSheet. hear is
   * what a screen reader is told as it changes.
   */
  sheet(
    label: string,
    make: () => Child,
    closed?: () => void,
    hear?: () => string,
  ): void;
  /** The label of the sheet that is open, "" for none. */
  sheetOpen(): string;
  closeSheet(): void;
}

/** A file to open, see Session.open. */
export interface Source {
  /** Its name, "" for SimBrief's answer. */
  name: string;
  size: number;
  /** When it was saved, as the device has it, missing where that isn't known. */
  saved?: number;
  /** Gives the content, and fails where the device doesn't have it. */
  read(): Promise<Uint8Array>;
  /** How the Go part opens it, as a file if not said. */
  open?(planner: Planner, bytes: Uint8Array, name: string): Opened;
}

/** What became of files opened, see Session.open. */
export interface FilesOpened {
  /** Also those that only name points, which aren't open after that. */
  opened: Opened[];
  /**
   * The versions of them that were open before, whose place they took, by
   * OpenFile.id, each with its content.
   */
  replaced: { was: string; now: string; file: StoredFile }[];
  /**
   * Those that can't be, by their names: problem is null where the device
   * doesn't give the content.
   */
  wrong: { name: string; problem: Problem | null }[];
  /**
   * Why the airports' names and elevations aren't there, null where they
   * are, or may still come.
   */
  nameless: unknown;
  /** Whether this browser keeps the names of points, see Opened.names. */
  keepsNames: boolean;
  /** What the pilot had open and kept before, and has now. */
  before: Listing;
  list: Listing;
}

/** The same for the page, see App.open. */
export interface Opening extends FilesOpened {
  /** The flight shown before, as it was, null for none. */
  shown: Flight | null;
  /**
   * The aircraft picked for it, where that can't fly it any more, else "".
   */
  lost: string;
}
