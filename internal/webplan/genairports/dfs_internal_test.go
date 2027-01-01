package main

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
)

// testMember is a point of a data set of DFS's, of the element.
func testMember(element, in, code, name, position string) string {
	return fmt.Sprintf(`<message:hasMember><aixm:%[1]s><aixm:timeSlice><aixm:%[1]sTimeSlice>`+
		`<aixm:designator>%[3]s</aixm:designator><aixm:type>ICAO</aixm:type>`+
		`<aixm:name>%[4]s</aixm:name><aixm:location><aixm:%[2]s><gml:pos>%[5]s</gml:pos>`+
		`</aixm:%[2]s></aixm:location></aixm:%[1]sTimeSlice></aixm:timeSlice></aixm:%[1]s>`+
		`</message:hasMember>`, element, in, code, name, position)
}

// dfsFolder is a folder as fetchdfs fills it.
func dfsFolder(t *testing.T, waypoints, navaids string) string {
	t.Helper()

	return testFolder(
		t,
		`<message:AIXMBasicMessage xmlns:message="m" xmlns:aixm="a" xmlns:gml="g">`,
		`</message:AIXMBasicMessage>`,
		map[string]string{"waypoints.xml": waypoints, "navaids.xml": navaids},
	)
}

// Of the waypoints only those of instrument flight are kept, and all radio aids,
// in service.
func TestDFS(t *testing.T) {
	t.Parallel()

	const point, above = "Point", "ElevatedPoint"

	dir := dfsFolder(t,
		testMember("DesignatedPoint", point, "QQQQQ", "8.8 DME XYZ", "50.123456 7.5")+
			testMember("DesignatedPoint", point, "ROMEO", "EDXY ROMEO", "50.2 7.5")+
			testMember("DesignatedPoint", point, "DF403", "DF403", "50.3 7.5")+
			testMember("DesignatedPoint", point, "QQQQA", "", "50.3")+
			`<message:hasMember><aixm:Other/></message:hasMember>`,
		testMember("VOR", above, "QQV", "MADE UP/TOWN-ÄST", "51 7")+
			testMember("DME", above, "QQV", "MADE UP", "51 7")+
			testMember("NDB", above, "QQN", "OTHER", "52 7"))

	fixes, err := fixesOf(dir)
	if err != nil {
		t.Fatal(err)
	}

	served, err := servedOf(dir)
	if err != nil {
		t.Fatal(err)
	}

	old := []place{{kind: kindAid, code: "QQN", name: "Old", lat: 52.01, lon: 7}}

	all := slices.Concat(fixes, withAids(old, served))

	got := make([]string, 0, len(all))
	for _, one := range all {
		got = append(got, strings.TrimSpace(strings.ReplaceAll(one.line(), "\t", " ")))
	}

	want := []string{
		"I QQQQQ  50.1235 7.5000", "N QQN Old 52.010 7.000", "N QQV Made Up/Town-Äst 51.000 7.000",
	}
	if !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}
}

// Without the files there are none, but one without any is an error.
func TestDFSErrors(t *testing.T) {
	t.Parallel()

	fixes, err := fixesOf(t.TempDir())
	if len(fixes) != 0 || err != nil {
		t.Errorf("without a file: %v, %v", fixes, err)
	}

	served, err := servedOf(t.TempDir())
	if len(served.VORs)+len(served.NDBs) != 0 || err != nil {
		t.Errorf("without a file: %v, %v", served, err)
	}

	empty := dfsFolder(t, "", "")

	_, err = fixesOf(empty)
	if !errors.Is(err, errNone) {
		t.Errorf("no waypoints: %v", err)
	}

	_, err = servedOf(empty)
	if !errors.Is(err, errNone) {
		t.Errorf("no radio aids: %v", err)
	}

	_, err = fixesOf(dfsFolder(t, "<", ""))
	if err == nil || errors.Is(err, errNone) {
		t.Errorf("one cut: %v", err)
	}
}
