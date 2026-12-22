package feed

import (
	"context"
	"maps"
	"math"
	"net/netip"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// GDL90 message IDs, as gdl90 sends them.
const (
	idHeartbeat  = 0
	idOwnship    = 10
	idGeoAlt     = 11
	idTraffic    = 20
	idForeFlight = 0x65
)

// gdlTarget returns the test address 192.0.2.n at gdl90.Port.
func gdlTarget(n byte) netip.AddrPort {
	return netip.AddrPortFrom(target(n).Addr(), gdl90.Port)
}

// unframed is the message of a GDL90 frame: its flags, escapes and CRC
// undone, unchecked; the gdl90 package's tests check the framing.
func unframed(frame string) []byte {
	var out []byte

	inner := frame[1 : len(frame)-1]
	for i := 0; i < len(inner); i++ {
		c := inner[i]
		if c == 0x7D {
			i++
			c = inner[i] ^ 0x20
		}

		out = append(out, c)
	}

	return out[:len(out)-2]
}

// gdlMessages returns the GDL90 messages sent to dest, in order.
func (u *fakeUDP) gdlMessages(dest netip.AddrPort) [][]byte {
	u.mu.Lock()
	defer u.mu.Unlock()

	var out [][]byte

	for _, p := range u.got {
		if p.to == dest {
			out = append(out, unframed(p.msg))
		}
	}

	return out
}

// gdlCounts counts the GDL90 messages sent to dest by their IDs.
func (u *fakeUDP) gdlCounts(dest netip.AddrPort) map[byte]int {
	return countIDs(u.gdlMessages(dest))
}

// countIDs counts msgs by their IDs.
func countIDs(msgs [][]byte) map[byte]int {
	counts := map[byte]int{}
	for _, m := range msgs {
		counts[m[0]]++
	}

	return counts
}

// gpsValid is the heartbeat's "GPS position valid" bit.
func gpsValid(heartbeat []byte) bool { return heartbeat[1]&0x80 != 0 }

// runFeed runs f until the test ends, in a synctest bubble.
func runFeed(t *testing.T, f *Feed) {
	t.Helper()

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})

	go func() {
		defer close(done)

		f.Run(ctx)
	}()

	t.Cleanup(func() {
		cancel()
		<-done
	})
}

// GDL90 goes to each target's address at its own port, once also for an
// address given twice: the heartbeat and the ID message once a second,
// and while positions are sent the own position five times, the traffic
// once, the heartbeat then saying the GPS position is valid.
func TestRunSendsGDL90(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})

		other := netip.AddrPortFrom(target(1).Addr(), 49003)
		f.SetTargets([]netip.AddrPort{target(1), other, target(2)}, nil)
		f.SetTraffic([]position.Traffic{{Callsign: "A", ICAO: 1}, {Callsign: "B", ICAO: 2}})
		f.Update(flying())
		runFeed(t, f)

		// A position, but not live: only the heartbeat, without a valid
		// position, and the ID message, once a second.
		time.Sleep(2*time.Second - time.Millisecond)
		synctest.Wait()

		idle := u.gdlMessages(gdlTarget(1))
		if got, want := countIDs(idle), map[byte]int{idHeartbeat: 2, idForeFlight: 2}; !maps.Equal(
			got, want) || gpsValid(idle[0]) {
			t.Errorf("not live: sent %v, want %v; GPS valid %v", got, want, gpsValid(idle[0]))
		}

		before := map[netip.AddrPort]int{
			gdlTarget(1): len(idle), gdlTarget(2): len(u.gdlMessages(gdlTarget(2))),
		}

		f.SetLive(true)
		f.Update(flying())
		time.Sleep(2 * time.Second)
		synctest.Wait()

		want := map[byte]int{
			idHeartbeat: 2, idForeFlight: 2, idOwnship: 10, idGeoAlt: 10, idTraffic: 4,
		}
		for _, to := range []netip.AddrPort{gdlTarget(1), gdlTarget(2)} {
			if got := countIDs(u.gdlMessages(to)[before[to]:]); !maps.Equal(got, want) {
				t.Errorf("to %v in two seconds: %v, want %v", to, got, want)
			}
		}

		// The heartbeat comes first, saying the position is valid, then
		// the ID message; the traffic goes apart, see runTraffic.
		m := slices.DeleteFunc(u.gdlMessages(gdlTarget(1))[before[gdlTarget(1)]:],
			func(m []byte) bool { return m[0] == idTraffic })
		if m[0][0] != idHeartbeat || !gpsValid(m[0]) || m[1][0] != idForeFlight {
			t.Errorf("first messages % X, % X", m[0], m[1])
		}
	})
}

