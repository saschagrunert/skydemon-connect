package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// errVATSIMNoRoutes: the route server never ran, e.g. without SkyDemon's
// folder.
var errVATSIMNoRoutes = errors.New("SkyDemon's routes not found")

// What the tray's File on VATSIM tells when the form doesn't open.
const (
	noVATSIMText     = "No flight plan for VATSIM: "
	vatsimFailedText = "Could not open VATSIM's flight plan form in the browser."
	vatsimJustText   = "VATSIM's flight plan form was opened a moment ago, " +
		"from the EFB or here. If it didn't come up, try again in a few seconds."
	vatsimBeingText = "VATSIM's flight plan form is being opened in the browser."
	vatsimReadyText = "SkyDemon's routes aren't ready yet; try again in a moment."
)

const (
	// wholeAirports is the least a whole world's list has, as the sim
	// gives it: a shorter one isn't kept.
	wholeAirports = position.WholeWorld
	airportsName  = "airports.gz"
	dirMode       = 0o700
	fileMode      = 0o600
)

// vatsimForm is VATSIM's flight plan form for the newest route, for the
// tray and the EFB app: the route server's once it runs, with the sim's
// airports. These are kept in a file, so that a plan made at the desk,
// without the sim, gets the airports' codes too.
type vatsimForm struct {
	log *log.Logger
	// open opens a URL in the browser: openBrowser, or a test's.
	open func(string) error
	// cache is the file the airports are kept in, "" for none.
	cache string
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

// newVATSIMForm returns the form, with the airports kept in cache.
func newVATSIMForm(cache string, l *log.Logger) *vatsimForm {
	return &vatsimForm{
		log: l, open: openBrowser, cache: cache, loading: sync.Mutex{}, work: sync.WaitGroup{},
		mu: sync.Mutex{}, srv: nil, airports: nil, read: false, failed: false, closed: false,
	}
}

// airportsFile is where the sim's airports are kept: SkyDemonConnect's
// folder in %LOCALAPPDATA%, where its log goes when the exe's folder is
// read-only. "" without one.
func airportsFile() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		return ""
	}

	return filepath.Join(dir, "SkyDemonConnect", airportsName)
}

// setServer hands over the route server, before it serves.
func (v *vatsimForm) setServer(s *routeserver.Server) {
	s.SetVATSIM(v.currentAirports, v.open)

	v.mu.Lock()
	defer v.mu.Unlock()

	v.srv = s
}

// noServer notes that the route server won't run.
func (v *vatsimForm) noServer() {
	v.mu.Lock()
	defer v.mu.Unlock()

	v.failed = true
}

// setAirports hands over the sim's airports, as they come once a session,
// and keeps a whole list. A short one, as MSFS gives in its main menu,
// doesn't replace a longer one, e.g. the kept one.
func (v *vatsimForm) setAirports(a []position.Airport) {
	whole := len(a) >= wholeAirports

	v.mu.Lock()
	if whole || len(a) >= len(v.airports) {
		v.airports = a
	}

	if whole {
		v.read = true
	}
	v.mu.Unlock()

	if !whole || v.cache == "" {
		return
	}

	err := writeAirports(v.cache, a)
	if err != nil {
		v.log.Printf("route: airports for VATSIM not kept: %v", err)

		return
	}

	v.log.Printf("route: %d airports kept for VATSIM in %s", len(a), v.cache)
}

// currentAirports are the sim's, else, at the desk, the ones kept.
func (v *vatsimForm) currentAirports() []position.Airport {
	v.readCache()

	v.mu.Lock()
	defer v.mu.Unlock()

	return v.airports
}

// readCache reads the airports kept, once, unless the sim's whole list
// came first, also while the file is read: that one counts.
func (v *vatsimForm) readCache() {
	v.loading.Lock()
	defer v.loading.Unlock()

	v.mu.Lock()
	read := v.read || v.cache == ""
	v.mu.Unlock()

	if read {
		return
	}

	a, err := readAirports(v.cache)

	v.mu.Lock()
	if !v.read {
		v.read = true

		if err == nil && len(a) > len(v.airports) {
			v.airports = a
		}
	}
	v.mu.Unlock()

	if err != nil && !errors.Is(err, os.ErrNotExist) {
		v.log.Printf("route: airports for VATSIM: %v", err)
	}
}

// writeAirports writes a to path through a new file, renamed over it.
func writeAirports(path string, a []position.Airport) error {
	dir := filepath.Dir(path)

	err := os.MkdirAll(dir, dirMode)
	if err != nil {
		return fmt.Errorf("airports folder: %w", err)
	}

	f, err := os.CreateTemp(dir, ".airports-*.tmp")
	if err != nil {
		return fmt.Errorf("airports: %w", err)
	}

	tmp := f.Name()

	err = errors.Join(position.WriteAirports(f, a), f.Close())
	if err == nil {
		err = os.Chmod(tmp, fileMode)
	}

	if err == nil {
		err = os.Rename(tmp, path)
	}

	if err != nil {
		_ = os.Remove(tmp)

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

// forTray is file for the tray, nil when off, with -no-route.
func (v *vatsimForm) forTray(off bool) func(func(string, bool)) {
	if off {
		return nil
	}

	return v.file
}

// file opens the form for the tray, in the background: reading the
// route and starting the browser may take a while. What happened instead
// goes to report, with whether it is an error. Once closed, it does
// nothing: the app is stopping.
func (v *vatsimForm) file(report func(text string, isErr bool)) {
	v.mu.Lock()
	defer v.mu.Unlock()

	if v.closed {
		return
	}

	v.work.Go(func() {
		if text, isErr := v.fileNow(); text != "" {
			report(text, isErr)
		}
	})
}

// close lets no more forms be opened, and returns once those being
// opened are.
func (v *vatsimForm) close() {
	v.mu.Lock()
	v.closed = true
	v.mu.Unlock()

	v.work.Wait()
}

// fileNow opens the form, and returns what to tell when it didn't open,
// and whether that is an error, rather than its being opened already.
func (v *vatsimForm) fileNow() (string, bool) {
	v.mu.Lock()
	srv, failed := v.srv, v.failed
	v.mu.Unlock()

	switch {
	case srv == nil && failed:
		return noVATSIMText + sentence(errVATSIMNoRoutes), true
	case srv == nil:
		// The plugin is still being installed, at the start.
		return vatsimReadyText, false
	}

	err := srv.OpenVATSIM("the tray")

	switch {
	case err == nil:
		return "", false
	case errors.Is(err, routeserver.ErrJustOpened):
		return vatsimJustText, false
	case errors.Is(err, routeserver.ErrBeingOpened):
		return vatsimBeingText, false
	case errors.Is(err, routeserver.ErrNotOpened):
		return vatsimFailedText, true
	default:
		return noVATSIMText + sentence(err), true
	}
}

// sentence is err's text with one full stop at its end.
func sentence(err error) string { return strings.TrimRight(err.Error(), ".") + "." }
