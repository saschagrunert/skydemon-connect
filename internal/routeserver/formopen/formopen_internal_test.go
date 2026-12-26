package formopen

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testRoute is the route of Bonn-Hangelar round.flightplan.
func testRoute(t *testing.T) *Route {
	t.Helper()

	f, err := os.Open(filepath.Join("..", "..", "flightplan", "testdata",
		"Bonn-Hangelar round.flightplan"))
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	plans, _, err := flightplan.ParseRoutes(f, nil)
	if err != nil {
		t.Fatal(err)
	}

	return &Route{Plan: &plans[0], Title: "Bonn-Hangelar round", Number: 1, Count: 1}
}

// A form whose URL the alternate would make too long leaves it out, after
// SimBrief's changes of altitude and weights, and says so; one too long
// without it too fails.
func TestFilledWithoutAlternate(t *testing.T) {
	t.Parallel()

	for _, f := range []Form{VATSIM, SimBrief} {
		all, without := 0, 0

		// Aircraft of texts of several lengths, as a point is longer than
		// the alternate.
		for n := range 10 {
			r := testRoute(t)
			r.Plan.Aircraft.Registration = "DE" + strings.Repeat("X", n%5)
			r.Plan.Aircraft.Type = "DA40"[:n/5*4]
			r.Plan.Alternates = r.Plan.Points[:1]
			airports := []position.Airport{
				{Ident: "EDDK", Lat: r.Plan.Points[0].Lat, Lon: r.Plan.Points[0].Lon},
			}

			for i := range 200 {
				p := r.Plan.Points[1]
				p.Lat, p.Lon = 49+float64(i)/60, 10
				r.Plan.Points = slices.Insert(r.Plan.Points, 1, p)

				u, _, leftOut, err := f.filled(r, airports, time.Now(), simbriefFill{})
				if err != nil {
					if u != "" || !errors.Is(err, forms.ErrTooLong) &&
						!errors.Is(err, forms.ErrTooLongSimBrief) {
						t.Errorf("%s: %q, %v", f, u, err)
					}

					break
				}

				sent := strings.Contains(u, "&altn=EDDK&") ||
					strings.Contains(u, "&alternate=EDDK&")

				switch left := slices.Contains(leftOut, alternateLeftOut); {
				case left == sent, left && len(leftOut) != f.leaves():
					t.Errorf("%s: left out %q: %s", f, leftOut, u)
				case left:
					without++
				default:
					all++
				}
			}

			if len(r.Plan.Alternates) != 1 {
				t.Errorf("%s: the route lost its alternate", f)
			}
		}

		if all == 0 || without == 0 {
			t.Errorf("%s: %d with the alternate, %d without", f, all, without)
		}
	}
}

// leaves is how much a form too long leaves out: SimBrief's the changes of
// altitude and the weights too.
func (f Form) leaves() int {
	if f == SimBrief {
		return 3
	}

	return 1
}

// The log says so where SimBrief gets a route's changes of altitude as one
// altitude: where they aren't to flight levels, and in a link too long.
func TestOpenLevelsLeftOut(t *testing.T) {
	t.Parallel()

	const line = "route: SimBrief's dispatch page: the changes of altitude are left out: " +
		"SimBrief gets 8,000 ft for all of the route\n"

	for _, tc := range []struct {
		name string
		form Form
		// flightLevel is whether the legs are at flight levels, last the
		// altitude of the last one, and more how many points are added,
		// every other one to change the altitude at.
		flightLevel bool
		last, more  int
		told        bool
	}{
		{"one altitude", SimBrief, false, 8000, 0, false},
		{"to an altitude", SimBrief, false, 6000, 0, true},
		{"to a flight level", SimBrief, true, 6000, 0, false},
		{"too long for them", SimBrief, true, 6000, 70, true},
		{"VATSIM's", VATSIM, false, 6000, 0, false},
	} {
		r := testRoute(t)
		r.Plan.LevelFt = 8000

		for i := range tc.more {
			p := r.Plan.Points[1]
			p.Lat, p.Lon = 49+float64(i)/60, 10
			r.Plan.Points = slices.Insert(r.Plan.Points, 1, p)
		}

		for i := range r.Plan.Points {
			r.Plan.Points[i].LevelFt, r.Plan.Points[i].FlightLevel = 8000, tc.flightLevel

			if i < tc.more && i%2 == 0 {
				r.Plan.Points[i].LevelFt = 7000
			}
		}

		r.Plan.Points[len(r.Plan.Points)-1].LevelFt = tc.last

		var (
			out    testutil.Buffer
			opened string
		)

		opener := New(&Config{
			Log: log.New(&out, "", 0),
			Open: func(u string) error {
				opened = u

				return nil
			},
			Route:    func(int, string) (*Route, error) { return r, nil },
			Airports: func() []position.Airport { return nil },
			Stopping: func() error { return nil },
		})

		err := opener.Open(tc.form, "the tray", 0, "")
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}

		sent := strings.Contains(opened, "%2FF0")
		if strings.Contains(out.String(), line) != tc.told ||
			strings.Contains(out.String(), "altitude") != tc.told ||
			sent != (tc.flightLevel && !tc.told) {
			t.Errorf("%s: opened %s, log:\n%s", tc.name, opened, out.String())
		}
	}
}