// SetGDL90 turns GDL90 off and on at once, the heartbeat first again;
// the ForeFlight messages go on either way. NoGDL90 starts without it.
func TestSetGDL90(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, logs := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true, NoGDL90: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)

		if got := logs.String(); got != "gdl90: GDL90 off\n" {
			t.Errorf("start: log %q", got)
		}

		f.SetTraffic([]position.Traffic{{Callsign: "A", ICAO: 1}})
		f.SetLive(true)
		f.Update(flying())
		runFeed(t, f)

		time.Sleep(time.Second + time.Millisecond)
		synctest.Wait()

		if got := u.gdlCounts(gdlTarget(1)); len(got) != 0 {
			t.Errorf("NoGDL90: sent %v", got)
		}

		if n := len(u.kinds(target(1))); n == 0 {
			t.Error("NoGDL90: no ForeFlight messages")
		}

		f.SetGDL90(true)
		time.Sleep(time.Second)
		synctest.Wait()

		m := u.gdlMessages(gdlTarget(1))
		if len(m) == 0 || m[0][0] != idHeartbeat ||
			!strings.HasSuffix(logs.String(), "gdl90: GDL90 on port 4000 to 192.0.2.1\n") {
			t.Fatalf("turned on: %d messages, log %q", len(m), logs.String())
		}

		f.SetGDL90(false)
		synctest.Wait()

		before := len(u.gdlMessages(gdlTarget(1)))

		time.Sleep(2 * time.Second)
		synctest.Wait()

		if after := len(u.gdlMessages(gdlTarget(1))); after != before {
			t.Errorf("turned off: %d more messages", after-before)
		}
	})
}

// Without traffic, as the Send traffic switch turned off leaves it, no
// Traffic Report goes out, but the own position does.
func TestGDL90WithoutTraffic(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetTraffic([]position.Traffic{{Callsign: "A", ICAO: 1}})
		f.SetTraffic(nil)
		f.SetLive(true)
		f.Update(flying())
		runFeed(t, f)

		time.Sleep(time.Second + time.Millisecond)
		synctest.Wait()

		got := u.gdlCounts(gdlTarget(1))
		if got[idTraffic] != 0 || got[idOwnship] != 5 {
			t.Errorf("sent %v, want no traffic and 5 ownship reports", got)
		}
	})
}

// The test traffic, which SetTrafficFunc makes, goes as GDL90 too, with
// its categories.
func TestGDL90TrafficFunc(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetTrafficFunc(func(own position.Sample, _ time.Time) []position.Traffic {
			return []position.Traffic{
				{
					Callsign: "HELI", Lat: own.Lat, Lon: own.Lon, ICAO: 7,
					Category: position.CategoryRotorcraft,
				},
			}
		})
		f.SetLive(true)
		f.Update(flying())
		runFeed(t, f)

		time.Sleep(time.Second + time.Millisecond)
		synctest.Wait()

		var reports [][]byte

		for _, m := range u.gdlMessages(gdlTarget(1)) {
			if m[0] == idTraffic {
				reports = append(reports, m)
			}
		}

		if len(reports) != 1 || reports[0][18] != 7 || string(reports[0][19:27]) != "HELI    " {
			t.Errorf("traffic reports % X", reports)
		}
	})
}

