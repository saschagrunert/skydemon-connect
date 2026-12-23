package simconnect

import (
	"encoding/binary"
	"fmt"
	"math"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The airports of the whole world, asked for once a session with
// SimConnect_RequestAllFacilities: about 40,000, in packets of
// SIMCONNECT_RECV_AIRPORT_LIST. The waypoints, VORs and NDBs are asked
// for alike, see fixes.go.
const (
	recvAirportList = 18 // SIMCONNECT_RECV_ID_AIRPORT_LIST
	// airportsRequestID is far from the traffic requests' IDs, which
	// count up; each request of the airports adds one, so that a late
	// answer to an earlier one is told apart.
	airportsRequestID = 0x7FFF0000

	// SIMCONNECT_RECV_FACILITIES_LIST: the header, dwRequestID,
	// dwArraySize, dwEntryNumber (the packet, from 0) and dwOutOf (the
	// packets), then the array.
	listRequestOffset = 12
	listSizeOffset    = 16
	listEntryOffset   = 20
	listOutOfOffset   = 24
	listDataOffset    = 28
	// SIMCONNECT_DATA_FACILITY_AIRPORT ends in Latitude, Longitude and
	// Altitude; before them is the ident, char[9] and the region char[3]
	// in MSFS 2024, 36 bytes packed, char[6] and char[3] in MSFS 2020.
	// Another size is taken from the packet, so that another ident length
	// doesn't shift the positions. The other facilities' structures add
	// fields after these, see fixes.go.
	airportDoubles = 3 * 8
	regionLen      = 3
	airportSize    = 9 + regionLen + airportDoubles
	// maxTail is how much a packet may have beyond its elements, as
	// padding.
	maxTail = 8
	// maxAirportPackets bounds the packets kept for one list: far more
	// than 40,000 airports need.
	maxAirportPackets = 4096
	// airportsLost is when a request without a packet of its answer for
	// that long counts as lost, e.g. to an exception, and is asked again,
	// up to maxLostAirports times a session and once more at each flight
	// start. A short answer is asked again at up to maxShortAirports
	// flight starts. The other lists are asked for again alike.
	airportsLost     = time.Minute
	maxLostAirports  = 3
	maxShortAirports = 2
)

// listKind is what a list of facilities holds, of elements T, as its
// zero value tells: its name and type, its requests' IDs, its elements'
// layout and when it is whole.
type listKind[T any] interface {
	// name is what the log calls one of its elements, and listType its
	// SIMCONNECT_FACILITY_LIST_TYPE.
	name() string
	listType() uint32
	// firstID is the ID of the kind's first request.
	firstID() uint32
	// maxPackets bounds the packets kept for one list.
	maxPackets() uint32
	// size is an element's size in MSFS 2024, packed, and tail how many
	// of its bytes follow its position's doubles.
	size() int
	tail() int
	// read reads one element of the size the list has, without an
	// ident or a position not one.
	read(el []byte) (T, bool)
	// whole reports whether a list is the whole world's.
	whole(list []T) bool
}

// airportKind is the airport list's listKind.
type airportKind struct{}

func (airportKind) name() string       { return "airport" }
func (airportKind) listType() uint32   { return listTypeAirport }
func (airportKind) firstID() uint32    { return airportsRequestID }
func (airportKind) maxPackets() uint32 { return maxAirportPackets }
func (airportKind) size() int          { return airportSize }
func (airportKind) tail() int          { return 0 }

func (airportKind) whole(list []position.Airport) bool { return position.IsWholeWorld(list) }

// read reads a SIMCONNECT_DATA_FACILITY_AIRPORT. The ident ends before
// the region, so that a full one, without its NUL, doesn't run into it.
func (airportKind) read(element []byte) (position.Airport, bool) {
	identLen := min(len(element)-airportDoubles-regionLen, position.MaxIdent)
	if identLen <= 0 {
		return position.Airport{}, false
	}

	lat, lon := positionOf(element, 0)
	ident := airportIdent(element[:identLen])

	// 0°/0° is a facility without a position, as in toTraffic.
	if ident == "" || !position.ValidLatLon(lat, lon) || position.NullIsland(lat, lon) {
		return position.Airport{}, false
	}

	return position.Airport{Ident: ident, Lat: lat, Lon: lon}, true
}

// positionOf is the latitude and longitude of an element whose doubles
// are followed by tail bytes.
func positionOf(el []byte, tail int) (float64, float64) {
	pos := el[len(el)-tail-airportDoubles:]

	return math.Float64frombits(binary.LittleEndian.Uint64(pos)),
		math.Float64frombits(binary.LittleEndian.Uint64(pos[8:]))
}

// airportState collects the packets of the airport list.
type airportState = listState[position.Airport, airportKind]

// listState collects the packets of a list of kind K.
type listState[T any, K listKind[T]] struct {
	packets map[uint32][]T
	// outOf is the packet count, done set once all came.
	outOf uint32
	done  bool
	// asked is set while a request is out or answered; whole once a list
	// of the whole world came, see position.IsWholeWorld. heard is when
	// the request went out or a packet of its answer came.
	asked, whole bool
	heard        time.Time
	// id is the last request's, requests how many were made, lost and
	// short how many were asked again without an answer or after a short
	// one.
	id, requests uint32
	lost, short  int
	// listed is how many elements the packets had, for the log: those the
	// list lacks have a code or a position that read doesn't take, or are
	// localizers.
	listed int
	// size is the element size of the last packet with elements, for the
	// log; emptyLogged is set once a list without elements was logged.
	size        int
	emptyLogged bool
	// failed is set once a request of the list failed: it isn't asked
	// for again in the session.
	failed bool
	// listSize is the element size of the list asked for, from its first
	// packet of two elements or more, 0 before: a packet whose padding
	// packetElementSize can't tell from longer elements, e.g. of one,
	// takes it.
	listSize int
}

// nextID is the ID of the next request.
func (as *listState[T, K]) nextID() uint32 {
	var kind K

	return kind.firstID() + as.requests
}

// ask starts collecting the answer to the request nextID gave.
func (as *listState[T, K]) ask(now time.Time) {
	as.id = as.nextID()
	as.requests++
	as.packets, as.outOf, as.done, as.asked, as.heard = nil, 0, false, true, now
	as.listSize, as.listed = 0, 0
}

// again, as a flight starts, lets the next tick ask again after a short
// answer, a few times, or a lost request, and lets a request that may
// still be answered be asked again once it counts as lost.
func (as *listState[T, K]) again(now time.Time) {
	switch {
	case !as.asked || as.whole:
	case as.done:
		if as.short < maxShortAirports {
			as.short++
			as.asked = false
		}
	case as.isLost(now):
		as.asked = false
	default:
		as.lost = min(as.lost, maxLostAirports-1)
	}
}

// retryLost lets the next tick ask again when the last request got no
// answer, a few times a session: MSFS may not answer at all.
func (as *listState[T, K]) retryLost(now time.Time) {
	if as.asked && as.isLost(now) && as.lost < maxLostAirports {
		as.lost++
		as.asked = false
	}
}

// isLost reports whether the last request got nothing for airportsLost.
func (as *listState[T, K]) isLost(now time.Time) bool {
	return !as.done && now.Sub(as.heard) >= airportsLost
}

// listsTick asks for the lists, if wanted, once the session is connected,
// and again when a flight starts without a whole one yet, each on its
// own: one that fails isn't asked for again in the session, the others
// are. Without them positions and traffic go on.
func listsTick(c conn, d *dispatcher) {
	if !d.connected {
		return
	}

	if d.h.Airports != nil {
		askList(c, d, &d.airports)
	}

	if d.h.Fixes != nil {
		askList(c, d, &d.fixes.waypoints)
		askList(c, d, &d.fixes.vors)
		askList(c, d, &d.fixes.ndbs)
	}
}

// askList asks for the list of st, unless asked, see listsTick.
func askList[T any, K listKind[T]](c conn, d *dispatcher, st *listState[T, K]) {
	var kind K

	st.retryLost(time.Now())

	if st.asked || st.failed {
		return
	}

	err := c.requestList(kind.listType(), st.nextID())
	if err != nil {
		d.log.Printf("simconnect: no %ss: %v", kind.name(), err)

		st.failed = true

		return
	}

	d.sends.record(c, fmt.Sprintf("request %ss", kind.name()))
	st.ask(time.Now())
}

// takeList handles a packet of st's list, and returns the whole list once
// it came, nil before, or for one without elements, which is logged.
func takeList[T any, K listKind[T]](d *dispatcher, st *listState[T, K], buf []byte) []T {
	var kind K

	all := st.add(buf, time.Now())

	switch {
	case all == nil:
	case len(all) > 0:
		d.log.Printf("simconnect: %d %ss of %d listed", len(all), kind.name(), st.listed)

		return all
	case !st.emptyLogged:
		// Most likely a layout other than MSFS 2024's.
		st.emptyLogged = true

		size := "no elements"
		if st.size > 0 {
			size = fmt.Sprintf("element size %d", st.size)
		}

		d.log.Printf("simconnect: %s list of %d packets gave 0 %ss (%s)",
			kind.name(), st.outOf, kind.name(), size)
	}

	return nil
}

// listHeader is the SIMCONNECT_RECV_FACILITIES_LIST part of a packet: the
// array size, the packet's number and the packet count.
type listHeader struct{ n, entry, outOf uint32 }

// readListHeader reads the header of a packet of the request id of a
// list of maxPackets at most; ok is false for another request's or a
// broken one.
func readListHeader(buf []byte, id, maxPackets uint32) (listHeader, bool) {
	if len(buf) < listDataOffset ||
		binary.LittleEndian.Uint32(buf[listRequestOffset:]) != id {
		return listHeader{}, false
	}

	h := listHeader{
		n:     binary.LittleEndian.Uint32(buf[listSizeOffset:]),
		entry: binary.LittleEndian.Uint32(buf[listEntryOffset:]),
		outOf: binary.LittleEndian.Uint32(buf[listOutOfOffset:]),
	}

	return h, h.outOf > 0 && h.outOf <= maxPackets && h.entry < h.outOf
}

// add takes one packet of the list, e.g. a SIMCONNECT_RECV_AIRPORT_LIST,
// come at now, and returns the whole list once its last packet came, also
// one without elements, which is empty but not nil; else nil.
func (as *listState[T, K]) add(buf []byte, now time.Time) []T {
	var kind K

	h, ok := readListHeader(buf, as.id, kind.maxPackets())
	if !as.asked || as.done || !ok {
		return nil
	}

	if as.packets == nil {
		as.packets, as.outOf = map[uint32][]T{}, h.outOf
	}

	if h.outOf != as.outOf {
		return nil // not this list's
	}

	size := 0
	if h.n > 0 {
		size = as.elementSize(len(buf)-listDataOffset, h.n)
		as.size = size
	}

	as.packets[h.entry] = listOf[T, K](buf[listDataOffset:], h.n, size)
	as.listed += int(h.n)
	as.heard = now

	if len(as.packets) < int(as.outOf) {
		return nil
	}

	as.done = true

	// Of the size of all, as it is kept for the session: grown by
	// appends, it would copy the list over and over, and keep a part
	// unused.
	total := 0
	for i := range as.outOf {
		total += len(as.packets[i])
	}

	all := make([]T, 0, total)

	for i := range as.outOf {
		all = append(all, as.packets[i]...)
	}

	as.packets = nil
	as.whole = kind.whole(all)

	return all
}

// elementSize is the size of one of a packet's n elements in its dataLen
// bytes: the list's, once a longer packet told it, for a packet of one
// or one it fits with padding after it, else as packetSize has it.
func (as *listState[T, K]) elementSize(dataLen int, n uint32) int {
	if as.listSize > 0 && (n < 2 || fits(as.listSize, dataLen, int(n))) {
		return as.listSize
	}

	var kind K

	size := packetSize(kind.size(), dataLen, int(n))
	if n >= 2 && as.listSize == 0 {
		as.listSize = size
	}

	return size
}

// listOf reads n elements of kind K of size bytes each from data,
// skipping those without an ident or a position; nil for none, or for a
// size too short for K's position and tail.
func listOf[T any, K listKind[T]](data []byte, n uint32, size int) []T {
	var kind K

	if n == 0 || size <= airportDoubles+regionLen+kind.tail() || len(data)/size < int(n) {
		return nil
	}

	out := make([]T, 0, n)

	for i := range int(n) {
		if el, ok := kind.read(data[i*size : (i+1)*size]); ok {
			out = append(out, el)
		}
	}

	return out
}

// packetSize is the size of one of n elements in a packet's dataLen
// bytes, from the packet alone: MSFS 2024's packed one, want, unless the
// packet doesn't fit it.
func packetSize(want, dataLen, n int) int {
	if fits(want, dataLen, n) {
		return want
	}

	return dataLen / n
}

// fits reports whether n elements of size bytes fill dataLen, but for
// padding after them.
func fits(size, dataLen, n int) bool {
	return dataLen >= size*n && dataLen < size*n+maxTail
}

// airportIdent is the NUL-terminated ident, if it is one as the sim may
// give it, see position.IsSimIdent: a heliport's DE-0123 too, so that
// position.NearestAirport can tell a hospital's pad from an airport.
func airportIdent(raw []byte) string {
	s := cString(raw)
	if !position.IsSimIdent(s) {
		return ""
	}

	return s
}
