package simbrief

import (
	"fmt"
	"math"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// WayPoint is a point of a plan's whole way, see Plan.Way.
type WayPoint struct {
	Point

	// Leg is the one of the plan's Points, by its index, that the leg to this
	// one leads to, or is a part of the way to: this point itself, where Left
	// isn't set.
	Leg int
	// Procedure is SID or STAR for a leg on the way of one, "" for others, and
	// Left is whether Points leave this one out.
	Procedure string
	Left      bool
}

// SID and STAR are the procedures, as Procedures.Names has them.
const (
	SID  = "SID"
	STAR = "STAR"
)

// Way is p's way with the points of the SID and the STAR that its Points leave
// out, and the names of those procedures that aren't in it, as p doesn't tell
// their points, or not so that they join its own.
func (p *Plan) Way() ([]WayPoint, []string) {
	way := make([]WayPoint, 0, len(p.Points)+len(p.SIDFixes)+len(p.STARFixes))
	without := []string{}

	for i, pt := range p.Points {
		next := WayPoint{Point: pt, Leg: i}
		name, left, joins := p.procedureTo(i)

		if joins {
			next.Procedure = name
		} else if name != "" {
			without = append(without, name)
		}

		way = appendWay(way, next, left)
	}

	// A direct one has no point that either would join.
	if len(p.Points) <= directPoints {
		without = p.Procedures.Names()
	}

	return way, without
}

// directPoints are those of a way without any between its airfields.
const directPoints = 2

// procedureTo is the procedure p goes to its point i by, "" for none, with the
// points of it that are left out before, and whether it is known that it joins
// p's own: its last one does, of a SID, and its first one, of a STAR.
func (p *Plan) procedureTo(i int) (string, []Point, bool) {
	last := len(p.Points) - 1

	switch {
	case len(p.Points) <= directPoints:
		return "", nil, false
	case i == 1 && p.Procedures.SID != "":
		if n := len(p.SIDFixes); n > 0 && samePosition(p.SIDFixes[n-1], p.Points[1]) {
			return SID, p.SIDFixes[:n-1], true
		}

		return SID, nil, false
	case i == last && p.Procedures.STAR != "":
		if len(p.STARFixes) > 0 && samePosition(p.STARFixes[0], p.Points[last-1]) {
			return STAR, p.STARFixes[1:], true
		}

		return STAR, nil, false
	}

	return "", nil, false
}

// appendWay appends next to way, after the points of its procedure left out
// before it: none that is where the one just before or after is, as SkyDemon's
// file has such ones once.
func appendWay(way []WayPoint, next WayPoint, left []Point) []WayPoint {
	if n := len(left); n > 0 && samePosition(left[n-1], next.Point) {
		left = left[:n-1]
	}

	for _, pt := range left {
		if !samePosition(way[len(way)-1].Point, pt) {
			way = append(way, WayPoint{
				Point: pt, Leg: next.Leg, Procedure: next.Procedure, Left: true,
			})
		}
	}

	return append(way, next)
}

// A plan's own way is told where it is so many NM longer than the route: at
// least clearly, as SimBrief rounds, and at most as far as a SID and a STAR
// go, else the plan's figure makes no sense.
const (
	leastLongerNM = 5
	mostLongerNM  = 250
)

// WholeNM is how long p's Way is, and that by its Points alone, in NM.
func (p *Plan) WholeNM() (float64, float64) {
	var (
		whole, route float64
		last         *Point
	)

	way, _ := p.Way()

	for i := range way {
		if i > 0 {
			whole += milesTo(&way[i-1].Point, &way[i].Point)
		}

		if way[i].Left {
			continue
		}

		if last != nil {
			route += milesTo(last, &way[i].Point)
		}

		last = &way[i].Point
	}

	return whole, route
}

// milesTo is how far it is from one point to another, in NM.
func milesTo(from, to *Point) float64 {
	m, _ := position.RhumbLine(from.Lat, from.Lon, to.Lat, to.Lon)

	return m / position.MetersPerNM
}

// Longer is SimBrief's own way of p in NM, and that of p's points, which
// leave out the fixes of the SID and the STAR, where it is clearly longer by
// these, else 0 and 0: SkyDemon and the planner count the shorter one.
func (p *Plan) Longer() (int, int) {
	if len(p.Procedures.Names()) == 0 || len(p.Points) == 0 {
		return 0, 0
	}

	_, route := p.WholeNM()

	longer := p.WayNM - route
	if longer < leastLongerNM || longer > mostLongerNM {
		return 0, 0
	}

	return int(math.Round(p.WayNM)), int(math.Round(route))
}

// WayText is what to tell of Longer behind the procedures, "" for nothing.
func (p *Plan) WayText() string {
	way, route := p.Longer()
	if way == 0 {
		return ""
	}

	return fmt.Sprintf("SimBrief plans %d NM with the %s, the route has %d NM.", way,
		strings.Join(p.Procedures.Names(), " and "), route)
}
