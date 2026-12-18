package fisb

import (
	"bytes"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// icdTAF is the first information frame of the ICD's sample uplink of
// five TAFs, its header and data: 67 bytes of the text product, of
// 16:25, "TAF KSLE 260900Z…", ending "=", a line feed and the record
// separator.
const icdTAF = "2180067441905011a02d3305832db0e70c1a04d832d71cf1d60c38c30d8b52" +
	"04364cd806157c36c2008b3b1cb079c146370d30c205920b0ccb5204364cd8130d4cb5c3d79d"

// codes are the DLAC codes packed in b, as many as it holds whole.
func codes(b []byte) []byte {
	out := make([]byte, 0, len(b)*byteBits/dlacBits)

	for i := 0; i+dlacBits <= len(b)*byteBits; i += dlacBits {
		var c byte

		for k := i; k < i+dlacBits; k++ {
			c = c<<1 | b[k/byteBits]>>(byteBits-1-k%byteBits)&1
		}

		out = append(out, c)
	}

	return out
}

// dlacText is the text of DLAC codes up to the record separator, which
// it reports whether it found, as a decoder reads them.
func dlacText(cs []byte) (string, bool) {
	const alphabet = "\x03ABCDEFGHIJKLMNOPQRSTUVWXYZ\x1A\t\x1E\n| !\"#$%&'()*+,-./0123456789:;<=>?"

	var b strings.Builder

	for _, c := range cs {
		if c == dlacRS {
			return b.String(), true
		}

		b.WriteByte(alphabet[c])
	}

	return b.String(), false
}

func TestDLAC(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		text string
		want []byte
	}{
		// A, 1, and the record separator, 29: 000001 011101, filled.
		{"A", []byte{0x05, 0xD0}},
		// Lower case as upper case.
		{"a", []byte{0x05, 0xD0}},
		// Just the record separator.
		{"", []byte{0x74}},
		// Z 26, the space 32, ? 63, = 61, then RS: four codes in three
		// bytes, then one more.
		{"Z ?=", []byte{0x6A, 0x0F, 0xFD, 0x74}},
		// The line feed 30, | 31, @, which DLAC hasn't, as a space.
		{"\n|@", []byte{0x79, 0xF8, 0x1D}},
	} {
		if got := dlac(tc.text); !bytes.Equal(got, tc.want) {
			t.Errorf("dlac(%q) = % X, want % X", tc.text, got, tc.want)
		}
	}

	text := "METAR EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018\n"
	if got, ok := dlacText(codes(dlac(text))); !ok || got != text {
		t.Errorf("dlac(%q) reads %q, separator %t", text, got, ok)
	}
}

// The ICD's sample TAF: its frame's and APDU's headers are as ours, its
// text, up to its first tab, which we never send, is as we encode it, and
// it ends in a line feed, as our records do, after "=", which they leave
// out, see METAR.Record.
func TestICDSampleTAF(t *testing.T) {
	t.Parallel()

	frame, err := hex.DecodeString(icdTAF)
	if err != nil {
		t.Fatal(err)
	}

	data := frame[frameHeaderLen:]
	if got := infoFrame(data); !bytes.Equal(got, frame) {
		t.Fatalf("InfoFrame of the sample's data: % X, want % X", got[:2], frame[:2])
	}

	head := apdu(productText, 16, 25, nil)
	if !bytes.Equal(head, data[:len(head)]) {
		t.Fatalf("apdu(413, 16:25) = % X, the sample's % X", head, data[:len(head)])
	}

	sample, ok := dlacText(codes(data[len(head):]))
	if !ok {
		t.Fatal("no record separator in the sample")
	}

	before, _, _ := strings.Cut(sample, "\t")
	if !strings.HasPrefix(before, "TAF KSLE 260900Z") || !strings.HasSuffix(sample, "=\n") {
		t.Fatalf("sample text %q", sample)
	}

	ours := codes(dlac(before))
	want := codes(data[len(head):])[:len(before)]

	if !bytes.Equal(ours[:len(before)], want) {
		t.Errorf("dlac(%q) differs from the sample", before)
	}
}

func TestAPDU(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		hour, minute int
		want         []byte
	}{
		// The ICD's sample, 16:25.
		{16, 25, []byte{0x06, 0x74, 0x41, 0x90}},
		{0, 0, []byte{0x06, 0x74, 0x00, 0x00}},
		// 23 is 10111, 59 111011.
		{23, 59, []byte{0x06, 0x74, 0x5F, 0xB0}},
	} {
		got := apdu(productText, tc.hour, tc.minute, []byte{0xAA})
		if want := slices.Concat(tc.want, []byte{0xAA}); !bytes.Equal(got, want) {
			t.Errorf("apdu(413, %d:%02d) = % X, want % X", tc.hour, tc.minute, got, want)
		}
	}
}

