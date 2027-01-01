package webplan

import (
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	// mostNotamPoints is how many points a way to ask for NOTAMs along has at
	// most: NOTAMbriefing.com takes no more.
	mostNotamPoints = 25
	// notamPlaces is what the positions of these are rounded to, in parts of a
	// degree: some 10 m.
	notamPlaces = 1e4
)

// notamWay answers notamWay.
func (p *Planner) notamWay(arg GroundArg) (NotamWay, error) {
	f, err := p.flightOf(arg.Flight)
	if err != nil {
		return NotamWay{}, err
	}

	r := f.pick(arg.Picks).Route
	points := []NotamPoint{}

	way := r.way()
	for i := range way {
		next := notamPoint(&way[i].Point)
		// A leg without a length says nothing of where the flight goes.
		if len(points) == 0 || points[len(points)-1] != next {
			points = append(points, next)
		}
	}

	out := NotamWay{Ways: waysOf(points), Alternate: nil}

	if on := r.diversion(); on != nil {
		at := notamPoint(on.end())
		out.Alternate = &at
	}

	return out, nil
}

// waysOf are points in parts that can each be asked for, each from where the
// one before ends, so that none of the legs is left out. A flight that stays at
// one place has one way of a single point.
func waysOf(points []NotamPoint) [][]NotamPoint {
	out := [][]NotamPoint{}

	for len(points) > mostNotamPoints {
		out = append(out, points[:mostNotamPoints])
		points = points[mostNotamPoints-1:]
	}

	return append(out, points)
}

func notamPoint(at *flightplan.Point) NotamPoint {
	return NotamPoint{Lat: notamPlace(at.Lat), Lon: notamPlace(at.Lon)}
}

func notamPlace(deg float64) float64 { return math.Round(deg*notamPlaces) / notamPlaces }
