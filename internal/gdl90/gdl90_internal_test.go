package gdl90

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// icdHeartbeatFrame is the ICD's message example (section 2.2.4), a
// Heartbeat, framed: its CRC is 0x8BB3, sent B3 8B.
func icdHeartbeatFrame() []byte {
	return []byte{0x7E, 0x00, 0x81, 0x41, 0xDB, 0xD0, 0x08, 0x02, 0xB3, 0x8B, 0x7E}
}

// icdHeartbeat is icdHeartbeatFrame's message.
func icdHeartbeat() []byte { return icdHeartbeatFrame()[1:8] }

// icdTraffic is the ICD's Traffic Report example (section 3.5.4), as the
// message without its frame: no alert, ADS-B address 52642511 octal,
// 44.90708° N 122.99488° W, 5000 ft, airborne, true track, NIC 10, NACp
// 9, 123 kt, +64 fpm, track 45°, light, N825V, no emergency.
func icdTraffic() []byte {
	return []byte{
		0x14, 0x00, 0xAB, 0x45, 0x49, 0x1F, 0xEF, 0x15, 0xA8, 0x89, 0x78, 0x0F, 0x09, 0xA9,
		0x07, 0xB0, 0x01, 0x20, 0x01, 0x4E, 0x38, 0x32, 0x35, 0x56, 0x20, 0x20, 0x20, 0x00,
	}
}

// icdReport is the Report of icdTraffic. Its position is that of the
// example's bytes, of which its degrees are rounded.
func icdReport() Report {
	return Report{
		Callsign:  "N825V",
		Lat:       0x1FEF15 * position.HalfCircle / semicircleBits,
		Lon:       (0xA88978 - 1<<24) * position.HalfCircle / semicircleBits,
		AltFt:     5000,
		GSKnots:   123,
		TrackTrue: 45,
		VSFpm:     64,
		ICAO:      0o52642511,
		NIC:       10,
		NACp:      9,
		Category:  position.CategoryLight,
		Airborne:  true,
	}
}

// unframe is the message of frame and whether it is framed right: flags
// at both ends, none between, escapes undone, its CRC right.
func unframe(t *testing.T, frame []byte) []byte {
	t.Helper()

	if len(frame) < 4 || frame[0] != flagByte || frame[len(frame)-1] != flagByte {
		t.Fatalf("no flags around % X", frame)
	}

	var out []byte

	inner := frame[1 : len(frame)-1]
	for i := 0; i < len(inner); i++ {
		switch inner[i] {
		case flagByte:
			t.Fatalf("flag inside % X", frame)
		case controlByte:
			i++
			out = append(out, inner[i]^escapeXOR)
		default:
			out = append(out, inner[i])
		}
	}

	msg := out[:len(out)-2]
	if got := binary.LittleEndian.Uint16(out[len(out)-2:]); got != CRC(msg) {
		t.Fatalf("CRC %04X, want %04X, of % X", got, CRC(msg), frame)
	}

	return msg
}

func TestCRC(t *testing.T) {
	t.Parallel()

	if got := CRC(icdHeartbeat()); got != 0x8BB3 {
		t.Errorf("CRC of the ICD's example = %04X, want 8BB3", got)
	}

	if got := CRC(nil); got != 0 {
		t.Errorf("CRC of nothing = %04X, want 0", got)
	}
}

func TestFrame(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		msg  []byte
		want []byte
	}{
		{"the ICD's example", icdHeartbeat(), icdHeartbeatFrame()},
		{
			"flag and control bytes escaped",
			[]byte{0x7E, 0x7D, 0x00},
			append(
				[]byte{0x7E, 0x7D, 0x5E, 0x7D, 0x5D, 0x00},
				stuffed(CRC([]byte{0x7E, 0x7D, 0x00}))...),
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := Frame(tc.msg)
			if !bytes.Equal(got, tc.want) {
				t.Errorf("Frame(% X) = % X, want % X", tc.msg, got, tc.want)
			}

			if msg := unframe(t, got); !bytes.Equal(msg, tc.msg) {
				t.Errorf("unframed % X, want % X", msg, tc.msg)
			}
		})
	}
}

// stuffed is crc as Frame ends a frame with it: least significant byte
// first, escaped, then the flag.
func stuffed(crc uint16) []byte {
	var out []byte

	for _, b := range []byte{byte(crc), byte(crc >> 8)} {
		if b == flagByte || b == controlByte {
			out = append(out, controlByte, b^escapeXOR)
		} else {
			out = append(out, b)
		}
	}

	return append(out, flagByte)
}

