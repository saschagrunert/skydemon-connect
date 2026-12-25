package webplan

import (
	"bytes"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// testKeep keeps the aircraft of the ID.
func testKeep(t *testing.T, p *Planner, id string) (Kept, []byte) {
	t.Helper()

	kept, data, err := p.keep(AircraftArg{Aircraft: id})
	if err != nil {
		t.Fatal(err)
	}

	return kept, data
}

// An aircraft is kept as its own file, byte for byte, in whichever
// encoding, and is the same one when the page brings it back.
func TestKeep(t *testing.T) {
	t.Parallel()

	for _, f := range testFiles(t, aircraftExt) {
		for name, encode := range encodings() {
			data := encode(f.Text)
			p := New("dev")
			opened := testOpen(t, p, "opened.aircraft", data)

			if opened.Craft.Head.Kept != KeptNo {
				t.Errorf("%s in %s is kept before", f.Name, name)
			}

			kept, out := testKeep(t, p, opened.Craft.Head.ID)
			if kept.Name != f.Name || !bytes.Equal(out, data) || kept.Aircraft.Kept != KeptSame ||
				opened.Craft.Head.Kept != KeptSame || len(kept.List.Aircraft) != 1 {
				t.Errorf("%s in %s: %+v", f.Name, name, kept)
			}

			later := New("dev")

			back, err := later.restore(RestoreArg{Name: kept.Name}, out)
			if err != nil || back.Aircraft.ID != kept.Aircraft.ID || back.Name != kept.Name ||
				back.Aircraft.File != nil || back.Aircraft.Kept != KeptSame {
				t.Errorf("%s in %s, brought back: %+v, %v", f.Name, name, back, err)
			}
		}
	}
}

// One a route holds is kept as a file of its own, which has all of it, and
// is the same as that file.
func TestKeepOfRoute(t *testing.T) {
	t.Parallel()

	for _, f := range testFiles(t, routeExt) {
		for name, encode := range encodings() {
			p := New("dev")

			opened := testOpen(t, p, f.Name, encode(decorated(f.Text)))
			if opened.Craft == nil {
				continue
			}

			kept, out := testKeep(t, p, opened.Craft.Head.ID)

			got, err := flightplan.ParseAircraft(bytes.NewReader(out))
			if err != nil || got.Aircraft != opened.Craft.Plane.Aircraft ||
				!strings.HasPrefix(string(out), charset.UTF8BOM) {
				t.Errorf("%s in %s: %+v, %v", f.Name, name, got, err)
			}

			file := testOpen(t, p, kept.Name, out)
			if file.Craft.Head.ID != opened.Craft.Head.ID || file.Craft.Head.Kept != KeptSame {
				t.Errorf(
					"%s in %s: %+v, held as %+v",
					f.Name,
					name,
					file.Craft.Head,
					opened.Craft.Head,
				)
			}
		}
	}
}

// Another version of an aircraft takes the place of the one kept, once the
// pilot says so; another aircraft doesn't, whatever its name is as a file.
func TestKeepVersions(t *testing.T) {
	t.Parallel()

	text := testFiles(t, aircraftExt)[0].Text
	named := func(name, weight string) []byte {
		doc, err := readDocument([]byte(text))
		if err != nil {
			t.Fatal(err)
		}

		out, err := doc.with([]edit{
			{From: doc.root.attr("Name").From, To: doc.root.attr("Name").To, Text: name},
			{
				From: doc.root.attr("MaximumWeight").From,
				To:   doc.root.attr("MaximumWeight").To,
				Text: weight,
			},
		})
		if err != nil {
			t.Fatal(err)
		}

		return out
	}

	p := New("dev")
	first := testOpen(t, p, "1", named("C172/A", "1000"))
	kept, _ := testKeep(t, p, first.Craft.Head.ID)

	// The file before is closed by it, the one kept isn't.
	second := testOpen(t, p, "2", named("C172/A", "1100"))
	if second.Craft.Head.Kept != KeptOther || len(p.files) != 1 || p.kept[0].Plane.MaxKg != 1000 {
		t.Errorf("the second is %s, %v is kept", second.Craft.Head.Kept, p.kept[0].Plane.MaxKg)
	}

	newer, _ := testKeep(t, p, second.Craft.Head.ID)
	if newer.Name != kept.Name || len(p.kept) != 1 || p.kept[0].Plane.MaxKg != 1100 ||
		second.Craft.Head.Kept != KeptSame {
		t.Errorf("%+v, then %+v", kept, newer)
	}

	// As a file it has the same name.
	other := testOpen(t, p, "3", named("C172-A", "1000"))

	third, _ := testKeep(t, p, other.Craft.Head.ID)
	if kept.Name != "C172-A (D-EYYY).aircraft" || third.Name != "C172-A (D-EYYY) 2.aircraft" ||
		len(p.kept) != 2 {
		t.Errorf("%q, then %q", kept.Name, third.Name)
	}

	list, err := p.forget(AircraftArg{Aircraft: second.Craft.Head.ID})
	if err != nil || second.Craft.Head.Kept != KeptNo || len(p.kept) != 1 ||
		len(list.Aircraft) != 2 {
		t.Errorf("%+v, %v", list.Aircraft, err)
	}

	_, err = p.forget(AircraftArg{Aircraft: second.Craft.Head.ID})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("forgotten twice: %v", err)
	}

	_, _, err = p.keep(AircraftArg{Aircraft: "none"})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("none kept: %v", err)
	}
}

// What the page brings back that isn't an aircraft is told.
func TestRestoreProblems(t *testing.T) {
	t.Parallel()

	aircraft := testFiles(t, aircraftExt)[0].Text

	for data, want := range map[string]ProblemCode{
		"":                             ProblemEmpty,
		"x":                            ProblemNotSkyDemon,
		testFiles(t, routeExt)[0].Text: ProblemNotSkyDemon,
		aircraft[:len(aircraft)-20]:    ProblemDamaged,
		aircraft + strings.Repeat(" ", flightplan.MaxFile): ProblemTooLarge,
	} {
		p := New("dev")

		_, err := p.restore(RestoreArg{Name: "it"}, []byte(data))
		if got := problemOf(err); got.Code != want || got.File != "it" || len(p.kept) > 0 {
			t.Errorf("%.20q: %+v, want %s", data, got, want)
		}
	}
}

// An aircraft made of a SimBrief plan is told by its name, and so is each
// file it is put into.
func TestSimulatorOnly(t *testing.T) {
	t.Parallel()

	files := testFiles(t, aircraftExt)
	p := New("dev")
	testFleet(t, p)

	made := testOpen(t, p, "made.aircraft", []byte(strings.Replace(
		files[0].Text, `Name="Cessna 172"`, `Name="C172 `+simOnly+`"`, 1)))
	if !made.Craft.Head.SimulatorOnly || p.files[0].Craft.Head.SimulatorOnly {
		t.Errorf("%+v", made.Craft.Head)
	}

	routes := testFiles(t, routeExt)
	f := testOpen(t, p, routes[0].Name, []byte(routes[0].Text))

	got, _, err := p.skydemon(FlightArg{Flight: f.Head.Flights[0], Picks: Picks{
		Altitude: "", Power: "", Route: "", Aircraft: made.Craft.Head.ID,
	}, Now: testNow})
	if err != nil || !got.SimulatorOnly || !strings.HasSuffix(got.Name, simOnly+routeExt) {
		t.Errorf("%+v, %v", got, err)
	}

	if !slices.ContainsFunc(
		p.listing().Aircraft,
		func(a Aircraft) bool { return a.SimulatorOnly },
	) {
		t.Error("the list doesn't say so")
	}
}
