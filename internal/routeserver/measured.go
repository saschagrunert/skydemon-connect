package routeserver

import (
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
)

// MeasuredPath is where the EFB app's POST, with FileHeader, hands over
// the cruise it measured in a flight, after the landing, which the body
// tells as aircraft.Measured's JSON, for Create SkyDemon aircraft. The
// answer is empty, 204, or why not as text.
const MeasuredPath = "/measured"

// MeasuredKeeper keeps the cruise measured m, checked by
// aircraft.ParseMeasured, for the aircraft made since: an error is why
// not, which goes to the plugins of any package, so it names no folder by a
// full path.
type MeasuredKeeper func(m *aircraft.Measured) error

const (
	// measuredEvery is how often a cruise measured is taken at most, and
	// measuredPerHour how often in an hour: any MSFS package can send the
	// request, which writes a file and the log; the EFB app sends one after
	// a landing.
	measuredEvery   = 2 * time.Second
	measuredPerHour = 30
)

// ErrTooManyMeasured is why a cruise measured wasn't kept once
// measuredPerHour were in the last hour; within measuredEvery of the last,
// pace.ErrTooSoon is.
var ErrTooManyMeasured = errors.New(
	"too many cruises measured in the last hour: try again later")

// keepMeasured keeps the cruise measured a POST with FileHeader tells, and
// answers 204, or why not as text: a body that isn't the EFB app's, or that
// aircraft.ParseMeasured refuses, 422, logged at most once a minute, see
// refuseInvalid; more than the limits above let through, 429; the keeper's
// error, 503, as the EFB app asks again then.
func (s *Server) keepMeasured(w http.ResponseWriter, r *http.Request) {
	// ServeHTTP set a deadline for it: the server has no read timeout.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, aircraft.MaxRequest))
	if err != nil {
		w.Header().Set("Connection", "close")
		http.Error(w, "the request can't be read", http.StatusBadRequest)

		return
	}

	measured, err := aircraft.ParseMeasured(body)
	if err != nil {
		s.refuseInvalid(w, err)

		return
	}

	_, err = s.measured.Start(measuredEvery, measuredPerHour, ErrTooManyMeasured)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	err = s.cfg.Measured(measured)
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)

		return
	}

	w.WriteHeader(http.StatusNoContent)
}
