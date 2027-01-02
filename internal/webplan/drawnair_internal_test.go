package webplan

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// drawnAirOf is what is drawn behind the first flight of p.
func drawnAirOf(tb testing.TB, p *Planner, picks Picks, air *Air, minutes int) DrawnAir {
	tb.Helper()

	got, err := p.drawnAir(DrawnAirArg{
		Flight: p.flights[0].Head.ID, Picks: picks, Air: air, Minutes: minutes,
	})
	if err != nil {
		tb.Fatal(err)
	}

	return got
}

// darkText is the night of got in short, e.g. "10-55 dusk, 55-60 night, sunset
// 19:44Z at 10".
func darkText(got *DrawnAir) string {
	parts := make([]string, 0, len(got.Dark)+len(got.Turns))

	for _, one := range got.Dark {
		name := "dusk"
		if one.Deep {
			name = "night"
		}

		parts = append(parts, fmt.Sprintf("%d-%d %s", one.From, one.To, name))
	}

	for _, one := range got.Turns {
		name := "sunset"
		if one.Rises {
			name = "sunrise"
		}

		clock := time.UnixMilli(one.At).UTC().Format("15:04")
		parts = append(parts, fmt.Sprintf("%s %sZ at %d", name, clock, one.Min))
	}

	return strings.Join(parts, ", ")
}

// The example takes 41 minutes, from sunset at 19:48Z to one at 19:38Z, and
// from sunrise at 03:18Z to one at 03:16Z. On its way there it is in between.
func TestDrawnNight(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})

	for _, tc := range []struct {
		off     time.Time
		minutes int
		want    string
	}{
		{exampleAt(14, 0), 60, ""},
		{exampleAt(19, 0), 0, "39-42 dusk, sunset 19:39Z at 39"},
		{exampleAt(19, 0), 60, "39-60 dusk, sunset 19:39Z at 39"},
		// It stays above the destination, where the civil twilight ends at 20:22Z.
		{exampleAt(19, 0), 120, "39-83 dusk, 83-120 night, sunset 19:39Z at 39"},
		{exampleAt(22, 0), 60, "0-60 night"},
		{exampleAt(3, 0), 60, "0-18 dusk, sunrise 03:17Z at 18"},
	} {
		p.flights[0].Routes[0].Head.OffBlocks = new(tc.off.UnixMilli())

		got := drawnAirOf(t, p, Picks{}, nil, tc.minutes)
		if text := darkText(&got); text != tc.want {
			t.Errorf("at %v for %d min: %q", tc.off, tc.minutes, text)
		}
	}

	// As long as it takes as picked.
	p.flights[0].Routes[0].Head.OffBlocks = new(exampleAt(19, 0).UnixMilli())
	slow := Picks{Power: "55 %", Altitude: "8500"}

	if got := drawnAirOf(t, p, slow, nil, 0); got.Dark[0].To != 43 {
		t.Errorf("slower: %s", darkText(&got))
	}

	// Nobody knows it without a time to leave.
	p.flights[0].Routes[0].Head.OffBlocks = nil

	if got := drawnAirOf(t, p, Picks{}, nil, 24*minutesPerHour); darkText(&got) != "" {
		t.Errorf("without a time: %s", darkText(&got))
	}
}

func TestDrawnNightLongest(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	p.flights[0].Routes[0].Head.OffBlocks = new(exampleAt(14, 0).UnixMilli())

	got := drawnAirOf(t, p, Picks{}, nil, 1<<40)
	if last := got.Dark[len(got.Dark)-1]; last.To > longestDrawn || len(got.Turns) != 4 {
		t.Errorf("%s", darkText(&got))
	}
}

// A flight of days has its night to its end, also beyond what is drawn of any
// other: one of 63 hours, from Germany to the south of Chile, is in its third
// night from hour 54 on.
func TestDrawnNightOfDays(t *testing.T) {
	t.Parallel()

	p := New("test")
	testOpen(t, p, "far.flightplan", wideFile(t, 2))
	p.flights[0].Routes[0].Head.OffBlocks = new(exampleAt(16, 0).UnixMilli())

	minutes := *planOf(t, p, 0, Picks{}).Flown.Minutes
	got := drawnAirOf(t, p, Picks{}, nil, 0)

	if last := got.Dark[len(got.Dark)-1]; minutes != 3793 || !last.Deep ||
		last.From != 3238 || last.To != minutes {
		t.Errorf("%d min: %s", minutes, darkText(&got))
	}
}

