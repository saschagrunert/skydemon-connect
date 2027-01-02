package main

import (
	"errors"
	"log"
	"sync"
	"sync/atomic"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// errFormsNoRoutes: the route server never ran, e.g. without SkyDemon's
// folder.
var errFormsNoRoutes = errors.New("SkyDemon's Routes folder not found")

// formsReadyText is what the tray's File on VATSIM, Copy ICAO flight plan,
// Plan in SimBrief and Save route for MSFS tell before the route server runs.
const formsReadyText = "SkyDemon's routes aren't ready yet; try again in a moment."

// trayForm is a form the tray opens in the browser, or, see avionicsTray,
// what it does with a route picked alike: what it tells when the form
// doesn't open, and how the route server opens it.
type trayForm struct {
	// name is the form's, e.g. "VATSIM's flight plan form", and noPlan
	// starts what is told when the route makes none.
	name, noPlan string
	// open opens the form of the route of the newest file numbered
	// route, 0 for the route handed out.
	open func(srv *routeserver.Server, client string, route int, revision string) error
}

// vatsimTray is VATSIM's flight plan form, for File on VATSIM.
func vatsimTray() trayForm {
	return trayForm{
		name: "VATSIM's flight plan form", noPlan: "No flight plan for VATSIM: ",
		open: (*routeserver.Server).OpenVATSIMRoute,
	}
}

// simbriefTray is SimBrief's dispatch page, for Plan in SimBrief.
func simbriefTray() trayForm {
	return trayForm{
		name: "SimBrief's dispatch page", noPlan: "No plan for SimBrief: ",
		open: (*routeserver.Server).OpenSimBriefRoute,
	}
}

// chartsTray is Navigraph Charts, for Open in Navigraph Charts.
func chartsTray() trayForm {
	return trayForm{
		name: "Navigraph Charts", noPlan: "No route for Navigraph Charts: ",
		open: (*routeserver.Server).OpenChartsRoute,
	}
}

// avionicsTray hands out a route to the avionics, for Route for the
// avionics: no form, so without a name, as it only fails as one whose
// route makes none.
func avionicsTray() trayForm {
	return trayForm{noPlan: "Route not handed out: ", open: (*routeserver.Server).PickRoute}
}

// failedText says that no browser opened the form.
func (f *trayForm) failedText() string { return "Couldn't open " + f.name + " in the browser." }

// justText says that the form opened a moment ago.
func (f *trayForm) justText() string {
	return f.name + " was opened a moment ago, from the EFB or here. " +
		"If it didn't come up, try again in a few seconds."
}

// beingText says that the form is being opened.
func (f *trayForm) beingText() string { return f.name + " is being opened in the browser." }

// serverLink is the link to the route server, which comes later, if at
// all, for the tray's VATSIM flight plan form and SimBrief dispatch page
// for the newest route, its plan for MSFS and its status, and the server's
// airports: the sim's, kept in a file, see airportStore.
type serverLink struct {
	log *log.Logger
	// open opens a URL in the browser: openBrowser, or a test's.
	open func(string) error
	// copyText puts a text on the clipboard: copyText, or a test's.
	copyText func(string) error
	// docs is the Documents folder, for userfolders.BlockedText:
	// documentsDir, or a test's.
	docs func() (string, error)
	// airports are the sim's, or those kept.
	airports *airportStore
	// importer imports the latest SimBrief plan for the EFB app, as the
	// tray's Import latest SimBrief plan does, one at a time of both, and
	// answer answers its question; openPlan opens the plan in SkyDemon; nil
	// for none. Set before the route server is made.
	importer routeserver.Importer
	answer   routeserver.Answerer
	openPlan routeserver.Importer
	// over tells of a route saved over the plan imported, see
	// routeserver.Config.SimBriefOver, nil for never. Set before the route
	// server is made.
	over func(path string) string
	// planned gives the SID and the STAR SimBrief planned, see
	// routeserver.Config.SimBriefPlanned, nil for never. Set before the
	// route server is made.
	planned func(path string) func(r *flightplan.Route) simbrief.Procedures
	// seated gives the SimBrief plan a route has its people and its baggage
	// of, see routeserver.Config.SimBriefSeated, nil for never. Set before
	// the route server is made.
	seated func(path string) func(r *flightplan.Route) (*simbrief.Plan, bool)
	// sent is told of each route SimBrief's page opened with, see
	// routeserver.Config.SimBriefOpened, nil for none. Set before the
	// route server is made.
	sent func(departure, destination string)
	// setup keeps the cockpit set-up's switch, nil for the one in appDir,
	// see cockpitSetupOf, or a test's.
	setup routeserver.Setup
	// setupLoads keeps alike the switch of the fuel and payload in it,
	// see cockpitLoadsOf.
	setupLoads routeserver.Setup
	// setupNext keeps alike the switch of the next frequency on standby,
	// see cockpitNextOf.
	setupNext routeserver.Setup
	// setupBug keeps alike the switch of the heading bug and course, see
	// cockpitBugOf.
	setupBug routeserver.Setup
	// setupRefuel keeps alike the switch of the fuel at a stop, see
	// cockpitRefuelOf.
	setupRefuel routeserver.Setup
	// simFlight is the flight the sim runs, see
	// routeserver.Config.SimFlight, nil for none. Set before the route
	// server is made.
	simFlight func() int
	// takeoff is the takeoff of the flight in the air, see
	// routeserver.Config.Takeoff, set alike, nil for none.
	takeoff func() (position.Takeoff, bool)
	// weather takes the sim's METARs for GDL90, see
	// routeserver.Config.Weather, nil for none. Set before the route
	// server is made.
	weather routeserver.Weather
	// window is the window of the EFB app's page in the PC's browser, nil
	// for none. Set before the route server is made.
	window *pageWindow
	// notConnected is what the EFB app is told of a SkyDemon that isn't
	// connected, see routeserver.Config.NotConnected, nil for nothing.
	// Set before the route server is made.
	notConnected func() string
	// work is the forms being opened, and the plans being saved, for the
	// tray.
	work background.Work
	// simbriefUnits are the units of the SimBrief plan fetched last, see
	// fetched, nil before one, for the route server's SimBriefPounds, see
	// simbriefPounds; airframes are the pilot's SimBrief airframes of
	// the plans fetched, kept in appDir, for its SimBriefAirframes, of
	// the SimBrief user set up there, see simbriefAirframes.
	simbriefUnits atomic.Pointer[planUnits]
	airframes     *simbriefimport.Airframes
	appDir        string

	mu  sync.Mutex
	srv *routeserver.Server
	// off: the route server won't run, but one that tells only why in its
	// place, see servesOff.
	off bool
}

// newServerLink returns the link to the route server, which gets
// airports, with the SimBrief user and airframes in dir, appDir, "" for
// none.
func newServerLink(airports *airportStore, dir string, l *log.Logger) *serverLink {
	return &serverLink{
		log: l, open: openBrowser, copyText: copyText, docs: documentsDir,
		airports:  airports,
		airframes: simbriefimport.NewAirframes(dir, l), appDir: dir,
	}
}

// configure has the route server of cfg open the forms through link, see
// setServer, import through its importer and answer, give SimBrief's
// weights in the units of the plan fetched last, and name the pilot's
// SimBrief airframe of the plans fetched, see fetched: what only the
// routes have, see commonConfig for the rest.
func (link *serverLink) configure(cfg *routeserver.Config) {
	cfg.Airports, cfg.KnownAirports, cfg.Open = link.airports.current, link.airports.known, link.open
	cfg.Importer, cfg.Answer = link.importer, link.answer
	cfg.OpenPlan = link.openPlan
	cfg.SimBriefPounds = link.simbriefPounds
	cfg.SimBriefAirframes = link.simbriefAirframes
	cfg.SimBriefOpened, cfg.SimBriefOver = link.sent, link.over
	cfg.SimBriefPlanned, cfg.SimBriefSeated = link.planned, link.seated
}

// pageWindow is the link's window for the route server, nil for none: a
// nil pointer would be one that isn't nil.
func (link *serverLink) pageWindow() routeserver.Window {
	if link.window == nil {
		return nil
	}

	return link.window
}

// fetched notes the units of plan, the pilot's latest SimBrief plan as
// the import fetched it for u, for Plan in SimBrief: pounds, or kg, those
// before of a plan whose units can't be read; and its airframe, see
// simbriefimport.Airframes.Note, first, so that it is kept once the
// units tell of the plan.
func (link *serverLink) fetched(plan *simbrief.Plan, u simbrief.User) {
	link.airframes.Note(plan, u)

	if !plan.UnitsUnread {
		link.simbriefUnits.Store(&planUnits{user: u, pounds: plan.Pounds})
	}
}

// planUnits are whether a SimBrief plan gives its weights in pounds, and
// whose it is.
type planUnits struct {
	user   simbrief.User
	pounds bool
}

// simbriefPounds is whether the SimBrief plan fetched last gives its
// weights in pounds, as the airframes, see simbriefAirframes, only that
// of the SimBrief user set up now: before one of theirs was fetched since
// the start, as the airframes kept it, see
// simbriefimport.Airframes.Pounds, so that a pilot who plans in pounds
// stays with them; and whether that is known: not without a user, or a
// plan of theirs whose units could be read.
func (link *serverLink) simbriefPounds() (bool, bool) {
	u, _, err := simbriefimport.User(link.appDir)
	if err != nil {
		return false, false
	}

	units := link.simbriefUnits.Load()
	if units == nil || u != units.user {
		return link.airframes.Pounds(u)
	}

	return units.pounds, true
}

// simbriefAirframes are the pilot's SimBrief airframes kept for
// registration, of the SimBrief user set up now, see
// simbriefimport.Airframes.Of: none without one.
func (link *serverLink) simbriefAirframes(registration string) []forms.SimBriefAirframe {
	u, _, err := simbriefimport.User(link.appDir)
	if err != nil {
		return nil
	}

	return link.airframes.Of(registration, u)
}

// setServer hands over the route server, configured, before it serves.
func (link *serverLink) setServer(s *routeserver.Server) {
	link.mu.Lock()
	defer link.mu.Unlock()

	link.srv = s
}

// current is the route server, nil before it runs.
func (link *serverLink) current() *routeserver.Server {
	link.mu.Lock()
	defer link.mu.Unlock()

	return link.srv
}

// servesOff notes that the route server won't run, without SkyDemon's
// Routes folder, but one in its place that tells the route plugin and the
// EFB app why, and hands the EFB app the notices, see serveNoFolder.
func (link *serverLink) servesOff() {
	link.mu.Lock()
	defer link.mu.Unlock()

	link.off = true
}

// wontRun reports whether the route server won't run, see servesOff:
// the forms have none.
func (link *serverLink) wontRun() bool {
	link.mu.Lock()
	defer link.mu.Unlock()

	return link.off
}

// offStatus is the tray's line of the server that tells only why, see
// servesOff, "" for none.
func (link *serverLink) offStatus() string {
	if link.wontRun() {
		return noDocumentsLine
	}

	return ""
}

// forTray is file of form for the tray, of the route of the newest file
// it names, 0 for the route handed out, nil when off, with -no-route.
func (link *serverLink) forTray(form trayForm, off bool) func(int, string, func(string, bool)) {
	if off {
		return nil
	}

	return func(route int, revision string, report func(string, bool)) {
		link.work.Run(func() (string, bool) { return link.fileNow(&form, route, revision) }, report)
	}
}

// formRoutes are the routes of the newest file the tray's forms can be
// filled in with, see routeserver.Server.FormRoutes, none before the
// route server runs.
func (link *serverLink) formRoutes() ([]tray.FormRoute, string) {
	srv := link.current()
	if srv == nil {
		return nil, ""
	}

	routes, served, revision := srv.FormRoutes()
	out := make([]tray.FormRoute, 0, len(routes))

	for _, r := range routes {
		out = append(out, tray.FormRoute{Number: r.Number, Name: r.Name, Now: r.Number == served})
	}

	return out, revision
}

// close lets no more forms be opened, nor plans saved, nor the airports
// kept read in the background, and returns once those being are.
func (link *serverLink) close() {
	link.work.Close()
	link.airports.close()
}

// ready is the route server, nil before it runs, and else what to tell,
// a reason after noPlan, with whether it is an error.
func (link *serverLink) ready(noPlan string) (*routeserver.Server, string, bool) {
	link.mu.Lock()
	srv, off := link.srv, link.off
	link.mu.Unlock()

	switch {
	case srv == nil && off:
		link.log.Printf("route: %s%v", noPlan, errFormsNoRoutes)

		return nil, noPlan + prose.FullStop(errFormsNoRoutes), true
	case srv == nil:
		// The plugin is still being installed, at the start.
		return nil, formsReadyText, false
	}

	return srv, "", false
}

// fileNow opens form, of the route of the newest file numbered route, 0
// for the route handed out, and returns what to tell when it didn't open,
// and whether that is an error, rather than its being opened already.
func (link *serverLink) fileNow(form *trayForm, route int, revision string) (string, bool) {
	srv, text, isErr := link.ready(form.noPlan)
	if srv == nil {
		return text, isErr
	}

	err := form.open(srv, "the tray", route, revision)

	switch {
	case err == nil:
		return "", false
	case errors.Is(err, formopen.ErrJustOpened):
		return form.justText(), false
	case errors.Is(err, formopen.ErrBeingOpened):
		return form.beingText(), false
	case errors.Is(err, formopen.ErrNotOpened):
		// The route server logged why.
		return form.failedText(), true
	default:
		link.log.Printf("route: %s%v", form.noPlan, err)

		return form.noPlan + prose.FullStop(err), true
	}
}
