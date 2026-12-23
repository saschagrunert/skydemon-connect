package simconnect

import (
	"context"
	"encoding/binary"
	"math"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// msgAirports is a SIMCONNECT_RECV_AIRPORT_LIST, packet entry of outOf, with
// MSFS 2024's SIMCONNECT_DATA_FACILITY_AIRPORT of identLen bytes for the
// ident and region, packed.
func msgAirports(request, entry, outOf uint32, identLen int, airports ...position.Airport) []byte {
	var data []byte

	for _, a := range airports {
		ident := make([]byte, identLen)
		copy(ident, a.Ident)

		data = append(data, ident...)
		data = binary.LittleEndian.AppendUint64(data, math.Float64bits(a.Lat))
		data = binary.LittleEndian.AppendUint64(data, math.Float64bits(a.Lon))
		data = binary.LittleEndian.AppendUint64(data, math.Float64bits(100))
	}

	var b []byte
	for _, v := range []uint32{
		uint32(listDataOffset + len(data)), 4, recvAirportList,
		request, uint32(len(airports)), entry, outOf,
	} {
		b = binary.LittleEndian.AppendUint32(b, v)
	}

	return append(b, data...)
}

// testAirports are EDDP, EDAD and LIPH.
func testAirports() (position.Airport, position.Airport, position.Airport) {
	return position.Airport{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364},
		position.Airport{Ident: "EDAD", Lat: 51.8313, Lon: 12.1861},
		position.Airport{Ident: "LIPH", Lat: 45.6484, Lon: 12.1944}
}

func TestAirportList(t *testing.T) {
	t.Parallel()

	eddp, edad, liph := testAirports()

	var state airportState

	// Before a request, nothing is taken.
	if got := state.add(msgAirports(airportsRequestID, 0, 1, 12, liph), time.Now()); got != nil {
		t.Fatalf("taken unasked: %+v", got)
	}

	state.ask(time.Now())

	// The packets in any order; others' and broken ones are ignored.
	for _, msg := range [][]byte{
		msgAirports(airportsRequestID+1, 0, 2, 12, liph),
		msgAirports(airportsRequestID, 3, 2, 12, liph),
		msgAirports(airportsRequestID, 0, 0, 12, liph),
		msgAirports(airportsRequestID, 0, 2, 12, eddp)[:listDataOffset-1],
		msgAirports(airportsRequestID, 1, 2, 12, liph),
	} {
		if got := state.add(msg, time.Now()); got != nil {
			t.Fatalf("list complete too early: %+v", got)
		}
	}

	// Of its size: kept for the session, with nothing unused.
	got := state.add(msgAirports(airportsRequestID, 0, 2, 12, eddp, edad), time.Now())
	if len(got) != 3 || cap(got) != 3 || got[0] != eddp || got[1] != edad || got[2] != liph {
		t.Errorf("airports %+v, capacity %d", got, cap(got))
	}

	// Once complete, a late duplicate changes nothing.
	again := state.add(msgAirports(airportsRequestID, 1, 2, 12, liph), time.Now())
	if again != nil {
		t.Errorf("after the list %+v", again)
	}
}

// A whole list that gives no airport, e.g. of another layout, is logged
// once, with its element size, and not handed on.
func TestAirportListEmptyLogged(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	d := &dispatcher{log: l, h: Handlers{
		Airports: func(a []position.Airport) { t.Errorf("airports %+v", a) },
	}}

	noIdent := position.Airport{Ident: "", Lat: 51, Lon: 12}

	for range 2 {
		d.airports.ask(time.Now())
		d.handle(msgAirports(d.airports.id, 0, 2, 20, noIdent, noIdent))
		d.handle(msgAirports(d.airports.id, 1, 2, 20, noIdent))
	}

	want := "simconnect: airport list of 2 packets gave 0 airports (element size 44)\n"
	if got := out.String(); got != want {
		t.Errorf("log %q, want %q", got, want)
	}
}

// A packet of another list length than the first is not this list's.
func TestAirportListOtherOutOf(t *testing.T) {
	t.Parallel()

	eddp, _, liph := testAirports()

	var state airportState

	state.ask(time.Now())
	state.add(msgAirports(airportsRequestID, 0, 2, 12, eddp), time.Now())

	if got := state.add(msgAirports(airportsRequestID, 0, 1, 12, liph), time.Now()); got != nil {
		t.Errorf("mixed lists %+v", got)
	}
}

// elementsOf reads a packet's airports as add does without a list.
func elementsOf(msg []byte, n uint32) []position.Airport {
	data := msg[listDataOffset:]

	return airportsOf(data, n, packetElementSize(len(data), int(n)))
}

func TestAirportsOf(t *testing.T) {
	t.Parallel()

	eddp, _, liph := testAirports()

	// Padded to 16 bytes before the doubles, as an unpacked struct is.
	padded := msgAirports(airportsRequestID, 0, 1, 16, eddp, liph)

	got := elementsOf(padded, 2)
	if len(got) != 2 || got[0] != eddp || got[1] != liph {
		t.Errorf("padded %+v", got)
	}

	// One airport with padding after it: still at its place.
	tail := append(msgAirports(airportsRequestID, 0, 1, 12, eddp), 0, 0, 0, 0)

	got = elementsOf(tail, 1)
	if len(got) != 1 || got[0] != eddp {
		t.Errorf("with a tail %+v", got)
	}

	// MSFS 2020's layout, ident char[6] and region char[3]: an ident of
	// six, without its NUL, ends before the region.
	msfs2020 := msgAirports(airportsRequestID, 0, 1, 9,
		position.Airport{Ident: "ABCDEFRGN", Lat: 1, Lon: 1},
		position.Airport{Ident: "EDDP\x00\x00ED", Lat: eddp.Lat, Lon: eddp.Lon})

	got = elementsOf(msfs2020, 2)
	if len(got) != 2 || got[0].Ident != "ABCDEF" || got[1] != eddp {
		t.Errorf("MSFS 2020 %+v", got)
	}

	bad := msgAirports(airportsRequestID, 0, 1, 12,
		position.Airport{Ident: "", Lat: 1, Lon: 1},
		position.Airport{Ident: "edxx", Lat: 1, Lon: 1},
		position.Airport{Ident: "EDXX", Lat: math.NaN(), Lon: 1},
		position.Airport{Ident: "EDYY", Lat: 91, Lon: 1},
		position.Airport{Ident: "EDZZ", Lat: 1, Lon: 181},
		position.Airport{Ident: "EDNN", Lat: 0, Lon: 0},
		position.Airport{Ident: "EDNY", Lat: 47.6713, Lon: 9.5114},
		position.Airport{Ident: "DE-0123", Lat: 47.6713, Lon: 9.5114},
		position.Airport{Ident: "ED DP", Lat: 1, Lon: 1},
	)

	// A heliport's DE-0123 is kept, for position.NearestAirport to tell a
	// hospital's pad from an airport.
	if got := elementsOf(bad, 9); len(got) != 2 || got[0].Ident != "EDNY" ||
		got[1].Ident != "DE-0123" {
		t.Errorf("bad ones kept: %+v", got)
	}

	if airportsOf(nil, 0, 0) != nil || airportsOf(make([]byte, 10), 1, 10) != nil ||
		airportsOf(make([]byte, 24), 1, 24) != nil || airportsOf(make([]byte, 36), 2, 36) != nil {
		t.Error("no room for an airport, but got one")
	}
}

// A packet of one airport takes the element size of the list's first
// packet of more, which it can't tell from padding after a shorter
// element; MSFS 2024's packed one stays as it was.
func TestAirportListElementSize(t *testing.T) {
	t.Parallel()

	eddp, edad, liph := testAirports()

	for _, identLen := range []int{12, 16} {
		var state airportState

		state.ask(time.Now())
		state.add(msgAirports(airportsRequestID, 0, 2, identLen, eddp, edad), time.Now())

		got := state.add(msgAirports(airportsRequestID, 1, 2, identLen, liph), time.Now())
		if len(got) != 3 || got[0] != eddp || got[1] != edad || got[2] != liph ||
			state.size != identLen+airportDoubles {
			t.Errorf("%d bytes before the doubles: %+v, element size %d", identLen, got, state.size)
		}
	}

	// MSFS 2020's 33 bytes, a packet padded to 4 bytes: the last one, of
	// two, has 68, which split in two would shift the second airport.
	var state airportState

	state.ask(time.Now())
	state.add(msgAirports(airportsRequestID, 0, 2, 9, eddp, edad, liph, eddp), time.Now())

	last := append(msgAirports(airportsRequestID, 1, 2, 9, edad, liph), 0, 0)

	got := state.add(last, time.Now())
	if len(got) != 6 || got[4] != edad || got[5] != liph || state.size != 33 {
		t.Errorf("MSFS 2020, padded: %+v, element size %d", got, state.size)
	}
}

func TestLoopAirports(t *testing.T) {
	t.Parallel()

	eddp, _, liph := testAirports()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Hour)
		defer cancel()

		var (
			r   recorder
			got []position.Airport
		)

		l, out := testutil.Logger()

		c := &fakeConn{msgs: [][]byte{msgOpen()}}
		c.onAirports = func(c *fakeConn, request uint32) error {
			c.msgs = append(c.msgs,
				msgAirports(request, 1, 2, 12, liph),
				msgAirports(request, 0, 2, 12, eddp, position.Airport{Ident: "edxx", Lat: 1}),
				msgQuit())

			return nil
		}

		h := r.handlers()
		h.Airports = func(a []position.Airport) { got = a }

		loop(ctx, l, opensOnce(c, cancel), h)

		if len(got) != 2 || got[0] != eddp || got[1] != liph {
			t.Errorf("airports %+v", got)
		}

		if !strings.Contains(out.String(), "simconnect: 2 airports of 3 listed\n") {
			t.Errorf("log:\n%s", out.String())
		}
	})
}

