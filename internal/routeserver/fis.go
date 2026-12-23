package routeserver

import (
	"context"
	"errors"
	"maps"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// FISPath is where the plugins' cockpit set-up asks, with a GET, for the
// FIS of an airport whose own data in the sim has none, see Config.FIS:
// by its position, LatParam and LonParam, in degrees, north and east
// positive, and its code, ICAOParam, if any, e.g. EDMK; and where the EFB
// app asks for that of the aircraft in flight, see Config.FISAloft, by
// its position and altitude, AltParam, feet above the sea. The answer is
// FISAnswer's JSON. Only a request of the sim's origin is answered, as
// the plugins' are, else 403: a web page could have openAIP asked with
// the pilot's key, also by one without an origin, e.g. an image's; one
// without a position is 400, and one past fisPerHour or fisAgainPerHour
// 429, see askFIS.
const (
	FISPath   = "/fis"
	LatParam  = "lat"
	LonParam  = "lon"
	ICAOParam = "icao"
	AltParam  = "alt"
)

// FISAnswer is the answer to a GET of FISPath: the FIS's frequency, MHz,
// e.g. 126.95, its name, e.g. "MUENCHEN INFORMATION", "" for none, and
// the name of the airspace it is of, Sector, e.g. "FIS MUENCHEN",
// openAIP's; of an aircraft in flight, EdgeNM and LimitFt, how far the
// nearest edge of a sector is, and up or down the nearest limit of one,
// where another FIS may begin; or without one, MHz 0, and why not,
// Reason, for the log.
type FISAnswer struct {
	MHz     float64 `json:"mhz,omitempty"`
	Name    string  `json:"name,omitempty"`
	Sector  string  `json:"sector,omitempty"`
	EdgeNM  float64 `json:"edgeNm,omitempty"`
	LimitFt float64 `json:"limitFt,omitempty"`
	Reason  string  `json:"reason,omitempty"`
}

// FISWait is how long a GET of FISPath waits for the FIS at most: the
// plugins' set-up waits for it, longer, as contract_internal_test.go
// checks. What wasn't got by then is got for the next time, see
// Config.FIS.
const FISWait = 5 * time.Second

// maxReason bounds a Reason.
const maxReason = 200

// fisPerHour is how many new places Config's FIS is asked for in an hour
// at most, and fisAgainPerHour how often in all it is asked again for
// places already asked for within the hour, see askFIS: a FIS found is
// answered again for fisFoundFor without asking. Any MSFS package can
// send the GET, and the app's FIS logs what it finds as that changes, so
// each other place could fill the log. A cockpit set-up asks a few times
// a flight, for its departure and its arrival, and again as each save in
// SkyDemon sets it up again, and the EFB app in flight 30 times an hour,
// 48 where it gets no answer; the plugins take a 429 for none.
const (
	fisPerHour      = 60
	fisAgainPerHour = 300
)

// errTooManyFIS is why Config's FIS wasn't asked once fisPerHour new
// places, or fisAgainPerHour asks again, were asked in the last hour.
var errTooManyFIS = errors.New("the FIS was asked for too often in the last hour: " +
	"try again later")

// noFIS is the Reason without Config's FIS.
const noFIS = "SkyDemonConnect has no FIS of openAIP's"

// serveFIS answers a request of FISPath, see there, from the sim's
// origin: Config's FIS, as askFIS limits it, within FISWait, with what
// it is asked for run on to its end with the context Serve serves with,
// also once the answer went, see Server.app.
func (s *Server) serveFIS(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)

		return
	}

	if !s.allowOrigin(w, r.Header.Get("Origin"), simOnly, proofExposed) {
		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	place, ok := fisPlace(r.URL.Query())
	if !ok {
		http.Error(w, "no position", http.StatusBadRequest)

		return
	}

	answer := FISAnswer{Reason: noFIS}

	if s.cfg.FIS != nil && (!place.aloft || s.cfg.FISAloft != nil) {
		answer, ok = s.askFIS(w, r, place)
		if !ok {
			return
		}
	}

	s.sendJSON(w, http.StatusOK, &answer, "FIS: send")
}

