package main

import (
	"errors"
	"log"
	"sync"
	"sync/atomic"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
)

// errFormsNoRoutes: the route server never ran, e.g. without SkyDemon's
// folder.
var errFormsNoRoutes = errors.New("SkyDemon's Routes folder not found")

// formsReadyText is what the tray's File on VATSIM, Plan in SimBrief and
// Save route for MSFS tell before the route server runs.
const formsReadyText = "SkyDemon's routes aren't ready yet; try again in a moment."

// trayForm is a form the tray opens in the browser: what it tells when
// the form doesn't open, and how the route server opens it.
type trayForm struct {
	// name is the form's, e.g. "VATSIM's flight plan form", and noPlan
	// starts what is told when the route makes none.
	name, noPlan string
	open         func(srv *routeserver.Server, client string) error
}

// vatsimTray is VATSIM's flight plan form, for File on VATSIM.
func vatsimTray() trayForm {
	return trayForm{
		name: "VATSIM's flight plan form", noPlan: "No flight plan for VATSIM: ",
		open: (*routeserver.Server).OpenVATSIM,
	}
}

// simbriefTray is SimBrief's dispatch page, for Plan in SimBrief.
func simbriefTray() trayForm {
	return trayForm{
		name: "SimBrief's dispatch page", noPlan: "No plan for SimBrief: ",
		open: (*routeserver.Server).OpenSimBrief,
	}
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
	// docs is the Documents folder, for userfolders.BlockedText:
	// documentsDir, or a test's.
	docs func() (string, error)
	// airports are the sim's, or those kept.
	airports *airportStore
	// importer imports the latest SimBrief plan for the EFB app, as the
	// tray's Import latest SimBrief plan does, one at a time of both, and
	// answer answers its question; nil for none. Set before the route
	// server is made.
	importer routeserver.Importer
	answer   routeserver.Answerer
	// simbrief looks for new SimBrief plans more often as one is about to
	// be made, and has the EFB app told of one imported by itself; nil
	// for none. Set before the route server is made.
	simbrief *simbriefimport.Watch
	// setup keeps the cockpit set-up's switch, nil for the one in appDir,
	// see cockpitSetupOf, or a test's.
	setup routeserver.Setup
	// simFlight is the flight the sim runs, see
	// routeserver.Config.SimFlight, nil for none. Set before the route
	// server is made.
	simFlight func() int
	// weather takes the sim's METARs for GDL90, see
	// routeserver.Config.Weather, nil for none. Set before the route
	// server is made.
	weather routeserver.Weather
	// work is the forms being opened, and the plans being saved, for the
	// tray.
	work background.Work
	// simbriefPounds is whether the SimBrief plan fetched last, see
	// fetched, gives its weights in pounds, for the route server's
	// SimBriefPounds.
	simbriefPounds atomic.Bool

	mu  sync.Mutex
	srv *routeserver.Server
	// failed: the route server won't run; offLine: one that tells only
	// why, see servesOff, runs in its place, with the tray's line of it.
	failed  bool
	offLine string
}

// newServerLink returns the link to the route server, which gets
// airports.
func newServerLink(airports *airportStore, l *log.Logger) *serverLink {
	return &serverLink{log: l, open: openBrowser, docs: documentsDir, airports: airports}
}

// configure has the route server of cfg open the forms through f, see
// setServer, import through its importer and answer, give SimBrief's
// weights in the units of the plan fetched last, see fetched, tell its
// SimBrief watch when a plan is about to be made, keep the cockpit
// set-up's switch in its setup, tell the sim's flight by its simFlight,
// and hand its weather the sim's METARs.
func (link *serverLink) configure(cfg *routeserver.Config) {
	cfg.Airports, cfg.KnownAirports, cfg.Open = link.airports.current, link.airports.known, link.open
	cfg.Importer, cfg.Answer = link.importer, link.answer
	cfg.SimBriefPounds = link.simbriefPounds.Load
	cfg.Setup = cockpitSetupOf(link.setup, link.log)
	cfg.SimFlight = link.simFlight
	cfg.Weather = link.weather

	if link.simbrief != nil {
		link.simbrief.Configure(cfg)
	}
}

// fetched notes the units of plan, the pilot's latest SimBrief plan as
// the import fetched it, for Plan in SimBrief: pounds, or kg, also of a
// plan whose units can't be read.
func (link *serverLink) fetched(plan *simbrief.Plan) {
	link.simbriefPounds.Store(plan.Pounds)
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

// servesOff notes that the route server won't run. With line, the tray's
// line of it, a server runs in its place that tells the route plugin and
// the EFB app why, and hands the EFB app the notices, see unanswered;
// "" for none in its place.
func (link *serverLink) servesOff(line string) {
	link.mu.Lock()
	defer link.mu.Unlock()

	link.failed, link.offLine = true, line
}

// wontRun reports whether the route server won't run, see servesOff:
// the forms have none.
func (link *serverLink) wontRun() bool {
	link.mu.Lock()
	defer link.mu.Unlock()

	return link.failed
}

// unanswered reports whether no server answers the EFB app: the route
// server won't run, and none that tells why runs in its place, see
// servesOff.
func (link *serverLink) unanswered() bool {
	link.mu.Lock()
	defer link.mu.Unlock()

	return link.failed && link.offLine == ""
}

// offStatus is the tray's line of the server that tells only why, see
// servesOff, "" for none.
func (link *serverLink) offStatus() string {
	link.mu.Lock()
	defer link.mu.Unlock()

	return link.offLine
}

// forTray is file of form for the tray, nil when off, with -no-route.
func (link *serverLink) forTray(form trayForm, off bool) func(func(string, bool)) {
	if off {
		return nil
	}

	return func(report func(string, bool)) {
		link.work.Run(func() (string, bool) { return link.fileNow(&form) }, report)
	}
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
	srv, failed := link.srv, link.failed
	link.mu.Unlock()

	switch {
	case srv == nil && failed:
		link.log.Printf("route: %s%v", noPlan, errFormsNoRoutes)

		return nil, noPlan + prose.FullStop(errFormsNoRoutes), true
	case srv == nil:
		// The plugin is still being installed, at the start.
		return nil, formsReadyText, false
	}

	return srv, "", false
}

// fileNow opens form, and returns what to tell when it didn't open, and
// whether that is an error, rather than its being opened already.
func (link *serverLink) fileNow(form *trayForm) (string, bool) {
	srv, text, isErr := link.ready(form.noPlan)
	if srv == nil {
		return text, isErr
	}

	err := form.open(srv, "the tray")

	switch {
	case err == nil:
		return "", false
	case errors.Is(err, routeserver.ErrJustOpened):
		return form.justText(), false
	case errors.Is(err, routeserver.ErrBeingOpened):
		return form.beingText(), false
	case errors.Is(err, routeserver.ErrNotOpened):
		// The route server logged why.
		return form.failedText(), true
	default:
		link.log.Printf("route: %s%v", form.noPlan, err)

		return form.noPlan + prose.FullStop(err), true
	}
}
