package feed

import (
	"bytes"
	"fmt"
	"math"
	"net/netip"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// idUplink is GDL90's Uplink Data message's ID.
const idUplink = 7

// metars are the METARs of stations, checked by fisb.NewMETAR, each of
// text, if given, else of a report of its own.
func metars(t *testing.T, text string, stations ...string) []fisb.METAR {
	t.Helper()

	out := make([]fisb.METAR, 0, len(stations))

	for _, s := range stations {
		report := text
		if report == "" {
			report = s + " 121850Z 24010KT 9999 FEW040 08/02 Q1018"
		}

		m, err := fisb.NewMETAR(s, report)
		if err != nil {
			t.Fatal(err)
		}

		out = append(out, m)
	}

	return out
}

// uplinks are the Uplink Data messages sent to gdlTarget(1).
func (u *fakeUDP) uplinks() [][]byte {
	var out [][]byte

	for _, m := range u.gdlMessages(gdlTarget(1)) {
		if m[0] == idUplink {
			out = append(out, m)
		}
	}

	return out
}

// weatherLines are the log's lines of the METARs.
func weatherLines(logs fmt.Stringer) []string {
	var out []string

	for line := range strings.Lines(logs.String()) {
		if _, rest, ok := strings.Cut(line, "gdl90: weather: "); ok {
			out = append(out, strings.TrimSpace(rest))
		}
	}

	return out
}

// uplinkCounts checks that each heartbeat sent to gdlTarget(1) counts
// the uplinks sent since the one before, in the last second, and returns
// how many they counted.
func uplinkCounts(t *testing.T, u *fakeUDP) int {
	t.Helper()

	counted, since := 0, 0

	for _, m := range u.gdlMessages(gdlTarget(1)) {
		switch m[0] {
		case idUplink:
			since++
		case idHeartbeat:
			if got := int(m[5] >> 3); got != since {
				t.Errorf("heartbeat counts %d uplinks, %d were sent", got, since)
			}

			counted += since
			since = 0
		}
	}

	return counted
}

// The METARs go in a flight, from a ground station at the own aircraft,
// once a second, as a ground station broadcasts, each counted by the
// next heartbeat; the log tells their stations as those change.
func TestWeatherSent(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, logs := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)

		if f.WeatherSet() != 0 {
			t.Fatal("weather wanted without a flight")
		}

		f.SetLive(true)

		if f.WeatherSet() == 0 {
			t.Fatal("no weather wanted with GDL90 on, in a flight")
		}

		f.Update(flying())
		f.SetMETARs(1, metars(t, "", "EDDP", "EDAQ"))
		runFeed(t, f)

		time.Sleep(time.Second)
		synctest.Wait()

		sent := u.uplinks()
		if len(sent) != 1 || len(sent[0]) != 1+3+fisb.PayloadLen {
			t.Fatalf("%d uplinks in the first second", len(sent))
		}

		// The ground station is the own aircraft, at 51° N 12° E, moved
		// on a little, see toSendLocked.
		head, near := sent[0][4:12], fisb.Header(51, 12)
		if !bytes.Equal(head[:2], near[:2]) || !bytes.Equal(head[3:5], near[3:5]) ||
			!bytes.Equal(head[6:], near[6:]) {
			t.Errorf("header % X, want about % X", head, near)
		}

		// Once a second, as a ground station broadcasts.
		time.Sleep(59 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 60 {
			t.Errorf("%d uplinks in a minute, want 60", n)
		}

		// The latest of a station goes from the next second on, with the
		// others.
		newer := metars(t, "EDDP 121920Z 25012KT CAVOK 07/01 Q1017", "EDDP")
		f.SetMETARs(1, newer)
		time.Sleep(500 * time.Millisecond)
		synctest.Wait()

		sent = u.uplinks()
		want := fisb.Uplinks(append(metars(t, "", "EDAQ"), newer...), 0, 0, time.Now())

		if len(sent) != 61 || len(want) != 1 || !bytes.Equal(sent[60][12:], want[0][8:]) {
			t.Errorf("%d uplinks, the last not of EDAQ's and EDDP's newer METAR", len(sent))
		}

		// The flight ends before the next heartbeat: it counts them, the
		// ones after it none.
		f.SetLive(false)
		time.Sleep(3 * time.Second)
		synctest.Wait()

		if counted := uplinkCounts(t, u); counted != 61 || len(u.uplinks()) != 61 {
			t.Errorf("heartbeats counted %d uplinks of %d, want 61", counted, len(u.uplinks()))
		}

		lines := []string{"2 METARs of the sim's, as FIS-B uplinks: EDAQ, EDDP"}
		if got := weatherLines(logs); strings.Join(got, "|") != strings.Join(lines, "|") {
			t.Errorf("logged %q, want %q", got, lines)
		}
	})
}

