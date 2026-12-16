package routeserver

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
)

// WeatherPath is where the EFB app's POST, with FileHeader, hands over
// the sim's METARs, which the body tells as WeatherPost's JSON, for
// GDL90, see Weather: while it wants them, as each answer to the EFB
// app tells, see route.Route.GDL90Weather. The answer is empty, or why
// not as text.
const WeatherPath = "/weather"

// Bounds of what a POST to WeatherPath takes: as many METARs as GDL90
// sends, each from a ground station of its own, see fisb.MaxMETARs, each
// of fisb.MaxText characters at most.
const (
	MaxMETARs         = fisb.MaxMETARs
	MaxWeatherRequest = 32 << 10
)

// WeatherPost is the body of a POST to WeatherPath: the sim's METARs, of
// the flight it runs, SimFlight, as each answer tells it, see
// route.Route.SimFlight.
type WeatherPost struct {
	METARs    []PostedMETAR `json:"metars"`
	SimFlight int           `json:"simFlight"`
}

// PostedMETAR is a METAR of the sim's: its station, e.g. EDDP, and its
// text, as the sim gives it, e.g. "EDDP 121850Z 24010KT 9999 FEW040 08/02
// Q1018", see fisb.NewMETAR, and where the station's airport lies, Lat
// and Lon, in degrees, north and east positive, both or neither, see
// fisb.METAR.Place: from a ground station there, else from the flight's.
type PostedMETAR struct {
	Ident string   `json:"ident"`
	Text  string   `json:"text"`
	Lat   *float64 `json:"lat,omitempty"`
	Lon   *float64 `json:"lon,omitempty"`
}

// Weather takes the sim's METARs for GDL90: WeatherSet is 0 while it
// doesn't want them, else the set of those it keeps, see
// route.Route.GDL90Weather, asked with every answer to the EFB app, so it
// mustn't wait; SetMETARs takes them for that set and flight only, see
// route.Route.SimFlight.
type Weather interface {
	WeatherSet() int
	SetMETARs(set, flight int, metars []fisb.METAR)
}

// ErrNoWeather is why METARs weren't taken while Weather doesn't want
// them: GDL90 is off.
var ErrNoWeather = errors.New("GDL90 is off in SkyDemonConnect")

// ErrTooManyWeather is why METARs weren't taken once weatherPerHour
// POSTs came in the last hour; within weatherEvery of the last,
// ErrTooSoon is.
var ErrTooManyWeather = errors.New("too many METARs handed over in the last hour: try again later")

const (
	// weatherEvery is how often METARs are taken at most, and
	// weatherPerHour how often in an hour: any MSFS package can send the
	// request, which goes out over the network, and may log; the EFB app
	// sends every few minutes, and as the route or the flight changes.
	weatherEvery   = 2 * time.Second
	weatherPerHour = 60
)

// errWeatherRequest is a body of a POST to WeatherPath that
// parseWeather refuses.
var errWeatherRequest = errors.New("the request isn't the EFB app's")

// errHalfPosition is a PostedMETAR's position of a latitude or a
// longitude alone, which parseWeather refuses.
var errHalfPosition = errors.New("a latitude or a longitude alone is no position")

// parsedWeather is what parseWeather read: the METARs of the sim's flight
// flight, and why each it left out was, leftOut, and why each it took
// without a position was, unplaced.
type parsedWeather struct {
	metars            []fisb.METAR
	leftOut, unplaced []error
	flight            int
}

// parseWeather reads the METARs of body, WeatherPost's JSON with no
// other fields, which postWeather reads MaxWeatherRequest bytes of at
// most, of a flight above 0, MaxMETARs at most, each checked by
// fisb.NewMETAR, and placed where it tells, see place: those it refuses
// are left out, and those of a position it refuses taken without one,
// with why in leftOut and unplaced.
func parseWeather(body []byte) (parsedWeather, error) {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()

	var post WeatherPost

	err := dec.Decode(&post)
	if err != nil {
		return parsedWeather{}, fmt.Errorf("%w: %w", errWeatherRequest, err)
	}

	_, rest := dec.Token()
	if !errors.Is(rest, io.EOF) {
		return parsedWeather{}, fmt.Errorf("%w: more after it", errWeatherRequest)
	}

	switch {
	case len(post.METARs) > MaxMETARs:
		return parsedWeather{}, fmt.Errorf("%w: more than %d METARs", errWeatherRequest, MaxMETARs)
	case post.SimFlight < 1:
		return parsedWeather{}, fmt.Errorf("%w: no flight of the sim's", errWeatherRequest)
	}

	got := parsedWeather{metars: make([]fisb.METAR, 0, len(post.METARs)), flight: post.SimFlight}

	for _, p := range post.METARs {
		metar, err := fisb.NewMETAR(p.Ident, p.Text)
		if err != nil {
			got.leftOut = append(got.leftOut, err)

			continue
		}

		err = place(&metar, p)
		if err != nil {
			got.unplaced = append(got.unplaced, err)
		}

		got.metars = append(got.metars, metar)
	}

	return got, nil
}

