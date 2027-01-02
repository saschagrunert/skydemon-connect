package main

import (
	"encoding/json/jsontext"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// germanFolder is a folder as fetchdfs fills it, with made-up airfields, one
// runway, and the list of the AIP's pages.
func germanFolder(t *testing.T, airfields, runways, pages string) string {
	t.Helper()

	dir := testFolder(t,
		`<message:AIXMBasicMessage xmlns:message="m" xmlns:aixm="a" xmlns:gml="g" `+
			`xmlns:xlink="x">`,
		`</message:AIXMBasicMessage>`,
		map[string]string{"airfields.xml": airfields, "runways.xml": runways})

	err := os.WriteFile(filepath.Join(dir, "aip.js"), []byte(pages), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return dir
}

// germanAirfield is an airfield of the code that is open from 8 to 16.
func germanAirfield(code string) string {
	return fmt.Sprintf(`<message:hasMember><aixm:AirportHeliport><aixm:timeSlice>`+
		`<aixm:AirportHeliportTimeSlice><aixm:locationIndicatorICAO>%s</aixm:locationIndicatorICAO>`+
		`<aixm:availability><aixm:AirportHeliportAvailability><aixm:timeInterval><aixm:Timesheet>`+
		`<aixm:startDate>01-01</aixm:startDate><aixm:endDate>31-12</aixm:endDate>`+
		`<aixm:day>ANY</aixm:day><aixm:startTime>08:00</aixm:startTime>`+
		`<aixm:endTime>16:00</aixm:endTime></aixm:Timesheet></aixm:timeInterval>`+
		`</aixm:AirportHeliportAvailability></aixm:availability></aixm:AirportHeliportTimeSlice>`+
		`</aixm:timeSlice></aixm:AirportHeliport></message:hasMember>`, code)
}

// germanRunway is a runway in the direction 08 at the airfield, with what is
// declared of it from two places.
func germanRunway(code string) string {
	member := func(element, id, inside string) string {
		return fmt.Sprintf(`<message:hasMember><aixm:%[1]s><gml:identifier>%[2]s</gml:identifier>`+
			`<aixm:timeSlice><aixm:%[1]sTimeSlice>%[3]s</aixm:%[1]sTimeSlice></aixm:timeSlice>`+
			`</aixm:%[1]s></message:hasMember>`, element, id, inside)
	}
	declares := func(kind, metres string) string {
		return `<aixm:associatedDeclaredDistance><aixm:RunwayDeclaredDistance><aixm:type>` + kind +
			`</aixm:type><aixm:declaredValue><aixm:RunwayDeclaredDistanceValue><aixm:distance>` +
			metres + `</aixm:distance></aixm:RunwayDeclaredDistanceValue></aixm:declaredValue>` +
			`</aixm:RunwayDeclaredDistance></aixm:associatedDeclaredDistance>`
	}
	runway := func(id string) string { return `<aixm:onRunway xlink:href="urn:uuid:` + id + `"/>` }

	return member("Runway", "r1", `<aixm:associatedAirportHeliport xlink:title="`+code+`"/>`) +
		member("RunwayDirection", "d1", `<aixm:designator>08</aixm:designator>`+
			`<aixm:usedRunway xlink:href="urn:uuid:r1"/>`) +
		member("RunwayCentrelinePoint", "p1",
			runway("d1")+declares("TORA", "900")+declares("LDA", "800")+declares("ASDA", "950")) +
		member(
			"RunwayCentrelinePoint",
			"p2",
			runway("d1")+declares("TORA", "700")+declares("LDA", "-"),
		) +
		member("RunwayCentrelinePoint", "p3", runway("d2")+declares("TORA", "100"))
}

// openaipRunways are runways as openAIP has them, each 1,000 m and from the value
// of its name on.
func openaipRunways(each ...string) jsontext.Value {
	for i, one := range each {
		each[i] = `{"dimension":{"length":{"value":1000}},"designator":` + one + `}`
	}

	return jsontext.Value("[" + strings.Join(each, ",") + "]")
}

// What openAIP has declared is of the runway as long as the field's, and not
// taken where it can't be true.
func TestDeclaredOf(t *testing.T) {
	t.Parallel()

	runwayOf := func(long, takeoff, landing float64) openaipRunway {
		var out openaipRunway

		out.Name, out.Dimension.Length.Value = "08", long
		out.Declared.Takeoff.Value, out.Declared.Landing.Value = takeoff, landing

		return out
	}
	field := openaipField{
		Runways: []openaipRunway{runwayOf(600, 500, 450), runwayOf(1380, 1166, 1600)},
	}

	for _, tc := range []struct {
		lengthM int
		name    string
		want    declared
	}{
		{1400, "08", declared{Takeoff: 1166, Landing: 1400}},
		{610, "08", declared{Takeoff: 500, Landing: 450}},
		{950, "08", declared{}},
		{1400, "26", declared{}},
	} {
		if got := field.declaredOf(&runway{lengthM: tc.lengthM}, tc.name); got != tc.want {
			t.Errorf("%d m of %s: %v, want %v", tc.lengthM, tc.name, got, tc.want)
		}
	}

	slip := openaipField{Runways: []openaipRunway{runwayOf(1000, 499, 500)}}
	if got := slip.declaredOf(&runway{lengthM: 1000}, "08"); got != (declared{Landing: 500}) {
		t.Errorf("a slip: %v", got)
	}
}

// An airfield gets what DFS and openAIP have for its code, where it is the same.
func TestWithFacts(t *testing.T) {
	t.Parallel()

	german, err := dfsFields(germanFolder(t, germanAirfield("EDXA")+germanAirfield("bad"),
		germanRunway("EDXA"),
		`var a=[{label:"Made Up Town EDXA",value:"C0FFEE"},{label:"Chart EDXA2",value:"C0FFE1"},`+
			`{label:"Only A Page EDXB",value:"C0FFE2"},{label:"Other",value:"C0FFE3"}]`))
	if err != nil {
		t.Fatal(err)
	}

	airports := []openaipItem{
		{
			ICAO: "EDXA", PPR: true, Skydive: true,
			Services: jsontext.Value(`{"fuelTypes":[6,0,1,1,12],"gliderTowing":[0,1]}`),
			Runways: openaipRunways(
				`"08","turnDirection":0,"operations":2`,
				`"08","turnDirection":2,"declaredDistance":{"tora":{"value":600},"lda":{"value":600}}`,
				`"26","turnDirection":0,"declaredDistance":{"tora":{"value":950},"lda":{"value":400}}`,
				`"09","turnDirection":0`,
				`"08","turnDirection":1,"lightingSystem":[2]`,
				`"26"`,
			),
		},
		{ICAO: "EDXB", PPR: true},
		{ICAO: "EDXC", PPR: true},
		{
			ICAO: "KXXA", WinchOnly: true, Services: jsontext.Value(`{"fuelTypes":[2,0]}`),
			Runways: jsontext.Value(`[{"designator":8}]`),
		},
		{ICAO: "KXXB", Services: jsontext.Value(`[]`)},
	}

	for i, at := range [][]float64{{7.1, 50}, {9.1, 50}, nil, {-90, 41}, {-90, 42}} {
		airports[i].Geometry.At = at
	}

	fields := []place{
		{code: "EDXA", country: germany, ident: "a", lat: 50, lon: 7.1},
		// openAIP has another one of this code, and DFS no more than a page.
		{code: "EDXB", country: germany, ident: "b", lat: 50, lon: 7.1},
		{code: "EDXA", country: "US", ident: "c", lat: 40, lon: -90},
		{code: "EDXC", ident: "d", lat: 50, lon: 7.1},
		{code: "KXXA", country: "US", ident: "e", lat: 41, lon: -90},
		{code: "KXXB", country: "US", ident: "f", lat: 42, lon: -90},
	}
	runways := []runway{
		{ident: "a", lengthM: 1000, parts: []string{"08", "1000", "grass", "", "", "195", ""}},
		// One without a number.
		{ident: "a", lengthM: 1000, parts: []string{"", "1000", "grass", "", "", "", ""}},
		{ident: "f", lengthM: 1000, parts: []string{"", "1000", "", "", "", "", ""}},
		{ident: "f", lengthM: 900, isLit: true, parts: []string{"", "900", "", "", "", "", ""}},
	}

	known := withFacts(fields, runways, airports, german)
	want := "3 airfields with facts, 1 with hours, 2 with a page of the AIP and " +
		"1 with less runway declared than it has"

	if got := known.told(); got != want {
		t.Errorf("told %q, want %q", got, want)
	}

	for i, want := range []string{
		"F016 L P R26 S T08:900 T26:950 W/- * 0800/1600/C0FFEE", "//C0FFE2", "//", "//",
		"F12 W//", "L//",
	} {
		one := &fields[i]
		if got := one.facts + "/" + one.hours + "/" + one.page; got != want {
			t.Errorf("%d: %q, want %q", i, got, want)
		}
	}

	// All of them in the line, also behind an empty field.
	if got := fields[1].line(); !strings.HasSuffix(got, "\tDE\t\t\t\tC0FFE2") {
		t.Errorf("line %q", got)
	}
}

// Less of a runway counts only where it is less than what OurAirports has for it.
func TestDeclaredText(t *testing.T) {
	t.Parallel()

	all := []runway{{
		lengthM: 1000, parts: []string{"08L", "1000", "grass", "", "", "100", "200"},
	}}

	for _, tc := range []struct {
		of   map[string]declared
		want string
	}{
		{nil, ""},
		{map[string]declared{"08L": {1000, 900}, "26R": {1000, 800}}, ""},
		{map[string]declared{"08L": {995, 895}, "26R": {1200, 1200}}, ""},
		{map[string]declared{"08L": {900, 800}, "26R": {990, 790}}, "T08L:900 N08L:800 T26R:990 N26R:790"},
		// Too short for a runway, and one of another name.
		{map[string]declared{"08L": {100, 149}, "08": {500, 500}}, ""},
	} {
		if got := strings.Join(declaredText(all, func(_ *runway, name string) declared {
			return tc.of[name]
		}), " "); got != tc.want {
			t.Errorf("%v: %q, want %q", tc.of, got, tc.want)
		}
	}
}

// Without DFS's folder there is nothing, without its list of pages no page, and a
// file of airfields without any is an error.
func TestDFSFields(t *testing.T) {
	t.Parallel()

	fields, err := dfsFields(t.TempDir())
	if len(fields) != 0 || err != nil {
		t.Errorf("without a folder: %v, %v", fields, err)
	}

	dir := germanFolder(t, germanAirfield("EDXA"), "", "")

	err = os.Remove(filepath.Join(dir, "aip.js"))
	if err != nil {
		t.Fatal(err)
	}

	fields, err = dfsFields(dir)
	if err != nil || len(fields) != 1 || fields["EDXA"].Page != "" {
		t.Errorf("without pages: %v, %v", fields, err)
	}

	_, err = dfsFields(germanFolder(t, germanAirfield("bad"), "", ""))
	if err == nil {
		t.Error("no airfields are no error")
	}
}