// The addresses of the targets at GDL90's port, each once, in order,
// leaving out an address that is a target at that port itself.
func TestGDL90Targets(t *testing.T) {
	t.Parallel()

	other := netip.AddrPortFrom(target(1).Addr(), 49003)

	got := GDL90Targets([]netip.AddrPort{target(2), target(1), other})
	if want := []netip.AddrPort{gdlTarget(2), gdlTarget(1)}; !slices.Equal(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}

	got = GDL90Targets([]netip.AddrPort{target(1), target(2), gdlTarget(2)})
	if want := []netip.AddrPort{gdlTarget(1)}; !slices.Equal(got, want) {
		t.Errorf("with %v: got %v, want %v", gdlTarget(2), got, want)
	}

	if got := GDL90Targets(nil); len(got) != 0 {
		t.Errorf("of none: %v", got)
	}
}

// The log tells where GDL90 goes as the targets change, only when that
// changes, and which target at its port it leaves out; nothing without
// UDP.
func TestGDL90Log(t *testing.T) {
	t.Parallel()

	f, logs := newFeed(Outputs{UDP: &fakeUDP{}})

	for _, step := range []struct {
		to   []netip.AddrPort
		want string
	}{
		{nil, "gdl90: GDL90 on port 4000 to no target yet\n"},
		{[]netip.AddrPort{target(1)}, "gdl90: GDL90 on port 4000 to 192.0.2.1\n"},
		{[]netip.AddrPort{target(1), netip.AddrPortFrom(target(1).Addr(), 49003)}, ""},
		{
			[]netip.AddrPort{target(1), gdlTarget(2)},
			"gdl90: GDL90 on port 4000 to 192.0.2.1, not to 192.0.2.2:4000, which gets the " +
				"ForeFlight messages there\n",
		},
		// Each at GDL90's port: GDL90 goes nowhere until a target at
		// another port is set.
		{
			[]netip.AddrPort{gdlTarget(2)},
			"gdl90: GDL90 on port 4000 to no target: 192.0.2.2:4000 gets the ForeFlight " +
				"messages there\n",
		},
		{nil, "gdl90: GDL90 on port 4000 to no target yet\n"},
	} {
		before := len(logs.String())

		f.SetTargets(step.to, nil)

		if got := logs.String()[before:]; got != step.want {
			t.Errorf("targets %v: log %q, want %q", step.to, got, step.want)
		}
	}

	none, logs := newFeed(Outputs{})
	none.SetTargets([]netip.AddrPort{target(1)}, nil)
	none.SetGDL90(false)

	if got := logs.String(); got != "" {
		t.Errorf("without UDP: log %q", got)
	}
}

// The ownship report carries the sample's fields: the altitude MSL in
// feet, as it has no pressure altitude, the vertical speed, and below
// 2 kt the heading as its track.
func TestGDL90OwnReport(t *testing.T) {
	t.Parallel()

	s := position.Sample{
		Lat: 51.5, Lon: 12.25, AltM: 1000 * position.FeetToMeters, GSKnots: 100,
		TrackTrue: 90, HeadingTrue: 80, OnGround: true, VSFpm: 700,
	}

	own := ownReport(s, "MSFS")
	if own.Callsign != "MSFS" || own.Lat != 51.5 || own.Lon != 12.25 ||
		math.Abs(own.AltFt-1000) > 1e-9 || own.GSKnots != 100 || own.TrackTrue != 90 ||
		own.VSFpm != 700 || own.IsHeading || own.ICAO != ownICAO || own.Airborne ||
		own.Emitter != gdl90.EmitterNoInfo || own.NIC != gdl90NIC || own.NACp != gdl90NACp {
		t.Errorf("ownReport = %+v", own)
	}

	s.OnGround = false
	if own = ownReport(s, "MSFS"); !own.Airborne {
		t.Error("ownReport off the ground: not airborne")
	}

	// Parked: the track is the heading; a vertical speed that isn't a
	// number is none.
	s.GSKnots, s.VSFpm = 1, math.Inf(1)
	if own = ownReport(s, "MSFS"); !own.IsHeading || own.TrackTrue != 80 ||
		!math.IsNaN(own.VSFpm) {
		t.Errorf("ownReport parked = %+v", own)
	}
}

