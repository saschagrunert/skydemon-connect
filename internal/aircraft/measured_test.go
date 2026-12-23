package aircraft_test

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
)

// measuredJSON is a cruise measured, as the EFB app sends it.
const measuredJSON = `{"title":"Test Trainer 172","levels":[` +
	`{"altFt":5500,"kt":118.24,"gph":8.196,"minutes":12},` +
	`{"altFt":2500,"kt":112,"gph":8.9,"minutes":6}]}`

// parseMeasured is the Measured of js, which must pass.
func parseMeasured(t *testing.T, js string) *aircraft.Measured {
	t.Helper()

	m, err := aircraft.ParseMeasured([]byte(js))
	if err != nil {
		t.Fatalf("%v of %s", err, js)
	}

	return m
}

// level is a level measured at altFt, at kt.
func level(altFt, kt float64) aircraft.Level {
	return aircraft.Level{AltFt: altFt, Kt: kt, GPH: 8, Minutes: 10}
}

// A cruise measured is read as the EFB app sends it, rounded, its title
// cleaned as the aircraft's.
func TestParseMeasured(t *testing.T) {
	t.Parallel()

	got := parseMeasured(t, strings.Replace(measuredJSON, "Trainer 172", `Trainer\n 172`, 1))
	if got.Title != "Test Trainer 172" || !slices.Equal(got.Levels, []aircraft.Level{
		{AltFt: 5500, Kt: 118.2, GPH: 8.2, Minutes: 12},
		{AltFt: 2500, Kt: 112, GPH: 8.9, Minutes: 6},
	}) {
		t.Errorf("%+v", got)
	}

	want := "5,500 ft: 118 kt true, 31.0 L/h (8.2 gal/h), over 12 min; " +
		"2,500 ft: 112 kt true, 33.7 L/h (8.9 gal/h), over 6 min"
	if got.Text() != want {
		t.Errorf("%s, want %s", got.Text(), want)
	}
}

// What can't be a cruise measured is refused with why.
func TestParseMeasuredInvalid(t *testing.T) {
	t.Parallel()

	one := func(fields string) string { return `{"title":"T","levels":[{` + fields + `}]}` }
	many := strings.TrimSuffix(strings.Repeat(`{"altFt":1,"kt":100,"gph":8,"minutes":5},`,
		aircraft.MaxLevels+1), ",")

	for _, tc := range []struct{ body, want string }{
		{"", "the request isn't the EFB app's"},
		{measuredJSON + "{}", "the request isn't the EFB app's: more after it"},
		{`{"title":"T","levels":[],"more":1}`, "the request isn't the EFB app's"},
		{`{"title":" ","levels":[]}`, "the sim gives no title of the aircraft"},
		{`{"title":"T","levels":[]}`, "no cruise measured"},
		{`{"title":"T","levels":[` + many + `]}`, "more than 8 levels measured"},
		{one(`"altFt":-100,"kt":100,"gph":8,"minutes":5`), "a cruise measured is out of range"},
		{one(`"altFt":1e6,"kt":100,"gph":8,"minutes":5`), "a cruise measured is out of range"},
		{one(`"altFt":5000,"kt":0,"gph":8,"minutes":5`), "a cruise measured is out of range"},
		{one(`"altFt":5000,"kt":2000,"gph":8,"minutes":5`), "a cruise measured is out of range"},
		{one(`"altFt":5000,"kt":100,"gph":0,"minutes":5`), "a cruise measured is out of range"},
		{one(`"altFt":5000,"kt":100,"gph":1e5,"minutes":5`), "a cruise measured is out of range"},
		{one(`"altFt":5000,"kt":100,"gph":8,"minutes":0`), "a cruise measured is out of range"},
		{one(`"altFt":5000,"kt":100,"gph":8,"minutes":1e5`), "a cruise measured is out of range"},
	} {
		_, err := aircraft.ParseMeasured([]byte(tc.body))
		if !errors.Is(err, aircraft.ErrInvalid) || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v, want %s", tc.body, err, tc.want)
		}
	}
}

