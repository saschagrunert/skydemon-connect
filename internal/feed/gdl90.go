package feed

import (
	"context"
	"fmt"
	"math"
	"net/netip"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
	"github.com/saschagrunert/skydemon-connect/internal/geoid"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
)

// GDL90 goes to gdl90.Port of the UDP targets' addresses, alongside the
// ForeFlight messages, for EFBs that take it instead, e.g. SkyDemon's
// "GDL90 Compatible" device: it tells each target's kind of aircraft,
// which XTRAFFIC can't.

// gdl90Hz is how often the own position goes out as GDL90. SkyDemon
// moves the own aircraft about once a second whatever is sent; GDL90
// devices send it once a second at least, some several times.
const gdl90Hz = 5

// The device's names in ForeFlight's ID message, short and long.
const (
	gdl90ShortName = "SkyDemon"
	gdl90LongName  = "SkyDemonConnect"
)

// ownICAO is the own aircraft's address in the Ownship Report: none of
// the traffic's, which the sim's are given counting up from 1.
const ownICAO = 0xF0D000

// gdl90NIC and gdl90NACp say a good GPS position: an EFB may drop a target
// whose categories are too low.
const (
	gdl90NIC  = 8
	gdl90NACp = 9
)

// GDL90Targets are the addresses of to at gdl90.Port, each once: a target
// given with a port of its own, e.g. a second app on this PC, gets GDL90
// at that port all the same. An address that is a target at gdl90.Port
// itself is left out, see sharedGDL90Port: it gets the ForeFlight
// messages there, which GDL90 would mix with.
func GDL90Targets(to []netip.AddrPort) []netip.AddrPort {
	out := make([]netip.AddrPort, 0, len(to))

	for _, t := range to {
		a := netip.AddrPortFrom(t.Addr(), gdl90.Port)
		if !slices.Contains(out, a) && !slices.Contains(to, a) {
			out = append(out, a)
		}
	}

	return out
}

// sharedGDL90Port are the targets of to at gdl90.Port, which GDL90Targets
// leaves out.
func sharedGDL90Port(to []netip.AddrPort) []netip.AddrPort {
	var out []netip.AddrPort

	for _, t := range to {
		if t.Port() == gdl90.Port {
			out = append(out, t)
		}
	}

	return out
}

// PortsHere are the ports of this PC that the positions go to, GDL90's
// with them while it is on: none while they go to other devices only.
func (f *Feed) PortsHere() []uint16 {
	f.mu.Lock()
	defer f.mu.Unlock()

	dests := f.targets
	if f.gdl90 {
		dests = slices.Concat(dests, GDL90Targets(dests))
	}

	var ports []uint16

	for _, t := range dests {
		if t.Addr().IsLoopback() && !slices.Contains(ports, t.Port()) {
			ports = append(ports, t.Port())
		}
	}

	return ports
}

// tellGDL90Locked returns the line for the log on GDL90, that it is off,
// or where it goes and which targets it leaves out, or that it goes to
// none, as each is at its port; "" without UDP, or when the log said so
// last.
func (f *Feed) tellGDL90Locked() string {
	if f.out.UDP == nil {
		return ""
	}

	line := "gdl90: GDL90 off"

	if f.gdl90 {
		dests := targets.List(GDL90Targets(f.targets)).Format(gdl90.Port)
		shared := sharedGDL90Port(f.targets)

		switch {
		case dests == "" && len(shared) > 0:
			// GDL90 goes nowhere until a target at another port is set,
			// which SetTargets logs.
			line = fmt.Sprintf("gdl90: GDL90 on port %d to no target: %s gets the "+
				"ForeFlight messages there", gdl90.Port, targets.List(shared))
		case dests == "":
			line = fmt.Sprintf("gdl90: GDL90 on port %d to no target yet", gdl90.Port)
		default:
			line = fmt.Sprintf("gdl90: GDL90 on port %d to %s", gdl90.Port, dests)

			if len(shared) > 0 {
				line += fmt.Sprintf(", not to %s, which gets the ForeFlight messages there",
					targets.List(shared))
			}
		}
	}

	if line == f.gdl90Said {
		return ""
	}

	f.gdl90Said = line

	return line
}

// SetGDL90 turns GDL90 on or off, at once, as the log tells, see
// tellGDL90Locked.
func (f *Feed) SetGDL90(on bool) {
	f.mu.Lock()
	f.gdl90 = on
	f.lines.Say(f.tellGDL90Locked())
	f.mu.Unlock()

	f.lines.Write()
}