func TestInfoFrame(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		n    int
		want []byte
	}{
		{1, []byte{0x00, 0x80}},
		{2, []byte{0x01, 0x00}},
		{67, []byte{0x21, 0x80}},
		{maxFrameData, []byte{0xD3, 0x00}},
	} {
		data := bytes.Repeat([]byte{0x55}, tc.n)

		got := infoFrame(data)
		if !bytes.Equal(got[:frameHeaderLen], tc.want) || !bytes.Equal(got[frameHeaderLen:], data) {
			t.Errorf("InfoFrame of %d bytes = % X…, want % X…", tc.n, got[:frameHeaderLen], tc.want)
		}
	}
}

// readHeader is the position of a UAT-specific header, as a receiver
// reads it, its last two bytes, and whether it says positioned.
func readHeader(b []byte) (float64, float64, [2]byte, bool) {
	la := uint32(b[0])<<15 | uint32(b[1])<<7 | uint32(b[2])>>1
	lo := uint32(b[2]&1)<<23 | uint32(b[3])<<15 | uint32(b[4])<<7 | uint32(b[5])>>1
	unit := position.FullCircle / (1 << lonBits)
	lat, lon := float64(la)*unit, float64(lo)*unit

	if lat > 90 {
		lat -= 180
	}

	if lon > 180 {
		lon -= position.FullCircle
	}

	return lat, lon, [2]byte{b[6], b[7]}, b[5]&1 == 1
}

func TestHeader(t *testing.T) {
	t.Parallel()

	// To the nearest unit, of 360/2^24 degrees: 1000.6 is 1001, -1000.4
	// -1000, in two's complement.
	unit := position.FullCircle / (1 << lonBits)
	h := Header(GroundStation{Lat: 1000.6 * unit, Lon: -1000.4 * unit, Slot: 1})
	la := uint32(h[0])<<15 | uint32(h[1])<<7 | uint32(h[2])>>1
	lo := uint32(h[2]&1)<<23 | uint32(h[3])<<15 | uint32(h[4])<<7 | uint32(h[5])>>1

	if la != 1001 || lo != 1<<lonBits-1000 {
		t.Errorf("units %d, %d, want 1001, %d", la, lo, 1<<lonBits-1000)
	}

	for _, p := range [][2]float64{
		{51.1328, 13.7672},
		{44.90708, -122.99488},
		{-33.9461, 151.1772},
		{-0.5, -0.5},
		{0, 0},
		{89.99, 179.99},
	} {
		h := Header(GroundStation{Lat: p[0], Lon: p[1], Slot: 1})

		lat, lon, flags, positioned := readHeader(h[:])
		if math.Abs(lat-p[0]) > 3e-5 || math.Abs(lon-p[1]) > 3e-5 {
			t.Errorf("Header(%v) reads %.5f, %.5f", p, lat, lon)
		}

		// UTC coupled, application data valid, slot 1; no TIS-B site.
		if !positioned || flags != [2]byte{0xA1, 0x00} {
			t.Errorf("Header(%v): positioned %t, % X", p, positioned, flags)
		}
	}

	// Each station's slot, in the slot ID's 5 bits, the position as it
	// was.
	for _, tc := range []struct {
		slot int
		want byte
	}{{2, 0xA2}, {17, 0xB1}, {MaxSlot, 0xBF}} {
		h := Header(GroundStation{Lat: 48.4254, Lon: 10.9317, Slot: tc.slot})

		lat, lon, flags, _ := readHeader(h[:])
		if flags != [2]byte{tc.want, 0x00} || math.Abs(lat-48.4254) > 3e-5 ||
			math.Abs(lon-10.9317) > 3e-5 {
			t.Errorf("slot %d: % X at %.5f, %.5f", tc.slot, flags, lat, lon)
		}
	}
}

