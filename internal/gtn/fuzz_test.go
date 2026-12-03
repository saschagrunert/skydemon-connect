package gtn_test

import (
	"math"
	"regexp"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// gfpPoint is one GFP point: an airport's code or a fix's ident, if
// any, then degrees and minutes to a tenth.
var gfpPoint = regexp.MustCompile(`^F:(?:[A-Z0-9]+,)?[NS]\d{2}[0-5]\d{2}[EW]\d{3}[0-5]\d{2}$`)

// Every position on the globe is a GFP point, an aerodrome with the code
// of an airport there, and a point the sim's fix names with its ident if
// the plan takes it, whatever the fix's position.
func FuzzGFP(f *testing.F) {
	f.Add(51.423985, 12.236389, true, "", false, 0.0, 0.0)
	f.Add(-89.99999999, -179.99999999, false, "TESTA", true, -89.99999999, -179.99999999)
	f.Add(90.0, 180.0, true, "TESTA", true, 90.0, 180.0)
	f.Add(0.00008333, -0.00008334, false, "T,1:", true, 200.0, math.NaN())
	f.Add(0.00008333, -0.00008334, false, "TESTA", true, 200.0, math.NaN())
	f.Add(47.2, 11.3, false, "TS", true, 47.201, 11.299)

	f.Fuzz(func(t *testing.T, lat, lon float64, aerodrome bool, id string, sim bool,
		fixLat, fixLon float64,
	) {
		if !(math.Abs(lat) <= 90) || !(math.Abs(lon) <= 180) {
			return
		}

		// Whoever names it, the sim's fix goes.
		from := route.FromOpenAIP

		var fix *route.Fix
		if sim {
			fix = &route.Fix{Ident: id, Lat: fixLat, Lon: fixLon}
		}

		r := &route.Route{
			ID: "1", Name: "fuzz", LevelFt: 0, VFR: true,
			Points: []route.Point{{
				Lat: lat, Lon: lon, Aerodrome: aerodrome, Ident: id, NameFrom: from,
				Fix: fix,
			}},
		}

		plan, idents := gtn.GFP(r, []position.Airport{{Ident: "EDDP", Lat: lat, Lon: lon}})

		point, ok := strings.CutPrefix(plan, "FPN/RI:")
		byIdent := sim && !aerodrome && ident.Valid(id)

		if !ok || !gfpPoint.MatchString(point) || (len(idents) == 1) != aerodrome ||
			strings.HasPrefix(point, "F:"+id+",") != byIdent && !aerodrome {
			t.Errorf("%v, %v, aerodrome %v, %q from %q: %q, %v", lat, lon, aerodrome, id,
				from, plan, idents)
		}
	})
}
