package main

import (
	"bytes"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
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
func (f *trayForm) failedText() string { return "Could not open " + f.name + " in the browser." }

// justText says that the form opened a moment ago.
func (f *trayForm) justText() string {
	return f.name + " was opened a moment ago, from the EFB or here. " +
		"If it didn't come up, try again in a few seconds."
}

// beingText says that the form is being opened.
func (f *trayForm) beingText() string { return f.name + " is being opened in the browser." }

const (
	// wholeAirports is the least a whole world's list has, as the sim
	// gives it: a shorter one isn't kept.
	wholeAirports = position.WholeWorld
	airportsName  = "airports.gz"
)

// forms are VATSIM's flight plan form and SimBrief's dispatch page for the
// newest route, for the tray and the EFB app: the route server's once it
// runs, with the sim's airports. These are kept in a file, so that a plan
// made at the desk, without the sim, gets the airports' codes too.
type forms struct {
	log *log.Logger
	// open opens a URL in the browser: openBrowser, or a test's.
	open func(string) error
	// cache is the file the airports are kept in, "" for none.
	cache string
	// docs is the Documents folder, for blockedText: documentsDir, or a
	// test's.
	docs func() (string, error)
	// loading is held while the cache is read, outside mu, so that one
	// read serves every caller, and the sim's airports aren't held up.
	loading sync.Mutex
	// work is the forms being opened for the tray.
	work sync.WaitGroup

	mu       sync.Mutex
	srv      *routeserver.Server
	airports []position.Airport
	// read: the cache was read, or the sim's whole list came first.
	// failed: the route server won't run. closed: the app is stopping,
	// no more forms are opened.
	read, failed, closed bool
}

// newForms returns the forms, with the airports kept in cache.
func newForms(cache string, l *log.Logger) *forms {
	return &forms{log: l, open: openBrowser, cache: cache, docs: documentsDir}
}

// airportsFile is where the sim's airports are kept: SkyDemonConnect's
// folder in %LOCALAPPDATA%, where its log goes when the exe's folder is
// read-only. "" without one.
func airportsFile() string {
	dir := appDir()
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, airportsName)
}

// setServer hands over the route server, before it serves.
func (f *forms) setServer(s *routeserver.Server) {
	s.SetForms(f.currentAirports, f.open)

	f.mu.Lock()
	defer f.mu.Unlock()

	f.srv = s
}

// noServer notes that the route server won't run.
func (f *forms) noServer() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.failed = true
}

// setAirports hands over the sim's airports, as they come once a session,
// and keeps a whole list. A short one, as MSFS gives in its main menu,
// doesn't replace a longer one, e.g. the kept one.
func (f *forms) setAirports(a []position.Airport) {
	whole := len(a) >= wholeAirports

	f.mu.Lock()
	if whole || len(a) >= len(f.airports) {
		f.airports = a
	}

	if whole {
		f.read = true
	}
	f.mu.Unlock()

	if !whole || f.cache == "" {
		return
	}

	err := writeAirports(f.cache, a)
	if err != nil {
		f.log.Printf("route: airports for the forms not kept: %v", err)

		return
	}

	f.log.Printf("route: %d airports kept for the forms in %s", len(a), f.cache)
}

// currentAirports are the sim's, else, at the desk, the ones kept.
func (f *forms) currentAirports() []position.Airport {
	f.readCache()

	f.mu.Lock()
	defer f.mu.Unlock()

	return f.airports
}

// readCache reads the airports kept, once, unless the sim's whole list
// came first, also while the file is read: that one counts.
func (f *forms) readCache() {
	f.loading.Lock()
	defer f.loading.Unlock()

	f.mu.Lock()
	read := f.read || f.cache == ""
	f.mu.Unlock()

	if read {
		return
	}

	a, err := readAirports(f.cache)

	f.mu.Lock()
	if !f.read {
		f.read = true

		if err == nil && len(a) > len(f.airports) {
			f.airports = a
		}
	}
	f.mu.Unlock()

	if err != nil && !errors.Is(err, os.ErrNotExist) {
		f.log.Printf("route: airports for the forms: %v", err)
	}
}

// writeAirports writes a to path whole, see fileio.Write, making its
// folder if needed.
func writeAirports(path string, a []position.Airport) error {
	err := os.MkdirAll(filepath.Dir(path), dirMode)
	if err != nil {
		return fmt.Errorf("airports folder: %w", err)
	}

	var b bytes.Buffer

	err = position.WriteAirports(&b, a)
	if err == nil {
		err = fileio.Write(path, b.Bytes())
	}

	if err != nil {
		return fmt.Errorf("airports: %w", err)
	}

	return nil
}

func readAirports(path string) ([]position.Airport, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("airports: %w", err)
	}

	defer func() { _ = f.Close() }()

	a, err := position.ReadAirports(f)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	return a, nil
}

// forTray is file of form for the tray, nil when off, with -no-route.
func (f *forms) forTray(form trayForm, off bool) func(func(string, bool)) {
	if off {
		return nil
	}

	return func(report func(string, bool)) {
		f.inBackground(func() (string, bool) { return f.fileNow(&form) }, report)
	}
}

// inBackground runs work for the tray, in the background: reading the
// route and starting the browser or writing a file may take a while. What
// work returns to tell, if anything, goes to report, with whether it is
// an error. Once closed, it does nothing: the app is stopping.
func (f *forms) inBackground(work func() (string, bool), report func(text string, isErr bool)) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.closed {
		return
	}

	f.work.Go(func() {
		if text, isErr := work(); text != "" {
			report(text, isErr)
		}
	})
}

// close lets no more forms be opened, nor plans saved, and returns once
// those being opened or saved are.
func (f *forms) close() {
	f.mu.Lock()
	f.closed = true
	f.mu.Unlock()

	f.work.Wait()
}

// server is the route server, nil before it runs, and else what to tell,
// a reason after noPlan, with whether it is an error.
func (f *forms) server(noPlan string) (*routeserver.Server, string, bool) {
	f.mu.Lock()
	srv, failed := f.srv, f.failed
	f.mu.Unlock()

	switch {
	case srv == nil && failed:
		return nil, noPlan + sentence(errFormsNoRoutes), true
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
		return form.failedText(), true
	default:
		return form.noPlan + sentence(err), true
	}
}

// sentence is err's text with one full stop at its end.
func sentence(err error) string { return strings.TrimRight(err.Error(), ".") + "." }
