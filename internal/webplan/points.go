package webplan

import (
	"cmp"
	"strconv"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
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

// pointsOf are the names of r's points. A SimBrief plan has idents, the
// places read name the others: its ends as the flight has them, see
// airfield.
func (p *Planner) pointsOf(r *planned) []pointName {
	points := r.Route.Points
	last := len(points) - 1
	out := make([]pointName, len(points))

	for i := range points {
		out[i] = p.pointOf(&points[i])

		if end := p.airfield(&points[i]); end.Coded && (i == 0 || i == last) {
			out[i].ID, out[i].Coded, out[i].Name = end.ID, true, end.Name
		}

		if plan := r.File.SimBrief; plan != nil && i < len(plan.Points) &&
			plan.Points[i].Ident != "" {
			out[i].ID, out[i].Coded = plan.Points[i].Ident, true
		}

		out[i].ID = cmp.Or(out[i].ID, uncodedID(i, last))
	}

	return out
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

// pointOf is the name of a point by the places read, its ID "" for none.
func (p *Planner) pointOf(point *flightplan.Point) pointName {
	out := pointName{ID: "", Coded: false, Kind: pointKind(point), Name: ""}

	known := p.places.at(point.Lat, point.Lon, out.Kind)
	if known != nil && known.Code != "" {
		out.ID, out.Coded, out.Name = known.Code, true, known.Name
	}

	if out.Kind == PointTown {
		out.ID = p.townOf(point)
		out.Coded = out.ID != ""
	}

	return out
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

// lengths are how far each point of r is from its start, in NM, and the
// tracks of the legs to them, 0 for the start, which has none.
func (r *planned) lengths() ([]float64, []float64) {
	points := r.Route.Points
	along, tracks := make([]float64, len(points)), make([]float64, len(points))

	for i := range points[1:] {
		from, to := &points[i], &points[i+1]
		m, track := position.RhumbLine(from.Lat, from.Lon, to.Lat, to.Lon)
		along[i+1], tracks[i+1] = along[i]+m/position.MetersPerNM, track
	}

	return along, tracks
}

// legs are the legs of r to fly at levels, see legLevels.
func (r *planned) legs(levels []int) []leg {
	along, _ := r.lengths()
	out := make([]leg, len(levels))

	for i := range out {
		out[i] = leg{
			NM:        along[i+1] - along[i],
			LevelFt:   levels[i],
			FromStart: r.Route.Points[i+1].LevelAtEnd,
		}
	}

	return out
}

// trackOf is a track as it is shown, from 1 to 360.
func trackOf(track float64) int {
	if deg := whole(track); deg > 0 && deg <= position.FullCircle {
		return deg
	}

	return position.FullCircle
}
