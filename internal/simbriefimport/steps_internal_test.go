package simbriefimport

import (
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// stepsAnswer is a made-up answer of SimBrief's, EDDK-EDLN by NVO at 3,500
// ft first, of the route item15.
func stepsAnswer(item15 string) []byte {
	return []byte(`{
		"fetch": {"status": "Success"}, "params": {"request_id": "1"},
		"general": {"initial_altitude": "3500"},
		"origin": {"icao_code": "EDDK", "pos_lat": "50.865917", "pos_long": "7.142744",
			"trans_alt": "5000"},
		"destination": {"icao_code": "EDLN", "pos_lat": "51.230361", "pos_long": "6.5045"},
		"atc": {"route": "N0115A035 ` + item15 + `"},
		"navlog": {"fix": [{"ident": "NVO", "type": "vor",
			"pos_lat": "50.822667", "pos_long": "6.636528"}]}
	}`)
}

// A plan of SimBrief's that climbs on the way is imported with that, which
// the text tells, as it does how far SimBrief goes with the SID and the
// STAR: the file saved reads back so, and the avionics get each leg's level
// of the route server.
func TestImportSteps(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("../simbrief/testdata/ofp-steps.json")
	if err != nil {
		t.Fatal(err)
	}

	s, routes, out := testImport(t, testSimBriefName, func() (*simbrief.Plan, error) {
		return simbrief.DecodePlan(b)
	})

	err = os.MkdirAll(routes, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	const altitudes = "FL60, FL70 from FGHIJ, FL80 from PQRST"

	text, isErr := s.now(t.Context())
	if isErr || !strings.Contains(text, " SID ABCDE3N via XX261 to ABCDE (runway 26R), "+
		"STAR UVWXY2B via UVWXY to YY401. SimBrief plans 176 NM with the "+
		"SID and STAR, the route has 151 NM. Altitudes: "+altitudes+". ") {
		t.Errorf("text %q", text)
	}

	if !strings.Contains(out.String(), ", 7 points at "+altitudes+", ") {
		t.Errorf("log %s", out.String())
	}

	f, err := os.Open(filepath.Join(routes, simbrief.FileName))
	if err != nil {
		t.Fatal(err)
	}

	plans, _, err := flightplan.ParseRoutes(f, nil)
	_ = f.Close()

	if err != nil || len(plans) != 1 {
		t.Fatalf("%d routes, %v", len(plans), err)
	}

	const plugin = "0123456789abcdef"

	server := routeserver.New(&routeserver.Config{
		Dir: routes, Plugin: plugin, Log: testutil.Log(t),
	})

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet,
		"http://"+routeserver.Addr+"/route?plugin="+plugin, nil)
	req.Header.Set("Origin", "coui://html_ui")

	rec := httptest.NewRecorder()
	server.ServeHTTP(rec, req)

	var served route.Route

	err = json.Unmarshal(rec.Body.Bytes(), &served)
	if err != nil {
		t.Fatalf("%v: %s", err, rec.Body)
	}

	want := []struct {
		ft    int
		atEnd bool
	}{{6000, false}, {6000, false}, {7000, true}, {7000, false}, {8000, true}, {8000, false}}

	for name, points := range map[string][]route.Point{
		"the file": plans[0].Points, "the server": served.Points,
	} {
		if len(points) != len(want)+1 {
			t.Fatalf("%s: %+v", name, points)
		}

		for i, w := range want {
			if p := points[i+1]; p.LevelFt != w.ft || !p.FlightLevel || p.LevelAtEnd != w.atEnd {
				t.Errorf("%s: leg %d %+v, want %+v", name, i+1, p, w)
			}
		}
	}

	if served.LevelFt != 6000 || !served.FlightLevel {
		t.Errorf("served at %d ft, %v", served.LevelFt, served.FlightLevel)
	}
}
