package webplan

import (
	"cmp"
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
	Point *flightplan.Point
	// Ident, Match and Small are as in candidate.
	Ident string
	Match match
	Small bool
	// NM is how far it is from the point before, 0 without one, and Away that with
	// how much longer it makes the way to the next, by which the nearest is the
	// likeliest.
	NM, Away float64
	// IsFar is whether it is further off than most are meant, and IsField whether it
	// is an airfield for the first point.
	IsFar, IsField bool
}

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

		out.Found = p.suggested(arg.Before[:from], word, arg.After)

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
// first, none where it is the only one already.
func (p *Planner) suggested(before, word, after string) []Suggestion {
	want := newSought(word)
	if len(want.Code) < leastCode || strings.HasPrefix(typedDirect, want.Code) ||
		plainRE.MatchString(want.Code) {
		return nil
	}

	from, onward := p.readText(before).Points, p.readText(after).Points

	out := p.readable(p.likeliest(&want, from, onward), before, after, len(from))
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
			return o.Point.isSame(&one.Point)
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
// way, then as of a search, and the nearest of those alike. Of those far off only
// a code is meant.
func (p *Planner) likeliest(want *sought, from, onward []RoutePoint) []suggestion {
	var all []suggestion

	p.eachPoint(func(one *place) {
		how := want.matches(one.Code, one.Name)
		if how == noMatch {
			return
		}

		s := suggestion{
			Point: filePoint(one.Lat, one.Lon, one.Kind),
			Ident: cmp.Or(one.Code, one.Name), Match: how, Small: one.Small,
			NM: 0, Away: 0, IsFar: false,
			IsField: len(from) == 0 && one.Kind == PointAerodrome,
		}
		p.place(&s, from, onward)
		s.Match = how.from(how == matchCode && one.sharesCode(), s.Away)

		if !s.IsFar || how == matchCode || how == matchCodeStart {
			all = append(all, s)
		}
	})

	slices.SortStableFunc(all, func(a, b suggestion) int {
		return cmp.Or(
			compareBools(b.IsField, a.IsField), compareBools(a.IsFar, b.IsFar),
			cmp.Compare(a.Match, b.Match), compareBools(a.Small, b.Small),
			cmp.Compare(a.Away, b.Away),
		)
	})

	return all[:min(len(all), maxTried)]
}

// place says how far s is from the way, which has the points from before it and
// the points onward behind it, and without any from the start of the last
// flight.
func (p *Planner) place(s *suggestion, from, onward []RoutePoint) {
	between := slices.Clone(from[max(len(from)-1, 0):])
	between = append(between, onward[:min(len(onward), 1)]...)

	if n := len(p.flights); len(between) == 0 && n > 0 {
		start := p.flights[n-1].Routes[0].start()
		between = []RoutePoint{{Lat: start.Lat, Lon: start.Lon}}
	}

	if len(between) == 0 {
		return
	}

	s.Away = position.DistanceM(between[0].Lat, between[0].Lon, s.Point.Lat, s.Point.Lon) /
		position.MetersPerNM
	s.IsFar = s.Away > farthestNM

	if len(from) > 0 {
		s.NM = s.Away
	}

	if len(between) == minPoints {
		_, more := leastDetour(s.Point, between)
		s.Away += more
		s.IsFar = more > farthestNM
	}
}
