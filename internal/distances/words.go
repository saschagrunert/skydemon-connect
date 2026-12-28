package distances

import (
	"fmt"
	"math"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// What is said of a field, and why there is no figure.
const (
	noWind     = "wind not known, none counted"
	noCourse   = "direction of the runway not known, no wind counted"
	noTemp     = "temperature not known, 15 to 30 °C counted"
	noPressure = "pressure not known, 1013 hPa counted"
	noWeight   = "weight not known, the maximum counted"
	// WetNotCounted is said where a runway is wet, but a dry one counts.
	WetNotCounted = "wet not counted for the takeoff: no figure for it"
	noRunway      = "No runway known"
	noElevation   = "Elevation not known"
	noSnowSurface = "No figure for snow or ice as a surface"
	noState       = "No figure for this runway condition"
	tooMuchTail   = "Tailwind beyond the handbook"
	tooSteep      = ": too steep for a figure"
	generalRules  = " and general rules"
	// unchecked is said wherever the figures of a table others copied are, see
	// table.Check.
	unchecked = "an unchecked copy of "
	// maxName is how much of an aircraft's name is told, in characters.
	maxName = 40
	// levelBelow is the slope in percent that is called level.
	levelBelow = 0.15
)

// by is whose figures t's are: "By the DA40 D's handbook, revision 5", or a
// copy of it that nobody compared with it yet.
func (t *table) by() string {
	switch {
	case t == nil:
		return ""
	case t.own:
		return "By your own figures" + generalRules
	}

	whose := "By "
	if len(t.Check) > 0 {
		whose += unchecked
	}

	if t.basic() {
		return whose + "the two figures of the " + t.Name + "'s handbook" + generalRules
	}

	return whose + "the " + t.Name + "'s handbook" + comma(t.Revision)
}

// source is where the figures of task are from, and what was made of them.
func (t *table) source(task Op) string {
	if t.of(task) == nil {
		return ""
	}

	from := t.Handbook + comma(t.Revision)

	switch {
	case t.own:
		return "Your own figures"
	case t.basic():
		from = "Basic figures"
	}

	if more := t.of(task).More; more > 0 {
		from += fmt.Sprintf("; %g %% more, ", more)
		if t.Longer != "" {
			from += "as " + t.Longer + " is longer by that"
		} else {
			from += "for what a reading of its chart may be off"
		}
	}

	if len(t.Check) > 0 {
		from += "; copied by others, not yet checked against the handbook"
	}

	return from
}

// moreStep is what the step of figures.More is told by.
func (t *table) moreStep() string {
	if t.Longer != "" {
		return "Added: " + t.Longer + " is longer"
	}

	return "Added: a reading of the chart may be off"
}

// comma is s after a comma, "" for none.
func comma(s string) string {
	if s == "" {
		return ""
	}

	return ", " + s
}

// looked is the first step: what the table has at c, with the flaps of
// setting, of the altitude and the temperature only where it has them.
func (t *table) looked(setting string, c *conditions, altitude, temperature bool) string {
	switch {
	case t.own && c.Kg == 0:
		return "Your figure"
	case t.own:
		return "Your figure, at " + kgText(c.Kg)
	}

	text := "Handbook" + comma(setting) + ": " + kgText(c.Kg)
	if temperature {
		text += ", " + tempText(c.TempC)
	}

	if altitude {
		text += ", " + ftText(c.PressureFt) + " pressure altitude"
	}

	return text
}

// above is why t has no figure at c: which of them is above its last row or
// column, or beside its last cell.
func (t *table) above(c *conditions, mass, altitude, temperature bool) string {
	if t.own {
		return "Heavier than your own figure is for: " + kgText(c.Kg)
	}

	// Up to the next whole one, as "above the table: 40 °C" is no help for
	// 40.3 °C and a table to 40 °C.
	var what []string
	if mass {
		what = append(what, kgText(math.Ceil(c.Kg)))
	}

	if altitude {
		what = append(what, ftText(math.Ceil(c.PressureFt)))
	}

	if temperature {
		what = append(what, tempText(math.Ceil(c.TempC)))
	}

	return "Above the handbook's table: " + strings.Join(what, ", ")
}

func kgText(kg float64) string { return whole(kg) + " kg" }

func ftText(ft float64) string { return whole(ft) + " ft" }

func tempText(c float64) string { return whole(c) + " °C" }

func whole(x float64) string { return prose.Thousands(int(math.Round(x))) }

// headKtText is a wind along the runway, e.g. "Headwind 8 kt", "" for hardly
// any from ahead.
func headKtText(headKt float64) string {
	knots := int(math.Round(math.Abs(headKt)))

	switch {
	case headKt > 0 && knots == 0:
		return ""
	case headKt > 0:
		return fmt.Sprintf("Headwind %d kt", knots)
	case knots == 0:
		return "Tailwind below 1 kt"
	}

	return fmt.Sprintf("Tailwind %d kt", knots)
}

// windText is the step of a wind that counts.
func (t *table) windText(headKt float64) string {
	text := headKtText(headKt)
	if text == "" {
		text = "Headwind below 1 kt"
	}

	switch {
	case t.WindCounted:
		return text + ", as the handbook counts it"
	case headKt > 0:
		return text + ", half of it"
	}

	return text + ", one and a half times"
}

// stateStep is the step of a state that makes the distance longer by more
// percent.
func stateStep(state State, more float64) string {
	if state == Wet {
		return "Wet"
	}

	text := stateText(state)

	return fmt.Sprintf("%s%s, %g %%, a general figure", strings.ToUpper(text[:1]), text[1:], more)
}

func stateText(state State) string {
	switch state {
	case Wet:
		return "wet"
	case Water:
		return "water or slush"
	case WetSnow:
		return "wet snow"
	case DrySnow:
		return "dry snow"
	case Dry:
	}

	return ""
}

// about is what was counted, all of it: ground, see groundText, and slope, see
// riseText, e.g. "asphalt, wet, 0.3 % up".
func about(ground, slope string) string {
	if slope == "" {
		slope = "slope not known"
	}

	return ground + comma(slope)
}

// groundText is what the aircraft rolls on, e.g. "asphalt, wet".
func groundText(e *End, state State) string {
	return surfaceText(e.Surface) + comma(stateText(state))
}

func surfaceText(s Surface) string {
	switch s {
	case Asphalt, Concrete, Paved, Grass, Snow, Ice:
		return string(s)
	case Gravel, Earth, Sand:
		return string(s) + ", as grass"
	case Unknown:
	}

	return "surface not known, as grass"
}

// riseText is the slope, e.g. "0.3 % up", or "level", "" for not known.
func riseText(percentUp *float64) string {
	switch {
	case !given(percentUp):
		return ""
	case math.Abs(*percentUp) < levelBelow:
		return "level"
	}

	return slopeText(*percentUp)
}

func slopeText(up float64) string {
	if up < 0 {
		return fmt.Sprintf("%.1f %% down", -up)
	}

	return fmt.Sprintf("%.1f %% up", up)
}

// clearText is the step of what is needed, of which roll is on the ground,
// 0 for not known.
func clearText(task Op, roll int) string {
	text := "To clear 50 ft"
	if task == Landing {
		text = "From 50 ft"
	}

	if roll > 0 {
		text += ", " + prose.Thousands(roll) + " m of it on the ground"
	}

	return text
}

// noFigures is why there are none of a: named are those that would do, had a
// one of their words in its name.
func noFigures(a *Aircraft, named []*table) string {
	const own = "enter your own"

	if len(named) > 0 {
		names := make([]string, 0, len(named))
		for _, n := range named {
			names = append(names, withArticle(n.Name))
		}

		return "No distances known: if it is " + strings.Join(names, " or ") +
			", name it so in SkyDemon, or " + own
	}

	name := prose.OneLine(a.Name, maxName)
	if name == "" {
		name = prose.OneLine(a.Type, maxName)
	}

	if name == "" {
		return "No distances known for this aircraft: " + own
	}

	return "No distances known for " + withArticle(name) + ": " + own
}

func withArticle(name string) string {
	if strings.ContainsAny(strings.ToUpper(name[:1]), "AEIO") {
		return "an " + name
	}

	return "a " + name
}
