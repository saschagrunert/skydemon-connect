package main

import (
	"errors"
	"log"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/win"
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

// forms are VATSIM's flight plan form and SimBrief's dispatch page for the
// newest route, for the tray and the EFB app: the route server's once it
// runs, with the sim's airports, kept in a file, see airportStore.
type forms struct {
	log *log.Logger
	// open opens a URL in the browser: openBrowser, or a test's.
	open func(string) error
	// docs is the Documents folder, for blockedText: documentsDir, or a
	// test's.
	docs func() (string, error)
	// airports are the sim's, or those kept.
	airports *airportStore
	// work is the forms being opened, and the plans being saved, for the
	// tray.
	work background

	mu  sync.Mutex
	srv *routeserver.Server
	// failed: the route server won't run.
	failed bool
}

// newForms returns the forms, with the airports kept in cache.
func newForms(cache string, l *log.Logger) *forms {
	return &forms{
		log: l, open: openBrowser, docs: documentsDir, airports: newAirportStore(cache, l),
	}
}

// configure has the route server of cfg open the forms through f, see
// setServer.
func (f *forms) configure(cfg *routeserver.Config) {
	cfg.Airports, cfg.KnownAirports, cfg.Open = f.currentAirports, f.airports.known, f.open
}

// setServer hands over the route server, configured, before it serves.
func (f *forms) setServer(s *routeserver.Server) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.srv = s
}

// current is the route server, nil before it runs.
func (f *forms) current() *routeserver.Server {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.srv
}

// noServer notes that the route server won't run.
func (f *forms) noServer() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.failed = true
}

// setAirports hands over the sim's airports, see airportStore.set.
func (f *forms) setAirports(a []position.Airport) { f.airports.set(a) }

// currentAirports are the sim's, else, at the desk, the ones kept.
func (f *forms) currentAirports() []position.Airport { return f.airports.current() }

// forTray is file of form for the tray, nil when off, with -no-route.
func (f *forms) forTray(form trayForm, off bool) func(func(string, bool)) {
	if off {
		return nil
	}

	return func(report func(string, bool)) {
		f.work.run(func() (string, bool) { return f.fileNow(&form) }, report)
	}
}

// close lets no more forms be opened, nor plans saved, and returns once
// those being opened or saved are.
func (f *forms) close() { f.work.close() }

// server is the route server, nil before it runs, and else what to tell,
// a reason after noPlan, with whether it is an error.
func (f *forms) server(noPlan string) (*routeserver.Server, string, bool) {
	f.mu.Lock()
	srv, failed := f.srv, f.failed
	f.mu.Unlock()

	switch {
	case srv == nil && failed:
		f.log.Printf("route: %s%v", noPlan, errFormsNoRoutes)

		return nil, noPlan + win.FullStop(errFormsNoRoutes), true
	case srv == nil:
		// The plugin is still being installed, at the start.
		return nil, formsReadyText, false
	}

	return srv, "", false
}

// fileNow opens form, and returns what to tell when it didn't open, and
// whether that is an error, rather than its being opened already.
func (f *forms) fileNow(form *trayForm) (string, bool) {
	srv, text, isErr := f.server(form.noPlan)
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
		f.log.Printf("route: %s%v", form.noPlan, err)

		return form.noPlan + win.FullStop(err), true
	}
}
