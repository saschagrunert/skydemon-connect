package feed

import (
	"cmp"
	"context"
	"math"
	"net/netip"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// trafficHz is how often the other aircraft are sent. Traffic receivers
// report each target about once a second.
const trafficHz = 1

// trafficInterval is the time between two sends of the traffic.
const trafficInterval = time.Second / trafficHz

// trafficFresh is how long ago the sim may have told a target for it to
// count as up to date, see movedOn: one send, and half of one more, as
// the sim's answers, about one a second, come a little over a second
// apart at times.
const trafficFresh = trafficInterval + trafficInterval/2

// maxTrafficAge caps how far the other aircraft are moved on to the time
// they are sent, see SetTraffic: the sim answers for aircraft and for
// helicopters once a second each, so an answer is a second old at most,
// unless the sim is late, e.g. stuttering, and guessing further would
// only overshoot.
const maxTrafficAge = 2 * time.Second

// stillAfter is how long the sim's answers keep a target's position
// before it counts as still, see SetTraffic: the sim answers for each
// target about once a second, with a new position while it moves.
const stillAfter = 2 * time.Second

// maxTraffic is how many of the other aircraft are sent, see nearest: a
// busy airport with injected traffic can have hundreds.
const maxTraffic = 50

// parkedKnots is the ground speed below which a target on the ground
// counts as parked.
const parkedKnots = 1.0

// How much a target matters, see nearest.
const (
	rankAirborne = iota
	rankMoving
	rankParked
)

// toldAt is a target's position, and when the sim first told it.
type toldAt struct {
	lat, lon float64
	at       time.Time
}

// SetTraffic replaces the other aircraft sent while positions are. They
// are sent where they are by then, moved on along their tracks by the
// time since, see maxTrafficAge, as the own position is; but not while
// the sim is paused, see SetPaused, nor a target whose position the sim
// kept for stillAfter, as paused, also in a pause the sim didn't tell.
func (f *Feed) SetTraffic(t []position.Traffic) {
	now := time.Now()

	f.mu.Lock()
	defer f.mu.Unlock()

	told := make(map[uint32]toldAt, len(t))

	for _, target := range t {
		was, ok := f.told[target.ICAO]
		if !ok || was.lat != target.Lat || was.lon != target.Lon {
			was = toldAt{lat: target.Lat, lon: target.Lon, at: now}
		}

		told[target.ICAO] = was
	}

	f.traffic, f.trafficAt, f.told = t, now, told
}

// TrafficFunc makes the other aircraft around own, the position about to
// be sent at now.
type TrafficFunc func(own position.Sample, now time.Time) []position.Traffic

// SetTrafficFunc makes the traffic sent with fn, from Run's traffic
// goroutine, one call at a time, instead of SetTraffic's.
func (f *Feed) SetTrafficFunc(fn TrafficFunc) {
	f.mu.Lock()
	f.trafficFunc = fn
	f.mu.Unlock()
}

// runTraffic sends the traffic at trafficHz while positions are sent,
// until ctx is done.
func (f *Feed) runTraffic(ctx context.Context) {
	tick := time.NewTicker(trafficInterval)
	defer tick.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			f.mu.Lock()
			own, send := f.toSendLocked(now)
			traffic, answered, fn, dests := f.traffic, f.trafficAt, f.trafficFunc, f.targets
			told, gdl := f.told, f.gdl90
			f.mu.Unlock()

			paused := f.flight.isPaused()

			if !send {
				continue
			}

			if fn != nil {
				f.sendTraffic(nearest(own, fn(own, now)), dests, gdl)

				continue
			}

			since := max(now.Sub(answered), 0)
			ahead := own.SimDuration(min(since, maxTrafficAge))

			// answered is of the last answer of either kind, aircraft or
			// helicopters, which the sim answers apart: the targets of a
			// kind whose answers stall are kept as told, and caught as
			// held, not as old.
			held := func(t *position.Traffic) bool {
				return answered.Sub(told[t.ICAO].at) >= stillAfter
			}

			f.sendTraffic(movedOn(nearest(own, traffic), trafficMove{
				ahead: ahead, old: since > trafficFresh, paused: paused, held: held,
			}), dests, gdl)
		}
	}
}

// nearest returns the maxTraffic targets in traffic that matter most to
// own, or all of them if they are no more: the airborne ones, then those moving on
// the ground, then the parked ones, each nearest first. Hundreds parked at
// a big airport would otherwise push out the aircraft on final, and a
// real receiver doesn't see most of them, their transponders off.
func nearest(own position.Sample, traffic []position.Traffic) []position.Traffic {
	if len(traffic) <= maxTraffic {
		return traffic
	}

	rank := func(t position.Traffic) int {
		switch {
		case t.Airborne:
			return rankAirborne
		case t.GSKnots >= parkedKnots:
			return rankMoving
		default:
			return rankParked
		}
	}

	// Flat, and squared: only the order counts.
	k := math.Cos(own.Lat / position.DegPerRad)
	dist := func(t position.Traffic) float64 {
		dLat, dLon := t.Lat-own.Lat, position.Norm180(t.Lon-own.Lon)*k

		return dLat*dLat + dLon*dLon
	}

	sorted := slices.Clone(traffic)
	slices.SortFunc(sorted, func(a, b position.Traffic) int {
		return cmp.Or(cmp.Compare(rank(a), rank(b)), cmp.Compare(dist(a), dist(b)))
	})

	return sorted[:maxTraffic]
}

// trafficMove is how movedOn moves the targets on.
type trafficMove struct {
	// ahead is how far they are moved on, the sim's time since it told.
	ahead time.Duration
	// old says the sim told longer than trafficFresh ago.
	old bool
	// paused says the sim is paused: none moves.
	paused bool
	// held says the sim kept the target's position for stillAfter.
	held func(*position.Traffic) bool
}

// movedOn returns traffic as it is sent, leaving traffic as it is: it is
// shared. While the sim is paused, the targets stay where they are, at a
// ground and vertical speed of 0; so do the held ones, as still, and
// Extrapolated where the sim tells them moving, at parkedKnots or more,
// as their position isn't new then, unlike a parked one's. The others are
// moved on by move.ahead, see position.Traffic.Ahead, Extrapolated where
// the sim told longer ago than trafficFresh: a receiver marks those as
// not up to date, which an answer just before the send is.
func movedOn(traffic []position.Traffic, move trafficMove) []position.Traffic {
	out := slices.Clone(traffic)
	for i := range out {
		t := &out[i]

		switch {
		case move.paused:
			t.GSKnots, t.VSFpm = 0, 0
		case move.held(t):
			t.Extrapolated = t.Extrapolated || t.GSKnots >= parkedKnots
			t.GSKnots, t.VSFpm = 0, 0
		case move.ahead > 0:
			*t = t.Ahead(move.ahead)
			t.Extrapolated = t.Extrapolated || move.old
		}
	}

	return out
}

// sendTraffic sends every target in traffic to dests, and with gdl as
// GDL90 to their addresses too, see GDL90Targets. Failures show in the
// position sends, which go to the same destinations.
func (f *Feed) sendTraffic(traffic []position.Traffic, dests []netip.AddrPort, gdl bool) {
	msgs := make([][]byte, len(traffic))
	for i, tr := range traffic {
		msgs[i] = []byte(foreflight.XTRAFFIC(f.out.Name, tr))
	}

	f.sendAll(msgs, dests)

	if gdl {
		f.sendGDL90Traffic(traffic, GDL90Targets(dests))
	}
}
