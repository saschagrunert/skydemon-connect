package webplan

import (
	"encoding/json/v2"
	"encoding/xml"
	"maps"
	"os"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// simbriefFile is a file of internal/simbrief's tests.
func simbriefFile(tb testing.TB, name string) []byte {
	tb.Helper()

	b, err := os.ReadFile("../simbrief/testdata/" + name)
	if err != nil {
		tb.Fatal(err)
	}

	return b
}

// asXML is an answer of SimBrief's JSON as its XML, of which SimBrief makes
// the JSON.
func asXML(tb testing.TB, data []byte) string {
	tb.Helper()

	var answer map[string]any

	err := json.Unmarshal(data, &answer)
	if err != nil {
		tb.Fatal(err)
	}

	var (
		b     strings.Builder
		write func(name string, v any)
	)

	write = func(name string, v any) {
		if all, ok := v.([]any); ok {
			for _, one := range all {
				write(name, one)
			}

			return
		}

		b.WriteString("<" + name + ">")

		switch v := v.(type) {
		case map[string]any:
			for _, key := range slices.Sorted(maps.Keys(v)) {
				b.WriteString("\n  ")
				write(key, v[key])
			}
		case string:
			_ = xml.EscapeText(&b, []byte(v))
		default:
			tb.Fatalf("%s is %v", name, v)
		}

		b.WriteString("</" + name + ">")
	}

	write(answerElement, answer)

	return `<?xml version="1.0" encoding="UTF-8"?>` + "\n" + b.String() + "\n"
}

// A file is what it holds, whatever its name says.
func TestOpenKinds(t *testing.T) {
	t.Parallel()

	route, aircraft := testFiles(t, routeExt)[0].Text, testFiles(t, aircraftExt)[0].Text
	plan := string(simbriefFile(t, "ofp.json"))

	for _, tc := range []struct {
		name, data string
		kind       FileKind
	}{
		{"a route", route, FileRoute},
		{"an aircraft", aircraft, FileAircraft},
		{"a SimBrief plan", plan, FileSimBrief},
		{"a SimBrief plan saved by an editor", "\r\n" + plan, FileSimBrief},
		{"a SimBrief plan as XML", asXML(t, []byte(plan)), FileSimBrief},
		{"a route below a note", "<!-- mine -->\n" + route, FileRoute},
		{"a route with blanks before", "\n\n" + route[strings.Index(route, "?>")+2:], FileRoute},
	} {
		for ending, encode := range encodings() {
			if strings.HasPrefix(ending, "Windows") || ending == "ISO-8859-1" ||
				ending == "without a head" {
				continue
			}

			p := New("dev")

			got, err := p.open(OpenArg{Name: "x.bin"}, encode(tc.data))
			if err != nil {
				t.Errorf("%s in %s: %v", tc.name, ending, err)

				continue
			}

			if got.File.Kind != tc.kind || got.File.Name != "x.bin" || got.Again ||
				len(got.List.Files) != 1 ||
				got.File.SimulatorOnly != (tc.kind == FileSimBrief) {
				t.Errorf("%s in %s: %+v", tc.name, ending, got.File)
			}
		}
	}
}

// What isn't a file of these is told why, with its name.
func TestOpenProblems(t *testing.T) {
	t.Parallel()

	route, aircraft := testFiles(t, routeExt)[0].Text, testFiles(t, aircraftExt)[0].Text
	pad := func(text, end string, n int) string {
		return strings.Replace(text, end, strings.Repeat(" ", n)+end, 1)
	}

	for _, tc := range []struct {
		name, data string
		code       ProblemCode
		most       int
	}{
		{"nothing", "", ProblemEmpty, 0},
		{"blanks", charset.UTF8BOM + " \r\n\t", ProblemEmpty, 0},
		{"a file of NULs", strings.Repeat("\x00", 100_000), ProblemEmpty, 0},
		{"a mark only", charset.UTF16LEBOM, ProblemEmpty, 0},
		{"a picture", "\x89PNG\r\n\x1a\n\x00\x00", ProblemNotSkyDemon, 0},
		{"a text", "EDKB EDFE", ProblemNotSkyDemon, 0},
		{"no names", `<?xml version="1.0"?><gpx/>`, ProblemNoNames, 0},
		{"SkyDemon's .kml", `<?xml version="1.0"?><kml/>`, ProblemNotSkyDemon, 0},
		{"another program's aircraft", `<Aircraft><Engine/></Aircraft>`, ProblemNotSkyDemon, 0},
		{"another JSON", `{"flight": 1}`, ProblemNotSkyDemon, 0},
		{"a large one of another", strings.Repeat("x", simbrief.MaxAnswer+1), ProblemNotSkyDemon, 0},
		{"a large route", pad(route, "</Div", flightplan.MaxFile), ProblemTooLarge, flightplan.MaxFile},
		{"a large aircraft", pad(aircraft, "</Aircraft>", flightplan.MaxFile), ProblemTooLarge, flightplan.MaxFile},
		{
			"a large SimBrief plan", string(simbriefFile(t, "ofp.json")) + strings.Repeat(" ", simbrief.MaxAnswer),
			ProblemTooLarge, simbrief.MaxAnswer,
		},
		{"half a route", route[:len(route)/2], ProblemDamaged, 0},
		{"a route cut in its first tag", `<DivelementsFlightPlanner X="`, ProblemDamaged, 0},
		{"half an aircraft", aircraft[:len(aircraft)/2], ProblemDamaged, 0},
		{
			"an encoding not known",
			strings.Replace(route, `encoding="utf-8"`, `encoding="ebcdic"`, 1), ProblemDamaged, 0,
		},
		{"no route", `<DivelementsFlightPlanner></DivelementsFlightPlanner>`, ProblemNoRoute, 0},
		{
			"a route of a point",
			`<DivelementsFlightPlanner><PrimaryRoute Start="N505157.30 E0070833.90"/></DivelementsFlightPlanner>`,
			ProblemNoRoute, 0,
		},
		{"half a SimBrief plan", string(simbriefFile(t, "ofp.json")[:1000]), ProblemSimBriefAnswer, 0},
		{"half of one as XML", asXML(t, simbriefFile(t, "ofp.json"))[:1000], ProblemSimBriefAnswer, 0},
		{"SimBrief's refusal", string(simbriefFile(t, "no-plan.json")), ProblemSimBriefNoPlan, 0},
		{"SimBrief's refusal as XML", asXML(t, simbriefFile(t, "unknown-user.json")), ProblemSimBriefUnknownUser, 0},
	} {
		p := New("dev")

		_, err := p.open(OpenArg{Name: "mine.txt"}, []byte(tc.data))
		got := problemOf(err)

		most := 0
		if got.Max != nil {
			most = *got.Max
		}

		if got.Code != tc.code || most != tc.most || got.File != "mine.txt" || len(p.files) > 0 {
			t.Errorf("%s: %+v, want %s", tc.name, got, tc.code)
		}
	}
}

// A file of more than any pilot's has isn't opened: it would take long to
// count.
func TestOpenLimits(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		routes []string
		want   ProblemCode
	}{
		"as many points as can be": {[]string{strings.Repeat("AB", maxPoints/2)}, ""},
		"a route of more points":   {[]string{"AB", strings.Repeat("AB", maxPoints/2) + "A"}, ProblemTooLarge},
		"as many routes as can be": {slices.Repeat([]string{"AB"}, maxRoutes), ""},
		"more routes":              {slices.Repeat([]string{"AB"}, maxRoutes+1), ProblemTooLarge},
	} {
		_, err := New("dev").open(OpenArg{Name: "x"}, []byte(testRoute("", 0, tc.routes...)))
		if err == nil && tc.want != "" || err != nil && problemOf(err).Code != tc.want {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// SimBrief's XML gives the same plan as its JSON.
func TestAnswerXML(t *testing.T) {
	t.Parallel()

	for _, name := range []string{"ofp.json", "ofp-ifr.json", "ofp-airframe.json", "ofp-steps.json"} {
		data := simbriefFile(t, name)

		want, err := savedPlan(data)
		if err != nil {
			t.Fatal(name, err)
		}

		for encoding, encode := range encodings() {
			got, err := savedPlan(encode(asXML(t, data)))
			if err != nil || !reflect.DeepEqual(got, want) {
				t.Errorf("%s in %s: %+v, %v\nwant %+v", name, encoding, got, err, want)
			}
		}
	}

	// As deep as no answer is.
	deep := strings.Repeat("<a>", maxDepth+1)

	_, err := savedPlan([]byte("<OFP>" + deep))
	if got := problemOf(err); got.Code != ProblemSimBriefAnswer ||
		!strings.HasSuffix(got.Detail, errTooDeep.Error()) {
		t.Errorf("a deep one: %v", err)
	}
}

// Values too deep in each other are told before they are read, wherever
// they are; brackets in a text are none.
func TestTooDeep(t *testing.T) {
	t.Parallel()

	nested := func(deep int) string {
		return strings.Repeat(`[{"a":`, deep/2) + "1" + strings.Repeat("}]", deep/2)
	}

	for text, want := range map[string]bool{
		``:                                      false,
		nested(maxDepth):                        false,
		nested(maxDepth) + nested(maxDepth):     false,
		nested(maxDepth + 2):                    true,
		`"` + strings.Repeat("[", 200) + `"`:    false,
		`"\"` + strings.Repeat("[", 200) + `"`:  false,
		`"\\"` + strings.Repeat("[", 200) + `"`: true,
		strings.Repeat("[", 200):                true,
	} {
		if got := tooDeep([]byte(text)); got != want {
			t.Errorf("%.40s: %t", text, got)
		}
	}

	plan := string(simbriefFile(t, "ofp.json"))

	for deep, want := range map[int]ProblemCode{maxDepth - 2: "", maxDepth: ProblemSimBriefAnswer} {
		data := []byte(strings.Replace(plan, "{", `{"more": `+nested(deep)+`,`, 1))

		_, answered := New("dev").simbriefAnswer(SimBriefAnswerArg{Status: 200}, data)
		_, saved := savedPlan(data)

		for how, err := range map[string]error{"answered": answered, "saved": saved} {
			if want == "" && err == nil {
				continue
			}

			if err == nil || problemOf(err).Code != want ||
				!strings.HasSuffix(problemOf(err).Detail, errTooDeep.Error()) {
				t.Errorf("%d deep, %s: %v", deep, how, err)
			}
		}
	}

	p := New("dev")
	if got := problemOfCall(t, p, "open", `{"name": `+nested(maxDepth)+`}`); got == nil ||
		got.Code != ProblemBadCall || got.Detail != errTooDeep.Error() {
		t.Errorf("in an argument: %+v", got)
	}
}

// The routes of a file that can't be flown are told by their numbers, and
// so are they of each of the others.
func TestOpenSkipped(t *testing.T) {
	t.Parallel()

	const (
		start = `Start="N505157.30 E0070833.90" Level="3000"`
		leg   = `<RhumbLineRoute To="N504921.60 E0063811.50"/>`
		text  = `<DivelementsFlightPlanner><Route ` + start + `/><Route ` + start + `>` + leg +
			`</Route><PrimaryRoute Start="here">` + leg + `</PrimaryRoute></DivelementsFlightPlanner>`
	)

	p := New("dev")
	f := testOpen(t, p, "three.flightplan", []byte(text))

	want := []Skipped{
		{
			Number: 1,
			Detail: "a route needs at least two points",
		},
		{Number: 3, Detail: f.Head.Skipped[1].Detail},
	}
	if !slices.Equal(f.Head.Skipped, want) || !strings.HasPrefix(want[1].Detail, "start: ") ||
		f.Head.Routes != 3 ||
		len(f.Routes) != 1 ||
		f.Routes[0].Head.Number != 2 {
		t.Errorf("%+v", f.Head)
	}

	if notes := f.Routes[0].Notes; len(notes) != 1 || notes[0].Code != NoteRoutes ||
		notes[0].Text != "2 routes of this file are left out, as they can't be flown: "+want[0].Detail+"." {
		t.Errorf("%+v", notes)
	}
}

// A file opened again with other contents takes the place of the one before:
// a route's by its name, an aircraft's by the aircraft. A route of another
// flight is another file, and so is one of another name.
func TestOpenReplaces(t *testing.T) {
	t.Parallel()

	route := func(hours int, legs ...string) string { return testRoute("", hours, legs...) }
	craft := func(empty string) string {
		return `<Aircraft Name="Cessna" Registration="D-EYYY" EmptyWeight="` + empty + `"/>`
	}

	for name, tc := range map[string]struct {
		// files are opened one after the other, each a name and its content.
		files [][2]string
		// want are the names and the numbers of those open at the end, by
		// the order opened, and replaced the number of the one the last
		// took the place of, 0 for none.
		want     string
		replaced int
	}{
		"put right": {
			[][2]string{{"a", route(0, "AB")}, {"b", route(0, "ACB")}, {"a", route(1, "AB")}},
			"a3 b2", 1,
		},
		"with a flight more": {
			[][2]string{{"a", route(0, "AB")}, {"a", route(0, "AB", "BA")}}, "a2", 1,
		},
		"of another flight": {[][2]string{{"a", route(0, "AB")}, {"a", route(0, "CD")}}, "a1 a2", 0},
		"of another name":   {[][2]string{{"a", route(0, "AB")}, {"b", route(1, "AB")}}, "a1 b2", 0},
		"without a name":    {[][2]string{{"", route(0, "AB")}, {"", route(1, "AB")}}, "1 2", 0},
		"an aircraft of any name": {
			[][2]string{{"a", craft("700")}, {"a", route(0, "AB")}, {"b", craft("710")}}, "b3 a2", 1,
		},
	} {
		p := New("dev")

		var (
			ids  []string
			last Opened
		)

		for _, f := range tc.files {
			var err error

			last, err = p.open(OpenArg{Name: f[0]}, []byte(f[1]))
			if err != nil {
				t.Fatalf("%s: %v", name, err)
			}

			ids = append(ids, last.File.ID)
		}

		got := make([]string, 0, len(last.List.Files))
		for _, f := range last.List.Files {
			got = append(got, f.Name+strconv.Itoa(slices.Index(ids, f.ID)+1))
		}

		replaced := 0
		if last.Replaced != nil {
			replaced = slices.Index(ids, *last.Replaced) + 1
		}

		if text := strings.Join(got, " "); text != tc.want || replaced != tc.replaced {
			t.Errorf("%s: %s with %d replaced, want %s with %d",
				name, text, replaced, tc.want, tc.replaced)
		}
	}
}

// The same content twice is one file, and so is SimBrief's plan asked for
// again; closing a file takes its flights with it.
func TestOpenAgain(t *testing.T) {
	t.Parallel()

	p := New("dev")
	data := []byte(testFiles(t, routeExt)[0].Text)
	first := testOpen(t, p, "a.flightplan", data)

	again, err := p.open(OpenArg{Name: "b.flightplan"}, slices.Clone(data))
	if err != nil || !again.Again || again.File.ID != first.Head.ID ||
		again.File.Name != "a.flightplan" ||
		len(again.List.Files) != 1 {
		t.Errorf("%+v, %v", again, err)
	}

	plan := string(simbriefFile(t, "ofp.json"))
	testOpen(t, p, "", []byte(plan))

	again, err = p.open(OpenArg{Name: "saved.json"},
		[]byte(strings.Replace(plan, `"time": "`, `"time": "1`, 1)))
	if err != nil || !again.Again || len(again.List.Files) != 2 || len(again.List.Flights) != 2 {
		t.Errorf("%+v, %v", again, err)
	}

	list, err := p.closeFile(FileArg{File: first.Head.ID})
	if err != nil || len(list.Files) != 1 || len(list.Flights) != 1 ||
		!list.Flights[0].SimulatorOnly {
		t.Errorf("%+v, %v", list, err)
	}

	_, err = p.closeFile(FileArg{File: first.Head.ID})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("closed twice: %v", err)
	}
}

// A file's name is one Windows, Android and iOS take.
func TestFileName(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ first, last, want string }{
		{"EDKB-EDFE 6,500 ft, 55 %", "", "EDKB-EDFE 6,500 ft, 55 %.x"},
		{"EDDK-EDFM", simOnly, "EDDK-EDFM (SimBrief, sim only).x"},
		{`a/b\c:d*e?f"g<h>i|j`, "", "a-b-c-d-e-f-g-h-i-j.x"},
		{" ..\tKöln\r\n– Łódź \u200f\u0007. ", "", "Köln – Łódź.x"},
		{"", "", "SkyDemon.x"},
		{"...", "(D-EXXX)", "SkyDemon (D-EXXX).x"},
		{"nul", "", "SkyDemon nul.x"},
		{"Com1.a", "", "SkyDemon Com1.a.x"},
		{"LPT³", "", "SkyDemon LPT³.x"},
		{"conin$ .a", "", "SkyDemon conin$ .a.x"},
		{"LPT", "", "LPT.x"},
		{"Console", "", "Console.x"},
		{strings.Repeat("ä", 100), simOnly, strings.Repeat("ä", 60) + " " + simOnly + ".x"},
	} {
		if got := fileName(tc.first, tc.last, ".x"); got != tc.want {
			t.Errorf("%q, %q: %q, want %q", tc.first, tc.last, got, tc.want)
		}
	}

	for name, want := range map[string]string{
		"a.flightplan": "a", "a.b.FlightPlan": "a.b", "a.json": "a", "a.txt": "a", ".xml": ".xml", "": "",
		"a.flightplan.xml": "a", "a.flightplan.TXT": "a", "a.aircraft.xml.txt": "a", "a.pdf": "a.pdf",
	} {
		if got := baseName(name); got != want {
			t.Errorf("%q: %q, want %q", name, got, want)
		}
	}
}