// Without the airports, e.g. from an older SimConnect.dll, the positions
// go on.
func TestLoopAirportsFail(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Hour)
		defer cancel()

		var r recorder

		l, out := testutil.Logger()

		c := &fakeConn{
			msgs:       [][]byte{msgOpen(), msgEvent(eventSim, 1), goldenData(t), msgQuit()},
			onAirports: func(*fakeConn, uint32) error { return errFake },
		}

		h := r.handlers()
		h.Airports = func([]position.Airport) { t.Error("airports without asking") }

		loop(ctx, l, opensOnce(c, cancel), h)

		if !strings.Contains(out.String(), "simconnect: no airports: fake") ||
			!strings.HasPrefix(r.String(), "live,update") {
			t.Errorf("events %q, log:\n%s", r.String(), out.String())
		}
	})
}

// Asked in the main menu, a short list is asked for again once a flight
// runs, not before; a whole one isn't.
func TestLoopAirportsAgain(t *testing.T) {
	t.Parallel()

	eddp, _, liph := testAirports()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Hour)
		defer cancel()

		var (
			r     recorder
			lists []int
			// atLive is how often the airports were asked for at each
			// flight start.
			atLive []int
		)

		asked := 0
		c := &fakeConn{msgs: [][]byte{msgOpen(), msgEvent(eventSim, 0)}}
		c.onAirports = func(c *fakeConn, request uint32) error {
			asked++

			switch asked {
			case 1: // the menu's: short, then a while in the menu
				c.msgs = append(c.msgs, msgAirports(request, 0, 1, 12, eddp),
					msgEvent(eventSim, 0), msgEvent(eventSim, 0), msgEvent(eventSim, 1))
			default:
				many := make([]position.Airport, position.WholeWorld)
				for i := range many {
					many[i] = liph
				}

				c.msgs = append(c.msgs, msgAirports(request, 0, 1, 12, many...),
					msgEvent(eventSim, 0), msgEvent(eventSim, 1), msgQuit())
			}

			return nil
		}

		h := r.handlers()
		live := h.Live
		h.Live = func(running bool) {
			if running {
				atLive = append(atLive, asked)
			}

			live(running)
		}
		h.Airports = func(a []position.Airport) { lists = append(lists, len(a)) }

		loop(ctx, testutil.Log(t), opensOnce(c, cancel), h)

		if asked != 2 || len(lists) != 2 || lists[0] != 1 || lists[1] != position.WholeWorld ||
			len(atLive) != 2 || atLive[0] != 1 || atLive[1] != 2 {
			t.Errorf("asked %d times, %v at the flight starts, lists %v", asked, atLive, lists)
		}
	})
}

