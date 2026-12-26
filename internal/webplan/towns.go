package webplan

import (
	"bytes"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	gazetteer "github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// geoNames are GeoNames' places of 500 people or more, of the file the app
// has beside its exe. The app also fetches the villages of a town's country,
// which the page doesn't.
type geoNames = gazetteer.Places

// gzipped is what a file of gzip starts with.
const gzipped = "\x1f\x8b"

// towns answers towns.
func (p *Planner) towns(_ None, data []byte) (Listing, error) {
	decode := gazetteer.DecodeUngzipped
	if bytes.HasPrefix(data, []byte(gzipped)) {
		decode = gazetteer.Decode
	}

	read, err := decode(data)
	if err != nil {
		return Listing{}, problem(ProblemDamaged, err.Error())
	}

	p.geoNames = read
	p.regroup()

	return p.listing(), nil
}

// townOf is the name of a town, as the app has it, "" for none and before
// any places are read.
func (p *Planner) townOf(point *flightplan.Point) string {
	town, _ := gazetteer.Town(point.Lat, point.Lon,
		gazetteer.Source{Places: p.geoNames, Keep: nil})

	return ident.Clean(town.Name)
}

// near is the place nearest to a point without a name, as far as the app looks
// for one that might be it, "" for none and before any places are read: of
// these points only an alternate has them read, see wantsTowns.
func (p *Planner) near(point *flightplan.Point) string {
	places := p.geoNames.Within(point.Lat, point.Lon, route.NearM, nil)
	if len(places) == 0 {
		return ""
	}

	return ident.Clean(places[0].Name)
}

// tells reports whether a route can be told by the point it goes over: by a
// code, an ident or a name, but not by a position.
func (n *pointName) tells() bool { return n.Coded && !isPosition(n.ID) }

// wantsTowns reports whether a route of an open file has a town, or an
// alternate, without a name that none was looked for yet, see Listing.Towns.
func (p *Planner) wantsTowns() bool {
	// Before the airfields are read, which the page has none of at first, most
	// alternates have none.
	named := p.places != nil && len(p.places.All) > 0

	return p.geoNames == nil && slices.ContainsFunc(p.files, func(f *opened) bool {
		return slices.ContainsFunc(f.Routes, func(r *planned) bool {
			if named && r.Head.Alternate.isNameless() {
				return true
			}

			return slices.ContainsFunc(r.Route.Points, func(point flightplan.Point) bool {
				// Another program's name gives way to it, see pointOf.
				return pointKind(&point) == PointTown && !p.byExport(&point, PointTown).Coded
			})
		})
	})
}