// Without a flight, or without GDL90, no METAR goes, nor is wanted, nor
// kept without a flight or of another one.
func TestWeatherNotSent(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, logs := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.Update(flying())
		runFeed(t, f)

		// No flight runs: none is kept, nor wanted.
		if f.WeatherSet() != 0 {
			t.Error("wanted without a flight")
		}

		f.SetMETARs(0, metars(t, "", "EDDP"))
		f.SetLive(true)
		f.Update(flying())
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 0 || len(weatherLines(logs)) != 0 {
			t.Errorf("%d uplinks of METARs from before the flight, logged %q", n,
				weatherLines(logs))
		}

		// Of a flight before this one: none is kept.
		f.SetMETARs(0, metars(t, "", "EDDP"))
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 0 {
			t.Errorf("%d uplinks of another flight's METARs", n)
		}

		f.SetLive(false)
		f.SetLive(true)
		f.Update(flying())
		f.SetMETARs(1, metars(t, "", "EDDP"))
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 0 {
			t.Errorf("%d uplinks of the flight before's METARs", n)
		}

		// GDL90 off: nothing, nor wanted.
		f.SetGDL90(false)
		f.SetMETARs(2, metars(t, "", "EDDP"))
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 0 || f.WeatherSet() != 0 {
			t.Errorf("GDL90 off: %d uplinks, set %d", n, f.WeatherSet())
		}

		// On again: at once.
		f.SetGDL90(true)
		time.Sleep(time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 1 {
			t.Errorf("GDL90 on again: %d uplinks", n)
		}

		// The flight ended: none.
		f.SetLive(false)
		time.Sleep(2 * time.Minute)
		synctest.Wait()

		if n := len(u.uplinks()); n != 1 {
			t.Errorf("after the flight: %d uplinks", n)
		}
	})

	f, _ := newFeed(Outputs{Name: "T"})
	f.SetLive(true)

	if f.WeatherSet() != 0 {
		t.Error("weather wanted without UDP")
	}
}

// GDL90 turned off right after the METARs went: its heartbeat once on
// again counts none, as none went in its last second.
func TestWeatherCountGDL90Off(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetLive(true)
		f.Update(flying())
		f.SetMETARs(1, metars(t, "", "EDDP"))
		runFeed(t, f)

		// The METARs go with the first tick's heartbeat, at 0.2 s.
		time.Sleep(500 * time.Millisecond)
		synctest.Wait()
		f.SetGDL90(false)
		time.Sleep(2 * time.Second)
		synctest.Wait()

		before := len(u.gdlMessages(gdlTarget(1)))

		f.SetGDL90(true)
		time.Sleep(500 * time.Millisecond)
		synctest.Wait()

		after := u.gdlMessages(gdlTarget(1))[before:]
		// Then they go on, after the heartbeat.
		if len(u.uplinks()) != 2 || len(after) == 0 || after[0][0] != idHeartbeat ||
			after[0][5]>>3 != 0 {
			t.Errorf("%d uplinks; first message after GDL90 on again % X", len(u.uplinks()),
				after[:min(1, len(after))])
		}
	})
}

// METARs are kept for metarKeep, of their flight only, maxMETARs at most;
// the log tells as none are left.
func TestWeatherKept(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, logs := newFeed(Outputs{UDP: &fakeUDP{}, Name: "T"})
		f.SetLive(true)

		f.SetMETARs(1, metars(t, "", "EDDP"))
		time.Sleep(time.Hour)
		f.SetMETARs(1, metars(t, "", "EDAQ"))

		if n := len(f.weatherDue(51, 12, time.Now())); n != 1 {
			t.Fatalf("%d uplinks", n)
		}

		time.Sleep(time.Hour)

		if n := len(f.weatherDue(51, 12, time.Now())); n != 1 {
			t.Fatalf("%d uplinks an hour on", n)
		}

		// A new flight drops the rest, but for the set told, as the EFB
		// app tells the flight by the sim's: it hands them over once, not
		// again as the set would change with a drop.
		set := f.WeatherSet()

		f.SetLive(false)
		f.SetLive(true)

		if f.WeatherSet() != set {
			t.Errorf("set %d in the next flight, before the drop, was %d", f.WeatherSet(), set)
		}

		if n := len(f.weatherDue(51, 12, time.Now())); n != 0 {
			t.Errorf("%d uplinks in a new flight", n)
		}

		f.SetMETARs(2, nil)

		if f.WeatherSet() != set {
			t.Errorf("set %d after the drop, was %d", f.WeatherSet(), set)
		}

		want := []string{
			"1 METAR of the sim's, as FIS-B uplinks: EDDP",
			"2 METARs of the sim's, as FIS-B uplinks: EDAQ, EDDP",
			"1 METAR of the sim's, as FIS-B uplinks: EDAQ",
			"no METARs of the sim's left to send",
		}
		if got := weatherLines(logs); strings.Join(got, "|") != strings.Join(want, "|") {
			t.Errorf("logged %q, want %q", got, want)
		}

		// The oldest go beyond maxMETARs.
		many := make([]fisb.METAR, 0, maxMETARs+5)

		for i := range maxMETARs + 5 {
			many = append(many, metars(t, "", fmt.Sprintf("E%03d", i))...)
			f.SetMETARs(2, many[i:])
			time.Sleep(time.Second)
		}

		f.mu.Lock()
		_, first := f.weather.metars["E000"]
		_, last := f.weather.metars[fmt.Sprintf("E%03d", maxMETARs+4)]
		n := len(f.weather.metars)
		f.mu.Unlock()

		if n != maxMETARs || first || !last {
			t.Errorf("kept %d, the first %t, the last %t", n, first, last)
		}
	})
}

