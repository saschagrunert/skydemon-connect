// Package gdl90 encodes the GDL90 messages an EFB reads traffic, its own
// position and weather from over UDP: Heartbeat, Uplink Data, Ownship
// Report, Ownship Geometric Altitude and Traffic Report, after the FAA's
// public GDL 90 Data Interface Specification (560-1058-00 Rev A, "the
// ICD"), and ForeFlight's ID message, after its GDL 90 Extended Specification
// (https://foreflight.com/connect/spec/). Each function returns one
// message framed for sending, one to a datagram.
package gdl90

import (
	"encoding/binary"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Port is the UDP port EFBs listen on for GDL90.
const Port = 4000

// Message IDs, the first byte of each message.
const (
	idHeartbeat       = 0
	idUplink          = 7
	idOwnship         = 10
	idOwnshipGeoAlt   = 11
	idTraffic         = 20
	idForeFlight      = 0x65
	subIDForeFlightID = 0
)

// Emitter is a target's emitter category, the kind of aircraft it is, as
// the ICD's Traffic Report numbers them.
type Emitter uint8

// The emitter categories; those the ICD leaves unassigned or reserved are
// left out.
const (
	EmitterNoInfo         Emitter = 0
	EmitterLight          Emitter = 1 // under 15 500 lb
	EmitterSmall          Emitter = 2 // 15 500 to 75 000 lb
	EmitterLarge          Emitter = 3 // 75 000 to 300 000 lb
	EmitterHighVortex     Emitter = 4 // e.g. a B757
	EmitterHeavy          Emitter = 5 // over 300 000 lb
	EmitterHighPerf       Emitter = 6 // over 5 g and over 400 kt
	EmitterRotorcraft     Emitter = 7
	EmitterGlider         Emitter = 9
	EmitterLighterThanAir Emitter = 10
	EmitterParachutist    Emitter = 11
	EmitterUltralight     Emitter = 12 // also hang glider, paraglider
	EmitterUAV            Emitter = 14
	EmitterSpace          Emitter = 15
)

// Framing, see Frame.
const (
	flagByte    = 0x7E
	controlByte = 0x7D
	escapeXOR   = 0x20
	// crcPoly is CRC-16-CCITT's polynomial.
	crcPoly   = 0x1021
	crcTopBit = 0x8000
	byteBits  = 8
	byteMask  = 0xFF
)

// crcTable is the ICD's table for CRC.
var crcTable = makeCRCTable() //nolint:gochecknoglobals // computed once, read only

// makeCRCTable is the ICD's crcInit.
func makeCRCTable() [256]uint16 {
	var table [256]uint16

	for i := range table {
		crc := uint16(i) << byteBits
		for range byteBits {
			next := crc << 1
			if crc&crcTopBit != 0 {
				next ^= crcPoly
			}

			crc = next
		}

		table[i] = crc
	}

	return table
}

// CRC is the frame check sequence of msg, the message ID and its data,
// as the ICD's crcCompute makes it: CRC-16-CCITT starting at 0, each
// byte added after the table's step.
func CRC(msg []byte) uint16 {
	var crc uint16

	for _, b := range msg {
		crc = crcTable[crc>>byteBits] ^ crc<<byteBits ^ uint16(b)
	}

	return crc
}

// Frame frames msg, the message ID and its data, for sending: its CRC
// added, least significant byte first, each 0x7D and 0x7E of both
// escaped as 0x7D and the byte XOR 0x20, between two 0x7E flags.
func Frame(msg []byte) []byte {
	crc := CRC(msg)
	out := make([]byte, 0, len(msg)+len(msg)/byteBits+4) //nolint:mnd // flags and CRC
	out = append(out, flagByte)

	// A copy: msg may have room beyond its end, which isn't Frame's.
	for _, b := range slices.Concat(msg, []byte{byte(crc & byteMask), byte(crc >> byteBits)}) {
		if b == flagByte || b == controlByte {
			out = append(out, controlByte, b^escapeXOR)

			continue
		}

		out = append(out, b)
	}

	return append(out, flagByte)
}

// Heartbeat status bits, and the timestamp's.
const (
	statusGPSValid  = 0x80 // first status byte
	statusUATInit   = 0x01 // first status byte
	statusUTCOK     = 0x01 // second status byte
	statusTimeBit16 = 0x80 // second status byte
	day             = 24 * time.Hour
	timestampLow    = 0xFFFF
	heartbeatLen    = 7
	// The message counts: the uplinks received in the last second, in
	// the 5 bits at the top of the first byte, 31 at most; the basic and
	// long reports, 0, in the 10 bits after a reserved one.
	maxUplinks   = 31
	uplinksShift = 3
)

// Heartbeat is the heartbeat at now, which an EFB takes a GDL90 device
// by, to send once a second: gpsValid sets "GPS position valid", for the
// ownship reports sent with it, and uplinks, of the last second, held
// to 0-31, is its count of uplinks received, see Uplink. It also says the
// UAT is initialized and the time valid, "UTC OK"; the count of basic and
// long reports is 0, as the traffic goes as Traffic Reports.
func Heartbeat(now time.Time, gpsValid bool, uplinks int) []byte {
	now = now.UTC()
	secs := uint32(now.Sub(now.Truncate(day)) / time.Second) //nolint:gosec // under a day

	msg := make([]byte, heartbeatLen)
	msg[0] = idHeartbeat
	msg[1] = statusUATInit

	if gpsValid {
		msg[1] |= statusGPSValid
	}

	msg[2] = statusUTCOK
	if secs > timestampLow {
		msg[2] |= statusTimeBit16
	}

	binary.LittleEndian.PutUint16(msg[3:], uint16(secs&timestampLow))
	msg[5] = byte(min(max(uplinks, 0), maxUplinks)) << uplinksShift

	return Frame(msg)
}

// Uplink Data fields: the time of reception, 24 bits, least significant
// byte first, in 80 ns steps, then the payload.
const (
	torLen      = 3
	torStep     = 80 * time.Nanosecond
	uplinkStart = 1 + torLen
)

// Uplink is the Uplink Data message of payload, a ground uplink's, see
// fisb.Uplinks, received at now: its time of reception is now's within
// its second, as a receiver tells it from the GPS's second.
func Uplink(payload []byte, now time.Time) []byte {
	tor := uint32(time.Duration(now.Nanosecond()) / torStep) //nolint:gosec // under a second

	var bytes [4]byte

	binary.LittleEndian.PutUint32(bytes[:], tor)

	msg := make([]byte, 0, uplinkStart+len(payload))
	msg = append(append(append(msg, idUplink), bytes[:torLen]...), payload...)

	return Frame(msg)
}

// Report is an aircraft as the Ownship and Traffic Reports have it.
type Report struct {
	// Callsign is sent upper case, of 0-9 and A-Z only, as the ICD
	// allows, anything else, e.g. a hyphen or a space, left out: at most
	// 8 characters, filled with spaces at the end.
	Callsign string
	Lat      float64 // degrees, north positive
	Lon      float64 // degrees, east positive
	// AltFt is the pressure altitude in feet, NaN for none.
	AltFt float64
	// GSKnots is the ground speed, NaN for none.
	GSKnots float64
	// TrackTrue is the true track in degrees, NaN for none; with
	// IsHeading the true heading, as of an aircraft too slow for a
	// track.
	TrackTrue float64
	IsHeading bool
	// Extrapolated says the position isn't up to date: moved on from one
	// told a while ago, or one told again of a target said to be moving,
	// rather than told so just now.
	Extrapolated bool
	// VSFpm is the vertical speed in feet per minute, climb positive, NaN
	// for none.
	VSFpm float64
	// ICAO is the 24-bit address, sent as an ADS-B one.
	ICAO uint32
	// NIC and NACp are the integrity and accuracy categories, 0-15: an
	// EFB may drop a target whose categories are too low. 8 and 9 say a good GPS
	// position.
	NIC, NACp uint8
	Emitter   Emitter
	Airborne  bool
}

// Report fields, after the ICD's Traffic Report.
const (
	reportLen      = 28
	maxAddress     = 1<<24 - 1
	semicircleBits = 1 << 23
	halfCircle     = 180.0
	fullCircle     = 360.0
	// Altitude: 25 ft steps from -1000 ft, 0xFFF for none, 0xFFE the
	// highest.
	altOffsetFt = 1000
	altStepFt   = 25
	altNone     = 0xFFF
	altMax      = 0xFFE
	// The misc bits after the altitude: airborne, extrapolated, and the
	// track field's kind, a true track or a true heading.
	miscAirborne     = 0x8
	miscExtrapolated = 0x4
	miscTrueTrack    = 0x1
	miscTrueHeading  = 0x3
	// Horizontal speed in knots, 0xFFF for none, 0xFFE the highest.
	speedNone = 0xFFF
	speedMax  = 0xFFE
	// Vertical speed in signed 64 fpm steps, 0x800 for none, ±510 meaning
	// more than 32 576 fpm.
	vsStepFpm   = 64
	vsNone      = 0x800
	vsMax       = 510
	nibble      = 0xF
	nibbleBit   = 4
	twelveBit   = 0xFFF
	trackSteps  = 256
	callsignLen = 8
)

// TrafficReport is the Traffic Report of r.
func TrafficReport(r *Report) []byte { return Frame(reportMessage(idTraffic, r)) }

// OwnshipReport is the Ownship Report of r, the own aircraft, to send
// with OwnshipGeoAltitude.
func OwnshipReport(r *Report) []byte { return Frame(reportMessage(idOwnship, r)) }

// reportMessage is the message of r with ID id: no alert, an ADS-B
// address, the position as 24-bit fractions of a half circle, the misc
// bits saying airborne or not, a true track or heading, and an update or
// an extrapolation, no emergency. A position that isn't finite is sent
// as 0°/0°: the callers send finite ones only.
func reportMessage(id byte, r *Report) []byte {
	msg := make([]byte, reportLen)
	msg[0] = id
	// msg[1]: alert status 0, address type 0 (ADS-B, ICAO address).
	put24(msg[2:], r.ICAO&maxAddress)
	put24(msg[5:], semicircles(r.Lat))
	put24(msg[8:], semicircles(r.Lon))

	misc := byte(0)
	if r.Airborne {
		misc |= miscAirborne
	}

	if r.Extrapolated {
		misc |= miscExtrapolated
	}

	switch {
	case !position.Finite(r.TrackTrue):
	case r.IsHeading:
		misc |= miscTrueHeading
		msg[17] = track(r.TrackTrue)
	default:
		misc |= miscTrueTrack
		msg[17] = track(r.TrackTrue)
	}

	alt := altitude(r.AltFt)
	msg[11] = byte(alt >> nibbleBit) //nolint:gosec // 12 bits
	msg[12] = byte(alt&nibble)<<nibbleBit | misc
	msg[13] = r.NIC&nibble<<nibbleBit | r.NACp&nibble

	// Speed and vertical speed, 12 bits each, in msg[14:17].
	speed, vs := groundSpeed(r.GSKnots), verticalSpeed(r.VSFpm)
	msg[14] = byte(speed >> nibbleBit) //nolint:gosec // 12 bits
	msg[15] = byte(speed&nibble)<<nibbleBit | byte(vs>>byteBits)
	msg[16] = byte(vs & byteMask)
	msg[18] = byte(r.Emitter)
	copy(msg[19:], callsign(r.Callsign))
	// msg[27]: emergency/priority code 0, spare.

	return msg
}

// put24 puts the low 24 bits of v into b, most significant first.
func put24(b []byte, v uint32) {
	var four [4]byte

	binary.BigEndian.PutUint32(four[:], v)
	copy(b, four[1:])
}

// semicircles is deg, a latitude or longitude, as a 24-bit two's
// complement fraction of a half circle, rounded to the nearest: 180°
// wraps to -180°; 0 for one that isn't finite.
func semicircles(deg float64) uint32 {
	if !position.Finite(deg) {
		return 0
	}

	v := int32(math.Round(deg / halfCircle * semicircleBits))

	return uint32(v) & maxAddress //nolint:gosec // two's complement on purpose
}

// track is deg, a true track, finite, in steps of 360/256 degrees.
func track(deg float64) byte {
	steps := uint(math.Round(position.Norm360(deg)/fullCircle*trackSteps)) % trackSteps

	return byte(steps)
}

// altitude is ft, a pressure altitude, in the 12-bit field: the 25 ft
// step it rounds to, from -1000 ft, held to the field's range.
func altitude(ft float64) uint16 {
	if math.IsNaN(ft) {
		return altNone
	}

	return uint16(min(max(math.Round((ft+altOffsetFt)/altStepFt), 0), altMax))
}

// groundSpeed is kt in the 12-bit field, held to its range.
func groundSpeed(kt float64) uint16 {
	if math.IsNaN(kt) {
		return speedNone
	}

	return uint16(min(max(math.Round(kt), 0), speedMax))
}

// verticalSpeed is fpm in the 12-bit field: two's complement 64 fpm
// steps, held to ±510.
func verticalSpeed(fpm float64) uint16 {
	if math.IsNaN(fpm) {
		return vsNone
	}

	steps := int16(min(max(math.Round(fpm/vsStepFpm), -vsMax), vsMax))

	return uint16(steps) & twelveBit //nolint:gosec // two's complement on purpose
}

// callsign is s as the reports send it, see Report.Callsign.
func callsign(s string) []byte {
	out := []byte(strings.Repeat(" ", callsignLen))
	n := 0

	for _, c := range strings.ToUpper(s) {
		if n == callsignLen {
			break
		}

		if c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' {
			out[n] = byte(c) //nolint:gosec // ASCII
			n++
		}
	}

	return out
}

