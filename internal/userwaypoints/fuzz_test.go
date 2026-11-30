package userwaypoints_test

import (
	"bytes"
	"math"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// Parse never panics, and what it reads is on the globe, with a name for
// the avionics that is one line and an ident they take, or none.
func FuzzParse(f *testing.F) {
	f.Add([]byte(gpxOf(
		wpt("51.50472000", "12.10111000", "Test 1", ""),
		wpt("-33.9", "-151.2", "Kirche &amp; Turm", "KTN"),
		wpt("50", "12", "", "tst-1"),
	)))
	f.Add([]byte(`<gpx><wpt lat="1" lon="2"><name>A</name></wpt></gpx>`))
	f.Add([]byte{})

	f.Fuzz(func(t *testing.T, b []byte) {
		list, err := userwaypoints.Parse(bytes.NewReader(b))
		if err != nil {
			return
		}

		for _, w := range list {
			if !(math.Abs(w.Lat) <= 90) || !(math.Abs(w.Lon) <= 180) {
				t.Errorf("waypoint %+v", w)
			}

			name := userwaypoints.NameOf(&w)
			if name == (route.Name{}) {
				continue
			}

			if name.Name == "" || name.Name != ident.Clean(name.Name) || name.Code != "" ||
				name.From != route.FromSkyDemon || name.Ident != "" && !ident.Valid(name.Ident) {
				t.Errorf("waypoint %+v: name %+v", w, name)
			}
		}
	})
}