// TestFrameEscapesCRC checks a CRC that needs escaping: of the messages
// of one byte, those whose CRC has 0x7D or 0x7E in it.
func TestFrameEscapesCRC(t *testing.T) {
	t.Parallel()

	found := 0

	for b := range 256 {
		msg := []byte{byte(b)}

		crc := CRC(msg)
		if lo, hi := byte(crc), byte(crc>>8); lo != flagByte && lo != controlByte &&
			hi != flagByte && hi != controlByte {
			continue
		}

		found++

		if got := unframe(t, Frame(msg)); !bytes.Equal(got, msg) {
			t.Errorf("unframed % X, want % X", got, msg)
		}
	}

	if found == 0 {
		t.Fatal("no message of one byte has a CRC to escape")
	}
}

func TestHeartbeat(t *testing.T) {
	t.Parallel()

	// The ICD's example's time, 53467 s after 0000Z, and its 1 uplink.
	// Its CSA Requested bit and its basic and long reports, which
	// Heartbeat leaves 0, are cleared.
	example := time.Date(2026, 12, 7, 14, 51, 7, 0, time.UTC)
	icd := bytes.Clone(icdHeartbeat())
	icd[2] &^= 0x40
	icd[5], icd[6] = icd[5]&^0x07, 0

	tests := []struct {
		now      time.Time
		name     string
		want     []byte
		uplinks  int
		gpsValid bool
	}{
		{example, "the ICD's example", icd, 1, true},
		{example, "no GPS position", []byte{0x00, 0x01, 0x01, 0xDB, 0xD0, 0, 0}, 0, false},
		{
			example.In(time.FixedZone("CET", 3600)),
			"time zone",
			[]byte{0x00, 0x81, 0x01, 0xDB, 0xD0, 0, 0},
			0,
			true,
		},
		// 86399 s is 0x1517F: bit 16 goes into the second status byte.
		{
			time.Date(2026, 12, 7, 23, 59, 59, 0, time.UTC),
			"timestamp bit 16",
			[]byte{0x00, 0x01, 0x81, 0x7F, 0x51, 0, 0},
			0,
			false,
		},
		// 65535 s, 18:12:15, fits in 16 bits; a second later doesn't.
		{
			time.Date(2026, 12, 7, 18, 12, 15, 0, time.UTC),
			"last second without bit 16",
			[]byte{0x00, 0x01, 0x01, 0xFF, 0xFF, 0, 0},
			0,
			false,
		},
		{
			time.Date(2026, 12, 7, 18, 12, 16, 0, time.UTC),
			"first second with bit 16",
			[]byte{0x00, 0x01, 0x81, 0, 0, 0, 0},
			0,
			false,
		},
		{
			time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC),
			"midnight",
			[]byte{0x00, 0x01, 0x01, 0, 0, 0, 0},
			0,
			false,
		},
		// The ICD's counts' example, 4 uplinks: 0x22 with its 567 basic
		// and long reports, of which Heartbeat sends none.
		{example, "4 uplinks", []byte{0x00, 0x01, 0x01, 0xDB, 0xD0, 0x20, 0}, 4, false},
		{example, "31 uplinks", []byte{0x00, 0x01, 0x01, 0xDB, 0xD0, 0xF8, 0}, 31, false},
		{example, "more, held to 31", []byte{0x00, 0x01, 0x01, 0xDB, 0xD0, 0xF8, 0}, 40, false},
		{example, "below 0, as 0", []byte{0x00, 0x01, 0x01, 0xDB, 0xD0, 0, 0}, -1, false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := unframe(t, Heartbeat(tc.now, tc.gpsValid, tc.uplinks))
			if !bytes.Equal(got, tc.want) {
				t.Errorf("Heartbeat = % X, want % X", got, tc.want)
			}
		})
	}
}

func TestTrafficReportICDExample(t *testing.T) {
	t.Parallel()

	r := icdReport()

	if got := TrafficReport(&r); !bytes.Equal(got, Frame(icdTraffic())) {
		t.Errorf("TrafficReport = % X, want % X", got, Frame(icdTraffic()))
	}

	// The ownship report has the same layout, under its own ID.
	own := bytes.Clone(icdTraffic())
	own[0] = 10

	if got := OwnshipReport(&r); !bytes.Equal(got, Frame(own)) {
		t.Errorf("OwnshipReport = % X, want % X", got, Frame(own))
	}
}

