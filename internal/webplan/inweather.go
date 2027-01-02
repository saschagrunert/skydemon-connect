package webplan

import (
	"cmp"
	"slices"
)

// What of the forecast's weather a flight runs into, at its altitudes as it gets
// there: the clouds it is in, where they are below 0 °C, and showers. It is one
// coarse model's, so there is a mark for what it has, and none for what it lacks.

const (
	groundCAPE = "cape"
	unitCAPE   = "J/kg"

	// The WMO's codes of showers, of rain and of snow. Those of thunderstorms, from
	// codeThunder on, are the last.
	codeShowers     = 80
	codeStorm       = 82
	codeSnowShowers = 85
	// stormyCAPE is from which energy on, in J/kg, showers may be thunderstorms
	// where the code doesn't say so, and mostCAPE is more than there ever is.
	stormyCAPE = 1000
	mostCAPE   = 20000

	// icyFt is how high above 0 °C the clouds are still of water, in part: up to
	// about -20 °C.
	icyFt = 10000
)

// weatherKinds are the kinds, the worst first.
func weatherKinds() []WeatherKind {
	return []WeatherKind{WeatherThunder, WeatherIce, WeatherShowers, WeatherCloud}
}

// valueAt is a value of an hour, nil without.
func valueAt(values []*float64, hour int) *float64 {
	if len(values) == 0 {
		return nil
	}

	return values[hour]
}

// showersOf is what an hour has of showers, by its code and its CAPE, "" for none,
// and where nobody knows.
func showersOf(code, cape *float64) WeatherKind {
	if !within(code, codeShowers, mostCode) {
		return ""
	}

	switch what := whole(*code); {
	case what >= codeThunder:
		return WeatherThunder
	case what > codeStorm && what < codeSnowShowers:
		return ""
	case within(cape, stormyCAPE, mostCAPE):
		return WeatherThunder
	}

	return WeatherShowers
}

// weather is what s runs into, the worst first: none in still air.
func (s *sums) weather() []Weather {
	if s.Air == nil || s.Flown == nil {
		return nil
	}

	found := map[WeatherKind][]span{}

	for _, one := range s.skies(true) {
		if one.Sky.Falls != "" {
			found[one.Sky.Falls] = joinedSpans(found[one.Sky.Falls], one.span)
		}
	}

	found[WeatherCloud], found[WeatherIce] = s.inClouds()
	// Who flies by instruments may be in clouds.
	if s.Pick.Route.Head.Rules == RulesIFR {
		delete(found, WeatherCloud)
	}

	var out []Weather

	for _, kind := range weatherKinds() {
		one := Weather{Kind: kind, In: nil}
		for _, in := range gathered(found[kind]) {
			one.In = append(one.In, in.rounded())
		}

		if len(one.In) > 0 {
			out = append(out, one)
		}
	}

	return out
}

// inClouds is where s is in clouds, those without ice and those with it.
func (s *sums) inClouds() ([]span, []span) {
	var (
		plain, icy []span
		path       = s.heights()
	)

	for _, one := range s.skies(false) {
		for _, band := range one.Sky.bands() {
			low, high := float64(band.Base), float64(band.Top)
			clouds := one.flownIn(path, low, high)

			if zero := one.Sky.ZeroFt; zero != nil {
				cold := one.flownIn(path, max(low, *zero), min(high, *zero+icyFt))
				icy, clouds = append(icy, cold...), outside(clouds, cold)
			}

			plain = append(plain, clouds...)
		}
	}

	return plain, icy
}

// flownIn is where below u a flight is between two heights.
func (u *under) flownIn(path []heightAt, low, high float64) []span {
	if high <= low {
		return nil
	}

	c := crossing{
		Space: nil, NM: []float64{u.From, u.To}, Low: []float64{low, low},
		High: []float64{high, high},
	}

	return c.within(path)
}

// outside is what of spans isn't in others.
func outside(spans, others []span) []span {
	out := slices.Clone(spans)

	for _, other := range others {
		var left []span

		for _, one := range out {
			for _, part := range []span{
				{From: one.From, To: min(one.To, other.From)},
				{From: max(one.From, other.To), To: one.To},
			} {
				if part.To-part.From >= touchedNM {
					left = append(left, part)
				}
			}
		}

		out = left
	}

	return out
}

// gathered are spans in their order, those that touch as one.
func gathered(spans []span) []span {
	slices.SortFunc(spans, func(a, b span) int { return cmp.Compare(a.From, b.From) })

	var out []span
	for _, one := range spans {
		out = joinedSpans(out, one)
	}

	return out
}
