package simconnect

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"log"
	"math"
	"strconv"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Message layout from SimConnect.h. The structures are packed.
const (
	recvException     = 1
	recvOpen          = 2
	recvQuit          = 3
	recvEvent         = 4
	recvSimobjectData = 8
	// recvSimobjectDataByType answers a request by object type, laid out
	// as recvSimobjectData.
	recvSimobjectDataByType = 9

	recvHeaderSize = 12 // SIMCONNECT_RECV: dwSize, dwVersion, dwID
	recvIDOffset   = 8
	// SIMCONNECT_RECV_OPEN: the header, szApplicationName, 256 bytes, then
	// DWORDs, dwApplicationVersionMajor and Minor and
	// dwApplicationBuildMajor and Minor first.
	openNameSize      = 256
	openVersionOffset = recvHeaderSize + openNameSize
	openMinSize       = openVersionOffset + 16
	// SIMCONNECT_RECV_EXCEPTION: the header, dwException, dwSendID, dwIndex.
	exceptionMinSize  = 16
	sendIDOffset      = 16
	indexOffset       = 20
	exceptionFullSize = 24
	// SIMCONNECT_RECV_EVENT: the header, uGroupID, uEventID, dwData.
	eventIDOffset   = 16
	eventDataOffset = 20
	eventMinSize    = 24
	// In SIMCONNECT_RECV_SIMOBJECT_DATA the header and 7 DWORDs precede
	// the data block: dwRequestID, dwObjectID, dwDefineID, ... and last
	// dwDefineCount.
	requestIDOffset   = 12
	defineIDOffset    = 20
	defineCountOffset = 36
	dataOffset        = 40
)

// The IDs of the one data definition and request.
const (
	defineID  = 1
	requestID = 1
)

// simGrace is how long after OPEN the Sim event is waited for before the
// session counts as live without it. MSFS may send it only after OPEN,
// and until then the position could be a menu's or the last flight's.
const simGrace = 500 * time.Millisecond

// openedBy is the sim an OPEN message, buf, tells of, for the log, e.g. `
// to "SunRise" 12.1, build 282174.999`, as SimConnect names MSFS 2024: an
// update of MSFS, which may change what the avionics and the EFB have for
// the route plugin and the EFB app, shows by it. It is "" for a message
// too short for it.
func openedBy(buf []byte) string {
	if len(buf) < openMinSize {
		return ""
	}

	name, _, _ := bytes.Cut(buf[recvHeaderSize:openVersionOffset], []byte{0})
	version := buf[openVersionOffset:]
	next := func() uint32 {
		n := binary.LittleEndian.Uint32(version)
		version = version[4:]

		return n
	}

	return fmt.Sprintf(" to %q %d.%d, build %d.%d", prose.OneLine(string(name), maxOpenName),
		next(), next(), next(), next())
}

// maxOpenName bounds the sim's name as logged, see openedBy: another
// program may stand in for the sim.
const maxOpenName = 60

// exceptionKey identifies an exception: the code, and the call the sim
// rejected, as sends names it, else the argument. Not the send ID: that
// is new for each packet, so a probe that fails on every try would be
// logged every time.
type exceptionKey struct {
	call        string
	code, index uint32
}

// exceptionName is SIMCONNECT_EXCEPTION's name of code, for the codes
// that come up most, e.g. for a variable renamed in an SDK update; ""
// for another. An array indexed by the code, not a map made each call.
func exceptionName(code uint32) string {
	names := [...]string{
		1:  "ERROR",
		2:  "SIZE_MISMATCH",
		3:  "UNRECOGNIZED_ID",
		4:  "UNOPENED",
		5:  "VERSION_MISMATCH",
		7:  "NAME_UNRECOGNIZED",
		9:  "EVENT_ID_DUPLICATE",
		11: "TOO_MANY_OBJECTS",
		12: "TOO_MANY_REQUESTS",
		18: "INVALID_DATA_TYPE",
		19: "INVALID_DATA_SIZE",
		20: "DATA_ERROR",
		21: "INVALID_ARRAY",
		25: "ILLEGAL_OPERATION",
		26: "ALREADY_SUBSCRIBED",
		27: "INVALID_ENUM",
		28: "DEFINITION_ERROR",
		29: "DUPLICATE_ID",
		31: "OUT_OF_BOUNDS",
	}

	if i := int(code); i < len(names) {
		return names[i]
	}

	return ""
}