// place places metar where p tells, see fisb.METAR.Place: nowhere where p
// tells no position; the error is why not.
func place(metar *fisb.METAR, p PostedMETAR) error {
	switch {
	case p.Lat == nil && p.Lon == nil:
		return nil
	case p.Lat == nil || p.Lon == nil:
		return fmt.Errorf("%s: %w", metar.Station, errHalfPosition)
	}

	return metar.Place(*p.Lat, *p.Lon)
}

// refusedText is the log's text of why parsed left METARs out, and took
// some without their positions: "" where it did neither.
func (p *parsedWeather) refusedText() string {
	var parts []string

	if len(p.leftOut) > 0 {
		parts = append(parts, errors.Join(p.leftOut...).Error()+"; left out")
	}

	if len(p.unplaced) > 0 {
		parts = append(parts,
			errors.Join(p.unplaced...).Error()+"; sent from the flight's ground station")
	}

	return strings.Join(parts, "; ")
}

// postWeather takes the sim's METARs for a POST with FileHeader, as its
// body tells them, see parseWeather, and answers 204, or why not as
// text: a body that can't be read, 400; while Weather doesn't want them,
// 503; a previous session's set, 409; a body parseWeather refuses, 422, which doesn't count for
// weatherEvery and weatherPerHour; within weatherEvery of the last taken,
// or beyond weatherPerHour, 429. That 422, the METARs parseWeather leaves
// out and the positions it refuses are logged at most once a minute, see
// logWeather.
func (s *Server) postWeather(w http.ResponseWriter, r *http.Request) {
	// ServeHTTP set a deadline for it: the server has no read timeout.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxWeatherRequest))
	if err != nil {
		w.Header().Set("Connection", "close")
		http.Error(w, "the request can't be read", http.StatusBadRequest)

		return
	}

	set := s.cfg.Weather.WeatherSet()
	if set == 0 {
		http.Error(w, ErrNoWeather.Error(), http.StatusServiceUnavailable)

		return
	}

	// A hand-over can outlast the session. Older EFB apps omit set,
	// and older servers ignore it in the query, unlike a new JSON field.
	if q := r.URL.Query(); q.Has("set") && q.Get("set") != strconv.Itoa(set) {
		http.Error(w, "the weather set changed", http.StatusConflict)

		return
	}

	got, err := parseWeather(body)
	if err != nil {
		s.logWeather(err.Error())
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)

		return
	}

	_, err = s.weatherPosts.start(weatherEvery, weatherPerHour, ErrTooManyWeather)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	if why := got.refusedText(); why != "" {
		s.logWeather(why)
	}

	s.cfg.Weather.SetMETARs(set, got.flight, got.metars)
	w.WriteHeader(http.StatusNoContent)
}

// logWeather logs why, of METARs refused, at most once per
// logInvalidEvery, see pacedLog.
func (s *Server) logWeather(why string) {
	if s.weatherInvalid.take(time.Now()) {
		s.log.Printf("route: weather: %s; the next ones for a minute aren't logged",
			strings.ReplaceAll(why, "\n", "; "))
	}
}

// weatherSet is Config's Weather's set of the sim's METARs, see Weather:
// 0, not wanted, without.
func (s *Server) weatherSet() int {
	if s.cfg.Weather == nil {
		return 0
	}

	return s.cfg.Weather.WeatherSet()
}

// pacedLog lets a line of a kind be logged once per logInvalidEvery at
// most, under a lock of its own.
type pacedLog struct {
	mu sync.Mutex
	at time.Time
}

// take reports whether to log a line at now, and notes it if so.
func (p *pacedLog) take(now time.Time) bool {
	p.mu.Lock()
	defer p.mu.Unlock()

	if !p.at.IsZero() && now.Sub(p.at) < logInvalidEvery {
		return false
	}

	p.at = now

	return true
}
