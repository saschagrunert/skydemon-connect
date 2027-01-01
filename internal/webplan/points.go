package webplan

import (
	"cmp"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// pointName is what to call a point of a route, see PlanPoint.
type pointName struct {
	ID    string
	Coded bool
	Kind  PointKind
	Name  string
}

// What a point without a code or an ident is called at a route's ends.
const (
	startID = "Start"
	endID   = "End"
)

// pointsOf are the names of the points of r's way: those a SimBrief plan has
// itself, else as pointOf has them, its ends as the flight has them, see
// airfield. They are made once, as regroup makes r anew whenever they may be
// others.
func (p *Planner) pointsOf(r *planned) []pointName {
	if r.names != nil {
		return r.names
	}

	points := r.way()
	last := len(points) - 1
	r.names = make([]pointName, len(points))

	for i := range points {
		one, point := &r.names[i], &points[i].Point

		if id := points[i].Ident; id != "" {
			*one = p.byPlace(point, pointKind(point))
			if one.ID != id && !isPlace(one.Kind) {
				// A reporting point beside a fix, which is another one.
				one.Name = ""
			}

			one.ID, one.Coded = id, true

			continue
		}

		*one = p.pointOf(point)

		if end := p.airfield(point); end.Coded && (i == 0 || i == last) {
			one.ID, one.Coded, one.Name = end.ID, true, end.Name
		}

		one.ID = cmp.Or(one.ID, uncodedID(i, last))
	}

	return r.names
}

// uncodedID is what to call the i-th point without a code or an ident, of
// those up to the last.
func uncodedID(i, last int) string {
	switch i {
	case 0:
		return startID
	case last:
		return endID
	}

	return strconv.Itoa(i)
}

// pointOf is the name of a point of SkyDemon's, its ID "" for none: the first
// there is, of the files SkyDemon exports, as they are what the pilot sees
// there, then of the pilot's own waypoints, of the SimBrief plans opened here,
// of the places read, of the towns, and of another program's GPX, which may just
// number the points. A list of today's fixes would go before the places, were
// there one to have.
func (p *Planner) pointOf(point *flightplan.Point) pointName {
	kind := pointKind(point)

	for _, by := range []func(*flightplan.Point, PointKind) pointName{
		p.byExport, p.byOwn, p.byPlan, p.byPlace, p.byTown, p.byOther,
	} {
		if out := by(point, kind); out.ID != "" {
			return out
		}
	}

	return unnamed(kind)
}

// unnamed is a point of the kind without a name.
func unnamed(kind PointKind) pointName {
	return pointName{ID: "", Coded: false, Kind: kind, Name: ""}
}

// kindOf is the kind of the point one is a name of: as its file tells it, else
// of the place there that has its ident, "" for neither.
func (p *Planner) kindOf(one *NamedPoint) PointKind {
	if one.Kind != "" || one.Ident == "" {
		return one.Kind
	}

	var out PointKind

	for _, kind := range []PointKind{PointAerodrome, PointRadioAid} {
		known := p.places.at(one.Lat, one.Lon, kind)
		if known == nil || known.Code != one.Ident {
			continue
		}

		if out != "" {
			// It is the ident of both.
			return ""
		}

		out = kind
	}

	return out
}

// fits reports whether one may be the name of a point of the kind, and not of
// another point beside it: an airfield may well have a radio aid or a reporting
// point within samePointM.
func (p *Planner) fits(one *NamedPoint, kind PointKind) bool {
	its := p.kindOf(one)
	if its == PointUserWaypoint {
		// Another program's waypoint may be anything that isn't on the route.
		return kind == its
	}

	switch kind {
	case PointAerodrome, PointRadioAid:
		return its == "" || its == kind
	case PointTown, PointUserWaypoint:
		return !isPlace(its)
	case PointReportingPoint, PointWaypoint:
	}

	// SkyDemon has a point of a route made elsewhere as Unknown, be it a radio
	// aid.
	return its != PointAerodrome
}

// exported is what a file SkyDemon exported has for a point of the kind, nil
// for nothing. An ident alone is nothing for a town and one of the pilot's own
// waypoints, for which it may be made up. An airfield or a radio aid that the
// places read have otherwise is as the file has it where that is at the point
// itself: farther from it, it may be another one beside it.
func (p *Planner) exported(point *flightplan.Point, kind PointKind) *NamedPoint {
	known := p.placeAt(point, kind)

	one := p.known.at(point.Lat, point.Lon, func(one *NamedPoint) bool {
		return one.From.whose() == NameGPX && p.fits(one, kind) &&
			(known == nil || known.Code == one.Ident || one.isAt(point))
	})

	switch {
	case one == nil, one.nameless(), one.Name == "" && point.IsOwn(),
		// The code of the same one says more than its name.
		one.Ident == "" && known != nil && known.isAt(point):
		return nil
	}

	return one
}

// placeAt is the airfield or the radio aid the places read have for a point of
// the kind, nil for none, and for any other kind.
func (p *Planner) placeAt(point *flightplan.Point, kind PointKind) *place {
	if !isPlace(kind) {
		return nil
	}

	return p.places.at(point.Lat, point.Lon, kind)
}

// isAt reports whether p is at the point itself, which the .gfp is too coarse
// to tell.
func (p *NamedPoint) isAt(point *flightplan.Point) bool {
	return p.From != NameGFP && metresTo(p, point.Lat, point.Lon) <= atPointM
}

// isAt reports whether a is what the point is of. The places read may well have
// an airfield a hundred metres from where SkyDemon has it.
func (a *place) isAt(point *flightplan.Point) bool {
	return position.DistanceM(a.Lat, a.Lon, point.Lat, point.Lon) <= samePointM
}

// isPlace reports whether points of the kind have a code, and a name in full
// beside it.
func isPlace(kind PointKind) bool { return kind == PointAerodrome || kind == PointRadioAid }

// byExport names a point as a file SkyDemon exported has it.
func (p *Planner) byExport(point *flightplan.Point, kind PointKind) pointName {
	return p.called(point, kind, p.exported(point, kind))
}

// byOther names a point as another program's GPX has it.
func (p *Planner) byOther(point *flightplan.Point, kind PointKind) pointName {
	return p.called(point, kind, p.other(point, kind))
}

// other is what another program's GPX has for a point of the kind, nil for
// nothing.
func (p *Planner) other(point *flightplan.Point, kind PointKind) *NamedPoint {
	return p.known.at(point.Lat, point.Lon, func(one *NamedPoint) bool {
		return one.From == NameOther && p.fits(one, kind)
	})
}

// called is a point by one, nil for nothing: by its name in full, which for an
// airfield or a radio aid stands beside its code, else by its ident. SkyDemon's
// name of a reporting point is its code, e.g. E, beside which the places read have
// more.
func (p *Planner) called(point *flightplan.Point, kind PointKind, one *NamedPoint) pointName {
	switch {
	case one == nil:
		return unnamed(kind)
	case one.Name == "", isPlace(kind) && one.Name == one.Ident:
		return p.byIdent(point, kind, one)
	case isPlace(kind) && one.Ident != "":
		return pointName{ID: one.Ident, Coded: true, Kind: kind, Name: one.Name}
	}

	out := pointName{ID: one.Name, Coded: true, Kind: kind, Name: ""}
	if known := p.namedPlace(point, kind); known != nil && known.Kind == kind &&
		known.Code == one.Name {
		out.Name = known.inFull()
	}

	return out
}

// nameless reports whether SkyDemon's .gpx has a point without a name that can
// be told, so that there is none to get of it.
func (p *Planner) nameless(point *flightplan.Point) bool {
	return p.known.at(point.Lat, point.Lon, func(one *NamedPoint) bool {
		return one.From == NameGPX && p.fits(one, pointKind(point))
	}) != nil
}

// byOwn names one of the pilot's user waypoints as he did, by the rules of the
// app.
func (p *Planner) byOwn(point *flightplan.Point, kind PointKind) pointName {
	name := userwaypoints.Name(p.known.Own, point).Name

	return pointName{ID: name, Coded: name != "", Kind: kind, Name: ""}
}

// byPlan names a point by the ident a SimBrief plan opened before has for it.
func (p *Planner) byPlan(point *flightplan.Point, kind PointKind) pointName {
	return p.called(point, kind, p.fromPlan(point, kind))
}

// fromPlan is what a SimBrief plan has for a point of the kind, nil for nothing,
// as for a town and the pilot's own waypoint: a fix there is another point.
func (p *Planner) fromPlan(point *flightplan.Point, kind PointKind) *NamedPoint {
	if point.IsOwn() {
		return nil
	}

	return p.known.at(point.Lat, point.Lon, func(one *NamedPoint) bool {
		return one.From == NameSimBrief && p.fits(one, kind)
	})
}

// byIdent is a point of one's ident, with the name the places read have for that
// there. SkyDemon has a fix for IFR as a reporting point once the pilot put the
// route's point on it, and as Unknown where the app's import wrote it: it is a
// waypoint either way. One for VFR may have five letters, too, which the .fpl
// tells.
func (p *Planner) byIdent(point *flightplan.Point, kind PointKind, one *NamedPoint) pointName {
	id := one.Ident

	out := pointName{ID: id, Coded: true, Kind: kind, Name: ""}
	if isFix(id) && !isPlace(kind) && one.Kind != PointReportingPoint {
		out.Kind = PointWaypoint
	}

	for _, as := range []PointKind{out.Kind, PointRadioAid} {
		if known := p.places.at(point.Lat, point.Lon, as); known != nil && known.Code == id {
			out.Kind, out.Name = as, known.inFull()

			break
		}
	}

	return out
}

// byPlace names a point by the places read.
func (p *Planner) byPlace(point *flightplan.Point, kind PointKind) pointName {
	known := p.namedPlace(point, kind)
	if known == nil || known.Code == "" {
		return unnamed(kind)
	}

	return pointName{ID: known.Code, Coded: true, Kind: known.Kind, Name: known.inFull()}
}

// namedPlace is the place read that a point of the kind is, nil for none. A
// reporting point that SkyDemon has as Unknown, as in a route made elsewhere, is
// a waypoint else, and has to be at the point itself: another waypoint may be
// beside one. And it has a waypoint of instrument flight as a reporting point,
// see byIdent.
func (p *Planner) namedPlace(point *flightplan.Point, kind PointKind) *place {
	known := p.places.at(point.Lat, point.Lon, kind)

	switch {
	case known != nil:
		return known
	case kind == PointWaypoint:
		known = p.places.at(point.Lat, point.Lon, PointReportingPoint)
	case kind == PointReportingPoint:
		known = p.places.at(point.Lat, point.Lon, PointWaypoint)
	}

	if known == nil ||
		position.DistanceM(point.Lat, point.Lon, known.Lat, known.Lon) > fixWithinM {
		return nil
	}

	return known
}

// byTown names a town by GeoNames.
func (p *Planner) byTown(point *flightplan.Point, kind PointKind) pointName {
	out := unnamed(kind)

	if kind == PointTown {
		out.ID = p.townOf(point)
		out.Coded = out.ID != ""
	}

	return out
}

// fixAt is the ident SimBrief knows a point of SkyDemon's by, "" for none, and
// for a town and the pilot's own waypoint: that of a fix for IFR of SkyDemon's
// own files, or what a SimBrief plan had there, but not where SkyDemon's file
// has something else, unless the plan has a reporting point's number, which
// SkyDemon's files don't. Without either it is that of the places read.
func (p *Planner) fixAt(point *flightplan.Point) string {
	kind := pointKind(point)
	if point.IsOwn() || kind == PointAerodrome {
		return ""
	}

	exported := p.exported(point, kind)
	if exported != nil && exported.Fix {
		return exported.Ident
	}

	said := p.fromPlan(point, kind)

	switch {
	case said == nil:
		return p.fixRead(point, kind, exported)
	case ident.VFR(said.Ident):
		return said.Ident
	case !said.Fix, exported != nil && exported.Ident != said.Ident:
		return ""
	}

	return said.Ident
}

// fixRead is the ident of the waypoint of instrument flight that a point of the
// kind is by the places read, "" for none, and where SkyDemon's file has a name
// for it.
func (p *Planner) fixRead(point *flightplan.Point, kind PointKind, exported *NamedPoint) string {
	known := p.namedPlace(point, kind)
	if known == nil || !known.Fix || exported != nil {
		return ""
	}

	return known.Code
}

// pointKind is what SkyDemon has a point as. One of a type not known is a
// waypoint.
func pointKind(point *flightplan.Point) PointKind {
	switch {
	case point.Aerodrome:
		return PointAerodrome
	case point.Is(route.TypeRadioAid):
		return PointRadioAid
	case point.Is(route.TypeReporting):
		return PointReportingPoint
	case point.Is(route.TypeTown):
		return PointTown
	case point.Is(route.TypeUserWaypoint):
		return PointUserWaypoint
	}

	return PointWaypoint
}

// trackOf is a track as it is shown, from 1 to 360.
func trackOf(track float64) int {
	if deg := whole(track); deg > 0 && deg <= position.FullCircle {
		return deg
	}

	return position.FullCircle
}