// A METAR is placed at a position on the globe only, not at 0°/0°.
func TestPlace(t *testing.T) {
	t.Parallel()

	metar, err := NewMETAR("EDMA", "EDMA 121850Z 24010KT CAVOK 08/02 Q1018")
	if err != nil {
		t.Fatal(err)
	}

	for _, p := range [][2]float64{
		{91, 10},
		{-90.5, 10},
		{48, 180.1},
		{48, -181},
		{0, 0},
		{0.00005, -0.00005},
		{math.NaN(), 10},
		{48, math.Inf(1)},
	} {
		err := metar.Place(p[0], p[1])
		if !errors.Is(err, errInvalid) || metar.Placed || metar.Lat != 0 || metar.Lon != 0 {
			t.Errorf("placed at %v: %v, %+v", p, err, metar)
		}
	}

	err = metar.Place(48.4254, 10.9317)
	if err != nil || !metar.Placed || metar.Lat != 48.4254 || metar.Lon != 10.9317 {
		t.Errorf("placed at 48.4254, 10.9317: %v, %+v", err, metar)
	}

	if want := "EDMA: 91, 10 is no position"; metar.Place(91, 10).Error() != want {
		t.Errorf("why not %q", want)
	}
}

// frameSizes are the lengths of the information frames in a payload's
// application data, as a receiver reads them, up to one of length 0.
func frameSizes(t *testing.T, p []byte) []int {
	t.Helper()

	var out []int

	app := p[headerLen:]
	for pos := 0; pos+frameHeaderLen <= len(app); {
		n := int(app[pos])<<1 | int(app[pos+1])>>(byteBits-1)
		if n == 0 {
			break
		}

		if pos+frameHeaderLen+n > len(app) {
			t.Fatalf("frame at %d of %d bytes overruns", pos, n)
		}

		out = append(out, n)
		pos += frameHeaderLen + n
	}

	return out
}

func TestPayloads(t *testing.T) {
	t.Parallel()

	frame := func(n int) []byte { return infoFrame(bytes.Repeat([]byte{0x11}, n)) }
	// Two that fill a payload's application data exactly, 424 bytes,
	// share it.
	frames := [][]byte{
		frame(200),
		frame(200),
		frame(100),
		frame(maxFrameData),
		frame(210),
		frame(210),
		frame(1),
	}

	station := GroundStation{Lat: 51, Lon: 13, Slot: 4}

	got := payloads(station, frames)
	if len(got) != 5 {
		t.Fatalf("%d payloads, want 5", len(got))
	}

	header := Header(station)

	for i, want := range [][]int{{200, 200}, {100}, {maxFrameData}, {210, 210}, {1}} {
		p := got[i]
		if len(p) != PayloadLen || !bytes.Equal(p[:headerLen], header[:]) {
			t.Fatalf("payload %d: %d bytes, header % X", i, len(p), p[:headerLen])
		}

		if sizes := frameSizes(t, p); !equalInts(sizes, want) {
			t.Errorf("payload %d: frames %v, want %v", i, sizes, want)
		}
	}

	if payloads(station, nil) != nil {
		t.Error("payloads of no frames")
	}
}

func equalInts(a, b []int) bool {
	if len(a) != len(b) {
		return false
	}

	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}

	return true
}

func TestNewMETAR(t *testing.T) {
	t.Parallel()

	const eddp = "EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018"

	for _, tc := range []struct {
		station, text string
		want          METAR
		why           string
	}{
		{"EDDP", eddp, METAR{Station: "EDDP", Kind: "METAR", Text: eddp}, ""},
		{"EDDP", "METAR " + eddp + "=", METAR{Station: "EDDP", Kind: "METAR", Text: eddp}, ""},
		{"EDDP", eddp + " ==", METAR{Station: "EDDP", Kind: "METAR", Text: eddp}, ""},
		{"EDDP", " speci  " + strings.ToLower(eddp) + " = ", METAR{Station: "EDDP", Kind: "SPECI", Text: eddp}, ""},
		{"K2W6", "K2W6 121853Z AUTO 00000KT", METAR{Station: "K2W6", Kind: "METAR", Text: "K2W6 121853Z AUTO 00000KT"}, ""},
		// What DLAC hasn't goes as a space, never two.
		{
			"EDDP", "EDDP 121850Z @ 24010KT_9999 {FEW040}  08/02 Q1018~",
			METAR{Station: "EDDP", Kind: "METAR", Text: "EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018"},
			"",
		},
		{"EDDP", "EDDP_121850Z", METAR{Station: "EDDP", Kind: "METAR", Text: "EDDP 121850Z"}, ""},
		{"EDD", eddp, METAR{}, `"EDD" is no station`},
		{"1234", "1234 121850Z", METAR{}, "no station"},
		{"eddp", eddp, METAR{}, "no station"},
		{"EDDC", eddp, METAR{}, "EDDC: the report doesn't start with its station"},
		{"EDDP", "METAR", METAR{}, "doesn't start with its station"},
		{"EDDP", "", METAR{}, "doesn't start with its station"},
		{"EDDP", eddp + "\n", METAR{}, "not printable ASCII"},
		{"EDDP", eddp + " Ö", METAR{}, "not printable ASCII"},
		{"EDDP", "EDDP " + strings.Repeat("X", MaxText-4), METAR{}, "longer than 400"},
	} {
		got, err := NewMETAR(tc.station, tc.text)

		switch {
		case tc.why == "" && err != nil:
			t.Errorf("NewMETAR(%q, %q): %v", tc.station, tc.text, err)
		case tc.why != "" && (!errors.Is(err, errInvalid) || !strings.Contains(err.Error(), tc.why)):
			t.Errorf("NewMETAR(%q, %q): %v, want %q", tc.station, tc.text, err, tc.why)
		case got != tc.want:
			t.Errorf("NewMETAR(%q, %q) = %+v, want %+v", tc.station, tc.text, got, tc.want)
		}
	}

	_, err := NewMETAR("EDDP", "EDDP "+strings.Repeat("X", MaxText-5))
	if err != nil {
		t.Errorf("%d characters: %v", MaxText, err)
	}
}

