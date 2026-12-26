package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// Each runway has both of its ends, each with what is known of it.
func TestRunwaysOf(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]string{
		"": "",
		"08 1400 asphalt 4 4  234,08R 670 grass 6  120 190": "08 84° 1400-0 asphalt 0.29 %; " +
			"26 264° 1400-234 asphalt -0.29 %; 08R 86° 670-120 grass ?; 26L 266° 670-190 grass ?",
		"11 800":                 "11 110° 800-0  ?; 29 290° 800-0  ?",
		"11 800 asphalt  0":      "11 110° 800-0 asphalt 0.00 %; 29 290° 800-0 asphalt 0.00 %",
		"9G 500 grass":           "09G 90° 500-0 grass ?; 27G 270° 500-0 grass ?",
		"01C 900 paved -14 -9":   "01C 356° 900-0 paved -1.00 %; 19C 176° 900-0 paved 1.00 %",
		"18 900 paved 5":         "18 185° 900-0 paved ?; 36 5° 900-0 paved ?",
		" 700 grass 12 7 50 100": " ? 700-100 grass ?",
		// What can't be read is left out alone.
		"08,08 0 grass,08 long grass,08 1 2 3 4 5 6 7 8,18 600": "18 180° 600-0  ?; 36 0° 600-0  ?",
	} {
		var got []string

		for _, end := range runwaysOf(text) {
			course, higher := "?", "?"
			if end.Course != nil {
				course = fmt.Sprintf("%g°", *end.Course)
			}

			if end.UpPercent != nil {
				higher = fmt.Sprintf("%.2f %%", *end.UpPercent+0)
			}

			got = append(got, fmt.Sprintf("%s %s %g-%g %s %s", end.Name, course, end.LengthM,
				end.ThresholdM, end.Surface, higher))
		}

		if one := strings.Join(got, "; "); one != want {
			t.Errorf("%q:\n%s, want\n%s", text, one, want)
		}
	}
}
