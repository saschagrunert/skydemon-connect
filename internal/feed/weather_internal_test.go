package feed

import (
	"bytes"
	"fmt"
	"maps"
	"math"
	"net/netip"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fisb"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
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

// weatherFeed is a feed that wants the sim's METARs once a flight runs:
// over UDP, with GDL90 to a target.
func weatherFeed() (*Feed, *testutil.Buffer) {
	f, logs := newFeed(Outputs{UDP: &fakeUDP{}, Name: "T"})
	f.SetTargets([]netip.AddrPort{target(1)}, nil)

	return f, logs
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
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP", "EDAQ"), "")
		runFeed(t, f)

		time.Sleep(time.Second)
		synctest.Wait()

		sent := u.uplinks()
		if len(sent) != 1 || len(sent[0]) != 1+3+fisb.PayloadLen {
			t.Fatalf("%d uplinks in the first second", len(sent))
		}

		// The ground station is the own aircraft, at 51° N 12° E, moved
		// on a little, see toSendLocked.
		near := fisb.Header(fisb.GroundStation{Lat: 51, Lon: 12, Slot: flightSlot})

		head := sent[0][4:12]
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
		f.SetMETARs(f.WeatherSet(), 1, newer, "")
		time.Sleep(500 * time.Millisecond)
		synctest.Wait()

		both := append(metars(t, "", "EDAQ"), newer...)
		want := fisb.Uplinks(both, fisb.GroundStation{}, time.Now())

		sent = u.uplinks()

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

		lines := []string{
			"2 METARs of the sim's, as FIS-B uplinks from the flight's ground station: EDAQ, EDDP",
		}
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

		f.SetMETARs(f.WeatherSet(), 0, metars(t, "", "EDDP"), "")
		f.SetLive(true)
		f.Update(flying())
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 0 || len(weatherLines(logs)) != 0 {
			t.Errorf("%d uplinks of METARs from before the flight, logged %q", n,
				weatherLines(logs))
		}

		// Of a flight before this one: none is kept.
		f.SetMETARs(f.WeatherSet(), 0, metars(t, "", "EDDP"), "")
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 0 {
			t.Errorf("%d uplinks of another flight's METARs", n)
		}

		f.SetLive(false)
		f.SetLive(true)
		f.Update(flying())
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "")
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if n := len(u.uplinks()); n != 0 {
			t.Errorf("%d uplinks of the flight before's METARs", n)
		}

		// GDL90 off: nothing, nor wanted.
		set := f.WeatherSet()
		f.SetGDL90(false)
		f.SetMETARs(set, 2, metars(t, "", "EDDP"), "")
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

		// Its only target at GDL90's port, which gets the ForeFlight
		// messages there: GDL90 goes nowhere, so none is wanted; the
		// same set again once it goes somewhere.
		f.SetTargets([]netip.AddrPort{gdlTarget(1)}, nil)

		if got := f.WeatherSet(); got != 0 {
			t.Errorf("no GDL90 target: set %d", got)
		}

		f.SetTargets([]netip.AddrPort{target(1)}, nil)

		if got := f.WeatherSet(); got != set {
			t.Errorf("a GDL90 target again: set %d, want %d", got, set)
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
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "")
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

// METARs are kept for metarKeep, of their flight only, fisb.MaxMETARs at
// most; the log tells as none are left.
func TestWeatherKept(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, logs := weatherFeed()
		f.SetLive(true)

		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "")
		time.Sleep(time.Hour)
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDAQ"), "")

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

		f.SetMETARs(f.WeatherSet(), 2, nil, "")

		if f.WeatherSet() != set {
			t.Errorf("set %d after the drop, was %d", f.WeatherSet(), set)
		}

		want := []string{
			"1 METAR of the sim's, as FIS-B uplinks from the flight's ground station: EDDP",
			"2 METARs of the sim's, as FIS-B uplinks from the flight's ground station: EDAQ, EDDP",
			"1 METAR of the sim's, as FIS-B uplinks from the flight's ground station: EDAQ",
			"no METARs of the sim's left to send",
		}
		if got := weatherLines(logs); strings.Join(got, "|") != strings.Join(want, "|") {
			t.Errorf("logged %q, want %q", got, want)
		}

		// The oldest go beyond fisb.MaxMETARs.
		many := make([]fisb.METAR, 0, fisb.MaxMETARs+5)

		for i := range fisb.MaxMETARs + 5 {
			many = append(many, metars(t, "", fmt.Sprintf("E%03d", i))...)
			f.SetMETARs(f.WeatherSet(), 2, many[i:], "")
			time.Sleep(time.Second)
		}

		f.mu.Lock()
		_, first := f.weather.metars["E000"]
		_, last := f.weather.metars[fmt.Sprintf("E%03d", fisb.MaxMETARs+4)]
		n := len(f.weather.metars)
		f.mu.Unlock()

		if n != fisb.MaxMETARs || first || !last {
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
		f, logs := weatherFeed()
		f.SetConnected(true)
		f.SetLive(true)
		set := f.WeatherSet()
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "")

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

		// A lookup that began before the reconnect finishes now.
		f.SetMETARs(set, 1, metars(t, "", "EDDP"), "")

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

// The flight's ground station stays where the own aircraft was as the
// first METAR without a position went from it, see weatherDue, as the
// aircraft flies on; a new flight, or a new session, places it anew.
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
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "")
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
		f.SetMETARs(f.WeatherSet(), 2, metars(t, "", "EDDM"), "")
		time.Sleep(time.Second)
		synctest.Wait()
		near([2]float64{48.35, 11.79}, "next flight")

		// A new session, whose flight 1 is the first again.
		f.SetLive(false)
		f.SetConnected(false)
		f.SetConnected(true)
		f.SetLive(true)
		f.Update(position.Sample{Lat: 50.03, Lon: 8.57})
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDF"), "")
		time.Sleep(time.Second)
		synctest.Wait()
		near([2]float64{50.03, 8.57}, "new session")
	})
}

