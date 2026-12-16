package routeserver

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// FISPath is where the plugins' cockpit set-up asks, with a GET, for the
// FIS of an airport whose own data in the sim has none, see Config.FIS:
// by its position, LatParam and LonParam, in degrees, north and east
// positive, and its code, ICAOParam, if any, e.g. EDMK. The answer is
// FISAnswer's JSON. Only a request of the sim's origin is answered, as
// the plugins' are, else 403: a web page could have openAIP asked with
// the pilot's key, also by one without an origin, e.g. an image's; one
// without a position is 400.
const (
	FISPath   = "/fis"
	LatParam  = "lat"
	LonParam  = "lon"
	ICAOParam = "icao"
)

// FISAnswer is the answer to a GET of FISPath: the FIS's frequency, MHz,
// e.g. 126.95, its name, e.g. "MUENCHEN INFORMATION", "" for none, and
// the name of the airspace it is of, Sector, e.g. "FIS MUENCHEN",
// openAIP's; or without one, MHz 0, and why not, Reason, for the log.
type FISAnswer struct {
	MHz    float64 `json:"mhz,omitempty"`
	Name   string  `json:"name,omitempty"`
	Sector string  `json:"sector,omitempty"`
	Reason string  `json:"reason,omitempty"`
}

const (
	// fisWait is how long a GET of FISPath waits for the FIS at most:
	// the plugins' set-up waits for it. What wasn't got by then is got
	// for the next time, see Config.FIS.
	fisWait = 5 * time.Second
	// maxReason bounds a Reason.
	maxReason = 200
)

// noFIS is the Reason without Config's FIS.
const noFIS = "SkyDemonConnect has no FIS of openAIP's"

// serveFIS answers a request of FISPath, see there, from the sim's
// origin: Config's FIS, within fisWait, with what it is asked for run on
// to its end with the context Serve serves with, also once the answer
// went, see Server.app.
func (s *Server) serveFIS(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)

		return
	}

	origin := r.Header.Get("Origin")
	if !allowSim(w, origin) {
		if origin != "" {
			s.logRefused(origin)
		}

		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	w.Header().Set("Access-Control-Expose-Headers", ProofHeader+", Content-Length")

	lat, lon, icao, ok := fisPlace(r.URL.Query())
	if !ok {
		http.Error(w, "no position", http.StatusBadRequest)

		return
	}

	answer := FISAnswer{Reason: noFIS}

	if s.cfg.FIS != nil {
		ctx, cancel := context.WithTimeout(r.Context(), fisWait)

		got, err := s.cfg.FIS(s.appContext(r), ctx, lat, lon, icao)

		cancel()

		answer = got
		if err != nil {
			answer = FISAnswer{Reason: prose.OneLine(err.Error(), maxReason)}
		}
	}

	s.sendJSON(w, http.StatusOK, &answer, "FIS: send")
}

// appContext is the context Serve serves with, see Server.app, else, as
// for a request a test hands to ServeHTTP, r's without its end.
func (s *Server) appContext(r *http.Request) context.Context {
	if s.app != nil {
		return s.app
	}

	return context.WithoutCancel(r.Context())
}

// fisPlace is the position and the ICAO code of query, a GET's of
// FISPath, "" for none or one that isn't, and whether it has a position:
// not NaN, nor 0°/0°, as the sim gives none.
func fisPlace(query url.Values) (float64, float64, string, bool) {
	lat, latErr := strconv.ParseFloat(query.Get(LatParam), 64)
	lon, lonErr := strconv.ParseFloat(query.Get(LonParam), 64)

	if latErr != nil || lonErr != nil || !position.ValidLatLon(lat, lon) ||
		position.NullIsland(lat, lon) {
		return 0, 0, "", false
	}

	icao := query.Get(ICAOParam)
	if !position.IsIdent(icao) {
		icao = ""
	}

	return lat, lon, icao, true
}
