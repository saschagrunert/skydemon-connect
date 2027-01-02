package webplan

import (
	"cmp"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// skydemon answers skydemon. The file is the one of the route picked, with
// what is picked otherwise put into it, see planned.rewrite; one of several
// routes is alone in it then, as SkyDemon opens the one it was saved with.
func (p *Planner) skydemon(arg FlightArg) (SkyDemonFile, []byte, error) {
	// The same file in any air: what that changes isn't in it.
	picked, err := p.pickOf(arg.Flight, arg.Picks, nil)
	if err != nil {
		return SkyDemonFile{}, nil, err
	}

	return picked.skydemon()
}

// skydemon is k as a file for SkyDemon, see Planner.skydemon.
func (k *pick) skydemon() (SkyDemonFile, []byte, error) {
	r, want := k.Route, k.wanted()
	same := k.asOpened(want)
	out := SkyDemonFile{
		Name:          fileName(baseName(r.File.Head.Name), "", routeExt),
		Same:          same,
		WholeAircraft: r.Head.Aircraft.From != nil && *r.Head.Aircraft.From == AircraftFromRoute,
		SimulatorOnly: r.simulatorOnly() || k.Craft != nil && k.Craft.Head.SimulatorOnly,
	}

	if same {
		return out, r.Data, nil
	}

	data, whole, err := r.handedOver(want)
	if err == nil && r.File.isMade() {
		data, err = unmarked(data)
	}

	if err != nil {
		return SkyDemonFile{}, nil, about(r.File.Head.Name, problem(ProblemChanged, err.Error()))
	}

	out.WholeAircraft = whole
	out.Name = k.fileName(cmp.Or(r.simMark(), k.Craft.simMark()))

	return out, data, nil
}

// asOpened reports whether the file of k's route is what w wants, as the
// pilot has it: one of a SimBrief plan, or one the page made, he has none of.
// Of several routes that is so for another one than planned only where the file
// opens with it.
func (k *pick) asOpened(w *wanted) bool {
	r := k.Route
	was := r.Route

	return r.File.SimBrief == nil && !r.File.isMade() && w.Craft == nil &&
		sameLevels(w.Route, was) && w.Route.CruiseProfile == was.CruiseProfile &&
		slices.Equal(w.Route.Loads, was.Loads) &&
		(!w.Alone || was.Selected || !slices.Contains(k.Changed, QuestionRoute))
}

// sameLevels reports whether two routes of the same points have the same
// altitudes.
func sameLevels(a, b *flightplan.Route) bool {
	return a.LevelFt == b.LevelFt && a.FlightLevel == b.FlightLevel &&
		slices.Equal(a.Points, b.Points)
}

// wanted is what the file handed over is to have.
func (k *pick) wanted() *wanted {
	r := k.Route
	out := &wanted{Route: k.asRoute(), Craft: nil, Alone: r.File.Head.Routes > 1}

	// The route keeps its own version of the aircraft, unless that lacks the
	// power picked.
	own := same(k.Craft, r.Craft) && hasCruise(r.Craft, k.Cruise)
	if k.otherCraft() && !own {
		out.Craft = k.Craft

		return out
	}

	out.Route.Aircraft, out.Route.Loads = r.Route.Aircraft, k.fileLoads()

	return out
}

// hasCruise reports whether c has a cruise profile of the name of cruise,
// or there is none.
func hasCruise(c *craft, cruise *flightplan.CruiseProfile) bool {
	return cruise == nil ||
		slices.ContainsFunc(c.Plane.Cruise, func(o flightplan.CruiseProfile) bool {
			return o.Name == cruise.Name
		})
}

// handedOver is r's file as w wants it, and whether it has the aircraft
// with it: the whole of it in the place of its name, as the files SkyDemon
// shares have it, so that it opens also where SkyDemon doesn't have the
// aircraft. It stays a name only where the aircraft isn't known, or where
// the route wouldn't be read the same with it, e.g. a load on a tank it has
// under another name as one on a seat: SkyDemon has the version these are
// of. A seat of another name doesn't keep it out.
func (r *planned) handedOver(w *wanted) ([]byte, bool, error) {
	if r.File.SimBrief != nil && w.Craft == nil {
		// It was made with the aircraft in it.
		data, err := r.rewrite(w)

		return data, r.Craft != nil, err
	}

	if w.Craft == nil && r.File.Craft == nil && r.Craft != nil {
		with := *w
		with.Craft = r.Craft

		data, err := r.rewrite(&with)
		if err == nil {
			return data, true, nil
		}
	}

	data, err := r.rewrite(w)

	return data, w.Craft != nil || r.File.Craft != nil, err
}

// fileName is the name of a file made for k: its flight, and what is picked
// otherwise than planned, with what it says of the simulator, if anything.
func (k *pick) fileName(simMark string) string {
	head := &k.Flight.Head
	name := k.Route.title(head)

	var parts []string

	for _, question := range []Question{
		QuestionRoute, QuestionAltitude, QuestionPower, QuestionAircraft, changedLoads,
	} {
		if !slices.Contains(k.Changed, question) ||
			question == QuestionRoute && name != head.Title {
			// The title may name the route already.
			continue
		}

		if text := k.pickedText(question); text != "" {
			parts = append(parts, text)
		}
	}

	name = strings.TrimSpace(name + " " + k.Route.File.madeName(name))

	if len(parts) > 0 {
		between := " "
		if !head.From.Coded || !head.To.Coded {
			// The pilot's own name for it may be any.
			between = ", "
		}

		name += between + strings.Join(parts, ", ")
	}

	return fileName(name, simMark, routeExt)
}

// pickedText is what k has picked of a question in a file's name, "" for
// nothing to tell it by.
func (k *pick) pickedText(question Question) string {
	switch question {
	case QuestionAltitude:
		switch {
		case k.ShiftFt > 0:
			return feetText(k.ShiftFt) + " higher"
		case k.ShiftFt < 0:
			return feetText(-k.ShiftFt) + " lower"
		}

		return levelText(k.moved(0, LevelFeet))
	case QuestionPower:
		return k.Taken.Power
	case QuestionAircraft:
		return k.craftName()
	case changedLoads:
		return k.loadedText()
	case QuestionRoute:
		return routeNames(k.Flight.Routes)[slices.Index(k.Flight.Routes, k.Route)]
	}

	return ""
}
