package plugin

import (
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
)

// simAircraftFile is what the EFB app sends of a made-up aircraft, by its
// SimVars, which create-aircraft.test.js checks the app against, and
// aircraftGolden what SkyDemonConnect makes of loading points' names and
// says of an aircraft made, which it checks the app against too.
const (
	simAircraftFile = "jstest/testdata/sim-aircraft.json"
	aircraftGolden  = "jstest/testdata/aircraft.golden.json"
)

// keysOf are the keys of the JSON object b, and of the objects in its
// arrays, by their paths, e.g. "tanks.name".
func keysOf(t *testing.T, b []byte) []string {
	t.Helper()

	var v any

	err := json.Unmarshal(b, &v)
	if err != nil {
		t.Fatal(err)
	}

	var out []string

	var walk func(v any, prefix string)

	walk = func(v any, prefix string) {
		switch x := v.(type) {
		case map[string]any:
			for k, e := range x {
				p := prefix + k
				out = append(out, p)
				walk(e, p+".")
			}
		case []any:
			for _, e := range x {
				walk(e, prefix)
			}
		}
	}

	walk(v, "")
	slices.Sort(out)

	return slices.Compact(out)
}

// What the EFB app sends is what the route server takes, every field of
// it and no other: a field renamed on one side would make every tap fail.
func TestEFBSendsAircraftAsServerTakes(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile(simAircraftFile)
	if err != nil {
		t.Fatal(err)
	}

	var file struct {
		Sent json.RawMessage `json:"sent"`
	}

	err = json.Unmarshal(b, &file)
	if err != nil {
		t.Fatal(err)
	}

	s, err := aircraft.Parse(file.Sent)
	if err != nil {
		t.Fatalf("the EFB app's aircraft is refused: %v", err)
	}

	// Its names are the loading points' already, unchanged.
	again, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}

	if got, want := keysOf(t, again), keysOf(t, file.Sent); !slices.Equal(got, want) {
		t.Errorf("the route server takes %q, the EFB app sends %q", got, want)
	}

	var sent, parsed any

	err = json.Unmarshal(file.Sent, &sent)
	if err == nil {
		err = json.Unmarshal(again, &parsed)
	}

	if err != nil || !reflect.DeepEqual(sent, parsed) {
		t.Errorf("the EFB app's aircraft changed in the route server, %v:\n%s\n%s", err,
			file.Sent, again)
	}
}

// aircraftNames are the raw names of tanks and stations, and the loading
// points' names SkyDemonConnect makes of them.
type aircraftNames struct {
	Tanks        []string `json:"tanks"`
	Stations     []string `json:"stations"`
	WantTanks    []string `json:"wantTanks"`
	WantStations []string `json:"wantStations"`
}

