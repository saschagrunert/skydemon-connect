// Package fisb encodes METARs as FIS-B, the weather that UAT ground
// stations broadcast and ADS-B receivers hand on to EFBs as GDL90 Uplink
// Data messages: each as a text record of the generic text product, in
// DLAC, the 6-bit alphabet of FIS-B's text, in an APDU, in an information
// frame, packed into the 432-byte payloads of ground uplinks, after the
// GDL 90 Data Interface Specification (560-1058-00 Rev A, "the ICD") and
// its sample uplinks.
package fisb

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// PayloadLen is the length of a ground uplink's payload, which an Uplink
// Data message carries: the UAT-specific header and the application data.
const PayloadLen = 432

// The parts of a payload.
const (
	headerLen  = 8
	appDataLen = PayloadLen - headerLen
	// frameHeaderLen is an information frame's length and type.
	frameHeaderLen = 2
)

// productText is the generic text product's ID, of METARs, TAFs and the
// like.
const productText = 413

// MaxText is the longest report of a METAR taken, in characters, see
// METAR.Text, far above a real one's: its record, of 408 DLAC codes at
// most with its kind, the line feed and the record separator, 306 bytes,
// fits one information frame, of maxFrameData, see Uplinks.
const MaxText = 400

// METAR is a METAR of a station, checked by NewMETAR.
type METAR struct {
	// Station is its ICAO code, e.g. EDDP.
	Station string
	// Kind is METAR or SPECI.
	Kind string
	// Text is the report, upper case, on one line, without its kind and
	// its closing "=", starting with the station, e.g. "EDDP 121850Z
	// 24010KT 9999 FEW040 08/02 Q1018".
	Text string
	// Lat and Lon are where the station's airport lies, in degrees,
	// north and east positive, while Placed, see Place: a ground station
	// of its own there can send it, see GroundStation.
	Lat, Lon float64
	Placed   bool
}

// errInvalid is a METAR that NewMETAR refuses. Its errors say why.
var errInvalid = errors.New("invalid METAR")

// invalidError is errInvalid, saying why.
type invalidError struct{ why string }

func (e *invalidError) Error() string { return e.why }

// Is makes it errInvalid.
func (*invalidError) Is(target error) bool { return target == errInvalid }

// invalid is errInvalid, why formatted.
func invalid(format string, a ...any) error {
	return &invalidError{why: fmt.Sprintf(format, a...)}
}

// stationLen is the length of a station's code in FIS-B's METAR records.
const stationLen = 4

// The kinds of report.
const (
	kindMETAR = "METAR"
	kindSPECI = "SPECI"
)

// NewMETAR is the METAR text of station, as the sim gives it, e.g. "EDDP
// 121850Z 24010KT 9999 FEW040 08/02 Q1018=", checked: a station of 4
// letters and digits, with a letter, and a text of printable ASCII that
// starts with the station, after "METAR " or "SPECI ", if there. As
// FIS-B's text needs, lower case is made upper case, the characters DLAC
// hasn't spaces, runs of spaces one, and its closing "=", if any, goes,
// see Record; what is left, Text, is of MaxText characters at most. The
// error is errInvalid with why.
func NewMETAR(station, text string) (METAR, error) {
	if !isStation(station) {
		return METAR{}, invalid("%q is no station of 4 letters and digits", station)
	}

	for _, c := range []byte(text) {
		if c < ' ' || c > '~' {
			return METAR{}, invalid("%s: not printable ASCII", station)
		}
	}

	words := strings.Fields(strings.Map(inDLAC, strings.ToUpper(text)))
	kind := kindMETAR

	if len(words) > 0 && (words[0] == kindMETAR || words[0] == kindSPECI) {
		kind, words = words[0], words[1:]
	}

	report := strings.TrimRight(strings.Join(words, " "), "= ")
	if first, _, _ := strings.Cut(report, " "); first != station {
		return METAR{}, invalid("%s: the report doesn't start with its station", station)
	}

	if len(report) > MaxText {
		return METAR{}, invalid("%s: longer than %d characters", station, MaxText)
	}

	return METAR{Station: station, Kind: kind, Text: report}, nil
}

// inDLAC is c, printable ASCII, upper case, as DLAC has it: a space for
// one it hasn't, e.g. "@" or "_".
func inDLAC(c rune) rune {
	if c >= 'A' && c <= 'Z' || c >= ' ' && c <= '?' || c == '|' {
		return c
	}

	return ' '
}

