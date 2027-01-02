package webplan

import (
	"cmp"
	"math"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// While a pilot types a route as text the page suggests the points that the word
// at the cursor may become, as the search for a point does, see find.go, but
// only those that the route is read with then, see paste.go.

const (
	// maxSuggested is how many are suggested: fewer than found in a sheet of their
	// own, as they cover what stands below the field.
	maxSuggested = 4
	// maxTried is how many of the likeliest are tried for that.
	maxTried = 3 * maxSuggested
	// typedDirect is what most parts two points with: none begins with it while it
	// is typed.
	typedDirect = "DCT"
)

// suggestion is a point that a word may become.
type suggestion struct {
	// likely has as Off how far it is from the point before with how much longer it
	// makes the way to the next.
	likely

	Point *flightplan.Point
	// Ident is as in candidate.
	Ident string
	// NM is how far it is from the point before, 0 without one.
	NM float64
	// IsFar is whether it is further off than most are meant, and IsStart whether it
	// is an airfield for the first point.
	IsFar, IsStart bool
}

// group is which of those that are told apart first s is of.
func (s *suggestion) group() [2]bool { return [2]bool{s.IsStart, s.IsFar} }

// suggest answers suggest.
func (p *Planner) suggest(arg SuggestArg) (Suggestions, error) {
	out := Suggestions{Found: nil}

	if len(arg.Before)+len(arg.After) > maxText || !endsWord(arg.After) {
		return out, nil
	}

	from := 0
	if all := betweenRE.FindAllStringIndex(arg.Before, -1); len(all) > 0 {
		from = all[len(all)-1][1]
	}

	for {
		word := strings.TrimLeft(arg.Before[from:], "-.:/")
		from = len(arg.Before) - len(word)

		out.Found = p.suggested(arg.Before[:from], word, arg.After, arg.Country)

		// EDKB-EDFE.
		next := strings.IndexByte(word, '-')
		if len(out.Found) > 0 || next < 0 {
			return out, nil
		}

		from += next
	}
}

// endsWord reports whether no word goes on with text.
func endsWord(text string) bool {
	at := betweenRE.FindStringIndex(text)

	return text == "" || len(at) > 0 && at[0] == 0
}

// suggested are the points that word may become between the texts, the likeliest
// first for a pilot in the country, "" for not known, none where it is the only one
// already.
func (p *Planner) suggested(before, word, after, country string) []Suggestion {
	want := newSought(word)
	if len(want.Code) < leastCode || strings.HasPrefix(typedDirect, want.Code) ||
		plainRE.MatchString(want.Code) {
		return nil
	}

	from, onward := p.readText(before).Points, p.readText(after).Points

	out := p.readable(p.likeliest(&want, from, onward, country), before, after, len(from))
	if len(out) == 1 && strings.EqualFold(out[0].Before, before+word) {
		return nil
	}

	return out
}

// readable are the first of all that a route is read with between the texts, each
// once: not the last of the first points again, as many as before has.
func (p *Planner) readable(
	all []suggestion, before, after string, first int,
) []Suggestion {
	routes := make([][]string, len(all))
	for i := range all {
		routes[i] = wordsOf(before + all[i].Ident + after)
	}

	named := p.named(routes...)

	var out []Suggestion

	for i := range all {
		if len(out) == maxSuggested {
			break
		}

		one, ok := p.suggestedPoint(&all[i])
		if !ok || slices.ContainsFunc(out, func(o Suggestion) bool {
			return o.Point.hides(&one.Point)
		}) || !isNew(p.readWords(routes[i], named).Points, first, &one.Point) {
			continue
		}

		one.Before = before + all[i].Ident
		out = append(out, one)
	}

	return out
}

// isNew reports whether one is a point of a route read behind its first ones.
func isNew(read []RoutePoint, first int, one *RoutePoint) bool {
	return isAmong(read[min(first, len(read)):], one)
}

// suggestedPoint is s as the page is told of it, and whether it is one: a
// heliport on an airfield is called by that, see foundPoint.
func (p *Planner) suggestedPoint(s *suggestion) (Suggestion, bool) {
	name := p.pointOf(s.Point)

	return Suggestion{
		Point: RoutePoint{
			Own: nil, Lat: s.Point.Lat, Lon: s.Point.Lon, Kind: name.Kind,
			ID: cmp.Or(name.ID, s.Ident), Coded: name.Coded, Name: name.Name,
			LevelFt: 0, FlightLevel: false, LevelAtEnd: false, NM: tenth(s.NM),
		},
		Before: "",
	}, !s.Small || name.ID == s.Ident
}

// likeliest are the points that want may begin, between those from before it and
// those onward behind it: an airfield as the first point, then those near the
// way, then as of a search. Of those far off only a code is meant. Where nothing
// says what is near, those of the country come first.
func (p *Planner) likeliest(
	want *sought, from, onward []RoutePoint, country string,
) []suggestion {
	var all []suggestion

	around, isAsked := p.nearWord(from, onward)

	var home *RoutePoint
	if len(around) == 0 {
		home = p.places.middleOf(country)
	}

	// Those beside the word aren't meant again, but one before may be, as of a round
	// trip.
	beside := slices.Concat(from[max(len(from)-1, 0):], onward[:min(len(onward), 1)])

	p.eachPoint(func(one *place) {
		how := want.matches(one)
		if how == noMatch {
			return
		}

		s := suggestion{
			Point: filePoint(one.Lat, one.Lon, one.Kind), Ident: cmp.Or(one.Code, one.Name),
			NM: 0, IsFar: false, IsStart: len(from) == 0 && one.Kind == PointAerodrome,
		}
		s.likely = likelyOf(one, how, how == matchCode && one.sharesCode(),
			s.place(around, len(from) > 0))
		// Another day's flight says what is near, but not that nothing else is meant.
		s.IsFar = s.IsFar && isAsked
		s.Here = one.isAmong(beside)

		if len(around) == 0 {
			s.anywhere(one, country, home)
		}

		if !s.IsFar || how == matchCode || how == matchCodeStart {
			all = append(all, s)
		}
	})

	sortLikeliest(all, len(around) > 0)

	return all[:min(len(all), maxTried)]
}

// sortLikeliest puts the likeliest first. The airfields for the first point come
// before all others, however near these are, and those far off behind, however near
// to the point before; isNear is whether anything says what is near.
func sortLikeliest(all []suggestion, isNear bool) {
	near := map[[2]bool]float64{}

	for _, group := range [][2]bool{{false, false}, {false, true}, {true, false}, {true, true}} {
		if !isNear {
			near[group] = math.Inf(1)

			continue
		}

		near[group] = nearNM(all, func(one *suggestion) *likely {
			if one.group() != group {
				return nil
			}

			return &one.likely
		})
	}

	slices.SortStableFunc(all, func(a, b suggestion) int {
		return cmp.Or(
			compareBools(b.IsStart, a.IsStart), compareBools(a.IsFar, b.IsFar),
			compareLikely(&a.likely, &b.likely, near[a.group()]),
		)
	})
}

// middleOf is where about the middle of a country is, by the medians of its airfields,
// nil for one without any.
func (a *places) middleOf(country string) *RoutePoint {
	if a == nil || country == "" {
		return nil
	}

	var lats, lons []float64

	for i := range a.All {
		if one := &a.All[i]; one.Country == country {
			lats, lons = append(lats, one.Lat), append(lons, one.Lon)
		}
	}

	if len(lats) == 0 {
		return nil
	}

	slices.Sort(lats)
	slices.Sort(lons)

	return &RoutePoint{Lat: lats[len(lats)/2], Lon: lons[len(lons)/2]}
}

// anywhere says how likely a field is meant by a pilot in a country, "" for not
// known, with its middle, where nothing says what is near: most are at home, then
// within a flight of that, and elsewhere those of an airport with reports. Even the
// whole code of one abroad may be the start of a name at home, e.g. SIEG, in Brazil,
// that of Siegerland.
func (l *likely) anywhere(field *place, country string, home *RoutePoint) {
	const abroad, farOff = 1, 2

	if !l.IsField {
		return
	}

	l.Minor = !field.Reports

	if home == nil {
		if l.Minor {
			l.Strange = abroad
		}

		return
	}

	l.Off = position.DistanceM(home.Lat, home.Lon, field.Lat, field.Lon) / position.MetersPerNM

	if field.Country == country {
		return
	}

	l.Match = max(l.Match, matchCodeStart)
	l.Strange = abroad

	if l.Off > farthestNM {
		l.Strange += farOff
	}

	if l.Minor {
		l.Strange++
	}
}

// nearWord are the points that a word is near to between the points from before it and
// those onward behind it: the one before and the next. Without any it is where the
// last flight open leaves from, else the last airfield of the files opened on
// another day, for which it isn't true, and none for neither.
func (p *Planner) nearWord(from, onward []RoutePoint) ([]RoutePoint, bool) {
	between := slices.Concat(from[max(len(from)-1, 0):], onward[:min(len(onward), 1)])
	if len(between) > 0 {
		return between, true
	}

	if n := len(p.flights); n > 0 {
		start := p.flights[n-1].Routes[0].start()

		return []RoutePoint{{Lat: start.Lat, Lon: start.Lon}}, true
	}

	for _, one := range slices.Backward(p.known.Points) {
		if one.Kind == PointAerodrome {
			return []RoutePoint{{Lat: one.Lat, Lon: one.Lon}}, false
		}
	}

	return nil, false
}

// place says how far s is from the way around it, which has a point before it or
// not. It returns what s has as Off.
func (s *suggestion) place(around []RoutePoint, hasBefore bool) float64 {
	if len(around) == 0 {
		return 0
	}

	away := position.DistanceM(around[0].Lat, around[0].Lon, s.Point.Lat, s.Point.Lon) /
		position.MetersPerNM
	s.IsFar = away > farthestNM

	if hasBefore {
		s.NM = away
	}

	if len(around) == minPoints {
		_, more := leastDetour(s.Point, around)
		s.IsFar = more > farthestNM

		return away + more
	}

	return away
}