func TestReportFields(t *testing.T) {
	t.Parallel()

	nan := math.NaN()

	tests := []struct {
		change func(*Report)
		name   string
		// want is the bytes of the message from at that differ from the
		// ICD's example.
		want []byte
		at   int
	}{
		{
			func(r *Report) { r.Lat, r.Lon = 0, 180 },
			"180° wraps to -180°",
			[]byte{0, 0, 0, 0x80, 0, 0},
			5,
		},
		{
			func(r *Report) { r.Lat, r.Lon = -90, -1e-9 },
			"south pole",
			[]byte{0xC0, 0, 0, 0, 0, 0},
			5,
		},
		{func(r *Report) { r.AltFt = nan }, "no altitude", []byte{0xFF, 0xF9}, 11},
		{func(r *Report) { r.AltFt = -1000 }, "lowest altitude", []byte{0x00, 0x09}, 11},
		{func(r *Report) { r.AltFt = -5000 }, "below the lowest", []byte{0x00, 0x09}, 11},
		{func(r *Report) { r.AltFt = 101350 }, "highest altitude", []byte{0xFF, 0xE9}, 11},
		{func(r *Report) { r.AltFt = 200000 }, "above the highest", []byte{0xFF, 0xE9}, 11},
		{func(r *Report) { r.AltFt = 5012 }, "altitude rounded", []byte{0x0F, 0x09}, 11},
		{func(r *Report) { r.AltFt = 5013 }, "altitude rounded up", []byte{0x0F, 0x19}, 11},
		{func(r *Report) { r.Airborne = false }, "on the ground", []byte{0x0F, 0x01}, 11},
		{
			func(r *Report) { r.TrackTrue = nan },
			"no track",
			[]byte{0x0F, 0x08, 0xA9, 0x07, 0xB0, 0x01, 0x00},
			11,
		},
		{
			func(r *Report) { r.TrackTrue = math.Inf(1) },
			"infinite track",
			[]byte{0x0F, 0x08, 0xA9, 0x07, 0xB0, 0x01, 0x00},
			11,
		},
		{func(r *Report) { r.IsHeading = true }, "true heading", []byte{0x0F, 0x0B}, 11},
		{func(r *Report) { r.Extrapolated = true }, "extrapolated", []byte{0x0F, 0x0D}, 11},
		{func(r *Report) { r.Lat, r.Lon = nan, math.Inf(-1) }, "no position", make([]byte, 6), 5},
		{func(r *Report) { r.TrackTrue = 359.5 }, "track wraps to 0", []byte{0x00}, 17},
		{func(r *Report) { r.TrackTrue = -90 }, "track normalised", []byte{0xC0}, 17},
		{func(r *Report) { r.NIC, r.NACp = 8, 8 }, "NIC and NACp", []byte{0x88}, 13},
		{func(r *Report) { r.GSKnots = nan }, "no speed", []byte{0xFF, 0xF0}, 14},
		{func(r *Report) { r.GSKnots = 5000 }, "speed capped", []byte{0xFF, 0xE0}, 14},
		{func(r *Report) { r.VSFpm = nan }, "no vertical speed", []byte{0x07, 0xB8, 0x00}, 14},
		{func(r *Report) { r.VSFpm = 6400 }, "steep climb", []byte{0x07, 0xB0, 0x64}, 14},
		{func(r *Report) { r.VSFpm = -64 }, "descent", []byte{0x07, 0xBF, 0xFF}, 14},
		{func(r *Report) { r.VSFpm = 50000 }, "climb capped", []byte{0x07, 0xB1, 0xFE}, 14},
		{func(r *Report) { r.VSFpm = -50000 }, "descent capped", []byte{0x07, 0xBE, 0x02}, 14},
		{func(r *Report) { r.Category = position.CategoryRotorcraft }, "rotorcraft", []byte{7}, 18},
		{func(r *Report) { r.Callsign = "d-ex,1!" }, "callsign cleaned", []byte("DEX1    "), 19},
		{func(r *Report) { r.Callsign = "LONGCALLSIGN" }, "callsign cut", []byte("LONGCALL"), 19},
		{func(r *Report) { r.Callsign = "MSFS 2024" }, "inner space", []byte("MSFS2024"), 19},
		{func(r *Report) { r.Callsign = " A B " }, "spaces", []byte("AB      "), 19},
		{func(r *Report) { r.Callsign = "" }, "no callsign", []byte("        "), 19},
		{
			func(r *Report) { r.ICAO = 0x1ABCDEF },
			"address cut to 24 bits",
			[]byte{0xAB, 0xCD, 0xEF},
			2,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			r := icdReport()
			tc.change(&r)

			got := unframe(t, TrafficReport(&r))
			if len(got) != reportLen {
				t.Fatalf("%d bytes, want %d", len(got), reportLen)
			}

			want := bytes.Clone(icdTraffic())
			copy(want[tc.at:], tc.want)

			if !bytes.Equal(got, want) {
				t.Errorf("TrafficReport = % X, want % X", got, want)
			}
		})
	}
}

