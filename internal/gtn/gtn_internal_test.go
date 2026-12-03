package gtn

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A retry stopped after it fired, as a write settled the failure while it
// waited for the lock, does nothing once it runs: the newer retry, of a
// later failure, stays pending, due as it was, and no third one is set.
func TestStaleRetry(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, Name+".gfp")

		// A folder in the plan's place: writing fails.
		block := func() {
			t.Helper()

			_ = os.Remove(path)

			err := os.Mkdir(path, 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		startAt := func(lat float64) *route.Route {
			return &route.Route{
				Name:   "Test",
				Points: []route.Point{{Lat: lat, Lon: 12}, {Lat: 52, Lon: 13}},
			}
		}

		w := New(dir, testutil.Log(t))
		defer w.Close()

		block()
		w.SetRoute(startAt(51))

		stale := w.retries

		// Written: the failure settled, its retry stopped, as if too late.
		err := os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		w.SetRoute(startAt(50))

		block()
		w.SetRoute(startAt(49))

		w.mu.Lock()
		pending, retries, retryIn := w.retry, w.retries, w.retryIn
		w.mu.Unlock()

		if pending == nil || retries == stale {
			t.Fatalf("no newer retry pending: %v, %d", pending, retries)
		}

		w.again(stale)

		w.mu.Lock()
		defer w.mu.Unlock()

		if w.retry != pending || w.retries != retries || w.retryIn != retryIn {
			t.Errorf("after the stale retry: %p, %d, %v; want %p, %d, %v",
				w.retry, w.retries, w.retryIn, pending, retries, retryIn)
		}
	})
}

// A wait for the names stopped after it fired, as the names or another
// route came while it waited for the lock, writes nothing once it runs.
func TestStaleNamesWait(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := filepath.Join(t.TempDir(), "GTNXi", "FPL")

		err := os.MkdirAll(dir, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		r := &route.Route{
			ID:     "1",
			Name:   "Test",
			Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}},
		}

		w := New(dir, testutil.Log(t))
		defer w.Close()

		w.SetNamedRoute(r, false)

		w.mu.Lock()
		stale := w.waits
		w.mu.Unlock()

		other := *r
		other.ID = "2"
		w.SetNamedRoute(&other, false)

		w.waited(stale)

		_, err = os.Stat(filepath.Join(filepath.Dir(dir), WaypointsName))
		if !os.IsNotExist(err) || w.waitedOut {
			t.Errorf("written by a stale wait: %v, %v", err, w.waitedOut)
		}

		// The names came: the wait, stopped too late, leaves it so.
		w.mu.Lock()
		current := w.waits
		w.mu.Unlock()

		w.SetNamedRoute(&other, true)
		w.waited(current)

		w.mu.Lock()
		defer w.mu.Unlock()

		if w.waitedOut {
			t.Error("waited out once named")
		}

		// Closed: no wait left.
		w.waitForNames()

		pending := w.namesWait
		w.mu.Unlock()
		w.Close()
		w.mu.Lock()

		if pending == nil || w.namesWait != nil {
			t.Errorf("wait %v, after Close %v", pending, w.namesWait)
		}
	})
}