// The loading points' names, and what the EFB app shows of an aircraft
// made: go test -update writes them anew, which create-aircraft.test.js
// then checks the EFB app's names, the ones its Load finds the stations
// by, and its page against.
func TestAircraftGolden(t *testing.T) {
	t.Parallel()

	cases := []aircraftNames{
		{
			Tanks: []string{"Left main tank", "Right main tank", ""},
			Stations: []string{
				"Pilot", "Pilot", "", "Left main tank", "  Rear \t seats \n", " Station 3",
				"Bench\u200b seat", "\u202eEvil\u202c", "\u00adSoft\ufeff", "Seat \u0085 9",
				"Emoji \U0001F6E9 seat", "Pilot 2", "x\x00y",
				"éééééééééééééééééééééééééééééééééééééééééééé",
				"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx yz",
				"\u00a0Wide\u3000space\u2028", "Tag\U000E0041ged",
			},
		},
		{Tanks: nil, Stations: []string{"Station 2", "", ""}},
		// More than 9 of the same long name: each with its number within
		// MaxPointName.
		{Tanks: nil, Stations: slices.Repeat([]string{strings.Repeat("x", 38)}, 12)},
	}

	for i := range cases {
		c := &cases[i]
		c.WantTanks, c.WantStations = aircraft.PointNames(c.Tanks, c.Stations)

		// The EFB app's names, made again in the route server, stay.
		tanks, stations := aircraft.PointNames(c.WantTanks, c.WantStations)
		if !slices.Equal(tanks, c.WantTanks) || !slices.Equal(stations, c.WantStations) {
			t.Errorf("made again: %q %q, not %q %q", tanks, stations, c.WantTanks, c.WantStations)
		}
	}

	result := aircraft.Result{
		File:           "Test Trainer 172 (D-EXXX).aircraft",
		Folder:         `Documents\SkyDemonConnect\Aircraft`,
		SkyDemonFolder: `Documents\SkyDemon\Aircraft`,
		FromSim:        []string{"registration D-EXXX", "ICAO type C172"},
		FromSimBrief:   []string{"PBN B2C2D2O2S1"},
		Defaults:       []string{"taxi fuel 2 gal, landing fuel 1 gal"},
		Handbook:       []string{"every lever arm"},
		Measured:       []string{"5,500 ft: 118 kt true, 31.0 L/h (8.2 gal/h), over 12 min"},
		SimBrief:       "no SimBrief user set up",
	}
	nonZero(t, reflect.ValueOf(result), "result")

	got, err := json.MarshalIndent(struct {
		Names  []aircraftNames `json:"names"`
		Result aircraft.Result `json:"result"`
	}{cases, result}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}

	if *update {
		err := os.WriteFile(aircraftGolden, append(asciiJSON(got), '\n'), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := os.ReadFile(aircraftGolden)
	if err != nil {
		t.Fatal(err)
	}

	// By value, not by text: Prettier may format the file otherwise.
	var gotJSON, wantJSON any

	err = json.Unmarshal(got, &gotJSON)
	if err == nil {
		err = json.Unmarshal(b, &wantJSON)
	}

	if err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(gotJSON, wantJSON) {
		t.Errorf("the aircraft's names or result changed, see go test ./internal/plugin "+
			"-update, then make format:\n%s", got)
	}
}

// asciiJSON is the JSON b with every character beyond ASCII escaped, so
// that the file shows the invisible ones, e.g. a right-to-left mark.
func asciiJSON(b []byte) []byte {
	var out strings.Builder

	for _, r := range string(b) {
		switch {
		case r < utf8.RuneSelf:
			out.WriteRune(r)
		case r > 0xFFFF:
			hi, lo := utf16.EncodeRune(r)
			fmt.Fprintf(&out, `\u%04x\u%04x`, hi, lo)
		default:
			fmt.Fprintf(&out, `\u%04x`, r)
		}
	}

	return []byte(out.String())
}

// spanRE finds a span of INVISIBLE_SPANS, e.g. [0x200b, 0x200f].
var spanRE = regexp.MustCompile(`\[0x([0-9a-f]+), 0x([0-9a-f]+)\]`)

// The EFB app names loading points as SkyDemonConnect does: it leaves out
// the same characters, those aircraft.Invisible tells, of every code
// point but surrogates, which it tells apart itself, and cuts them as
// long.
func TestEFBNamesAsServer(t *testing.T) {
	t.Parallel()

	text := script(t, efbScript)

	start := regexp.MustCompile(`const INVISIBLE_SPANS = \[([^;]*)\];`).FindStringSubmatch(text)
	if start == nil {
		t.Fatal("no INVISIBLE_SPANS")
	}

	found := spanRE.FindAllStringSubmatch(start[1], -1)
	spans := make([][2]rune, 0, len(found))

	for _, m := range found {
		first, err1 := strconv.ParseInt(m[1], 16, 32)
		last, err2 := strconv.ParseInt(m[2], 16, 32)

		if err1 != nil || err2 != nil {
			t.Fatal(m)
		}

		spans = append(spans, [2]rune{rune(first), rune(last)})
	}

	for r := rune(0); r <= unicode.MaxRune; r++ {
		if r >= 0xD800 && r <= 0xDFFF {
			continue
		}

		js := slices.ContainsFunc(spans, func(s [2]rune) bool { return r >= s[0] && r <= s[1] })
		if js != aircraft.Invisible(r) {
			t.Errorf("U+%04X: the EFB app leaves it out %v, SkyDemonConnect %v", r, js,
				aircraft.Invisible(r))
		}
	}

	if n := number(t, efbScript, "MAX_POINT_NAME"); n != aircraft.MaxPointName {
		t.Errorf("the EFB app cuts names to %d characters, SkyDemonConnect to %d", n,
			aircraft.MaxPointName)
	}
}