// askFIS is Config's FIS at place, within FISWait, and whether it was
// asked, else 429 went: a FIS found for place within fisFoundFor is
// answered again without asking, a place new within the hour counts
// against fisPerHour, and one asked again, e.g. as each save in SkyDemon
// sets the cockpit up again, against fisAgainPerHour.
func (s *Server) askFIS(w http.ResponseWriter, r *http.Request, place fisKey) (FISAnswer, bool) {
	found, again := s.fisAsked.lookup(place, time.Now())
	if found != nil {
		return *found, true
	}

	limit, perHour := &s.fisAsks, fisPerHour
	if again {
		limit, perHour = &s.fisAgain, fisAgainPerHour
	}

	asked, err := limit.Start(0, perHour, errTooManyFIS)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return FISAnswer{}, false
	}

	ctx, cancel := context.WithTimeout(r.Context(), FISWait)
	defer cancel()

	var got FISAnswer
	if place.aloft {
		got, err = s.cfg.FISAloft(s.appContext(r), ctx, place.lat, place.lon, place.altFt)
	} else {
		got, err = s.cfg.FIS(s.appContext(r), ctx, place.lat, place.lon, place.icao)
	}

	if err != nil {
		got = FISAnswer{Reason: prose.OneLine(err.Error(), maxReason)}
	}

	s.fisAsked.note(place, asked, got, err == nil)

	return got, true
}

// fisKey is a place Config's FIS is asked for: its position and ICAO
// code, or, aloft, the altitude there, as a GET of FISPath gives them.
type fisKey struct {
	lat, lon float64
	icao     string
	aloft    bool
	altFt    float64
}

// fisFoundFor is how long a FIS found is answered again without asking:
// long enough for the saves in SkyDemon of a flight's preparation, short
// enough that one of sectors openAIP still loaded, or of an openAIP key
// since removed, goes soon.
const fisFoundFor = 10 * time.Minute

// fisAsk is when a place was first asked for within the hour, and the
// FIS found there since, nil for none, and when.
type fisAsk struct {
	at      time.Time
	found   *FISAnswer
	foundAt time.Time
}

// fisPlaces are the places Config's FIS was asked for in the last hour:
// fisPerHour at most, as each new one counts.
type fisPlaces struct {
	mu sync.Mutex
	at map[fisKey]fisAsk
}

// lookup is the FIS found at place within fisFoundFor before now, nil
// for none, and whether place was asked for within the hour, dropping
// those asked for before, but for one whose FIS found is still fresh:
// asked an hour ago, but found again minutes ago, it is answered again
// without asking. Once that is stale too, the place counts as new.
func (f *fisPlaces) lookup(place fisKey, now time.Time) (*FISAnswer, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	maps.DeleteFunc(f.at, func(_ fisKey, ask fisAsk) bool {
		return now.Sub(ask.at) >= time.Hour &&
			(ask.found == nil || now.Sub(ask.foundAt) >= fisFoundFor)
	})

	ask, ok := f.at[place]
	if now.Sub(ask.foundAt) >= fisFoundFor {
		return nil, ok
	}

	return ask.found, ok
}

// note notes that place was asked for at asked, keeping when it first
// was, with answer if found.
func (f *fisPlaces) note(place fisKey, asked time.Time, answer FISAnswer, found bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.at == nil {
		f.at = map[fisKey]fisAsk{}
	}

	ask, ok := f.at[place]
	if !ok {
		ask.at = asked
	}

	if found {
		ask.found, ask.foundAt = &answer, asked
	}

	f.at[place] = ask
}

// appContext is the context Serve serves with, see Server.app, else, as
// for a request a test hands to ServeHTTP, r's without its end.
func (s *Server) appContext(r *http.Request) context.Context {
	if s.app != nil {
		return s.app
	}

	return context.WithoutCancel(r.Context())
}

// fisPlace is the place of query, a GET's of FISPath, see fisKey, without
// a code that isn't one, and whether it is one: its position not NaN, nor
// 0°/0°, as the sim gives none, and its altitude, if given, a number.
func fisPlace(query url.Values) (fisKey, bool) {
	lat, latErr := strconv.ParseFloat(query.Get(LatParam), 64)
	lon, lonErr := strconv.ParseFloat(query.Get(LonParam), 64)

	if latErr != nil || lonErr != nil || !position.ValidLatLon(lat, lon) ||
		position.NullIsland(lat, lon) {
		return fisKey{}, false
	}

	place := fisKey{lat: lat, lon: lon}

	if query.Has(AltParam) {
		alt, err := strconv.ParseFloat(query.Get(AltParam), 64)
		if err != nil || !position.Finite(alt) {
			return fisKey{}, false
		}

		place.aloft, place.altFt = true, alt

		return place, true
	}

	if icao := query.Get(ICAOParam); position.IsIdent(icao) {
		place.icao = icao
	}

	return place, true
}
