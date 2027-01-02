// Package webplan is what the planner's page knows and works out: it opens
// a pilot's SkyDemon files and SimBrief plans, compares altitudes, powers,
// routes and aircraft, and makes the files and links the page hands over.
// cmd/web makes it the page's one function, as WebAssembly.
//
// It is given bytes and gives JSON, or a file's bytes: it has no network,
// no file system and no clock, and it imports nothing of the browser's, so
// that its tests run as any other package's. A call that needs the time
// gets it as an argument. The page draws and stores, and works out nothing
// itself.
//
// web/planner.d.ts is the contract with the page and says what each field
// is; contract.go has the same types here, compared by TestContract. A
// Planner holds the open files and the kept aircraft, and Planner.Call
// answers a call by its name, see calls in call.go. session.go has what is
// open: files, their routes and aircraft, and the flights these make.
//
// # Where what is
//
//   - Opening: files.go tells a file by its content and reads it, flights.go
//     groups the routes to flights and trips, keep.go keeps aircraft, and
//     hangar.go shows them to flightplan as SkyDemon's folder of them.
//     simbrief.go asks SimBrief and takes its answer, simbriefxml.go one
//     saved as XML, and simbriefroute.go makes the route of it. airports.go
//     has the names of places, towns.go those of towns, exports.go reads
//     those SkyDemon's other files have of points, and known.go keeps them.
//     windsrequest.go says what forecast to ask Open-Meteo for, and winds.go
//     reads and keeps it, with ground.go the part of it at the ground, and
//     fieldwinds.go does both for the air at the airfields themselves.
//     reports.go says which METARs and TAFs to ask metars.eu for, keeps them
//     and finds an airfield's: taf.go reads a TAF and what of it applies at a
//     time, groups.go and weather.go the groups of both, and groupwords.go
//     says them.
//   - The sums: pick.go says what a flight's picks are and what route they
//     make, loads.go what is aboard, legs and names of points are in
//     points.go, and flight.go flies it, in altitudes of levels.go and with
//     a power of cruise.go, in the wind of air.go. sums.go rounds and weighs
//     that, in units.go's units, balance.go has the package balance compare
//     it with the aircraft's envelope, and needed.go adds up the fuel it
//     needs with its reserves, for plan.go, choices.go and trip.go.
//     distances.go has internal/distances work out the takeoff and the
//     landings, on the runways runways.go reads of the airports' file, or the
//     pilot's own, in the worst of the weathers worst.go has, and sky.go
//     compares the clouds and the visibility there with the pilot's minima,
//     as onway.go does with those of airports near the way.
//     cost.go is what a flight costs, by its aircraft's rate or the pilot's own.
//     notes.go tells what the figures don't. eet.go and balanceof.go are of the
//     exe, not of the page: the time of a flight for VATSIM's form, and its
//     balance for the EFB app. terrain.go finds the highest ground below a
//     flight, in the tiles of internal/terrain the page has loaded, map.go makes
//     the small map of its routes, and drawnair.go what else its drawing has: the
//     night and the clouds.
//   - Handing over: handover.go makes the file for SkyDemon, the pilot's own
//     with only the picked values replaced: document.go and outline.go know
//     where in it these are, change.go replaces them and compares what comes
//     out, names.go names it. wayback.go makes the way back of a flight,
//     paste.go a route from a text, be it two airfields, at the altitude that
//     quick.go has for it, in an aircraft that is here or a ready-made one of
//     ready.go, and reroute.go one by other points, which find.go
//     looks for: each a file to open here. destinations.go picks airfields to fly
//     to in a time and says what to ask of their weather, and
//     destinationsweather.go reads that and has the best first. send.go packs a flight, or its trip,
//     for a link.
//     simbrieflink.go fills in SimBrief's page, and flightplan.go VATSIM's form
//     and the ICAO flight plan.
//   - The aircraft's page: aircraft.go compares SkyDemon's with SimBrief's,
//     starter.go makes one for SkyDemon of SimBrief's, and values.go has the
//     values both tell of. performance.go says what one does at an altitude,
//     and pair.go puts that of two beside each other.
//
// # How it counts
//
// In still air first. The climb's rate falls evenly from sea level to the
// ceiling, and so does its burn, and it ends there: an altitude above is
// flown at the ceiling. Indicated airspeeds are made true by
// flightplan.TASPerFoot. The climb starts at the departure's elevation,
// the descent ends 1,000 ft above the destination's, and the time from
// there to the ground isn't counted. Between two legs the altitude changes
// where SkyDemon's LevelChange has it: before the leg starts, or from its
// start on, see leg. Cruise is by the profile at the altitude, as
// flightplan has it. An aircraft without climb or descent
// figures has none counted, and a note says so: none are made up. The EFB
// app counts all this so, too, see internal/plugin/src/efb/climb.js.
//
// With a forecast, see Air, the same flight is worked out again in its
// wind. That changes only what way is made over the ground: a climb takes as
// long and burns as much, and the altitudes to choose stay those of still
// air. The way is cut into pieces of 2 NM or less, each with the wind of the
// nearest corner of a grid of half a degree, between two levels and two
// hours of the forecast. When a piece is passed depends on the wind before
// it, so the flight is worked out until its time stays the same. Outside of
// the forecast's levels and hours the nearest one holds. Where the wind
// leaves 10 kt or less over the ground, or blows faster across the track
// than the aircraft flies, nothing is counted.
//
// For the distances of a takeoff or a landing, and for nothing else, the worst
// counts of the forecast, the TAF then and a METAR of about then, for each
// runway by itself, see worst.go: so no figure is better by a report.
//
// Fuel is counted as the EFB app counts it, see docs/rules.md: what the
// tanks hold less what of all of them can't be used, also of an empty one,
// then less what taxiing takes, which each flight of a trip does. The flight
// itself starts with the takeoff, and so does its time.
//
// The balance goes by the same weights, all of the fuel among them, each at
// its lever arm in SkyDemon, along the whole flight, as an envelope may be
// hollow. Tanks are emptied alike, see balance.Of, and what SkyDemon has
// no arm, no place or no envelope for has no balance: none is guessed.
//
// What a flight needs is added up as SkyDemon's page Fuel does, of what the
// aircraft has there: the taxi fuel, the trip, the way on to the alternate,
// the holding, the landing, a part of the trip and the final reserve, see
// needed.go. The way to the alternate is a flight of its own, from the ground
// of the destination up to the alternate's altitude and down again, in the
// forecast where that has all of it: SkyDemon counts it without the climb and
// the descent, so with an alternate mostly more fuel is needed here.
//
// Distances and tracks are those of rhumb lines, as the EFB app's pilot log
// has them: SkyDemon's legs are RhumbLineRoutes.
//
// # Test data and the example
//
// testdata/golden.json has flights with the figures worked out for the
// page's design by another program of the same model: the same inputs must
// give the same figures. They start with the takeoff, on what is usable
// then, and their airspeeds are rounded half up, as the EFB app's are.
// testdata/pilotlog.json has flights as this package counts them: a test of
// the EFB app's scripts counts these and golden.json's again.
// testdata/wind.json has flights in made-up winds, each a formula, with the
// figures of such a program too.
// testdata/answers.txt is what the page's calls answer of the example and
// of SimBrief plans. go test -update writes both anew. testdata/example has
// made-up files of golden.json's first flights, EDKB-EDFE by three routes
// and the way back, their aircraft and their airports. They are the page's
// example too: make web copies them to example/ beside the page.
package webplan