// Ownship Geometric Altitude fields.
const (
	geoAltLen    = 5
	geoAltStepFt = 5
	// vfomMeters is the vertical figure of merit sent, a good GPS
	// altitude's, with the vertical warning bit clear.
	vfomMeters = 10
)

// OwnshipGeoAltitude is the Ownship Geometric Altitude of ft, the own
// altitude in feet, MSL as ForeFlightID says, in 5 ft steps; nil for none,
// NaN or infinite, which would else read as a good altitude.
func OwnshipGeoAltitude(ft float64) []byte {
	if !position.Finite(ft) {
		return nil
	}

	steps := min(max(math.Round(ft/geoAltStepFt), math.MinInt16), math.MaxInt16)

	msg := make([]byte, geoAltLen)
	msg[0] = idOwnshipGeoAlt
	alt := uint16(int16(steps)) //nolint:gosec // two's complement on purpose
	binary.BigEndian.PutUint16(msg[1:], alt)
	binary.BigEndian.PutUint16(msg[3:], vfomMeters)

	return Frame(msg)
}

// ForeFlight ID message fields.
const (
	idLen        = 39
	idVersion    = 1
	shortNameLen = 8
	longNameLen  = 16
	// capGeoAltMSL says the geometric altitude is MSL, not above the
	// WGS-84 ellipsoid.
	capGeoAltMSL = 1
)

// ForeFlightID is ForeFlight's ID message, naming the device short, in 8
// bytes, and long, in 16, cut at a character where longer: version 1, no
// serial number, geometric altitudes MSL.
func ForeFlightID(short, long string) []byte {
	msg := make([]byte, idLen)
	msg[0], msg[1], msg[2] = idForeFlight, subIDForeFlightID, idVersion

	// No serial number: all ones.
	for i := 3; i < 3+byteBits; i++ {
		msg[i] = byteMask
	}

	copy(msg[11:11+shortNameLen], prose.CutBytes(short, shortNameLen))
	copy(msg[19:19+longNameLen], prose.CutBytes(long, longNameLen))
	binary.BigEndian.PutUint32(msg[35:], capGeoAltMSL)

	return Frame(msg)
}
