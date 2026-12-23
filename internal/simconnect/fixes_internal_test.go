package simconnect

import (
	"context"
	"encoding/binary"
	"math"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testFix is a fix as a list has it: its ident and region, as many bytes
// as given, its position and, for a VOR, its Flags and frequency in Hz.
type testFix struct {
	ident, region string
	lat, lon      float64
	flags, hz     uint32
}

// msgFixes is a packet of the list recv, e.g. recvWaypointList, entry of
// outOf, with identLen bytes for the ident, as MSFS 2024's 9 or MSFS
// 2020's 6, then the region's 3, the doubles and tail bytes, packed.
func msgFixes(recv, request, entry, outOf uint32, identLen, tail int, fixes ...testFix) []byte {
	var data []byte

	for _, f := range fixes {
		ident, region := make([]byte, identLen), make([]byte, regionLen)
		copy(ident, f.ident)
		copy(region, f.region)

		data = append(append(data, ident...), region...)
		data = binary.LittleEndian.AppendUint64(data, math.Float64bits(f.lat))
		data = binary.LittleEndian.AppendUint64(data, math.Float64bits(f.lon))
		data = binary.LittleEndian.AppendUint64(data, math.Float64bits(100))

		end := make([]byte, tail)
		if tail == vorTail {
			// fFrequency after fMagVar, and Flags after them, as
			// SimConnect.h has it.
			binary.LittleEndian.PutUint32(end[4:], f.hz)
			binary.LittleEndian.PutUint32(end[8:], f.flags)
		}

		data = append(data, end...)
	}

	var b []byte
	for _, v := range []uint32{
		uint32(listDataOffset + len(data)), 4, recv, request, uint32(len(fixes)), entry, outOf,
	} {
		b = binary.LittleEndian.AppendUint32(b, v)
	}

	return append(b, data...)
}

// testWaypoints are made-up waypoints: TESTA in region XX, a terminal
// one, one of an ident too long and one without a position.
func testWaypoints() []testFix {
	return []testFix{
		{ident: "TESTA", region: "XX", lat: 47.2, lon: 11.9},
		{ident: "TS12A", region: "XY", lat: -33.5, lon: -70.25},
		{ident: "TESTABC", region: "XX", lat: 47, lon: 11},
		{ident: "TESTB", region: "XX"},
	}
}

// fixesText is fixes as "kind ident region lat lon" each.
func fixesText(fixes []simfixes.Fix) []string {
	out := make([]string, len(fixes))
	for i, f := range fixes {
		out[i] = strings.Join([]string{
			f.Kind().String(), f.Ident(), f.Region(),
			strconv.FormatFloat(f.Lat(), 'f', -1, 64), strconv.FormatFloat(f.Lon(), 'f', -1, 64),
		}, " ")
	}

	return out
}

// The lists of waypoints, VORs and NDBs read as MSFS 2024 and MSFS 2020
// lay them out: of the waypoints those of an ident of up to 5 with a
// position, of the VORs those that aren't localizers.
func TestFixLists(t *testing.T) {
	t.Parallel()

	want := []string{"waypoint TESTA XX 47.2 11.9", "waypoint TS12A XY -33.5 -70.25"}

	for _, identLen := range []int{9, 6} {
		var st listState[simfixes.Fix, waypointKind]

		st.ask(time.Now())

		wps := testWaypoints()
		if st.add(msgFixes(recvWaypointList, waypointsRequestID, 0, 2, identLen, waypointTail,
			wps[0], wps[2]), time.Now()) != nil {
			t.Fatal("complete too early")
		}

		got := st.add(msgFixes(recvWaypointList, waypointsRequestID, 1, 2, identLen,
			waypointTail, wps[1], wps[3]), time.Now())
		if !slices.Equal(fixesText(got), want) || st.size != identLen+3+24+waypointTail {
			t.Errorf("ident of %d: %q, element size %d", identLen, fixesText(got), st.size)
		}
	}

	var vors listState[simfixes.Fix, vorKind]

	vors.ask(time.Now())

	got := vors.add(msgFixes(recvVORList, vorsRequestID, 0, 1, 9, vorTail,
		testFix{ident: "TST", region: "XX", lat: 50, lon: 7, flags: 1 | 8, hz: 114_700_000},
		testFix{ident: "ITST", region: "XX", lat: 50, lon: 7.1, flags: 1 | vorLocalizer | 4},
		testFix{ident: "DMA", region: "XX", lat: 50, lon: 7.2, flags: 8, hz: 112_300_000},
		testFix{ident: "NON", region: "XX", lat: 50, lon: 7.3},
	), time.Now())

	wantVORs := []string{"VOR TST XX 50 7", "VOR DMA XX 50 7.2", "VOR NON XX 50 7.3"}
	if !slices.Equal(fixesText(got), wantVORs) || vors.size != 80 {
		t.Errorf("VORs %q, element size %d", fixesText(got), vors.size)
	}

	// What each sends, by its Flags, and its frequency.
	stations := make([]string, 0, len(got))
	for _, f := range got {
		stations = append(stations, f.Station()+" "+f.Radio())
	}

	wantStations := []string{"VOR 114.70 MHz", "DME 112.30 MHz", "VOR no signal"}
	if !slices.Equal(stations, wantStations) {
		t.Errorf("stations %q, want %q", stations, wantStations)
	}

	var ndbs listState[simfixes.Fix, ndbKind]

	ndbs.ask(time.Now())

	got = ndbs.add(msgFixes(recvNDBList, ndbsRequestID, 0, 1, 9, ndbTail,
		testFix{ident: "TB", lat: 50, lon: 7}), time.Now())
	if !slices.Equal(fixesText(got), []string{"NDB TB  50 7"}) || ndbs.size != 44 {
		t.Errorf("NDBs %q, element size %d", fixesText(got), ndbs.size)
	}

	// A packet too short for the doubles and the tail gives none.
	if listOf[simfixes.Fix, vorKind](make([]byte, 60), 1, 60) != nil {
		t.Error("too short")
	}
}

// The session asks for each list once it connected, hands each one on,
// logged, and asks no more for one whose request failed; a list without
// a fix is logged once. As a flight starts, the short ones are asked for
// again, not the failed one.
func TestLoopFixes(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Hour)
		defer cancel()

		var (
			r     recorder
			asked []uint32
		)

		c := &fakeConn{msgs: [][]byte{msgOpen()}}
		c.onFixes = func(c *fakeConn, listType, request uint32) error {
			asked = append(asked, listType)

			switch listType {
			case listTypeWaypoint:
				c.msgs = append(c.msgs, msgFixes(recvWaypointList, request, 0, 1, 9,
					waypointTail, testWaypoints()...))
			case listTypeVOR:
				c.msgs = append(c.msgs, msgFixes(recvVORList, request, 0, 1, 9, vorTail,
					testFix{ident: "", lat: 50, lon: 7}))
			case listTypeNDB:
				c.msgs = append(c.msgs, msgEvent(eventSim, 1), msgQuit())

				return errFake
			}

			return nil
		}

		got := map[simfixes.Kind][]string{}
		h := r.handlers()
		h.Fixes = func(kind simfixes.Kind, fixes []simfixes.Fix) { got[kind] = fixesText(fixes) }

		l, out := testutil.Logger()

		loop(ctx, l, opensOnce(c, cancel), h)

		if !slices.Equal(asked, []uint32{
			listTypeWaypoint, listTypeVOR, listTypeNDB, listTypeWaypoint, listTypeVOR,
		}) {
			t.Errorf("asked %v", asked)
		}

		if len(got) != 1 || len(got[simfixes.Waypoint]) != 2 {
			t.Errorf("fixes %q", got)
		}

		for _, line := range []string{
			"simconnect: 2 waypoints of 4 listed\n",
			"simconnect: VOR list of 1 packets gave 0 VORs (element size 80)\n",
			"simconnect: no NDBs: fake\n",
		} {
			if strings.Count(out.String(), line) != 1 {
				t.Errorf("log %q lacks %q once", out.String(), line)
			}
		}
	})
}

// A short list is asked for again as a flight starts, as the airports
// are; a whole one isn't.
func TestFixesAgain(t *testing.T) {
	t.Parallel()

	d := &dispatcher{log: testutil.Log(t)}
	now := time.Now()

	d.fixes.waypoints.ask(now)
	d.fixes.waypoints.add(msgFixes(recvWaypointList, waypointsRequestID, 0, 1, 9,
		waypointTail, testWaypoints()...), now)
	d.fixes.vors.ask(now)
	d.fixes.vors.whole, d.fixes.vors.done = true, true

	d.fixes.again(now)

	if d.fixes.waypoints.asked || !d.fixes.vors.asked {
		t.Errorf("waypoints asked %v, VORs asked %v", d.fixes.waypoints.asked,
			d.fixes.vors.asked)
	}
}