// Each kind of aircraft is the GDL90 emitter category of its number, see
// position.Category, which trafficReport sends as it is.
func TestCategoriesAreEmitters(t *testing.T) {
	t.Parallel()

	for category, emitter := range map[position.Category]gdl90.Emitter{
		position.CategoryNone:       gdl90.EmitterNoInfo,
		position.CategoryLight:      gdl90.EmitterLight,
		position.CategorySmall:      gdl90.EmitterSmall,
		position.CategoryLarge:      gdl90.EmitterLarge,
		position.CategoryHeavy:      gdl90.EmitterHeavy,
		position.CategoryRotorcraft: gdl90.EmitterRotorcraft,
		position.CategoryGlider:     gdl90.EmitterGlider,
	} {
		if got := trafficReport(&position.Traffic{Category: category},
			&position.Sample{}).Emitter; got != emitter {
			t.Errorf("category %d: emitter %d, want %d", category, got, emitter)
		}
	}
}

// A traffic report carries the target's fields: the altitude MSL in
// feet, as the own aircraft has no pressure altitude, the vertical
// speed, extrapolated where the target says so, and its category as its
// emitter category.
func TestGDL90TrafficReport(t *testing.T) {
	t.Parallel()

	traffic := position.Traffic{
		Callsign: "DLH123", Lat: 51, Lon: 12, AltM: 3000 * position.FeetToMeters, VSFpm: -700,
		TrackTrue: 270, GSKnots: 250, ICAO: 0x123456, Category: position.CategoryLarge,
		Airborne: true, Extrapolated: true,
	}

	r := trafficReport(&traffic, &position.Sample{})
	if r.Callsign != "DLH123" || r.Lat != 51 || r.Lon != 12 || math.Abs(r.AltFt-3000) > 1e-9 ||
		r.VSFpm != -700 || r.TrackTrue != 270 || r.GSKnots != 250 || r.ICAO != 0x123456 ||
		r.Emitter != gdl90.EmitterLarge || !r.Airborne || r.NIC != gdl90NIC ||
		r.NACp != gdl90NACp || !r.Extrapolated || r.IsHeading {
		t.Errorf("trafficReport = %+v", r)
	}

	// Paused or held, sent at 0 kt, it still moved along its track, which
	// is no heading; one the sim told too slow for a track has its heading.
	still := movedOn([]position.Traffic{traffic}, trafficMove{pausedAt: time.Now()})

	r = trafficReport(&still[0], &position.Sample{})
	if r.GSKnots != 0 || r.TrackTrue != 270 || r.IsHeading {
		t.Errorf("paused: trafficReport = %+v", r)
	}

	traffic.GSKnots, traffic.TrackIsHeading = 1, true
	if r = trafficReport(&traffic, &position.Sample{}); !r.IsHeading {
		t.Errorf("slow: trafficReport = %+v", r)
	}
}

