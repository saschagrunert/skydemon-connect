package webplan

import (
	"fmt"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// longestTaxi is how much later than counted a SimBrief plan's flight may
// land, whose time is the one off blocks.
const longestTaxi = 30 * time.Minute

// nightPlan is for a VFR flight at night, by SERA.4001 and SERA.5005: nearly
// all that a route is saved for leave the vicinity of their airfield.
const nightPlan = " In Europe, VFR at night needs a flight plan."

// nightEnds are the takeoff and the landing of a flight that are between sunset
// and sunrise, nil for one by day.
type nightEnds struct {
	Start, End *dark
}

// nightEnds are those of s, a VFR flight that leaves at off. What is known of a
// SimBrief plan's landing is only that it is at least that late.
func (s *sums) nightEnds(off time.Time) nightEnds {
	r, head := s.Pick.Route, &s.Pick.Flight.Head
	out := nightEnds{Start: darkAt(r.start(), called(RoleFrom, &head.From), off), End: nil}

	if s.Flown != nil {
		lands := off.Add(time.Duration(s.Minutes) * time.Minute)
		out.End = darkAt(r.end(), called(RoleTo, &head.To), lands)
	}

	if r.Head.Source == SourceSimBrief {
		out.End = out.End.orLater()
	}

	return out
}

// daylightNote tells of a VFR flight that takes off or lands between sunset
// and sunrise, and that it needs a flight plan where some of it is at night: no
// more, as the pilot may well want it. Nothing is said without a time, nor
// of a route that is IFR in part, as nobody knows here in which.
func daylightNote(s *sums, add adder) {
	r := s.Pick.Route

	off, ok := s.leaves()
	if !ok || r.Head.Rules != RulesVFR {
		return
	}

	verb, least := "Takes off ", ""
	if r.Head.Source == SourceSimBrief {
		verb, least = "Off blocks ", "at least "
	}

	ends, plan := s.nightEnds(off), ""
	if s.isAtNight(off) {
		plan = nightPlan
	}

	switch start, end := ends.Start, ends.End; {
	case start == nil && end == nil:
	case end == nil:
		add(NoteDaylight, false, "%s%s.%s", verb, start.text(""), plan)
	case start == nil:
		add(NoteDaylight, false, "Lands %s.%s", end.text(least), plan)
	default:
		add(NoteDaylight, false, "%s%s.%s", verb, bothText(start, end, least), plan)
	}
}

// isAtNight reports whether any of s, which leaves at off, is at night, see
// nightBetween.
func (s *sums) isAtNight(off time.Time) bool {
	r := s.Pick.Route

	from, last, lands := r.start(), r.start(), off
	if s.Flown != nil {
		last, lands = r.end(), off.Add(time.Duration(s.Minutes)*time.Minute)
	}

	if r.Head.Source == SourceSimBrief {
		// The flight may be at night only by how long it taxies.
		lands = lands.Add(longestTaxi)
	}

	return nightBetween(from, last, off, lands)
}

// nightBetween reports whether the civil twilight is over at any minute of a
// flight, straight from one point to another: a short night of the summer may
// begin and end on the way.
func nightBetween(from, last *flightplan.Point, off, lands time.Time) bool {
	north, east := last.Lat-from.Lat, position.Norm180(last.Lon-from.Lon)
	long := max(lands.Sub(off), time.Minute)

	for at := off; !at.After(lands); at = at.Add(time.Minute) {
		part := float64(at.Sub(off)) / float64(long)
		if !isAbove(sunDeep, from.Lat+part*north, from.Lon+part*east, at) {
			return true
		}
	}

	return false
}

const (
	// dayReserveMin and nightReserveMin are how many minutes of fuel an aeroplane
	// is to land with at least, by EASA's AMC1 NCO.OP.125(b): the second at night
	// and by IFR. It counts them at holding speed, which burns less than the cruise
	// does that the page counts what is left by.
	dayReserveMin   = 30
	nightReserveMin = 45
)

// ruleMin is which of the two s is to land with. Without a time it is by day, and
// of a route that is IFR in part nobody knows here that its end isn't.
func (s *sums) ruleMin() int {
	if s.Pick.Route.Head.Rules != RulesVFR {
		return nightReserveMin
	}

	if off, ok := s.leaves(); ok && s.isAtNight(off) {
		return nightReserveMin
	}

	return dayReserveMin
}

// ruleMinAt is ruleMin of s where it goes on to a point for so many minutes.
func (s *sums) ruleMinAt(point *flightplan.Point, onward int) int {
	if off, ok := s.leaves(); ok {
		there := off.Add(time.Duration(s.Minutes+onward) * time.Minute)
		if !isAbove(sunDeep, point.Lat, point.Lon, there) {
			return nightReserveMin
		}
	}

	return s.ruleMin()
}

// bothText is what start and end are in one sentence, with least before the
// figure of the end, e.g. "12 min and lands 53 min after sunset (EDKB 19:48Z,
// EDFE 19:38Z)". No time goes to another line than its place.
func bothText(start, end *dark, least string) string {
	side, ok := nearerSide(start, end)
	if !ok {
		return start.text("") + " and lands " + end.text(least)
	}

	first, last := start.Turns[side], end.Turns[side]
	where := start.Place + nbsp + first.clock()

	if start.Place != end.Place || first.clock() != last.clock() {
		where += ", " + end.Place + nbsp + last.clock()
	}

	return fmt.Sprintf("%s and lands %s%s %s (%s)",
		hoursText(first.Far), least, hoursText(last.Far), side, where)
}

// leaves is when s leaves, as the page tells it: as its wind is for, else by
// its route, not ok where neither says so.
func (s *sums) leaves() (time.Time, bool) {
	var off time.Time

	switch own := s.Pick.Route.Head.OffBlocks; {
	case s.Pick.Air != nil:
		off = s.Pick.Air.Off
	case own != nil:
		off = time.UnixMilli(*own)
	default:
		return off, false
	}

	return off.Truncate(time.Minute), true
}

// sunSide is on which side of a night a time is told from, as it is said.
type sunSide string

const (
	afterSunset   sunSide = "after sunset"
	beforeSunrise sunSide = "before sunrise"
)

// turn is a sunset or a sunrise, and how Far from it a time is.
type turn struct {
	At  time.Time
	Far time.Duration
}

func (t turn) clock() string { return t.At.Format("15:04") + "Z" }

// dark is a time between sunset and sunrise at an airfield that is called Place
// in a sentence: Turns has these two, or only one, or none where the sun isn't
// up at all around then.
type dark struct {
	Place string
	Turns map[sunSide]turn
}

// darkAt is that of a time, in whole minutes, nil by day.
func darkAt(point *flightplan.Point, place string, when time.Time) *dark {
	around, ok := nightAt(point.Lat, point.Lon, when)
	if !ok {
		return nil
	}

	out := &dark{Place: place, Turns: map[sunSide]turn{}}

	if !around.Sunset.IsZero() {
		out.Turns[afterSunset] = turn{At: around.Sunset, Far: when.Sub(around.Sunset)}
	}

	if !around.Sunrise.IsZero() {
		out.Turns[beforeSunrise] = turn{At: around.Sunrise, Far: around.Sunrise.Sub(when)}
	}

	for _, one := range out.Turns {
		if one.Far < time.Minute {
			return nil
		}
	}

	return out
}

// orLater is d of a flight that may be there a while later: only how long after
// the sunset it is stays true, and nothing where the sun may be up by then.
func (d *dark) orLater() *dark {
	if d == nil || len(d.Turns) == 0 {
		return d
	}

	behind, ok := d.Turns[afterSunset]
	if ahead, has := d.Turns[beforeSunrise]; !ok || has && ahead.Far <= longestTaxi {
		return nil
	}

	return &dark{Place: d.Place, Turns: map[sunSide]turn{afterSunset: behind}}
}

// text is d in a sentence, from the nearer side, e.g. "14 min after sunset at
// EDFE (19:38Z)", with least before the figure.
func (d *dark) text(least string) string {
	side, ok := nearerSide(d, d)
	if !ok {
		return "in the polar night at " + d.Place
	}

	one := d.Turns[side]

	return fmt.Sprintf("%s%s %s at %s (%s)", least, hoursText(one.Far), side, d.Place, one.clock())
}

// nearerSide is the side of one night that two times are told from, the one that is
// nearer to one of them, not ok where they have none in common.
func nearerSide(a, b *dark) (sunSide, bool) {
	var (
		out     sunSide
		nearest time.Duration
	)

	for _, side := range []sunSide{afterSunset, beforeSunrise} {
		one, hasOne := a.Turns[side]
		other, hasOther := b.Turns[side]

		if !hasOne || !hasOther || one.At.Sub(other.At).Abs() > solarDay/2 {
			continue
		}

		if far := min(one.Far, other.Far); out == "" || far < nearest {
			out, nearest = side, far
		}
	}

	return out, out != ""
}

// hoursText is a time to the minute, e.g. "14 min" or "2 h 5 min".
func hoursText(long time.Duration) string {
	all := int(long / time.Minute)
	hours, rest := all/minutesPerHour, all%minutesPerHour

	switch {
	case hours == 0:
		return fmt.Sprintf("%d min", rest)
	case rest == 0:
		return fmt.Sprintf("%d h", hours)
	}

	return fmt.Sprintf("%d h %d min", hours, rest)
}
