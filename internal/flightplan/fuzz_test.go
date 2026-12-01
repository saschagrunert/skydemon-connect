package flightplan_test

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// Parse never panics, and what it reads is in range: positions on the
// globe, levels and the aircraft's numbers neither negative nor beyond
// any aircraft's, of each route of a file of several. The input is also
// the aircraft a route refers to.
func FuzzParse(f *testing.F) {
	files, err := filepath.Glob("testdata/*")
	if err != nil {
		f.Fatal(err)
	}

	for _, name := range files {
		b, err := os.ReadFile(name)
		if err != nil {
			f.Fatal(err)
		}

		f.Add(b)
	}

	f.Fuzz(func(t *testing.T, b []byte) {
		dir := fstest.MapFS{"Any.aircraft": {Data: b}}

		routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(b), dir)
		if err == nil && (len(routes) == 0 || routes[0].Number != 1) {
			t.Error("no primary route")
		}

		for i := range routes {
			checkRoute(t, &routes[i])

			r := &routes[i]
			if r.FileRoutes != len(routes)+len(skipped) || i > 0 && r.Number <= routes[i-1].Number {
				t.Errorf("route %d of %d after %d", r.Number, r.FileRoutes, i)
			}
		}

		// The primary route alone, as ParseRoutes reads it first.
		r, err := flightplan.ParseWithAircraft(bytes.NewReader(b), dir)
		if (err == nil) != (len(routes) > 0) || err == nil && !reflect.DeepEqual(r, routes[0]) {
			t.Errorf("ParseWithAircraft %+v, %v; ParseRoutes %+v", r, err, routes)
		}
	})
}

// checkRoute checks that what r holds is in range.
func checkRoute(t *testing.T, r *flightplan.Route) {
	t.Helper()

	if len(r.Points) < 2 || !isLevel(r.LevelFt) {
		t.Errorf("%d points, level %d", len(r.Points), r.LevelFt)
	}

	for i, p := range r.Points {
		if !(math.Abs(p.Lat) <= 90) || !(math.Abs(p.Lon) <= 180) || !isLevel(p.LevelFt) {
			t.Errorf("point %d: %+v", i, p)
		}
	}

	for _, l := range r.Loads {
		if !isAmount(l.Amount) {
			t.Errorf("load %+v", l)
		}
	}

	if fuel := r.Fuel(); !(fuel >= 0) || math.IsInf(fuel, 0) {
		t.Errorf("fuel %v", fuel)
	}

	level, _ := r.PlannedLevel()
	if !isLevel(level) || level != r.PlannedLevelFt() {
		t.Errorf("planned level %d, %d", level, r.PlannedLevelFt())
	}

	p := r.Performance
	if p == nil {
		return
	}

	if !isLevel(p.CeilingFt) || !isAmount(p.TaxiFuel) || !isAmount(p.ClimbBurn) {
		t.Errorf("performance %+v", p)
	}

	for _, e := range p.Entries {
		if !isLevel(e.LevelFt) || !isAmount(e.Kt) || !isAmount(e.Burn) {
			t.Errorf("entry %+v", e)
		}
	}

	for _, ft := range []int{0, level, p.CeilingFt, 99900} {
		c, ok := p.CruiseAt(ft)
		if ok != (len(p.Entries) > 0) || !isAmount(c.Kt) || !isAmount(c.Burn) {
			t.Errorf("cruise at %d: %+v, %v", ft, c, ok)
		}
	}
}

// isAmount reports whether v is an amount, speed or burn from 0 to a
// million, beyond any aircraft's.
func isAmount(v float64) bool { return v >= 0 && v <= 1e6 }

// isLevel reports whether ft is a level from 0 to FL999.
func isLevel(ft int) bool { return ft >= 0 && ft <= 99900 }
