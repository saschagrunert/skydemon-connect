package routeserver_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// errWhy is an error of a long text, see TestFIS.
var errWhy = errors.New("why")

// errElsewhere is fisAsked's error away from EDMK.
var errElsewhere = errors.New("elsewhere")

// fisAsked is a Config.FIS that answers fis, or err, and keeps what it
// was asked.
type fisAsked struct {
	fis routeserver.FISAnswer
	err error

	mu    sync.Mutex
	asked []string
	// deadline is whether ctx had one, app whether it was done too as
	// ctx was.
	deadline bool
	appDone  bool
	app      context.Context //nolint:containedctx // the one asked with
}

func (f *fisAsked) find(
	app, ctx context.Context,
	lat, lon float64,
	icao string,
) (routeserver.FISAnswer, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	_, f.deadline = ctx.Deadline()
	f.appDone = app.Err() != nil
	f.app = app

	f.asked = append(f.asked, icao)

	if lat != 47.7987 || lon != 10.3397 {
		return routeserver.FISAnswer{}, errElsewhere
	}

	return f.fis, f.err
}

// fisAnswer is the answer to a GET of path from origin, decoded, with
// its status.
func fisAnswer(
	t *testing.T,
	s http.Handler,
	method, path, origin string,
) (int, routeserver.FISAnswer, *httptest.ResponseRecorder) {
	t.Helper()

	rec := requestTo(t, s, path, method, origin, nil)

	var got routeserver.FISAnswer
	if rec.Code == http.StatusOK {
		err := json.Unmarshal(rec.Body.Bytes(), &got)
		if err != nil {
			t.Fatalf("%s: %v", rec.Body, err)
		}
	}

	return rec.Code, got, rec
}

// A GET of FISPath answers Config's FIS at the position asked, with the
// code, if one, also while SkyDemon routes are off where it has one,
// proven to the sim; why there is none in Reason; a web page, also
// without an origin, and a request without a position get none, and
// don't ask.
func TestFIS(t *testing.T) {
	t.Parallel()

	const edmk = routeserver.FISPath + "?lat=47.7987&lon=10.3397&icao=EDMK"

	for _, off := range []bool{false, true} {
		f := &fisAsked{fis: routeserver.FISAnswer{
			MHz: 126.95, Name: "MUENCHEN INFORMATION", Sector: "FIS MUENCHEN",
		}}
		s, _ := aircraftServerOf(t, &routeserver.Config{FIS: f.find, Off: off, Token: token})

		code, got, rec := fisAnswer(t, s, http.MethodGet, edmk+"&nonce="+nonce, coui)
		if code != http.StatusOK || got != f.fis ||
			rec.Header().Get("Access-Control-Allow-Origin") != coui ||
			rec.Header().Get("Access-Control-Expose-Headers") !=
				routeserver.ProofHeader+", Content-Length" ||
			rec.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("off %v: %d %+v %v", off, code, got, rec.Header())
		}

		if rec.Header().Get(routeserver.ProofHeader) !=
			proofOf(rec, http.MethodGet, edmk+"&nonce="+nonce) {
			t.Errorf("off %v: not proven", off)
		}

		f.mu.Lock()
		if !f.deadline || f.appDone || strings.Join(f.asked, ",") != "EDMK" {
			t.Errorf("off %v: asked %v, deadline %v, app done %v", off, f.asked, f.deadline,
				f.appDone)
		}
		f.mu.Unlock()

		// Without a code, or one that isn't, by the position alone, the
		// FIS found there answered again without asking; none elsewhere,
		// why told.
		fisAnswer(t, s, http.MethodGet, routeserver.FISPath+"?lat=47.7987&lon=10.3397", coui)

		if _, got, _ := fisAnswer(t, s, http.MethodGet, edmk+"%0A", coui); got != f.fis {
			t.Errorf("off %v, again: %+v", off, got)
		}

		_, got, _ = fisAnswer(t, s, http.MethodGet, routeserver.FISPath+"?lat=47.8&lon=10.3", coui)
		if got != (routeserver.FISAnswer{Reason: "elsewhere"}) {
			t.Errorf("off %v, elsewhere: %+v", off, got)
		}

		f.mu.Lock()
		if strings.Join(f.asked, ",") != "EDMK,," {
			t.Errorf("off %v: asked %q", off, f.asked)
		}
		f.mu.Unlock()
	}

	f := &fisAsked{}
	s, _ := aircraftServerOf(t, &routeserver.Config{FIS: f.find})

	for _, tc := range []struct {
		method, path, origin string
		code                 int
	}{
		// A web page's, also without an origin, as an image's.
		{http.MethodGet, edmk, "https://example.com", http.StatusForbidden},
		{http.MethodGet, edmk, "", http.StatusForbidden},
		{http.MethodGet, edmk + "&nonce=" + nonce, "", http.StatusForbidden},
		{http.MethodPost, edmk, coui, http.StatusMethodNotAllowed},
		{http.MethodGet, routeserver.FISPath + "?lat=47.8", coui, http.StatusBadRequest},
		{http.MethodGet, routeserver.FISPath + "?lat=x&lon=10", coui, http.StatusBadRequest},
		{http.MethodGet, routeserver.FISPath + "?lat=95&lon=10", coui, http.StatusBadRequest},
		{http.MethodGet, routeserver.FISPath + "?lat=NaN&lon=10", coui, http.StatusBadRequest},
		{http.MethodGet, routeserver.FISPath + "?lat=0&lon=0", coui, http.StatusBadRequest},
	} {
		if code, _, rec := fisAnswer(t, s, tc.method, tc.path, tc.origin); code != tc.code {
			t.Errorf("%s %s from %q: %d %s", tc.method, tc.path, tc.origin, code, rec.Body)
		}
	}

	f.mu.Lock()
	if len(f.asked) != 0 {
		t.Errorf("asked %q", f.asked)
	}
	f.mu.Unlock()

	// Without Config's FIS, none, said so.
	none, _ := aircraftServerOf(t, &routeserver.Config{})

	code, got, _ := fisAnswer(t, none, http.MethodGet, edmk, coui)
	if code != http.StatusOK || got.MHz != 0 || got.Reason == "" {
		t.Errorf("without a FIS: %d %+v", code, got)
	}

	// An error's text on one line, cut short.
	long := &fisAsked{err: fmt.Errorf("%w\n%s", errWhy, strings.Repeat("x", 300))}
	s, _ = aircraftServerOf(t, &routeserver.Config{FIS: long.find})

	_, got, _ = fisAnswer(t, s, http.MethodGet, edmk, coui)
	if !strings.HasPrefix(got.Reason, "why x") || len(got.Reason) != 200 || got.MHz != 0 {
		t.Errorf("reason %q", got.Reason)
	}
}

