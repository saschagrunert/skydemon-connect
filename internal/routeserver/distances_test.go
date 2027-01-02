package routeserver_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// ownKeeper is an OwnDistances of one aircraft, that records what it got,
// answering err.
type ownKeeper struct {
	own routeserver.OwnFigures
	got []routeserver.OwnFigures
	err error
}

func (k *ownKeeper) Of(string, string) routeserver.OwnFigures { return k.own }

func (k *ownKeeper) Keep(
	name, registration string, change func(own *routeserver.OwnFigures),
) error {
	own := k.own
	own.Name, own.Registration = name, registration
	change(&own)

	k.got = append(k.got, own)

	if k.err == nil {
		k.own = own
	}

	return k.err
}

// distancesServer serves the Karlovy Vary route, from EDDP in a DA40 D,
// with kept, and is that route's ID and the log besides.
func distancesServer(
	t *testing.T,
	kept *ownKeeper,
) (*routeserver.Server, string, *testutil.Buffer) {
	t.Helper()

	cfg := routeserver.Config{Distances: kept, Airports: airports}
	s, out := aircraftServerOf(t, &cfg)
	routeserver.SetNow(s, pastFiles)
	copyRoute(t, cfg.Dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	return s, served(t, s).ID, out
}

// fieldJSON is an airfield of one runway, 08 and 26, of lengthM, for op.
func fieldJSON(op string, lengthM int) string {
	end := `{"name":"%s","course":%d,"lengthM":%d,"thresholdM":0,"surface":"asphalt",` +
		`"upPercent":0,"own":false}`

	return `{"op":"` + op + `","kg":1100,"elevationFt":465,"qnh":1018,"tempC":15,` +
		`"wind":{"deg":260,"kt":8},"state":"dry","pick":"","planned":"","lessM":0,"ends":[` +
		fmt.Sprintf(end, "08", 84, lengthM) + `,` + fmt.Sprintf(end, "26", 264, lengthM) + `]}`
}

// askJSON is an ask of the route id, with more, e.g. `"from":{…}`.
func askJSON(id, more string) string { return `{"route":"` + id + `",` + more + `}` }

func postDistances(t *testing.T, s http.Handler, body string) *httptest.ResponseRecorder {
	t.Helper()

	return postBody(t, s, routeserver.DistancesPath, http.MethodPost, coui, body, file())
}

func answerOf(t *testing.T, rec *httptest.ResponseRecorder) routeserver.DistancesAnswer {
	t.Helper()

	var answer routeserver.DistancesAnswer

	err := json.Unmarshal(rec.Body.Bytes(), &answer)
	if rec.Code != http.StatusOK || err != nil {
		t.Fatalf("%d %s, %v", rec.Code, rec.Body, err)
	}

	return answer
}

// The EFB app's ask is answered by the handbook of the route's aircraft, each
// field it asks for, and logged once, until the runway or the verdict is
// another.
func TestDistances(t *testing.T) {
	t.Parallel()

	s, id, out := distancesServer(t, &ownKeeper{})

	ask := func(lengthM int) routeserver.DistancesAnswer {
		return answerOf(t, postDistances(t, s, askJSON(id,
			`"from":`+fieldJSON("takeoff", lengthM)+`,"alternate":`+fieldJSON("landing", 900))))
	}

	got := ask(800)
	if got.From == nil || got.From.Why != distances.ByWind || got.From.Ends[0].Name != "26" ||
		got.From.Ends[0].NeedM < 300 || got.From.Ends[0].Verdict != distances.OK ||
		got.To != nil || got.Alternate == nil ||
		!strings.Contains(got.Known.By, "DA40 D") || got.Known.Book.TakeoffM < 300 {
		t.Fatalf("%+v", got)
	}

	// Its speeds to rotate at come with the takeoff, for its weight.
	if want := []distances.Rotate{{
		Setting: "flaps T/O", Flaps: true, FromKt: 58, ToKt: 58,
	}}; !slices.Equal(
		got.Rotates, want) {
		t.Errorf("rotates %+v, not %+v", got.Rotates, want)
	}

	// And those on final with each landing.
	if final := got.Finals.Alternate; final == nil ||
		*final != (distances.Final{Setting: "flaps LDG", FromKt: 68, ToKt: 68}) ||
		got.Finals.To != nil {
		t.Errorf("finals %+v", got.Finals)
	}

	rec := postDistances(t, s, askJSON(id, `"alternate":`+fieldJSON("landing", 900)))
	if !strings.Contains(rec.Body.String(), `"rotates":[]`) {
		t.Errorf("without a takeoff: %s", rec.Body)
	}

	line := fmt.Sprintf(
		"distances: takeoff at EDDP 26, 800 m, asphalt, level: needs %d m, %d m left\n",
		got.From.Ends[0].NeedM,
		got.From.Ends[0].LeftM,
	)
	if strings.Count(out.String(), line) != 1 ||
		!strings.Contains(
			out.String(),
			"distances: landing at an alternate without a code 26, 900 m",
		) {
		t.Errorf("log, want %q:\n%s", line, out.String())
	}

	// Another length alone isn't told, the runway too short is.
	ask(810)

	if n := strings.Count(out.String(), "distances: takeoff"); n != 1 {
		t.Errorf("%d lines of the takeoff:\n%s", n, out.String())
	}

	ask(300)

	if !strings.Contains(out.String(), "m too short\n") {
		t.Errorf("log:\n%s", out.String())
	}
}

// The route flown is answered for also once the pilot saved the next one, by
// its own aircraft, but not one that was never asked for.
func TestDistancesFlown(t *testing.T) {
	t.Parallel()

	cfg := routeserver.Config{Distances: &ownKeeper{}, Airports: airports}
	s, _ := aircraftServerOf(t, &cfg)
	routeserver.SetNow(s, pastFiles)
	routeserver.SetCacheFor(s, 0)
	copyRoute(t, cfg.Dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now().Add(-time.Hour))

	flown := served(t, s).ID
	from := `"from":` + fieldJSON("takeoff", 800)
	want := answerOf(t, postDistances(t, s, askJSON(flown, from)))

	err := os.WriteFile(filepath.Join(cfg.Dir, "a.flightplan"),
		[]byte("<DivelementsFlightPlanner>"+routeXML("PrimaryRoute", kamenzXML, bautzenXML)+
			"</DivelementsFlightPlanner>"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	next := served(t, s).ID
	if next == flown {
		t.Fatal("no next route")
	}

	got := answerOf(t, postDistances(t, s, askJSON(flown, from)))
	if got.Known != want.Known || got.From.Ends[0].NeedM != want.From.Ends[0].NeedM {
		t.Errorf("%+v, not %+v", got, want)
	}

	// Its aircraft isn't the next one's, which has none.
	if other := answerOf(t, postDistances(t, s, askJSON(next, from))); other.Known.By != "" {
		t.Errorf("the next one's: %+v", other)
	}

	if rec := postDistances(t, s, askJSON("0123", from)); rec.Code != http.StatusConflict {
		t.Errorf("never served: %d %s", rec.Code, rec.Body)
	}
}

// Without a figure, or a runway, the log says why.
func TestDistancesNoFigure(t *testing.T) {
	t.Parallel()

	s, id, out := distancesServer(t, &ownKeeper{})
	heavy := strings.Replace(fieldJSON("takeoff", 800), `"kg":1100`, `"kg":1500`, 1)

	answerOf(t, postDistances(t, s, askJSON(id, `"from":`+heavy)))
	answerOf(t, postDistances(t, s, askJSON(id, `"from":`+fieldJSON("takeoff", 20))))

	for _, line := range []string{
		"distances: takeoff at EDDP 26, 800 m, asphalt, level: Above the handbook's table: 1,500 kg\n",
		"distances: takeoff at EDDP: No runway known\n",
	} {
		if !strings.Contains(out.String(), line) {
			t.Errorf("log lacks %q:\n%s", line, out.String())
		}
	}
}

// The pilot's own figures are kept for the route's aircraft before the
// answer, which counts by them already.
func TestDistancesOwn(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		kept := &ownKeeper{}
		s, id, _ := distancesServer(t, kept)
		body := askJSON(id, `"own":{"takeoffM":650,"landingM":0},"from":`+fieldJSON("takeoff", 800))

		got := answerOf(t, postDistances(t, s, body))
		if len(kept.got) != 1 || kept.got[0].Name != "Diamond DA40D" ||
			kept.got[0].Registration != "D-EXXX" || kept.got[0].TakeoffM != 650 ||
			got.Known.Own.TakeoffM != 650 || !strings.HasPrefix(got.From.By, "By your own figures") {
			t.Fatalf("%+v, kept %+v", got, kept.got)
		}

		if rec := postDistances(t, s, body); rec.Code != http.StatusTooManyRequests ||
			len(kept.got) != 1 {
			t.Errorf("at once: %d %s", rec.Code, rec.Body)
		}

		// Asks without any aren't limited, nor keep any.
		for range 3 {
			answerOf(t, postDistances(t, s, askJSON(id, `"from":`+fieldJSON("takeoff", 800))))
		}

		kept.err = errKept

		time.Sleep(time.Second)

		if rec := postDistances(t, s, body); rec.Code != http.StatusServiceUnavailable ||
			!strings.Contains(rec.Body.String(), errKept.Error()) {
			t.Errorf("not kept: %d %s", rec.Code, rec.Body)
		}

		kept.err, kept.got = nil, nil

		rec := httptest.NewRecorder()

		for range 130 {
			time.Sleep(time.Second)

			rec = postDistances(t, s, body)
		}

		if rec.Code != http.StatusTooManyRequests || len(kept.got) != 118 ||
			!strings.Contains(rec.Body.String(), routeserver.ErrTooManyOwn.Error()) {
			t.Errorf("often: %d %s, kept %d", rec.Code, rec.Body, len(kept.got))
		}
	})
}

// The most crosswind the pilot wants is kept beside the distances, each of them
// alone too, and told with each answer.
func TestDistancesCrossLimit(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		kept := &ownKeeper{}
		s, id, _ := distancesServer(t, kept)
		from := `"from":` + fieldJSON("takeoff", 800)

		for _, tc := range []struct {
			ask               string
			takeoffM, limitKt int
		}{
			{`"own":{"takeoffM":650,"landingM":0},"crossLimitKt":12,`, 650, 12},
			{`"own":{"takeoffM":700,"landingM":0},`, 700, 12},
			{`"crossLimitKt":15,`, 700, 15},
			{``, 700, 15},
			{`"own":null,"crossLimitKt":0,`, 700, 0},
		} {
			got := answerOf(t, postDistances(t, s, askJSON(id, tc.ask+from)))
			if got.CrossLimitKt != tc.limitKt || got.Known.Own.TakeoffM != tc.takeoffM ||
				kept.own.CrossLimitKt != tc.limitKt || kept.own.Name != "Diamond DA40D" {
				t.Errorf(
					"%s: %d kt, %+v, kept %+v",
					tc.ask,
					got.CrossLimitKt,
					got.Known.Own,
					kept.own,
				)
			}

			time.Sleep(time.Second)
		}
	})
}

