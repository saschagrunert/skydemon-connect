package simconnect

import (
	"encoding/binary"
	"fmt"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

// The waypoints, VORs and NDBs of the whole world, asked for once a
// session with SimConnect_RequestAllFacilities, as the airports are, see
// airports.go: some hundred thousand waypoints, some thousand of the
// others, in packets of SIMCONNECT_RECV_WAYPOINT_LIST, _VOR_LIST and
// _NDB_LIST. Their elements are SIMCONNECT_DATA_FACILITY_AIRPORT's
// fields, packed, followed by fields of their own:
// SIMCONNECT_DATA_FACILITY_WAYPOINT a float, fMagVar, 40 bytes in MSFS
// 2024; SIMCONNECT_DATA_FACILITY_NDB that and a DWORD, fFrequency, 44
// bytes; SIMCONNECT_DATA_FACILITY_VOR those and a DWORD Flags, a float
// fLocalizer, the glide slope's three doubles and a float, 80 bytes.
const (
	recvVORList      = 19 // SIMCONNECT_RECV_ID_VOR_LIST
	recvNDBList      = 20 // SIMCONNECT_RECV_ID_NDB_LIST
	recvWaypointList = 21 // SIMCONNECT_RECV_ID_WAYPOINT_LIST

	// SIMCONNECT_FACILITY_LIST_TYPE_WAYPOINT, _NDB and _VOR; _AIRPORT is
	// 0.
	listTypeWaypoint = 1
	listTypeNDB      = 2
	listTypeVOR      = 3

	// The first request IDs of each list, below the airports'.
	waypointsRequestID = 0x7FFE0000
	vorsRequestID      = 0x7FFD0000
	ndbsRequestID      = 0x7FFC0000

	waypointTail = 4
	ndbTail      = waypointTail + 4
	vorTail      = ndbTail + 4 + 4 + 3*8 + 4
	// vorFlagsAt is where a VOR's Flags are in its tail, vorLocalizer
	// its flag of a localizer: an ILS's or a localizer's, which no route
	// point is; vorNAVSignal and vorDME those of a VOR's signal and a
	// DME's. vorFrequencyAt is where its fFrequency is, in Hz.
	// UNCONFIRMED: the flags of a VOR and of a DME alone, and the unit,
	// as MSFS 2024 gives them.
	vorFlagsAt     = ndbTail
	vorFrequencyAt = waypointTail
	vorNAVSignal   = 1 // SIMCONNECT_RECV_ID_VOR_LIST_HAS_NAV_SIGNAL
	vorLocalizer   = 2 // SIMCONNECT_RECV_ID_VOR_LIST_HAS_LOCALIZER
	vorDME         = 8 // SIMCONNECT_RECV_ID_VOR_LIST_HAS_DME

	// maxFixPackets bounds the packets kept for one list: far more than
	// even a million waypoints need.
	maxFixPackets = 1 << 16
)

// fixKind is the listKind of a list of fixes, which also tells its kind
// and its SIMCONNECT_FACILITY_LIST_TYPE.
type fixKind interface {
	listKind[simfixes.Fix]
	kind() simfixes.Kind
	listType() uint32
}

// waypointKind, vorKind and ndbKind are the fixKinds of the lists.
type (
	waypointKind struct{}
	vorKind      struct{}
	ndbKind      struct{}
)

func (waypointKind) firstID() uint32     { return waypointsRequestID }
func (waypointKind) maxPackets() uint32  { return maxFixPackets }
func (waypointKind) size() int           { return airportSize + waypointTail }
func (waypointKind) tail() int           { return waypointTail }
func (waypointKind) kind() simfixes.Kind { return simfixes.Waypoint }
func (waypointKind) listType() uint32    { return listTypeWaypoint }

func (waypointKind) whole(list []simfixes.Fix) bool {
	return simfixes.IsWhole(simfixes.Waypoint, len(list))
}

func (waypointKind) read(el []byte) (simfixes.Fix, bool) {
	return readFix(el, simfixes.Waypoint, waypointTail)
}

func (vorKind) firstID() uint32     { return vorsRequestID }
func (vorKind) maxPackets() uint32  { return maxFixPackets }
func (vorKind) size() int           { return airportSize + vorTail }
func (vorKind) tail() int           { return vorTail }
func (vorKind) kind() simfixes.Kind { return simfixes.VOR }
func (vorKind) listType() uint32    { return listTypeVOR }

func (vorKind) whole(list []simfixes.Fix) bool { return simfixes.IsWhole(simfixes.VOR, len(list)) }

func (ndbKind) firstID() uint32     { return ndbsRequestID }
func (ndbKind) maxPackets() uint32  { return maxFixPackets }
func (ndbKind) size() int           { return airportSize + ndbTail }
func (ndbKind) tail() int           { return ndbTail }
func (ndbKind) kind() simfixes.Kind { return simfixes.NDB }
func (ndbKind) listType() uint32    { return listTypeNDB }

func (ndbKind) whole(list []simfixes.Fix) bool { return simfixes.IsWhole(simfixes.NDB, len(list)) }

func (ndbKind) read(el []byte) (simfixes.Fix, bool) { return readFix(el, simfixes.NDB, ndbTail) }

// read reads a VOR, not a localizer, with what it sends and its
// frequency.
func (vorKind) read(element []byte) (simfixes.Fix, bool) {
	tail := element[len(element)-vorTail:]

	flags := binary.LittleEndian.Uint32(tail[vorFlagsAt:])
	if flags&vorLocalizer != 0 {
		return simfixes.Fix{}, false
	}

	fix, ok := readFix(element, simfixes.VOR, vorTail)
	if !ok {
		return fix, false
	}

	var signal simfixes.Signal
	if flags&vorNAVSignal != 0 {
		signal |= simfixes.SignalNAV
	}

	if flags&vorDME != 0 {
		signal |= simfixes.SignalDME
	}

	fix.SetSignal(signal, binary.LittleEndian.Uint32(tail[vorFrequencyAt:]))

	return fix, true
}

// readFix reads a fix of kind from el, whose doubles are followed by tail
// bytes, and before them its region, char[3], and before that its ident,
// up to its first NUL: one longer than simfixes.MaxIdent, or without a
// position, is none.
func readFix(el []byte, kind simfixes.Kind, tail int) (simfixes.Fix, bool) {
	regionAt := len(el) - tail - airportDoubles - regionLen
	lat, lon := positionOf(el, tail)

	return simfixes.New(kind, cString(el[:regionAt]), cString(el[regionAt:regionAt+regionLen]),
		lat, lon)
}

// fixLists are a session's lists of fixes, one of each kind.
type fixLists struct {
	waypoints listState[simfixes.Fix, waypointKind]
	vors      listState[simfixes.Fix, vorKind]
	ndbs      listState[simfixes.Fix, ndbKind]
}

// again is listState.again of each list, as a flight starts.
func (f *fixLists) again(now time.Time) {
	f.waypoints.again(now)
	f.vors.again(now)
	f.ndbs.again(now)
}

// fixesTick asks for the lists of fixes as airportsTick asks for the
// airports, each on its own: one that fails isn't asked for again in the
// session, the others are.
func fixesTick(c conn, d *dispatcher) {
	if d.h.Fixes == nil || !d.connected {
		return
	}

	askFixes(c, d, &d.fixes.waypoints)
	askFixes(c, d, &d.fixes.vors)
	askFixes(c, d, &d.fixes.ndbs)
}

// askFixes asks for the list of st, unless asked, see fixesTick.
func askFixes[K fixKind](c conn, d *dispatcher, st *listState[simfixes.Fix, K]) {
	var kind K

	st.retryLost(time.Now())

	if st.asked || st.failed {
		return
	}

	err := c.requestFixes(kind.listType(), st.nextID())
	if err != nil {
		d.log.Printf("simconnect: no %ss: %v", kind.kind(), err)

		st.failed = true

		return
	}

	d.sends.record(c, fmt.Sprintf("request %ss", kind.kind()))
	st.ask(time.Now())
}

// fixList handles a packet of st's list, and hands on the whole list to
// Fixes once it came, see answer.
func fixList[K fixKind](d *dispatcher, st *listState[simfixes.Fix, K], buf []byte) {
	var kind K

	all := st.add(buf, time.Now())

	switch {
	case all == nil || d.h.Fixes == nil:
	case len(all) > 0:
		d.log.Printf("simconnect: %d %ss", len(all), kind.kind())
		d.h.Fixes(kind.kind(), all)
	case !st.emptyLogged:
		st.emptyLogged = true

		size := "no elements"
		if st.size > 0 {
			size = fmt.Sprintf("element size %d", st.size)
		}

		d.log.Printf("simconnect: %s list of %d packets gave 0 %ss (%s)",
			kind.kind(), st.outOf, kind.kind(), size)
	}
}