func TestOwnshipGeoAltitude(t *testing.T) {
	t.Parallel()

	tests := []struct {
		want []byte
		ft   float64
	}{
		{[]byte{11, 0x01, 0x90, 0x00, 0x0A}, 2000},
		{[]byte{11, 0xFF, 0xEC, 0x00, 0x0A}, -100},
		{[]byte{11, 0x00, 0x01, 0x00, 0x0A}, 3},
		{[]byte{11, 0x7F, 0xFF, 0x00, 0x0A}, 1e9},
		{[]byte{11, 0x80, 0x00, 0x00, 0x0A}, -1e9},
	}

	for _, tc := range tests {
		if got := unframe(t, OwnshipGeoAltitude(tc.ft)); !bytes.Equal(got, tc.want) {
			t.Errorf("OwnshipGeoAltitude(%g) = % X, want % X", tc.ft, got, tc.want)
		}
	}

	// None, rather than 0 ft with a good figure of merit.
	for _, ft := range []float64{math.NaN(), math.Inf(1)} {
		if got := OwnshipGeoAltitude(ft); got != nil {
			t.Errorf("OwnshipGeoAltitude(%g) = % X, want none", ft, got)
		}
	}
}

func TestForeFlightID(t *testing.T) {
	t.Parallel()

	got := unframe(t, ForeFlightID("SkyDemonConnect", "SkyDemonConnect test"))

	want := make([]byte, 0, idLen)
	want = append(want, 0x65, 0, 1, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF)
	want = append(want, "SkyDemon"...)
	want = append(want, "SkyDemonConnect "...)
	// No capability: geometric altitudes are above the ellipsoid, not MSL.
	want = append(want, 0, 0, 0, 0)

	if !bytes.Equal(got, want) {
		t.Errorf("ForeFlightID = % X, want % X", got, want)
	}

	short := unframe(t, ForeFlightID("SDC", "SDC"))
	if !bytes.Equal(short[11:19], []byte("SDC\x00\x00\x00\x00\x00")) || len(short) != idLen {
		t.Errorf("ForeFlightID of short names = % X", short)
	}

	// Cut at a character, not in the middle of ö's two bytes.
	cut := unframe(t, ForeFlightID("SkyDemoö", "SDC"))
	if !bytes.Equal(cut[11:19], []byte("SkyDemo\x00")) {
		t.Errorf("ForeFlightID cut = % X", cut[11:19])
	}

	cut = unframe(t, ForeFlightID("SDC", "SkyDemonConnectö"))
	if !bytes.Equal(cut[19:35], []byte("SkyDemonConnect\x00")) {
		t.Errorf("ForeFlightID long name cut = % X", cut[19:35])
	}
}

func TestUplink(t *testing.T) {
	t.Parallel()

	// A payload with bytes to escape, as ground uplinks have them.
	payload := make([]byte, 432)
	for i := range payload {
		payload[i] = byte(i)
	}

	for _, tc := range []struct {
		ns  int
		tor []byte
	}{
		{0, []byte{0, 0, 0}},
		// 80 ns steps, least significant byte first.
		{80 * 0x123456, []byte{0x56, 0x34, 0x12}},
		{79, []byte{0, 0, 0}},
		// The end of a second, 12 499 999 steps.
		{999_999_999, []byte{0x1F, 0xBC, 0xBE}},
	} {
		now := time.Date(2026, 12, 12, 18, 50, 7, tc.ns, time.UTC)

		got := unframe(t, Uplink(payload, now))
		if len(got) != 436 || got[0] != 7 || !bytes.Equal(got[1:4], tc.tor) ||
			!bytes.Equal(got[4:], payload) {
			t.Errorf("Uplink at %d ns = % X…, want 07 % X and the payload", tc.ns, got[:4], tc.tor)
		}
	}
}
