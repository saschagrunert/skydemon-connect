package webplan

import (
	"cmp"
	"math"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The weather on the way: the METARs of airports near it, against the same
// minima as those of the airfields, see sky.go. The way is cut into stretches,
// and each has the METAR of the airport nearest to it that has one. Near the
// flight's own airfields their own weather is shown, so none is here.

const (
	// wayWithinM is how far from the way an airport may be.
	wayWithinM float64 = 20 * position.MetersPerNM
	// stretchNM is how long a stretch is at least, and mostStretches how many
	// there are: a longer way has longer ones.
	stretchNM     = 30
	mostStretches = 10
	// triedOnWay is how many airports are tried for a stretch.
	triedOnWay = 2
	// againNM is how far on the way goes at least before it passes an airport
	// once more, as on the way back.
	againNM = 40
)

// besides is an airport near the way.
type besides struct {
	station

	Lat, Lon float64
	// NM is where the way is the nearest to it, from its start, and Passed when
	// the flight is there.
	NM     float64
	Passed time.Time
}

// onWay is the weather on the way of s, and all there is to ask for, behind what
// r has for the airfields. It is nil in still air, where nobody knows when the
// flight is where, and where there is no airport that it passes soon enough.
func (p *Planner) onWay(s *sums, r *reporter, minima *PlanMinima) (*WayWeather, []ReportAsk) {
	flown := cmp.Or(s.Flown, s.Still)
	if p.places == nil || r.off == nil || flown == nil || s.NM[len(s.NM)-1] > mostGroundNM {
		return nil, r.Asks
	}

	var out *WayWeather

	for _, stretch := range stretchesOf(p.besidesOf(s, flown, r), s.NM[len(s.NM)-1]) {
		// Only now, so that it has the same airports whatever the time is.
		stretch = slices.DeleteFunc(stretch, func(one besides) bool {
			return !r.isSoon(one.Passed, one.Passed)
		})
		if len(stretch) == 0 {
			continue
		}

		if out == nil {
			out = &WayWeather{Reports: []WayReport{}}
		}

		if one := r.onStretch(stretch, minima); one != nil && !out.has(one.METAR.Station) {
			out.Reports = append(out.Reports, *one)
		}
	}

	return out, r.Asks
}

// has reports whether a station is there already, which the flight passes again
// later.
func (w *WayWeather) has(station string) bool {
	return slices.ContainsFunc(w.Reports, func(one WayReport) bool {
		return one.METAR.Station == station
	})
}

// stretchesOf are the airports to try for each stretch of a way of so many NM,
// the nearest to it first, without those that have none.
func stretchesOf(all []besides, wayNM float64) [][]besides {
	out := make([][]besides, mostStretches)
	long := max(stretchNM, wayNM/mostStretches)

	slices.SortStableFunc(all, func(a, b besides) int { return cmp.Compare(a.AwayM, b.AwayM) })

	for i := range all {
		if at := &out[min(int(all[i].NM/long), mostStretches-1)]; len(*at) < triedOnWay {
			*at = append(*at, all[i])
		}
	}

	return slices.DeleteFunc(out, func(one []besides) bool { return len(one) == 0 })
}

// onStretch is the METAR of the first of some airports that has one, nil
// without, or until it is known.
func (r *reporter) onStretch(all []besides, minima *PlanMinima) *WayReport {
	stations := make([]station, len(all))
	for i := range all {
		stations[i] = all[i].station
	}

	from := len(r.Asks)
	shown := r.first(KindMETAR, stations, r.isNew)

	for i := range r.Asks[from:] {
		r.Asks[from+i].For = ForWay
	}

	if shown == nil {
		return nil
	}

	shown.Counts = true
	one := &all[slices.Index(stations, shown.Of)]
	skies := skies{MinimumFt: minima.CeilingFt}
	// Against its own elevation, as nobody lands at one near it.
	skies.take(shown, shown.METAR.Says, &Airfield{ElevationFt: one.ElevationFt}, true)

	world := (&frame{West: one.Lon, South: mercator(one.Lat)}).world()

	return &WayReport{
		X: onWorld(world.X), Y: onWorld(world.Y), NM: whole(one.NM), Off: one.nm(),
		At:    one.Passed.UnixMilli(),
		METAR: *shown.shown(one.Passed, &CountedWind{}), Sky: skies.told(minima),
	}
}

// besidesOf are the airports near the way of s that are likely to have METARs,
// each as often as the flight passes it, where any of it is soon enough.
func (p *Planner) besidesOf(s *sums, flown *flown, r *reporter) []besides {
	if !r.isSoon(*r.off, minutesAfter(r.off, flown.end().Min)) {
		return nil
	}

	way := newTrack(s.Way)

	const half = 2

	band := p.places.band((way.South+way.North)/half,
		position.LatDistanceM(way.South, way.North)/half+wayWithinM)

	var out []besides

	for i := range band {
		one := &band[i]
		if !one.Reports || s.Pick.Route.endsNear(one) {
			continue
		}

		for _, pass := range way.passes(one.Lat, one.Lon, s.NM) {
			from, next := flown.Over[pass.Leg].Min, flown.Over[pass.Leg+1].Min

			out = append(out, besides{
				Code: one.Code, Name: one.Name, AwayM: pass.AwayM,
				ElevationFt: one.ElevationFt, Known: true, Own: true,
				Lat: one.Lat, Lon: one.Lon, NM: pass.NM,
				Passed: minutesAfter(r.off, from+pass.Part*(next-from)),
			})
		}
	}

	return out
}

// isSoon reports whether a METAR of now is of use between two times.
func (r *reporter) isSoon(from, until time.Time) bool {
	return !from.After(r.now.Add(metarAhead)) && !r.now.After(until.Add(reportsAfter))
}

// endsNear reports whether a place is near an airfield of r, whose own weather
// counts there.
func (r *planned) endsNear(one *place) bool {
	ends := []*flightplan.Point{r.start(), r.end()}
	if on := r.diversion(); on != nil {
		ends = append(ends, on.end())
	}

	return slices.ContainsFunc(ends, func(end *flightplan.Point) bool {
		return position.DistanceM(end.Lat, end.Lon, one.Lat, one.Lon) <= countsWithinM
	})
}

// onWorld is a share of the map of the world, to a metre.
func onWorld(share float64) float64 {
	const places = 1e8

	return math.Round(share*places) / places
}

// minutesAfter is so many minutes, and parts of one, after a time.
func minutesAfter(at *time.Time, minutes float64) time.Time {
	return at.Add(time.Duration(minutes * float64(time.Minute)))
}

// track is a way on Mercator's map, where a leg is a straight line.
type track struct {
	// Lons go on across 180°, as the legs do, and Ys are as mercator has them.
	Lons, Ys []float64
	// South and North are the latitudes it is between.
	South, North float64
}

func newTrack(way []wayPoint) *track {
	out := &track{South: way[0].Lat, North: way[0].Lat}
	lon := way[0].Lon

	for i := range way {
		lon += math.Remainder(way[i].Lon-lon, position.FullCircle)
		out.Lons = append(out.Lons, lon)
		out.Ys = append(out.Ys, mercator(way[i].Lat))
		out.South, out.North = min(out.South, way[i].Lat), max(out.North, way[i].Lat)
	}

	return out
}

// pass is where a way is the nearest to a position: on which leg, by its index,
// how far along that as a part of it, how far along the way, and how far away.
type pass struct {
	Leg             int
	Part, NM, AwayM float64
}

// passes is where the way, whose points are so many NM along it, passes a position
// within wayWithinM: once, or more often, where it comes back to it.
func (t *track) passes(lat, lon float64, along []float64) []pass {
	// How far wayWithinM is on the map there, and some more, as it is more
	// further north.
	const some = 1.5

	within := some * wayWithinM / position.LatDistanceM(0, 1) /
		math.Cos(min(math.Abs(lat), mapNorth)/position.DegPerRad)
	height := mercator(lat)

	var out []pass

	for i := range t.Lons[1:] {
		west, south := t.Lons[i], t.Ys[i]
		across, high := t.Lons[i+1]-west, t.Ys[i+1]-south

		share, ok := shareOf(across, high, lon-west, height-south, within)
		if !ok {
			continue
		}

		near := latitude(south + share*high)

		away := position.DistanceM(lat, lon, near, west+share*across)
		if away > wayWithinM {
			continue
		}

		// Along the leg as it is flown: by its latitude, where it changes.
		if from, next := latitude(south), latitude(south+high); math.Abs(next-from) > tinyNM {
			share = (near - from) / (next - from)
		}

		one := pass{Leg: i, Part: share, NM: along[i] + share*(along[i+1]-along[i]), AwayM: away}

		last := len(out) - 1
		if last < 0 || one.NM-out[last].NM >= againNM {
			out = append(out, one)
		} else if away < out[last].AwayM {
			out[last] = one
		}
	}

	return out
}

// shareOf is where a line is the nearest to a place, as a share of it: both are
// from its start on. It reports whether the place is within so much of the box
// around the line.
func shareOf(across, high, east, north, within float64) (float64, bool) {
	// The short way round from the middle of the line.
	const half = 2

	east = across/half + math.Remainder(east-across/half, position.FullCircle)

	if east < min(across, 0)-within || east > max(across, 0)+within ||
		north < min(high, 0)-within || north > max(high, 0)+within {
		return 0, false
	}

	long := across*across + high*high
	if long == 0 {
		return 0, true
	}

	return min(max((east*across+north*high)/long, 0), 1), true
}
