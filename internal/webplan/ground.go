package webplan

import (
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The air at the ground, which a takeoff and a landing are in: it comes with
// the winds, see windsrequest.go, and here too null is a value not known.

// What Open-Meteo calls the values at the ground, their units, and what they
// may be: another one is a fault, and as none.
const (
	groundTemp      = "temperature_2m"
	groundQNH       = "pressure_msl"
	groundSpeed     = "wind_speed_10m"
	groundDirection = "wind_direction_10m"
	groundRain      = "precipitation"
	groundLow       = "cloud_cover_low"
	groundCode      = "weather_code"

	unitTemp = "°C"
	unitQNH  = "hPa"
	unitRain = "mm"
	unitCode = "wmo code"

	leastTempC = -90
	mostTempC  = 60
	leastQNH   = 850
	mostQNH    = 1100
	mostRainMm = 500
	mostCode   = 99
)

const (
	// lapsePerFt is by how much it is colder a foot higher, in °C.
	lapsePerFt = 2.0 / 1000
	// leastRainMm is what makes a runway wet, in an hour, and snowC the
	// temperature up to which that may be snow.
	leastRainMm = 0.1
	snowC       = 1
)

// groundValues are the values at the ground to ask for.
func groundValues() []string {
	return []string{groundTemp, groundQNH, groundSpeed, groundDirection, groundRain}
}

// ground is the air at the ground of a corner by the hour, a nil list for a
// value there isn't.
type ground struct {
	// HeightM is the height its temperatures are of, in metres, nil for not
	// known.
	HeightM *float64
	// North and East are the wind's, see wind, and Rain is what has fallen in
	// the hour before, snow by its water, and Gust the strongest wind in it.
	TempC, QNH, North, East, Rain, Gust []*float64
	// Low is how much of the sky has low clouds, in percent, and Code the
	// weather in WMO's code 4677: the clouds are only asked for at the airfields.
	Low, Code []*float64
}

// ground is that of f, of the values whose names have an end.
func (f *forecast) ground(hours int, end string) (*ground, error) {
	out := &ground{}
	if within(f.Elevation, lowestLevelM, mostLevelM) {
		out.HeightM = f.Elevation
	}

	var speed, deg []*float64

	for _, one := range []struct {
		name, unit  string
		least, most float64
		to          *[]*float64
	}{
		{groundTemp, unitTemp, leastTempC, mostTempC, &out.TempC},
		{groundQNH, unitQNH, leastQNH, mostQNH, &out.QNH},
		{groundSpeed, unitSpeed, 0, mostWindKt, &speed},
		{groundDirection, unitDirection, 0, position.FullCircle, &deg},
		{groundRain, unitRain, 0, mostRainMm, &out.Rain},
		{groundGust, unitSpeed, 0, mostWindKt, &out.Gust},
		{groundLow, unitCover, 0, percents, &out.Low},
		{groundCode, unitCode, 0, mostCode, &out.Code},
	} {
		list, err := f.values(one.name+end, one.unit, hours)
		if err != nil {
			return nil, err
		}

		for i := range list {
			if !within(list[i], one.least, one.most) {
				list[i] = nil
			}
		}

		*one.to = list
	}

	for i := range min(len(speed), len(deg)) {
		var north, east *float64

		if speed[i] != nil && deg[i] != nil {
			blows := windFrom(*deg[i], *speed[i])
			north, east = &blows.N, &blows.E
		}

		out.North, out.East = append(out.North, north), append(out.East, east)
	}

	return out, nil
}

// endAfter leaves g without its values after so many hours.
func (g *ground) endAfter(hours int) {
	for _, list := range [][]*float64{
		g.TempC, g.QNH, g.North, g.East, g.Rain, g.Gust, g.Low, g.Code,
	} {
		clear(list[min(hours, len(list)):])
	}
}

// airfieldAir is the air at an airfield at a time, nil for each value that
// isn't known.
type airfieldAir struct {
	TempC, HeightM, QNH, Rain, Gust, Low, Code *float64
	Wind                                       *distances.Wind
	// Of is the model all of it is of, and Near whether it is asked for at
	// the airfield, else at the corner next to it.
	Of   model
	Near bool
	// Others is the same by the models that don't count, see spread.go.
	Others []*airfieldAir
}

// groundAt is the air at a place of w at a time, its own or else that of the
// nearest corner, nil where w hasn't got it.
func (w *winds) groundAt(place *flightplan.Point, when time.Time) *airfieldAir {
	if when.Before(w.Asked.First) || when.After(w.Asked.Last) {
		return nil
	}

	hour, part := w.hour(float64(when.Unix()))

	if all := w.fieldAirs(place, hour, part); len(all) > 0 {
		all[0].Others = all[1:]

		return all[0]
	}

	all := w.Ground[cornerAt(place)]
	if all == nil {
		return nil
	}

	return all.at(hour, part)
}

// at is the air a part of the way from an hour to the next one, of GFS unless
// it is said otherwise.
func (g *ground) at(hour int, part float64) *airfieldAir {
	out := &airfieldAir{
		TempC: knownAt(g.TempC, hour, part), HeightM: g.HeightM,
		QNH: knownAt(g.QNH, hour, part), Rain: nil, Gust: nil, Low: nil, Code: nil,
		Wind: nil, Of: gfs(), Near: false, Others: nil,
	}

	// Of the hour it is in.
	if len(g.Rain) > 0 {
		out.Rain = g.Rain[hour+1]
	}

	if len(g.Gust) > 0 {
		out.Gust = g.Gust[hour+1]
	}

	if len(g.Code) > 0 {
		out.Code = g.Code[hour+1]
	}

	// The more of its two ends.
	if len(g.Low) > 0 {
		out.Low = g.Low[hour]
		if next := g.Low[hour+1]; out.Low == nil || next != nil && *next > *out.Low {
			out.Low = next
		}
	}

	// Both are known, or none.
	north, east := knownAt(g.North, hour, part), knownAt(g.East, hour, part)
	if north != nil {
		from, kt := wind{N: *north, E: *east}.shown()
		out.Wind = &distances.Wind{Deg: from, Kt: kt}
	}

	return out
}

// knownAt is the value a part of the way from an hour to the next one, nil
// where one of them that counts isn't known.
func knownAt(values []*float64, hour int, part float64) *float64 {
	if len(values) == 0 {
		return nil
	}

	from, next := values[hour], values[hour+1]

	switch {
	case part == 0:
		return from
	case part == 1:
		return next
	case from == nil || next == nil:
		return nil
	}

	return new(*from + part*(*next-*from))
}

// tempAt is a's temperature at an elevation in feet, as it is where one of
// the two heights isn't known.
func (a *airfieldAir) tempAt(elevationFt *int) *float64 {
	if a.TempC == nil || a.HeightM == nil || elevationFt == nil {
		return a.TempC
	}

	return new(*a.TempC + lapsePerFt*(*a.HeightM/position.FeetToMeters-float64(*elevationFt)))
}

// hint is what falls, at a temperature, "" for nothing or not known.
func (a *airfieldAir) hint(tempC *float64) string {
	switch {
	case a.Rain == nil || *a.Rain < leastRainMm:
		return ""
	case tempC != nil && tenth(*tempC) <= snowC:
		return "Snow is forecast."
	}

	return "Rain is forecast."
}

// groundAirs is the air at the airfields of a flight, each when it is there.
type groundAirs struct{ From, To, Alternate *airfieldAir }

// fieldTimes are when a flight is at its airfields, each nil where nobody
// knows, and all in still air, as a flight has no time then. They go by the
// whole minutes the page shows, which has the landing's above the drawing.
type fieldTimes struct{ From, To, Alternate *time.Time }

// at is that of a field.
func (t *fieldTimes) at(role FieldRole) *time.Time {
	switch role {
	case RoleFrom:
		return t.From
	case RoleTo:
		return t.To
	case RoleAlternate:
	}

	return t.Alternate
}

func (s *sums) fieldTimes() fieldTimes {
	var out fieldTimes

	air := s.Pick.Air
	if air == nil {
		return out
	}

	out.From = &air.Off

	// In a wind that is too strong it is about as long as in still air.
	flown := s.Flown
	if flown == nil {
		flown = s.Still
	}

	if flown == nil {
		return out
	}

	lands := air.later(float64(minutes(flown.end())))
	out.To = &lands.Off

	if s.Pick.Route.diversion() != nil {
		if took := s.onwardMin(); took > 0 {
			out.Alternate = &lands.later(float64(whole(took))).Off
		}
	}

	return out
}

// groundAir is that of s: none in still air, and none for a landing where
// nobody knows when that is.
func (s *sums) groundAir() groundAirs {
	var out groundAirs

	air, way, times := s.Pick.Air, s.Pick.Route, s.fieldTimes()
	if times.From != nil {
		out.From = air.Winds.groundAt(way.start(), *times.From)
	}

	if times.To != nil {
		out.To = air.Winds.groundAt(way.end(), *times.To)
	}

	if times.Alternate != nil {
		out.Alternate = air.Winds.groundAt(way.diversion().end(), *times.Alternate)
	}

	return out
}

// onwardMin is how long the way on to the alternate takes, in minutes, by
// SimBrief for its plan, 0 for not known.
func (s *sums) onwardMin() float64 {
	switch plan := s.Pick.Route.File.SimBrief; {
	case plan != nil:
		return plan.AlternateTime.Minutes()
	case s.Onward == nil || s.Onward.Flown.Slow:
		return 0
	}

	return s.Onward.Flown.end().Min
}