// exceptionCode is code for the log, with its name if known, e.g. "7
// NAME_UNRECOGNIZED".
func exceptionCode(code uint32) string {
	if name := exceptionName(code); name != "" {
		return fmt.Sprintf("%d %s", code, name)
	}

	return strconv.FormatUint(uint64(code), 10)
}

// eventSim is the client event ID of the "Sim" system event: whether a
// flight is running (dwData 1) or not, sent on every change and once right
// after subscribing.
const eventSim = 1

// eventPause is the client event ID of the "Pause_EX1" system event: its
// dwData the pause's flags, 0 for none, else e.g. 4 for the active
// pause, sent on every change.
const eventPause = 2

// The Pause_EX1 flags that stop the user's aircraft's time, as
// SimConnect.h names them: PAUSE_STATE_FLAG_PAUSE, the full pause,
// PAUSE_STATE_FLAG_PAUSE_WITH_SOUND, FSX's, and
// PAUSE_STATE_FLAG_ACTIVE_PAUSE. PAUSE_STATE_FLAG_SIM_PAUSE (8), which
// the SDK describes as pausing the user's sim while the rest runs, is
// left out: MSFS 2024's Esc menu sets it, as its logs show, without a
// Sim event, and should it stay set, the time stopped would count only
// once the aircraft moved or after the feed's longest pause, see
// feed.Feed.SetPaused.
const (
	pauseFull      = 1
	pauseWithSound = 2
	pauseActive    = 4
	pausedFlags    = pauseFull | pauseWithSound | pauseActive
)

// dispatcher handles the messages of one session and keeps what they told
// so far.
type dispatcher struct {
	log *log.Logger
	h   Handlers
	// exceptions holds the exceptions logged so far: one the sim repeats,
	// e.g. on every probe, is logged once.
	exceptions map[exceptionKey]bool
	// sends knows the latest calls, which exceptions name.
	sends sends
	// liveAt is when the session counts as live without a Sim event: the
	// end of simGrace after OPEN. It is zero once one came, or before
	// OPEN.
	liveAt time.Time
	// simKnown is set once a Sim event came.
	simKnown bool
	// pauseFlags are those of the last Pause_EX1 event, 0 before one.
	pauseFlags uint32
	// connected is set by OPEN: the sim answered.
	connected bool
	// stopped is set while the Sim event reports no flight running: the
	// main menu, loading, or a flight restarted. MSFS 2024's Esc menu
	// sends no Sim event, see pausedFlags. The first Sim event can come
	// before OPEN.
	stopped bool
	// traffic collects the answers to traffic requests, labels tells
	// which of their labels to log.
	traffic trafficState
	// own is the user's aircraft's latest PRESSURE ALTITUDE, NaN for
	// none, also before its first data, altitude MSL and vertical speed,
	// see ownAltitudes.shares.
	own ownAltitudes
	// sharedLogged is set once a target's PRESSURE ALTITUDE was found to
	// be the user's aircraft's.
	sharedLogged bool
	labels       labelLog
	// badData is set once a data block that doesn't match the definition
	// was logged: it repeats every frame.
	badData bool
	// badTraffic is badData for the traffic definition.
	badTraffic bool
	// pressureOff is set once the sim rejected PRESSURE ALTITUDE in the
	// user's aircraft's definition, optionalOff holds the optional floats
	// of the traffic's it rejected, a bit for each, see rejected.
	pressureOff bool
	optionalOff uint8
	// trafficOff is set once a traffic request failed, until the session
	// is no longer live: the next flight asks again.
	trafficOff bool
	// airports collects the airport list, fixes the lists of waypoints,
	// VORs and NDBs.
	airports airportState
	fixes    fixLists
}