// VATSIM's form has the time of the flight with its climb and descent, also
// without an alternate it is too long for, and tells its fillings apart by
// it. SimBrief works out its own.
func TestFilledEET(t *testing.T) {
	t.Parallel()

	r := testRoute(t)
	perf := route.Performance{
		TrueAirspeed: true, Entries: []route.CruiseEntry{{LevelFt: 0, Kt: 100, Burn: 20}},
	}
	r.Plan.Performance = &flightplan.Performance{Performance: perf}

	eet := func(form Form) string {
		u, plan, _, err := form.filled(r, nil, time.Now(), simbriefFill{})
		if err != nil {
			t.Fatal(err)
		}

		if form == SimBrief && plan.EET != 0 {
			t.Errorf("SimBrief's: %v", plan.EET)
		}

		_, value, _ := strings.Cut(u, "&enroute_time=")
		value, _, _ = strings.Cut(value, "&")

		return value
	}

	cruise, key := eet(VATSIM), VATSIM.key(r, nil, simbriefFill{})
	eet(SimBrief)

	perf.ClimbFpm, perf.ClimbKIAS, perf.ClimbBurn = 200, 60, 30
	r.Plan.Performance.Performance = perf

	if got := eet(VATSIM); cruise != "0048" || got != "0052" ||
		VATSIM.key(r, nil, simbriefFill{}) == key {
		t.Errorf("in cruise %s, with a climb %s", cruise, got)
	}

	// Points on the way until the alternate no longer fits.
	r.Plan.Alternates = r.Plan.Points[:1]

	for {
		_, plan, leftOut, err := VATSIM.filled(r, nil, time.Now(), simbriefFill{})
		if err != nil {
			t.Fatal(err)
		}

		if len(leftOut) > 0 {
			if plan.Alternate != "" || plan.EET <= 52*time.Minute {
				t.Errorf("without the alternate %q: %v", plan.Alternate, plan.EET)
			}

			break
		}

		p := r.Plan.Points[1]
		p.Lat += float64(len(r.Plan.Points)) / 60
		r.Plan.Points = slices.Insert(r.Plan.Points, 1, p)
	}
}

// The form's key changes with the points' codes, which come later, but
// not with names and idents without codes, which the form leaves out:
// the codes of those are "".
func TestFormKeyCodes(t *testing.T) {
	t.Parallel()

	r := testRoute(t)
	codes := make([]string, len(r.Plan.Points))
	coded := func(codes []string) *Route {
		c := *r
		c.Codes = codes

		return &c
	}

	key := VATSIM.key(r, nil, simbriefFill{})
	if key == "" || VATSIM.key(coded(codes), nil, simbriefFill{}) != key {
		t.Errorf("key %q, with no codes %q", key, VATSIM.key(coded(codes), nil, simbriefFill{}))
	}

	codes[6] = "NVO"
	if got := VATSIM.key(coded(codes), nil, simbriefFill{}); got == key ||
		!strings.Contains(got, "+DCT+NVO") {
		t.Errorf("key with a code %q, without %q", got, key)
	}

	// The departure time, by its minute, which may fill the off-block
	// time and the date.
	plan := *r.Plan
	timed := *r
	timed.Plan = &plan
	plan.Departure = time.Date(2026, 11, 28, 17, 15, 10, 0, time.UTC)

	dated := VATSIM.key(&timed, nil, simbriefFill{})
	if dated == key {
		t.Errorf("key with a departure time %q, without", dated)
	}

	plan.Departure = plan.Departure.Add(40 * time.Second)

	if again := VATSIM.key(&timed, nil, simbriefFill{}); again != dated {
		t.Errorf("key in the same minute %q, want %q", again, dated)
	}
}

