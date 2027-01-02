package aircraft

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
	"strings"
)

// Measured is the cruise the EFB app measured in a flight of the aircraft
// of Title, the sim's, a Level each, as it hands it over after the
// landing, and as it is kept: its JSON is both. See ParseMeasured.
type Measured struct {
	Title  string  `json:"title"`
	Levels []Level `json:"levels"`
}

// Level is a stretch of steady cruise measured in the sim at AltFt, the
// altitude indicated: Kt the true airspeed, GPH the fuel burnt, by what the
// tanks lost, in US gallons an hour, and Minutes how long the stretch was.
type Level struct {
	AltFt   float64 `json:"altFt"`
	Kt      float64 `json:"kt"`
	GPH     float64 `json:"gph"`
	Minutes float64 `json:"minutes"`
}

const (
	// MaxLevels is how many levels are kept of an aircraft, and how many a
	// request may have, as the EFB app has at most, which
	// contract_internal_test.go checks.
	MaxLevels = 8
	// LevelApartFt is how close a level is to one measured later at most to
	// be the same, as the EFB app has it.
	LevelApartFt = 250
	// maxKept is how many aircraft levels are kept of, those flown last.
	maxKept = 50
	// maxGPH is above any aircraft's fuel burn.
	maxGPH = 2e4
	// maxMinutes is above any flight's.
	maxMinutes = 48 * 60
	// speedStep and burnStep are what a speed and a burn are rounded to.
	speedStep = 0.1
	burnStep  = 0.01
)

// MaxMeasured bounds the file of the levels kept, in bytes: far more than
// maxKept aircraft of MaxLevels levels.
const MaxMeasured = 128 << 10

// CleanTitle is title, the sim's of an aircraft, as levels are kept by it.
func CleanTitle(title string) string { return cleanText(title, maxName) }

// ParseMeasured reads a Measured of body, JSON with no other fields, which
// is read up to MaxRequest bytes, and checks it: a title, cleaned as a
// Sim's, and 1 to MaxLevels levels, every number above 0, or the altitude
// 0, and within the bounds above. The error is ErrInvalid with why.
func ParseMeasured(body []byte) (*Measured, error) {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()

	var measured Measured

	err := dec.Decode(&measured)
	if err != nil {
		return nil, invalid("the request isn't the EFB app's: %v", err)
	}

	_, rest := dec.Token()
	if !errors.Is(rest, io.EOF) {
		return nil, invalid("the request isn't the EFB app's: more after it")
	}

	measured.Title = CleanTitle(measured.Title)

	switch {
	case measured.Title == "":
		return nil, invalid("the sim gives no title of the aircraft")
	case len(measured.Levels) == 0:
		return nil, invalid("no cruise measured")
	case len(measured.Levels) > MaxLevels:
		return nil, invalid("more than %d levels measured", MaxLevels)
	}

	for i := range measured.Levels {
		l := &measured.Levels[i]
		if !l.valid() {
			return nil, invalid("a cruise measured is out of range")
		}

		l.AltFt = math.Round(l.AltFt/levelStepFt) * levelStepFt
		l.Kt = roundTo(l.Kt, speedStep)
		l.GPH = roundTo(l.GPH, burnStep)
		l.Minutes = math.Round(l.Minutes)
	}

	return &measured, nil
}

// Text says l, as the EFB app and the log show it, e.g. "5,500 ft: 118 kt
// true, 31.0 L/h (8.2 gal/h), over 12 min".
func (l *Level) Text() string {
	return fmt.Sprintf("%s: %s true, %.1f L/h (%.1f gal/h), over %.0f min",
		ft(int(l.AltFt)), kt(l.Kt), l.GPH*litresPerGal, l.GPH, l.Minutes)
}

// valid reports whether l's numbers can be a cruise's.
func (l *Level) valid() bool {
	return within(l.AltFt, maxAltFt) &&
		within(l.Kt, maxKt) && l.Kt >= 1 &&
		within(l.GPH, maxGPH) && l.GPH >= burnStep &&
		within(l.Minutes, maxMinutes) && l.Minutes >= 1
}

