package webplan

import (
	"cmp"
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// mapEdge is how much of the map is kept free around the routes at each
	// side, for the names of their ends.
	mapEdge = 0.14
	// leastMapNM is how high a map is at least, for a flight around a field.
	leastMapNM = 20
	// leastAspect and mostAspect are the shapes a map may have.
	leastAspect, mostAspect = 0.5, 10
	// mapNorth is as far to a pole as the map goes: that is endless there.
	mapNorth = 85
	// groundAcross and mostGroundDown are how many places of the ground a map
	// has across, and at most down.
	groundAcross, mostGroundDown = 120, 120
	// mostMapFiles is how many files of the ground a map has at most: none of
	// it for a flight across an ocean, which has to wait for too much.
	mostMapFiles = 6
	// groundStepFt is what the ground of the map is rounded to.
	groundStepFt = 10
	// mostOthers is how many other airfields a map has, and othersApart how far
	// they are from each other and the flight's, as a share of its height.
	mostOthers  = 24
	othersApart = 0.09
	// alikeDeg is how far the courses of two runways are apart, less than
	// which they are drawn as one.
	alikeDeg = 5
	// mapPlaces is what a place on the map is rounded to: a tenth of a px of a
	// wide one, looked at as closely as it goes.
	mapPlaces = 1e6
)

// frame is the part of the world a map shows, on Mercator's, where a leg is a
// straight line: its west and south in degrees, and what is across and up, all
// as mercator has them.
type frame struct{ West, South, Across, Up float64 }

// mercator is a latitude on Mercator's map, on which a degree there is as high
// as one of longitude is wide.
func mercator(lat float64) float64 {
	lat = min(max(lat, -mapNorth), mapNorth)

	return math.Asinh(math.Tan(lat/position.DegPerRad)) * position.DegPerRad
}

// latitude is mercator's other way around.
func latitude(y float64) float64 {
	return math.Atan(math.Sinh(y/position.DegPerRad)) * position.DegPerRad
}

// spot is where a position is on the frame, from its west and its north, as
// shares of its width and its height.
func (f *frame) spot(lat, lon float64) (float64, float64) {
	// The short way round, as seen from its middle.
	half := f.Across / 2 //nolint:mnd // its middle
	x := half + math.Remainder(lon-f.West-half, position.FullCircle)

	return onMap(x / f.Across), onMap(1 - (mercator(lat)-f.South)/f.Up)
}

// world is where the frame is on the map of the world.
func (f *frame) world() MapWorld {
	const half = position.FullCircle / 2

	return MapWorld{
		X:      (f.West + half) / position.FullCircle,
		Y:      (half - f.South - f.Up) / position.FullCircle,
		Across: f.Across / position.FullCircle,
		Down:   f.Up / position.FullCircle,
	}
}

func onMap(share float64) float64 { return math.Round(share*mapPlaces) / mapPlaces }

// frameOf is the frame around some ways that start at the same place, as wide by
// its height as aspect.
func frameOf(ways [][]flightplan.Point, aspect float64) *frame {
	aspect = min(max(aspect, leastAspect), mostAspect)

	first := &ways[0][0]
	west, east := first.Lon, first.Lon
	south, north := mercator(first.Lat), mercator(first.Lat)

	for _, way := range ways {
		lon := first.Lon

		for i := range way[1:] {
			// The short way round, as the leg goes.
			lon += math.Remainder(way[i+1].Lon-way[i].Lon, position.FullCircle)
			y := mercator(way[i+1].Lat)

			west, east = min(west, lon), max(east, lon)
			south, north = min(south, y), max(north, y)
		}
	}

	const middle, free = 2, 1 - 2*mapEdge

	x, y := (west+east)/middle, (south+north)/middle
	least := leastMapNM * position.MetersPerNM / position.LatDistanceM(0, 1) /
		math.Cos(latitude(y)/position.DegPerRad)
	up := max((north-south)/free, (east-west)/free/aspect, least)
	// No further than once around.
	up = min(up, position.FullCircle/aspect)
	across := up * aspect

	return &frame{West: x - across/middle, South: y - up/middle, Across: across, Up: up}
}