// placed is the METAR of station, see metars, placed at its airport, at
// lat and lon.
func placed(t *testing.T, station string, lat, lon float64) fisb.METAR {
	t.Helper()

	metar := metars(t, "", station)[0]

	err := metar.Place(lat, lon)
	if err != nil {
		t.Fatal(err)
	}

	return metar
}

// slotOf is the slot of the ground station of an Uplink Data message.
func slotOf(msg []byte) int { return int(msg[4+6] & 0x1F) }

// stationsOf are the ground stations of msgs, Uplink Data messages, each
// where it is, to 4 decimals, and its slot, e.g. "48.4254 10.9317 #2".
func stationsOf(msgs [][]byte) []string {
	out := make([]string, len(msgs))

	for i, m := range msgs {
		lat, lon := stationAt(m)
		out[i] = fmt.Sprintf("%.4f %.4f #%d", lat, lon, slotOf(m))
	}

	return out
}

// Each METAR placed at its airport goes from a ground station there, in
// an uplink of its own, in a slot of its own, once a second, each counted
// by the next heartbeat; those not placed together from the flight's,
// first; the log tells which go from where.
func TestWeatherAirports(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		u := &fakeUDP{}
		f, logs := newFeed(Outputs{UDP: u, Name: "T", NoAttitude: true})
		f.SetTargets([]netip.AddrPort{target(1)}, nil)
		f.SetLive(true)
		f.Update(flying())

		edma, eddm := placed(t, "EDMA", 48.4254, 10.9317), placed(t, "EDDM", 48.3538, 11.7861)
		f.SetMETARs(
			f.WeatherSet(),
			1,
			append([]fisb.METAR{edma, eddm}, metars(t, "", "EDAQ", "EDDP")...),
			"",
		)
		runFeed(t, f)

		time.Sleep(time.Second)
		synctest.Wait()

		sent := u.uplinks()
		want := []string{"51.0000 12.0000 #1", "48.3538 11.7861 #2", "48.4254 10.9317 #3"}

		if got := stationsOf(sent); strings.Join(got, "|") != strings.Join(want, "|") {
			t.Fatalf("stations %q, want %q", got, want)
		}

		// Each airport's its METAR alone; the flight's the others.
		now := time.Now()
		airport := fisb.Uplinks([]fisb.METAR{eddm},
			fisb.GroundStation{Lat: 48.3538, Lon: 11.7861, Slot: 2}, now)
		others := fisb.Uplinks(metars(t, "", "EDAQ", "EDDP"), fisb.GroundStation{}, now)

		if !bytes.Equal(sent[1][4:], airport[0]) || !bytes.Equal(sent[0][12:], others[0][8:]) {
			t.Errorf("uplinks not of EDDM's METAR and of EDAQ's and EDDP's")
		}

		// Each station once a second.
		time.Sleep(59 * time.Second)
		synctest.Wait()

		sent = u.uplinks()
		if len(sent) != 3*60 {
			t.Fatalf("%d uplinks in a minute, want %d", len(sent), 3*60)
		}

		for i := range 60 {
			got := stationsOf(sent[3*i : 3*i+3])
			if strings.Join(got, "|") != strings.Join(want, "|") {
				t.Fatalf("second %d: stations %q", i, got)
			}
		}

		f.SetLive(false)
		time.Sleep(2 * time.Second)
		synctest.Wait()

		if counted := uplinkCounts(t, u); counted != 3*60 {
			t.Errorf("heartbeats counted %d uplinks, want %d", counted, 3*60)
		}

		lines := []string{
			"4 METARs of the sim's, as FIS-B uplinks from their airports: EDDM, EDMA; " +
				"from the flight's ground station: EDAQ, EDDP",
		}
		if got := weatherLines(logs); strings.Join(got, "|") != strings.Join(lines, "|") {
			t.Errorf("logged %q, want %q", got, lines)
		}
	})
}