// Only the sim's pages with the header get an answer, for the route served,
// and only for numbers an airfield has: any other body is refused, logged
// once.
func TestDistancesRefused(t *testing.T) {
	t.Parallel()

	kept := &ownKeeper{}
	s, id, out := distancesServer(t, kept)
	good := fieldJSON("takeoff", 800)
	with := func(old, now string) string {
		if !strings.Contains(good, old) {
			t.Fatalf("no %s in %s", old, good)
		}

		return askJSON(id, `"from":`+strings.Replace(good, old, now, 1))
	}

	const bad = http.StatusUnprocessableEntity

	for _, tc := range []struct {
		name, body string
		code       int
	}{
		{"another route", askJSON("0123", `"from":`+good), http.StatusConflict},
		{"no JSON", "takeoff", bad},
		{"another field", askJSON(id, `"form":`+good), bad},
		{"more after it", askJSON(id, `"from":`+good) + "{}", bad},
		{"too long", askJSON(id, `"from":`+good) + strings.Repeat(" ", 32<<10), http.StatusBadRequest},
		{"own too short", askJSON(id, `"own":{"takeoffM":20,"landingM":0}`), bad},
		{"limit below none", askJSON(id, `"crossLimitKt":-1`), bad},
		{"limit too high", askJSON(id, `"crossLimitKt":100`), bad},
		{"neither", with(`"op":"takeoff"`, `"op":"taxi"`), bad},
		{"state", with(`"dry"`, `"mud"`), bad},
		{"mass", with(`"kg":1100`, `"kg":-1`), bad},
		{"elevation", with(`"elevationFt":465`, `"elevationFt":99999`), bad},
		{"pressure", with(`"qnh":1018`, `"qnh":29.92`), bad},
		{"temperature", with(`"tempC":15`, `"tempC":288`), bad},
		{"wind from", with(`"deg":260`, `"deg":361`), bad},
		{"wind", with(`"kt":8`, `"kt":-8`), bad},
		{"less", with(`"lessM":0`, `"lessM":-50`), bad},
		{"runway", with(`"name":"08"`, `"name":"08\n"`), bad},
		{"course", with(`"course":84`, `"course":840`), bad},
		{"length", with(`"lengthM":800`, `"lengthM":1e9`), bad},
		{"threshold", with(`"thresholdM":0`, `"thresholdM":-1`), bad},
		{"slope", with(`"upPercent":0`, `"upPercent":1e3`), bad},
		{"surface", with(`"asphalt"`, `"moon"`), bad},
		{
			"runways",
			with(`"ends":[`, `"ends":[`+strings.Repeat(`{"name":"09"},`, 80)),
			bad,
		},
	} {
		rec := postDistances(t, s, tc.body)
		if rec.Code != tc.code {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}

	if n := strings.Count(out.String(), "distances: no request for distances: "); n != 1 {
		t.Errorf("logged %d times:\n%s", n, out.String())
	}

	good = askJSON(id, `"own":{"takeoffM":650,"landingM":0},"from":`+good)

	for _, tc := range []struct {
		name, origin string
		header       map[string]string
	}{
		{"web page", "https://example.com", file()},
		{"without the header", coui, nil},
	} {
		rec := postBody(
			t,
			s,
			routeserver.DistancesPath,
			http.MethodPost,
			tc.origin,
			good,
			tc.header,
		)
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}

	if len(kept.got) != 0 {
		t.Errorf("kept %+v", kept.got)
	}
}

// What isn't known is no reason to refuse; without a keeper there is nothing
// at the path, and while SkyDemon routes are off, or without a route, the
// answer says so.
func TestDistancesWithout(t *testing.T) {
	t.Parallel()

	s, id, _ := distancesServer(t, &ownKeeper{})
	unknown := `"to":{"op":"landing","kg":0,"elevationFt":null,"qnh":null,"tempC":null,` +
		`"wind":null,"state":"wet","ends":[{"name":"26","course":null,"lengthM":800,` +
		`"thresholdM":0,"surface":"","upPercent":null,"own":false}],"pick":"","planned":"","lessM":0}`

	got := answerOf(t, postDistances(t, s, askJSON(id, unknown)))
	if got.To == nil || got.To.Ends[0].Reason != "Elevation not known" || len(got.To.Assumed) != 4 {
		t.Errorf("%+v", got.To)
	}

	for _, tc := range []struct {
		name string
		cfg  routeserver.Config
		code int
	}{
		{"without a keeper", routeserver.Config{}, http.StatusNotFound},
		{"off", routeserver.Config{Distances: &ownKeeper{}, Off: true}, http.StatusServiceUnavailable},
		{"no route", routeserver.Config{Distances: &ownKeeper{}}, http.StatusConflict},
	} {
		s, _ := aircraftServerOf(t, &tc.cfg)
		if rec := postDistances(t, s, askJSON(id, unknown)); rec.Code != tc.code {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}
}

// A route whose aircraft isn't known by name has nothing to keep figures for.
func TestDistancesNoAircraft(t *testing.T) {
	t.Parallel()

	kept := &ownKeeper{}
	cfg := routeserver.Config{Distances: kept}
	s, _ := aircraftServerOf(t, &cfg)

	err := os.WriteFile(filepath.Join(cfg.Dir, "a.flightplan"),
		[]byte("<DivelementsFlightPlanner>"+routeXML("PrimaryRoute", kamenzXML, bautzenXML)+
			"</DivelementsFlightPlanner>"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	rec := postDistances(t, s, askJSON(served(t, s).ID, `"own":{"takeoffM":650,"landingM":0}`))
	if rec.Code != http.StatusUnprocessableEntity || len(kept.got) != 0 {
		t.Errorf("%d %s, kept %+v", rec.Code, rec.Body, kept.got)
	}
}
