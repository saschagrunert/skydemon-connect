package webplan

import (
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Where the models at an airfield disagree: only the finest counts, and the others
// are told where they make a difference on the runway taken. Once a METAR counts
// there nobody needs them any more.

// blows is a's wind as one that may count, by its model.
func (a *airfieldAir) blows() *blows {
	return &blows{
		Wind: *a.Wind, Any: false, Kt: a.Wind.Kt, Gust: a.gustKt(),
		Between: nil, By: a.Of.Name, Whose: a.Of.Name, Becomes: time.Time{},
	}
}

// spread is where the models disagree on the runway taken of out, whose sums are
// those of ask, for a pilot's limit of crosswind, 0 for none.
func (w *worst) spread(
	air *airfieldAir, out *PlanField, ask *distances.Field, figures *craftFigures,
) Spread {
	said := Spread{Across: []int{}, Words: []string{}}
	if air == nil || w.METAR != nil || len(out.Sums.Ends) == 0 ||
		out.Sums.Ends[0].CrossKt == nil {
		return said
	}

	taken, all := &out.Sums.Ends[0], []*blows{air.blows()}
	for _, one := range air.Others {
		all = append(all, one.blows())
	}

	across := make([]int, len(all))
	for i, one := range all {
		kt, _ := one.across(taken)
		across[i] = max(*kt, -*kt)
	}

	if least, most := slices.Min(across), slices.Max(across); most-least >= clearlyKt {
		said.Across = []int{least, most}
	}

	// What is over it already is said elsewhere.
	if limitKt := figures.CrossLimitKt; limitKt > 0 && out.OverCross[0] == nil {
		said.Words = append(said.Words, overLimit(all, taken, limitKt)...)
	}

	said.Words = append(said.Words, otherRunways(all, taken, ask, figures)...)

	return said
}

// overLimit are the words of the one of all that is the most across the runway
// taken, nil where that isn't over the pilot's limit.
func overLimit(all []*blows, taken *distances.EndSums, limitKt int) []string {
	most := slices.MaxFunc(all, func(a, b *blows) int {
		return a.mostAcross(taken) - b.mostAcross(taken)
	})
	if most.mostAcross(taken) <= limitKt {
		return nil
	}

	return []string{most.acrossWords(taken) + ", over your " + knots(limitKt)}
}

// otherRunways are the words of the models that favour another runway than the one
// that counts, the first of all, and than the one taken: none that is too short in
// their wind, as in bestOf.
func otherRunways(
	all []*blows, taken *distances.EndSums, ask *distances.Field, figures *craftFigures,
) []string {
	alone := *ask
	alone.Ends = slices.Clone(ask.Ends)

	for i := range alone.Ends {
		alone.Ends[i].Wind = nil
	}

	favoured := func(one *blows) string {
		alone.Wind = &one.Wind
		sums := figures.Sums(&alone)

		return bestOf(&alone, &sums)
	}

	var (
		runways []string
		models  = map[string][]string{}
		own     = favoured(all[0])
	)

	for _, one := range all[1:] {
		name := favoured(one)
		if name == "" || name == own || name == taken.Name ||
			!one.isClearlyAhead(alone.Ends, name, taken) {
			continue
		}

		if models[name] == nil {
			runways = append(runways, name)
		}

		models[name] = append(models[name], one.By)
	}

	out := make([]string, len(runways))

	for i, name := range runways {
		verb := " favours "
		if len(models[name]) > 1 {
			verb = " favour "
		}

		out[i] = prose.Listed(models[name]) + verb + name
	}

	return out
}

// isClearlyAhead reports whether b is clearly more from ahead on the end of a name
// than on the one taken: not on a runway beside it.
func (b *blows) isClearlyAhead(
	ends []distances.End, name string, taken *distances.EndSums,
) bool {
	i := slices.IndexFunc(ends, func(e distances.End) bool { return e.Name == name })
	there, _ := b.Wind.Ahead(ends[i].Course)
	here, _ := b.Wind.Ahead(taken.Course)

	return there-here >= clearlyKt
}
