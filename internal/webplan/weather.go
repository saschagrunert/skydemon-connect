package webplan

import (
	"regexp"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// The weather groups of a report, e.g. "-SHRA", see readGroups: a sign, what
// it is like and what it is of, only in the pairs that ICAO has.

// falling is what a weather lets fall on a runway, the more the more it
// matters.
type falling int

const (
	fallsNothing falling = iota
	fallsRain
	fallsSnow
)

// phenomenon is a weather of a report, in words.
type phenomenon struct {
	Text  string
	Falls falling
}

// kinds of weather that may stand alone, without a sign.
func aloneText(kind string) string {
	return map[string]string{
		"BR": "mist", "FG": "fog", "FU": "smoke", "VA": "volcanic ash", "DU": "dust",
		"SA": "sand", "HZ": "haze", "PO": "dust whirls", "SQ": "squalls",
		"FC": "funnel cloud", "SS": "sandstorm", "DS": "duststorm", "IC": "ice crystals",
		"TS": "thunderstorm", "+FC": "tornado or waterspout", "+SS": "heavy sandstorm",
		"+DS": "heavy duststorm", "//": "weather not known",

		"MIFG": "shallow fog", "BCFG": "fog patches", "PRFG": "fog in part",
		"FZFG": "freezing fog", "DRSN": "low drifting snow", "DRDU": "low drifting dust",
		"DRSA": "low drifting sand", "BLSN": "blowing snow", "BLDU": "blowing dust",
		"BLSA": "blowing sand", "BLPY": "blowing spray",

		"VCTS": "thunderstorm nearby", "VCSH": "showers nearby", "VCFG": "fog nearby",
		"VCPO": "dust whirls nearby", "VCFC": "funnel cloud nearby",
		"VCVA": "volcanic ash nearby", "VCSS": "sandstorm nearby",
		"VCDS": "duststorm nearby", "VCBLSN": "blowing snow nearby",
		"VCBLDU": "blowing dust nearby", "VCBLSA": "blowing sand nearby",
	}[kind]
}

// fallingText is what falls, "" for none that does.
func fallingText(kind string) string {
	return map[string]string{
		"DZ": "drizzle", "RA": "rain", "SN": "snow", "SG": "snow grains",
		"PL": "ice pellets", "GR": "hail", "GS": "small hail",
		"UP": "unknown precipitation",
	}[kind]
}

// goesWith are the kinds that a descriptor stands before, all for none.
func goesWith(descriptor string) []string {
	switch descriptor {
	case "SH", "TS":
		return []string{"RA", "SN", "PL", "GR", "GS", "UP"}
	case "FZ":
		return []string{"RA", "DZ", "UP"}
	}

	return []string{"DZ", "RA", "SN", "SG", "PL", "GR", "GS", "UP"}
}

var weatherRE = regexp.MustCompile(`^([+-]?)(SH|TS|FZ)?((?:DZ|RA|SN|SG|PL|GR|GS|UP){1,3})$`)

// weatherOf is a word as a weather, and reports whether it is one.
func weatherOf(word string) (phenomenon, bool) {
	if text := aloneText(word); text != "" {
		return phenomenon{Text: text, Falls: fallsNothing}, true
	}

	parts := weatherRE.FindStringSubmatch(word)
	if parts == nil {
		return phenomenon{}, false
	}

	kinds := kindsOf(parts[3])
	names := make([]string, 0, len(kinds))
	out := phenomenon{Text: "", Falls: fallsRain}

	for i, kind := range kinds {
		// Of what freezes only the first one is.
		if slices.Contains(kinds[:i], kind) ||
			(parts[2] != "FZ" || i == 0) && !slices.Contains(goesWith(parts[2]), kind) {
			return phenomenon{}, false
		}

		names = append(names, fallingText(kind))

		if kind == "SN" || kind == "SG" {
			out.Falls = fallsSnow
		}
	}

	strength := map[string]string{"-": "light ", "+": "heavy "}[parts[1]]
	what := prose.Listed(names)

	out.Text = map[string]string{
		"": strength + what, "SH": strength + what + " showers",
		"TS": "thunderstorm with " + strength + what, "FZ": strength + "freezing " + what,
	}[parts[2]]

	return out, true
}

// kindsOf are the kinds of a word that is made of them, of two letters each.
func kindsOf(word string) []string {
	out := make([]string, 0, len(word)/len("RA"))
	for kind := range slices.Chunk([]byte(word), len("RA")) {
		out = append(out, string(kind))
	}

	return out
}

// neverRecentRE is the start of a weather that isn't told of as a recent one:
// how strong it is, that it isn't known, or that it is nearby.
var neverRecentRE = regexp.MustCompile(`^(?:[+/-]|VC)`)

func (r *reading) takeWeather(words []string) int {
	word := words[0]

	if word == "NSW" {
		if r.Weather != nil {
			return 0
		}

		r.Weather = []phenomenon{}

		return 1
	}

	if recent, ok := strings.CutPrefix(word, "RE"); ok {
		one, ok := weatherOf(recent)
		if !ok || neverRecentRE.MatchString(recent) {
			return 0
		}

		r.Recent = append(r.Recent, one)

		return 1
	}

	one, ok := weatherOf(word)
	if !ok || r.Weather != nil && len(r.Weather) == 0 ||
		slices.Contains(r.Weather, one) {
		return 0
	}

	r.Weather = append(r.Weather, one)

	return 1
}
