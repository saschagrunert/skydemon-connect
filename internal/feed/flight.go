package feed

import (
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// maxStopStep is the most of the time between two positions that counts
// as stopped, see flightTracker.update: the sim sends one each frame.
const maxStopStep = time.Second

// maxPause is how long a pause, see SetPaused, holds the time stopped at
// most: should the sim not say it ended, the aircraft counts as stopped
// again after it.
const maxPause = 10 * time.Minute

// pauseSettle is how long after a pause began a position that moved
// doesn't end it: one from a frame before it may still come.
const pauseSettle = time.Second

// flightTracker follows the flight the sim runs, see Feed.Flight, from
// what the feed is told: it only looks at the positions, apart from the
// sending, and has a lock of its own. All methods are safe for concurrent
// use.
type flightTracker struct {
	// sample is the last position, have true while it is one of the
	// current run: since the sim last went live or not, and since the last
	// flight ended.
	sample position.Sample
	// airborneAt is when the aircraft last flew in the flight the sim
	// runs, see position.Flight; newFlight that the next position starts
	// another flight: none came yet since the sim was in its menu or
	// loading, as a position at 0°/0° tells, or since a session ended.
	airborneAt time.Time
	// stopped is how long of the sim's time the aircraft has been on the
	// ground below position.TaxiKnots, see position.Flight.Stopped, until
	// stoppedAt, when its last position came, zero while it isn't, or no
	// position came in the current run. paused is whether the sim is
	// paused, the active pause too, since pausedAt: its time doesn't
	// count, see update.
	stoppedAt time.Time
	pausedAt  time.Time
	stopped   time.Duration
	mu        sync.Mutex
	have      bool
	newFlight bool
	paused    bool
	// placed is whether the sim has placed the aircraft in the flight,
	// see position.Flight.Placed.
	placed bool
	// live is true while the sim is connected and in a flight, and
	// flights counts the times it went so, see Feed.SimFlight.
	live    bool
	flights int
}

func newFlightTracker() *flightTracker { return &flightTracker{newFlight: true} }

// update takes the newest position s, finite and on the globe, come at now.
// One at 0°/0°, the menu or loading, ends the flight.
func (ft *flightTracker) update(s position.Sample, now time.Time) {
	ft.mu.Lock()
	defer ft.mu.Unlock()

	if s.IsNullIsland() {
		ft.endFlightLocked()

		return
	}

	if ft.newFlight {
		ft.newFlight, ft.airborneAt, ft.placed = false, time.Time{}, false
	}

	ft.endPauseLocked(s, now)
	ft.notePlacedLocked(s)

	if !s.OnGround && s.GSKnots >= position.TaxiKnots {
		ft.airborneAt = now
	}

	switch {
	case !s.OnGround || s.GSKnots >= position.TaxiKnots:
		ft.stopped, ft.stoppedAt = 0, time.Time{}
	case ft.stoppedAt.IsZero():
		ft.stoppedAt = now
	default:
		ft.stopped += ft.stopStepLocked(s, now)
		ft.stoppedAt = now
	}

	ft.sample, ft.have = s, true
}

// notePlacedLocked notes the aircraft placed, with mu held, as s, the
// newest position, stands on the ground, or flies, off the ground at
// TaxiKnots or more, moving from the position before: see
// position.Flight.Placed.
func (ft *flightTracker) notePlacedLocked(s position.Sample) {
	moved := ft.have && !samePlace(&s, &ft.sample)
	if s.OnGround || moved && s.GSKnots >= position.TaxiKnots {
		ft.placed = true
	}
}

// endPauseLocked ends the pause, with mu held, as s, come at now, moved:
// a paused aircraft doesn't, in the air neither, once the positions sent
// before the pause have come. Only a position of the current run tells,
// not one from before a menu.
func (ft *flightTracker) endPauseLocked(s position.Sample, now time.Time) {
	moved := ft.have && !samePlace(&s, &ft.sample)
	if ft.paused && now.Sub(ft.pausedAt) >= pauseSettle && moved {
		ft.paused = false
	}
}

// stopStepLocked is how much of the time from the position before to s,
// at now, the aircraft stopped counts, with mu held. Of that time only the
// sim's counts: none while it is paused, see setPaused, at most
// maxStopStep, as a sim that sends nothing doesn't run, and as fast as the
// sim runs, see position.Sample.SimRate.
func (ft *flightTracker) stopStepLocked(s position.Sample, now time.Time) time.Duration {
	if ft.pausedLocked(now) {
		return 0
	}

	return s.SimDuration(min(now.Sub(ft.stoppedAt), maxStopStep))
}

// endFlightLocked makes the next position start another flight, with mu
// held.
func (ft *flightTracker) endFlightLocked() {
	ft.newFlight = true
	ft.resetLocked()
}

// resetLocked starts a new run, with mu held: the aircraft counts as
// stopped anew from the next position, and a pause ends.
func (ft *flightTracker) resetLocked() {
	ft.have, ft.stopped, ft.stoppedAt, ft.paused = false, 0, time.Time{}, false
}

// setLive records whether the sim is connected and in a flight, see
// Feed.SetLive. Either change starts a new run: an Esc menu on a landing
// run isn't time stopped. Going live counts a flight, see
// Feed.SimFlight.
func (ft *flightTracker) setLive(live bool) {
	ft.mu.Lock()
	defer ft.mu.Unlock()

	if live != ft.live {
		ft.live = live
		if live {
			ft.flights++
		}

		ft.resetLocked()
	}
}

// setConnected records whether a session is up: one that ended ends its
// flight, and its pause, and the next session counts its flights from 1,
// see Feed.SimFlight.
func (ft *flightTracker) setConnected(connected bool) {
	if connected {
		return
	}

	ft.mu.Lock()
	defer ft.mu.Unlock()

	ft.endFlightLocked()
	ft.flights = 0
}

// setPaused records whether the sim is paused, see Feed.SetPaused.
func (ft *flightTracker) setPaused(paused bool) {
	ft.mu.Lock()
	defer ft.mu.Unlock()

	if paused && !ft.paused {
		ft.pausedAt = time.Now()
	}

	ft.paused = paused
}

// isPaused reports whether the sim counts as paused.
func (ft *flightTracker) isPaused() bool {
	ft.mu.Lock()
	defer ft.mu.Unlock()

	return ft.pausedLocked(time.Now())
}

// pausedLocked reports whether the sim counts as paused at now, with mu
// held: for maxPause at most, should the sim not say the pause ended.
func (ft *flightTracker) pausedLocked(now time.Time) bool {
	return ft.paused && now.Sub(ft.pausedAt) < maxPause
}

// flight is the aircraft in the flight the sim runs, and whether there is
// one, see Feed.Flight.
func (ft *flightTracker) flight() (position.Flight, bool) {
	ft.mu.Lock()
	defer ft.mu.Unlock()

	live := ft.have && ft.live

	var stopped time.Duration
	if live {
		stopped = ft.stopped
	}

	return position.Flight{
		Sample: ft.sample, AirborneAt: ft.airborneAt, Stopped: stopped, Live: live,
		Placed: ft.placed,
	}, !ft.newFlight
}

// simFlight is the flight the sim runs, see Feed.SimFlight.
func (ft *flightTracker) simFlight() int {
	ft.mu.Lock()
	defer ft.mu.Unlock()

	if !ft.live {
		return 0
	}

	return ft.flights
}