// live reports whether the session is live, as last passed to Live: the
// sim answered, a flight runs and, without a Sim event, simGrace passed.
func (d *dispatcher) live() bool { return d.connected && !d.stopped && d.liveAt.IsZero() }

// handle processes one message and reports whether the sim quit.
func (d *dispatcher) handle(buf []byte) bool {
	if len(buf) < recvHeaderSize {
		return false
	}

	switch binary.LittleEndian.Uint32(buf[recvIDOffset:]) {
	case recvOpen:
		d.connected = true

		d.log.Printf("simconnect: connected%s", openedBy(buf))
		d.h.Connected(true)

		switch {
		case !d.simKnown:
			d.liveAt = time.Now().Add(simGrace)
		case !d.stopped:
			d.goLive()
		}
	case recvQuit:
		return true
	case recvEvent:
		d.event(buf)
	case recvException:
		d.exception(buf)
	default:
		d.answer(binary.LittleEndian.Uint32(buf[recvIDOffset:]), buf)
	}

	return false
}

// answer handles the answers to requests: positions, traffic, airports
// and fixes.
func (d *dispatcher) answer(id uint32, buf []byte) {
	switch id {
	case recvSimobjectData:
		d.data(buf)
	case recvSimobjectDataByType:
		d.trafficData(buf)
	case recvAirportList:
		all := d.airports.add(buf, time.Now())
		switch {
		case all == nil || d.h.Airports == nil:
		case len(all) > 0:
			d.log.Printf("simconnect: %d airports", len(all))
			d.h.Airports(all)
		case !d.airports.emptyLogged:
			// Most likely a layout other than MSFS 2024's.
			d.airports.emptyLogged = true

			size := "no elements"
			if d.airports.size > 0 {
				size = fmt.Sprintf("element size %d", d.airports.size)
			}

			d.log.Printf("simconnect: airport list of %d packets gave 0 airports (%s)",
				d.airports.outOf, size)
		}
	default:
		d.fixesAnswer(id, buf)
	}
}

// fixesAnswer handles the packets of the lists of fixes, see fixList.
func (d *dispatcher) fixesAnswer(id uint32, buf []byte) {
	switch id {
	case recvWaypointList:
		fixList(d, &d.fixes.waypoints, buf)
	case recvVORList:
		fixList(d, &d.fixes.vors, buf)
	case recvNDBList:
		fixList(d, &d.fixes.ndbs, buf)
	}
}

// data handles a SIMCONNECT_RECV_SIMOBJECT_DATA. A block too short for
// every variable, e.g. because SimConnect rejected one renamed in an SDK
// update, would otherwise be dropped silently every frame, leaving the icon
// grey: it is logged, once per session, with the variable count SimConnect
// reports. That count is only logged, not checked: how MSFS 2024 fills it
// is not verified. Once the sim rejected PRESSURE ALTITUDE, as an
// exception names it, see rejected, the block without it is read.
func (d *dispatcher) data(buf []byte) {
	v := [numVars]float64{varPressureAlt: math.NaN()}

	n := numVars
	if d.pressureOff {
		n = varPressureAlt
	}

	want := dataOffset + n*float64Len

	// Data for another request or definition isn't this one's layout.
	if len(buf) >= dataOffset &&
		(binary.LittleEndian.Uint32(buf[requestIDOffset:]) != requestID ||
			binary.LittleEndian.Uint32(buf[defineIDOffset:]) != defineID) {
		return
	}

	if len(buf) >= want {
		_, err := binary.Decode(buf[dataOffset:], binary.LittleEndian, v[:n])
		if err == nil {
			d.own = ownAltitudes{pressureFt: v[varPressureAlt], altM: v[varAlt], vsFpm: v[varVS]}
			d.h.Update(toSample(&v))

			return
		}
	}

	if !d.badData {
		d.badData = true

		count := "no"
		if len(buf) >= dataOffset {
			count = strconv.Itoa(int(binary.LittleEndian.Uint32(buf[defineCountOffset:])))
		}

		d.log.Printf("simconnect: data block of %d bytes (%s variables), want %d bytes "+
			"(%d variables), not used", len(buf), count, want, n)
	}
}

