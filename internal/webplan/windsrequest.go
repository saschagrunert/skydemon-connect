package webplan

import (
	"cmp"
	"errors"
	"fmt"
	"maps"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// What to ask Open-Meteo for: the wind near all routes of a flight and the
// ways on to their alternates, and those of the others of its trip, and the
// air at the ground of all these airfields, so that nothing picked needs
// another request.
const (
	windsHost = "https://api.open-meteo.com/v1/forecast?"
	// hourLayout is an hour in a request, always in UTC, and a whole one.
	hourLayout = "2006-01-02T15:00"

	// mostWindCorners and mostHours are the most asked for at once.
	mostWindCorners = 60
	mostHours       = 96
	// mostWithClouds is the most values a request has with the clouds, of all
	// places together: a tenth of it is as how many requests it counts, which
	// is what page/budget.js asks for in a minute. They are never worth being
	// refused the wind.
	mostWithClouds = 3000
	// aheadOf is how long before the first departure the hours start, and
	// behind how long after the last one they go on, for another departure
	// without another request.
	aheadOf = 6 * time.Hour
	behind  = 18 * time.Hour
	// slowestKt is the ground speed that the hours a flight needs are of.
	slowestKt = 50

	// farthestOff is how far ahead a departure is asked for.
	farthestOff = 7 * 24 * time.Hour
	// soonest is how long from now a flight leaves that has no time ahead,
	// rounded up to inSteps, and turnround how long after the landing the
	// next one of a trip.
	soonest   = 15 * time.Minute
	inSteps   = 5 * time.Minute
	turnround = 30 * time.Minute

	// The pressures asked for, in hPa: from highestHPa in steps of lowerHPa
	// down to finerHPa, then of upperHPa to leastHPa, up to the first that
	// is marginFt above the highest altitude: its own changes with the
	// weather.
	highestHPa = 1000
	finerHPa   = 600
	leastHPa   = 100
	lowerHPa   = 25
	upperHPa   = 50
	marginFt   = 1500
)

// request is what is asked for, and so what its address says.
type request struct {
	// Corners are from south to north, then from west to east, and Levels
	// pressures in hPa, from the lowest altitude up.
	Corners     []corner
	Levels      []int
	First, Last time.Time
}

// hours is how many hours r asks for.
func (r *request) hours() int { return int(r.Last.Sub(r.First)/time.Hour) + 1 }

// degrees are c's latitude and longitude.
func (c corner) degrees() (float64, float64) {
	return float64(c.Lat) / cornersPerDeg, float64(c.Lon) / cornersPerDeg
}

// pressureName is a pressure at the end of a value's name.
func pressureName(hPa int) string { return strconv.Itoa(hPa) + "hPa" }

// url is where r is asked for.
func (r *request) url() string {
	lats, lons := placesText(r.Corners)

	// Before the levels, as requestOf reads the highest of these behind all.
	values := groundValues()
	ofLevels := []string{windSpeed, windDirection, levelHeight}

	if r.hasClouds() {
		values = append(values, groundZero, groundCode, groundCAPE)
		ofLevels = append(ofLevels, levelCover)
	}

	for _, value := range ofLevels {
		for _, hPa := range r.Levels {
			values = append(values, value+pressureName(hPa))
		}
	}

	return hourlyURL(lats, lons, "nearest", []string{gfs().Asked}, values, r.First, r.Last)
}

// placesText are the latitudes and the longitudes of places as an address has them.
func placesText[P interface{ degrees() (float64, float64) }](places []P) ([]string, []string) {
	lats, lons := make([]string, len(places)), make([]string, len(places))

	for i, one := range places {
		lat, lon := one.degrees()
		lats[i], lons[i] = degreesText(lat), degreesText(lon)
	}

	return lats, lons
}

// hourlyURL is where some values of places are asked for, by the hour: cells is
// which cell of the model near a place counts.
func hourlyURL(
	lats, lons []string, cells string, models, values []string, first, last time.Time,
) string {
	return windsHost + strings.Join([]string{
		"latitude=" + strings.Join(lats, ","),
		"longitude=" + strings.Join(lons, ","),
		"cell_selection=" + cells,
		"models=" + strings.Join(models, ","),
		"hourly=" + strings.Join(values, ","),
		"wind_speed_unit=" + unitSpeed,
		"timeformat=unixtime",
		"start_hour=" + first.Format(hourLayout),
		"end_hour=" + last.Format(hourLayout),
	}, "&")
}

// hasClouds reports whether r asks for the clouds, 0 °C and showers, too: not for so
// many places that it would count for too much.
func (r *request) hasClouds() bool {
	const (
		sky    = 3 // The height of 0 °C, the weather's code and CAPE.
		aLevel = 4 // The wind's two, the height and the clouds.
	)

	values := len(groundValues()) + sky + aLevel*len(r.Levels)

	return len(r.Corners)*values <= mostWithClouds
}

func degreesText(deg float64) string { return strconv.FormatFloat(deg, 'f', -1, 64) }

var errNotAsked = errors.New("not an address of a forecast")

// requestOf is the request of an address that url has made: another one, e.g.
// of another version of the page, is an error.
func requestOf(address string) (*request, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errNotAsked, err)
	}

	query := u.Query()
	lats, lons, err := degreesOf(query)
	first, errFirst := time.Parse(hourLayout, query.Get("start_hour"))
	last, errLast := time.Parse(hourLayout, query.Get("end_hour"))

	if err != nil || errFirst != nil || errLast != nil {
		return nil, errNotAsked
	}

	// The highest level is named last. What is no number gives another
	// address.
	hourly := query.Get("hourly")
	least, _ := strconv.Atoi(strings.TrimSuffix(hourly[strings.LastIndex(hourly, "_")+1:], "hPa"))
	out := &request{
		Corners: nil, Levels: levelsTo(max(least, leastHPa)), First: first, Last: last,
	}

	for i := range lats {
		out.Corners = append(out.Corners, cornerOf(lats[i], lons[i]))
	}

	if out.url() != address || len(out.Levels) < minLevels || !out.Last.After(out.First) {
		return nil, errNotAsked
	}

	return out, nil
}