// errStopping and errFolder are a test's errors of Config's Stopping and
// Route, which its Status answers with 503; errBrowser is the browser's
// that didn't open, and errUnfit a route no form can be filled in with.
var (
	errStopping = errors.New("stopping")
	errFolder   = errors.New("the routes folder can't be read")
	errBrowser  = errors.New("no browser")
	errUnfit    = errors.New("no registration")
)

// testOpener is an Opener of a test's Config, which fills the forms in
// with testRoute as route 0, and as route 5, whose read the app stops
// in, and has no other; and the URLs it opened.
type testOpener struct {
	*Opener

	mu     sync.Mutex
	opened []string
	// block, unless nil, holds up each open until it is closed; fail
	// fails it; stopping is Config's Stopping.
	block    chan struct{}
	fail     atomic.Bool
	stopping atomic.Bool
}

func newTestOpener(t *testing.T) *testOpener {
	t.Helper()

	r := testRoute(t)
	opener := &testOpener{}
	opener.Opener = New(&Config{
		Log: testutil.Log(t),
		Open: func(u string) error {
			if opener.block != nil {
				<-opener.block
			}

			if opener.fail.Load() {
				return errBrowser
			}

			opener.mu.Lock()
			defer opener.mu.Unlock()

			opener.opened = append(opener.opened, u)

			return nil
		},
		Route: func(number int, revision string) (*Route, error) {
			switch {
			case revision == "old":
				return nil, ErrRouteChanged
			case number == 0:
				return r, nil
			case number == 5:
				opener.stopping.Store(true)

				return r, nil
			case number == 2:
				return nil, ErrRouteSkipped
			case number == 3:
				return nil, errFolder
			}

			return nil, ErrNoSuchRoute
		},
		Airports: func() []position.Airport { return nil },
		Stopping: func() error {
			if opener.stopping.Load() {
				return errStopping
			}

			return nil
		},
		Status: func(err error) (int, string) {
			if errors.Is(err, errStopping) || errors.Is(err, errFolder) {
				return http.StatusServiceUnavailable, "this PC's trouble"
			}

			return 0, ""
		},
		EFB: "the EFB app",
	})

	return opener
}

// count is how many forms opened.
func (o *testOpener) count() int {
	o.mu.Lock()
	defer o.mu.Unlock()

	return len(o.opened)
}

// Each form opens once per OpenEvery at most, and formsPerHour times an
// hour for the EFB app, whose limit leaves the tray's alone; an open that
// failed, or one refused, counts for neither.
func TestOpenLimits(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		opener := newTestOpener(t)

		err := opener.Open(VATSIM, "the tray", 0, "")
		if err != nil || opener.count() != 1 {
			t.Fatalf("first: %v, opened %d", err, opener.count())
		}

		err = opener.Open(VATSIM, "the tray", 0, "")
		if !errors.Is(err, ErrJustOpened) {
			t.Errorf("again at once: %v", err)
		}

		// Each form has limits of its own.
		err = opener.Open(SimBrief, "the tray", 0, "")
		if err != nil || opener.count() != 2 {
			t.Errorf("SimBrief's: %v, opened %d", err, opener.count())
		}

		time.Sleep(OpenEvery)

		// A browser that fails leaves no OpenEvery.
		opener.fail.Store(true)

		err = opener.Open(VATSIM, "the tray", 0, "")
		if !errors.Is(err, ErrNotOpened) || !errors.Is(err, errBrowser) {
			t.Errorf("browser failed: %v", err)
		}

		opener.fail.Store(false)

		for i := range formsPerHour {
			err = opener.Open(VATSIM, "the EFB app", 0, "")
			if err != nil {
				t.Fatalf("for the EFB app, %d: %v", i, err)
			}

			time.Sleep(OpenEvery)
		}

		err = opener.Open(VATSIM, "the EFB app", 0, "")
		if !errors.Is(err, ErrTooManyForms) {
			t.Errorf("too many for the EFB app: %v", err)
		}

		// The pilot's own clicks in the tray aren't counted.
		err = opener.Open(VATSIM, "the tray", 0, "")
		if err != nil {
			t.Errorf("the tray's after the EFB app's: %v", err)
		}

		time.Sleep(time.Hour)

		err = opener.Open(VATSIM, "the EFB app", 0, "")
		if err != nil {
			t.Errorf("for the EFB app an hour later: %v", err)
		}
	})
}

