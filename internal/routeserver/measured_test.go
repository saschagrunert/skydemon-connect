package routeserver_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// cruiseJSON is a made-up cruise measured as the EFB app sends it.
const cruiseJSON = `{"title":"Test Trainer","levels":[` +
	`{"altFt":5500,"kt":118,"gph":8.2,"minutes":12}]}`

// errKept is a keeper's error.
var errKept = errors.New("the disk is full")

// keeper is a MeasuredKeeper that records what it got, answering err.
type keeper struct {
	got []*aircraft.Measured
	err error
}

func (k *keeper) keep(m *aircraft.Measured) error {
	k.got = append(k.got, m)

	return k.err
}

// postMeasured is a POST of body to MeasuredPath, from origin, with header.
func postMeasured(
	t *testing.T,
	s http.Handler,
	origin, body string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	return postBody(t, s, routeserver.MeasuredPath, http.MethodPost, origin, body, header)
}

// The EFB app's POST has the cruise its body tells kept, and gets an empty
// answer; one kept in vain is asked again, so it says so, 503.
func TestMeasuredKept(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &keeper{}
		s, _ := aircraftServerOf(t, &routeserver.Config{Measured: fake.keep})

		rec := postMeasured(t, s, coui, cruiseJSON, file())
		if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 || len(fake.got) != 1 ||
			fake.got[0].Title != "Test Trainer" || fake.got[0].Levels[0].Kt != 118 {
			t.Fatalf("%d %s, %+v", rec.Code, rec.Body, fake.got)
		}

		// Not within two seconds.
		rec = postMeasured(t, s, coui, cruiseJSON, file())
		if rec.Code != http.StatusTooManyRequests || len(fake.got) != 1 {
			t.Errorf("at once: %d %s", rec.Code, rec.Body)
		}

		time.Sleep(2 * time.Second)

		fake.err = errKept

		rec = postMeasured(t, s, coui, cruiseJSON, file())
		if rec.Code != http.StatusServiceUnavailable ||
			!strings.Contains(rec.Body.String(), "the disk is full") {
			t.Errorf("not kept: %d %s", rec.Code, rec.Body)
		}

		// Nor more than thirty an hour.
		fake.err = nil

		for range 40 {
			time.Sleep(2 * time.Second)

			rec = postMeasured(t, s, coui, cruiseJSON, file())
		}

		if rec.Code != http.StatusTooManyRequests || len(fake.got) != 30 ||
			!strings.Contains(rec.Body.String(), routeserver.ErrTooManyMeasured.Error()) {
			t.Errorf("often: %d %s, kept %d", rec.Code, rec.Body, len(fake.got))
		}

		time.Sleep(time.Hour)

		if rec := postMeasured(t, s, coui, cruiseJSON, file()); rec.Code != http.StatusNoContent {
			t.Errorf("an hour later: %d", rec.Code)
		}
	})
}

