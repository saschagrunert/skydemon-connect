package simconnect

import (
	"context"
	"encoding/binary"
	"io"
	"log"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

// A fuzz input of FuzzHandle is a run of messages, each after a byte that
// says how many seconds pass before it, and as long as its dwSize says, or
// the rest of the input.
type fuzzMsg struct {
	msg  []byte
	wait byte
}

// fuzzInput joins msgs into a fuzz input.
func fuzzInput(msgs ...fuzzMsg) []byte {
	var b []byte
	for _, m := range msgs {
		b = append(append(b, m.wait), m.msg...)
	}

	return b
}

// atOnce is msg, coming right after the message before.
func atOnce(msg []byte) fuzzMsg { return fuzzMsg{msg: msg} }

// fuzzMessages splits a fuzz input into the messages fuzzInput joined.
func fuzzMessages(buf []byte) []fuzzMsg {
	var out []fuzzMsg

	for len(buf) > 0 {
		wait, rest := buf[0], buf[1:]

		n := len(rest)
		if len(rest) >= 4 {
			if size := int(binary.LittleEndian.Uint32(rest)); size > 0 && size < n {
				n = size
			}
		}

		out = append(out, fuzzMsg{msg: rest[:n], wait: wait})
		buf = rest[n:]
	}

	return out
}

// fuzzConn is a connection that hands out a fuzz input's messages, each
// once its time came: until then it has none, so that the session waits,
// ticks and asks as it does for a sim that sends nothing. Once they are
// out, it calls done.
type fuzzConn struct {
	fakeConn

	done    func()
	pending []fuzzMsg
	at      time.Time
}

func (c *fuzzConn) nextDispatch() []byte {
	if len(c.pending) == 0 {
		c.done()

		return nil
	}

	next := c.pending[0]
	if c.at.IsZero() {
		c.at = time.Now().Add(time.Duration(next.wait) * time.Second)
	}

	if time.Now().Before(c.at) {
		return nil
	}

	c.pending, c.at = c.pending[1:], time.Time{}

	return next.msg
}

// checkTraffic checks what the dispatcher passes to Traffic: targets on
// the globe, in numbers, with a callsign of up to 8 printable characters
// without commas, which separate XTRAFFIC's fields, and a 24-bit ICAO
// address other than 0.
func checkTraffic(t *testing.T, traffic []position.Traffic) {
	t.Helper()

	for _, target := range traffic {
		finite := allFinite([]float64{
			target.Lat, target.Lon, target.AltM, target.VSFpm, target.TrackTrue, target.GSKnots,
		})
		if !finite || !position.ValidLatLon(target.Lat, target.Lon) {
			t.Errorf("target not a position: %+v", target)
		}

		printable := !strings.ContainsFunc(target.Callsign, func(r rune) bool {
			return r <= ' ' || r >= 0x7F || r == ','
		})
		if target.Callsign == "" || len(target.Callsign) > maxCallsign || !printable {
			t.Errorf("callsign %q", target.Callsign)
		}

		if target.ICAO == 0 || target.ICAO > maxICAO {
			t.Errorf("ICAO address %#x", target.ICAO)
		}
	}
}

// checkAirports checks what the dispatcher passes to Airports: airports
// with an ident and a position, which isn't 0°/0°.
func checkAirports(t *testing.T, airports []position.Airport) {
	t.Helper()

	for _, a := range airports {
		if !position.IsSimIdent(a.Ident) || !position.ValidLatLon(a.Lat, a.Lon) ||
			position.NullIsland(a.Lat, a.Lon) {
			t.Errorf("airport %+v", a)
		}
	}
}

// checkFixes checks what the dispatcher passes to Fixes: fixes of the
// kind, as simfixes.New makes them, but for a VOR's signal and
// frequency, which its list gives: a VOR or a DME, of a frequency, if
// any, in MHz.
func checkFixes(t *testing.T, kind simfixes.Kind, fixes []simfixes.Fix) {
	t.Helper()

	for _, f := range fixes {
		again, ok := simfixes.New(f.Kind(), f.Ident(), f.Region(), f.Lat(), f.Lon())
		if f.Kind() != kind || !ok {
			t.Errorf("%v fix %+v", kind, f)

			continue
		}

		if kind != simfixes.VOR {
			if again != f {
				t.Errorf("%v fix %+v", kind, f)
			}

			continue
		}

		radio := strings.TrimPrefix(strings.TrimPrefix(f.Radio(), "no signal"), ", ")
		if again.Ident() != f.Ident() || again.Region() != f.Region() || again.Lat() != f.Lat() ||
			again.Lon() != f.Lon() || f.Station() != "VOR" && f.Station() != "DME" ||
			radio != "" && !strings.HasSuffix(radio, " MHz") {
			t.Errorf("%v fix %+v", kind, f)
		}
	}
}

// Whatever messages come from the sim, in whatever order and at whatever
// times, handling them doesn't panic, and the traffic, the airports and
// the fixes passed on are valid, also those collected over several
// messages, such as an answer spread over its entries, a list whose
// element size an earlier packet told, or answers to requests asked
// again after a timeout. A sample that isn't finite is passed on: the
// feed drops it.
func FuzzHandle(f *testing.F) {
	target := trafficBlock(f, trafficFloats(), "D-EXYZ")
	eddp, edad, liph := testAirports()

	for _, input := range [][]byte{
		fuzzInput(atOnce(msgOpen()), atOnce(msgQuit())),
		fuzzInput(atOnce(msgEvent(eventSim, 1)), atOnce(msgOpen()), atOnce(msgEvent(eventSim, 0))),
		fuzzInput(atOnce(msgException(7)), atOnce(goldenData(f))),
		fuzzInput(atOnce(msgOpen()), atOnce(msgEvent(eventPause, 4)), atOnce(msgEvent(eventSim, 1))),
		// Traffic, spread over the entries of the answer, then none.
		fuzzInput(
			atOnce(msgOpen()), atOnce(msgEvent(eventSim, 1)),
			atOnce(msgTraffic(firstAircraft, 7, 1, 2, target)),
			atOnce(msgTraffic(firstAircraft, 8, 2, 2, trafficBlock(f, trafficFloats(), "X,Y"))),
			atOnce(msgTraffic(firstHelicopters, 0, 0, 0, nil)),
			fuzzMsg{msg: msgTraffic(firstHelicopters+1, 7, 1, 1, target), wait: 1},
		),
		// No answer: asked again after the timeout, answered then.
		fuzzInput(
			atOnce(msgOpen()), atOnce(msgEvent(eventSim, 1)),
			atOnce(msgTraffic(firstAircraft, 7, 1, 2, target)),
			fuzzMsg{msg: msgTraffic(firstHelicopters+2, 7, 1, 1, target), wait: 6},
		),
		// Airports: a packet of two tells the element size of the one of
		// one after it.
		fuzzInput(
			atOnce(msgOpen()),
			atOnce(msgAirports(airportsRequestID, 0, 2, 12, eddp, edad)),
			atOnce(msgAirports(airportsRequestID, 1, 2, 12, liph)),
		),
		// MSFS 2020's element size, and no answer: asked again.
		fuzzInput(
			atOnce(msgOpen()), atOnce(msgEvent(eventSim, 1)),
			atOnce(msgAirports(airportsRequestID, 0, 3, 9, eddp, edad)),
			fuzzMsg{msg: msgAirports(airportsRequestID+1, 0, 1, 12, liph), wait: 61},
		),
		// Waypoints over two packets, MSFS 2020's VORs, an NDB.
		fuzzInput(
			atOnce(msgOpen()),
			atOnce(msgFixes(recvWaypointList, waypointsRequestID, 0, 2, 9, waypointTail,
				testWaypoints()[:2]...)),
			atOnce(msgFixes(recvWaypointList, waypointsRequestID, 1, 2, 9, waypointTail,
				testWaypoints()[2:]...)),
			atOnce(msgFixes(recvVORList, vorsRequestID, 0, 1, 6, vorTail,
				testFix{ident: "TST", lat: 50, lon: 7, flags: 1})),
			atOnce(msgFixes(recvNDBList, ndbsRequestID, 0, 1, 9, ndbTail,
				testFix{ident: "TB", region: "XX", lat: 50, lon: 7})),
		),
		{},
		{0, 1, 2, 3},
	} {
		f.Add(input)
	}

	f.Fuzz(func(t *testing.T, input []byte) {
		synctest.Test(t, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()

			c := &fuzzConn{pending: fuzzMessages(input), done: cancel}
			h := Handlers{
				Update: func(s position.Sample) {
					if s.GSKnots < 0 {
						t.Errorf("ground speed %v", s.GSKnots)
					}
				},
				Live:      func(bool) {},
				Paused:    func(bool) {},
				Connected: func(bool) {},
				Ended:     func() {},
				Failed:    func(error) {},
				Traffic:   func(tr []position.Traffic) { checkTraffic(t, tr) },
				Airports:  func(a []position.Airport) { checkAirports(t, a) },
				Fixes: func(kind simfixes.Kind, fixes []simfixes.Fix) {
					checkFixes(t, kind, fixes)
				},
			}

			_, _ = session(ctx, log.New(io.Discard, "", 0),
				func(string) (conn, error) { return c, nil }, h)
		})
	})
}