// roundTo is v rounded to a multiple of step, a part of 1.
func roundTo(v, step float64) float64 { return math.Round(v/step) / math.Round(1/step) }

// Text says m's levels, in the order it has them.
func (m *Measured) Text() string {
	texts := make([]string, 0, len(m.Levels))
	for i := range m.Levels {
		texts = append(texts, m.Levels[i].Text())
	}

	return strings.Join(texts, "; ")
}

// KeepMeasured is kept, the levels measured before of each aircraft, that
// flown last first, with those of newest, the one measured longest of
// several within LevelApartFt: they replace the ones as close to them of
// the same aircraft, and the ones measured longest
// ago go beyond MaxLevels, the shortest of a flight first, and so aircraft
// beyond maxKept.
func KeepMeasured(kept []Measured, newest *Measured) []Measured {
	levels := slices.Clone(newest.Levels)
	slices.SortStableFunc(levels, func(a, b Level) int { return int(b.Minutes - a.Minutes) })

	out := []Measured{{Title: newest.Title}}

	for _, one := range kept {
		if one.Title == newest.Title {
			levels = append(levels, one.Levels...)
		} else {
			out = append(out, one)
		}
	}

	levels = apart(levels)
	out[0].Levels = levels[:min(len(levels), MaxLevels)]

	return out[:min(len(out), maxKept)]
}

// apart is levels without those within LevelApartFt of one before them.
func apart(levels []Level) []Level {
	var out []Level

	for _, l := range levels {
		if !slices.ContainsFunc(out, func(o Level) bool {
			return math.Abs(o.AltFt-l.AltFt) <= LevelApartFt
		}) {
			out = append(out, l)
		}
	}

	return out
}

// ParseKept reads the levels kept as MarshalKept writes them: an aircraft
// that isn't as ParseMeasured takes it is left out, as edited by hand. The
// error is that of a text that isn't such a list at all.
func ParseKept(text string) ([]Measured, error) {
	var raw []json.RawMessage

	err := json.Unmarshal([]byte(text), &raw)
	if err != nil {
		return nil, fmt.Errorf("the cruise measured: %w", err)
	}

	var kept []Measured

	for _, r := range raw {
		m, err := ParseMeasured(r)
		if err == nil {
			kept = append(kept, *m)
		}
	}

	return kept, nil
}

// MarshalKept is the text of the levels kept, JSON, an aircraft a line.
func MarshalKept(kept []Measured) (string, error) {
	lines := make([]string, 0, len(kept))

	for i := range kept {
		line, err := json.Marshal(&kept[i])
		if err != nil {
			return "", fmt.Errorf("the cruise measured: %w", err)
		}

		lines = append(lines, string(line))
	}

	return "[\n" + strings.Join(lines, ",\n") + "\n]\n", nil
}

// SetMeasured makes p's cruise profile of the levels measured in flights of
// the aircraft, instead of the sim's design cruise, nothing without any:
// each is an entry, but none within LevelApartFt of one before it, as in a
// file edited by hand, and the one measured longest the profile's own speed
// and burn, which the climb's and descent's follow.
func (p *Profile) SetMeasured(levels []Level) {
	if len(levels) == 0 {
		return
	}

	levels = apart(levels)
	slices.SortStableFunc(levels, func(a, b Level) int { return int(a.AltFt - b.AltFt) })
	longest := slices.MaxFunc(levels, func(a, b Level) int { return int(a.Minutes - b.Minutes) })

	p.measured = levels
	p.CruiseKt = longest.Kt
	p.CruiseBurnL = longest.GPH * litresPerGal
	p.CruiseLevelFt = int(longest.AltFt)
	p.CeilingFt = max(p.CeilingFt, int(levels[len(levels)-1].AltFt))
}