// Only the sim's pages, with the header, may have one kept, of a body that
// is one; without a keeper there is nothing to keep it, and while SkyDemon
// routes are off none is.
func TestMeasuredRefused(t *testing.T) {
	t.Parallel()

	fake := &keeper{}
	s, out := aircraftServerOf(t, &routeserver.Config{Measured: fake.keep})

	for _, tc := range []struct {
		name, origin, body string
		header             map[string]string
		code               int
	}{
		{"web page", "https://example.com", cruiseJSON, file(), http.StatusForbidden},
		{"without the header", coui, cruiseJSON, nil, http.StatusForbidden},
		{"no cruise", coui, `{"title":"T","levels":[]}`, file(), http.StatusUnprocessableEntity},
		{
			"too long", coui, cruiseJSON + strings.Repeat(" ", aircraft.MaxRequest), file(),
			http.StatusBadRequest,
		},
	} {
		rec := postMeasured(t, s, tc.origin, tc.body, tc.header)
		if rec.Code != tc.code {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}

	if !strings.Contains(out.String(), "route: aircraft: no cruise measured") {
		t.Errorf("log:\n%s", out.String())
	}

	none, _ := aircraftServerOf(t, &routeserver.Config{})
	if rec := postMeasured(t, none, coui, cruiseJSON, file()); rec.Code != http.StatusNotFound {
		t.Errorf("without a keeper: %d", rec.Code)
	}

	off, _ := aircraftServerOf(t, &routeserver.Config{Measured: fake.keep, Off: true})
	if rec := postMeasured(t, off, coui, cruiseJSON, file()); rec.Code !=
		http.StatusServiceUnavailable {
		t.Errorf("off: %d", rec.Code)
	}

	if len(fake.got) != 0 {
		t.Errorf("kept %+v", fake.got)
	}
}

// teller is a MeasuredTeller of one aircraft, answering err.
func teller(err error) routeserver.MeasuredTeller {
	return func(title string) ([]aircraft.Level, error) {
		if title != "Test & Trainer" {
			return nil, err
		}

		return []aircraft.Level{{AltFt: 5500, Kt: 118, GPH: 8.2, Minutes: 12}}, err
	}
}

// The EFB app's GET tells the cruise kept of the aircraft it names, with a
// proof, and none of another one. Nothing is logged of it.
func TestMeasuredTold(t *testing.T) {
	t.Parallel()

	s, out := aircraftServerOf(t, &routeserver.Config{
		Token: token, MeasuredBefore: teller(nil),
	})
	before := out.String()

	const query = routeserver.MeasuredPath + "?title="

	for title, want := range map[string]string{
		"Test%20%26%20Trainer%20": `{"title":"Test & Trainer","levels":[` +
			`{"altFt":5500,"kt":118,"gph":8.2,"minutes":12}]}`,
		"Other": `{"title":"Other","levels":[]}`,
	} {
		path := query + title + "&nonce=" + nonce
		rec := requestTo(t, s, path, http.MethodGet, coui, nil)

		got := strings.ReplaceAll(strings.TrimSpace(rec.Body.String()), `\u0026`, "&")
		if rec.Code != http.StatusOK || got != want ||
			rec.Header().Get("Cache-Control") != "no-store" ||
			rec.Header().Get(routeserver.ProofHeader) != proofOf(rec, http.MethodGet, path) {
			t.Errorf("%s: %d %s, %v", title, rec.Code, rec.Body, rec.Header())
		}
	}

	if out.String() != before {
		t.Errorf("log: %s", out.String())
	}
}

// No web page is told, nor a request without an origin, or without a title.
// What can't be read now is asked for again, as while SkyDemon routes are off,
// and without a keeper it is as with an older SkyDemonConnect.
func TestMeasuredNotTold(t *testing.T) {
	t.Parallel()

	with := &routeserver.Config{MeasuredBefore: teller(nil)}
	path := routeserver.MeasuredPath + "?title=T"

	for _, tc := range []struct {
		name         string
		cfg          *routeserver.Config
		path, origin string
		want         int
	}{
		{"a web page", with, path, "https://example.com", http.StatusForbidden},
		{"no origin", with, path, "", http.StatusForbidden},
		{"no title", with, routeserver.MeasuredPath + "?title=%20", coui, http.StatusBadRequest},
		{
			"not read", &routeserver.Config{MeasuredBefore: teller(errKept)}, path, coui,
			http.StatusServiceUnavailable,
		},
		{
			"off", &routeserver.Config{MeasuredBefore: teller(nil), Off: true}, path, coui,
			http.StatusServiceUnavailable,
		},
		{"none", &routeserver.Config{}, path, coui, http.StatusNotFound},
	} {
		s, _ := aircraftServerOf(t, tc.cfg)

		rec := requestTo(t, s, tc.path, http.MethodGet, tc.origin, nil)
		if rec.Code != tc.want {
			t.Errorf("%s: %d %s, want %d", tc.name, rec.Code, rec.Body, tc.want)
		}
	}
}