// A session's end drops the METARs: none of a session before goes in
// the next one's flight of the same number, as those count from 1 again;
// the set of them, which the EFB app is told, changes.
func TestWeatherSession(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, logs := newFeed(Outputs{UDP: &fakeUDP{}, Name: "T"})
		f.SetConnected(true)
		f.SetLive(true)
		set := f.WeatherSet()
		f.SetMETARs(1, metars(t, "", "EDDP"))

		if n := len(f.weatherDue(51, 12, time.Now())); n != 1 || set == 0 ||
			f.WeatherSet() != set {
			t.Fatalf("%d uplinks, set %d, then %d", n, set, f.WeatherSet())
		}

		// MSFS quits; it starts again, a new flight elsewhere. The set
		// differs, so that the EFB app hands the METARs over anew, also
		// should it see no answer between.
		f.SetLive(false)
		f.SetConnected(false)
		time.Sleep(10 * time.Minute)
		f.SetConnected(true)
		f.SetLive(true)

		if f.SimFlight() != 1 || f.WeatherSet() == set || f.WeatherSet() == 0 {
			t.Fatalf("flight %d, set %d, before %d", f.SimFlight(), f.WeatherSet(), set)
		}

		if n := len(f.weatherDue(45, 9, time.Now())); n != 0 {
			t.Errorf("%d uplinks of the session before's METARs", n)
		}

		if got := weatherLines(logs); len(got) != 2 ||
			got[1] != "no METARs of the sim's left to send" {
			t.Errorf("logged %q", got)
		}
	})
}

// stationAt is the ground station's position in an Uplink Data message,
// as a receiver reads it.
func stationAt(msg []byte) (float64, float64) {
	b := msg[4:12]
	la := uint32(b[0])<<15 | uint32(b[1])<<7 | uint32(b[2])>>1
	lo := uint32(b[2]&1)<<23 | uint32(b[3])<<15 | uint32(b[4])<<7 | uint32(b[5])>>1
	lat, lon := float64(la)*360/(1<<24), float64(lo)*360/(1<<24)

	if lat > 90 {
		lat -= 180
	}

	if lon > 180 {
		lon -= 360
	}

	return lat, lon
}

// The ground station stays where the own aircraft was as the flight's
// first uplink went, as the aircraft flies on; a new flight, or a new
// session, places it anew.
func TestWeatherStationFixed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, _ := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetConnected(true)
		f.SetLive(true)
		f.Update(flying())
		runFeed(t, f)

		// No METAR yet: no uplink, nor a station placed.
		time.Sleep(2 * time.Second)
		f.Update(position.Sample{Lat: 51.2, Lon: 12.1, GSKnots: 100})
		f.SetMETARs(1, metars(t, "", "EDDP"))
		time.Sleep(time.Second)
		synctest.Wait()

		near := func(want [2]float64, why string) {
			t.Helper()

			sent := u.uplinks()
			if len(sent) == 0 {
				t.Fatalf("%s: no uplink", why)
			}

			lat, lon := stationAt(sent[len(sent)-1])
			if math.Abs(lat-want[0]) > 0.001 || math.Abs(lon-want[1]) > 0.001 {
				t.Errorf("%s: station at %.4f, %.4f, want %v", why, lat, lon, want)
			}
		}

		near([2]float64{51.2, 12.1}, "first")

		// The aircraft flies on, far: the station stays.
		for i := range 10 {
			f.Update(position.Sample{Lat: 51.2 + float64(i)/10, Lon: 12.1, GSKnots: 120})
			time.Sleep(time.Second)
		}

		synctest.Wait()
		near([2]float64{51.2, 12.1}, "flown on")

		// The next flight, elsewhere: placed anew.
		f.SetLive(false)
		f.SetLive(true)
		f.Update(position.Sample{Lat: 48.35, Lon: 11.79})
		f.SetMETARs(2, metars(t, "", "EDDM"))
		time.Sleep(time.Second)
		synctest.Wait()
		near([2]float64{48.35, 11.79}, "next flight")

		// A new session, whose flight 1 is the first again.
		f.SetLive(false)
		f.SetConnected(false)
		f.SetConnected(true)
		f.SetLive(true)
		f.Update(position.Sample{Lat: 50.03, Lon: 8.57})
		f.SetMETARs(1, metars(t, "", "EDDF"))
		time.Sleep(time.Second)
		synctest.Wait()
		near([2]float64{50.03, 8.57}, "new session")
	})
}