// A request without an answer is asked again at a flight start once it
// counts as lost.
func TestAirportsLost(t *testing.T) {
	t.Parallel()

	var state airportState

	now := time.Now()
	state.ask(now)

	state.again(now.Add(time.Second))

	if !state.asked {
		t.Error("asked again while the answer may come")
	}

	state.again(now.Add(airportsLost))

	if state.asked {
		t.Error("a lost request not asked again")
	}

	// Without a flight start, a few times; each request has its own ID,
	// so that a late answer to a lost one isn't taken for the new one's.
	for i := range maxLostAirports + 1 {
		id := state.nextID()
		state.ask(now)
		state.retryLost(now.Add(airportsLost))

		if state.asked != (i == maxLostAirports) {
			t.Errorf("try %d: asked %v", i, state.asked)
		}

		if i > 0 && id == airportsRequestID {
			t.Error("the same ID again")
		}
	}

	_, eddp, _ := testAirports()
	if state.add(msgAirports(airportsRequestID, 0, 1, 12, eddp), time.Now()) != nil {
		t.Error("an earlier request's answer taken")
	}
}

// The menu's requests all lost and the retries spent, a flight start lets
// the one still out be asked again once it is lost.
func TestAirportsAgainAfterRetries(t *testing.T) {
	t.Parallel()

	var state airportState

	now := time.Now()
	state.ask(now)

	for range maxLostAirports {
		now = now.Add(airportsLost)
		state.retryLost(now)
		state.ask(now)
	}

	now = now.Add(airportsLost)
	state.retryLost(now)

	if !state.asked {
		t.Fatal("retried beyond the limit")
	}

	// The flight starts while the last request is out, but not lost yet.
	state.ask(now)
	state.again(now.Add(30 * time.Second))
	state.retryLost(now.Add(airportsLost))

	if state.asked {
		t.Error("not asked again after the flight start")
	}
}

