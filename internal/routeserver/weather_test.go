package routeserver_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/weatherpost"
)

// simWeather is a Weather that keeps the METARs it takes, while wanted,
// and the flights and the notes they were of.
type simWeather struct {
	mu      sync.Mutex
	wanted  bool
	got     [][]fisb.METAR
	flights []int
	notes   []string
}

func (w *simWeather) WeatherSet() int {
	w.mu.Lock()
	defer w.mu.Unlock()

	if !w.wanted {
		return 0
	}

	return 2
}

func (w *simWeather) SetMETARs(set, flight int, metars []fisb.METAR, notes string) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if set != 2 {
		return
	}

	w.got = append(w.got, metars)
	w.flights = append(w.flights, flight)
	w.notes = append(w.notes, notes)
}

func (w *simWeather) taken() [][]fisb.METAR {
	w.mu.Lock()
	defer w.mu.Unlock()

	return w.got
}

// postWeather is the sim's POST to WeatherPath with body and header.
func postWeather(
	t *testing.T,
	s http.Handler,
	body string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+routeserver.Addr+routeserver.WeatherPath, strings.NewReader(body))
	req.Host = routeserver.Addr
	req.Header.Set("Origin", coui)

	for k, v := range header {
		req.Header.Set(k, v)
	}

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	return rec
}

// weatherBody is the EFB app's body of METARs, by station, of the sim's
// flight 3.
func weatherBody(t *testing.T, metars ...[2]string) string {
	t.Helper()

	post := routeserver.WeatherPost{METARs: []routeserver.PostedMETAR{}, SimFlight: 3}
	for _, m := range metars {
		post.METARs = append(post.METARs, routeserver.PostedMETAR{Ident: m[0], Text: m[1]})
	}

	b, err := json.Marshal(post)
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

const eddpMETAR = "EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018"

// The EFB app's METARs go to Weather while it wants them, also while
// SkyDemon routes are off, with the EFB app's header only, once per few
// seconds; the answers to the EFB app tell whether it wants them.
func TestWeatherPosted(t *testing.T) {
	t.Parallel()

	for _, off := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) { testWeatherPosted(t, off) })
	}

	// Without a Weather, never told, and its POST isn't found.
	s, _ := aircraftServerOf(t, &routeserver.Config{})
	if weatherTold(t, s) {
		t.Error("told without a Weather")
	}

	if rec := postWeather(t, s, weatherBody(t), file()); rec.Code != http.StatusNotFound {
		t.Errorf("without a Weather: %d", rec.Code)
	}
}

// A delayed hand-over from the previous session doesn't count against
// the new one's rate limit. Older apps omit set, see TestWeatherPosted.
func TestWeatherSetChanged(t *testing.T) {
	t.Parallel()

	sim := &simWeather{wanted: true}
	s, _ := aircraftServerOf(t, &routeserver.Config{Weather: sim})

	for _, tc := range []struct {
		set  string
		want int
	}{
		{"1", http.StatusConflict},
		{"2", http.StatusNoContent},
	} {
		addr := "http://" + routeserver.Addr + routeserver.WeatherPath + "?" +
			routeserver.WeatherSetParam + "=" + tc.set
		req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, addr,
			strings.NewReader(weatherBody(t, [2]string{"EDDP", eddpMETAR})))
		req.Header.Set("Origin", coui)
		req.Header.Set(routeserver.FileHeader, "1")

		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)

		if rec.Code != tc.want {
			t.Errorf("set %s: %d %s, want %d", tc.set, rec.Code, rec.Body, tc.want)
		}
	}

	if n := len(sim.taken()); n != 1 {
		t.Errorf("took %d hand-overs, want only the new one", n)
	}
}

