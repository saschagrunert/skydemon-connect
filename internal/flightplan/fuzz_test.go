package flightplan_test

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// Parse never panics, and what it reads is in range: positions on the
// globe, levels and the aircraft's numbers neither negative nor beyond
// any aircraft's. The input is also the aircraft a route refers to.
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
		r, err := flightplan.ParseWithAircraft(bytes.NewReader(b),
			fstest.MapFS{"Any.aircraft": {Data: b}})
		if err == nil {
			checkRoute(t, &r)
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
		if !(l.Amount >= 0) || math.IsInf(l.Amount, 0) {
			t.Errorf("load %+v", l)
		}
	}

	p := r.Performance
	if p == nil {
		return
	}

	if !isLevel(p.CeilingFt) {
		t.Errorf("ceiling %d", p.CeilingFt)
	}

	for _, e := range p.Entries {
		if !isLevel(e.LevelFt) {
			t.Errorf("entry %+v", e)
		}
	}
}

// isLevel reports whether ft is a level from 0 to FL999.
func isLevel(ft int) bool { return ft >= 0 && ft <= 99900 }