// texts are the text records in a payload, with each APDU's product, hour
// and minute, as a receiver reads them.
func texts(t *testing.T, p []byte) []string {
	t.Helper()

	sizes := frameSizes(t, p)
	out := make([]string, 0, len(sizes))
	pos := headerLen + frameHeaderLen

	for _, n := range sizes {
		data := p[pos : pos+n]
		product := int(data[0]&0x1F)<<6 | int(data[1])>>2
		hour := int(data[2]&0x7C) >> 2
		minute := int(data[2]&0x03)<<4 | int(data[3])>>4

		text, ok := dlacText(codes(data[4:]))
		if !ok {
			t.Errorf("no record separator in %q", text)
		}

		out = append(out, fmt.Sprintf("%02d:%02d %d %s", hour, minute, product, text))
		pos += n + frameHeaderLen
	}

	return out
}

func TestUplinks(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 12, 19, 7, 30, 0, time.FixedZone("CET", 3600))

	metars := make([]METAR, 0, 3)

	for _, report := range [][2]string{
		{"EDDP", "EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018"},
		// Without a time group: now's.
		{"EDAQ", "EDAQ 24008KT CAVOK 07/01 Q1019"},
		{"EDDC", "SPECI EDDC 121853Z 25012G25KT 4000 RA BKN012 07/05 Q1017"},
	} {
		met, err := NewMETAR(report[0], report[1])
		if err != nil {
			t.Fatal(err)
		}

		metars = append(metars, met)
	}

	station := GroundStation{Lat: 51.4, Lon: 12.2, Slot: 1}

	got := Uplinks(metars, station, now)
	if len(got) != 1 {
		t.Fatalf("%d payloads, want 1", len(got))
	}

	// A second word that is no time group, also a short one, one of six or
	// eight characters, or one out of range, is none: now's.
	for _, report := range []string{
		"EDDP 122450Z", "EDDP 121860Z", "EDDP 12185AZ", "EDDP 121850", "EDDP 21850Z",
		"EDDP 1218500Z", "EDDP 121850Z0", "EDAQ NIL",
		"EDAQ AUTO 24008KT CAVOK 07/01 Q1019", "EDAQ",
	} {
		met, err := NewMETAR(strings.Fields(report)[0], report)
		if err != nil {
			t.Fatal(err)
		}

		if h, m := met.observed(now); h != 18 || m != 7 {
			t.Errorf("%q observed %02d:%02d, want now's 18:07", report, h, m)
		}
	}

	want := []string{
		"18:50 413 METAR EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018\n",
		"18:07 413 METAR EDAQ 24008KT CAVOK 07/01 Q1019\n",
		"18:53 413 SPECI EDDC 121853Z 25012G25KT 4000 RA BKN012 07/05 Q1017\n",
	}

	if txt := texts(t, got[0]); strings.Join(txt, "|") != strings.Join(want, "|") {
		t.Errorf("records %q, want %q", txt, want)
	}

	// Many go into as many payloads as they need, each METAR whole.
	many := make([]METAR, 0, 20)
	for range 20 {
		many = append(many, metars[0])
	}

	got = Uplinks(many, station, now)

	n := 0
	for _, p := range got {
		n += len(texts(t, p))
	}

	if n != len(many) || len(got) < 2 {
		t.Errorf("%d records in %d payloads", n, len(got))
	}

	if Uplinks(nil, station, now) != nil {
		t.Error("payloads of no METARs")
	}
}
