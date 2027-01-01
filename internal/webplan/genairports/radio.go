package main

import (
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"math"
	"math/cmplx"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// unitM, unitFt and unitFL are openAIP's units of an airspace's limits.
	unitM  = 0
	unitFt = 1
	unitFL = 6
	// fisDecimals are those of a sector's corners, to 100 m, and fisAcrossM how
	// far one may be from its outline to go without it: the FIS of the next one
	// answers, too.
	fisDecimals = 3
	fisAcrossM  = 200
	// fieldWithinM is how far openAIP may have an airfield from where OurAirports
	// has the one of its code.
	fieldWithinM = 5 * position.MetersPerNM
)

// frequency is one of an airfield's or an airspace's as openAIP has it.
type frequency struct {
	// Value is in MHz, see frequenciesOf.
	Value   string `json:"-"`
	Type    int    `json:"type"`
	Name    string `json:"name"`
	Primary bool   `json:"primary"`
	Public  bool   `json:"publicUse"`
}

// frequenciesOf are those of a list, each also of a number, without what isn't
// any, as some airspaces have only an ID: no other is worth less for it.
func frequenciesOf(list []jsontext.Value) []frequency {
	out := make([]frequency, 0, len(list))

	for _, raw := range list {
		var (
			one   frequency
			value struct {
				Value jsontext.Value `json:"value"`
			}
		)

		if json.Unmarshal(raw, &one) != nil || json.Unmarshal(raw, &value) != nil {
			continue
		}

		one.Value = strings.Trim(string(value.Value), `"`)
		out = append(out, one)
	}

	return out
}

// openAIP's types of an airfield's frequencies that its file has, each by its
// letter there, see webplan's radio.go.
const (
	letterGround  = "G"
	letterATIS    = "A"
	letterWeather = "W"
)

// otherLetter is the letter of a frequency of the type that nobody calls an
// airfield on first, "" for another.
func otherLetter(typ int) string {
	switch typ {
	case 9: //nolint:mnd // its number
		return letterGround
	case 15: //nolint:mnd // its number
		return letterATIS
	case 19, 23, 24: //nolint:mnd // AWOS, ASOS and AWIS
		return letterWeather
	}

	return ""
}

// station is a type of the one frequency that an airfield is called on.
type station struct {
	Type   int
	Letter string
}

// stations are those, the one before the others: a tower, its AFIS or its
// information, its radio, and what aircraft tell each other on.
func stations() []station {
	return []station{
		{14, "T"}, {22, "I"}, {10, "I"}, {16, "R"}, {4, "C"}, {12, "U"}, {11, "M"}, {7, "I"},
	}
}

// vhf matches a frequency in MHz of about the airband that civil aircraft talk
// on.
var vhf = regexp.MustCompile(`^1(?:1[89]|2\d|3[0-6])\.\d{1,3}$`)

// isVHF reports whether an aircraft's radio has it: a channel of 25 kHz, or the
// name of one of 8.33 kHz, e.g. 124.005, of which none ends in 20, 45, 70 or 95.
func (f *frequency) isVHF() bool {
	const step, block, noChannel = 5, 25, 20

	if !vhf.MatchString(f.Value) {
		return false
	}

	mhz := f.mhz()
	kHz, _ := strconv.Atoi(mhz[len(mhz)-3:])

	return kHz%step == 0 && kHz%block != noChannel
}

// mhz is its frequency with three decimals.
func (f *frequency) mhz() string {
	whole, rest, _ := strings.Cut(f.Value, ".")

	return whole + "." + (rest + "000")[:3]
}

// radioOf is an airfield's frequencies as the file has them, each behind its
// letter, e.g. "A126.130 G118.605 T119.055": of several of a type two at most,
// but one to call it on. "" for none.
func radioOf(all []frequency) string {
	heard := othersOf(all, letterATIS)
	if len(heard) == 0 {
		heard = othersOf(all, letterWeather)
	}

	out := slices.Concat(heard, othersOf(all, letterGround))
	if call := callOf(all); call != "" {
		out = append(out, call)
	}

	return strings.Join(out, " ")
}

// othersOf are an airfield's first frequencies of an otherLetter, each behind it.
func othersOf(all []frequency, letter string) []string {
	const most = 2

	var out []string

	for i := range all {
		one := &all[i]
		if text := letter + one.mhz(); one.Public && one.isVHF() &&
			otherLetter(one.Type) == letter && !slices.Contains(out, text) {
			out = append(out, text)
		}
	}

	return out[:min(len(out), most)]
}