// A level measured replaces the one before at about its altitude, of the
// same aircraft only; the ones measured longest ago go first, and so do
// the aircraft.
func TestKeepMeasured(t *testing.T) {
	t.Parallel()

	kept := aircraft.KeepMeasured(nil, &aircraft.Measured{
		Title: "A", Levels: []aircraft.Level{level(5500, 118), level(2500, 110)},
	})
	kept = aircraft.KeepMeasured(kept, &aircraft.Measured{
		Title: "B", Levels: []aircraft.Level{level(5500, 90)},
	})
	kept = aircraft.KeepMeasured(kept, &aircraft.Measured{
		Title: "A", Levels: []aircraft.Level{level(5700, 121), level(9000, 125)},
	})

	if len(kept) != 2 || kept[0].Title != "A" || kept[1].Title != "B" ||
		!slices.Equal(kept[0].Levels, []aircraft.Level{
			level(5700, 121), level(9000, 125), level(2500, 110),
		}) || !slices.Equal(kept[1].Levels, []aircraft.Level{level(5500, 90)}) {
		t.Errorf("%+v", kept)
	}

	for i := range 10 {
		kept = aircraft.KeepMeasured(kept, &aircraft.Measured{
			Title: "A", Levels: []aircraft.Level{level(float64(10000+i*1000), 130)},
		})
	}

	if got := kept[0].Levels; len(got) != aircraft.MaxLevels || got[0].AltFt != 19000 ||
		got[aircraft.MaxLevels-1].AltFt != 12000 {
		t.Errorf("%+v", got)
	}

	for i := range 60 {
		kept = aircraft.KeepMeasured(kept, &aircraft.Measured{
			Title: strconv.Itoa(i), Levels: []aircraft.Level{level(5000, 100)},
		})
	}

	if len(kept) != 50 || kept[0].Title != "59" {
		t.Errorf("%d, first %s", len(kept), kept[0].Title)
	}
}

// Of the levels of one flight, the shortest go first beyond MaxLevels, not
// the highest.
func TestKeepMeasuredLongest(t *testing.T) {
	t.Parallel()

	flown := &aircraft.Measured{Title: "A"}
	for i := range aircraft.MaxLevels {
		flown.Levels = append(flown.Levels, level(float64(4000+i*1000), 118))
	}

	flown.Levels[1].Minutes = 5
	flown.Levels[aircraft.MaxLevels-1].Minutes = 120

	kept := aircraft.KeepMeasured(nil, flown)
	kept = aircraft.KeepMeasured(kept, &aircraft.Measured{
		Title: "A", Levels: []aircraft.Level{level(2000, 110)},
	})

	last := aircraft.MaxLevels - 1
	want := slices.Concat([]aircraft.Level{level(2000, 110), flown.Levels[last], flown.Levels[0]},
		flown.Levels[2:last])

	if !slices.Equal(kept[0].Levels, want) {
		t.Errorf("%+v, not %+v", kept[0].Levels, want)
	}
}

// Of levels at about one altitude, which another package may send at once or
// a file edited by hand have, one is kept, the longest of a flight, and one
// goes into the aircraft made.
func TestMeasuredApart(t *testing.T) {
	t.Parallel()

	long := level(5600, 118)
	long.Minutes = 30
	levels := []aircraft.Level{level(5500, 60), long, level(5850, 125), level(5500, 60)}

	kept := aircraft.KeepMeasured(nil, &aircraft.Measured{Title: "A", Levels: levels})
	if got := kept[0].Levels; !slices.Equal(got, []aircraft.Level{long}) {
		t.Errorf("%+v", got)
	}

	p := aircraft.New(parse(t, pistonJSON), nil)
	p.SetMeasured(levels)

	if got := p.Report("").Measured; len(got) != 2 {
		t.Errorf("%q", got)
	}
}

