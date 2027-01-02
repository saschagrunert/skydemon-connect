package webplan

import (
	"cmp"
	"math"
)

// How likely a point is what the pilot types, by which the search for a point
// and the suggestions in a route typed as text order theirs, see find.go and
// suggest.go: what is typed as a whole first, and of what only begins with it the
// points near the way, as the start of a name is typed for an airfield nearby more
// often than for one that begins with it hundreds of miles off.

const (
	// nearWithinNM is how much farther than the nearest a point that only begins
	// with what is typed may be to come before those farther off, however well
	// they match.
	nearWithinNM = 50
	// fieldNearerNM is how much nearer an airfield counts than it is where names
	// are compared: a radio aid of its name is beside it, or on it.
	fieldNearerNM = 5
)

// match is how well a point is what is typed, the best first.
type match int

const (
	matchCode match = iota
	matchName
	matchCodeStart
	matchNameStart
	matchWordStart
	noMatch
)

// isWhole reports whether all of the code or of the name is typed.
func (m match) isWhole() bool { return m < matchCodeStart }

// likely is what says how likely a point is.
type likely struct {
	Match match
	// Small is whether it is an airfield without runways.
	Small bool
	// Old is whether it is a radio aid that isn't known to be in service.
	Old bool
	// IsField is whether it is an airfield.
	IsField bool
	// Here is whether the route has it.
	Here bool
	// Off is how far off the way it is, in NM.
	Off float64
	// Strange is how unlikely it is meant by the country it is in, and Minor whether
	// it is an airfield without reports, where nothing says what is near.
	Strange int
	Minor   bool
}

// likelyOf is how likely one is, which matches so well and is so far off: a code
// that many share is as the start of one far off, and the name of a radio aid that
// may be no more as the start of one.
func likelyOf(one *place, how match, isShared bool, off float64) likely {
	out := likely{
		Match: how, Small: one.Small, Old: one.isOld(), IsField: one.Kind == PointAerodrome,
		Here: false, Off: off, Strange: 0, Minor: false,
	}

	switch {
	case isShared && off > sharedWithinNM:
		out.Match = max(how, matchCodeStart)
	case how == matchName && out.Old:
		out.Match = matchNameStart
	}

	return out
}

// isOld reports whether a is a radio aid that isn't known to be in service.
func (a *place) isOld() bool { return a.Kind == PointRadioAid && !a.Served }

// off is Off as it is compared.
func (l *likely) off() float64 {
	if l.IsField && l.Match != matchCode && l.Match != matchCodeStart {
		return l.Off - fieldNearerNM
	}

	return l.Off
}

// isBegun reports whether only the beginning of l is typed, and the route hasn't it:
// these are told apart by how near they are.
func (l *likely) isBegun() bool { return !l.Match.isWhole() && !l.Small && !l.Here }

// nearNM is how far off those are that count as near, of all but those that of has
// nil for, as they are told apart from the others before.
func nearNM[T any](all []T, of func(one *T) *likely) float64 {
	nearest := math.Inf(1)

	for i := range all {
		if one := of(&all[i]); one != nil && one.isBegun() {
			nearest = min(nearest, one.Off)
		}
	}

	return nearest + nearWithinNM
}

// compareLikely has the likelier of two first, by what counts as near.
func compareLikely(a, b *likely, near float64) int {
	return cmp.Or(
		cmp.Compare(min(a.Match, matchCodeStart), min(b.Match, matchCodeStart)),
		compareBools(a.Small, b.Small),
		compareBools(a.Here, b.Here),
		compareBools(a.isBegun() && a.Off > near, b.isBegun() && b.Off > near),
		compareBools(a.isBegun() && a.Old, b.isBegun() && b.Old),
		cmp.Compare(a.Strange, b.Strange),
		cmp.Compare(a.Match, b.Match),
		compareBools(a.Minor, b.Minor),
		cmp.Compare(a.off(), b.off()),
	)
}
