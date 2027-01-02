package distances

import (
	"math"
	"slices"
	"strconv"
	"strings"
)

// The wind's runway, as favouredRunway in internal/plugin/src/efb/runway.js
// picks it, which says so below the METAR: testdata/favoured.json has cases
// for both. Less wind than favoursKt favours none. Those with at most
// favoursTieKt less of it from ahead than the best, and a quarter, have
// nearly as much: of them those count that have favoursLong of the longest's
// length. A runway shorter than runwayMinM is a helipad.
const (
	favoursKt    = 5
	favoursTieKt = 3
	quarter      = 4
	favoursLong  = 0.9
	runwayMinM   = 150
	// opposite is how much the numbers of a runway's ends differ, a tenth of
	// halfTurn, and numbers how many there are.
	opposite = 18
	numbers  = 36
	halfTurn = 180
)

// along is the wind on e, its own or else its field's, from ahead and from the
// right, in knots: not ok is one, or a course, that isn't known.
func (e *End) along(field *Wind) (float64, float64, bool) { return e.in(field).along(e.Course) }

// in is the wind that counts on e, of its field's and its own.
func (e *End) in(field *Wind) *Wind {
	if e.Wind != nil {
		return e.Wind
	}

	return field
}

// Ahead is w on a runway of a true course, from ahead, below 0 from behind,
// in knots: not ok is a wind, or a course, that isn't known.
func (w *Wind) Ahead(course *float64) (float64, bool) {
	head, _, ok := w.along(course)

	return head, ok
}

// along is w on a runway of a true course: see End.along.
func (w *Wind) along(course *float64) (float64, float64, bool) {
	if w == nil || course == nil || !known(*course) {
		return 0, 0, false
	}

	by := (float64(w.Deg) - *course) * math.Pi / halfTurn

	return float64(w.Kt) * math.Cos(by), float64(w.Kt) * math.Sin(by), true
}

// Across is CrossKt in another wind, as in gusts.
func (e *EndSums) Across(wind *Wind) *int {
	_, cross, ok := wind.along(e.Course)
	if !ok {
		return nil
	}

	return new(int(math.Round(cross)))
}

// Usable is how much of e there is for op: past its displaced threshold for
// a landing, and no more than is declared.
func (e *End) Usable(task Op) float64 {
	usable, declared := e.LengthM, e.TakeoffM
	if task == Landing {
		usable, declared = e.LengthM-max(e.ThresholdM, 0), e.LandingM
	}

	if declared > 0 {
		return min(usable, declared)
	}

	return usable
}

// number is e's, 0 for none.
func (e *End) number() int {
	n, err := strconv.Atoi(strings.TrimSuffix(e.Name, e.side()))
	if err != nil || n < 1 || n > numbers {
		return 0
	}

	return n
}

// isOther reports whether e and other are the two ends of one runway.
func (e *End) isOther(other *End) bool {
	if e.Own || other.Own {
		return e.Own && other.Own
	}

	n, m := e.number(), other.number()

	return n > 0 && m > 0 && max(n, m)-min(n, m) == opposite &&
		math.Abs(e.LengthM-other.LengthM) < 1 && e.side() == otherSide(other.side())
}

// side is what follows e's number, e.g. "L".
func (e *End) side() string { return strings.TrimLeft(e.Name, "0123456789") }

// otherSide is a side as it is from the runway's other end.
func otherSide(side string) string {
	switch side {
	case "L":
		return "R"
	case "R":
		return "L"
	}

	return side
}

// taken is which of ends is taken for field, and why: need is what is needed
// on each, where it is known. ends isn't empty.
func taken(field *Field, ends []End, need func(i int) (int, bool)) (int, Why) {
	named := func(name string) int {
		return slices.IndexFunc(ends, func(e End) bool { return name != "" && e.Name == name })
	}

	if i := named(field.Pick); i >= 0 {
		return i, Picked
	}

	if i := slices.IndexFunc(ends, func(e End) bool { return e.Own }); i >= 0 {
		return betterEnd(field, ends, i, need), Typed
	}

	if i := named(field.Planned); i >= 0 {
		return i, Planned
	}

	if i := favoured(field, ends); i >= 0 {
		return i, ByWind
	}

	longest := 0
	for i := range ends {
		if ends[i].Usable(field.Op) > ends[longest].Usable(field.Op) {
			longest = i
		}
	}

	better := betterEnd(field, ends, longest, need)

	// Of the only runway, or of several as long, that says nothing.
	switch end := &ends[better]; {
	case end.isLongest(field.Op, ends):
		return better, Longest
	case end.isMostAhead(field.Wind, ends):
		return better, FromAhead
	}

	return better, NoneOfThem
}