// With an altitude, a GET of FISPath answers Config's FISAloft there, not
// its FIS, a place of its own to the one without; none without it, and
// one that isn't a number is no place.
func TestFISAloft(t *testing.T) {
	t.Parallel()

	const (
		place = routeserver.FISPath + "?lat=47.7987&lon=10.3397"
		alt   = "&" + routeserver.AltParam + "="
	)

	ground := &fisAsked{fis: routeserver.FISAnswer{MHz: 126.95}}
	fis := routeserver.FISAnswer{
		MHz: 128.95, Name: "LANGEN INFORMATION", EdgeNM: 12.5, LimitFt: 500,
	}

	var asked []float64

	s, _ := aircraftServerOf(t, &routeserver.Config{
		FIS: ground.find,
		FISAloft: func(
			_, ctx context.Context, lat, lon, altFt float64,
		) (routeserver.FISAnswer, error) {
			if _, ok := ctx.Deadline(); !ok || lat != 47.7987 || lon != 10.3397 {
				t.Errorf("asked at %v, %v, deadline %v", lat, lon, ok)
			}

			asked = append(asked, altFt)

			return fis, nil
		},
	})

	for _, tc := range []struct {
		path string
		code int
		want routeserver.FISAnswer
	}{
		{place, http.StatusOK, ground.fis},
		{place + alt + "4500", http.StatusOK, fis},
		{place + alt + "4500", http.StatusOK, fis},
		{place + alt + "9500", http.StatusOK, fis},
		{place + alt, http.StatusBadRequest, routeserver.FISAnswer{}},
		{place + alt + "NaN", http.StatusBadRequest, routeserver.FISAnswer{}},
	} {
		if code, got, _ := fisAnswer(t, s, http.MethodGet, tc.path, coui); code != tc.code ||
			got != tc.want {
			t.Errorf("%s: %d %+v", tc.path, code, got)
		}
	}

	if fmt.Sprint(asked) != "[4500 9500]" {
		t.Errorf("asked aloft at %v ft", asked)
	}

	none, _ := aircraftServerOf(t, &routeserver.Config{FIS: ground.find})
	if code, got, _ := fisAnswer(t, none, http.MethodGet, place+alt+"4500", coui); code !=
		http.StatusOK || got.MHz != 0 || got.Reason == "" {
		t.Errorf("without one aloft: %d %+v", code, got)
	}
}