// A plan is kept for its codes only where it is the route's plan with
// codes of letters and digits at the route's aerodromes, more than n, and
// the points the sim's fixes name as GFP names them, by their idents and
// the fixes' positions.
func TestMoreCodes(t *testing.T) {
	t.Parallel()

	r := &route.Route{ID: "1", Name: "Test", Points: []route.Point{
		{Lat: 51.4239, Lon: 12.2364, Aerodrome: true, Type: "Aerodrome"},
		{
			Lat: 51.5, Lon: 12.2, Type: "ReportingPoint", Name: "TESTA", Ident: "TESTA",
			NameFrom: route.FromSim, Fix: &route.Fix{Ident: "TESTA", Lat: 51.5012, Lon: 12.2003},
		},
		{Lat: 51.6, Lon: 12.3, Type: "ReportingPoint"},
		{Lat: 51.7678, Lon: 13.1675, Aerodrome: true, Type: "Aerodrome"},
	}}

	const (
		first = "FPN/RI:F:EDDP,N51254E012142"
		fix   = ":F:TESTA,N51301E012120"
		point = ":F:N51360E012180"
		last  = ":F:ETSH,N51461E013100"
		whole = first + fix + point + last
	)

	for _, tc := range []struct {
		name, plan string
		n          int
		want       bool
	}{
		{"both codes", whole, 1, true},
		{"one code", first + fix + point + ":F:N51461E013100", 0, true},
		{"no more codes", whole, 2, false},
		{"positions", "FPN/RI:F:N51254E012142" + fix + point + ":F:N51461E013100", 0, false},
		{"code at a point", first + fix + ":F:XX,N51360E012180" + last, 1, false},
		{"code elsewhere", first + fix + point + ":F:ETSH,N51462E013100", 1, false},
		{"code not taken", first + fix + point + ":F:DE-0123,N51461E013100", 1, false},
		{"code in lower case", first + fix + point + ":F:etsh,N51461E013100", 1, false},
		{"empty code", first + fix + point + ":F:,N51461E013100", 0, false},
		{"fix by position", first + ":F:N51301E012120" + point + last, 1, false},
		{"fix at the point", first + ":F:TESTA,N51300E012120" + point + last, 1, false},
		{"another fix", first + ":F:TESTB,N51301E012120" + point + last, 1, false},
		{"a point less", first + fix + last, 1, false},
		{"a point more", whole + point, 1, false},
		{"line break", whole + "\r\n", 1, false},
		{"no plan", "F:EDDP,N51254E012142" + fix + point + last, 1, false},
		{"empty", "", 0, false},
	} {
		path := filepath.Join(t.TempDir(), Name+".gfp")

		err := os.WriteFile(path, []byte(tc.plan), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		if held, got := moreCodes(path, r, tc.n); got != tc.want || got && held != tc.plan {
			t.Errorf("%s: %v, want %v", tc.name, got, tc.want)
		}
	}

	if plan, _ := GFP(r, []position.Airport{
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}, {Ident: "ETSH", Lat: 51.7678, Lon: 13.1675},
	}); plan != whole {
		t.Errorf("plan %s", plan)
	}
}

// The log tells on one line how the plan names its points, listing at
// most maxLoggedIdents of the sim's fixes.
func TestVia(t *testing.T) {
	t.Parallel()

	r := &route.Route{}

	for i := range 25 {
		id := fmt.Sprintf("T%02d", i)
		fix := &route.Fix{Ident: id}
		r.Points = append(r.Points, route.Point{Lat: 50, Lon: float64(i), Fix: fix})
	}

	r.Points = append(r.Points, route.Point{Lat: 51, Lon: 1}, route.Point{Lat: 51, Lon: 2})

	want := "with no airports; 25 points by ident (T00, T01, T02, T03, T04, T05, T06, T07, " +
		"T08, T09, T10, T11, T12, T13, T14, T15, T16, T17, T18, T19, …); 2 by position"
	if got := via(nil, r); got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}

	r.Points = r.Points[24:26]

	one := "with the airports EDDP; 1 point by ident (T24)"
	if got := via([]string{"EDDP"}, r); got != one {
		t.Errorf("one of each: %s", got)
	}

	if got := via(nil, &route.Route{Points: r.Points[1:]}); got != "by positions only" {
		t.Errorf("positions only: %s", got)
	}
}

// A fallback plan is made only of a plan of the route's points with a
// point by the sim's fix.
func TestFallbackOf(t *testing.T) {
	t.Parallel()

	r := &route.Route{Points: []route.Point{
		{Lat: 51.5, Lon: 12.2, Fix: &route.Fix{Ident: "TESTA", Lat: 51.5012, Lon: 12.2}},
		{Lat: 51.6, Lon: 12.3},
	}}

	plan, _ := GFP(r, nil)

	for _, tc := range []struct{ plan, want string }{
		{plan, "FPN/RI:F:N51300E012120:F:N51360E012180"},
		{"", ""},
		{"FPN/RI:F:TESTA,N51301E012120", ""},
		{plan + ":F:N51360E012180", ""},
	} {
		if got := fallbackOf(tc.plan, r); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.plan, got, tc.want)
		}
	}

	r.Points[0].Fix = nil
	if got := fallbackOf(plan, r); got != "" {
		t.Errorf("without a fix %q", got)
	}
}

// Ready never waits for a write going on, which holds mu: the tray asks
// it as its menu opens.
func TestReadyDoesntWait(t *testing.T) {
	t.Parallel()

	w := NewChecked(t.TempDir(), nil, testutil.Log(t))
	w.mu.Lock()

	defer w.mu.Unlock()

	told := make(chan string, 1)

	go func() { told <- w.Ready() }()

	select {
	case got := <-told:
		if got != "" {
			t.Errorf("ready %q", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("waited for mu")
	}
}
