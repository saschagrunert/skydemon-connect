package distances

import (
	"math"
	"slices"
)

// The general rules, for what a handbook has no figure for, in percent of
// the distance so far.
const (
	percent = 100
	// The standard temperature at sea level, and how much cooler it is each
	// 1000 ft up.
	isaC       = 15
	isaCPer1kf = 1.98
	kiloFt     = 1000
	// overISA is for each degree above the standard temperature.
	overISA = 1
	// slopeAll is for each 1 % of slope against, and grassAll for grass.
	slopeAll = 10
	grassAll = 20
	// A tailwind is 10 % for each 2 kt, and more than tailMost kt no figure.
	tailPerKt = 5
	tailMost  = 10
	// steepest is the most of a slope against that there is a figure for, in
	// percent: no rule is known to hold beyond, and to count less is short.
	steepest = 3
	// Half of a headwind is counted, and one and a half times a tailwind.
	headCounted = 0.5
	tailCounted = 1.5
	// What is advised is so much of what is needed, the UK CAA's.
	advisedTakeoff = 1.33
	advisedLanding = 1.43
	// tenths are what a slope is told in, see slopeText.
	tenths = 10
	// tenM is what lengths are rounded to.
	tenM = 10
	// halfKg is what a mass above the table's highest may be rounded by.
	halfKg = 0.5
	// tiny is what a sum may be off by its floating point.
	tiny = 1e-9
	// fine are the parts that a tenth is told in, see micro.
	fine = 1e6
)

// altitudeSteps are the general rule's percents for each 1000 ft of pressure
// altitude, each up to an altitude.
func altitudeSteps() [][2]float64 {
	return [][2]float64{{1000, 10}, {3000, 13}, {math.Inf(1), 18}}
}

// onState is what the state of a runway adds to the whole, in percent.
func onState(state State, landing, grass bool) float64 {
	const (
		wetGrass, wetPaved      = 20, 15
		water, wetSnow, drySnow = 30, 50, 25
	)

	switch state {
	case Wet:
		switch {
		case grass:
			return wetGrass
		case landing:
			return wetPaved
		}
	case Water:
		return water
	case WetSnow:
		return wetSnow
	case DrySnow:
		return drySnow
	case Dry:
	}

	return 0
}

// conditions are what a sum is worked out for.
type conditions struct {
	Kg, PressureFt, TempC float64
	// HeadKt is the headwind as it blows, below 0 from behind, 0 for none or
	// not known.
	HeadKt float64
	Grass  bool
	// UpPercent is how much the runway rises, 0 also for not known.
	UpPercent float64
	State     State
}

// sum is a distance as it is added up, in the table's units. Roll is 0 for
// not known.
type sum struct {
	Over, Roll float64
	metres     float64
	steps      []Step
}

// add makes the distance times longer, and says so by text.
func (s *sum) add(text string, times float64) { s.set(text, s.Over*times, s.Roll*times) }

// set makes the distance over and roll: a step that changes nothing isn't
// told.
func (s *sum) set(text string, over, roll float64) {
	change := s.whole(over) - s.whole(s.Over)
	s.Over, s.Roll = over, roll

	if change != 0 {
		s.steps = append(s.steps, Step{Text: text, M: change})
	}
}

// whole is a distance to the whole metre.
func (s *sum) whole(d float64) int { return int(math.Round(d * s.metres)) }

// upTen is a distance in metres, up to the next 10 m.
func (s *sum) upTen(d float64) int { return upTen(d * s.metres) }

func upTen(m float64) int { return int(math.Ceil(micro(m/tenM))) * tenM }

func downTen(m float64) int { return int(math.Floor(micro(m/tenM))) * tenM }

// micro is x without what its floating point is off, so that 800 m aren't
// rounded up to 810.
func micro(x float64) float64 { return math.Round(x*fine) / fine }

// counted is what is counted of a headwind, below 0 from behind: half of it,
// or one and a half times, unless t has that in its factors.
func (t *table) counted(headKt float64) float64 {
	switch {
	case t.WindCounted:
		return headKt
	case headKt > 0:
		return headKt * headCounted
	}

	return headKt * tailCounted
}

