package routeserver

import (
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/vatsim"
)

// FileHeader is "1" in the EFB app's POST to /vatsim, which opens VATSIM's
// flight plan form in the PC's browser. A web page can't send it: a
// header of its own makes the browser ask first, with a preflight, which
// only the sim's coui:// pages are answered.
const FileHeader = "Skydemonconnect-File"

// openEvery is how often the form is opened at most: one tap more doesn't
// open a second tab.
const openEvery = 5 * time.Second

// Why VATSIM's form didn't open.
var (
	ErrNoRoute    = errors.New("no route saved yet")
	ErrUnreadable = errors.New("the newest route can't be read")
	// ErrJustOpened: it opened less than openEvery ago; ErrBeingOpened:
	// another request is opening it.
	ErrJustOpened  = errors.New("just opened")
	ErrBeingOpened = errors.New("being opened")
	ErrNotOpened   = errors.New("no browser opened")
)

// SetVATSIM lets OpenVATSIM open VATSIM's form through open, which opens
// a URL in the PC's browser, for the newest route with its aerodromes
// among airports. Call it before serving.
func (s *Server) SetVATSIM(airports func() []position.Airport, open func(string) error) {
	s.airports, s.open = airports, open
}

// VATSIM is VATSIM's flight plan form filled in with the newest route,
// to go off blocks shortly after now, or why there is none.
func (s *Server) VATSIM(now time.Time) (string, error) {
	route, err := s.newestOrWhy()
	if err != nil {
		return "", err
	}

	return s.formOf(route, now)
}

// formOf is VATSIM's form filled in with route.
func (s *Server) formOf(route *Route, now time.Time) (string, error) {
	var airports []position.Airport
	if s.airports != nil {
		airports = s.airports()
	}

	// No form for the route, e.g. one without a registration, or with
	// too many points.
	p, err := vatsim.New(&route.plan, airports, now)
	if err != nil {
		return "", fmt.Errorf("%s: %w", route.Name, err)
	}

	form, err := p.URL()
	if err != nil {
		return "", fmt.Errorf("%s: %w", route.Name, err)
	}

	return form, nil
}

// OpenVATSIM opens VATSIM's form for the newest route in the PC's browser,
// for client, as the log says, unless it opened for that route within
// openEvery. It may block while the browser starts.
func (s *Server) OpenVATSIM(client string) error {
	if s.open == nil {
		return ErrNotOpened
	}

	route, err := s.newestOrWhy()
	if err != nil {
		return err
	}

	err = s.startOpening(route.ID)
	if err != nil {
		return err
	}

	opened := false

	defer func() { s.doneOpening(opened, route.ID) }()

	form, err := s.formOf(route, time.Now())
	if err != nil {
		return err
	}

	err = s.open(form)
	if err != nil {
		s.log.Printf("route: VATSIM's flight plan form: %v", err)

		return fmt.Errorf("%w: %w", ErrNotOpened, err)
	}

	opened = true

	s.log.Printf("route: VATSIM's flight plan form opened for %s", client)

	return nil
}

// newestOrWhy is the newest route, or why there is none: ErrNoRoute, a
// route that can't be read, or SkyDemon's folder that can't.
func (s *Server) newestOrWhy() (*Route, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	route := s.newestLocked()

	switch {
	case route != nil:
		return route, nil
	case s.read.path != "":
		// newestLocked keeps the file it couldn't load.
		return nil, fmt.Errorf("%w: %s: %w", ErrUnreadable, filepath.Base(s.read.path), s.err)
	case s.err != nil && !errors.Is(s.err, errNoRoutes):
		return nil, s.err
	default:
		return nil, ErrNoRoute
	}
}

// serveVATSIM opens VATSIM's form in the PC's browser for a POST of the
// sim's, with FileHeader, and answers the preflight before it. Only ever
// the form of the newest route opens, and at most once per openEvery.
// Anything but /vatsim is not found.
func (s *Server) serveVATSIM(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/vatsim" {
		http.NotFound(w, r)

		return
	}

	origin := r.Header.Get("Origin")
	sim := strings.HasPrefix(origin, "coui://")

	w.Header().Set("Vary", "Origin")
	w.Header().Set("Cache-Control", "no-store")

	if sim {
		w.Header().Set("Access-Control-Allow-Origin", origin)
	}

	switch {
	case s.open == nil:
		http.NotFound(w, r)
	case !sim && origin != "":
		s.allowOrigin(w, origin) // logs it

		http.Error(w, "forbidden", http.StatusForbidden)
	case r.Method == http.MethodOptions &&
		r.Header.Get("Access-Control-Request-Method") == http.MethodPost:
		w.Header().Set("Access-Control-Allow-Methods", http.MethodPost)
		w.Header().Set("Access-Control-Allow-Headers", FileHeader)
		w.WriteHeader(http.StatusNoContent)
	case r.Method != http.MethodPost:
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	default:
		s.fileVATSIM(w, r)
	}
}

// fileVATSIM opens the form for a POST with FileHeader, and says why not
// in the answer's text.
func (s *Server) fileVATSIM(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get(FileHeader) != "1" {
		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	err := s.OpenVATSIM(clientEFB)

	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, ErrJustOpened), errors.Is(err, ErrBeingOpened):
		http.Error(w, err.Error(), http.StatusTooManyRequests)
	case errors.Is(err, ErrNoRoute):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, ErrNotOpened):
		http.Error(w, ErrNotOpened.Error(), http.StatusInternalServerError)
	default:
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
	}
}

// startOpening notes that the form of the route of id is being opened:
// ErrBeingOpened while another request opens one, ErrJustOpened within
// openEvery of one that opened this route's.
func (s *Server) startOpening(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case s.opening:
		return ErrBeingOpened
	case id == s.openedID && !s.openedAt.IsZero() && time.Since(s.openedAt) < openEvery:
		return ErrJustOpened
	}

	s.opening = true

	return nil
}

// doneOpening ends startOpening's, and starts openEvery for the route of
// id if it opened.
func (s *Server) doneOpening(opened bool, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.opening = false

	if opened {
		s.openedAt, s.openedID = time.Now(), id
	}
}