// What is kept is read as written, far below MaxMeasured, but for an
// aircraft edited to what can't be; a text that is no list is an error.
func TestKeptFile(t *testing.T) {
	t.Parallel()

	kept := aircraft.KeepMeasured(nil, parseMeasured(t, measuredJSON))
	kept = aircraft.KeepMeasured(kept, &aircraft.Measured{
		Title: "B", Levels: []aircraft.Level{level(5500, 90)},
	})

	text, err := aircraft.MarshalKept(kept)
	if err != nil {
		t.Fatal(err)
	}

	got, err := aircraft.ParseKept(text)
	if err != nil || len(got) != 2 || got[0].Title != "B" || got[1].Title != "Test Trainer 172" ||
		!slices.Equal(got[1].Levels, kept[1].Levels) {
		t.Errorf("%+v, %v of %s", got, err, text)
	}

	got, err = aircraft.ParseKept(strings.Replace(text, `"kt":90`, `"kt":-90`, 1))
	if err != nil || len(got) != 1 || got[0].Title != "Test Trainer 172" {
		t.Errorf("edited: %+v, %v", got, err)
	}

	for _, none := range []string{"", "off", "{}"} {
		_, err := aircraft.ParseKept(none)
		if err == nil {
			t.Errorf("%q: no error", none)
		}
	}

	var full []aircraft.Measured

	for i := range 50 {
		one := &aircraft.Measured{Title: fmt.Sprintf("%0100d", i)}
		for j := range aircraft.MaxLevels {
			one.Levels = append(one.Levels, aircraft.Level{
				AltFt: float64(90000 + j*1000), Kt: 999.9, GPH: 12345.67, Minutes: 2880,
			})
		}

		full = aircraft.KeepMeasured(full, one)
	}

	text, err = aircraft.MarshalKept(full)
	if err != nil || len(text) > aircraft.MaxMeasured {
		t.Errorf("%d bytes, %v", len(text), err)
	}
}

// The levels measured are the profile's cruise, from the lowest up, instead
// of the sim's design cruise, the one measured longest its own figures, and
// the report says so; without any, nothing changes.
func TestSetMeasured(t *testing.T) {
	t.Parallel()

	p := aircraft.New(parse(t, pistonJSON), nil)
	before := string(p.XML())

	p.SetMeasured(nil)

	if string(p.XML()) != before || len(p.Report("").Measured) != 0 {
		t.Error("changed without levels")
	}

	p.SetMeasured(append(parseMeasured(t, measuredJSON).Levels, level(11500, 121)))

	for _, want := range []string{
		`<CruiseProfile Name="MSFS measured" AirspeedType="True" FuelBurn="31.040377" ` +
			`IndicatedAirspeed="118.200000" Airspeed="118.200000">` + "\r\n" +
			`      <Entry Level="2500" Airspeed="112.000000" FuelBurn="33.690165" />` + "\r\n" +
			`      <Entry Level="5500" Airspeed="118.200000" FuelBurn="31.040377" />` + "\r\n" +
			`      <Entry Level="11500" Airspeed="121.000000" FuelBurn="30.283294" />` + "\r\n" +
			`    </CruiseProfile>`,
		`ServiceCeiling="11500"`,
		`<DescentProfile Fpm="-500.000000" IndicatedAirspeed="106.486486" FuelBurn="31.040377" />`,
	} {
		if !strings.Contains(string(p.XML()), want) {
			t.Errorf("no %s in %s", want, p.XML())
		}
	}

	r := p.Report("")
	if len(r.Measured) != 3 ||
		r.Measured[1] != "5,500 ft: 118 kt true, 31.0 L/h (8.2 gal/h), over 12 min" {
		t.Errorf("%q", r.Measured)
	}

	all := strings.Join(slices.Concat(r.FromSim, r.Defaults, r.Handbook), "\n")
	if strings.Contains(all, "design cruise") || strings.Contains(all, "MSFS estimate") ||
		!strings.Contains(all, "the climb and descent performance, for the placeholders") ||
		!strings.Contains(all, "climb speed 74 kt") {
		t.Errorf("%s", all)
	}
}
