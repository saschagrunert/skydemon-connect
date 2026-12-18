// Package weatherpost takes the sim's METARs the EFB app hands over, for
// GDL90: the POSTs to routeserver.WeatherPath, which the route server
// lets through.
package weatherpost

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
)

// SetParam is, in a POST, the set of the sim's METARs the EFB app looked
// them up for, see Weather and route.Route.GDL90Weather: one of another
// set, e.g. of a session before the sim reconnected, is refused. Without
// it, as from an older EFB app, they go to the set of now.
const SetParam = "set"

// NotesParam is, in a POST's query, as SetParam, how the EFB app's
// lookups of the METARs went, for the log only, see Weather.SetMETARs:
// of each airport nearby looked up, nearest first, whether the sim gave
// its own METAR, another station's, e.g. "EDDP EDAC's METAR", none, or
// failed, and where the lookups stopped. The EFB app sends it with each
// hand-over, also one without METARs, older ones never: at most MaxNotes
// bytes are taken, of printable ASCII, see cleanNotes.
const (
	NotesParam = "notes"
	MaxNotes   = 1000
)

// Bounds of what a POST takes: as many METARs as GDL90 sends, each from
// a ground station of its own, see fisb.MaxMETARs, each of fisb.MaxText
// characters at most.
const (
	MaxMETARs  = fisb.MaxMETARs
	MaxRequest = 32 << 10
)

// Post is the body of a POST: the sim's METARs, of the flight it runs,
// SimFlight, as each answer tells it, see route.Route.SimFlight.
type Post struct {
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
// route.Route.SimFlight, with notes, how the EFB app's lookups went, for
// the log, "" for none, see NotesParam.
type Weather interface {
	WeatherSet() int
	SetMETARs(set, flight int, metars []fisb.METAR, notes string)
}

// ErrNoWeather is why METARs weren't taken while Weather doesn't want
// them: GDL90 is off or has no target, or the sim runs no flight, e.g.
// once a hand-over round started in flight posts after it ended.
var ErrNoWeather = errors.New(
	"SkyDemonConnect wants no METARs now: GDL90 is off or has no target, or no flight runs")

// ErrTooMany is why METARs weren't taken once weatherPerHour POSTs came
// in the last hour; within weatherEvery of the last, pace.ErrTooSoon is.
var ErrTooMany = errors.New("too many METARs handed over in the last hour: try again later")

const (
	// weatherEvery is how often METARs are taken at most, and
	// weatherPerHour how often in an hour: any MSFS package can send the
	// request, which goes out over the network, and may log; the EFB app
	// sends every few minutes, and as the route or the flight changes.
	weatherEvery   = 2 * time.Second
	weatherPerHour = 60
)

// errWeatherRequest is a body of a POST that parseWeather refuses.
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

// parseWeather reads the METARs of body, Post's JSON with no other
// fields, which ServeHTTP reads MaxRequest bytes of at most, of a flight
// above 0, MaxMETARs at most, each checked by fisb.NewMETAR, and placed
// where it tells, see place: those it refuses are left out, and those of
// a position it refuses taken without one, with why in leftOut and
// unplaced.
func parseWeather(body []byte) (parsedWeather, error) {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()

	var post Post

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

// cleanNotes is notes, see NotesParam, as the log takes them: on one
// line, of printable ASCII, any other character dropped, but whitespace,
// each run of which is one space, MaxNotes bytes at most.
func cleanNotes(notes string) string {
	notes = strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r):
			return ' '
		case r < ' ' || r > '~':
			return -1
		}

		return r
	}, notes)

	notes = strings.Join(strings.Fields(notes), " ")
	if len(notes) > MaxNotes {
		notes = strings.TrimSpace(notes[:MaxNotes])
	}

	return notes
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

// Handler takes the sim's METARs for a Weather, as often as its limits
// let it, see weatherEvery and weatherPerHour, logging those refused at
// most once a minute.
type Handler struct {
	weather Weather
	log     *log.Logger
	// posts limits how often weather takes METARs, and invalid how often
	// those refused are logged.
	posts   pace.Limiter
	invalid pace.Log
}

// New returns a Handler of weather, which logs to l.
func New(weather Weather, l *log.Logger) *Handler {
	return &Handler{weather: weather, log: l}
}

// ServeHTTP takes the sim's METARs for a POST the route server let
// through, with its FileHeader, as its body tells them, see parseWeather,
// and answers 204, or why not as text: a body that can't be read, 400;
// while Weather doesn't want them, 503; a previous session's set, see
// SetParam, 409; a body parseWeather refuses, 422, which doesn't count
// for weatherEvery and weatherPerHour; within weatherEvery of the last
// taken, or beyond weatherPerHour, 429. That 422, the METARs parseWeather
// leaves out and the positions it refuses are logged at most once a
// minute, see logWeather. The METARs taken go with NotesParam, see
// cleanNotes, "" without.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// The route server set a deadline for it: it has no read timeout.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxRequest))
	if err != nil {
		w.Header().Set("Connection", "close")
		http.Error(w, "the request can't be read", http.StatusBadRequest)

		return
	}

	set := h.weather.WeatherSet()
	if set == 0 {
		http.Error(w, ErrNoWeather.Error(), http.StatusServiceUnavailable)

		return
	}

	// A hand-over can outlast the session. Older EFB apps omit the set,
	// and older servers ignore it in the query, unlike a new JSON field.
	query := r.URL.Query()
	if query.Has(SetParam) && query.Get(SetParam) != strconv.Itoa(set) {
		http.Error(w, "the weather set changed", http.StatusConflict)

		return
	}

	got, err := parseWeather(body)
	if err != nil {
		h.logWeather(err.Error())
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)

		return
	}

	_, err = h.posts.Start(weatherEvery, weatherPerHour, ErrTooMany)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	if why := got.refusedText(); why != "" {
		h.logWeather(why)
	}

	h.weather.SetMETARs(set, got.flight, got.metars, cleanNotes(query.Get(NotesParam)))
	w.WriteHeader(http.StatusNoContent)
}

// logWeather logs why, of METARs refused, at most once per
// pace.LogEvery, see pace.Log.
func (h *Handler) logWeather(why string) {
	if h.invalid.Take(time.Now()) {
		h.log.Printf("route: weather: %s; the next ones for a minute aren't logged",
			strings.ReplaceAll(why, "\n", "; "))
	}
}