// The reports carry pressure altitudes, as
// position.Traffic.PressureAltitudeFt compares them; the geometric
// altitude stays MSL.
func TestGDL90PressureAltitude(t *testing.T) {
	t.Parallel()

	pressure := position.Sample{
		Lat: 51.5, Lon: 12.25, AltM: 3000 * position.FeetToMeters, PressureOffsetFt: 400,
	}
	traffic := position.Traffic{AltM: 5000 * position.FeetToMeters}

	own, r := ownReport(pressure, "T"), trafficReport(&traffic, &pressure)
	if own.AltFt != 3400 || math.Abs(r.AltFt-5400) > 1e-6 {
		t.Errorf("own %v ft, target %v ft; want 3400 and 5400", own.AltFt, r.AltFt)
	}

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetLive(true)
		f.Update(pressure)
		runFeed(t, f)

		time.Sleep(time.Second)
		synctest.Wait()

		var ownAlt, geoAlt []byte

		for _, m := range u.gdlMessages(gdlTarget(1)) {
			switch m[0] {
			case idOwnship:
				ownAlt = m[11:13]
			case idGeoAlt:
				geoAlt = m[1:3]
			}
		}

		// 3400 ft in 25 ft steps from -1000 ft, 176 or 0xB0, in the
		// 12 bits before the misc bits; 3000 ft in 5 ft steps, 600.
		if len(ownAlt) != 2 || ownAlt[0] != 0x0B || ownAlt[1]>>4 != 0 ||
			len(geoAlt) != 2 || geoAlt[0] != 0x02 || geoAlt[1] != 0x58 {
			t.Errorf("ownship altitude % X, geometric % X", ownAlt, geoAlt)
		}
	})
}

// Lines said under the feed's lock and logged after it come in the order
// said: one said before another of its kind already logged is stale, and
// dropped, one of another kind isn't.
func TestLogLinesInOrder(t *testing.T) {
	t.Parallel()

	f, logs := newFeed(Outputs{})

	f.mu.Lock()
	stale := f.lineLocked(weatherKind, "gdl90: weather: no METARs of the sim's left to send")
	gdl := f.lineLocked(gdl90Kind, "gdl90: GDL90 off")
	latest := f.lineLocked(weatherKind, "gdl90: weather: 1 METAR of the sim's")
	none := f.lineLocked(weatherKind, "")
	f.mu.Unlock()

	f.logGDL90(latest)
	f.logGDL90(none)
	f.logGDL90(stale)
	f.logGDL90(gdl)

	want := "gdl90: weather: 1 METAR of the sim's\ngdl90: GDL90 off\n"
	if got := logs.String(); got != want {
		t.Errorf("logged %q, want %q", got, want)
	}
}

// Each call that says a line for the log says it as of its kind: one of
// another kind would drop a newer line of that kind, or let a stale one
// of its own through.
func TestLogLineKinds(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, logs := newFeed(Outputs{UDP: &fakeUDP{}, Name: "T"})
		f.SetLive(true)

		logged := func(kind lineKind) uint64 {
			f.logMu.Lock()
			defer f.logMu.Unlock()

			return f.logged[kind]
		}
		said := func() uint64 {
			f.mu.Lock()
			defer f.mu.Unlock()

			return f.lines
		}

		for _, tc := range []struct {
			name string
			kind lineKind
			do   func()
		}{
			{"SetGDL90", gdl90Kind, func() { f.SetGDL90(true) }},
			{"SetTargets", gdl90Kind, func() { f.SetTargets([]netip.AddrPort{target(1)}, nil) }},
			{"SetMETARs", weatherKind, func() { f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "") }},
			{"SetMETARs's notes", lookupsKind, func() {
				f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "nearby, nearest first: EDDP own METAR")
			}},
			{"weatherDue", weatherKind, func() {
				time.Sleep(3 * time.Hour)
				f.weatherDue(51, 12, time.Now())
			}},
		} {
			var others [lineKinds]uint64
			for kind := range lineKinds {
				others[kind] = logged(kind)
			}

			before := logs.String()

			tc.do()

			if logs.String() == before {
				t.Fatalf("%s logged nothing", tc.name)
			}

			if logged(tc.kind) != said() {
				t.Errorf("%s: its line not logged as of its kind", tc.name)
			}

			for kind := range lineKinds {
				if kind != tc.kind && logged(kind) != others[kind] {
					t.Errorf("%s: logged as of kind %d too", tc.name, kind)
				}
			}
		}
	})
}