// isLongest reports whether there are other runways than e's among ends, and
// each has less for task.
func (e *End) isLongest(task Op, ends []End) bool {
	others := slices.DeleteFunc(slices.Clone(ends), func(other End) bool {
		return other.Name == e.Name || other.isOther(e)
	})

	// A metre is none, as in isOther.
	return len(others) > 0 && !slices.ContainsFunc(others, func(other End) bool {
		return e.Usable(task)-other.Usable(task) < 1
	})
}

// isMostAhead reports whether the wind on e is from ahead, and on none of ends
// more so, as it is shown.
func (e *End) isMostAhead(field *Wind, ends []End) bool {
	most, _, _ := e.along(field)

	return e.isAhead(field) && !slices.ContainsFunc(ends, func(other End) bool {
		head, _, ok := other.along(field)

		return ok && math.Round(head) > math.Round(most)
	})
}

// isAhead reports whether the wind on e is from ahead, by a knot or more as it
// is shown.
func (e *End) isAhead(field *Wind) bool {
	head, _, ok := e.along(field)

	return ok && math.Round(head) > 0
}

// betterEnd is the end to take of the runway that has the one at i: that with
// more of the wind from ahead, else the one that needs more, as the wind may
// be from there, else the first. One without a figure needs the most.
func betterEnd(field *Field, ends []End, i int, need func(i int) (int, bool)) int {
	j := slices.IndexFunc(ends, func(e End) bool {
		return e.Name != ends[i].Name && e.isOther(&ends[i])
	})
	if j < 0 {
		return i
	}

	i, j = min(i, j), max(i, j)

	first, _, ok := ends[i].along(field.Wind)
	other, _, both := ends[j].along(field.Wind)

	// Straight across the two differ by their floating point only.
	if ok && both && math.Abs(first-other) > tiny {
		if other > first {
			return j
		}

		return i
	}

	needed, has := need(i)
	if more, too := need(j); has && (!too || more > needed) {
		return j
	}

	return i
}

// runways are f's ends, but for helipads.
func (f *Field) runways() []End {
	return slices.DeleteFunc(slices.Clone(f.Ends), func(e End) bool {
		return !e.Own && !(e.Usable(f.Op) >= runwayMinM)
	})
}

// Favoured is the name of the end that the wind favours at a field, whatever
// is picked or planned there, "" for none.
func Favoured(field *Field) string {
	ends := field.runways()
	if i := favoured(field, ends); i >= 0 {
		return ends[i].Name
	}

	return ""
}

// favoured is the one of ends that the wind favours, below 0 for none.
func favoured(field *Field, ends []End) int {
	type ahead struct {
		at     int
		head   float64
		metres int
	}

	var all []ahead

	for i := range ends {
		end := &ends[i]
		if wind := end.in(field.Wind); wind == nil || wind.Kt < favoursKt {
			continue
		}

		if head, _, _ := end.along(field.Wind); end.isAhead(field.Wind) {
			all = append(all, ahead{at: i, head: head, metres: nearTen(end.Usable(field.Op))})
		}
	}

	if len(all) == 0 {
		return -1
	}

	slices.SortStableFunc(all, func(a, b ahead) int {
		switch {
		case a.head > b.head:
			return -1
		case a.head < b.head:
			return 1
		}

		return 0
	})

	longer := func(a, b ahead) int { return a.metres - b.metres }
	most := all[0].head

	near := slices.DeleteFunc(slices.Clone(all), func(a ahead) bool {
		return a.head < most-min(favoursTieKt, most/quarter)
	})
	enough := float64(slices.MaxFunc(near, longer).metres) * favoursLong
	best := near[slices.IndexFunc(near, func(a ahead) bool { return float64(a.metres) >= enough })]

	// Of parallel ones the longest, of these the first.
	number := ends[best.at].number()
	if number == 0 {
		return best.at
	}

	return slices.MaxFunc(slices.DeleteFunc(all, func(a ahead) bool {
		return ends[a.at].number() != number
	}), longer).at
}

// nearTen is a length to the nearest 10 m, as the EFB app's runwayEnds has
// it, so that both pick the same.
func nearTen(m float64) int { return int(math.Floor(m/tenM+1.0/2)) * tenM }
