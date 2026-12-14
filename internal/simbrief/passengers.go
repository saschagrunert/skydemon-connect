package simbrief

import (
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// emptySeatKg is less than anyone weighs: a seat holding less holds no
// one.
const emptySeatKg = 1

// passengerKg is SimBrief's own weight of a passenger, 79 kg, as its user
// guide has it: by it Passengers tells how many sit in a row of seats,
// which a route loads as one.
const passengerKg = 79

// Passengers is how many passengers a route's weight and balance, loads,
// seats, besides the pilot, for SimBrief's dispatch page, see Aboard,
// and whether it tells: not without seats, a tank and a loading point of
// no kind being none, see SeatKind. The seats are told apart by their
// names, as the EFB app's Load tells them, the pilot's as payloadPoints
// has it, each other seat holding emptySeatKg or more one passenger. A
// row of seats, see SeatRow, holds as many as its weight is of
// passengerKg each, one at least, but not more than it seats; the front
// row the pilot sits in the others besides the pilot, the second over
// 138 kg, see pilotRowSlack.
func Passengers(loads []route.Load) (int, bool) {
	seats, pilot := payloadPoints(loads)
	if len(seats) == 0 && pilot < 0 {
		return 0, false
	}

	n := 0

	for _, st := range seats {
		n += seated(st, loads[st.index].Amount)
	}

	return n, true
}

// Aboard is how many a route's weight and balance, loads, seats, the
// pilot among them, for SimBrief's dispatch page, and whether it tells,
// see Passengers: one more than Passengers where the pilot's seat, see
// payloadPoints, holds someone, emptySeatKg or more, as SimBrief's GA
// airframes count the pilot as a passenger, their empty weight without
// the crew, which an import reads back so, see crewInOEW.
func Aboard(loads []route.Load) (int, bool) {
	n, ok := Passengers(loads)
	if !ok {
		return 0, false
	}

	if _, pilot := payloadPoints(loads); pilot >= 0 && loads[pilot].Amount >= emptySeatKg {
		n++
	}

	return n, true
}

// Baggage is what a route's weight and balance, loads, has on its
// baggage points, in kg, for SimBrief's dispatch page: on the holds the
// EFB app's Load tells apart by their names, see SeatKind, which an
// import puts SimBrief's cargo onto, see stow. 0 without one. A load of
// no kind is neither a seat nor a hold, as for Passengers.
func Baggage(loads []route.Load) float64 {
	total := 0.0

	for _, i := range sortSeats(loads).holds {
		total += loads[i].Amount
	}

	return total
}

// pilotRowSlack is how much more than a whole passenger's weight the
// front row the pilot sits in counts as one more: a second one only from
// 1.75 passengers' weight, over 138 kg, as a heavy pilot alone, e.g. of
// 120 kg, isn't two.
const pilotRowSlack = 0.25

// seated is how many passengers st, holding weight kg, seats, see
// Passengers.
func seated(st seatSlot, weight float64) int {
	if weight < emptySeatKg {
		return 0
	}

	if st.add {
		// The pilot's row: the pilot is one of them.
		people := int(math.Floor(weight/passengerKg+pilotRowSlack)) - 1

		return min(max(people, 0), st.room)
	}

	return min(max(int(math.Round(weight/passengerKg)), 1), st.room)
}

// seatSlot is a seat, or a row of them, of a route's loads, by its index:
// room for as many passengers, and whether the pilot sits there too, in
// the front row, the passengers besides.
type seatSlot struct {
	index int
	room  int
	add   bool
}

// payloadPoints are the seats of loads passengers sit on, in their order,
// the front ones first, by kind, see SeatKind and SeatRow, and the index
// of the pilot's seat, -1 for none, which is none of them: the pilot's
// own, else the front row's, whose other seats take passengers besides
// the pilot, else the first front seat, else the first seat. A tank is
// neither, nor a hold, nor a load of no kind.
func payloadPoints(loads []route.Load) ([]seatSlot, int) {
	kinds := sortSeats(loads)
	pilot := kinds.pilot

	switch {
	case pilot >= 0:
	case len(kinds.rows) > 0:
		// The pilot sits in the front row: the others besides.
		kinds.rows[0].room--
		kinds.rows[0].add = true
		pilot = kinds.rows[0].index
	case len(kinds.fronts)+len(kinds.rest) > 0:
		first := slices.Concat(kinds.fronts, kinds.rest)[0].index
		pilot = first
		other := func(st seatSlot) bool { return st.index == first }
		kinds.fronts = slices.DeleteFunc(kinds.fronts, other)
		kinds.rest = slices.DeleteFunc(kinds.rest, other)
	}

	return slices.Concat(kinds.fronts, kinds.rows, kinds.rest), pilot
}

// seatKinds are an aircraft's seats by kind: the pilot's own seat, -1
// for none, the other front seats, the front rows, and the rest of the
// seats and rows, each in its order; and the indices of its baggage
// points, its holds, in their order.
type seatKinds struct {
	pilot              int
	fronts, rows, rest []seatSlot
	holds              []int
}

// sortSeats are the seats of loads by kind, see payloadPoints.
func sortSeats(loads []route.Load) seatKinds {
	var names []string

	for _, l := range loads {
		if !l.Fuel {
			names = append(names, l.Name)
		}
	}

	behind := frontApart(names)
	kinds := seatKinds{pilot: -1}

	for i, l := range loads {
		if !l.Fuel {
			kinds.add(i, l.Name, behind)
		}
	}

	return kinds
}

// add notes the load i of the name, of loads whose first row is behind
// or not, by its kind.
func (k *seatKinds) add(i int, name string, behind bool) {
	kind, row := SeatKind(name, behind), SeatRow(name, behind)

	switch {
	case kind == KindBaggage:
		k.holds = append(k.holds, i)
	case row == RowFront:
		k.rows = append(k.rows, seatSlot{index: i, room: rowSeats(name)})
	case row == RowRear:
		k.rest = append(k.rest, seatSlot{index: i, room: rowSeats(name)})
	case kind == KindPilot && k.pilot < 0:
		k.pilot = i
	case kind == KindPilot, kind == KindFront:
		k.fronts = append(k.fronts, seatSlot{index: i, room: 1})
	case kind != "":
		k.rest = append(k.rest, seatSlot{index: i, room: 1})
	}
}