// callOf is the frequency an airfield is called on, behind its letter: that which
// openAIP has as its first, else the first by stations.
func callOf(all []frequency) string {
	for _, primary := range []bool{true, false} {
		for _, kind := range stations() {
			i := slices.IndexFunc(all, func(f frequency) bool {
				return f.Type == kind.Type && f.Public && f.isVHF() && (f.Primary || !primary)
			})
			if i >= 0 {
				return kind.Letter + all[i].mhz()
			}
		}
	}

	return ""
}

// withRadio gives the airfields the frequencies of openAIP's of the same code
// there, as a local one may be of others elsewhere, too, and returns how many got
// some.
func withRadio(fields []place, airports []openaipItem) int {
	byCode := map[string][]*openaipItem{}

	for i := range airports {
		one := &airports[i]
		if code := one.code(); code != "" && len(one.Frequencies) > 0 {
			byCode[code] = append(byCode[code], one)
		}
	}

	n := 0

	for i := range fields {
		one := &fields[i]
		nearest := float64(fieldWithinM)

		for _, from := range byCode[one.code] {
			lat, lon, ok := from.at()
			if !ok {
				continue
			}

			radio := radioOf(frequenciesOf(from.Frequencies))
			if away := position.DistanceM(
				lat,
				lon,
				one.lat,
				one.lon,
			); away <= nearest &&
				radio != "" {
				nearest, one.radio = away, radio
			}
		}

		if one.radio != "" {
			n++
		}
	}

	return n
}

// limit is an airspace's lower or upper one.
type limit struct {
	Value float64 `json:"value"`
	Unit  int     `json:"unit"`
}

// ft is it in feet, not ok where it is missing or in another unit. One above the
// ground counts as one above the sea, as in the app: nearly all of the FIS are
// the ground itself.
func (l *limit) ft() (int, bool) {
	const perFL, perM = 100, 1 / 0.3048

	if l == nil {
		return 0, false
	}

	switch l.Unit {
	case unitFt:
		return int(math.Round(l.Value)), true
	case unitFL:
		return int(math.Round(l.Value * perFL)), true
	case unitM:
		return int(math.Round(l.Value * perM)), true
	}

	return 0, false
}

// sector is an airspace of a flight information service.
type sector struct {
	Name        string           `json:"name"`
	Frequencies []jsontext.Value `json:"frequencies"`
	Lower       *limit           `json:"lowerLimit"`
	Upper       *limit           `json:"upperLimit"`
	Geometry    struct {
		Type string `json:"type"`
		// Of are the rings of a Polygon, its outline and its holes, or those of
		// each of a MultiPolygon.
		Of jsontext.Value `json:"coordinates"`
	} `json:"geometry"`
}

// sectorsOf are the lines of the sectors of the FIS in folder, in the order of
// their names, and how many were left out, as they have no frequency or no area.
func sectorsOf(folder string) ([]string, int, error) {
	all, left, err := itemsOf[sector](filepath.Join(folder, "fis.json"))
	if err != nil {
		return nil, 0, err
	}

	var out []string

	for i := range all {
		if line, ok := all[i].line(); ok {
			out = append(out, line)
		}
	}

	slices.Sort(out)

	return out, left + len(all) - len(out), nil
}

// line is s as the file has it, see webplan's sectorHead. It is not ok without
// what the page needs, which refuses a file with half a sector.
func (s *sector) line() (string, bool) {
	name, mhz := s.call()
	lower, hasLower := s.Lower.ft()
	upper, hasUpper := s.Upper.ft()
	rings := s.rings()

	return strings.Join([]string{
		"S", name, mhz, strconv.Itoa(lower), strconv.Itoa(upper), strings.Join(rings, ";"),
	}, "\t"), name != "" && mhz != "" && hasLower && hasUpper && len(rings) > 0
}

// rings are the outlines and the holes of s as the file has them, nil for none
// and where a corner is none.
func (s *sector) rings() []string {
	var (
		one [][][]float64
		all [][][][]float64
		err error
	)

	if s.Geometry.Type == "MultiPolygon" {
		err = json.Unmarshal(s.Geometry.Of, &all)
	} else {
		err = json.Unmarshal(s.Geometry.Of, &one)
		all = append(all, one)
	}

	if err != nil {
		return nil
	}

	var out []string

	for _, polygon := range all {
		for i, raw := range polygon {
			corners, ok := cornersOf(raw)
			if !ok {
				return nil
			}

			ring := thinned(corners)
			if len(ring) >= position.MinRing {
				out = append(out, ringText(ring))
			} else if i == 0 {
				// Its holes are in nothing.
				break
			}
		}
	}

	return out
}