// event handles a SIMCONNECT_RECV_EVENT.
func (d *dispatcher) event(buf []byte) {
	if len(buf) < eventMinSize {
		return
	}

	data := binary.LittleEndian.Uint32(buf[eventDataOffset:])

	switch binary.LittleEndian.Uint32(buf[eventIDOffset:]) {
	case eventSim:
		d.sim(data != 0)
	case eventPause:
		d.pause(data)
	}
}

// pause logs a change of the Pause_EX1 flags, and tells Paused whether
// they stop the aircraft's time, see pausedFlags.
func (d *dispatcher) pause(flags uint32) {
	if flags != d.pauseFlags {
		d.log.Printf("simconnect: pause flags %d", flags)
		d.pauseFlags = flags
	}

	if d.h.Paused != nil {
		d.h.Paused(flags&pausedFlags != 0)
	}
}

// tick makes the session live once simGrace passed after OPEN without a
// Sim event: a sim that doesn't send one would otherwise never be.
func (d *dispatcher) tick(now time.Time) {
	if d.liveAt.IsZero() || now.Before(d.liveAt) {
		return
	}

	d.liveAt = time.Time{}

	d.log.Printf("simconnect: no Sim event, taking a flight as running")
	d.goLive()
}

// goLive tells Live(true), then Paused(true) if the sim is paused: going
// live ends the feed's pause, see feed.Feed.SetLive, and Pause_EX1 comes
// only as it changes, so a pause that began before, e.g. with the Esc
// menu opened during the active pause, or before OPEN, would otherwise go
// untold, and its time count as stopped.
func (d *dispatcher) goLive() {
	d.h.Live(true)

	if d.h.Paused != nil && d.pauseFlags&pausedFlags != 0 {
		d.h.Paused(true)
	}
}

// sim turns the Sim event into Live, so that the feed stops in the
// simulator's menus and starts again with the next flight.
func (d *dispatcher) sim(running bool) {
	d.stopped, d.simKnown, d.liveAt = !running, true, time.Time{}
	if !d.connected {
		return
	}

	if running {
		d.log.Printf("simconnect: flight running")

		// Asked for in the main menu, the airports and fixes may have come
		// short or not at all: once a flight runs, MSFS has them.
		d.airports.again(time.Now())
		d.fixes.again(time.Now())
		d.goLive()

		return
	}

	d.log.Printf("simconnect: no flight running (menu or loading)")
	d.h.Live(false)
}

// exception logs a SIMCONNECT_RECV_EXCEPTION the first time its code comes
// up for its call, or without a known call for its argument, in the
// session.
func (d *dispatcher) exception(buf []byte) {
	if len(buf) < exceptionMinSize {
		return
	}

	key := exceptionKey{code: binary.LittleEndian.Uint32(buf[recvHeaderSize:])}

	var sendID uint32

	full := len(buf) >= exceptionFullSize
	if full {
		sendID = binary.LittleEndian.Uint32(buf[sendIDOffset:])
		key.call = d.sends.name(sendID)
		d.rejected(key.call)

		if key.call == "" {
			key.index = binary.LittleEndian.Uint32(buf[indexOffset:])
		}
	}

	if d.exceptions[key] {
		return
	}

	if d.exceptions == nil {
		d.exceptions = map[exceptionKey]bool{}
	}

	d.exceptions[key] = true
	code := exceptionCode(key.code)

	if !full {
		d.log.Printf("simconnect: exception %s (repeats are not logged)", code)

		return
	}

	// dwSendID and dwIndex tell which call, and which of its arguments,
	// the sim rejected.
	call := key.call
	if call == "" {
		call = fmt.Sprintf("send %d", sendID)
	}

	d.log.Printf("simconnect: exception %s for %s, argument %d (repeats are not logged)",
		code, call, binary.LittleEndian.Uint32(buf[indexOffset:]))
}
