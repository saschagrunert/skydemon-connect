package webplan

import (
	"errors"
	"math"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The air a flight's drawing shows behind its line: the night on its way, the
// clouds of its forecast and where it is 0 °C.

const (
	levelCover = "cloud_cover_"
	groundZero = "freezing_level_height"
	unitCover  = "%"

	// mostCover is the most of the sky there is, but for the model's own
	// rounding, which has 101 at times, and leastCover what is drawn: more
	// than half. The model has it by the humidity, so less says little.
	mostCover  = 105
	leastCover = 50
	// longestDrawn is the longest time drawn, in minutes.
	longestDrawn = 48 * minutesPerHour
	// longestDark is the longest flight whose night is looked at, a week in
	// minutes: no aircraft stays up that long, and a flight is drawn to its
	// end, also beyond longestDrawn.
	longestDark = 7 * 24 * minutesPerHour
)

// cloudLevel is how much of the sky has clouds at an altitude, in %.
type cloudLevel struct{ Ft, Cover float64 }

// cloudsAt is what a forecast has of the clouds above a corner at an hour.
type cloudsAt struct {
	// GroundFt is the ground there, nil for not known, Levels are from the
	// lowest up, and ZeroFt is where it is 0 °C.
	GroundFt, ZeroFt *float64
	Levels           []cloudLevel
	// Falls is what the hour before has of showers, "" for none.
	Falls WeatherKind
}

// cloudsOf are those of f by the hours r asks for. A value that isn't there or
// can't be is left out: the winds do without.
func (r *request) cloudsOf(f *forecast) ([]cloudsAt, error) {
	out := make([]cloudsAt, r.hours())

	zeros, err := f.values(groundZero, unitHeight, len(out))
	codes, errCodes := f.values(groundCode, unitCode, len(out))
	capes, errCapes := f.values(groundCAPE, unitCAPE, len(out))

	err = errors.Join(err, errCodes, errCapes)
	if err != nil {
		return nil, err
	}

	for hour := range out {
		out[hour].Falls = showersOf(valueAt(codes, hour), valueAt(capes, hour))

		if within(f.Elevation, lowestLevelM, mostLevelM) {
			out[hour].GroundFt = new(*f.Elevation / position.FeetToMeters)
		}

		if zero := valueAt(zeros, hour); within(zero, lowestLevelM, mostLevelM) {
			out[hour].ZeroFt = new(*zero / position.FeetToMeters)
		}
	}

	for _, hPa := range r.Levels {
		covers, err := f.values(levelCover+pressureName(hPa), unitCover, len(out))
		if err != nil {
			return nil, err
		}

		heights, err := f.values(levelHeight+pressureName(hPa), unitHeight, len(out))
		if err != nil {
			return nil, err
		}

		for hour := range min(len(covers), len(heights)) {
			out[hour].add(heights[hour], covers[hour])
		}
	}

	return out, nil
}

// add puts a level on top, so many metres high, unless it isn't above the one
// before.
func (c *cloudsAt) add(height, cover *float64) {
	if !within(cover, 0, mostCover) || !within(height, lowestLevelM, mostLevelM) {
		return
	}

	level := cloudLevel{Ft: *height / position.FeetToMeters, Cover: *cover}
	if last := len(c.Levels) - 1; last < 0 || level.Ft-c.Levels[last].Ft >= 1 {
		c.Levels = append(c.Levels, level)
	}
}

// bands are the clouds of c, from the lowest up. A level is for all that is
// nearer to it than to the next one, and none for what is below the ground.
func (c *cloudsAt) bands() []CloudBand {
	var out []CloudBand

	ground := math.Inf(-1)
	if c.GroundFt != nil {
		ground = *c.GroundFt
	}

	for i, one := range c.Levels {
		if one.Cover < leastCover || one.Ft < ground {
			continue
		}

		base, top := c.between(i-1, i), c.between(i, i+1)
		if last := len(out) - 1; last >= 0 && out[last].Top == whole(base) {
			out[last].Top = whole(top)

			continue
		}

		out = append(
			out,
			CloudBand{From: 0, To: 0, Base: whole(max(base, ground)), Top: whole(top)},
		)
	}

	return out
}

// between is the middle of two levels next to each other. The first one begins,
// and the last one ends, as far from it as its other side is.
func (c *cloudsAt) between(i, next int) float64 {
	const half = 2

	last := len(c.Levels) - 1

	switch {
	case last == 0:
		return c.Levels[0].Ft
	case i < 0:
		return c.Levels[0].Ft - (c.Levels[1].Ft-c.Levels[0].Ft)/half
	case next > last:
		return c.Levels[last].Ft + (c.Levels[last].Ft-c.Levels[last-1].Ft)/half
	}

	return (c.Levels[i].Ft + c.Levels[next].Ft) / half
}

// drawnAir answers drawnAir.
func (p *Planner) drawnAir(arg DrawnAirArg) (DrawnAir, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, arg.Air)
	if err != nil {
		return DrawnAir{}, err
	}

	s, err := sumsOf(picked)
	if err != nil {
		return DrawnAir{}, err
	}

	out := DrawnAir{Dark: nil, Turns: nil, Clouds: nil, Zero: ZeroLine{NM: nil, Ft: nil}}
	if s.Flown == nil {
		return out, nil
	}

	out.Dark, out.Turns = s.darkness(min(arg.Minutes, longestDrawn))
	out.Clouds, out.Zero = s.clouds()

	return out, nil
}