// An airport's ground station never moves, nor changes its slot: its
// METAR's next, placed elsewhere or not at all, goes from it too, while
// others come and go. One dropped, by metarKeep or beyond fisb.MaxMETARs,
// takes its station with it, whose slot another gets.
func TestWeatherAirportsFixed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, logs := weatherFeed()
		f.SetLive(true)

		due := func() []string {
			msgs := f.weatherDue(51, 12, time.Now())
			for i, m := range msgs {
				msgs[i] = unframed(string(m))
			}

			return stationsOf(msgs)
		}

		check := func(why string, want ...string) {
			t.Helper()

			if got := due(); strings.Join(got, "|") != strings.Join(want, "|") {
				t.Errorf("%s: stations %q, want %q", why, got, want)
			}
		}

		f.SetMETARs(f.WeatherSet(), 1, []fisb.METAR{placed(t, "EDMA", 48.4254, 10.9317)}, "")
		check("first", "48.4254 10.9317 #2")

		// Placed elsewhere, then not at all: where it was.
		f.SetMETARs(
			f.WeatherSet(),
			1,
			[]fisb.METAR{placed(t, "EDMA", 48.5, 11), placed(t, "EDDM", 48.3538, 11.7861)},
			"",
		)
		check("elsewhere", "48.3538 11.7861 #3", "48.4254 10.9317 #2")

		time.Sleep(time.Hour)
		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDMA", "EDDN"), "")
		check("unplaced", "51.0000 12.0000 #1", "48.3538 11.7861 #3", "48.4254 10.9317 #2")

		// EDDM goes after metarKeep, its station with it; the next
		// airport's gets a slot never used, not EDDM's.
		time.Sleep(time.Hour)
		f.SetMETARs(f.WeatherSet(), 1, []fisb.METAR{placed(t, "EDDF", 50.0333, 8.5706)}, "")
		check("EDDM kept no longer",
			"51.0000 12.0000 #1", "50.0333 8.5706 #4", "48.4254 10.9317 #2")

		want := []string{
			"1 METAR of the sim's, as FIS-B uplinks from its airport: EDMA",
			"2 METARs of the sim's, as FIS-B uplinks from their airports: EDDM, EDMA",
			"3 METARs of the sim's, as FIS-B uplinks from their airports: EDDM, EDMA; " +
				"from the flight's ground station: EDDN",
			"3 METARs of the sim's, as FIS-B uplinks from their airports: EDDF, EDMA; " +
				"from the flight's ground station: EDDN",
		}
		if got := weatherLines(logs); strings.Join(got, "|") != strings.Join(want, "|") {
			t.Errorf("logged %q, want %q", got, want)
		}

		// A new flight drops them all, their stations too: placed anew,
		// in a slot not used yet.
		f.SetLive(false)
		f.SetLive(true)
		f.SetMETARs(f.WeatherSet(), 2, []fisb.METAR{placed(t, "EDMA", 48.5, 11)}, "")
		check("next flight", "48.5000 11.0000 #5")
	})
}

