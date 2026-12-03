package routeserver

import (
	"io/fs"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// ErrTooBig is a file too large for a route.
var ErrTooBig = errTooBig

// SetWriteTimeout sets the write timeout RunOn serves with, for a test to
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

// CruiseMissing is cruiseMissing, for its test.
func CruiseMissing(plan *flightplan.Route) string { return cruiseMissing(plan) }

// Reasons are the reasons reasonFor gives for each kind of error.
func Reasons() []string {
	return []string{
		reasonFor("x.flightplan", errTooBig),
		reasonFor("", fs.ErrNotExist),
		reasonFor("", fs.ErrPermission),
	}
}

// VATSIM is VATSIM's flight plan form filled in with the newest route,
// to go off blocks shortly after now, or why there is none.
func (s *Server) VATSIM(now time.Time) (string, error) {
	route, err := s.newestOrWhy()
	if err != nil {
		return "", err
	}

	return formVATSIM.of(route, s.airportsNow(), now)
}