// light is how light it is at a place.
type light int

const (
	lightDay light = iota
	// lightDusk is between the sunset or the sunrise and the civil twilight's
	// end, and lightNight beyond that.
	lightDusk
	lightNight
)

func lightAt(lat, lon float64, at time.Time) light {
	switch {
	case isLight(lat, lon, at):
		return lightDay
	case isAbove(sunDeep, lat, lon, at):
		return lightDusk
	}

	return lightNight
}

// darkness is where on the clock of s it isn't day, and its sunsets and
// sunrises, each where the flight is by then: for so many minutes, or as many
// as it takes, above its end once it is there, but for longestDark at most.
// Nobody knows it without a time to leave.
func (s *sums) darkness(minutes int) ([]Dark, []SunTurn) {
	off, ok := s.leaves()
	if !ok {
		return nil, nil
	}

	var (
		dark  []Dark
		turns []SunTurn
	)

	moments, was := s.Flown.moments(), lightDay
	// All of the flight, as all of it is drawn, but not each minute of a way
	// that is made to keep the page busy.
	last := min(max(minutes, int(math.Ceil(s.Flown.end().Min))), longestDark)

	for minute := range last + 1 {
		at := off.Add(time.Duration(minute) * time.Minute)
		lat, lon := s.placeAt(nmAt(moments, float64(minute)))
		now := lightAt(lat, lon, at)

		if minute > 0 && (now == lightDay) != (was == lightDay) {
			turns = append(turns, sunTurn(minute, now == lightDay, lat, lon, at))
		}

		if end := len(dark) - 1; was != lightDay {
			dark[end].To = minute
		}

		if now != lightDay && (minute == 0 || now != was) {
			dark = append(dark, Dark{From: minute, To: minute, Deep: now == lightNight})
		}

		was = now
	}

	return dark, turns
}

// sunTurn is the sunrise or the sunset at a place in the minute before at.
func sunTurn(minute int, rises bool, lat, lon float64, at time.Time) SunTurn {
	day, dark := at.Add(-time.Minute), at
	if rises {
		day, dark = dark, day
	}

	return SunTurn{Min: minute, Rises: rises, At: turns(lat, lon, day, dark).UnixMilli()}
}

// nmAt is where a flight of the moments all is after so many minutes, in NM
// from its start: at its end from then on.
func nmAt(all []moment, minutes float64) float64 {
	i := slices.IndexFunc(all, func(m moment) bool { return m.Min >= minutes })

	switch i {
	case 0:
		return all[0].NM
	case -1:
		return all[len(all)-1].NM
	}

	a, b := all[i-1], all[i]

	return a.NM + (b.NM-a.NM)*(minutes-a.Min)/(b.Min-a.Min)
}

// placeAt is the position so far from the start of s, in NM.
func (s *sums) placeAt(far float64) (float64, float64) {
	i := 1
	for i < len(s.NM)-1 && s.NM[i] < far {
		i++
	}

	part := 0.0
	if long := s.NM[i] - s.NM[i-1]; long > tinyNM {
		part = min(max((far-s.NM[i-1])/long, 0), 1)
	}

	return partOf(&s.Way[i-1].Point, &s.Way[i].Point, part)
}

// under is a part of the way, in NM from the start, and the sky above it as the
// flight is there.
type under struct {
	span

	Sky *cloudsAt
}

// skies is the way of s, which is flown in a forecast, by what of that is above
// it: the clouds of the nearest hour. Next says what the hour the flight is in by
// then has, whose showers are those of the hour before each.
func (s *sums) skies(next bool) []under {
	// over is what a piece of the way is below.
	type over struct {
		At   corner
		Hour int
	}

	var (
		out     []under
		was     over
		moments = s.Flown.moments()
		all     = s.Pick.Air.Winds
		start   = float64(s.Pick.Air.Off.Unix())
	)

	for i := range s.Air.Pieces {
		p := &s.Air.Pieces[i]
		now := over{At: p.At, Hour: 0}

		hour, part := all.hour(start + minuteAt(moments, p.Middle)*secondsPerMinute)
		if now.Hour = hour + whole(part); next {
			now.Hour = hour + 1
		}

		if i > 0 && now == was {
			out[len(out)-1].To = p.End

			continue
		}

		from := 0.0
		if i > 0 {
			from = out[len(out)-1].To
		}

		out = append(out, under{
			From: from, To: p.End, Sky: &all.Clouds[now.At][now.Hour],
		})
		was = now
	}

	return out
}

// clouds are those on the way of s, and where it is 0 °C: none in still air.
func (s *sums) clouds() ([]CloudBand, ZeroLine) {
	var (
		bands []CloudBand
		zero  ZeroLine
	)

	if s.Air == nil {
		return bands, zero
	}

	for _, one := range s.skies(false) {
		for _, band := range one.Sky.bands() {
			band.From, band.To = tenth(one.From), tenth(one.To)
			bands = append(bands, band)
		}

		zero.NM = append(zero.NM, tenth((one.From+one.To)/2)) //nolint:mnd // the middle
		zero.Ft = append(zero.Ft, one.Sky.zero())
	}

	return bands, zero
}

// zero is where it is 0 °C above the ground, nil where it is colder down there,
// or nobody knows.
func (c *cloudsAt) zero() *int {
	if c.ZeroFt == nil || c.GroundFt != nil && *c.ZeroFt <= *c.GroundFt {
		return nil
	}

	return new(whole(*c.ZeroFt))
}