// isStation reports whether s is a station's code: 4 letters and digits,
// with a letter.
func isStation(s string) bool {
	if len(s) != stationLen {
		return false
	}

	letter := false

	for _, c := range []byte(s) {
		switch {
		case c >= 'A' && c <= 'Z':
			letter = true
		case c >= '0' && c <= '9':
		default:
			return false
		}
	}

	return letter
}

// Place places m's station at lat and lon, in degrees, north and east
// positive, see METAR.Placed: a position on the globe, not 0°/0°, which
// the sim tells for none, see position.NullIsland. Elsewhere, m stays as
// it was, and the error is errInvalid with why.
func (m *METAR) Place(lat, lon float64) error {
	if !position.ValidLatLon(lat, lon) || position.NullIsland(lat, lon) {
		return invalid("%s: %v, %v is no position", m.Station, lat, lon)
	}

	m.Lat, m.Lon, m.Placed = lat, lon, true

	return nil
}

// Record is m as FIS-B's text record has it: its kind and the report,
// then a line feed, e.g. "METAR EDDP 121850Z 24010KT 9999 FEW040 08/02
// Q1018\n". Not with the "=" the ICD's sample TAFs end with: SkyDemon
// reads it as part of the last group, e.g. "Q1018=", which it then
// doesn't decode.
func (m *METAR) Record() string { return m.Kind + " " + m.Text + "\n" }

// observed is the hour and minute of m's time group, its second word,
// e.g. 121850Z, else of now's UTC, which the APDU tells.
func (m *METAR) observed(now time.Time) (int, int) {
	words := strings.Fields(m.Text)
	if len(words) > 1 {
		if h, mm, ok := timeGroup(words[1]); ok {
			return h, mm
		}
	}

	now = now.UTC()

	return now.Hour(), now.Minute()
}

// The time group of a report, DDHHMMZ.
const (
	timeGroupLen = 7
	hoursPerDay  = 24
	minsPerHour  = 60
)

// timeGroup is the hour and minute of word, a time group, DDHHMMZ;
// false for another word.
func timeGroup(word string) (int, int, bool) {
	if len(word) != timeGroupLen || word[timeGroupLen-1] != 'Z' {
		return 0, 0, false
	}

	for _, c := range []byte(word[:timeGroupLen-1]) {
		if c < '0' || c > '9' {
			return 0, 0, false
		}
	}

	h, _ := strconv.Atoi(word[2:4])
	m, _ := strconv.Atoi(word[4:6])

	return h, m, h < hoursPerDay && m < minsPerHour
}

// DLAC's codes apart from its characters, see dlacCode.
const (
	dlacLF  = 30
	dlacRS  = 29
	dlacBar = 31
	// dlacBits is the bits of a code.
	dlacBits = 6
)

// dlacCode is c's code in DLAC: A to Z are 1 to 26, the space to "?" the
// ASCII codes 32 to 63, the line feed 30 and "|" 31. Lower case goes as
// upper case, any other character as a space.
func dlacCode(c byte) uint32 {
	switch {
	case c >= 'A' && c <= 'Z':
		return uint32(c-'A') + 1
	case c >= 'a' && c <= 'z':
		return uint32(c-'a') + 1
	case c >= ' ' && c <= '?':
		return uint32(c)
	case c == '\n':
		return dlacLF
	case c == '|':
		return dlacBar
	}

	return ' '
}

// dlac is text in DLAC, its record separator after it, the codes packed
// most significant bit first, the last byte filled with zeros.
func dlac(text string) []byte {
	var w bitWriter

	for _, c := range []byte(text) {
		w.put(dlacCode(c), dlacBits)
	}

	w.put(dlacRS, dlacBits)

	return w.bytes
}

// bitWriter packs fields most significant bit first, its last byte
// filled with zeros.
type bitWriter struct {
	bytes []byte
	n     int
}

// The bits of a byte.
const (
	byteBits = 8
	topBit   = 0x80
)

// put adds v's low bits bits.
func (w *bitWriter) put(v uint32, bits int) {
	for i := bits - 1; i >= 0; i-- {
		if w.n%byteBits == 0 {
			w.bytes = append(w.bytes, 0)
		}

		if v>>i&1 != 0 {
			w.bytes[len(w.bytes)-1] |= topBit >> (w.n % byteBits)
		}

		w.n++
	}
}

// The fields of an APDU's header.
const (
	flagBits    = 3 // the A, G and P flags
	productBits = 11
	segmentBits = 1
	timeOptBits = 2
	hourBits    = 5
	minuteBits  = 6
)

