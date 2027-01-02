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
// answer is empty, 204, or why not as text. A GET there with TitleParam, the
// sim's title of an aircraft, tells the cruise kept of it, for the page Plan:
// the answer is aircraft.Measured's JSON, without levels for none. Only a
// request of the sim's origin is answered, else 403, as what was flown is
// nobody else's business.
const (
	MeasuredPath = "/measured"
	TitleParam   = "title"
)

// MeasuredKeeper keeps the cruise measured m, checked by
// aircraft.ParseMeasured, for the aircraft made since: an error is why
// not, which goes to the plugins of any package, so it names no folder by a
// full path.
type MeasuredKeeper func(m *aircraft.Measured) error

// MeasuredTeller tells the cruise kept of the aircraft title, as
// aircraft.CleanTitle makes it, nil for none: an error is why it can't be
// read now, which names no folder either.
type MeasuredTeller func(title string) ([]aircraft.Level, error)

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

// tellMeasured answers a GET of MeasuredPath, see there: what can't be read
// now is 503, as the EFB app asks again then.
func (s *Server) tellMeasured(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	if !s.allowOrigin(w, r.Header.Get("Origin"), simOnly, proofExposed) {
		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	if s.cfg.Off {
		s.refuseOff(w, r)

		return
	}

	title := aircraft.CleanTitle(r.URL.Query().Get(TitleParam))
	if title == "" {
		http.Error(w, "no title", http.StatusBadRequest)

		return
	}

	levels, err := s.cfg.MeasuredBefore(title)
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)

		return
	}

	if levels == nil {
		levels = []aircraft.Level{}
	}

	s.sendJSON(w, http.StatusOK, &aircraft.Measured{Title: title, Levels: levels}, "measured: send")
}