// times is the frame with the same middle, n times as wide and as high: no less
// than it is, and no further than once around.
func (f *frame) times(n float64) *frame {
	n = min(max(n, 1), max(position.FullCircle/f.Across, 1))

	const middle = 2

	return &frame{
		West: f.West - f.Across*(n-1)/middle, South: f.South - f.Up*(n-1)/middle,
		Across: f.Across * n, Up: f.Up * n,
	}
}

// mapOf answers map.
func (p *Planner) mapOf(arg MapArg) (RouteMap, error) {
	f, err := p.flightOf(arg.Flight)
	if err != nil {
		return RouteMap{}, err
	}

	ways := make([][]flightplan.Point, len(f.Routes))

	for i, r := range f.Routes {
		way := r.way()
		for k := range way {
			ways[i] = append(ways[i], way[k].Point)
		}

		if on := r.diversion(); on != nil {
			ways[i] = append(ways[i], *on.end())
		}
	}

	shown := frameOf(ways, arg.Aspect).times(arg.Times)
	fields := p.mapFields(f, shown)
	ground, files := p.mapGround(shown)
	// A degree of latitude there, of which one of longitude is a part.
	degreeNM := position.LatDistanceM(0, 1) / position.MetersPerNM
	north := latitude(shown.South + shown.Up/2)

	out := RouteMap{
		Files:  files,
		NM:     tenth(shown.Across * degreeNM * math.Cos(north/position.DegPerRad)),
		Routes: make([]MapRoute, len(f.Routes)),
		Fields: fields,
		Others: p.mapOthers(shown, fields),
		Ground: ground,
		World:  shown.world(),
	}
	for i, r := range f.Routes {
		out.Routes[i] = p.mapRoute(r, shown)
	}

	return out, nil
}

// mapRoute is a route on the map.
func (p *Planner) mapRoute(r *planned, shown *frame) MapRoute {
	names, way := p.pointsOf(r), r.way()
	along, _ := r.lengths()
	out := MapRoute{ID: r.Head.ID, Points: make([]MapPoint, len(way))}

	for i := range way {
		x, y := shown.spot(way[i].Lat, way[i].Lon)
		out.Points[i] = MapPoint{
			X: x, Y: y, NM: tenth(along[i]), ID: names[i].ID, Coded: names[i].Coded,
			Kind: names[i].Kind, Extra: way[i].Extra,
		}
	}

	return out
}

// mapFields are the airfields of a flight, each once: those it goes from and
// to, and the alternates of its routes.
func (p *Planner) mapFields(f *flight, shown *frame) []MapField {
	points := []*flightplan.Point{f.Routes[0].start(), f.Routes[0].end()}

	for _, r := range f.Routes {
		if way := r.diversion(); way != nil {
			points = append(points, way.end())
		}
	}

	out := []MapField{}

	for i, point := range points {
		if slices.ContainsFunc(points[:i], func(other *flightplan.Point) bool {
			return near(point, other)
		}) {
			continue
		}

		field := p.airfield(point)
		x, y := shown.spot(point.Lat, point.Lon)
		one := MapField{
			X: x, Y: y, ID: field.ID, Coded: field.Coded, Courses: coursesOf(field.Runways),
		}

		// A route as text may end at a waypoint.
		if !field.Coded {
			known := p.pointOf(point)
			one.ID, one.Coded = known.ID, known.Coded
		}

		out = append(out, one)
	}

	return out
}

// coursesOf are the true courses of an airfield's runways, below 180, those
// beside each other once.
func coursesOf(runways string) []int {
	const half = position.FullCircle / 2

	out := []int{}

	for _, end := range runwaysOf(runways) {
		if end.Course == nil {
			continue
		}

		course := whole(*end.Course) % half
		if !slices.ContainsFunc(out, func(other int) bool {
			return math.Abs(math.Remainder(float64(course-other), half)) < alikeDeg
		}) {
			out = append(out, course)
		}
	}

	return out
}

// otherField is an airfield on a map that isn't the flight's, with its longest
// runway.
type otherField struct {
	*place

	X, Y, LengthM float64
}