// How the EFB app's lookups went goes to Weather with the METARs taken,
// also none, cleaned, MaxWeatherNotes bytes at most; "" without, as from
// older EFB apps.
func TestWeatherNotes(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		sim := &simWeather{wanted: true}
		s, _ := aircraftServerOf(t, &routeserver.Config{Weather: sim})
		long := strings.Repeat("EDDP none, ", 200)

		for i, notes := range []string{
			"nearby, nearest first: EDDP EDAC's METAR\n\u0000EDAQ none",
			"", long, "nearby, nearest first: none looked up; none found within 50 NM",
		} {
			addr := "http://" + routeserver.Addr + routeserver.WeatherPath + "?" +
				routeserver.WeatherSetParam + "=2"
			if notes != "" {
				addr += "&" + routeserver.WeatherNotesParam + "=" + url.QueryEscape(notes)
			}

			// The last without METARs.
			body := weatherBody(t, [2]string{"EDDP", eddpMETAR})
			if i == 3 {
				body = weatherBody(t)
			}

			req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, addr,
				strings.NewReader(body))
			req.Header.Set("Origin", coui)
			req.Header.Set(routeserver.FileHeader, "1")

			rec := httptest.NewRecorder()
			s.ServeHTTP(rec, req)

			if rec.Code != http.StatusNoContent {
				t.Fatalf("%.20q: %d %s", notes, rec.Code, rec.Body)
			}

			time.Sleep(2 * time.Second)
		}

		sim.mu.Lock()
		defer sim.mu.Unlock()

		want := []string{
			"nearby, nearest first: EDDP EDAC's METAR EDAQ none", "",
			strings.TrimSpace(long[:routeserver.MaxWeatherNotes]),
			"nearby, nearest first: none looked up; none found within 50 NM",
		}
		if strings.Join(sim.notes, "|") != strings.Join(want, "|") || len(sim.got[3]) != 0 {
			t.Errorf("notes %q, want %q; took %v", sim.notes, want, sim.got)
		}
	})
}

// testWeatherPosted is TestWeatherPosted's, with SkyDemon routes off or
// on, in a synctest bubble.
func testWeatherPosted(t *testing.T, off bool) {
	t.Helper()

	sim := &simWeather{wanted: true}
	s, _ := aircraftServerOf(t, &routeserver.Config{Weather: sim, Off: off})

	body := weatherBody(t, [2]string{"EDDP", "METAR " + eddpMETAR + "="},
		[2]string{"EDAQ", "EDAQ 121850Z 24008KT CAVOK 07/01 Q1019"})

	if rec := postWeather(t, s, body, nil); rec.Code != http.StatusForbidden {
		t.Errorf("off %v, without the header: %d", off, rec.Code)
	}

	rec := postWeather(t, s, body, file())
	if rec.Code != http.StatusNoContent ||
		rec.Header().Get("Access-Control-Allow-Origin") != coui {
		t.Fatalf("off %v: %d %s", off, rec.Code, rec.Body)
	}

	got := sim.taken()
	if len(got) != 1 || len(got[0]) != 2 ||
		got[0][0] != (fisb.METAR{Station: "EDDP", Kind: "METAR", Text: eddpMETAR}) ||
		got[0][1].Station != "EDAQ" {
		t.Fatalf("off %v: took %+v", off, got)
	}

	if rec := postWeather(t, s, body, file()); rec.Code != http.StatusTooManyRequests {
		t.Errorf("off %v, at once again: %d", off, rec.Code)
	}

	time.Sleep(2 * time.Second)

	if rec := postWeather(t, s, body, file()); rec.Code != http.StatusNoContent {
		t.Errorf("off %v, two seconds later: %d", off, rec.Code)
	}

	// Told with the answers to the EFB app, with a route or none.
	if !weatherTold(t, s) {
		t.Errorf("off %v: not told", off)
	}

	sim.mu.Lock()
	sim.wanted = false
	sim.mu.Unlock()

	time.Sleep(2 * time.Second)

	if rec := postWeather(t, s, body, file()); rec.Code != http.StatusServiceUnavailable ||
		!strings.Contains(rec.Body.String(), weatherpost.ErrNoWeather.Error()) {
		t.Errorf("off %v, not wanted: %d %s", off, rec.Code, rec.Body)
	}

	if weatherTold(t, s) || len(sim.taken()) != 2 {
		t.Errorf("off %v: told while not wanted, or took %d", off, len(sim.taken()))
	}
}

// weatherTold is whether the answer to the EFB app tells it that the
// sim's METARs are wanted.
func weatherTold(t *testing.T, s http.Handler) bool {
	t.Helper()

	rec := get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui)

	var answer struct {
		GDL90Weather *int `json:"gdl90Weather"`
	}

	err := json.Unmarshal(rec.Body.Bytes(), &answer)
	if err != nil {
		t.Fatal(err)
	}

	// The set of simWeather's, or none, as 0 is left out.
	switch {
	case answer.GDL90Weather == nil:
		return false
	case *answer.GDL90Weather != 2:
		t.Fatalf("set %d told, want 2", *answer.GDL90Weather)
	}

	return true
}