// Packets coming slowly keep a request from counting as lost.
func TestAirportsSlowAnswer(t *testing.T) {
	t.Parallel()

	eddp, _, _ := testAirports()

	var state airportState

	now := time.Now()
	state.ask(now)
	state.add(msgAirports(airportsRequestID, 0, 2, 12, eddp), now.Add(50*time.Second))

	if state.isLost(now.Add(90 * time.Second)) {
		t.Error("lost while its packets come")
	}
}

// A short answer is asked again at a few flight starts, not at each.
func TestAirportsShortLimit(t *testing.T) {
	t.Parallel()

	eddp, _, _ := testAirports()

	var state airportState

	now := time.Now()
	asks := 0

	for range maxShortAirports + 2 {
		if !state.asked {
			state.ask(now)
			state.add(msgAirports(state.id, 0, 1, 12, eddp), now)

			asks++
		}

		state.again(now)
	}

	if asks != maxShortAirports+1 || state.listed != 1 {
		t.Errorf("asked %d times, %d listed", asks, state.listed)
	}
}

// airportsOf reads n SIMCONNECT_DATA_FACILITY_AIRPORT of size bytes each
// from data, skipping those without an ident or a position.
func airportsOf(data []byte, n uint32, size int) []position.Airport {
	return listOf[position.Airport, airportKind](data, n, size)
}

// packetElementSize is the size of one of n airports in a packet's
// dataLen bytes, see packetSize.
func packetElementSize(dataLen, n int) int { return packetSize(airportSize, dataLen, n) }