// mapOthers are the other airfields on the map, for where that is: of those too
// near to each other the one with reports, or the longer runway.
func (p *Planner) mapOthers(shown *frame, fields []MapField) []MapField {
	all := p.otherFields(shown)

	slices.SortStableFunc(all, func(a, b otherField) int {
		if a.Reports != b.Reports {
			if a.Reports {
				return -1
			}

			return 1
		}

		return cmp.Compare(b.LengthM, a.LengthM)
	})

	out := []MapField{}

	for i := range all {
		one := &all[i]
		isNear := func(field MapField) bool {
			return math.Hypot((field.X-one.X)*shown.Across/shown.Up, field.Y-one.Y) < othersApart
		}

		if slices.ContainsFunc(fields, isNear) || slices.ContainsFunc(out, isNear) {
			continue
		}

		out = append(out, MapField{
			X: one.X, Y: one.Y, ID: one.Code, Coded: one.Reports,
			Courses: coursesOf(one.Runways),
		})
		if len(out) == mostOthers {
			break
		}
	}

	return out
}

// otherFields are all airfields on the map, those of the flight, too, but no
// heliports.
func (p *Planner) otherFields(shown *frame) []otherField {
	if p.places == nil {
		return nil
	}

	var out []otherField

	const half = 2

	south, north := latitude(shown.South), latitude(shown.South+shown.Up)
	band := p.places.band((south+north)/half, position.LatDistanceM(south, north)/half)

	for i := range band {
		one := &band[i]
		if one.Kind != PointAerodrome || one.Small {
			continue
		}

		x, y := shown.spot(one.Lat, one.Lon)
		if min(x, y) < 0 || max(x, y) > 1 {
			continue
		}

		longest := 0.0
		for _, end := range runwaysOf(one.Runways) {
			longest = max(longest, end.LengthM)
		}

		out = append(out, otherField{place: one, X: x, Y: y, LengthM: longest})
	}

	return out
}

// mapGround is the ground of the map, or the files it lacks for that. Neither
// where it would be too many.
func (p *Planner) mapGround(shown *frame) (*MapGround, []string) {
	down := min(max(whole(groundAcross*shown.Up/shown.Across), 1), mostGroundDown)
	out := &MapGround{Across: groundAcross, Ft: make([]int, 0, groundAcross*down)}

	var lacks lackedTiles

	const middle = 0.5

	for row := range down {
		lat := latitude(shown.South + shown.Up*(1-(float64(row)+middle)/float64(down)))

		for col := range groundAcross {
			lon := shown.West + shown.Across*(float64(col)+middle)/groundAcross
			out.Ft = append(out.Ft, p.heightAt(lat, lon, lacks.add))
		}

		// No more of them is loaded, so the rest needs no look.
		if len(lacks) > mostMapFiles {
			return nil, []string{}
		}
	}

	if len(lacks) > 0 {
		return nil, lacks.files()
	}

	return out, []string{}
}

// heightAt is about how high the ground at a position is, in ft: between the
// middles of the four cells around it as they are, so that a map shows hills
// and coasts, and no squares. 0 is the sea.
func (p *Planner) heightAt(lat, lon float64, missing func(terrain.Corner)) int {
	const middle = 0.5

	row, upper := math.Modf((lat-terrain.SouthLat)*terrain.PerDegree - middle)
	// From a full circle further west, as a map may begin west of 180.
	col, right := math.Modf((lon-2*terrain.WestLon)*terrain.PerDegree - middle)
	land, height := 0.0, 0.0

	for _, cell := range []struct{ Row, Col, Share float64 }{
		{0, 0, (1 - upper) * (1 - right)},
		{0, 1, (1 - upper) * right},
		{1, 0, upper * (1 - right)},
		{1, 1, upper * right},
	} {
		ft := p.ground.Highest((row+cell.Row+middle)/terrain.PerDegree+terrain.SouthLat,
			(col+cell.Col+middle)/terrain.PerDegree+2*terrain.WestLon, 0, missing)
		if ft > 0 {
			land += cell.Share
			height += cell.Share * float64(ft)
		}
	}

	if land < middle {
		return 0
	}

	return max(whole(height/land/groundStepFt), 1) * groundStepFt
}
