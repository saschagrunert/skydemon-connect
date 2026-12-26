// Package balancetest has what the tests of the package balance and of the
// planner both ask of a balance.
package balancetest

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
)

// Said is a balance in short: its state, the limits it is outside of as
// "aft 6@0 120", 6 mm from the start on with 120 left, by the tanks where
// the state doesn't say so, and the nearest one otherwise as "heavy 100@0",
// or what is missing.
func Said(b *balance.Balance) string {
	out := make([]string, 0, 1+len(b.Missing)+len(b.Outside))
	out = append(out, string(b.State))

	for _, m := range b.Missing {
		one := string(m.What)
		if len(m.Places) > 0 {
			one = fmt.Sprintf("%s %q", m.What, m.Places)
		}

		out = append(out, one)
	}

	for _, one := range b.Outside {
		at := ""
		if one.Min != nil {
			at = strconv.Itoa(*one.Min)
		}

		said := fmt.Sprintf("%s %d@%s %v", one.Limit, one.By, at, one.Left)
		if one.Tanks && b.State != balance.Tanks {
			said += " by the tanks"
		}

		out = append(out, said)
	}

	said := strings.Join(out, ", ")
	if len(b.Room) > 0 {
		said += fmt.Sprintf("; %s %d@%d", b.Room[0].Limit, b.Room[0].By, b.Room[0].Min)
	}

	return said
}

// limits are how many an envelope has.
const limits = 4

// Check fails for a balance that contradicts itself.
func Check(tb testing.TB, name string, b *balance.Balance) {
	tb.Helper()

	known := b.State != balance.Unknown
	for part, there := range map[string]bool{
		"missing": len(b.Missing) == 0, "envelope": b.Envelope != nil,
		"takeoff": b.Takeoff != nil, "landing": b.Landing != nil, "noFuel": b.NoFuel != nil,
		"path": len(b.Path) > 1, "rest": len(b.Rest) > 1,
	} {
		if there != known {
			tb.Fatalf("%s: %s, but its %s: %+v", name, b.State, part, b)
		}
	}

	if (len(b.Outside) > 0) != (known && b.State != balance.Inside) ||
		(len(b.Room) == limits) != (b.State == balance.Inside || b.State == balance.Later) {
		tb.Errorf("%s: %s, outside %+v, room %+v", name, b.State, b.Outside, b.Room)
	}

	checkLimits(tb, name, b)

	if known {
		checkLines(tb, name, b)
	}
}

// checkLimits fails for limits of b with figures there can't be.
func checkLimits(tb testing.TB, name string, b *balance.Balance) {
	tb.Helper()

	for i, one := range b.Outside {
		if one.By < 1 || one.Left < 0 || (one.Min == nil) != (b.State == balance.Later) ||
			!inOrder(b, i) {
			tb.Errorf("%s: %s, outside %+v", name, b.State, b.Outside)
		}
	}

	for _, one := range b.Room {
		if one.By < 0 {
			tb.Errorf("%s: room %+v", name, one)
		}
	}
}

// inOrder reports whether the i-th limit b is outside of may be there: those
// that depend on the tanks come last, and are all of the state Tanks.
func inOrder(b *balance.Balance, i int) bool {
	if b.Outside[i].Tanks {
		return i > 0 || b.State != balance.Outside
	}

	return b.State != balance.Tanks && (i == 0 || !b.Outside[i-1].Tanks)
}

// checkLines fails for ends of b's lines that aren't where it says they are.
func checkLines(tb testing.TB, name string, b *balance.Balance) {
	tb.Helper()

	for _, one := range []struct {
		at   balance.ArmAndMass
		want *balance.Point
	}{
		{b.Path[0], b.Takeoff},
		{b.Path[len(b.Path)-1], b.Landing},
		{b.Rest[0], b.Landing},
		{b.Rest[len(b.Rest)-1], b.NoFuel},
	} {
		if math.Abs(one.at[0]-float64(one.want.MM)) > 0.5501 ||
			math.Abs(one.at[1]-float64(one.want.Kg)) > 0.5501 {
			tb.Errorf("%s: drawn at %v, said %+v", name, one.at, *one.want)
		}
	}
}
