package gtn_test

import (
	"math"
	"regexp"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// gfpPoint is one GFP point: an airport's code, if found, then degrees and
// minutes to a tenth.
var gfpPoint = regexp.MustCompile(`^F:(?:[A-Z0-9]+,)?[NS]\d{2}[0-5]\d{2}[EW]\d{3}[0-5]\d{2}$`)

// Every position on the globe is a GFP point, an aerodrome with the code
// of an airport there.
func FuzzGFP(f *testing.F) {
	f.Add(51.423985, 12.236389, true)
	f.Add(-89.99999999, -179.99999999, false)
	f.Add(90.0, 180.0, true)
	f.Add(0.00008333, -0.00008334, false)

	f.Fuzz(func(t *testing.T, lat, lon float64, aerodrome bool) {
		if !(math.Abs(lat) <= 90) || !(math.Abs(lon) <= 180) {
			return
		}

		r := &routeserver.Route{
			ID: "1", Name: "fuzz", LevelFt: 0, VFR: true,
			Points: []routeserver.Point{{Lat: lat, Lon: lon, Aerodrome: aerodrome}},
		}

		plan, idents := gtn.GFP(r, []position.Airport{{Ident: "EDDP", Lat: lat, Lon: lon}})

		point, ok := strings.CutPrefix(plan, "FPN/RI:")
		if !ok || !gfpPoint.MatchString(point) || (len(idents) == 1) != aerodrome {
			t.Errorf("%v, %v, aerodrome %v: %q, %v", lat, lon, aerodrome, plan, idents)
		}
	})
}
