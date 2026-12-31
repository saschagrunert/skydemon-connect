package webplan

import (
	"bytes"
	"cmp"
	"encoding/json/v2"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The answers of Open-Meteo: the wind above the corners of a grid, by the
// hour, at levels of a pressure, whose altitudes come with it.
const (
	// cornersPerDeg is how many corners a degree has, each for all that is
	// nearest to it: the model's own places aren't much closer.
	cornersPerDeg = 2
	// keptForecasts is how many answers are kept: about as many as a pilot
	// has flights open that are no trip.
	keptForecasts = 12
	// minLevels is how many levels an hour has at least: an altitude is
	// between two.
	minLevels = 2

	secondsPerMinute = 60
	secondsPerHour   = 60 * secondsPerMinute

	// What a value may be: another one is a fault, and as none.
	mostWindKt   = 400
	lowestLevelM = -2000
	mostLevelM   = 40000
	// nearLat and nearLon are how far, in degrees, the model's place may be
	// from the corner asked for.
	nearLat = 0.3
	nearLon = 0.5

	// http429 is the status of an answer to one who asked too often, and
	// mostReason how much is told of why another one was refused, in
	// letters.
	http429    = 429
	mostReason = 200
)

// What Open-Meteo calls the values of a level, before its pressure, and
// their units.
const (
	windSpeed     = "wind_speed_"
	windDirection = "wind_direction_"
	levelHeight   = "geopotential_height_"

	unitSpeed     = "kn"
	unitDirection = "°"
	unitHeight    = "m"
)

// corner is a place of the grid, in steps of it from 0° north and 0° east.
type corner struct{ Lat, Lon int }

// cornerOf is the corner nearest to a position.
func cornerOf(lat, lon float64) corner { return gridOf(lat, lon, cornersPerDeg) }

// cornerAt is the one nearest to a point.
func cornerAt(p *flightplan.Point) corner { return cornerOf(p.Lat, p.Lon) }

// wind is a wind by its parts from the north and from the east, in kt: mixed
// by its direction, one from 350° and one from 10° would come from the
// south.
type wind struct{ N, E float64 }

// windFrom is the wind from a direction, degrees true.
func windFrom(deg, kt float64) wind {
	sin, cos := math.Sincos(deg / position.DegPerRad)

	return wind{N: kt * cos, E: kt * sin}
}

// plus is w and so many times v.
func (w wind) plus(v wind, times float64) wind {
	return wind{N: w.N + times*v.N, E: w.E + times*v.E}
}

// mix is the wind that is part of the way from w to v.
func (w wind) mix(v wind, part float64) wind { return w.plus(v.plus(w, -1), part) }

// shown is where w is from, from 1 to 360° true, and its speed.
func (w wind) shown() (int, int) {
	from := position.Norm360(math.Atan2(w.E, w.N) * position.DegPerRad)

	return trackOf(from), whole(math.Hypot(w.N, w.E))
}

// profile is the wind above a corner at an hour: at two levels or more, from
// the lowest up.
type profile []windLevel

// windLevel is the wind at an altitude.
type windLevel struct {
	Ft   float64
	Wind wind
}

// at is the wind at an altitude, below the lowest level that of it, and
// above the highest alike.
func (p profile) at(altitude float64) wind {
	i := 0
	for i < len(p)-minLevels && p[i+1].Ft < altitude {
		i++
	}

	low, high := p[i], p[i+1]

	return low.Wind.mix(high.Wind, min(max((altitude-low.Ft)/(high.Ft-low.Ft), 0), 1))
}

// isBelow reports whether there is a level, and all of p below it, by a foot
// or more: so nothing is divided by 0.
func (p profile) isBelow(level *windLevel) bool {
	return level != nil && (len(p) == 0 || level.Ft-p[len(p)-1].Ft >= 1)
}

// winds is an answer of Open-Meteo.
type winds struct {
	Head  Winds
	Asked *request
	// Corners are the winds above each corner asked for, by the hour.
	Corners map[corner][]profile
	// Ground is the air at the ground of the same corners, and Clouds what is
	// drawn of the sky above them, by the hour.
	Ground map[corner]*ground
	Clouds map[corner][]cloudsAt
	// Fields is the air at the airfields by their own places, each with the
	// models that are told of it, the one to take first first: nil until that
	// has come, see fieldWinds.
	Fields map[spot][]modelAir
}

// hour is which of w's hours is the last one before a time, in Unix seconds,
// but never the last of all, and how far that time is on the way to the next
// one: before the first hour 0, and after the last one 1.
func (w *winds) hour(at float64) (int, float64) {
	last := float64(w.Asked.hours() - 1)
	hours := min(max((at-float64(w.Asked.First.Unix()))/secondsPerHour, 0), last)
	hour := min(math.Floor(hours), last-1)

	return int(hour), hours - hour
}

// covers reports whether w has the wind for all of an area, for a flight
// that leaves at off: never of one that takes longer than is ever asked for,
// whose corners nobody looked at, see planned.area.
func (w *winds) covers(a *area, off time.Time) bool {
	levels, first, last := w.Asked.Levels, w.Asked.First, w.Asked.Last

	return a.longest() <= mostHours*time.Hour &&
		!off.Before(first) && !off.Add(a.longest()).After(last) &&
		levels[len(levels)-1] <= a.pressure() &&
		!slices.ContainsFunc(a.Corners, func(c corner) bool { return w.Corners[c] == nil })
}

// winds answers winds.
func (p *Planner) winds(arg WindsArg, data []byte) (Winds, error) {
	asked, err := requestOf(arg.URL)
	if err != nil {
		return Winds{}, problem(ProblemBadCall, err.Error())
	}

	err = answeredBy(arg.Status, data)
	if err != nil {
		return Winds{}, err
	}

	out := &winds{
		Head: Winds{
			ID:     "w" + digest(fmt.Appendf(nil, "%d %s", arg.Got, arg.URL)),
			Got:    arg.Got,
			Places: len(asked.Corners),
		},
		Asked:   asked,
		Corners: map[corner][]profile{},
		Ground:  map[corner]*ground{},
		Clouds:  map[corner][]cloudsAt{},
		Fields:  nil,
	}

	err = out.read(data)
	if err != nil {
		return Winds{}, problem(ProblemWindAnswer, err.Error())
	}

	p.forecasts = slices.DeleteFunc(p.forecasts, func(w *winds) bool {
		return w.Head.ID == out.Head.ID
	})
	p.forecasts = append(p.forecasts, out)

	slices.SortStableFunc(p.forecasts, func(a, b *winds) int {
		return cmp.Compare(b.Head.Got, a.Head.Got)
	})
	p.forecasts = p.forecasts[:min(len(p.forecasts), keptForecasts)]

	return out.Head, nil
}

// answeredBy is what is wrong with an answer of Open-Meteo's before it is read.
func answeredBy(status int, data []byte) error {
	switch {
	case status == http429:
		return problem(ProblemWindLimit, reasonOf(status, data))
	case status != http200:
		return problem(ProblemWindRefused, reasonOf(status, data))
	case len(data) > MaxFile:
		tooLarge, most := problem(ProblemTooLarge, "a forecast"), MaxFile
		tooLarge.Max = &most

		return tooLarge
	}

	return nil
}

// aloft is what the page counts f in, nil for still air. A forecast that
// isn't here, or not for all of f, is the problem wind-gone.
func (p *Planner) aloft(f *flight, want *Air) (*aloft, error) {
	if want == nil {
		return nil, nil //nolint:nilnil // still air, see aloft
	}

	off := time.UnixMilli(want.Departure)

	for _, w := range p.forecasts {
		if w.Head.ID == want.Winds && w.covers(f.area(), off) {
			return &aloft{Winds: w, Off: off}, nil
		}
	}

	return nil, problem(ProblemWindGone, "winds "+want.Winds)
}

// reasonOf is why Open-Meteo refused, by what it answered: in its own words,
// where it has any.
func reasonOf(status int, data []byte) string {
	var said struct {
		Reason string `json:"reason"`
	}

	if len(data) <= MaxFile && !tooDeep(data) && json.Unmarshal(data, &said) == nil {
		// By letters, so that none is cut in half.
		reason := []rune(strings.Join(strings.Fields(said.Reason), " "))
		if len(reason) > 0 {
			return string(reason[:min(len(reason), mostReason)])
		}
	}

	return fmt.Sprintf("status %d", status)
}

// forecast is what Open-Meteo answers for a place. A value may be null, and
// a level its model hasn't got has only such.
type forecast struct {
	Latitude  float64               `json:"latitude"`
	Longitude float64               `json:"longitude"`
	Elevation *float64              `json:"elevation"`
	Units     map[string]string     `json:"hourly_units"` //nolint:tagliatelle // Open-Meteo's name
	Hourly    map[string][]*float64 `json:"hourly"`
}

var errForecast = errors.New("not the forecast asked for")

// read fills in w of the answer to what it asked for, by the corner and the
// hour.
func (w *winds) read(data []byte) error {
	if tooDeep(data) {
		return errTooDeep
	}

	all, err := forecastsOf(data)
	if err != nil {
		return err
	}

	if len(all) != len(w.Asked.Corners) {
		return fmt.Errorf("%w: %d places, not %d", errForecast, len(all), len(w.Asked.Corners))
	}

	for i, c := range w.Asked.Corners {
		w.Corners[c], err = w.Asked.profiles(c, &all[i])
		if err != nil {
			return fmt.Errorf("place %d: %w", i+1, err)
		}

		w.Ground[c], err = all[i].ground(w.Asked.hours(), "")
		if err != nil {
			return fmt.Errorf("place %d: %w", i+1, err)
		}

		w.Clouds[c], err = w.Asked.cloudsOf(&all[i])
		if err != nil {
			return fmt.Errorf("place %d: %w", i+1, err)
		}
	}

	return nil
}

// forecastsOf are the places of an answer: a list, but for a single one.
func forecastsOf(data []byte) ([]forecast, error) {
	var (
		all []forecast
		one forecast
		err error
	)

	if bytes.HasPrefix(bytes.TrimSpace(data), []byte("{")) {
		err = json.Unmarshal(data, &one)
		all = []forecast{one}
	} else {
		err = json.Unmarshal(data, &all)
	}

	if err != nil {
		return nil, fmt.Errorf("%w: %w", errForecast, err)
	}

	return all, nil
}

// profiles are the winds of f, what is answered for the corner c, by the
// hours r asks for.
func (r *request) profiles(c corner, f *forecast) ([]profile, error) {
	if !f.isNear(c.degrees()) {
		return nil, fmt.Errorf("%w: another place, %v, %v", errForecast, f.Latitude, f.Longitude)
	}

	err := r.sameHours(f.Hourly["time"])
	if err != nil {
		return nil, err
	}

	out := make([]profile, r.hours())

	for _, hPa := range r.Levels {
		at, err := f.level(hPa, len(out))
		if err != nil {
			return nil, err
		}

		for hour, one := range at {
			if out[hour].isBelow(one) {
				out[hour] = append(out[hour], *one)
			}
		}
	}

	for hour, one := range out {
		if len(one) < minLevels {
			return nil, fmt.Errorf("%w: too few levels at hour %d", errForecast, hour+1)
		}
	}

	return out, nil
}

// isNear reports whether the place of f is as near to the one asked for as the
// model's nearest may be.
func (f *forecast) isNear(lat, lon float64) bool {
	return math.Abs(f.Latitude-lat) <= nearLat &&
		math.Abs(math.Remainder(f.Longitude-lon, position.FullCircle)) <= nearLon
}

// sameHours is an error where times, in Unix seconds, aren't the hours r asks
// for.
func (r *request) sameHours(times []*float64) error {
	if len(times) != r.hours() {
		return fmt.Errorf("%w: %d hours, not %d", errForecast, len(times), r.hours())
	}

	for i, at := range times {
		if at == nil || *at != float64(r.First.Unix()+int64(i)*secondsPerHour) {
			return fmt.Errorf("%w: another hour %d", errForecast, i+1)
		}
	}

	return nil
}

// level is the wind of f at the level of a pressure by the hour, nil for an
// hour without. One the model hasn't got is null at all hours, in the unit
// "undefined", and one in any other unit than asked for is as none, too.
func (f *forecast) level(hPa, hours int) ([]*windLevel, error) {
	units := [...]string{unitSpeed, unitDirection, unitHeight}

	var lists [len(units)][]*float64

	for i, value := range [...]string{windSpeed, windDirection, levelHeight} {
		list, err := f.values(value+pressureName(hPa), units[i], hours)
		if list == nil {
			return nil, err
		}

		lists[i] = list
	}

	out := make([]*windLevel, hours)

	for i := range out {
		kt, deg, m := lists[0][i], lists[1][i], lists[2][i]
		if within(kt, 0, mostWindKt) && within(deg, 0, position.FullCircle) &&
			within(m, lowestLevelM, mostLevelM) {
			out[i] = &windLevel{Ft: *m / position.FeetToMeters, Wind: windFrom(*deg, *kt)}
		}
	}

	return out, nil
}

// values are those of a name by the hour, nil where f has none in the unit.
func (f *forecast) values(name, unit string, hours int) ([]*float64, error) {
	list := f.Hourly[name]
	if len(list) == 0 || f.Units[name] != unit {
		return nil, nil
	}

	if len(list) != hours {
		return nil, fmt.Errorf("%w: %d values of %s", errForecast, len(list), name)
	}

	return list, nil
}

// within reports whether there is a value, and none out of bounds.
func within(value *float64, least, most float64) bool {
	return value != nil && *value >= least && *value <= most
}