// Beyond fisb.MaxMETARs, without the own aircraft's position, the oldest
// go, with their stations: those kept are as many as the slots after the
// flight's, each in its own, 2 to 31, and their uplinks of a second fewer
// than the heartbeat counts at most.
func TestWeatherAirportsCapped(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, _ := weatherFeed()
		f.SetLive(true)

		f.SetMETARs(f.WeatherSet(), 1, []fisb.METAR{placed(t, "EDMA", 48.4254, 10.9317)}, "")
		time.Sleep(time.Minute)

		// As many as the EFB app sends at most, all placed.
		many := make([]fisb.METAR, 0, fisb.MaxMETARs)
		for i := range fisb.MaxMETARs {
			many = append(many, placed(t, fmt.Sprintf("E%03d", i), 50+float64(i)/100, 10))
		}

		f.SetMETARs(f.WeatherSet(), 1, many, "")

		msgs := f.weatherDue(51, 12, time.Now())
		slots := map[int]bool{}

		for _, m := range msgs {
			slots[slotOf(unframed(string(m)))] = true
		}

		for slot := flightSlot + 1; slot <= fisb.MaxSlot; slot++ {
			delete(slots, slot)
		}

		f.mu.Lock()
		_, edma := f.weather.metars["EDMA"]
		n := len(f.weather.metars)
		f.mu.Unlock()

		if len(msgs) != fisb.MaxMETARs || len(slots) != 0 ||
			fisb.MaxMETARs != fisb.MaxSlot-flightSlot || edma || n != fisb.MaxMETARs {
			t.Errorf("%d uplinks, slots %v besides 2 to 31; kept %d, EDMA %t",
				len(msgs), slots, n, edma)
		}
	})
}

// Beyond fisb.MaxMETARs, those of the oldest hand-over go first, of one
// the farthest from the own aircraft first: flying from EDDP to EDMA,
// whose METAR the last hand-over lacks, EDMA's of the one before stays,
// the nearby airports of the first two, since passed, go.
func TestWeatherAirportsCappedByAge(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, _ := weatherFeed()
		f.SetLive(true)

		eddp, edma := placed(t, "EDDP", 51.4239, 12.2364), placed(t, "EDMA", 48.4254, 10.9317)

		for round := range 4 {
			lat := 51.4 - float64(round)/2
			f.Update(position.Sample{Lat: lat, Lon: 12, GSKnots: 100})

			handOver := []fisb.METAR{eddp, edma}
			if round == 3 {
				handOver = handOver[:1]
			}

			// The 10 nearest, northwards, the farthest last.
			for i := range 10 {
				handOver = append(handOver,
					placed(t, fmt.Sprintf("R%dN%d", round, i), lat+float64(i)/100, 12.1))
			}

			f.SetMETARs(f.WeatherSet(), 1, handOver, "")
			time.Sleep(5 * time.Minute)
		}

		f.mu.Lock()
		kept := slices.Sorted(maps.Keys(f.weather.metars))
		f.mu.Unlock()

		count := func(prefix string) int {
			n := 0

			for _, station := range kept {
				if strings.HasPrefix(station, prefix) {
					n++
				}
			}

			return n
		}

		if len(kept) != fisb.MaxMETARs || !slices.Contains(kept, "EDMA") ||
			!slices.Contains(kept, "EDDP") || count("R0") != 0 || count("R1") != 8 ||
			count("R2") != 10 || count("R3") != 10 || slices.Contains(kept, "R1N8") ||
			slices.Contains(kept, "R1N9") {
			t.Errorf("kept %q", kept)
		}
	})
}