// cornersOf are those of a ring, which may have an altitude, too: not ok where
// one is nowhere.
func cornersOf(raw [][]float64) ([][2]float64, bool) {
	const axes = 2

	out := make([][2]float64, len(raw))

	for i, corner := range raw {
		if len(corner) < axes || !position.ValidLatLon(corner[1], corner[0]) {
			return nil, false
		}

		out[i] = [2]float64(corner[:axes])
	}

	return out, true
}

// ringText is a ring as the file has it, each corner its latitude and its
// longitude.
func ringText(ring [][2]float64) string {
	degrees := func(v float64) string { return strconv.FormatFloat(v, 'f', fisDecimals, 64) }

	texts := make([]string, len(ring))
	for i, corner := range ring {
		texts[i] = degrees(corner[1]) + " " + degrees(corner[0])
	}

	return strings.Join(texts, ",")
}

// call is who answers in s, and the frequency: the first one's, else all with a
// space between them, where none is, and what their names have in common, e.g.
// "Padova Information" of its north-west and its south-east.
func (s *sector) call() (string, string) {
	var name, mhz string

	frequencies := frequenciesOf(s.Frequencies)
	for i := range frequencies {
		one := &frequencies[i]

		switch {
		case !one.isVHF():
		case one.Primary:
			return titled(cmp.Or(one.Name, s.Name)), one.mhz()
		case mhz == "":
			name, mhz = one.Name, one.mhz()
		default:
			name, mhz = inCommon(name, one.Name), mhz+" "+one.mhz()
		}
	}

	return titled(cmp.Or(name, s.Name)), mhz
}

// inCommon are the words that two names begin with.
func inCommon(a, b string) string {
	first, second := strings.Fields(a), strings.Fields(b)
	n := 0

	for n < min(len(first), len(second)) && first[n] == second[n] {
		n++
	}

	return strings.Join(first[:n], " ")
}

// word matches a word of a name that isn't short, as e.g. "FIS" is.
var word = regexp.MustCompile(`\pL{4,}`)

// titled is a station's name as one says it, e.g. "Langen Information".
func titled(name string) string {
	return word.ReplaceAllStringFunc(prose.OneLineAll(name), func(one string) string {
		first, size := utf8.DecodeRuneInString(one)

		return string(unicode.ToUpper(first)) + strings.ToLower(one[size:])
	})
}

// thinned is a ring without the corners that are hardly off the line between
// those kept, and without its last, which repeats the first.
func thinned(ring [][2]float64) [][2]float64 {
	if len(ring) < position.MinRing {
		return nil
	}

	if ring[0] != ring[len(ring)-1] {
		ring = append(ring, ring[0])
	}

	kept := make([]bool, len(ring))
	// Both ends are one corner: the farthest from it parts the ring.
	kept[0] = true
	keepBetween(ring, kept, 0, len(ring)-1)

	out := make([][2]float64, 0, len(ring))

	for i, at := range ring {
		if kept[i] {
			out = append(out, at)
		}
	}

	return out
}

// keepBetween keeps the corner farthest from the line between two kept, where it
// is too far to go without, and then those between it and each of them.
func keepBetween(ring [][2]float64, kept []bool, from, until int) {
	far, most := -1, float64(fisAcrossM)

	for i := from + 1; i < until; i++ {
		if m := offLineM(ring[i], ring[from], ring[until]); m > most {
			far, most = i, m
		}
	}

	if far < 0 {
		return
	}

	kept[far] = true
	keepBetween(ring, kept, from, far)
	keepBetween(ring, kept, far, until)
}

// offLineM is about how far a corner is from the line between two others.
func offLineM(corner, from, until [2]float64) float64 {
	const nmPerDeg = 60

	// On a plane around the corner, east and north of it, in degrees of latitude.
	shrink := math.Cos(corner[1] / position.DegPerRad)
	flat := func(p [2]float64) complex128 {
		return complex(position.Norm180(p[0]-corner[0])*shrink, p[1]-corner[1])
	}

	start, line := flat(from), flat(until)-flat(from)
	along := 0.0

	if long := cmplx.Abs(line); long > 0 {
		along = min(max(-real(start*cmplx.Conj(line))/(long*long), 0), 1)
	}

	return cmplx.Abs(start+complex(along, 0)*line) * nmPerDeg * position.MetersPerNM
}