// Config's FIS is asked for FISPerHour places an hour at most, as any
// package could ask for other places, each of which the app's FIS may
// log: those past them get 429, one asked for before within the hour
// isn't counted again, and those of an hour later are asked again. Without
// Config's FIS, nothing is asked, and none is limited.
func TestFISAskedAtMost(t *testing.T) {
	t.Parallel()

	place := func(i int) string {
		return fmt.Sprintf("%s?lat=47.%04d&lon=10.3397", routeserver.FISPath, i)
	}

	synctest.Test(t, func(t *testing.T) {
		f := &fisAsked{fis: routeserver.FISAnswer{MHz: 126.95}}
		s, _ := aircraftServerOf(t, &routeserver.Config{FIS: f.find})
		none, _ := aircraftServerOf(t, &routeserver.Config{})

		for i := range routeserver.FISPerHour + 2 {
			want := http.StatusOK
			if i >= routeserver.FISPerHour {
				want = http.StatusTooManyRequests
			}

			if code, _, rec := fisAnswer(t, s, http.MethodGet, place(i), coui); code != want {
				t.Fatalf("%d: %d %s", i, code, rec.Body)
			}

			if code, _, _ := fisAnswer(
				t,
				none,
				http.MethodGet,
				place(i),
				coui,
			); code != http.StatusOK {
				t.Fatalf("%d without a FIS: %d", i, code)
			}
		}

		// A place asked for within the hour counts once, e.g. as each
		// save in SkyDemon sets the cockpit up again.
		for range 3 {
			if code, _, rec := fisAnswer(
				t,
				s,
				http.MethodGet,
				place(0),
				coui,
			); code != http.StatusOK {
				t.Errorf("a place again: %d %s", code, rec.Body)
			}
		}

		f.mu.Lock()
		if len(f.asked) != routeserver.FISPerHour+3 {
			t.Errorf("asked %d times", len(f.asked))
		}
		f.mu.Unlock()

		time.Sleep(time.Hour)

		if code, _, rec := fisAnswer(
			t,
			s,
			http.MethodGet,
			place(routeserver.FISPerHour),
			coui,
		); code != http.StatusOK {
			t.Errorf("an hour later: %d %s", code, rec.Body)
		}
	})
}

// A place asked for again within the hour is asked FISAgainPerHour times
// at most in all, then gets 429, until the hour is over; a FIS found is
// answered again for FISFoundFor without asking, also once the place was
// first asked an hour ago, and asked again after.
func TestFISAskedAgainAtMost(t *testing.T) {
	t.Parallel()

	const (
		edmk      = routeserver.FISPath + "?lat=47.7987&lon=10.3397"
		elsewhere = routeserver.FISPath + "?lat=47.8&lon=10.3"
	)

	asks := func(f *fisAsked) int {
		f.mu.Lock()
		defer f.mu.Unlock()

		return len(f.asked)
	}

	synctest.Test(t, func(t *testing.T) {
		f := &fisAsked{fis: routeserver.FISAnswer{MHz: 126.95}}
		s, _ := aircraftServerOf(t, &routeserver.Config{FIS: f.find})

		// Without a FIS found, each ask again asks.
		for i := range 1 + routeserver.FISAgainPerHour {
			if code, _, rec := fisAnswer(t, s, http.MethodGet, elsewhere, coui); code !=
				http.StatusOK {
				t.Fatalf("%d: %d %s", i, code, rec.Body)
			}
		}

		if code, _, _ := fisAnswer(t, s, http.MethodGet, elsewhere, coui); code !=
			http.StatusTooManyRequests {
			t.Errorf("past the asks again: %d", code)
		}

		if got := asks(f); got != 1+routeserver.FISAgainPerHour {
			t.Errorf("asked %d times", got)
		}

		time.Sleep(time.Hour)

		if code, _, rec := fisAnswer(t, s, http.MethodGet, elsewhere, coui); code !=
			http.StatusOK {
			t.Errorf("an hour later: %d %s", code, rec.Body)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		f := &fisAsked{fis: routeserver.FISAnswer{MHz: 126.95}}
		s, _ := aircraftServerOf(t, &routeserver.Config{FIS: f.find})

		ask := func(when string, want int) {
			t.Helper()

			if _, got, _ := fisAnswer(t, s, http.MethodGet, edmk, coui); got != f.fis ||
				asks(f) != want {
				t.Errorf("%s: %+v, asked %d times", when, got, asks(f))
			}
		}

		ask("first", 1)

		time.Sleep(routeserver.FISFoundFor - time.Second)
		ask("found", 1)

		time.Sleep(time.Second)
		ask("found long ago", 2)

		// Found again at 55 minutes, it is fresh after the hour.
		time.Sleep(55*time.Minute - routeserver.FISFoundFor)
		ask("at 55 minutes", 3)

		time.Sleep(6 * time.Minute)
		ask("at 61 minutes", 3)

		time.Sleep(routeserver.FISFoundFor)
		ask("stale after the hour", 4)
	})
}

// What a GET of FISPath asks runs with the context Serve serves with:
// not done as the answer went, done once Serve is told to stop.
func TestFISApp(t *testing.T) {
	t.Parallel()

	f := &fisAsked{fis: routeserver.FISAnswer{MHz: 126.95}}
	s, _ := aircraftServerOf(t, &routeserver.Config{FIS: f.find})
	addr, cancel, done := serve(t, s)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
		"http://"+addr+routeserver.FISPath+"?lat=47.7987&lon=10.3397", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	req.Header.Set("Origin", coui)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	_ = resp.Body.Close()

	f.mu.Lock()
	app := f.app
	f.mu.Unlock()

	if resp.StatusCode != http.StatusOK || app == nil || app.Err() != nil {
		t.Fatalf("status %d, app %v", resp.StatusCode, app)
	}

	cancel()

	err = <-done
	if err != nil {
		t.Errorf("served: %v", err)
	}

	if app.Err() == nil {
		t.Error("app not done once Serve stopped")
	}
}
