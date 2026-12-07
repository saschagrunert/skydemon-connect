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

// Traffic returns the other aircraft SetTraffic set last, as the sim
// told them.
func (f *Feed) Traffic() []position.Traffic {
	f.mu.Lock()
	defer f.mu.Unlock()

	return slices.Clone(f.traffic)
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
	tick := time.NewTicker(time.Second / trafficHz)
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

			age := own.SimDuration(min(max(now.Sub(answered), 0), maxTrafficAge))
			if paused {
				age = 0
			}

			moving := func(t *position.Traffic) bool {
				return answered.Sub(told[t.ICAO].at) < stillAfter
			}

			f.sendTraffic(movedOn(nearest(own, traffic), age, moving), dests, gdl)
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

// movedOn returns the targets in traffic that moving takes moved on for
// d, see position.Traffic.Ahead, the others as they are, leaving traffic
// as it is: it is shared.
func movedOn(
	traffic []position.Traffic,
	d time.Duration,
	moving func(*position.Traffic) bool,
) []position.Traffic {
	out := slices.Clone(traffic)
	for i := range out {
		if d > 0 && moving(&out[i]) {
			out[i] = out[i].Ahead(d)
		}
	}

	return out
}

// sendTraffic sends every target in traffic to dests, and with gdl as
// GDL90 to their addresses too, see GDL90Targets. Failures show in the
// position sends, which go to the same destinations.
func (f *Feed) sendTraffic(traffic []position.Traffic, dests []netip.AddrPort, gdl bool) {
	for _, tr := range traffic {
		msg := []byte(foreflight.XTRAFFIC(f.out.Name, tr))

		for _, t := range dests {
			_, _ = f.out.UDP.WriteToUDPAddrPort(msg, t)
		}
	}

	if gdl {
		f.sendGDL90Traffic(traffic, GDL90Targets(dests))
	}
}