// skyIn is the air of the first flight of p as in airIn, with an answer changed.
func skyIn(
	tb testing.TB, p *Planner, off time.Time, change func([]map[string]any) any,
) *Air {
	tb.Helper()

	id, now := p.flights[0].Head.ID, exampleAt(10, 42)
	asked := askedFor(tb, p, 0, map[string]int64{id: off.UnixMilli()}, now)

	r, err := requestOf(*asked.URL)
	if err != nil {
		tb.Fatal(err)
	}

	places := placesIn(r, fresh)
	change(places)

	got, err := p.winds(WindsArg{URL: *asked.URL, Status: http200, Got: now.UnixMilli()},
		answerJSONOf(tb, places))
	if err != nil {
		tb.Fatal(err)
	}

	return &Air{Winds: got.ID, Departure: asked.Departures[id]}
}

// allValues has one value for every hour of a name.
func allValues(name string, value any) func([]map[string]any) any {
	return eachList(
		name,
		func(values []any) []any { return slices.Repeat([]any{value}, len(values)) },
	)
}

func TestDrawnClouds(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})

	if got := drawnAirOf(t, p, Picks{}, nil, 60); len(got.Clouds)+len(got.Zero.NM) != 0 {
		t.Errorf("in still air: %+v", got)
	}

	air := skyIn(t, p, exampleAt(14, 0), twice(
		allValues(levelCover+"850hPa", 50), allValues(levelCover+"825hPa", 101)))
	got := drawnAirOf(t, p, Picks{}, air, 60)
	dist := planOf(t, p, 0, Picks{}).Flown.Dist

	// One band of the two levels, all the way.
	from := 0.0
	for _, one := range got.Clouds {
		if one.From != from || one.To <= one.From ||
			one.Base < 4300 || one.Base > 4700 || one.Top < 5900 || one.Top > 6500 {
			t.Errorf("%+v after %.1f NM", one, from)
		}

		from = one.To
	}

	if from != tenth(dist) || len(got.Clouds) < 2 {
		t.Errorf("clouds to %.1f of %.1f NM", from, dist)
	}

	if len(got.Zero.NM) != len(got.Clouds) || len(got.Zero.Ft) != len(got.Clouds) ||
		*got.Zero.Ft[0] != 9843 {
		t.Errorf("%+v", got.Zero)
	}

	// Of an hour it is the nearest: the clouds go at 15:00Z.
	air = skyIn(t, p, exampleAt(14, 0), eachList(levelCover+"850hPa", func(all []any) []any {
		for i := range all {
			all[i] = 0
			if i < 5 {
				all[i] = 100
			}
		}

		return all
	}))

	got = drawnAirOf(t, p, Picks{}, air, 60)
	if last := got.Clouds[len(got.Clouds)-1].To; last < 0.6*dist || last > 0.85*dist {
		t.Errorf("until 14:30Z to %.1f of %.1f NM", last, dist)
	}

	// They end where the flight is then, to a piece of its way, and not where
	// the next place of the forecast begins.
	picked, err := p.pickOf(p.flights[0].Head.ID, Picks{}, air)
	if err != nil {
		t.Fatal(err)
	}

	flown, err := sumsOf(picked)
	if err != nil {
		t.Fatal(err)
	}

	const halfHour = 30

	then := nmAt(flown.Flown.moments(), halfHour)
	if last := got.Clouds[len(got.Clouds)-1].To; last < then-pieceNM || last > then+pieceNM {
		t.Errorf("until 14:30Z to %.1f NM, at %.1f NM then", last, then)
	}

	_, err = p.drawnAir(DrawnAirArg{Flight: "t9", Picks: Picks{}, Air: nil, Minutes: 1})
	if code := problemOf(err).Code; code != ProblemGone {
		t.Errorf("%s", code)
	}

	_, err = p.drawnAir(DrawnAirArg{
		Flight: p.flights[0].Head.ID, Picks: Picks{}, Minutes: 1,
		Air: &Air{Winds: "w9", Departure: exampleAt(14, 0).UnixMilli()},
	})
	if code := problemOf(err).Code; code != ProblemWindGone {
		t.Errorf("%s", code)
	}
}