// degreesOf are the latitudes and the longitudes of an address's query. What
// is no number is 0, which gives another address.
func degreesOf(query url.Values) ([]float64, []float64, error) {
	var out [2][]float64

	for i, name := range []string{"latitude", "longitude"} {
		for one := range strings.SplitSeq(query.Get(name), ",") {
			deg, _ := strconv.ParseFloat(one, 64)
			out[i] = append(out[i], deg)
		}
	}

	if len(out[0]) != len(out[1]) {
		return nil, nil, errNotAsked
	}

	return out[0], out[1], nil
}

// area is what a flight needs the wind of: the corners near all of its
// routes, up to the highest altitude to choose, for as long as it takes.
type area struct {
	Corners   []corner
	HighestFt int
	NM        float64
}

// area is f's, whatever is picked: so all its choices are in one air.
func (f *flight) area() *area {
	out := &area{Corners: nil, HighestFt: f.PlannedFt + levelsAbove*f.levelStep(), NM: 0}

	for _, r := range f.Routes {
		levels, _ := legLevels(f, r)
		one := r.area(slices.Max(levels) + f.mostHigher(r))
		out.Corners = append(out.Corners, one.Corners...)
		out.HighestFt, out.NM = max(out.HighestFt, one.HighestFt), max(out.NM, one.NM)
	}

	out.Corners = inOrder(out.Corners)

	return out
}

// mostHigher is how much higher than it is planned r may be picked: not at
// all at one altitude, as those compared are the same for all of f's routes.
func (f *flight) mostHigher(r *planned) int {
	if levels, _ := legLevels(f, r); even(levels) {
		return 0
	}

	return levelsAbove * f.levelStep()
}

