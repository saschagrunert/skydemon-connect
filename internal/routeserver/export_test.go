package routeserver

import (
	"context"
	"io/fs"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
)

// MaxAsked is maxAsked, for its test.
const MaxAsked = maxAsked

// ErrTooBig is a file too large for a route.
var ErrTooBig = errTooBig

// SetWriteTimeout sets the write timeout Serve serves with, for a test to
// pass it quickly.
func SetWriteTimeout(s *Server, d time.Duration) { s.writeTimeout = d }

// SetReadBody sets how long the aircraft's body may take, for a test of
// one never sent to pass quickly.
func SetReadBody(s *Server, d time.Duration) { s.readBody = d }

// SetLookTimes sets how long a request waits for a look for the newest
// route, and before one ended, and when one is logged as slow, for a test
// of one that hangs to pass quickly.
func SetLookTimes(s *Server, wait, first, slow time.Duration) {
	s.looks.mu.Lock()
	defer s.looks.mu.Unlock()

	s.looks.wait, s.looks.first, s.looks.slowAfter = wait, first, slow
}

// SetServing sets whether s counts as serving, see Status, for a test of
// its line without a listener.
func SetServing(s *Server, serving bool) { s.serving.Store(serving) }

// SetCacheFor sets how long the route looked up last is told, see
// cacheFor, for a test of a look again to pass quickly.
func SetCacheFor(s *Server, d time.Duration) { s.cache = d }

// SetNow sets the clock a file dated ahead of is told by, see ahead: for
// a test in a synctest bubble, whose clock starts in 2000, of files dated
// after it.
func SetNow(s *Server, now func() time.Time) { s.now = now }

// SetupDone is setupDone, for its test.
func SetupDone(text string) string { return setupDone(text) }

// CruiseMissing is cruiseMissing, for its test.
func CruiseMissing(plan *flightplan.Route) string { return cruiseMissing(plan) }

// Reasons are the reasons reasonFor gives for each kind of error.
func Reasons() []string {
	return []string{
		reasonFor("x.flightplan", errTooBig),
		reasonFor("", fs.ErrNotExist),
		reasonFor("", fs.ErrPermission),
		RoutesOffReason,
	}
}

// VATSIM is VATSIM's flight plan form filled in with the newest route,
// to go off blocks shortly after now, or why there is none.
func (s *Server) VATSIM(now time.Time) (string, error) { return s.form(formopen.VATSIM, now) }

// SimBrief is VATSIM of SimBrief's page.
func (s *Server) SimBrief(now time.Time) (string, error) { return s.form(formopen.SimBrief, now) }

func (s *Server) form(f formopen.Form, now time.Time) (string, error) {
	route, err := s.formRouteOf(0, "")
	if err != nil {
		return "", err
	}

	return f.URL(route, s.airportsNow(), now)
}

// RunOn serves on addr until ctx is done, see Listen and Serve.
func (s *Server) RunOn(ctx context.Context, addr string) error {
	listener, err := Listen(ctx, addr)
	if err != nil {
		return err
	}

	return s.Serve(ctx, listener)
}

// MaxSetupStates, MaxScriptErrors, MaxEFBPauses and MaxNoteLines are how
// often what the plugins tell of themselves is logged at most, and
// EFBQuietFor how long the EFB app may not ask before it is, for their
// test.
const (
	MaxSetupStates  = maxSetupStates
	MaxScriptErrors = maxScriptErrors
	MaxEFBPauses    = maxEFBPauses
	EFBQuietFor     = efbQuietFor
	MaxNoteLines    = maxNoteLines
)

// CheckEFB is checkEFB, for its test.
func CheckEFB(s *Server, now time.Time) { s.checkEFB(now) }

// HangLook has a look for the newest route run that never ends, see
// waitLooks.
func HangLook(s *Server) {
	s.looks.mu.Lock()
	defer s.looks.mu.Unlock()

	s.looks.running = make(chan struct{})
}

// FISPerHour is fisPerHour, for its test.
const FISPerHour = fisPerHour

// FISAgainPerHour is fisAgainPerHour, for its test.
const FISAgainPerHour = fisAgainPerHour

// FISFoundFor is fisFoundFor, for its test.
const FISFoundFor = fisFoundFor

// ShutdownFor is shutdownFor, for a test of Serve's end.
const ShutdownFor = shutdownFor

// newestNamed is newestFile without the routes of its file.
func (s *Server) newestNamed() (*loaded, bool) {
	r, named, _ := s.newestFile()

	return r, named
}

// namedNow is newestNamed of the route looked up last, without a look.
func (s *Server) namedNow() (*loaded, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	r := s.src.route
	if r == nil {
		return nil, false
	}

	return r, s.namedLocked(r.ID)
}

// AirfieldLooks is airfieldLooks, for its test.
func AirfieldLooks(s *Server, tell func(text string, stale func() bool)) func() {
	return s.airfieldLooks(tell)
}

// OverLooks is overLooks, for its test.
func OverLooks(s *Server, tell func(text string, stale func() bool)) func() {
	return s.overLooks(tell)
}
