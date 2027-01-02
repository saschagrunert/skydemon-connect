package webplan

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// theirFile is a file of SkyDemon's.
func theirFile(t *testing.T, dir, name string) File {
	t.Helper()

	b, err := os.ReadFile(dir + name)
	if err != nil {
		t.Fatal(err)
	}

	return File{Name: name, Data: b}
}

// openedBy is another page with what the address link has.
func openedBy(t *testing.T, link string) *Planner {
	t.Helper()

	text, isPage := strings.CutPrefix(link, "https://saschagrunert.de/skydemon-connect/#open=")
	if !isPage {
		t.Fatalf("%.80s", link)
	}

	data, err := base64.RawURLEncoding.DecodeString(text)
	if err != nil {
		t.Fatal(err)
	}

	there, _ := openZip(t, data, nil)

	return there
}

// The route handed out opens on the page with the aircraft its file holds.
func TestLinkTo(t *testing.T) {
	t.Parallel()

	link, err := LinkTo(theirFile(t, exampleDir, exampleFile), nil, 1, nil)
	if err != nil {
		t.Fatal(err)
	}

	there := openedBy(t, link)
	if len(there.flights) != 1 || there.flights[0].Routes[0].Craft == nil {
		t.Errorf("flights %d, or no aircraft", len(there.flights))
	}
}

// A route that only names its aircraft comes with it where SkyDemon's folder
// has it, and with the pilot's user waypoints by their names.
func TestLinkToWithWhatIsBesideIt(t *testing.T) {
	t.Parallel()

	const dir = "../flightplan/testdata/"

	file := theirFile(t, dir, "Meerane - Altenburg.flightplan")
	craft := theirFile(t, dir, "Diamond DA40D (D-EXXX).aircraft")

	plans, _, err := flightplan.ParseRoutes(bytes.NewReader(file.Data), nil)
	if err != nil {
		t.Fatal(err)
	}

	point := plans[0].Points[1]
	own := []userwaypoints.Waypoint{{Lat: point.Lat, Lon: point.Lon, Name: "Old mill"}}

	link, err := LinkTo(file, &craft, 1, own)
	if err != nil {
		t.Fatal(err)
	}

	there := openedBy(t, link)

	r := there.flights[0].Routes[0]
	if r.Craft == nil || !r.Craft.Head.Flies {
		t.Error("without its aircraft")
	}

	if got := there.pointOf(&r.Route.Points[1]); got.ID != "Old mill" {
		t.Errorf("the user waypoint is %+v", got)
	}

	// Without the aircraft's file, or with one that can't be read, it goes alone.
	for _, missing := range []*File{nil, {Name: craft.Name, Data: []byte("no XML")}} {
		link, err := LinkTo(file, missing, 1, nil)
		if err != nil {
			t.Fatal(err)
		}

		if r := openedBy(t, link).flights[0].Routes[0]; r.Craft != nil {
			t.Error("with an aircraft")
		}
	}
}

// Of a file of several, the route numbered comes with the others of its trip,
// and one that the file no longer has isn't another one.
func TestLinkToOfSeveral(t *testing.T) {
	t.Parallel()

	file := theirFile(t, "../flightplan/testdata/", "Kamenz - Rothenburg.flightplan")

	link, err := LinkTo(file, nil, 2, nil)
	if err != nil {
		t.Fatal(err)
	}

	here := New("")
	testOpen(t, here, file.Name, file.Data)

	there := openedBy(t, link)
	if len(there.flights) != len(here.trips[0].Head.Flights) {
		t.Errorf("%d flights, want the trip's", len(there.flights))
	}

	_, err = LinkTo(file, nil, len(here.flights)+1, nil)
	if !errors.Is(err, errNotIn) {
		t.Errorf("a number beyond: %v", err)
	}

	_, err = LinkTo(File{Name: "a.flightplan", Data: []byte("no XML")}, nil, 1, nil)
	if err == nil {
		t.Error("no file: no error")
	}
}