// apdu is the APDU of product with payload, of hour and minute, UTC: no
// flags, not segmented, its time option 0, the hour and minute only, its
// header 4 bytes.
func apdu(product, hour, minute int, payload []byte) []byte {
	var w bitWriter

	w.put(0, flagBits)
	w.put(uint32(product), productBits) //nolint:gosec // a product ID
	w.put(0, segmentBits)
	w.put(0, timeOptBits)
	w.put(uint32(hour), hourBits)     //nolint:gosec // 0-23
	w.put(uint32(minute), minuteBits) //nolint:gosec // 0-59

	return append(w.bytes, payload...)
}

// maxFrameData is the most data an information frame takes, the
// application data less its header.
const maxFrameData = appDataLen - frameHeaderLen

// infoFrame is the information frame of data, an APDU, of FIS-B, frame
// type 0: its length in 9 bits, 3 reserved, the type in 4, then data, of
// maxFrameData bytes at most.
func infoFrame(data []byte) []byte {
	var head [frameHeaderLen]byte

	// 9 bits of length: maxFrameData at most.
	binary.BigEndian.PutUint16(head[:], uint16(len(data))<<(byteBits-1)) //nolint:gosec // see above

	return append(head[:], data...)
}

// GroundStation is a UAT ground station, which uplinks go from: where it
// is, Lat and Lon, in degrees, north and east positive, and Slot, the
// slot of the ground segment's 32 a second it sends in, 1 to MaxSlot, of
// its own among those in reach of each other, as real ones have it.
type GroundStation struct {
	Lat, Lon float64
	Slot     int
}

// MaxSlot is the highest slot a GroundStation sends in, see Header, which
// the slot ID's 5 bits hold.
const MaxSlot = 31

// MaxMETARs is the most METARs a feed sends, each from its airport's
// GroundStation, in a slot of its own after slot 1, which is the flight's
// station's, for those without a place: an uplink a second each, which
// a heartbeat counts.
const MaxMETARs = MaxSlot - 1

// The UAT-specific header's fields: 23 bits of latitude and 24 of
// longitude, each of 360/2^24 degrees, a ground station that is
// positioned, coupled to UTC, with valid application data, in its slot of
// the ground segment, without a TIS-B site, as it sends no TIS-B.
const (
	latBits    = 23
	lonBits    = 24
	latMask    = 1<<latBits - 1
	lonMask    = 1<<lonBits - 1
	fullCircle = 360.0
	posValid   = 0x01
	utcCoupled = 0x80
	appValid   = 0x20
	slotMask   = MaxSlot
	tisbSite   = 0
	nibble     = 4
	// The bits after the position: its valid bit, then flagsBits, the
	// two bytes of the flags, the slot and the site.
	flagsBits = 16
	afterLon  = 1 + flagsBits
)

// Header is the UAT-specific header of s's uplinks.
func Header(s GroundStation) [headerLen]byte {
	units := func(deg float64, mask uint64) uint64 {
		v := int64(math.Round(deg / fullCircle * (1 << lonBits)))

		return uint64(v) & mask //nolint:gosec // two's complement on purpose
	}

	slot := uint64(s.Slot) & slotMask //nolint:gosec // 5 bits of it
	fields := units(s.Lat, latMask)<<(lonBits+afterLon) | units(s.Lon, lonMask)<<afterLon |
		posValid<<flagsBits | (utcCoupled|appValid|slot)<<byteBits | tisbSite<<nibble

	var out [headerLen]byte

	binary.BigEndian.PutUint64(out[:], fields)

	return out
}

// payloads are frames, information frames, packed into as few payloads
// of the ground station s as they fit, in their order, each whole in one,
// of maxFrameData bytes of data at most: the rest of each payload is
// zeros, a frame of length 0, which ends its frames.
func payloads(s GroundStation, frames [][]byte) [][]byte {
	header := Header(s)

	var (
		out [][]byte
		cur []byte
	)

	flush := func() {
		if len(cur) == 0 {
			return
		}

		p := make([]byte, PayloadLen)
		copy(p, header[:])
		copy(p[headerLen:], cur)
		out = append(out, p)
		cur = nil
	}

	for _, f := range frames {
		if len(cur)+len(f) > appDataLen {
			flush()
		}

		cur = append(cur, f...)
	}

	flush()

	return out
}

// Uplinks are the payloads of ms, each a text record, see METAR.Record,
// of the generic text product, of its time group's hour and minute, else
// now's, in its own information frame, from the ground station s, their
// positions aside: nil for none. One METAR fits one payload, see MaxText.
func Uplinks(ms []METAR, s GroundStation, now time.Time) [][]byte {
	frames := make([][]byte, 0, len(ms))

	for i := range ms {
		h, m := ms[i].observed(now)
		frames = append(frames, infoFrame(apdu(productText, h, m, dlac(ms[i].Record()))))
	}

	return payloads(s, frames)
}