// extent is how much is asked for beside the ways of the flights: each one
// has the one before, too.
type extent int

const (
	// alongWay is nothing else, alsoFields the air at their airfields, and
	// alsoOnward the ways on to their alternates.
	alongWay extent = iota
	alsoFields
	alsoOnward
)

// asks is the area to ask for: f's, and the corners of its airfields, whose
// air is another matter than that of the way, and the ways from its routes on
// to their alternates, each flown after its route. A forecast without these
// does for f all the same, see winds.covers: they are in still air then, and
// the air at the ground isn't known.
func (f *flight) asks(much extent) *area {
	out := f.area()
	if much == alongWay {
		return out
	}

	for _, r := range f.Routes {
		out.Corners = append(out.Corners, cornerAt(r.start()), cornerAt(r.end()))

		way := r.diversion()
		if much < alsoOnward || way == nil {
			continue
		}

		out.Corners = append(out.Corners, cornerAt(way.end()))

		// Of SimBrief's plans the way there isn't counted, see sums.need.
		if r.File.SimBrief != nil {
			continue
		}

		// One at the route's altitude is at a picked one with that.
		one := way.area(cmp.Or(way.end().LevelFt, r.Route.LevelFt+f.mostHigher(r)))

		out.Corners = append(out.Corners, one.Corners...)
		out.HighestFt = max(out.HighestFt, one.HighestFt)
		out.NM = max(out.NM, r.area(0).NM+one.NM)
	}

	out.Corners = inOrder(out.Corners)

	return out
}

// area is that of r alone, up to an altitude, a corner for each piece: none of
// a way that takes longer than the hours of any forecast, which is neither
// asked for, see asking, nor covered, see winds.covers. To cut it into its
// pieces would only keep the page busy.
func (r *planned) area(highestFt int) *area {
	along, _ := r.lengths()
	if nm := along[len(along)-1]; nm > mostHours*slowestKt {
		return &area{Corners: nil, HighestFt: highestFt, NM: nm}
	}

	pieces := r.pieces()
	out := &area{
		Corners: make([]corner, len(pieces)), HighestFt: highestFt, NM: pieces[len(pieces)-1].End,
	}

	for i := range pieces {
		out.Corners[i] = pieces[i].At
	}

	return out
}

// inOrder are corners as asked for, each once.
func inOrder(corners []corner) []corner {
	slices.SortFunc(corners, compareCorners)

	return slices.Compact(corners)
}

// compareCorners is their order: from south to north, then from west to east.
func compareCorners(a, b corner) int {
	return cmp.Or(cmp.Compare(a.Lat, b.Lat), cmp.Compare(a.Lon, b.Lon))
}

// longest is how long a flight in a may take.
func (a *area) longest() time.Duration {
	return time.Duration(a.NM / slowestKt * float64(time.Hour))
}

// pressure is that of the highest level a needs, in hPa.
func (a *area) pressure() int {
	for _, hPa := range levelsTo(leastHPa) {
		if standardFt(hPa) >= float64(a.HighestFt+marginFt) {
			return hPa
		}
	}

	return leastHPa
}

// standardFt is the altitude of a pressure on a standard day, as the
// troposphere has it: a little lower than it is above that.
func standardFt(hPa int) float64 {
	const (
		seaHPa   = 1013.25
		scaleFt  = 145366.45
		exponent = 0.190284
	)

	return scaleFt * (1 - math.Pow(float64(hPa)/seaHPa, exponent))
}

// levelsTo are the pressures asked for up to the highest level's.
func levelsTo(least int) []int {
	var out []int

	for hPa := highestHPa; hPa >= least; hPa -= lowerHPa {
		if hPa >= finerHPa || hPa%upperHPa == 0 {
			out = append(out, hPa)
		}
	}

	return out
}

// going is a flight with when it leaves.
type going struct {
	Flight *flight
	Off    time.Time
}