// sum is what t needs for task at c, of which counted is the wind to count:
// before what the table is made longer by, see figures.More. Without a
// figure the text says why.
func (t *table) sum(task Op, c *conditions, counted float64) (*sum, string) {
	f := t.of(task)

	bad := against(task, c.UpPercent)
	if math.Round(bad*tenths)/tenths > steepest {
		return nil, slopeText(c.UpPercent) + tooSteep
	}

	s, reason := t.look(f, c)
	if reason != "" {
		return nil, reason
	}

	s.general(f, c)

	times, ok := f.wind(s.Over, counted)
	if !ok {
		return nil, tooMuchTail
	}

	if c.HeadKt > 0 && f.Wind == nil {
		s.notCounted(headKtText(c.HeadKt))
	} else {
		s.add(t.windText(c.HeadKt), times)
	}

	if c.Grass {
		s.grass(f)
	}

	s.slope(f, c.UpPercent, bad)
	s.state(task, c)

	return s, ""
}

// grass adds what grass makes the roll longer, or the whole.
func (s *sum) grass(f *figures) {
	more := s.Over * grassAll / percent
	if s.Roll > 0 && f.Grass != nil {
		more = s.Roll * *f.Grass / percent
	}

	roll := s.Roll
	if roll > 0 {
		roll += more
	}

	s.set("Grass", s.Over+more, roll)
}

// against is how much a slope of upPercent is against task: uphill for a
// takeoff, downhill for a landing, below 0 for one that helps.
func against(task Op, upPercent float64) float64 {
	if task == Landing {
		return -upPercent
	}

	return upPercent
}

// slope adds what a slope of upPercent does, bad of it against, see against.
// For one that helps nothing is taken off.
func (s *sum) slope(f *figures, upPercent, bad float64) {
	each := float64(slopeAll)
	if f.Slope != nil {
		each = *f.Slope
	}

	if bad > 0 {
		s.add("Slope "+slopeText(upPercent), 1+bad*each/percent)
	}
}

// state adds what lies on the runway.
func (s *sum) state(task Op, c *conditions) {
	more := onState(c.State, task == Landing, c.Grass)
	if more == 0 {
		if c.State == Wet {
			s.steps = append(s.steps, Step{Text: "Wet: no figure for a takeoff, not counted"})
		}

		return
	}

	s.add(stateStep(c.State, more), 1+more/percent)
}

// notCounted tells of a headwind that isn't, unless it is hardly one.
func (s *sum) notCounted(wind string) {
	if wind != "" {
		s.steps = append(s.steps, Step{Text: wind + ", not counted: no figure for it"})
	}
}

// spot is where conditions are in a table.
type spot struct {
	// Masses and Fts are the table's, and Mass, Ft and Temp between which of
	// its rows and columns they are.
	Masses, Fts    []float64
	Mass, Ft, Temp []part
	// counted are they as they count, at least those of the first row.
	counted conditions
	// byFt and byTemp are that the table has altitudes and temperatures, the
	// others what is above its last.
	byFt, byTemp              bool
	overMass, overFt, overTmp bool
}

// look is what the table itself has at c, linear between its rows and
// columns: below them the first counts, above them there is no figure, and
// the text says so.
func (t *table) look(f *figures, c *conditions) (*sum, string) {
	here := t.spot(f, c)
	if here.overMass || here.overFt || here.overTmp {
		return nil, t.above(c, here.overMass, here.overFt, here.overTmp)
	}

	over, ok := here.at(f, func(r *row) []*float64 { return r.Over })
	roll, both := here.at(f, func(r *row) []*float64 { return r.Roll })

	// Only an own figure has no distance on the ground.
	if !ok || !both && !t.own {
		return nil, t.above(c, false, here.byFt, here.byTemp)
	}

	out := &sum{Over: over, Roll: roll, metres: t.metres()}
	out.steps = []Step{{
		Text:  t.looked(f.Setting, &here.counted, here.byFt, here.byTemp),
		M:     out.whole(over),
		Total: true,
	}}

	return out, ""
}

// at is the distance of f's cells at s: 0 and not ok where one of those that
// count is left out.
func (s *spot) at(f *figures, cells func(r *row) []*float64) (float64, bool) {
	all := 0.0

	for _, m := range s.Mass {
		for _, a := range s.Ft {
			line := cells(f.row(s.Masses[m.at], s.Fts[a.at]))

			for _, col := range s.Temp {
				share := m.share * a.share * col.share

				switch {
				case share <= 0:
				case line[col.at] == nil:
					return 0, false
				default:
					all += share * *line[col.at]
				}
			}
		}
	}

	return all, true
}