// Of one hand-over, beyond fisb.MaxMETARs: with the own aircraft's
// position, the farthest from it go first, those without one as far as the
// flight's ground station, while placed; without its position, or as far,
// the last handed over first.
func TestWeatherAirportsCapOrder(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		own      bool
		flightAt []float64
		handOver func(t *testing.T) []fisb.METAR
		wantDrop string
	}{
		{
			"no position: the last", false, nil,
			func(t *testing.T) []fisb.METAR {
				t.Helper()

				return []fisb.METAR{placed(t, "FARA", 60, 10), placed(t, "NEAB", 40, 10)}
			},
			"NEAB",
		},
		{
			"the flight's station, far", true,
			[]float64{40, 12},
			func(t *testing.T) []fisb.METAR {
				t.Helper()

				return append(metars(t, "", "UNPL"), placed(t, "NEAR", 51.5, 12))
			},
			"UNPL",
		},
		{
			"as far: the last", true, nil,
			func(t *testing.T) []fisb.METAR {
				t.Helper()

				return metars(t, "", "UNP1", "UNP2")
			},
			"UNP2",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				f, _ := weatherFeed()
				f.SetLive(true)

				if tc.own {
					f.Update(position.Sample{Lat: 51, Lon: 12})
				}

				older := tc.handOver(t)
				f.SetMETARs(f.WeatherSet(), 1, older, "")

				if tc.flightAt != nil {
					f.weatherDue(tc.flightAt[0], tc.flightAt[1], time.Now())
				}

				time.Sleep(time.Minute)

				// One more than room is left for.
				latest := make([]fisb.METAR, 0, fisb.MaxMETARs)
				for i := range fisb.MaxMETARs - len(older) + 1 {
					station := fmt.Sprintf("L%03d", i)
					latest = append(latest, placed(t, station, 51+float64(i)/100, 13))
				}

				f.SetMETARs(f.WeatherSet(), 1, latest, "")

				f.mu.Lock()
				_, dropped := f.weather.metars[tc.wantDrop]
				n := len(f.weather.metars)
				f.mu.Unlock()

				if dropped || n != fisb.MaxMETARs {
					t.Errorf("%s kept %t, %d kept", tc.wantDrop, dropped, n)
				}
			})
		})
	}
}

// METARs that expire together free their slots by station, which the
// next stations get in that order.
func TestWeatherAirportsExpiryOrder(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, _ := weatherFeed()
		f.SetLive(true)

		all := make([]fisb.METAR, 0, fisb.MaxMETARs)
		for i := range fisb.MaxMETARs {
			all = append(all, placed(t, fmt.Sprintf("E%03d", i), 50+float64(i)/100, 10))
		}

		f.SetMETARs(f.WeatherSet(), 1, all, "")
		time.Sleep(time.Hour)
		// E000 to E009 aren't handed over again: they expire together.
		f.SetMETARs(f.WeatherSet(), 1, all[10:], "")
		time.Sleep(time.Hour)

		next := make([]fisb.METAR, 0, 10)
		for i := range 10 {
			next = append(next, placed(t, fmt.Sprintf("N%03d", i), 49+float64(i)/100, 9))
		}

		f.SetMETARs(f.WeatherSet(), 1, next, "")

		f.mu.Lock()
		defer f.mu.Unlock()

		for i := range 10 {
			// E000 had slot 2, E001 slot 3, and so on.
			if got := f.weather.metars[fmt.Sprintf("N%03d", i)].slot; got != 2+i {
				t.Errorf("N%03d in slot %d, want E%03d's %d", i, got, i, 2+i)
			}
		}
	})
}

// A slot freed goes to another station only once none is left that was
// never used, the one freed longest ago first.
func TestWeatherAirportsSlotReuse(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, _ := weatherFeed()
		f.SetLive(true)

		all := make([]fisb.METAR, 0, fisb.MaxMETARs)
		for i := range fisb.MaxMETARs {
			all = append(all, placed(t, fmt.Sprintf("E%03d", i), 50+float64(i)/100, 10))
		}

		without := func(stations ...string) []fisb.METAR {
			return slices.DeleteFunc(slices.Clone(all), func(m fisb.METAR) bool {
				return slices.Contains(stations, m.Station)
			})
		}

		slotOfStation := func(station string) int {
			f.mu.Lock()
			defer f.mu.Unlock()

			return f.weather.metars[station].slot
		}

		// E000 in slot 2, E003 in slot 5: E003 goes first, at 2 h, E000
		// at 3 h.
		f.SetMETARs(f.WeatherSet(), 1, all, "")
		time.Sleep(time.Hour)
		f.SetMETARs(f.WeatherSet(), 1, without("E003"), "")
		time.Sleep(30 * time.Minute)
		f.SetMETARs(f.WeatherSet(), 1, without("E000", "E003"), "")
		time.Sleep(30 * time.Minute)
		f.SetMETARs(f.WeatherSet(), 1, nil, "")
		time.Sleep(time.Hour)
		f.SetMETARs(f.WeatherSet(), 1, []fisb.METAR{placed(t, "NEW1", 49, 9)}, "")
		time.Sleep(time.Minute)
		f.SetMETARs(f.WeatherSet(), 1, []fisb.METAR{placed(t, "NEW2", 49, 8)}, "")

		if a, b := slotOfStation("NEW1"), slotOfStation("NEW2"); a != 5 || b != 2 {
			t.Errorf("slots %d and %d, want 5 and 2", a, b)
		}
	})
}

