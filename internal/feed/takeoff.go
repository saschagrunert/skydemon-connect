package feed

import (
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// climbedM is how far above where it lifted off the aircraft has taken
	// off for good: 50 ft, as the scripts' TAKEOFF_AGL_FT.
	climbedM = 50 * position.FeetToMeters
	// turnaround is how long the aircraft stands or taxis after a landing for
	// the next takeoff to be another flight's, as the scripts' TURNAROUND_S,
	// which count it from a stand.
	turnaround = 2 * time.Minute
	// jumpM is how far apart the last position on the ground and the first
	// off it are at most: farther, the sim moved the aircraft, e.g. as it
	// loads a flight that starts in the air.
	jumpM = 1000
)

// takeoffWatch notes the takeoff of the flight flown, see Feed.Takeoff, as the
// scripts' Blocks does, from the positions alone: it doesn't know the engines,
// by which those tell a turnaround sooner, nor of slew.
type takeoffWatch struct {
	// ground is the last position on the ground, at when the last one came.
	ground position.Sample
	at     time.Time
	// since is how much of the sim's time ago the aircraft left the ground
	// at from, known whether it did within sight, and took whether it flew
	// since as fast as for a takeoff. missed is whether it flew so without,
	// e.g. in a flight that started in the air: then none until a turnaround,
	// nor after a touch and go.
	from   position.Sample
	since  time.Duration
	known  bool
	took   bool
	missed bool
	// grounded is whether the last position was on the ground, up whether
	// the aircraft was climbedM up since it left the ground last, and
	// landings how often it touched down after that.
	grounded bool
	up       bool
	landings int
}

// update takes the newest position s, come at now, with paused, whether the
// sim is, and stopped, see position.Flight.Stopped.
func (t *takeoffWatch) update(
	s position.Sample, now time.Time, paused bool, stopped time.Duration,
) {
	// As stopStepLocked: in a pause, nothing is counted, though the sim's clock
	// goes on in an active one.
	if !t.at.IsZero() && !paused {
		t.since += s.SimDuration(min(now.Sub(t.at), maxStopStep))
	}

	t.at = now

	if s.OnGround {
		t.touch(s, stopped)

		return
	}

	t.fly(s)
}

// fly takes s, a position off the ground: the takeoff begins with the first of
// them, and is one once the aircraft is as fast as for it.
func (t *takeoffWatch) fly(s position.Sample) {
	if t.grounded && !t.took {
		t.from, t.since = t.ground, 0
		t.known = position.DistanceM(t.from.Lat, t.from.Lon, s.Lat, s.Lon) <= jumpM &&
			s.AltM-t.from.AltM < climbedM
	}

	t.grounded = false

	if s.GSKnots >= position.TaxiKnots && !t.took {
		t.took = t.known && !t.missed
		t.missed = !t.took
	}

	t.up = t.up || t.took && s.AltM-t.ground.AltM >= climbedM
}

// touch takes s, a position on the ground: a landing, if the aircraft had
// climbed. The takeoff was none if it never did and slows down to taxi, and is
// over after a turnaround.
func (t *takeoffWatch) touch(s position.Sample, stopped time.Duration) {
	if t.up {
		t.landings++
	}

	hopped := t.landings == 0 && s.GSKnots < position.TaxiKnots
	if t.took && hopped || stopped >= turnaround {
		t.took, t.missed, t.landings = false, false, 0
	}

	t.ground, t.grounded, t.up = s, true, false
}

// takeoff is the takeoff noted, while the aircraft is in the air after it.
func (t *takeoffWatch) takeoff() (position.Takeoff, bool) {
	if !t.took || t.grounded {
		return position.Takeoff{}, false
	}

	return position.Takeoff{
		Lat: t.from.Lat, Lon: t.from.Lon, Ago: t.since, Landings: t.landings,
	}, true
}
