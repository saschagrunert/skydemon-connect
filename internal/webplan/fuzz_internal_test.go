package webplan

import (
	"bytes"
	"maps"
	"math/rand/v2"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// FuzzSkyDemon opens any file, or one of the tests' with a few of its tags
// and attributes changed by the seed, and hands over each of its flights, as
// it is and as picked: nothing fails as a mistake of ours, and never does a
// file come out with anything else changed than what was picked.
func FuzzSkyDemon(f *testing.F) {
	all := encodings()
	names := slices.Sorted(maps.Keys(all))

	for i, one := range append(testFiles(f, routeExt), testFiles(f, aircraftExt)...) {
		f.Add([]byte(one.Text), "", uint8(0), uint64(i))
		f.Add(all[names[i%len(names)]](decorated(one.Text)), "65 %", uint8(1), uint64(0))
	}

	f.Add(simbriefFile(f, "ofp.json"), "", uint8(2), uint64(0))
	f.Add([]byte(asXML(f, simbriefFile(f, "ofp-ifr.json"))), "", uint8(1), uint64(0))
	f.Add([]byte(testRoute("", 1, "ABA", "AB", "BC")), "", uint8(0), uint64(0))
	f.Add(
		[]byte(testRoute(`<Aircraft Name="Glider"/><AircraftReference/><Aircraft/>`, 1, "AB")),
		"",
		uint8(1),
		uint64(0),
	)

	f.Fuzz(func(t *testing.T, data []byte, power string, aircraft uint8, seed uint64) {
		if seed != 0 {
			data = shuffled(data, seed)
		}

		p := New("dev")
		testFleet(t, p)

		before := slices.Clone(data)

		_, err := p.open(OpenArg{Name: "it"}, data)
		if err != nil {
			notInternal(t, err)

			return
		}

		opened := p.files[len(p.files)-1]
		if opened.Craft != nil {
			testFuzzKeep(t, p, opened)
		}

		level := int(seed % 100_000)
		testFuzzPage(t, p, &AircraftPageArg{LevelFt: &level})

		for _, flight := range p.flights {
			c := p.files[int(aircraft)%2].Craft
			for _, one := range []Picks{
				{Altitude: "", Power: "", Route: "", Aircraft: ""},
				{Altitude: "", Power: power, Route: "", Aircraft: ""},
				{Altitude: "", Power: "", Route: "", Aircraft: c.Head.ID},
				testEnd(flight, 0, Picks{Altitude: "", Power: "", Route: "", Aircraft: ""}),
				testEnd(flight, 1, Picks{Altitude: "", Power: "", Route: "", Aircraft: ""}),
				testEnd(flight, 1, Picks{Altitude: "", Power: power, Route: "", Aircraft: c.Head.ID}),
			} {
				testFuzzPick(t, p, flight.pick(one), one)
				testFuzzShift(t, flight.pick(one))
				testFuzzBack(t, p, flight, one)
				testFuzzReroute(t, p, flight, one)
			}

			testFuzzPage(t, p, &AircraftPageArg{Flight: flight.Head.ID, Power: power})
		}

		if !bytes.Equal(data, before) {
			t.Error("the pilot's file is changed")
		}
	})
}

// testFuzzBack has the way back of f made as want picks, and opens it.
func testFuzzBack(t *testing.T, p *Planner, f *flight, want Picks) {
	t.Helper()

	made, out, err := p.wayBack(
		WayBackArg{Flight: f.Head.ID, Picks: want, Departure: new(int64(testNow))},
	)
	if err != nil {
		notInternal(t, err)

		return
	}

	back := testOpen(t, New("dev"), made.Name, out)
	if len(back.Routes) != 1 || back.Back == nil {
		t.Errorf("%+v: %d routes, made here: %t", want, len(back.Routes), back.Back != nil)
	}
}

// testFuzzReroute has f as want picks changed: one point left out, one put in,
// and each leg but the first at an altitude of its own. It opens that.
func testFuzzReroute(t *testing.T, p *Planner, f *flight, want Picks) {
	t.Helper()

	arg := RerouteArg{Flight: f.Head.ID, Picks: want}

	was, err := p.sketch(arg)
	if err != nil {
		notInternal(t, err)

		return
	}

	arg.Points = slices.Clone(was.Points)
	if len(arg.Points) > minPoints {
		arg.Points = slices.Delete(arg.Points, 1, 2)
	}

	arg.Points = slices.Insert(arg.Points, 1, RoutePoint{
		Lat: 50.45089, Lon: 7.80507, Kind: PointRadioAid, LevelFt: 3500,
	})
	arg.Points[2].LevelFt, arg.Points[2].FlightLevel = 6500, true

	made, out, err := p.reroute(arg)
	if err != nil {
		notInternal(t, err)

		return
	}

	got := testOpen(t, New("dev"), made.Name, out)
	if len(got.Routes) != 1 || !got.Changed ||
		len(got.Routes[0].Route.Points) != len(arg.Points) {
		t.Errorf("%+v: %d routes, changed here: %t", want, len(got.Routes), got.Changed)
	}
}

// shuffled is an XML file with a few of its tags and attributes left out,
// doubled or changed, by the seed.
func shuffled(data []byte, seed uint64) []byte {
	r := rand.New(rand.NewPCG(seed, 0)) //nolint:gosec // the same again by the seed
	text := string(data)

	for range 1 + r.IntN(8) {
		tags := tokens.FindAllStringIndex(text, -1)
		if len(tags) == 0 {
			break
		}

		place := tags[r.IntN(len(tags))]
		tag := text[place[0]:place[1]]
		single := strings.HasSuffix(tag, "/>")

		switch all := attrs.FindAllStringIndex(tag, -1); {
		case single && r.IntN(3) == 0:
			tag = pickOne(r, "", tag+tag)
		case len(all) == 0 || r.IntN(5) == 0:
			tag += pickOne(
				r,
				`<!-- Level="1" <Route -->`,
				`<![CDATA[ <Route Level="1"> ]]>`,
				"a &lt; b",
				"<?x y?>",
				`<Extra Level="7" To="N505157.30 E0070833.90"/>`,
				`<Route/>`,
				`<WeightBalance/>`,
				`<Alternate To="N505157.30 E0070833.90"/>`,
				`<AircraftReference Name="Cessna 172" Registration="D-EYYY"/>`,
			)
		default:
			one := all[r.IntN(len(all))]
			attr := tag[one[0]:one[1]]
			name := attr[:strings.Index(attr, "=")+1]
			tag = tag[:one[0]] + pickOne(
				r,
				"",
				attr+attr,
				name+`"MSL"`,
				name+`'FL65'`,
				name+`"4500"`,
				name+`""`,
				name+`"-1"`,
				name+`"F"`,
				name+`"NaN"`,
				name+`"1e9"`,
				name+`"&#x141;&lt;'"`,
				" x:"+attr[1:],
				" Level = '3000'"+attr,
				name+`"Main Fuel Tank"`,
			) + tag[one[1]:]
		}

		text = text[:place[0]] + tag + text[place[1]:]
	}

	return []byte(text)
}

// pickOne is any of all.
func pickOne(r *rand.Rand, all ...string) string { return all[r.IntN(len(all))] }

// notInternal fails for an error that is a mistake of ours.
func notInternal(t *testing.T, err error) {
	t.Helper()

	if got := problemOf(err); got.Code == ProblemInternal || got.Code == ProblemGone {
		t.Errorf("%+v", got)
	}
}

// testEnd is want at the lowest altitude f is compared at, or, with highest 1,
// at the highest.
func testEnd(f *flight, highest int, want Picks) Picks {
	levels := comparedLevels(f, f.Routes[0], f.Routes[0].Craft)
	if len(levels) > 0 {
		want.Altitude = strconv.Itoa(levels[highest*(len(levels)-1)])
	}

	return want
}

// testFuzzShift checks that steps that are moved stay the same steps, and none
// is where no altitude can be.
func testFuzzShift(t *testing.T, picked *pick) {
	t.Helper()

	if picked.ShiftFt == 0 {
		return
	}

	was, moved := picked.Route.Route, picked.asRoute()
	own, _ := legLevels(picked.Flight, picked.Route)
	levels, _ := picked.levels()

	for i, ft := range levels {
		p := &moved.Points[i+1]

		if ft-own[i] != picked.ShiftFt || ft < 1 || ft > flightplan.MaxLevelFt ||
			p.LevelFt != ft && p.LevelFt != 0 || p.LevelAtEnd != was.Points[i+1].LevelAtEnd {
			t.Errorf("moved by %d: leg %d from %d to %d, %+v", picked.ShiftFt, i+1, own[i], ft, p)
		}
	}

	// So that the file, opened again, is planned at what was picked.
	if ft, _ := moved.PlannedLevel(); ft != picked.level() {
		t.Errorf("moved by %d: planned at %d, not %d", picked.ShiftFt, ft, picked.level())
	}
}

// testFuzzKeep keeps the aircraft of f and brings it back.
func testFuzzKeep(t *testing.T, p *Planner, f *opened) {
	t.Helper()

	kept, data, err := p.keep(AircraftArg{Aircraft: f.Craft.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	if len(data) > mostOf(FileAircraft) ||
		kept.Aircraft.Name == "" && kept.Aircraft.Registration == "" {
		// Too large with its head, or the route's own without a name.
		return
	}

	back, err := New("dev").restore(RestoreArg{Name: kept.Name}, data)
	if err != nil || back.Aircraft.ID != kept.Aircraft.ID {
		t.Errorf("%+v isn't %+v: %v", back.Aircraft, kept.Aircraft, err)
	}
}

// testFuzzPick hands what want picks, picked, over, and compares the file
// with the one it is made of.
func testFuzzPick(t *testing.T, p *Planner, picked *pick, want Picks) {
	t.Helper()

	got, out, err := p.skydemon(FlightArg{Flight: picked.Flight.Head.ID, Picks: want, Now: testNow})
	if err != nil {
		notInternal(t, err)

		return
	}

	was := picked.Route.Data
	if got.Same {
		if !bytes.Equal(out, was) {
			t.Errorf("%+v: it isn't the same", want)
		}

		return
	}

	if picked.Route.File.Head.Routes > 1 || picked.otherCraft() ||
		bytes.Contains(was, []byte("CDATA")) {
		// More is changed than told by the text alone: see planned.kept.
		return
	}

	before, after := charset.DecodeText(was), charset.DecodeText(out)

	if got.WholeAircraft && picked.Route.Head.Source == SourceSkyDemon &&
		picked.Route.File.Craft == nil {
		// All of it is as in its own file.
		reference := regexp.MustCompile(`(?s)<AircraftReference(?:"[^"]*"|'[^']*'|[^"'>])*/>`)
		if len(reference.FindAllString(before, -1)) != 1 {
			return
		}

		after = strings.Replace(after, string(picked.Craft.XML), "<craft>", 1)
		before = reference.ReplaceAllLiteralString(before, "<craft>")
	}

	anywhere := func(string) bool { return true }
	names := []string{"Level", "LevelChange", "CruiseProfile"}

	if a, b := without(before, anywhere, names...), without(after, anywhere, names...); a != b {
		t.Errorf("%+v: more changed:\n%q\nwas\n%q", want, b, a)
	}
}