// runGDL90 sends GDL90 while it is on, until ctx is done: the heartbeat
// and ForeFlight's ID message once a second, so that the EFB keeps the
// device; while positions are sent, the heartbeat says the GPS position
// is valid, and the own position goes too, at gdl90Hz, and the sim's
// METARs, see weatherDue, once a second, which the next heartbeat counts
// as uplinks received. Both begin anew, heartbeat first, as positions
// start or stop. The traffic goes with the XTRAFFIC, see runTraffic.
func (f *Feed) runGDL90(ctx context.Context) {
	tick := time.NewTicker(time.Second / gdl90Hz)
	defer tick.Stop()

	// n counts the ticks since GDL90 was turned on or positions started
	// or stopped, which sending tells; uplinks the Uplink Data messages
	// sent since the last heartbeat, which the next tells, see
	// gdl90.Heartbeat.
	n, sending, uplinks := 0, false, 0

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			f.mu.Lock()
			own, send := f.toSendLocked(now)
			on, dests := f.gdl90, f.targets
			f.mu.Unlock()

			if !on {
				n, uplinks = 0, 0

				continue
			}

			if send != sending {
				n, sending = 0, send
			}

			second := n%gdl90Hz == 0
			n++

			var msgs [][]byte
			if second {
				msgs = append(msgs, gdl90.Heartbeat(now, send, uplinks),
					gdl90.ForeFlightID(gdl90ShortName, gdl90LongName))
				uplinks = 0
			}

			if send {
				r := ownReport(own, f.out.Name)
				msgs = append(msgs, gdl90.OwnshipReport(&r))

				if geo := gdl90.OwnshipGeoAltitude(ellipsoidFt(&own)); geo != nil {
					msgs = append(msgs, geo)
				}

				if second {
					weather := f.weatherDue(own.Lat, own.Lon, now)
					msgs = append(msgs, weather...)
					uplinks = len(weather)
				}
			}

			// Failures show in the ForeFlight messages, which go to
			// the same addresses.
			f.sendAll(msgs, GDL90Targets(dests))
		}
	}
}

// sendGDL90Traffic sends the Traffic Report of every target in traffic,
// around own, to dests.
func (f *Feed) sendGDL90Traffic(traffic []position.Traffic, own *position.Sample,
	dests []netip.AddrPort,
) {
	msgs := make([][]byte, len(traffic))
	for i := range traffic {
		r := trafficReport(&traffic[i], own)
		msgs[i] = gdl90.TrafficReport(&r)
	}

	f.sendAll(msgs, dests)
}

// sendAll sends each of msgs, one to a datagram, to each of dests,
// e.g. GDL90's or ForeFlight's messages.
func (f *Feed) sendAll(msgs [][]byte, dests []netip.AddrPort) {
	for _, msg := range msgs {
		for _, t := range dests {
			_, _ = f.out.UDP.WriteToUDPAddrPort(msg, t)
		}
	}
}

// ellipsoidFt is the height of s above the WGS-84 ellipsoid in feet, for
// the Ownship Geometric Altitude: SkyDemon takes the geoid's undulation off
// it again to show the altitude MSL.
func ellipsoidFt(s *position.Sample) float64 {
	return (s.AltM + geoid.UndulationM(s.Lat, s.Lon)) / position.FeetToMeters
}

// ownReport is the Ownship Report of s, called name, with its pressure
// altitude, as the ICD has it, or its altitude MSL where the sim told
// none, see position.Sample.PressureAltitudeFt: SkyDemon takes a
// traffic's height relative to it, as the ICD has it, and the own altitude
// from the Ownship Geometric Altitude, see ellipsoidFt. Below
// position.MinTrackKnots the track is the heading, and says so: also of
// a sample whose ground speed the feed zeroed, see stateLocked, whose
// heading is sent then.
func ownReport(s position.Sample, name string) gdl90.Report {
	vsFpm := s.VSFpm
	if !position.Finite(vsFpm) {
		vsFpm = math.NaN()
	}

	isHeading, track := s.GSKnots < position.MinTrackKnots, s.TrackTrue
	if isHeading {
		track = s.HeadingTrue
	}

	return gdl90.Report{
		Callsign:  name,
		Lat:       s.Lat,
		Lon:       s.Lon,
		AltFt:     s.PressureAltitudeFt(),
		GSKnots:   s.GSKnots,
		TrackTrue: track,
		IsHeading: isHeading,
		VSFpm:     vsFpm,
		ICAO:      ownICAO,
		NIC:       gdl90NIC,
		NACp:      gdl90NACp,
		Category:  position.CategoryNone,
		Airborne:  !s.OnGround,
	}
}

// trafficReport is the Traffic Report of t, around own, its altitude a
// pressure altitude where own's is one, see
// position.Traffic.PressureAltitudeFt, its kind sent as GDL90 numbers
// it, see position.Category, extrapolated as movedOn tells, see
// position.Traffic.Extrapolated, and its track a heading as the sim told
// it, see position.Traffic.TrackIsHeading: not as movedOn zeroed its
// ground speed, which keeps the track it moved along.
func trafficReport(t *position.Traffic, own *position.Sample) gdl90.Report {
	return gdl90.Report{
		Callsign:     t.Callsign,
		Lat:          t.Lat,
		Lon:          t.Lon,
		AltFt:        t.PressureAltitudeFt(own),
		GSKnots:      t.GSKnots,
		TrackTrue:    t.TrackTrue,
		IsHeading:    t.TrackIsHeading,
		Extrapolated: t.Extrapolated,
		VSFpm:        t.VSFpm,
		ICAO:         t.ICAO,
		NIC:          gdl90NIC,
		NACp:         gdl90NACp,
		Category:     t.Category,
		Airborne:     t.Airborne,
	}
}