// spot is where c is in f, one of t's.
func (t *table) spot(f *figures, c *conditions) *spot {
	here := &spot{
		Masses:  axis(f.Rows, func(r *row) float64 { return r.Mass }),
		Fts:     axis(f.Rows, func(r *row) float64 { return r.Ft }),
		Ft:      []part{{share: 1}},
		Temp:    []part{{share: 1}},
		counted: *c,
	}
	// Of a table of one altitude, or without temperatures, general counts the
	// rest.
	here.byFt, here.byTemp = len(here.Fts) > 1, len(f.Temps) > 0

	// The rounding of a mass is no more of it. An own figure without a mass
	// is for any.
	weight := c.Kg
	if most := here.Masses[len(here.Masses)-1] * t.kg(); weight > most && weight <= most+halfKg ||
		t.own && most == 0 {
		weight = most
	}

	here.counted.Kg = max(weight, here.Masses[0]*t.kg())

	var ok bool

	here.Mass, ok = between(here.Masses, weight/t.kg())
	here.overMass = !ok

	if here.byFt {
		here.counted.PressureFt = max(c.PressureFt, here.Fts[0])
		here.Ft, ok = between(here.Fts, c.PressureFt)
		here.overFt = !ok
	}

	if here.byTemp {
		here.counted.TempC = max(c.TempC, f.Temps[0])
		here.Temp, ok = between(f.Temps, c.TempC)
		here.overTmp = !ok
	}

	return here
}

// general adds what f has no rows or columns for.
func (s *sum) general(f *figures, c *conditions) {
	above := max(c.PressureFt, 0)

	if !slices.ContainsFunc(f.Rows, func(r row) bool { return r.Ft != f.Rows[0].Ft }) {
		more, from := 0.0, 0.0
		for _, step := range altitudeSteps() {
			more += max(min(above, step[0])-from, 0) / kiloFt * step[1]
			from = step[0]
		}

		s.add("Altitude", 1+more/percent)
	}

	if len(f.Temps) == 0 {
		s.add(
			"Temperature, "+tempText(c.TempC),
			1+max(c.TempC-(isaC-isaCPer1kf*above/kiloFt), 0)*overISA/percent,
		)
	}
}

// wind is what counted does to a distance of over, in the table's units:
// not ok is more from behind than there is a figure for. A headwind counts
// at most as the strongest that is drawn, and not at all without a figure.
func (f *figures) wind(over, counted float64) (float64, bool) {
	w := f.Wind

	switch {
	case counted < 0 && (w == nil || counted < w.Kt[0] || w.Kt[0] > 0):
		return 1 - counted*tailPerKt/percent, counted >= -tailMost
	case w == nil || counted == 0:
		return 1, true
	}

	// Without wind the factor is 1.
	kts := append([]float64{0}, w.Kt...)
	slices.Sort(kts)

	times := 0.0

	parts, _ := between(kts, min(counted, kts[len(kts)-1]))
	for _, k := range parts {
		times += k.share * w.times(kts[k.at], over)
	}

	return times, true
}

// times is the factor of one of the winds that are drawn, or 0, for a
// distance of over, between those it is drawn for.
func (w *windRule) times(kt, over float64) float64 {
	drawn := slices.Index(w.Kt, kt)
	if drawn < 0 {
		return 1
	}

	overs := make([]float64, 0, len(w.At))
	for _, at := range w.At {
		overs = append(overs, at.Over)
	}

	times := 0.0

	parts, _ := between(overs, min(over, overs[len(overs)-1]))
	for _, o := range parts {
		times += o.share * w.At[o.at].Times[drawn]
	}

	return times
}

// part is how much of the value at an index counts.
type part struct {
	at    int
	share float64
}

// between are the two of values, ascending, that x is between, and how much of
// each counts: the first alone below it. Not ok is above the last, and what is
// no number.
func between(values []float64, x float64) ([]part, bool) {
	last := len(values) - 1

	switch {
	case x <= values[0]:
		return []part{{at: 0, share: 1}}, true
	case x > values[last]+tiny || math.IsNaN(x):
		return nil, false
	}

	for i, to := range values {
		if x <= to {
			share := (x - values[i-1]) / (to - values[i-1])

			return []part{{at: i - 1, share: 1 - share}, {at: i, share: share}}, true
		}
	}

	return []part{{at: last, share: 1}}, true
}

// pressureFt is the pressure altitude of an elevation at a QNH.
func pressureFt(elevationFt, qnh float64) float64 {
	const scale, standard, power = 145366.45, 1013.25, 0.190284

	return elevationFt + scale*(1-math.Pow(qnh/standard, power))
}

// known reports whether x is a number, given whether there is one.
func known(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

func given(x *float64) bool { return x != nil && known(*x) }

func givenQNH(x *float64) bool { return given(x) && *x > 0 }

func givenKg(x float64) bool { return known(x) && x > 0 }

// finite is x, 0 for no number.
func finite(x float64) float64 {
	if !known(x) {
		return 0
	}

	return x
}

func metres(x float64) int { return int(finite(x)) }