// A form being opened holds up the next request for it, for OpeningFor
// at most, as the browser may never return; the app stopping opens none.
func TestOpenBeingOpened(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		opener := newTestOpener(t)
		opener.block = make(chan struct{})

		done := make(chan error)

		go func() { done <- opener.Open(VATSIM, "the tray", 0, "") }()

		synctest.Wait()

		err := opener.Open(VATSIM, "the tray", 0, "")
		if !errors.Is(err, ErrBeingOpened) {
			t.Errorf("being opened: %v", err)
		}

		time.Sleep(OpeningFor)

		// Taken over: this one opens once the browser returns.
		taken := make(chan error)

		go func() { taken <- opener.Open(VATSIM, "the tray", 0, "") }()

		synctest.Wait()
		close(opener.block)

		err, again := <-done, <-taken
		if err != nil || again != nil || opener.count() != 2 {
			t.Errorf("opened %d: %v, taken over: %v", opener.count(), err, again)
		}

		// Also where the app stops as the route is read.
		for _, number := range []int{5, 0} {
			err = opener.Open(SimBrief, "the tray", number, "")
			if !errors.Is(err, errStopping) || opener.count() != 2 {
				t.Errorf("stopping, route %d: %v, opened %d", number, err, opener.count())
			}
		}
	})
}

// Serve answers the EFB app's POST: the form opened, 204; a request that
// isn't one, 400; why it didn't open by StatusOf.
func TestServe(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		opener := newTestOpener(t)

		for _, tc := range []struct {
			query  string
			status int
		}{
			{"", http.StatusNoContent},
			{"", http.StatusTooManyRequests},
			{"route=x", http.StatusBadRequest},
			{"route=02", http.StatusBadRequest},
			{"route=1&route=1", http.StatusBadRequest},
			{"revision=r1", http.StatusBadRequest},
			{"route=1&revision=", http.StatusBadRequest},
			{"route=1&revision=a&revision=b", http.StatusBadRequest},
			{"route=%zz", http.StatusBadRequest},
			{"route=1&revision=old", http.StatusConflict},
			{"route=2", http.StatusNotFound},
			{"route=4", http.StatusNotFound},
			{"route=3", http.StatusServiceUnavailable},
		} {
			r := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
				"/vatsim?"+tc.query, nil)
			w := httptest.NewRecorder()
			opener.Serve(w, r, VATSIM)

			if w.Code != tc.status {
				t.Errorf("%q: %d %q, want %d", tc.query, w.Code, w.Body.String(), tc.status)
			}
		}

		if opener.count() != 1 {
			t.Errorf("opened %d", opener.count())
		}
	})
}

// StatusOf answers this package's errors itself, others as Config's Status
// does, and the rest, e.g. a route no form can be filled in with, 422.
func TestStatusOf(t *testing.T) {
	t.Parallel()

	opener := newTestOpener(t)

	for _, tc := range []struct {
		err    error
		status int
		text   string
	}{
		{ErrJustOpened, http.StatusTooManyRequests, ErrJustOpened.Error()},
		{ErrBeingOpened, http.StatusTooManyRequests, ErrBeingOpened.Error()},
		{ErrTooManyForms, http.StatusTooManyRequests, ErrTooManyForms.Error()},
		{ErrRouteChanged, http.StatusConflict, ErrRouteChanged.Error()},
		{ErrNoSuchRoute, http.StatusNotFound, ErrNoSuchRoute.Error()},
		{ErrRouteSkipped, http.StatusNotFound, ErrRouteSkipped.Error()},
		// Without the browser's own error, which the log has.
		{
			fmt.Errorf("%w: %w", ErrNotOpened, errBrowser), http.StatusInternalServerError,
			ErrNotOpened.Error(),
		},
		{errStopping, http.StatusServiceUnavailable, "this PC's trouble"},
		{
			fmt.Errorf("route 1: %w", errFolder), http.StatusServiceUnavailable,
			"this PC's trouble",
		},
		{errUnfit, http.StatusUnprocessableEntity, errUnfit.Error()},
	} {
		if status, text := opener.StatusOf(tc.err); status != tc.status || text != tc.text {
			t.Errorf("%v: %d %q, want %d %q", tc.err, status, text, tc.status, tc.text)
		}
	}
}
