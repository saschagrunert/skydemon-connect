package webplan

import (
	"fmt"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// The way of a route as it is counted and shown. It goes by the route's
// points, and, of a SimBrief plan, by those of its SID and STAR, too. These are
// in no file made of it, as the avionics add them: all that is handed over is
// of planned.Route alone.

// wayPoint is a point of a route's way.
type wayPoint struct {
	flightplan.Point

	// Leg is the route's point, by its index, that the leg to this one leads
	// to, or is a part of the way to: so it is at the altitude of that.
	Leg int
	// Procedure is simbrief.SID or STAR for a leg on the way of one, "" for others.
	Procedure string
	// Extra is whether the route itself hasn't got the point, whose ident the
	// plan has as Ident.
	Extra bool
	Ident string
}

// way are the points r is flown by, and waypoints makes them.
func (r *planned) way() []wayPoint {
	if r.Way == nil {
		r.Way = r.waypoints()
	}

	return r.Way
}

func (r *planned) waypoints() []wayPoint {
	points := r.Route.Points

	if r.File != nil && r.File.SimBrief != nil && len(r.File.SimBrief.Points) == len(points) {
		way, _ := r.File.SimBrief.Way()

		return withProcedures(points, way)
	}

	out := make([]wayPoint, len(points))
	for i := range points {
		out[i] = wayPoint{Point: points[i], Leg: i, Procedure: "", Extra: false, Ident: ""}
	}

	return out
}

// withProcedures are the points of a route of a SimBrief plan with those way,
// the plan's, has between them. What changes at the start of a leg changes at
// that of its first part.
func withProcedures(points []flightplan.Point, way []simbrief.WayPoint) []wayPoint {
	out := make([]wayPoint, len(way))

	for i := range way {
		one := &way[i]
		out[i] = wayPoint{
			Point: points[one.Leg], Leg: one.Leg, Procedure: one.Procedure, Extra: one.Left,
			Ident: one.Ident,
		}

		if one.Left {
			out[i].Point = flightplan.Point{
				Lat: one.Lat, Lon: one.Lon, Type: one.Type, LevelAtEnd: points[one.Leg].LevelAtEnd,
			}
		}

		if i > 0 && way[i-1].Leg == one.Leg {
			out[i].LevelAtEnd = false
		}
	}

	return out
}

// lengths are how far each point of r's way is from its start, in NM, and the
// tracks of the legs to them, 0 for the start, which has none.
func (r *planned) lengths() ([]float64, []float64) {
	points := r.way()
	along, tracks := make([]float64, len(points)), make([]float64, len(points))

	for i := range points[1:] {
		from, to := &points[i], &points[i+1]
		m, track := position.RhumbLine(from.Lat, from.Lon, to.Lat, to.Lon)
		along[i+1], tracks[i+1] = along[i]+m/position.MetersPerNM, track
	}

	return along, tracks
}

// legs are the legs of r's way to fly at levels, one for each of them, see
// eachLeg.
func (r *planned) legs(levels []int) []leg {
	along, _ := r.lengths()
	out := make([]leg, len(levels))

	way := r.way()

	for i := range levels {
		out[i] = leg{
			NM:        along[i+1] - along[i],
			LevelFt:   levels[i],
			FromStart: way[i+1].LevelAtEnd,
		}
	}

	return out
}

// eachLeg is what the legs of a route have, e.g. their altitudes, for each leg
// of its way.
func eachLeg[T any](way []wayPoint, ofLegs []T) []T {
	out := make([]T, 0, len(way))
	for i := range way[1:] {
		out = append(out, ofLegs[way[i+1].Leg-1])
	}

	return out
}

// withoutProcedures are SimBrief's SID and STAR of r that aren't in its way, see
// simbrief.Plan.Way: none for a route of SkyDemon's, of which nobody knows.
func (r *planned) withoutProcedures() []string {
	if r.File.SimBrief == nil {
		return []string{}
	}

	_, without := r.File.SimBrief.Way()

	return without
}

// planProcedures are the SID and the STAR of way, for the lines above their
// points.
func (r *planned) planProcedures(way []wayPoint) []PlanProcedure {
	out := []PlanProcedure{}

	for i := range way {
		one := &way[i]
		if one.Procedure == "" || slices.ContainsFunc(out, func(p PlanProcedure) bool {
			return p.Kind == one.Procedure
		}) {
			continue
		}

		planned := &r.File.SimBrief.Procedures

		next := PlanProcedure{
			Kind: one.Procedure, Name: planned.SID, Ends: "", Runway: planned.Runway,
		}
		if planned.SIDTo != "" {
			next.Ends = "to " + planned.SIDTo
		}

		if one.Procedure == simbrief.STAR {
			next.Name, next.Ends, next.Runway = planned.STAR, "", planned.ArrivalRunway
			if planned.Via != "" {
				next.Ends = "via " + planned.Via
			}
		}

		out = append(out, next)
	}

	return out
}

// procedureNotes tell which SID and STAR a SimBrief plan has, for the avionics,
// and whether the page counts their way, which SkyDemon's route lacks. Of those
// counted the table of legs tells the rest.
func procedureNotes(p *simbrief.Plan) []told {
	names := p.Procedures.Names()
	if len(names) == 0 {
		return nil
	}

	_, without := p.Way()

	if len(without) > 0 {
		text := "SimBrief's " + p.Procedures.String()

		switch {
		case len(without) < len(names):
			text += fmt.Sprintf(": the way of the %s isn't counted here, as the plan doesn't"+
				" tell its points. Load both in the avionics.", without[0])
		case len(names) > 1:
			text += " aren't counted here, as the plan doesn't tell their points. Load them in" +
				" the avionics."
		default:
			text += " isn't counted here, as the plan doesn't tell its points. Load it in the" +
				" avionics."
		}

		return noted("", NoteProcedures, text, false)
	}

	proc := &p.Procedures

	named := []string{}
	if proc.SID != "" {
		named = append(named, "SID "+proc.SID)
	}

	if proc.STAR != "" {
		named = append(named, "STAR "+proc.STAR)
	}

	counted, them := "is", "it"
	if len(named) > 1 {
		counted, them = "are", "them"
	}

	text := fmt.Sprintf("SimBrief's %s %s counted here. Load %s in the avionics",
		strings.Join(named, " and "), counted, them)

	if way, route := p.WholeNM(); whole(way) > whole(route) {
		text += fmt.Sprintf(": SkyDemon's route is without %s, so %d NM shorter", them,
			whole(way)-whole(route))
	}

	return noted("", NoteProcedures, text+".", false)
}