// The seeds reach what they are for: the traffic of an answer over two
// entries, asked again after a timeout, and the airports of a list whose
// packet of one takes the element size from the packet before.
func TestFuzzSeedsReachState(t *testing.T) {
	t.Parallel()

	target := trafficBlock(t, trafficFloats(), "D-EXYZ")
	eddp, edad, liph := testAirports()

	for _, tc := range []struct {
		name                     string
		input                    []byte
		traffic, airports, fixes int
	}{
		{
			name: "traffic over entries",
			input: fuzzInput(
				atOnce(msgOpen()), atOnce(msgEvent(eventSim, 1)),
				atOnce(msgTraffic(firstAircraft, 7, 1, 2, target)),
				atOnce(msgTraffic(firstAircraft, 8, 2, 2, target)),
			),
			traffic: 2,
		},
		{
			name: "traffic asked again",
			input: fuzzInput(
				atOnce(msgOpen()), atOnce(msgEvent(eventSim, 1)),
				fuzzMsg{msg: msgTraffic(firstHelicopters+2, 7, 1, 1, target), wait: 6},
			),
			traffic: 1,
		},
		{
			name: "airports",
			input: fuzzInput(
				atOnce(msgOpen()),
				atOnce(msgAirports(airportsRequestID, 0, 2, 12, eddp, edad)),
				atOnce(msgAirports(airportsRequestID, 1, 2, 12, liph)),
			),
			airports: 3,
		},
		{
			name: "fixes",
			input: fuzzInput(
				atOnce(msgOpen()),
				atOnce(msgFixes(recvWaypointList, waypointsRequestID, 0, 2, 9, waypointTail,
					testWaypoints()[:2]...)),
				atOnce(msgFixes(recvWaypointList, waypointsRequestID, 1, 2, 9, waypointTail,
					testWaypoints()[2:]...)),
				atOnce(msgFixes(recvNDBList, ndbsRequestID, 0, 1, 9, ndbTail,
					testFix{ident: "TB", region: "XX", lat: 50, lon: 7})),
			),
			fixes: 3,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()

				traffic, airports, fixes := 0, 0, 0
				c := &fuzzConn{pending: fuzzMessages(tc.input), done: cancel}
				h := Handlers{
					Update: func(position.Sample) {}, Live: func(bool) {},
					Connected: func(bool) {}, Ended: func() {}, Failed: func(error) {},
					Traffic:  func(tr []position.Traffic) { traffic = max(traffic, len(tr)) },
					Airports: func(a []position.Airport) { airports = len(a) },
					Fixes:    func(_ simfixes.Kind, f []simfixes.Fix) { fixes += len(f) },
				}

				_, _ = session(ctx, log.New(io.Discard, "", 0),
					func(string) (conn, error) { return c, nil }, h)

				if traffic != tc.traffic || airports != tc.airports || fixes != tc.fixes {
					t.Errorf("%d targets, %d airports, %d fixes, want %d, %d, %d",
						traffic, airports, fixes, tc.traffic, tc.airports, tc.fixes)
				}
			})
		})
	}
}