// What isn't the EFB app's METARs is refused, 422, and logged once a
// minute at most; the METARs taken are none of it. A METAR refused is
// left out of the rest, logged alike.
func TestWeatherInvalid(t *testing.T) {
	t.Parallel()

	many := make([][2]string, routeserver.MaxMETARs+1)

	for i := range many {
		many[i] = [2]string{"EDDP", eddpMETAR}
	}

	for _, tc := range []struct {
		name, body, why string
	}{
		{"not JSON", "METAR EDDP", "the request isn't the EFB app's"},
		{"other field", `{"metars":[],"simFlight":1,"taf":[]}`, `unknown field "taf"`},
		{"two", `{"metars":[],"simFlight":1}{"metars":[]}`, "more after it"},
		{"too many", weatherBody(t, many...), "more than 30 METARs"},
		{"no flight", `{"metars":[]}`, "no flight of the sim's"},
		{"flight 0", `{"metars":[],"simFlight":0}`, "no flight of the sim's"},
		{
			"huge", `{"metars":[` + strings.Repeat(" ", weatherpost.MaxRequest) + "]}",
			"can't be read",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				sim := &simWeather{wanted: true}
				s, out := aircraftServerOf(t, &routeserver.Config{Weather: sim})

				rec := postWeather(t, s, tc.body, file())
				if rec.Code != http.StatusUnprocessableEntity &&
					rec.Code != http.StatusBadRequest ||
					!strings.Contains(rec.Body.String(), tc.why) ||
					len(sim.taken()) != 0 {
					t.Fatalf("%d %q, took %d", rec.Code, rec.Body, len(sim.taken()))
				}

				if rec.Code == http.StatusBadRequest {
					return
				}

				time.Sleep(3 * time.Second)
				postWeather(t, s, tc.body, file())

				if n := strings.Count(out.String(), "route: weather: "); n != 1 {
					t.Errorf("logged %d times: %s", n, out)
				}
			})
		})
	}

	// Empty is none.
	sim := &simWeather{wanted: true}
	s, _ := aircraftServerOf(t, &routeserver.Config{Weather: sim})

	if rec := postWeather(t, s, weatherBody(t), file()); rec.Code != http.StatusNoContent ||
		len(sim.taken()) != 1 || len(sim.taken()[0]) != 0 {
		t.Errorf("none: %d, took %v", rec.Code, sim.taken())
	}
}

// A METAR fisb.NewMETAR refuses is left out, the others taken, and
// logged once a minute at most, with the other weather lines.
func TestWeatherLeftOut(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		sim := &simWeather{wanted: true}
		s, out := aircraftServerOf(t, &routeserver.Config{Weather: sim})

		body := weatherBody(t,
			[2]string{"ED", eddpMETAR}, [2]string{"1234", "1234 121850Z"},
			[2]string{"EDDC", eddpMETAR}, [2]string{"EDDP", eddpMETAR},
			[2]string{"EDAQ", "EDAQ 121850Z 24008KT CAVOK\x1b"},
			[2]string{"EDAB", "EDAB " + strings.Repeat("X", fisb.MaxText)})

		rec := postWeather(t, s, body, file())
		got := sim.taken()

		if rec.Code != http.StatusNoContent || len(got) != 1 || len(got[0]) != 1 ||
			got[0][0].Station != "EDDP" || sim.flights[0] != 3 {
			t.Fatalf("%d %s, took %+v", rec.Code, rec.Body, got)
		}

		want := `route: weather: "ED" is no station of 4 letters and digits; ` +
			`"1234" is no station of 4 letters and digits; ` +
			"EDDC: the report doesn't start with its station; EDAQ: not printable ASCII; " +
			"EDAB: longer than 400 characters; left out; " +
			"the next ones for a minute aren't logged\n"
		if out.String() != want {
			t.Errorf("logged %q, want %q", out, want)
		}

		time.Sleep(3 * time.Second)
		postWeather(t, s, body, file())

		if out.String() != want || len(sim.taken()) != 2 {
			t.Errorf("logged again within the minute: %q", out)
		}
	})
}