// windsRequest answers windsRequest.
func (p *Planner) windsRequest(arg WindsRequestArg) (WindsRequest, error) {
	f, err := p.flightOf(arg.Flight)
	if err != nil {
		return WindsRequest{}, err
	}

	now := time.UnixMilli(arg.Now)

	all, err := p.departures(f, arg.Departures, now)
	if err != nil {
		return WindsRequest{}, err
	}

	shown := slices.IndexFunc(all, func(g going) bool { return g.Flight == f })
	out := WindsRequest{}

	// Without the ways to the alternates it may do, or without the air at the
	// airfields too, or without the others of its trip.
	for _, flights := range [][]going{all, all[shown : shown+1]} {
		for much := alsoOnward; much >= alongWay; much-- {
			out = p.asking(flights, f, much, now)
			if out.Why == nil {
				return out, nil
			}
		}
	}

	return out, nil
}

// asking is what to ask for of flights at the time now, shown the one the page
// has, and how much of it.
func (p *Planner) asking(all []going, shown *flight, much extent, now time.Time) WindsRequest {
	out := WindsRequest{
		Departures: map[string]int64{}, URL: nil, FieldsURL: nil, Why: nil,
		Places: 0, Have: nil, Lacks: false,
	}

	var corners []corner

	least, first, last := highestHPa, all[0].Off, all[0].Off

	for _, one := range all {
		out.Departures[one.Flight.Head.ID] = one.Off.UnixMilli()
		if isBeyond(one.Off, now) {
			out.Why = new(WindsAhead)
		}

		a := one.Flight.asks(much)
		corners, least = append(corners, a.Corners...), min(least, a.pressure())
		end := one.Off.Add(behind + a.longest())

		if one.Off.Before(first) {
			first = one.Off
		}

		if end.After(last) {
			last = end
		}
	}

	first = first.Add(-aheadOf)
	if first.Before(now) {
		first = now
	}

	r := &request{
		Corners: inOrder(corners), Levels: levelsTo(least),
		First: first.UTC().Truncate(time.Hour),
		Last:  last.UTC().Add(time.Hour - 1).Truncate(time.Hour),
	}

	if out.Why == nil && (len(r.Corners) > mostWindCorners || r.hours() > mostHours) {
		out.Why = new(WindsFar)
	}

	if out.Why != nil {
		return out
	}

	spots := spotsOf(all, shown)
	fields := &fieldsRequest{Spots: spots, First: r.First, Last: r.Last}
	out.URL, out.FieldsURL, out.Places = new(r.url()), new(fields.url()), len(r.Corners)
	out.Have, out.Lacks = p.having(all, spots)

	return out
}

// having is the newest forecast that covers all flights, nil without any: one
// that has the own air of their airfields before one that lacks some of it,
// which is the second answer.
func (p *Planner) having(all []going, spots []spot) (*string, bool) {
	var lacking *string

	for _, w := range p.forecasts {
		if slices.ContainsFunc(all, func(g going) bool {
			return !w.covers(g.Flight.area(), g.Off)
		}) {
			continue
		}

		if !w.lacks(spots) {
			return new(w.Head.ID), false
		}

		if lacking == nil {
			lacking = new(w.Head.ID)
		}
	}

	return lacking, lacking != nil
}

// departures are when the flights of f's trip leave, each once, or f alone
// without one: by own, the pilot's own times by the flights' IDs, else by
// their routes', each as long as it is ahead of now, else soon. A later one
// of a trip leaves after the one before has landed in still air, but where
// the pilot says otherwise. Of the pilot's times f's goes first: another one
// that isn't in the order flown with it doesn't count, unless f leaves too
// early without that, too.
func (p *Planner) departures(f *flight, own map[string]int64, now time.Time) ([]going, error) {
	stops := p.stopsWith(f)

	set, inOrder, err := leaving(stops, f, own, now)
	if err != nil || inOrder {
		return set, err
	}

	// f leaves before the one ahead of it lands: as its route has that one it
	// may do.
	own = maps.Clone(own)

	for _, one := range stops {
		if one.Flight == f {
			break
		}

		delete(own, one.Flight.Head.ID)
	}

	out, inOrder, err := leaving(stops, f, own, now)
	if err != nil || inOrder {
		return out, err
	}

	return set, nil
}