func TestCloudBands(t *testing.T) {
	t.Parallel()

	levels := func(covers ...float64) []cloudLevel {
		out := make([]cloudLevel, 0, len(covers))
		for i, cover := range covers {
			out = append(out, cloudLevel{Ft: float64(1000 * (i + 1)), Cover: cover})
		}

		return out
	}

	band := func(base, top int) CloudBand { return CloudBand{From: 0, To: 0, Base: base, Top: top} }

	for name, tc := range map[string]struct {
		levels []cloudLevel
		ground *float64
		want   []CloudBand
	}{
		"none":              {levels(0, 49, 0), nil, nil},
		"one in the middle": {levels(0, 50, 0), nil, []CloudBand{band(1500, 2500)}},
		"the lowest":        {levels(100, 0), nil, []CloudBand{band(500, 1500)}},
		"the highest":       {levels(0, 100), nil, []CloudBand{band(1500, 2500)}},
		"two as one, and one": {
			levels(0, 60, 90, 0, 80, 0), nil, []CloudBand{band(1500, 3500), band(4500, 5500)},
		},
		"below the ground": {levels(100, 0, 100, 0), new(1200.0), []CloudBand{band(2500, 3500)}},
		"at the ground":    {levels(0, 100, 0), new(1800.0), []CloudBand{band(1800, 2500)}},
		"a single level":   {levels(100), nil, []CloudBand{band(1000, 1000)}},
	} {
		air := cloudsAt{GroundFt: tc.ground, ZeroFt: nil, Levels: tc.levels}
		if got := air.bands(); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// What is missing of the clouds, or can't be, is left out, and only a list that
// isn't as long as the hours is refused.
func TestCloudsRead(t *testing.T) {
	t.Parallel()

	const cover = levelCover + "850hPa"

	r, err := requestOf(exampleURL)
	if err != nil {
		t.Fatal(err)
	}

	short := func(all []any) []any { return all[1:] }
	most := len(r.Levels)

	for name, tc := range map[string]struct {
		change func([]map[string]any) any
		levels int
		zero   bool
		ok     bool
	}{
		"all there":              {eachList(cover, firstValue(100)), most, true, true},
		"more than all":          {eachList(cover, firstValue(105)), most, true, true},
		"far more than all":      {eachList(cover, firstValue(106)), most - 1, true, true},
		"less than none":         {eachList(cover, firstValue(-1)), most - 1, true, true},
		"null":                   {eachList(cover, firstValue(nil)), most - 1, true, true},
		"another unit":           {unitOfAll(cover, "okta"), most - 1, true, true},
		"no height":              {withoutLevels(850), most - 1, true, true},
		"a level below another":  {eachList(levelHeight+"850hPa", firstValue(0)), most - 1, true, true},
		"covers too short":       {eachList(cover, short), 0, false, false},
		"no 0 °C":                {eachList(groundZero, firstValue(nil)), most, false, true},
		"0 °C too high":          {eachList(groundZero, firstValue(40001)), most, false, true},
		"0 °C in another unit":   {unitOfAll(groundZero, "ft"), most, false, true},
		"0 °C of too few hours":  {eachList(groundZero, short), 0, false, false},
		"heights of fewer hours": {eachList(levelHeight+"850hPa", short), 0, false, false},
	} {
		places := placesIn(r, fresh)
		tc.change(places)

		got := emptyWinds(r)

		err := got.read(answerJSONOf(t, places))
		if (err == nil) != tc.ok {
			t.Errorf("%s: %v", name, err)
		}

		if err != nil {
			continue
		}

		if one := got.Clouds[r.Corners[0]][0]; len(one.Levels) != tc.levels ||
			(one.ZeroFt != nil) != tc.zero {
			t.Errorf("%s: %d levels, %v", name, len(one.Levels), one.ZeroFt)
		}
	}
}

func TestZeroAboveGround(t *testing.T) {
	t.Parallel()

	const far = 3000 / position.FeetToMeters

	for _, tc := range []struct {
		zero, ground *float64
		want         *int
	}{
		{nil, new(100.0), nil},
		{new(far), nil, new(9843)},
		{new(far), new(100.0), new(9843)},
		{new(far), new(far), nil},
	} {
		air := cloudsAt{GroundFt: tc.ground, ZeroFt: tc.zero, Levels: nil}
		if got := air.zero(); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%+v: %v", tc, got)
		}
	}
}

// The clouds are left out where the wind alone counts for enough.
func TestCloudsForFewPlaces(t *testing.T) {
	t.Parallel()

	r, err := requestOf(exampleURL)
	if err != nil {
		t.Fatal(err)
	}

	// Of 14 levels there are 64 values.
	for places, want := range map[int]bool{1: true, 46: true, 47: false, mostWindCorners: false} {
		r.Corners = make([]corner, 0, places)
		for i := range places {
			r.Corners = append(r.Corners, corner{Lat: 100, Lon: i})
		}

		address := r.url()
		if got := strings.Contains(address, levelCover) &&
			strings.Contains(address, groundZero+","+groundCode+","+groundCAPE); got != want {
			t.Errorf("%d places: %t", places, got)
		}

		read, err := requestOf(address)
		if err != nil || !reflect.DeepEqual(read, r) {
			t.Errorf("%d places: %+v, %v", places, read, err)

			continue
		}

		// Its answer does without them.
		got := emptyWinds(r)

		err = got.read(answerJSONOf(t, placesIn(r, fresh)))
		if err != nil {
			t.Errorf("%d places: %v", places, err)
		}
	}
}