// The flight's ground station is placed at the own aircraft as the first
// METAR without a position goes, not before, and stays there.
func TestWeatherFlightStationPlaced(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, _ := weatherFeed()
		f.SetLive(true)

		due := func(lat, lon float64) []string {
			msgs := f.weatherDue(lat, lon, time.Now())
			for i, m := range msgs {
				msgs[i] = unframed(string(m))
			}

			return stationsOf(msgs)
		}

		f.SetMETARs(f.WeatherSet(), 1, []fisb.METAR{placed(t, "EDMA", 48.4254, 10.9317)}, "")
		due(51, 12)

		f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDAQ"), "")

		want := "50.0000 10.0000 #1|48.4254 10.9317 #2"
		if got := strings.Join(due(50, 10), "|"); got != want {
			t.Errorf("stations %q, want %q", got, want)
		}

		if got := strings.Join(due(49, 9), "|"); got != want {
			t.Errorf("flown on: stations %q, want %q", got, want)
		}
	})
}

// The log tells which go from their airports, which from the flight's
// ground station.
func TestWeatherFromText(t *testing.T) {
	t.Parallel()

	held := func(metars ...fisb.METAR) []heldMETAR {
		out := make([]heldMETAR, len(metars))
		for i, m := range metars {
			out[i] = heldMETAR{metar: m}
		}

		return out
	}

	edma, eddm := placed(t, "EDMA", 48.4254, 10.9317), placed(t, "EDDM", 48.3538, 11.7861)
	unplaced := metars(t, "", "EDAQ", "EDDP")

	for _, tc := range []struct {
		metars []heldMETAR
		want   string
	}{
		{held(edma), "from its airport: EDMA"},
		{held(eddm, edma), "from their airports: EDDM, EDMA"},
		{held(unplaced[0]), "from the flight's ground station: EDAQ"},
		{
			held(unplaced[0], edma),
			"from its airport: EDMA; from the flight's ground station: EDAQ",
		},
		{
			held(unplaced[0], eddm, edma, unplaced[1]),
			"from their airports: EDDM, EDMA; from the flight's ground station: EDAQ, EDDP",
		},
	} {
		if got := fromText(tc.metars); got != tc.want {
			t.Errorf("%q, want %q", got, tc.want)
		}
	}
}

// The lines of the sim's METARs, of SetMETARs and SetConnected, are of
// their own kind: a GDL90 line said before each, logged after it, isn't
// stale.
func TestWeatherLinesOfTheirKind(t *testing.T) {
	t.Parallel()

	f, logs := weatherFeed()
	f.SetLive(true)

	said := func(text string) logLine {
		f.mu.Lock()
		defer f.mu.Unlock()

		return f.lineLocked(gdl90Kind, text)
	}

	// A GDL90 line said, then one of the METARs said and logged, then
	// the GDL90 line logged.
	before := said("gdl90: before the METARs")

	f.SetMETARs(f.WeatherSet(), 1, metars(t, "", "EDDP"), "")
	f.logGDL90(before)

	before = said("gdl90: before the session")

	f.SetConnected(true)
	f.logGDL90(before)

	want := []string{
		"1 METAR of the sim's, as FIS-B uplinks from the flight's ground station: EDDP",
		"no METARs of the sim's left to send",
	}
	if got := weatherLines(logs); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Errorf("logged %q, want %q", got, want)
	}

	for _, line := range []string{"gdl90: before the METARs", "gdl90: before the session"} {
		if !strings.Contains(logs.String(), line+"\n") {
			t.Errorf("%q not logged: %q", line, logs.String())
		}
	}
}