// stopsWith are the stops of f's trip, or f alone without one.
func (p *Planner) stopsWith(f *flight) []stop {
	for i := range p.trips {
		if slices.Contains(p.trips[i].Head.Flights, f.Head.ID) {
			return p.trips[i].Stops
		}
	}

	return []stop{{Flight: f, Route: f.Routes[0]}}
}

// leaving are the departures of stops, each flight once, and whether f's own
// time is no earlier than the landing before it.
func leaving(
	stops []stop, f *flight, own map[string]int64, now time.Time,
) ([]going, bool, error) {
	var (
		out  []going
		free time.Time
	)

	inOrder := true
	isMoved := slices.ContainsFunc(stops, func(one stop) bool { return one.isMoved(own, now) })

	for _, one := range stops {
		off := one.leaves(now, free, isMoved)

		// A flight that is there twice is counted at its first time, which is
		// the one the pilot has set, too.
		if !slices.ContainsFunc(out, func(g going) bool { return g.Flight == one.Flight }) {
			at := time.UnixMilli(own[one.Flight.Head.ID])
			fits := !at.Before(free.Add(-turnround))

			if !at.Before(now) && (fits || one.Flight == f) {
				off, inOrder = at, inOrder && fits
			}

			out = append(out, going{Flight: one.Flight, Off: off})
		}

		took, err := one.takes()
		if err != nil {
			return nil, false, err
		}

		free = off.Add(took + turnround)
	}

	return out, inOrder, nil
}

// isMoved reports whether the pilot has s leave at another time than its
// flight's routes do, one a forecast reaches.
func (s *stop) isMoved(own map[string]int64, now time.Time) bool {
	at, isSet := own[s.Flight.Head.ID]
	off := time.UnixMilli(at)

	return isSet && !off.Before(now) && !isBeyond(off, now) &&
		!slices.ContainsFunc(s.Flight.Routes, func(r *planned) bool {
			return r.Head.OffBlocks != nil && *r.Head.OffBlocks == at
		})
}

// isBeyond reports whether no forecast reaches a departure yet.
func isBeyond(off, now time.Time) bool { return off.Sub(now) > farthestOff }

// leaves is when s leaves by its route, or soon after now without a time of
// its own that is ahead, but not before the aircraft is free. Where the pilot
// has moved a flight of its trip, see isMoved, one no forecast reaches yet is
// none either: else the others of the trip would stay behind in still air.
func (s *stop) leaves(now, free time.Time, isMoved bool) time.Time {
	off := roundedUp(now.Add(soonest))

	if at := s.Route.Head.OffBlocks; at != nil {
		own := time.UnixMilli(*at)
		if !own.Before(now) && (!isMoved || !isBeyond(own, now)) {
			off = own
		}
	}

	if off.Before(free) {
		return roundedUp(free)
	}

	return off
}

// takes is how long s takes as planned, in still air: as long as it may
// where its aircraft isn't known.
func (s *stop) takes() (time.Duration, error) {
	one, err := sumsOf(s.pick(Picks{}))
	if err != nil {
		return 0, err
	}

	if one.Flown == nil {
		return s.Flight.area().longest(), nil
	}

	return time.Duration(one.Minutes) * time.Minute, nil
}

// roundedUp is the time at or after another that departures are rounded to.
func roundedUp(at time.Time) time.Time {
	if rounded := at.Truncate(inSteps); rounded.Before(at) {
		return rounded.Add(inSteps)
	}

	return at
}
