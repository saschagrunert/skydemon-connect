package balance

import (
	"cmp"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Answer is a flight's balance for the EFB app: Balance is nil where there is
// nothing to show, and Missing then why, a sentence, "" where that is nothing
// to tell either.
type Answer struct {
	Balance *Picture `json:"balance"`
	Missing string   `json:"missing"`
}

// Tone is how a verdict is to look, which its words say too.
type Tone string

// The tones of a verdict.
const (
	ToneOK   Tone = "ok"
	ToneWarn Tone = "warn"
	ToneBad  Tone = "bad"
)

// Picture is a balance as the EFB app draws and says it.
type Picture struct {
	State State `json:"state"`
	Tone  Tone  `json:"tone"`
	// Where and Says are the verdict: which limit or since when, and by how
	// much. Brief is it in two lines for a figure beside others, Note the
	// sentences below the opened table, and Warn what to say before the
	// takeoff, "" but for the state Outside.
	Where string    `json:"where"`
	Says  string    `json:"says"`
	Brief [2]string `json:"brief"`
	Note  string    `json:"note"`
	Warn  string    `json:"warn"`
	// Limit is the one that counts: the one the flight is nearest to or
	// beyond.
	Limit Limit `json:"limit"`
	// TopKg is what is too heavy to be above, the highest mass of Outline,
	// which starts at the foremost place of its foot, goes up the forward
	// limits, across the top and down the aft ones. Cut is whether it is cut
	// below what is of any use, so that its foot is no limit.
	TopKg   float64      `json:"topKg"`
	Cut     bool         `json:"cut"`
	Outline []ArmAndMass `json:"outline"`
	// Edge is the part of Outline that Limit is, upwards or to the rear, and
	// Ruler goes from where the flight is nearest to it, or the furthest
	// beyond it, to it.
	Edge  []ArmAndMass  `json:"edge"`
	Ruler [2]ArmAndMass `json:"ruler"`
	// Way is from the takeoff to the landing, a part for each time it goes
	// past a limit or back, and Rest from there until no fuel is left.
	Way  []Part       `json:"way"`
	Rest []ArmAndMass `json:"rest"`
	// The aircraft at the takeoff, at the landing and with empty tanks.
	Takeoff Place `json:"takeoff"`
	Landing Place `json:"landing"`
	NoFuel  Place `json:"noFuel"`
}

// Part is a part of a flight's way, Past a limit or not.
type Part struct {
	Past bool         `json:"past"`
	At   []ArmAndMass `json:"at"`
}

// Place is a place in an envelope with the forward and the aft limit at its
// mass. Out is whether it is outside, OutMM by its arm and OutKg by its mass.
type Place struct {
	Point

	Limits [2]int `json:"limits"`
	Out    bool   `json:"out"`
	OutMM  bool   `json:"outMm"`
	OutKg  bool   `json:"outKg"`
}

const (
	// footShare is how much of the envelope is left below the aircraft
	// without fuel, by what is above that, as below it no flight gets, so
	// that the way is drawn as large as may be. shownShare is how much of
	// the whole is left at least, also where that aircraft is near the top
	// or above it.
	footShare  = 0.18
	shownShare = 0.15
	// leastLeft is the least amount of fuel that isn't shown as 0.
	leastLeft = 0.05
	// leastUnusableKg is the least mass of fuel that counts as unusable:
	// less comes of rounding.
	leastUnusableKg = 0.001
	// minutesPerHour from which on a time is told in hours.
	minutesPerHour = 60
	// ends are how many a line has at least.
	ends = 2
	// namedPlaces is how many places a reason names.
	namedPlaces = 3
)

// Pictured is f's balance for the EFB app: of a flight of so many minutes,
// its fuel in unit.
func Pictured(f *Flight, minutes int, unit string) *Answer {
	b := Of(f)
	if b.State == Unknown {
		return &Answer{Missing: untold(b.Missing)}
	}

	if b.State == Tanks {
		// The furthest beyond first, as that is told as the worst: all in mm,
		// as the mass is the same in each order of the tanks.
		slices.SortStableFunc(b.Outside, func(a, b Breach) int { return cmp.Compare(b.By, a.By) })
	}

	limits, _ := envelopeOf(f.Plane)
	d := &drawing{Balance: b, Flight: f, Limits: limits, Minutes: minutes, Unit: unit}
	filled := f.loading()
	d.Way = filled.orders()[0]

	out := &Picture{State: b.State, Limit: d.limit()}
	d.say(out)
	d.draw(out)

	return &Answer{Balance: out}
}

// drawing is what a picture is made of.
type drawing struct {
	Balance *Balance
	Flight  *Flight
	Limits  *envelope
	// Way is the one that is shown, see loading.orders.
	Way     loading
	Minutes int
	Unit    string
}

// limit is the one that counts: the first the flight is beyond, by the tanks
// the furthest beyond, else the nearer one of the arms, as the weight has
// figures of its own.
func (d *drawing) limit() Limit {
	if len(d.Balance.Outside) > 0 {
		return d.Balance.Outside[0].Limit
	}

	return d.near().Limit
}

// near is the nearer one of the forward and the aft limit.
func (d *drawing) near() Margin {
	i := slices.IndexFunc(d.Balance.Room, func(m Margin) bool {
		return m.Limit == TooForward || m.Limit == TooAft
	})

	return d.Balance.Room[i]
}

// say puts the words into out.
func (d *drawing) say(out *Picture) {
	notes := []string{
		"Arms and limits as SkyDemon has them, the fuel taken from all tanks alike, " +
			"in still air.",
	}
	if d.Balance.Envelope.Lateral {
		notes = append(notes, "Arms across the aircraft aren't checked.")
	}

	switch d.Balance.State {
	case Outside:
		worst := d.Balance.Outside[0]
		since := d.since(*worst.Min)

		out.Tone, out.Where, out.Says = ToneBad, capital(since), beyondBy(worst)
		out.Brief = [2]string{"Outside", out.Says}
		out.Warn = "balance " + out.Says + " " + since
		notes = slices.Insert(notes, 0,
			"Change people, baggage or fuel in SkyDemon, then save the route again.")
	case Tanks:
		out.Tone, out.Where, out.Says = ToneWarn, "At worst, by tank", beyondBy(
			d.Balance.Outside[0],
		)
		out.Brief = [2]string{"Depends", "on the tanks"}
	case Later:
		first := d.Balance.Outside[0]
		out.Tone, out.Where, out.Says = ToneWarn, d.once(first.Left), capital(beyond(first.Limit))
		out.Brief = [2]string{"Inside", "until landing"}
	case Inside, Unknown:
		near := d.near()
		out.Tone, out.Where, out.Says = ToneOK, d.nearest(near), "On the limit"
		out.Brief = [2]string{"Inside", "on the limit"}

		if near.By > 0 {
			by := prose.Thousands(near.By) + " mm"
			out.Says, out.Brief[1] = by+" inside", "by "+by
		}
	}

	out.Note = strings.Join(append(d.others(), notes...), " ")
}

// since is since when a flight is outside: "at takeoff" of one that gets
// inside again on its way, not of one that is inside for less than half a
// minute first.
func (d *drawing) since(minute int) string {
	switch {
	case minute <= 0:
		// By turns inside and outside.
		parts := d.parts()
		if !parts[0].Past {
			parts = parts[1:]
		}

		if len(parts) > 1 {
			return "at takeoff"
		}

		return "from takeoff on"
	case minute >= d.Minutes:
		return "at landing"
	}

	return "after " + clock(minute)
}

// nearest is which limit a flight is nearest to, and when, but at the
// takeoff.
func (d *drawing) nearest(near Margin) string {
	words := capital(string(near.Limit)) + " limit"

	switch {
	case near.Min <= 0:
		return words
	case near.Min >= d.Minutes:
		return words + ", at landing"
	}

	return words + ", after " + clock(near.Min)
}

// once is when a flight that lands inside gets outside: with less than so
// much fuel, in whole numbers, rounded up as it is outside from there on. Of
// an aircraft with unusable fuel it says that this isn't counted, as the EFB
// app's pilot log counts it.
func (d *drawing) once(left float64) string {
	last, usable := "the last of the fuel", ""
	if d.Flight.FuelKg-d.Flight.UsableKg > leastUnusableKg {
		last, usable = "the last of the usable fuel", " usable"
	}

	if left < leastLeft {
		return "With " + last
	}

	return "With less than " + prose.Thousands(int(math.Ceil(left))) + " " + d.Unit + usable +
		" left"
}

// others are sentences of the limits passed besides the first one, and
// whether it depends on the tanks.
func (d *drawing) others() []string {
	if len(d.Balance.Outside) == 0 {
		return nil
	}

	var out, own, byTanks []string

	first, more := d.Balance.Outside[0], d.Balance.Outside[1:]
	if first.Tanks {
		out = append(out, "It depends on which tank is used first.")
	}

	for _, one := range more {
		words := beyondBy(one)
		if d.Balance.State == Later {
			words = beyond(one.Limit)
		}

		if one.Tanks && !first.Tanks {
			byTanks = append(byTanks, words)
		} else {
			own = append(own, words)
		}
	}

	if len(own) > 0 {
		out = append(out, "Also "+prose.Listed(own)+".")
	}

	if len(byTanks) > 0 {
		out = append(out, "By the tanks also "+prose.Listed(byTanks)+".")
	}

	return out
}

// draw puts the lines and the places into out.
func (d *drawing) draw(out *Picture) {
	landing, dry := d.Flight.BurnedKg, d.Flight.FuelKg

	out.TopKg = tenth(d.Limits.MostKg)
	out.Outline, out.Cut = d.outline()
	out.Edge = edgeOf(out.Outline, out.TopKg, out.Limit)
	out.Ruler = d.ruler(out.Limit)
	out.Way = d.parts()
	out.Rest = d.line(landing, dry)
	out.Takeoff, out.Landing, out.NoFuel = d.place(0), d.place(landing), d.place(dry)
}

// place is where the aircraft is with so much fuel burned.
func (d *drawing) place(burned float64) Place {
	there := d.Way.after(burned)
	near := d.Limits.nearest(there)
	stand := d.Limits.stand(there)
	arm := stand.isPast(sideForward) || stand.isPast(sideAft)
	mass := stand.isPast(sideHeavy) || stand.isPast(sideLight)

	return Place{
		Point: *there.shown(), Limits: [2]int{whole(near.Fore), whole(near.Aft)},
		Out: stand.isOut(), OutMM: arm, OutKg: mass,
	}
}

// isOut reports whether a place is beyond any side.
func (s standing) isOut() bool {
	return slices.ContainsFunc(s[:], func(one past) bool { return one.Shown > 0 })
}

// isPast reports whether a place is beyond this side.
func (s standing) isPast(side int) bool {
	return s[side].Shown > 0
}

// line is the way between two amounts of fuel burned, of two places at least,
// also where it is only one.
func (d *drawing) line(from, to float64) []ArmAndMass {
	out := slices.Compact(d.Way.line(from, to))
	if len(out) < ends {
		out = append(out, out[0])
	}

	return out
}

// parts are the way from the takeoff to the landing, cut where it passes a
// limit: where it is on one, not where it is no longer on the edge.
func (d *drawing) parts() []Part {
	over := func(burned float64) bool {
		at := d.Limits.stand(d.Way.after(burned))

		return slices.ContainsFunc(at[:], func(one past) bool { return one.By > 0 })
	}

	type run struct {
		Over, Past  bool
		First, Last float64
	}

	var runs []run

	for _, burned := range d.Limits.along(&d.Way, 0, d.Flight.BurnedKg) {
		now := d.Limits.stand(d.Way.after(burned))
		if beyond := over(burned); len(runs) == 0 || runs[len(runs)-1].Over != beyond {
			runs = append(runs, run{Over: beyond, Past: false, First: burned, Last: burned})
		}

		last := &runs[len(runs)-1]
		last.Past, last.Last = last.Past || now.isOut(), burned
	}

	var out []Part

	from := 0.0

	for i, one := range runs {
		// Until where it changes for good: a part on the edge alone is none.
		if i+1 < len(runs) && runs[i+1].Past == one.Past {
			continue
		}

		until := d.Flight.BurnedKg

		if i+1 < len(runs) {
			next := runs[i+1]
			if one.Over {
				until = farthest(next.First, one.Last, func(kg float64) bool { return !over(kg) })
			} else {
				until = farthest(one.Last, next.First, func(kg float64) bool { return !over(kg) })
			}
		}

		out = append(out, Part{Past: one.Past, At: d.line(from, until)})
		from = until
	}

	return out
}

// ruler is from where the flight is nearest to a limit, or the furthest
// beyond it, to that limit: up to the landing, but in the state Later after
// it.
func (d *drawing) ruler(limit Limit) [2]ArmAndMass {
	from, until := 0.0, d.Flight.BurnedKg
	if d.Balance.State == Later {
		from, until = until, max(d.Flight.UsableKg, until)
	}

	side := slices.IndexFunc([]int{sideForward, sideAft, sideHeavy, sideLight},
		func(side int) bool { return balanceLimit(side) == limit })
	_, when := d.Limits.closest(&d.Way, from, until)
	worst := d.Way.after(when[side])
	near := d.Limits.nearest(worst)
	tip := worst

	switch limit {
	case TooForward:
		tip.ArmMM = near.Fore
	case TooAft:
		tip.ArmMM = near.Aft
	case TooHeavy:
		tip.Kg = d.Limits.MostKg
	case TooLight:
		tip.Kg = d.Limits.LowestKg
	}

	return [2]ArmAndMass{worst.drawn(), tip.drawn()}
}

// outline is the envelope up to what is too heavy, and whether its foot is
// cut, see footShare: not where it would be cut in two there, nor where so
// little would be left that it has no height.
func (d *drawing) outline() ([]ArmAndMass, bool) {
	top, dry := d.Limits.MostKg, d.Way.after(d.Flight.FuelKg).Kg

	corners := make([]ArmAndMass, 0, len(d.Limits.Corners))
	for _, c := range d.Limits.Corners {
		corners = append(corners, ArmAndMass{c.ArmMM, c.Kg})
	}

	corners = clipped(corners, tenth(top), false)

	base := tenth(min(dry-(top-dry)*footShare, top-(top-d.Limits.LowestKg)*shownShare))
	if base > tenth(d.Limits.LowestKg) && base < tenth(top) {
		cut := upwards(clipped(corners, base, true))
		if len(atMass(cut, base)) == ends {
			return cut, true
		}
	}

	return upwards(corners), false
}

// clipped is what of a ring of corners is above a mass, or else below it.
func clipped(corners []ArmAndMass, massKg float64, above bool) []ArmAndMass {
	inside := func(c ArmAndMass) bool {
		return above && c[1] >= massKg || !above && c[1] <= massKg
	}

	var out []ArmAndMass

	for i, b := range corners {
		a := corners[(i+len(corners)-1)%len(corners)]
		if inside(a) != inside(b) {
			out = append(out, ArmAndMass{a[0] + (b[0]-a[0])*(massKg-a[1])/(b[1]-a[1]), massKg})
		}

		if inside(b) {
			out = append(out, b)
		}
	}

	return out
}

// upwards is a ring of corners to a tenth, each once, from the foremost one
// at its lowest mass up its forward side.
func upwards(corners []ArmAndMass) []ArmAndMass {
	out := make([]ArmAndMass, 0, len(corners))
	for _, c := range corners {
		out = append(out, spot{ArmMM: c[0], Kg: c[1]}.drawn())
	}

	out = slices.Compact(out)
	for len(out) > 1 && out[0] == out[len(out)-1] {
		out = out[:len(out)-1]
	}

	// Twice its area, above 0 where it goes up the aft side.
	area := 0.0

	for i, b := range out {
		a := out[(i+len(out)-1)%len(out)]
		area += a[0]*b[1] - b[0]*a[1]
	}

	if area > 0 {
		slices.Reverse(out)
	}

	first := slices.Index(out, slices.MinFunc(out, func(a, b ArmAndMass) int {
		return cmp.Or(cmp.Compare(a[1], b[1]), cmp.Compare(a[0], b[0]))
	}))

	return slices.Concat(out[first:], out[:first])
}

// atMass are the corners of an outline at a mass.
func atMass(outline []ArmAndMass, massKg float64) []ArmAndMass {
	return slices.DeleteFunc(
		slices.Clone(outline),
		func(c ArmAndMass) bool { return c[1] != massKg },
	)
}

// edgeOf is the part of an outline, up to topKg, that a limit is, see
// Picture.Outline.
func edgeOf(outline []ArmAndMass, topKg float64, limit Limit) []ArmAndMass {
	isAt := func(massKg float64) func(c ArmAndMass) bool {
		return func(c ArmAndMass) bool { return c[1] == massKg }
	}
	first := slices.IndexFunc(outline, isAt(topKg))

	last := len(outline) - 1
	for outline[last][1] != topKg {
		last--
	}

	// Down to the foot, which may be one corner, and no further along it.
	aft := append(slices.Clone(outline[last:]), outline[0])
	aft = aft[:slices.IndexFunc(aft, isAt(outline[0][1]))+1]
	slices.Reverse(aft)

	switch limit {
	case TooForward:
		return outline[:first+1]
	case TooHeavy:
		return []ArmAndMass{outline[first], outline[last]}
	case TooLight:
		return []ArmAndMass{outline[0], aft[0]}
	case TooAft:
	}

	return aft
}

// beyond is what a flight is outside of a limit, and beyondBy also by how
// much, e.g. "9 mm too far aft".
func beyond(limit Limit) string {
	switch limit {
	case TooForward, TooAft:
		return "too far " + string(limit)
	case TooHeavy, TooLight:
	}

	return "too " + string(limit)
}

func beyondBy(b Breach) string {
	unit := " mm "
	if b.Limit == TooHeavy || b.Limit == TooLight {
		unit = " kg "
	}

	return prose.Thousands(b.By) + unit + beyond(b.Limit)
}

// clock is a time as the EFB app has it: "16 min", from an hour on "1:05 h".
func clock(minutes int) string {
	if minutes < minutesPerHour {
		return fmt.Sprintf("%d min", minutes)
	}

	return fmt.Sprintf("%d:%02d h", minutes/minutesPerHour, minutes%minutesPerHour)
}

// capital is words with a capital at the start.
func capital(words string) string { return strings.ToUpper(words[:1]) + words[1:] }

// untold is what to tell of a balance that isn't known, "" for nothing: of an
// aircraft without an envelope, or a route that plans no fuel or nobody, the
// pilot has nothing to do.
func untold(missing []Missing) string {
	if slices.ContainsFunc(missing, func(m Missing) bool {
		return m.What == MissingEnvelope || m.What == MissingFuel || m.What == MissingPilot
	}) {
		return ""
	}

	return "Balance not checked: " + reason(missing[0]) + "."
}

// reason is why a balance isn't known, in the words of the planner, see
// reason of web/page/balance.js.
func reason(missing Missing) string {
	switch missing.What {
	case MissingArms:
		return "no arm for " + cmp.Or(some(missing.Places), "some places")
	case MissingPlaces:
		return placeless(missing.Places)
	case MissingEnvelope, MissingFuel, MissingPilot:
	case MissingEnvelopeType, MissingCorners, MissingCrossing, MissingMaximum,
		MissingEmptyWeight, MissingEmptyArm, MissingFuelWeight:
		return lacking(missing.What)
	}

	return ""
}

// lacking is what an aircraft lacks in SkyDemon for a balance, see reason.
func lacking(what MissingWhat) string {
	switch what {
	case MissingEnvelopeType:
		return "its limits aren't set by arm and weight in SkyDemon"
	case MissingCorners:
		return "its limits in SkyDemon aren't complete"
	case MissingCrossing:
		return "the lines of its limits cross in SkyDemon"
	case MissingMaximum:
		return "the maximum weight is below all of its limits in SkyDemon"
	case MissingEmptyWeight:
		return "SkyDemon has no empty weight for the aircraft"
	case MissingEmptyArm:
		return "no arm for the empty aircraft"
	case MissingFuelWeight:
		return "SkyDemon doesn't say what the fuel weighs"
	case MissingEnvelope, MissingFuel, MissingPilot, MissingArms, MissingPlaces:
	}

	return ""
}

// placeless is why the balance of loads without a place isn't known, none
// named for those of a SimBrief plan.
func placeless(names []string) string {
	verb := "goes"

	switch len(names) {
	case 0:
		return "SimBrief doesn't say where people and baggage are"
	case 1:
	default:
		verb = "go"
	}

	return "nobody knows where " + some(names) + " " + verb + " in this aircraft"
}

// some are names, but not more than have room, e.g. "A, B, C and 2 more".
func some(names []string) string {
	if len(names) > namedPlaces+1 {
		return fmt.Sprintf("%s and %d more", strings.Join(names[:namedPlaces], ", "),
			len(names)-namedPlaces)
	}

	return prose.Listed(names)
}
