package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// suggestedOf is what stands before the cursor with each point suggested, and how
// far that is from the one before.
func suggestedOf(t *testing.T, p *Planner, before, after string) string {
	t.Helper()

	got, err := p.suggest(SuggestArg{Before: before, After: after})
	if err != nil {
		t.Fatal(err)
	}

	all := make([]string, len(got.Found))
	for i, one := range got.Found {
		all[i] = fmt.Sprintf("%s %.0f", one.Before, one.Point.NM)
	}

	return strings.Join(all, ", ")
}

// The word at the cursor becomes the points that it begins, an airfield first at
// the start, the nearest to the one before, or the least way more, and none far
// away by its name.
func TestSuggest(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	for text, want := range map[string]string{
		"|":                     "",
		"E|":                    "",
		"ed|":                   "EDFE 0, EDDF 0, EDDK 0, EDXH 0",
		"EDKB|":                 "",
		"SG|":                   "SGB 0",
		"EDKB DCT QQ|":          "EDKB DCT QQV 21, EDKB DCT QQQQA 40, EDKB DCT QQQQB 59",
		"EDKB DCT QQ| DCT EDXH": "EDKB DCT QQV 21, EDKB DCT QQQQA 40, EDKB DCT QQQQB 59",
		"EDKB ED|":              "EDKB EDDK 6, EDKB EDKM 26, EDKB EDXH 53, EDKB EDDF 70",
		"EDKB-SG|":              "EDKB-SGB 31",
		"EDKB SG|":              "EDKB SGB 31",
		"EDKB märg|":            "EDKB EDKM 26",
		"EDKB DC|":              "",
		"EDKB DCT|":             "",
		"EDKB N0110A045|":       "",
		"EDKB/2|":               "",
		"EDKB S|GB":             "",
		"EDKB SG|,EDFE":         "EDKB SGB 31",
		"EDKB SG|→EDFE":         "EDKB SGB 31",
		"EDKB Far|":             "",
	} {
		before, after, _ := strings.Cut(text, "|")
		if got := suggestedOf(t, p, before, after); got != want {
			t.Errorf("%q: %q, not %q", text, got, want)
		}
	}

	if got := suggestedOf(t, p, strings.Repeat("EDKB ", maxText/5)+"ED", ""); got != "" {
		t.Errorf("a text too long: %q", got)
	}

	// The pilot's last flight says where the first point is, but for a code.
	exampleOpen(t, p, exampleFile)

	for text, want := range map[string]string{
		"ed": "EDKB 0, EDDK 0, EDKM 0, EDXH 0", "far": "",
	} {
		if got := suggestedOf(t, p, text, ""); got != want {
			t.Errorf("%q after a flight: %q, not %q", text, got, want)
		}
	}

	// Without the airports there are none.
	if got := suggestedOf(t, New("v1"), "ED", ""); got != "" {
		t.Errorf("without airports: %q", got)
	}
}

// What is suggested is what the text is read as.
func TestSuggestReads(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	got, err := p.suggest(SuggestArg{Before: "EDKB ech", After: " EDFE"})
	if err != nil || len(got.Found) != 1 {
		t.Fatalf("%+v, %v", got, err)
	}

	read := p.readText(got.Found[0].Before + " EDFE")
	if len(read.Points) != 3 || !read.Points[1].isSame(&got.Found[0].Point) {
		t.Errorf("%+v, not %+v", read, got.Found[0])
	}
}

// A code that many points share is what is typed only near the way: one far off
// comes behind what begins with it, by how far that is.
func TestSuggestShared(t *testing.T) {
	t.Parallel()

	p, points := findPlanner(t)

	_, err := p.airports(None{}, []byte(strings.Join([]string{
		"airports\t2026-06-20",
		"R\tED\t\t46.00000\t4.00000\t\tLFRG",
		"V\tED\tFar off\t47.00000\t7.00000\t\t",
		"V\tEDX\tNot shared\t48.00000\t7.00000\t\t",
		"A\tEDFY\tElz\t50.42500\t8.01000\t699\t",
		"A\tEDXF\tBehind it\t50.60000\t7.30000\t197\t",
		"R\tEDX\t\t50.70000\t7.30000\t\tEDXF",
		"A\tEDKB\tBonn-Hangelar\t50.76876\t7.16393\t197\t",
		"",
	}, "\n")))
	if err != nil {
		t.Fatal(err)
	}

	for text, want := range map[string]string{
		"EDKB ED": "EDKB EDXF 11, EDKB EDFY 38, EDKB EDX 166, EDKB ED 226",
		// As the text is read, so without the reporting point of an airfield not in it.
		"EDKB EDX": "EDKB EDX 166, EDKB EDXF 11",
	} {
		if got := suggestedOf(t, p, text, ""); got != want {
			t.Errorf("%q: %q, not %q", text, got, want)
		}
	}

	got, err := p.find(FindPointsArg{Text: "ED", Points: points})
	if err != nil {
		t.Fatal(err)
	}

	all := make([]string, len(got.Found))
	for i, one := range got.Found {
		all[i] = one.Point.ID
	}

	if said := strings.Join(all, ", "); said != "EDX, EDFY, EDXF, EDX, ED" {
		t.Errorf("%q", said)
	}
}
