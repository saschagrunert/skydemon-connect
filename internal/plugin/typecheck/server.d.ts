// The JSON SkyDemonConnect's route server sends the plugin's scripts, and
// takes from the EFB app, as its Go types make it: see internal/route,
// internal/aircraft and internal/routeserver. TestServerTypes checks
// each interface's keys against the json tags of its Go type, a key
// optional where it is omitempty. A Go slice without omitempty may be
// nil, which is null in JSON; a pointer too.

// route.Route: the route last saved in SkyDemon, see routeOf.
interface ServerRoute {
  id: string;
  name: string;
  routeNumber: number;
  routeCount: number;
  follows: string;
  picked?: boolean;
  // Never null: the server serves no route without points.
  points: ServerPoint[];
  airports?: string[];
  savedAt: number;
  levelFt: number;
  flightLevel: boolean;
  vfr: boolean;
  aircraft: ServerAircraft;
  loads: ServerLoad[] | null;
  fuelUnit: string;
  fuelShown: string;
  fuelUnitAssumed: boolean;
  performance: ServerPerformance | null;
  profile: ServerProfile | null;
  cockpitSetup: boolean;
  cockpitLoads: boolean;
  cockpitSetupDone?: string;
  cockpitSetupRun?: number;
  cockpitSetupPlan?: number;
  cockpitSetupState?: string;
  avionicsPlan?: string;
  avionicsProcedures?: string;
  routeState?: string;
  routeText?: string;
  routeChosen?: boolean;
  notices?: ServerNotice[];
  simFlight?: number;
  gdl90Weather?: number;
  wanted?: ServerWanted;
  alternate?: ServerAlternate;
  alternates?: string[];
  noAirfield?: string;
  savedOver?: string;
  procedures?: ServerProcedures;
  formRoutes?: ServerFormRoute[];
  formRevision?: string;
  version?: string;
  window?: string;
  notConnected?: string;
}

// route.Alternate: where to go instead of the route's destination.
interface ServerAlternate {
  code: string;
  lat: number;
  lon: number;
  levelFt: number;
  flightLevel: boolean;
}

// route.Procedures: the SID and the STAR SimBrief planned for the route.
interface ServerProcedures {
  sid?: string;
  sidVia?: string;
  sidTo?: string;
  runway?: string;
  star?: string;
  via?: string;
  starTo?: string;
  arrivalRunway?: string;
}

// route.FormRoute: a route of the route's file the forms can be filled
// in with, see FileOpener.
interface ServerFormRoute {
  number: number;
  name: string;
}

// route.Wanted: what the pilot has the route plugin do from the EFB app's
// page.
interface ServerWanted {
  do: string;
  route?: string;
}

// route.Notice: what SkyDemonConnect tells the pilot while MSFS runs, in
// place of its tray's balloons.
interface ServerNotice {
  id: number;
  text: string;
  warning: boolean;
}

// route.Point: a point of the route.
interface ServerPoint {
  lat: number;
  lon: number;
  levelFt: number;
  flightLevel: boolean;
  levelAtEnd: boolean;
  aerodrome: boolean;
  type: string;
  name?: string;
  ident?: string;
  nameFrom?: string;
}

// route.Aircraft: the aircraft the route is planned for.
interface ServerAircraft {
  name: string;
  registration: string;
}

// route.Load: what a loading point of the route holds.
interface ServerLoad {
  name: string;
  fuel: boolean;
  amount: number;
}

// route.CruiseEntry: one level of a cruise profile.
interface ServerCruiseEntry {
  levelFt: number;
  kt: number;
  burn: number;
}

// route.Performance: the aircraft's performance the route is planned
// with.
interface ServerPerformance {
  cruise: string;
  trueAirspeed: boolean;
  entries: ServerCruiseEntry[] | null;
  climbFpm: number;
  climbFpmCeiling: number;
  climbKias: number;
  climbBurn: number;
  climbBurnCeiling: number;
  descentFpm: number;
  descentKias: number;
  descentBurn: number;
  ceilingFt: number;
  taxiFuel: number;
}

// route.Profile: the aircraft's masses and fuel, to check the sim's
// aircraft against.
interface ServerProfile {
  emptyKg: number;
  maxKg: number;
  envelopeMaxKg: number;
  fuelCapacity: number;
  fuelUnusable: number;
  fuelKgPerL: number;
}

// aircraft.Sim: the sim's aircraft as the EFB app sends it to /aircraft.
interface SimAircraft {
  title: string;
  atcId: string;
  atcModel: string;
  emptyLbs: number;
  maxGrossLbs: number;
  engineType: number;
  fuelLbsPerGal: number;
  unusableGal: number;
  tanks: SimTank[];
  stations: SimStation[];
  climbKt: number;
  cruiseKt: number;
  cruiseAltFt: number;
  fuelFlowPph: number;
}

// aircraft.SimTank: a fuel tank, with its capacity in US gallons.
interface SimTank {
  name: string;
  gal: number;
}

// aircraft.SimStation: a payload station, with its weight now.
interface SimStation {
  name: string;
  lbs: number;
}

// aircraft.Measured: the cruise measured the EFB app posts to /measured.
interface MeasuredCruise {
  title: string;
  levels: MeasuredLevel[];
}

// aircraft.Level: a level of a cruise measured.
interface MeasuredLevel {
  altFt: number;
  kt: number;
  gph: number;
  minutes: number;
}

// aircraft.Result: /aircraft's answer, the SkyDemon aircraft made.
interface AircraftResult {
  file: string;
  folder: string;
  skydemonFolder: string;
  fromSim: string[] | null;
  fromSimBrief: string[] | null;
  defaults: string[] | null;
  handbook: string[] | null;
  measured: string[] | null;
  simBrief: string;
}

// routeserver.Imported: what an import of the latest SimBrief plan for the
// EFB app did, or, with ask, the ID of the question text asks, which a
// POST to /simbrief-answer answers; the answer's has no ask. opens says
// that a POST to /simbrief-open opens the plan saved, which answers text.
// procedures is text's line of the SID and the STAR.
interface ImportResult {
  text: string;
  procedures?: string;
  ask?: string;
  warns?: boolean;
  opens?: boolean;
}

// routeserver.SetupState: whether the cockpit set-up, and the fuel and
// payload in it, are on, as /cockpit-setup answers.
interface SetupResult {
  cockpitSetup: boolean;
  cockpitLoads: boolean;
}

// routeserver.FISAnswer: the FIS of an airport, or of the aircraft in
// flight, as /fis answers.
interface ServerFIS {
  mhz?: number;
  name?: string;
  sector?: string;
  edgeNm?: number;
  limitFt?: number;
  reason?: string;
}

// weatherpost.Post: the sim's METARs as the EFB app sends them to
// /weather.
interface WeatherPost {
  metars: SimMETAR[] | null;
  simFlight: number;
}

// weatherpost.PostedMETAR: a METAR of the sim's, by its station, with
// where the station's airport lies, where known.
interface SimMETAR {
  ident: string;
  text: string;
  lat?: number;
  lon?: number;
}