// Each METAR is placed where the EFB app tells its airport lies; one
// without a position, or of one refused, is taken unplaced, which goes
// from the flight's ground station, the refusal logged with those left
// out, once a minute at most.
func TestWeatherPlaced(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		sim := &simWeather{wanted: true}
		s, out := aircraftServerOf(t, &routeserver.Config{Weather: sim})

		body := `{"simFlight":3,"metars":[` +
			`{"ident":"EDMA","text":"EDMA 121850Z","lat":48.4254,"lon":10.9317},` +
			`{"ident":"EDDM","text":"EDDM 121850Z"},` +
			`{"ident":"EDDN","text":"EDDN 121850Z","lat":49.4987},` +
			`{"ident":"EDDF","text":"EDDF 121850Z","lon":8.5706,"lat":null},` +
			`{"ident":"EDDP","text":"EDDP 121850Z","lat":91,"lon":12},` +
			`{"ident":"EDAQ","text":"EDAQ 121850Z","lat":51,"lon":-180.5},` +
			`{"ident":"EDAC","text":"EDAC 121850Z","lat":0,"lon":0},` +
			`{"ident":"ED","text":"ED 121850Z","lat":48,"lon":11}]}`

		rec := postWeather(t, s, body, file())
		got := sim.taken()

		if rec.Code != http.StatusNoContent || len(got) != 1 || len(got[0]) != 7 {
			t.Fatalf("%d %s, took %+v", rec.Code, rec.Body, got)
		}

		edma := got[0][0]
		if !edma.Placed || edma.Lat != 48.4254 || edma.Lon != 10.9317 {
			t.Errorf("EDMA placed %t at %v, %v", edma.Placed, edma.Lat, edma.Lon)
		}

		for _, m := range got[0][1:] {
			if m.Placed || m.Lat != 0 || m.Lon != 0 {
				t.Errorf("%s placed %t at %v, %v", m.Station, m.Placed, m.Lat, m.Lon)
			}
		}

		want := `route: weather: "ED" is no station of 4 letters and digits; left out; ` +
			"EDDN: a latitude or a longitude alone is no position; " +
			"EDDF: a latitude or a longitude alone is no position; " +
			"EDDP: 91, 12 is no position; EDAQ: 51, -180.5 is no position; " +
			"EDAC: 0, 0 is no position; sent from the flight's ground station; " +
			"the next ones for a minute aren't logged\n"
		if out.String() != want {
			t.Errorf("logged %q, want %q", out, want)
		}

		// Of positions only, without a METAR left out.
		time.Sleep(time.Minute)

		body = `{"simFlight":3,"metars":[{"ident":"EDDP","text":"EDDP 121850Z","lat":91,"lon":12}]}`
		if rec := postWeather(t, s, body, file()); rec.Code != http.StatusNoContent {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}

		if !strings.HasSuffix(out.String(), "route: weather: EDDP: 91, 12 is no position; "+
			"sent from the flight's ground station; the next ones for a minute aren't logged\n") {
			t.Errorf("logged %q", out)
		}
	})
}

// The EFB app's answer with a route tells too whether the METARs are
// wanted, as one without; the route plugin's doesn't matter to it.
func TestWeatherToldWithRoute(t *testing.T) {
	t.Parallel()

	for _, wanted := range []bool{true, false} {
		cfg := routeserver.Config{Weather: &simWeather{wanted: wanted}}
		s, _ := aircraftServerOf(t, &cfg)
		copyRoute(t, cfg.Dir, "Padova - TrevisoS.Angelo.flightplan", time.Now())

		set := 0
		if wanted {
			set = 2
		}

		got := decode(t, get(t, s, routeserver.Addr, "/route?client=efb&plugin="+plugin, coui))
		if got.GDL90Weather != set || len(got.Points) == 0 {
			t.Errorf("wanted %v: told %v, %d points", wanted, got.GDL90Weather, len(got.Points))
		}
	}
}

// METARs are taken weatherPerHour, 60, times in an hour at most, then
// refused until the hour is up; a request refused as invalid counts for
// neither that nor weatherpost's weatherEvery.
func TestWeatherPerHour(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		sim := &simWeather{wanted: true}
		s, _ := aircraftServerOf(t, &routeserver.Config{Weather: sim})
		body := weatherBody(t, [2]string{"EDDP", eddpMETAR})

		for range 100 {
			rec := postWeather(t, s, "junk", file())
			if rec.Code != http.StatusUnprocessableEntity {
				t.Fatalf("junk: %d", rec.Code)
			}
		}

		for i := range 60 {
			if rec := postWeather(t, s, body, file()); rec.Code != http.StatusNoContent {
				t.Fatalf("post %d: %d %s", i+1, rec.Code, rec.Body)
			}

			time.Sleep(2 * time.Second)
		}

		rec := postWeather(t, s, body, file())
		if rec.Code != http.StatusTooManyRequests ||
			!strings.Contains(rec.Body.String(), routeserver.ErrTooManyWeather.Error()) {
			t.Errorf("post 61: %d %s", rec.Code, rec.Body)
		}

		time.Sleep(time.Hour)

		if rec := postWeather(t, s, body, file()); rec.Code != http.StatusNoContent {
			t.Errorf("an hour later: %d", rec.Code)
		}
	})
}
