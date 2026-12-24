package simbrief

import (
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// The kinds of seat or hold SeatKind tells, as the EFB app's kindOf: ""
// for none.
const (
	KindPilot     = "pilot"
	KindFront     = "front"
	KindRearLeft  = "rear-left"
	KindRearRight = "rear-right"
	KindRear      = "rear"
	KindPassenger = "passenger"
	KindBaggage   = "baggage"
)

// The rows SeatRow tells, as the EFB app's rowOf: "" for none.
const (
	RowFront = "front"
	RowRear  = "rear"
)

// What the names are told by, as the EFB app's loads.js has them, which
// jstest/testdata/seat-kinds.json, of both, keeps them to.
var (
	letterDigit = regexp.MustCompile(`([a-z])(\d)`)
	punctuation = regexp.MustCompile(`[._\-:&+/,()]+`)
	tankName    = regexp.MustCompile(strings.Join(flightplan.FuelWords(), "|"))
	noHold      = regexp.MustCompile(`\b(hook|sling|hoist)\b`)
	holdWords   = regexp.MustCompile(
		`\b(bags?|baggage|luggage|cargo|freight|hold|storage|nose cone)\b`)
	coPilot    = regexp.MustCompile(`\b(co ?pilot|first officer)\b`)
	pilotWords = regexp.MustCompile(`\b(pilots?|captain)\b`)
	frontWord  = regexp.MustCompile(`\bfront\b`)
	leftWord   = regexp.MustCompile(`\b(left|l)\b`)
	rightWord  = regexp.MustCompile(`\b(right|r)\b`)
	firstRow   = regexp.MustCompile(`\b(row ?1|1st row|first row)\b`)
	rearWords  = regexp.MustCompile(`\b(rear|rows?|back|aft|middle|bench)\b`)
	seatWord   = regexp.MustCompile(`\b(pass\w*|pax|seats?|jump ?seats?|occupants?)\b`)
	rowBags    = regexp.MustCompile(`\b(bags?|baggage|luggage|cargo|freight)\b`)
	sides      = regexp.MustCompile(`\b(left|l|right|r)\b`)
	onePilot   = regexp.MustCompile(`\bpilot\b`)
	withPilot  = regexp.MustCompile(
		`\b(pass\w*|pax|co ?pilot|front|instructor|student|occupants?)\b`)
	crew     = regexp.MustCompile(`\b(pilots|crew)\b`)
	frontRow = regexp.MustCompile(`\bfront (seats?|row|bench|passengers|occupants)\b`)
	rearRow  = regexp.MustCompile(
		`\b(rear|back|aft|middle) (seats|row|bench|passengers|occupants)\b`,
	)
	numberedRow = regexp.MustCompile(
		`\b(row ?\d+|\d+[a-z]{2} row|row)( (seats|passengers|occupants))? $`)
	benchWord   = regexp.MustCompile(`\bbench\b`)
	seatNumbers = regexp.MustCompile(`\bseats? (\d+(?: (?:and )?\d+)*) `)
	seatSep     = regexp.MustCompile(` (?:and )?`)
)

// seatWords is a name as SeatKind has it: in lower case, its punctuation
// as spaces, one between words and one at either end, a number apart
// from the word before, e.g. " seat 1 " of "Seat1".
func seatWords(name string) string {
	n := letterDigit.ReplaceAllString(strings.ToLower(name), "$1 $2")
	n = punctuation.ReplaceAllString(n, " ")

	return " " + strings.Join(strings.Fields(n), " ") + " "
}

// SeatKind is the kind of seat or hold a loading point's name is, as the
// EFB app's kindOf tells it: the first row is the front one, its left
// seat the pilot's, unless behind, as where the names have the pilot or
// the front seats apart, see frontApart.
func SeatKind(name string, behind bool) string {
	n := seatWords(name)

	switch {
	case tankName.MatchString(n), noHold.MatchString(n):
		return ""
	case holdWords.MatchString(n):
		return KindBaggage
	case coPilot.MatchString(n):
		return KindFront
	case pilotWords.MatchString(n):
		return KindPilot
	case frontWord.MatchString(n):
		return KindFront
	}

	return seatKindOfRow(n, behind)
}

// SeatKinds are the kinds of the loading points of loads, each as SeatKind
// tells it among the others, "" for a tank.
func SeatKinds(loads []route.Load) []string {
	var names []string

	for _, l := range loads {
		if !l.Fuel {
			names = append(names, l.Name)
		}
	}

	behind := frontApart(names)
	out := make([]string, len(loads))

	for i, l := range loads {
		if !l.Fuel {
			out[i] = SeatKind(l.Name, behind)
		}
	}

	return out
}

// seatKindOfRow is SeatKind of n, as seatWords has a name, by its row and
// side, or as a passenger's seat.
func seatKindOfRow(n string, behind bool) string {
	left, right := leftWord.MatchString(n), rightWord.MatchString(n)

	switch {
	case !behind && firstRow.MatchString(n):
		return bySide(left, false, KindPilot, KindFront, KindFront)
	case rearWords.MatchString(n):
		return bySide(left, right, KindRearLeft, KindRearRight, KindRear)
	case seatWord.MatchString(n):
		return KindPassenger
	}

	return ""
}

// bySide is onLeft on the left, else onRight on the right, else other.
func bySide(left, right bool, onLeft, onRight, other string) string {
	switch {
	case left:
		return onLeft
	case right:
		return onRight
	}

	return other
}

// pairSeats is how many seats a row holds that numbers none, and the
// highest seat of the front row.
const pairSeats = 2

// SeatRow is the row of seats a loading point's name is planned as one
// for, as the EFB app's rowOf tells it: RowFront for the pilot and the
// seat beside, RowRear for those behind, "" for a seat of its own.
func SeatRow(name string, behind bool) string {
	n := seatWords(name)

	if tankName.MatchString(n) || rowBags.MatchString(n) || sides.MatchString(n) {
		return ""
	}

	if seats := seatNumbersOf(n); len(seats) >= pairSeats {
		if slices.Min(seats) <= pairSeats {
			return RowFront
		}

		return RowRear
	}

	return rowOfWords(n, behind)
}

// rowOfWords is SeatRow of n, as seatWords has a name, by its words.
func rowOfWords(n string, behind bool) string {
	// The pilot with another, e.g. "Pilot and co-pilot".
	others := n
	if at := onePilot.FindStringIndex(n); at != nil {
		others = n[:at[0]] + n[at[1]:]
	}

	switch {
	case others != n && withPilot.MatchString(others), crew.MatchString(n),
		frontRow.MatchString(n), !behind && firstRow.MatchString(n):
		return RowFront
	case rearRow.MatchString(n), numberedRow.MatchString(n), benchWord.MatchString(n):
		return RowRear
	}

	return ""
}

// seatNumbersOf are the numbers of the seats n, as seatWords has a name,
// names, e.g. [1, 2] of "seats 1 and 2".
func seatNumbersOf(n string) []int {
	match := seatNumbers.FindStringSubmatch(n)
	if match == nil {
		return nil
	}

	var out []int

	for _, s := range seatSep.Split(match[1], -1) {
		v, err := strconv.Atoi(s)
		if err == nil {
			out = append(out, v)
		}
	}

	return out
}

// frontApart reports whether names have the pilot's or a front seat apart
// from the rows, as the EFB app's frontApart: the first row is then a rear
// one.
func frontApart(names []string) bool {
	return slices.ContainsFunc(names, func(n string) bool {
		kind := SeatKind(n, true)

		return kind == KindPilot || kind == KindFront
	})
}

// Seats is how many a loading point of the name seats: one, or as many as
// a row of them holds, see SeatRow.
func Seats(name string) int {
	// Which row it is doesn't matter, only that it is one.
	if SeatRow(name, false) == "" {
		return 1
	}

	return rowSeats(name)
}

// rowSeats is how many seats a row of the name holds: those it numbers,
// else two.
func rowSeats(name string) int {
	return max(len(seatNumbersOf(seatWords(name))), pairSeats)
}
