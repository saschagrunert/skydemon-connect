package simbrief

import (
	"fmt"
	"math"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// A plan's own way is told where it is so many NM longer than the route: at
// least clearly, as SimBrief rounds, and at most as far as a SID and a STAR
// go, else the plan's figure makes no sense.
const (
	leastLongerNM = 5
	mostLongerNM  = 250
)

// Longer is SimBrief's own way of p in NM, and that of p's points, which
// leave out the fixes of the SID and the STAR, where it is clearly longer by
// these, else 0 and 0: SkyDemon and the planner count the shorter one.
func (p *Plan) Longer() (int, int) {
	if len(p.Procedures.Names()) == 0 || len(p.Points) == 0 {
		return 0, 0
	}

	route := 0.0

	for i, to := range p.Points[1:] {
		from := &p.Points[i]
		m, _ := position.RhumbLine(from.Lat, from.Lon, to.Lat, to.Lon)
		route += m / position.MetersPerNM
	}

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
