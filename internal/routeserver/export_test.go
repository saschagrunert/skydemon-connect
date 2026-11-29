package routeserver

import (
	"io/fs"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// SetWriteTimeout sets the write timeout RunOn serves with, for a test to
// pass it quickly.
func SetWriteTimeout(s *Server, d time.Duration) { s.writeTimeout = d }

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