// How the EFB app's lookups went is logged after the stations, of the
// METARs taken only, also of a hand-over without any, as it changes but
// for the count found, and again, the same, in a new flight or session.
func TestWeatherNotes(t *testing.T) {
	t.Parallel()

	f, logs := weatherFeed()
	f.SetLive(true)

	const (
		eddp = "nearby, nearest first: EDDP EDAC's METAR; all looked up, of 1 found within 50 NM"
		edaq = "nearby, nearest first: EDAQ none; all looked up, of 1 found within 50 NM"
	)

	// Again only as they change, but for the count found alone.
	set := f.WeatherSet()
	for _, notes := range []string{
		eddp, eddp, "", strings.Replace(eddp, "of 1 found", "of 7 found", 1), edaq, eddp,
	} {
		f.SetMETARs(set, 1, metars(t, "", "EDAC"), notes)
	}

	// Not taken: of another set, or another flight.
	f.SetMETARs(set+1, 1, metars(t, "", "EDAC"), edaq)
	f.SetMETARs(set, 2, metars(t, "", "EDAC"), edaq)

	// A new flight: the same as last again.
	f.SetLive(false)
	f.SetLive(true)
	f.SetMETARs(set, 2, metars(t, "", "EDAC"), eddp)

	// Without METARs: the notes only.
	f.SetMETARs(set, 2, nil, edaq)

	// A new session: the same as last again.
	f.SetConnected(true)
	f.SetMETARs(f.WeatherSet(), 2, metars(t, "", "EDAC"), edaq)

	want := []string{
		"1 METAR of the sim's, as FIS-B uplinks from the flight's ground station: EDAC",
		"lookups: " + eddp,
		"lookups: " + edaq,
		"lookups: " + eddp,
		"lookups: " + eddp,
		"lookups: " + edaq,
		"no METARs of the sim's left to send",
		"1 METAR of the sim's, as FIS-B uplinks from the flight's ground station: EDAC",
		"lookups: " + edaq,
	}
	if got := weatherLines(logs); strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("logged\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

// A hand-over without METARs, of its notes only, changes none kept: no
// station, slot, nor the flight's ground station's place.
func TestWeatherNotesWithoutMETARs(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		f, logs := weatherFeed()
		f.SetLive(true)

		f.SetMETARs(f.WeatherSet(), 1,
			[]fisb.METAR{placed(t, "EDMA", 48.4254, 10.9317), metars(t, "", "EDDP")[0]}, "")
		f.weatherDue(51, 12, time.Now())

		f.mu.Lock()
		before := maps.Clone(f.weather.metars)
		lat, lon, wasPlaced := f.weather.lat, f.weather.lon, f.weather.placed
		f.mu.Unlock()

		logged := len(weatherLines(logs))

		time.Sleep(time.Minute)
		f.SetMETARs(
			f.WeatherSet(),
			1,
			nil,
			"nearby, nearest first: none looked up; none found within 50 NM",
		)
		f.SetMETARs(
			f.WeatherSet(),
			1,
			[]fisb.METAR{},
			"nearby, nearest first: EDDP none; all looked up",
		)
		f.weatherDue(45, 9, time.Now())

		f.mu.Lock()
		defer f.mu.Unlock()

		if !maps.Equal(before, f.weather.metars) || f.weather.lat != lat || f.weather.lon != lon ||
			f.weather.placed != wasPlaced {
			t.Errorf("kept %+v at %v, %v, %v; was %+v at %v, %v, %v", f.weather.metars,
				f.weather.lat, f.weather.lon, f.weather.placed, before, lat, lon, wasPlaced)
		}

		want := []string{
			"lookups: nearby, nearest first: none looked up; none found within 50 NM",
			"lookups: nearby, nearest first: EDDP none; all looked up",
		}
		if got := weatherLines(logs)[logged:]; strings.Join(got, "|") != strings.Join(want, "|") {
			t.Errorf("logged %q, want %q", got, want)
		}
	})
}
