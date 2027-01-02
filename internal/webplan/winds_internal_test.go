package webplan

import (
	"bytes"
	"encoding/json/v2"
	"maps"
	"math"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// weather is a made-up wind: where it is from and its speed at a position,
// an altitude and a time.
type weather func(lat, lon, ft float64, at time.Time) (deg, kt float64)

// fresh is a wind from the west, stronger with the altitude.
func fresh(_, _, ft float64, _ time.Time) (float64, float64) { return 260, 10 + ft/500 }

// placesIn are what Open-Meteo would answer to r in a wind: the altitudes of
// its levels rise by the hour and fall to the east, as the weather's do. At
// the ground it gets warmer by a degree an hour, and stays dry.
func placesIn(r *request, blows weather) []map[string]any {
	out := make([]map[string]any, 0, len(r.Corners))

	for _, c := range r.Corners {
		lat, lon := c.degrees()
		units, hourly := map[string]string{"time": "unixtime"}, map[string][]any{}

		for hour := range r.hours() {
			when := r.First.Add(time.Duration(hour) * time.Hour)
			hourly["time"] = append(hourly["time"], when.Unix())

			from, speed := blows(lat, lon, 0, when)

			for name, value := range map[string]float64{
				groundTemp: 18 + when.Sub(exampleAt(14, 0)).Hours(), groundQNH: 1023,
				groundSpeed: speed, groundDirection: from, groundRain: 0, groundZero: 3000,
				groundCode: 3, groundCAPE: 0,
			} {
				units[name] = groundUnits()[name]
				hourly[name] = append(hourly[name], value)
			}

			for _, hPa := range r.Levels {
				height := standardFt(hPa) + 30*when.Sub(exampleNow()).Hours() - 40*(lon-8)
				from, speed := blows(lat, lon, height, when)

				for _, one := range []struct {
					name, unit string
					value      float64
				}{
					{windSpeed, "kn", speed},
					{windDirection, "°", from},
					{levelHeight, "m", height * position.FeetToMeters},
					{levelCover, "%", 0},
				} {
					name := one.name + pressureName(hPa)
					units[name], hourly[name] = one.unit, append(hourly[name], one.value)
				}
			}
		}

		out = append(out, map[string]any{
			"latitude": lat + 0.1, "longitude": lon - 0.2, "elevation": 100, "timezone": "GMT",
			"hourly_units": units, "hourly": hourly,
		})
	}

	return out
}

// groundUnits are those of the values at the ground.
func groundUnits() map[string]string {
	return map[string]string{
		groundTemp: "°C", groundQNH: "hPa", groundSpeed: "kn", groundDirection: "°",
		groundRain: "mm", groundZero: "m", groundLow: "%", groundCode: "wmo code",
		groundCAPE: "J/kg",
	}
}

// emptyWinds are those of r before an answer is read.
func emptyWinds(r *request) *winds {
	return &winds{
		Asked: r, Corners: map[corner][]profile{}, Ground: map[corner]*ground{},
		Clouds: map[corner][]cloudsAt{},
	}
}

// answerTo is what Open-Meteo would answer to an address in a wind.
func answerTo(tb testing.TB, address string, blows weather) []byte {
	tb.Helper()

	r, err := requestOf(address)
	if err != nil {
		tb.Fatal(err)
	}

	return answerJSONOf(tb, placesIn(r, blows))
}

// answerJSONOf is an answer of places: a list, but for a single one.
func answerJSONOf(tb testing.TB, places []map[string]any) []byte {
	tb.Helper()

	var all any = places
	if len(places) == 1 {
		all = places[0]
	}

	b, err := json.Marshal(all, json.Deterministic(true))
	if err != nil {
		tb.Fatal(err)
	}

	return b
}

// askedFor is what p asks for of its n-th flight.
func askedFor(
	tb testing.TB, p *Planner, n int, departures map[string]int64, now time.Time,
) WindsRequest {
	tb.Helper()

	got, err := p.windsRequest(WindsRequestArg{
		Flight: p.flights[n].Head.ID, Departures: departures, Now: now.UnixMilli(),
	})
	if err != nil {
		tb.Fatal(err)
	}

	return got
}

// airIn has p read the forecast of a wind for its first flight, leaving at
// off, and is the air of it.
func airIn(tb testing.TB, p *Planner, off, now time.Time, blows weather) Air {
	tb.Helper()

	id := p.flights[0].Head.ID

	asked := askedFor(tb, p, 0, map[string]int64{id: off.UnixMilli()}, now)
	if asked.URL == nil {
		tb.Fatalf("nothing to ask for: %s", *asked.Why)
	}

	got, err := p.winds(WindsArg{URL: *asked.URL, Status: http200, Got: now.UnixMilli()},
		answerTo(tb, *asked.URL, blows))
	if err != nil {
		tb.Fatal(err)
	}

	return Air{Winds: got.ID, Departure: asked.Departures[id]}
}

// exampleURL is what is asked for of the example's flight EDKB-EDFE by its
// three routes, at 10:42Z for 14:00Z.
const exampleURL = "https://api.open-meteo.com/v1/forecast?" +
	"latitude=50,50,50,50.5,50.5,50.5,50.5,51&longitude=7.5,8,8.5,7,7.5,8,8.5,7" +
	"&cell_selection=nearest&models=ncep_gfs_global&hourly=" +
	"temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m,precipitation," +
	"freezing_level_height,weather_code,cape," +
	"wind_speed_1000hPa,wind_speed_975hPa,wind_speed_950hPa,wind_speed_925hPa," +
	"wind_speed_900hPa,wind_speed_875hPa,wind_speed_850hPa,wind_speed_825hPa," +
	"wind_speed_800hPa,wind_speed_775hPa,wind_speed_750hPa,wind_speed_725hPa," +
	"wind_speed_700hPa,wind_speed_675hPa," +
	"wind_direction_1000hPa,wind_direction_975hPa,wind_direction_950hPa," +
	"wind_direction_925hPa,wind_direction_900hPa,wind_direction_875hPa," +
	"wind_direction_850hPa,wind_direction_825hPa,wind_direction_800hPa," +
	"wind_direction_775hPa,wind_direction_750hPa,wind_direction_725hPa," +
	"wind_direction_700hPa,wind_direction_675hPa," +
	"geopotential_height_1000hPa,geopotential_height_975hPa,geopotential_height_950hPa," +
	"geopotential_height_925hPa,geopotential_height_900hPa,geopotential_height_875hPa," +
	"geopotential_height_850hPa,geopotential_height_825hPa,geopotential_height_800hPa," +
	"geopotential_height_775hPa,geopotential_height_750hPa,geopotential_height_725hPa," +
	"geopotential_height_700hPa,geopotential_height_675hPa," +
	"cloud_cover_1000hPa,cloud_cover_975hPa,cloud_cover_950hPa,cloud_cover_925hPa," +
	"cloud_cover_900hPa,cloud_cover_875hPa,cloud_cover_850hPa,cloud_cover_825hPa," +
	"cloud_cover_800hPa,cloud_cover_775hPa,cloud_cover_750hPa,cloud_cover_725hPa," +
	"cloud_cover_700hPa,cloud_cover_675hPa" +
	"&wind_speed_unit=kn&timeformat=unixtime" +
	"&start_hour=2026-06-20T10:00&end_hour=2026-06-21T10:00"

// exampleAt is a time of the example's day.
func exampleAt(hour, minute int) time.Time {
	return time.Date(2026, time.June, 20, hour, minute, 0, 0, time.UTC)
}

// The address asks for the places near all routes, to half a degree, and
// says nothing else of the flight.
func TestWindsRequest(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleRhine},
		opening{Name: exampleNorth}, opening{Name: exampleC172})

	got := askedFor(t, p, 0, nil, exampleAt(10, 42))
	if got.URL == nil || *got.URL != exampleURL || got.Places != 8 || got.Why != nil ||
		got.Have != nil || len(got.Departures) != 1 ||
		got.Departures[p.flights[0].Head.ID] != exampleAt(14, 0).UnixMilli() {
		t.Errorf("%+v", got)

		if got.URL != nil {
			t.Error(*got.URL)
		}
	}

	r, err := requestOf(exampleURL)
	if err != nil || r.url() != exampleURL {
		t.Errorf("read again: %v", err)
	}

	// The way back is over the same places, up to 8,500 ft as the steps of the
	// way there, until 18 h after 16:30Z and as long as it may take.
	exampleOpen(t, p, exampleBack)

	both := strings.Replace(exampleURL,
		"end_hour=2026-06-21T10:00", "end_hour=2026-06-21T12:00", 1)

	for n := range 2 {
		got = askedFor(t, p, n, nil, exampleAt(10, 42))
		if got.URL == nil || *got.URL != both || len(got.Departures) != 2 ||
			got.Departures[p.flights[1].Head.ID] != exampleAt(16, 30).UnixMilli() {
			t.Errorf("with the way back: %+v", got)
		}
	}

	_, err = p.windsRequest(WindsRequestArg{Flight: "x"})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("no flight: %v", err)
	}
}

// The places near the ways to the alternates are asked for too, up to their
// altitudes and for as long as they take, so that all that can be picked has
// that way in the wind, whenever the forecast lets the flight leave: but only
// as long as not too much is asked for, as the flight does without.
func TestWindsForAlternate(t *testing.T) {
	t.Parallel()

	const last = `ToType="Aerodrome" Level="MSL" LevelChange="B" />`

	now, off := exampleAt(10, 42), exampleAt(14, 0)

	for name, tc := range map[string]struct {
		alternate string
		inWind    bool
		levels    string
	}{
		"at the route's altitude": {eastAlternate, true, "675hPa&"},
		"at one of its own": {
			strings.Replace(eastAlternate, "MSL", "14500", 1), true, "500hPa&",
		},
		"another way round the Earth": {
			`<Alternate To="S300000.00 E1700000.00" />`, false, "675hPa&",
		},
		"none": {"", false, "675hPa&"},
	} {
		p := openedPlanner(t, opening{Name: exampleFile, With: []string{last, last + tc.alternate}},
			opening{Name: exampleNorth}, opening{Name: exampleBack}, opening{Name: exampleC172})
		f := p.flights[0]

		got := askedFor(t, p, 1, nil, now)
		if got.URL == nil || len(got.Departures) != 2 || !strings.Contains(*got.URL, tc.levels) ||
			strings.Contains(*got.URL, "&longitude=8,8.5,9,9.5,") != tc.inWind {
			t.Errorf("%s: %+v", name, got)
		}

		air := airIn(t, p, off, now, fresh)

		for _, q := range f.Head.Questions {
			rows, err := p.choices(ChoicesArg{Flight: f.Head.ID, Question: q, Air: &air})
			if err != nil {
				t.Fatal(err)
			}

			for _, row := range rows.Choices {
				one := row.Needed.Alternate
				if row.Wind == nil || one != nil && one.Wind != tc.inWind {
					t.Errorf("%s, %s: %+v", name, row.Name, one)
				}
			}
		}
	}

	// Also a far one after a short flight, 18 h later than asked for.
	long := New("test")
	long.flights = []*flight{flightOfLegs(t, [2]int{}, plainPerf(), leg{20, 3000, true})}
	diverting(long.flights[0].Routes[0], 150, 0, 0)

	air := airIn(t, long, off, now, fresh)
	air.Departure = off.Add(behind).UnixMilli()

	plan, err := long.plan(FlightArg{Flight: "f", Air: &air})
	if err != nil {
		t.Fatal(err)
	}

	if one := plan.Flown.Needed.Alternate; !one.Wind {
		t.Errorf("after 18 h: %+v", one)
	}

	// Of SimBrief's plan the way there isn't counted, so only the air at the
	// alternate is asked for.
	p := New("test")
	exampleOpen(t, p, exampleDA40)
	openAnswer(t, p)

	f, want := p.flights[0], p.flights[0].asks(alsoFields)

	want.Corners = inOrder(append(want.Corners, cornerAt(f.Routes[0].diversion().end())))
	if got := f.asks(alsoOnward); !reflect.DeepEqual(got, want) ||
		len(got.Corners) == len(f.asks(alsoFields).Corners) {
		t.Errorf("SimBrief's: %+v", got)
	}
}

// Only an address made here is read: one of another version of the page, or
// changed, isn't.
func TestWindsRequestRead(t *testing.T) {
	t.Parallel()

	for name, change := range map[string][2]string{
		"another host":         {"api.open-meteo.com", "example.com"},
		"no address":           {"https://", "://"},
		"a corner less":        {"latitude=50,", "latitude="},
		"no number":            {"latitude=50,", "latitude=NaN,"},
		"between corners":      {"latitude=50,", "latitude=50.2,"},
		"a level less":         {"wind_speed_700hPa,", ""},
		"a level far too high": {"height_675hPa", "height_-9000000000000000000hPa"},
		"no air at the ground": {
			"temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m,precipitation,", "",
		},
		"another model":          {"ncep_gfs_global", "best_match"},
		"another start":          {"start_hour=2026-06-20T10:00", "start_hour=2026-06-20T10:30:00"},
		"the end before":         {"end_hour=2026-06-21", "end_hour=2026-06-19"},
		"a start between hours":  {"start_hour=2026-06-20T10:00", "start_hour=2026-06-20T10:30"},
		"an end half an hour on": {"end_hour=2026-06-21T10:00", "end_hour=2026-06-20T10:30"},
		"something behind it":    {"end_hour=2026-06-21T10:00", "end_hour=2026-06-21T10:00&a=b"},
	} {
		address := strings.Replace(exampleURL, change[0], change[1], 1)

		_, err := New("test").winds(WindsArg{URL: address, Status: http200}, nil)
		if address == exampleURL || problemOf(err).Code != ProblemBadCall {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// The levels go up to 1,500 ft above the highest altitude there is to
// choose, on a standard day.
func TestWindsLevels(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		highest, count, hPa int
	}{
		{1000, 5, 900},
		{7500, 13, 700},
		{7400, 12, 725},
		{12200, 17, 600},
		{12500, 18, 550},
		{33000, 25, 200},
		{99900, 27, 100},
	} {
		a := &area{HighestFt: tc.highest}

		got := levelsTo(a.pressure())
		if len(got) != tc.count || got[len(got)-1] != tc.hPa || got[0] != 1000 {
			t.Errorf("%d ft: %v", tc.highest, got)
		}
	}
}

// A flight leaves when the pilot says, else as its route has it, each as
// long as that is ahead, else soon, and a later one of a trip after the one
// before it has landed. Of two times of the pilot's that don't follow each
// other that of the flight shown counts, and the other one too where the
// routes' don't follow each other either. Once the pilot has set one, a
// route's time in more than a week is none.
func TestWindsDepartures(t *testing.T) {
	t.Parallel()

	const none = -1

	// The two flights'.
	type two = [2]int

	p, early := examplePlanner(t), exampleAt(10, 42)
	there, back := p.flights[0], p.flights[1]

	for _, tc := range []struct {
		name string
		now  time.Time
		// What the pilot has set and the routes have, in minutes after
		// 10:00Z.
		own, planned two
		// With the first flight shown, and with the second.
		want, back two
	}{
		{"as planned", early, two{none, none}, two{240, 420}, two{240, 420}, two{240, 420}},
		{"none", early, two{none, none}, two{none, none}, two{60, 135}, two{60, 135}},
		{"none, on the mark", exampleAt(10, 45), two{none, none}, two{none, none}, two{60, 135}, two{60, 135}},
		{"just ahead", early, two{none, none}, two{42, 420}, two{42, 420}, two{42, 420}},
		{"just past", early, two{none, none}, two{41, 420}, two{60, 420}, two{60, 420}},
		{"both past", early, two{none, none}, two{30, 40}, two{60, 135}, two{60, 135}},
		{"back too soon", early, two{none, none}, two{240, 250}, two{240, 315}, two{240, 315}},
		{"the pilot's", early, two{120, none}, two{240, 420}, two{120, 420}, two{120, 420}},
		{"the pilot's, past", early, two{10, 20}, two{240, 420}, two{240, 420}, two{240, 420}},
		{"the pilot's later", early, two{400, none}, two{240, 420}, two{400, 475}, two{400, 475}},
		{"the pilot's back", early, two{none, 50}, two{240, 420}, two{240, 420}, two{240, 50}},
		{"both the pilot's", early, two{120, 170}, two{240, 420}, two{120, 170}, two{120, 170}},
		// The first takes 41 min.
		{"the pilot's back as it lands", early, two{120, 161}, two{240, 420}, two{120, 161}, two{120, 161}},
		{"the pilot's out of order", early, two{720, 300}, two{240, 420}, two{720, 795}, two{240, 300}},
		{"back a day before", early, two{6000, 300}, two{none, none}, two{6000, 6075}, two{60, 300}},
		{"back before both", early, two{3000, 300}, two{2000, 2100}, two{3000, 3075}, two{3000, 300}},
		{"in two weeks", early, two{120, none}, two{20000, 20100}, two{120, 195}, two{120, 195}},
		{"back from there", early, two{none, 300}, two{20000, 20100}, two{60, 300}, two{60, 300}},
		{"back in two weeks", early, two{120, none}, two{240, 20100}, two{120, 195}, two{120, 195}},
	} {
		after := func(minutes int) time.Time { return exampleAt(10, 0).Add(time.Duration(minutes) * time.Minute) }
		own := map[string]int64{}

		for i, f := range []*flight{there, back} {
			f.Routes[0].Head.OffBlocks = nil
			if tc.planned[i] != none {
				f.Routes[0].Head.OffBlocks = new(after(tc.planned[i]).UnixMilli())
			}

			if tc.own[i] != none {
				own[f.Head.ID] = after(tc.own[i]).UnixMilli()
			}
		}

		for n := range 2 {
			got := askedFor(t, p, n, own, tc.now)
			for i, f := range []*flight{there, back} {
				want := after([2][2]int{tc.want, tc.back}[n][i])
				left := time.UnixMilli(got.Departures[f.Head.ID]).UTC()

				if !left.Equal(want) || len(got.Departures) != 2 || got.Why != nil {
					t.Errorf(
						"%s, %d shown: flight %d leaves %v, want %v",
						tc.name, n+1, i+1, left, want,
					)
				}
			}
		}
	}
}

// A flight that a trip has twice leaves the first time as the pilot says, and
// the second time once it is there again, by that one's own route. One whose
// aircraft isn't here takes as long as it may.
func TestWindsDeparturesOfStops(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	there, back := p.flights[0], p.flights[1]
	onward := northFlight(t, 3000, &route.Performance{})
	now := exampleAt(10, 42)

	for _, r := range slices.Concat(there.Routes, back.Routes) {
		r.Head.OffBlocks = nil
	}

	for _, tc := range []struct {
		name  string
		own   map[string]int64
		again int
		known bool
		want  [3]time.Time
	}{
		// 41, 42 and 41 min.
		{"none", nil, 0, true, [3]time.Time{
			exampleAt(11, 0), exampleAt(12, 15), exampleAt(14, 45),
		}},
		{
			"the pilot's",
			map[string]int64{there.Head.ID: exampleAt(14, 0).UnixMilli()},
			0, true,
			[3]time.Time{exampleAt(14, 0), exampleAt(15, 15), exampleAt(17, 45)},
		},
		// 41, 42 and 48 min.
		{"along the Rhine then", nil, 1, true, [3]time.Time{
			exampleAt(11, 0), exampleAt(12, 15), exampleAt(14, 50),
		}},
		// 86 NM at 50 kt, by its longest route, are 103 min.
		{"in an unknown aircraft", nil, 0, false, [3]time.Time{
			exampleAt(11, 0), exampleAt(13, 15), exampleAt(16, 45),
		}},
	} {
		there.Head.Known = tc.known
		p.trips[0].Stops = []stop{
			{Flight: there, Route: there.Routes[0]},
			{Flight: back, Route: back.Routes[0]},
			{Flight: there, Route: there.Routes[tc.again]},
			{Flight: onward, Route: onward.Routes[0]},
		}

		got, err := p.departures(there, tc.own, now)
		if err != nil {
			t.Fatal(err)
		}

		if len(got) != 3 || got[0].Flight != there || got[1].Flight != back ||
			got[2].Flight != onward {
			t.Fatalf("%s: %+v", tc.name, got)
		}

		for i, one := range got {
			if !one.Off.Equal(tc.want[i]) {
				t.Errorf("%s: flight %d leaves %v, want %v", tc.name, i+1, one.Off, tc.want[i])
			}
		}
	}
}

// A flight that is too far ahead, or too long, isn't asked for, and one of a
// trip that is so only goes without the others.
func TestWindsWhyNot(t *testing.T) {
	t.Parallel()

	now := exampleAt(10, 42)
	p := examplePlanner(t)
	there, back := p.flights[0].Head.ID, p.flights[1].Head.ID
	week := now.Add(7 * 24 * time.Hour)

	for _, tc := range []struct {
		name string
		n    int
		own  map[string]int64
		why  string
		want []string
	}{
		{"in 7 days", 0, map[string]int64{
			there: week.Add(-time.Hour).UnixMilli(), back: week.UnixMilli(),
		}, "", []string{there, back}},
		{"later", 0, map[string]int64{there: week.UnixMilli() + 1}, "ahead", []string{there}},
		{"back later", 0, map[string]int64{back: week.UnixMilli() + 1}, "", []string{there}},
		// It can't be then before the one shown, but as planned.
		{"later than the one shown", 1, map[string]int64{
			there: week.UnixMilli() + 1, back: exampleAt(17, 0).UnixMilli(),
		}, "", []string{there, back}},
		{"the one shown later", 1, map[string]int64{back: week.UnixMilli() + 1}, "ahead", []string{back}},
		// From 10:00Z until 09:00Z on the fourth day, 18 h and 89 min after it
		// leaves, that is 96 hours.
		{"back in three days", 0, map[string]int64{
			back: exampleAt(3*24+13, 30).UnixMilli(),
		}, "", []string{there, back}},
		{"back a little later", 0, map[string]int64{
			back: exampleAt(3*24+13, 35).UnixMilli(),
		}, "", []string{there}},
	} {
		got := askedFor(t, p, tc.n, tc.own, now)

		why := ""
		if got.Why != nil {
			why = string(*got.Why)
		}

		if why != tc.why || (got.URL == nil) != (why != "") || (got.Places == 0) != (why != "") ||
			!slices.Equal(
				slices.Sorted(maps.Keys(got.Departures)),
				slices.Sorted(slices.Values(tc.want)),
			) {
			t.Errorf("%s: %q, %+v", tc.name, why, got)
		}
	}

	// As long as the pilot has set no other time, that of a route in two weeks
	// stays: a flight is never counted for a day nobody has said.
	for _, r := range p.flights[1].Routes {
		r.Head.OffBlocks = new(now.Add(14 * 24 * time.Hour).UnixMilli())
	}

	for name, own := range map[string]map[string]int64{
		"none":        nil,
		"the route's": {there: exampleAt(14, 0).UnixMilli()},
		"past":        {there: exampleAt(9, 0).UnixMilli()},
	} {
		if got := askedFor(t, p, 0, own, now); got.Why != nil || len(got.Departures) != 1 {
			t.Errorf("%s: %+v", name, got)
		}
	}

	// Along a parallel a corner is some 19 NM from the next at 50° north. The
	// air at the airfields goes before the wind of the way does.
	for _, tc := range []struct {
		east   float64
		places int
		far    bool
	}{{29, 59, false}, {29.75, 60, false}, {30, 0, true}, {170, 0, true}} {
		f := northFlight(t, 4500, plainPerf())
		end := &f.Routes[0].Route.Points[1]
		end.Lat, end.Lon = 50, 8+tc.east

		long := New("test")
		long.flights = []*flight{f}

		got := askedFor(t, long, 0, nil, now)
		if (got.Why != nil && *got.Why == WindsFar) != tc.far || (got.URL == nil) != tc.far ||
			got.Places != tc.places {
			t.Errorf("%v° further east: %+v", tc.east, got)
		}
	}
}

// A forecast is for a flight as long as it has all its places, up to its
// altitudes, from when it leaves until it can be there at 50 kt.
func TestWindsCover(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	f := p.flights[0]
	air := airIn(t, p, exampleAt(14, 0), exampleAt(10, 42), fresh)
	first, last := exampleAt(10, 0), exampleAt(10, 0).Add(24*time.Hour)
	latest := last.Add(-f.area().longest())

	covers := func(what string, f *flight, off time.Time, want bool) {
		_, err := p.aloft(f, &Air{Winds: air.Winds, Departure: off.UnixMilli()})
		if (err == nil) != want || err != nil && problemOf(err).Code != ProblemWindGone {
			t.Errorf("%s: %v", what, err)
		}
	}

	if took := f.area().longest(); took < 88*time.Minute || took > 90*time.Minute {
		t.Errorf("74 NM at 50 kt in %v", took)
	}

	covers("as asked for", f, exampleAt(14, 0), true)
	covers("the first hour", f, first, true)
	covers("before it", f, first.Add(-time.Millisecond), false)
	covers("the last one", f, latest.Truncate(time.Millisecond), true)
	covers("after it", f, latest.Add(2*time.Millisecond), false)

	higher := *f
	higher.PlannedFt += 1000
	covers("1,000 ft higher", &higher, exampleAt(14, 0), false)

	lower := *f
	lower.PlannedFt -= 1000
	covers("1,000 ft lower", &lower, exampleAt(14, 0), true)

	// By the north it goes over other places.
	exampleOpen(t, p, exampleNorth)
	covers("with another route", p.flights[0], exampleAt(14, 0), false)

	// What is there needs no request, by the one got last.
	p = examplePlanner(t)
	now := exampleAt(10, 42)
	one := airIn(t, p, exampleAt(14, 0), now, fresh)
	two := airIn(t, p, exampleAt(14, 0), now.Add(time.Minute), fresh)
	three := airIn(t, p, exampleAt(14, 0), now.Add(-time.Minute), fresh)

	got := askedFor(t, p, 1, nil, now.Add(time.Hour))
	if got.Have == nil || *got.Have != two.Winds || one.Winds == two.Winds ||
		three.Winds == two.Winds || got.URL == nil {
		t.Errorf("%+v", got)
	}

	for _, f := range p.flights {
		got = askedFor(
			t,
			p,
			0,
			map[string]int64{f.Head.ID: now.Add(48 * time.Hour).UnixMilli()},
			now,
		)
		if got.Have != nil {
			t.Errorf("%s two days later: %+v", f.Head.Title, got)
		}
	}

	// All of what is asked for is covered, also where the way back leaves
	// first.
	own := map[string]int64{p.flights[1].Head.ID: exampleAt(4, 0).UnixMilli()}
	now = exampleAt(1, 0)
	asked := askedFor(t, p, 1, own, now)

	read, err := p.winds(WindsArg{URL: *asked.URL, Status: http200, Got: now.UnixMilli()},
		answerTo(t, *asked.URL, fresh))
	if err != nil {
		t.Fatal(err)
	}

	got = askedFor(t, p, 1, own, now)
	if asked.Have != nil || got.Have == nil || *got.Have != read.ID ||
		!strings.Contains(*asked.URL, "&start_hour=2026-06-20T01:00&") {
		t.Errorf("the way back at first: %+v, then %+v", asked, got)
	}

	// Up to 3,000 ft above a single leg, far above the others.
	f = flightOfLegs(t, [2]int{}, plainPerf(), leg{40, 3000, true}, leg{10, 12500, true})
	if a := f.area(); a.HighestFt != 15500 || a.pressure() != 500 {
		t.Errorf("up to %d ft, %d hPa", a.HighestFt, a.pressure())
	}
}

// The last twelve forecasts are kept, whatever is open: the same one twice is
// one.
func TestWindsKept(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	id := p.flights[0].Head.ID
	answer := answerTo(t, *askedFor(t, p, 0, nil, exampleAt(10, 42)).URL, fresh)

	read := func(got int64) Winds {
		out, err := p.winds(WindsArg{
			URL: *askedFor(t, p, 0, nil, exampleAt(10, 42)).URL, Status: http200, Got: got,
		}, answer)
		if err != nil {
			t.Fatal(err)
		}

		if out.Got != got || out.Places != 6 {
			t.Errorf("%+v", out)
		}

		return out
	}

	ids := map[int64]string{}
	kept := func() []int64 {
		var out []int64

		for _, got := range slices.Sorted(maps.Keys(ids)) {
			_, err := p.plan(FlightArg{
				Flight: id, Air: &Air{Winds: ids[got], Departure: exampleAt(14, 0).UnixMilli()},
			})
			if err == nil {
				out = append(out, got)
			} else if problemOf(err).Code != ProblemWindGone {
				t.Fatal(err)
			}
		}

		return out
	}

	for _, got := range []int64{12, 5, 2, 4, 3, 11, 10, 9, 8, 7, 6, 13} {
		ids[got] = read(got).ID
	}

	all := []int64{2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13}
	if again := read(5).ID; again != ids[5] || !slices.Equal(kept(), all) {
		t.Errorf("the same one is %s, then %s: %v kept", ids[5], again, kept())
	}

	ids[14] = read(14).ID

	_, err := p.closeFile(FileArg{File: p.files[0].Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	exampleOpen(t, p, exampleFile)

	if got := kept(); !slices.Equal(got, append(all[1:], 14)) {
		t.Errorf("%v kept", got)
	}
}

// damaged is an answer changed.
type damaged struct {
	name   string
	change func(all []map[string]any) any
	ok     bool
}

// eachList changes the values of a name in all places.
func eachList(name string, change func(values []any) []any) func([]map[string]any) any {
	return func(all []map[string]any) any {
		for _, one := range all {
			hourly, _ := one["hourly"].(map[string][]any)
			hourly[name] = change(hourly[name])
		}

		return all
	}
}

// withoutLevels leaves levels out, as their values are null.
func withoutLevels(hPa ...int) func([]map[string]any) any {
	return func(all []map[string]any) any {
		for _, one := range hPa {
			eachList(levelHeight+pressureName(one), func(values []any) []any {
				return make([]any, len(values))
			})(all)
		}

		return all
	}
}

// firstValue changes the first value.
func firstValue(value any) func([]any) []any {
	return func(values []any) []any { return append([]any{value}, values[1:]...) }
}

// unitOfAll changes the unit of a name in all places.
func unitOfAll(name, unit string) func([]map[string]any) any {
	return func(all []map[string]any) any {
		for _, one := range all {
			units, _ := one["hourly_units"].(map[string]string)
			units[name] = unit
		}

		return all
	}
}

// lastMember changes a member of the last place.
func lastMember(name string, value any) func([]map[string]any) any {
	return func(all []map[string]any) any {
		all[len(all)-1][name] = value

		return all
	}
}

// twice changes an answer twice.
func twice(a, b func([]map[string]any) any) func([]map[string]any) any {
	return func(all []map[string]any) any {
		a(all)

		return b(all)
	}
}

// damages are answers that aren't as asked for, and those that are though
// something is missing.
func damages() []damaged {
	const speed, direction, height = windSpeed + "850hPa", windDirection + "850hPa",
		levelHeight + "850hPa"

	empty := func([]any) []any { return []any{} }
	levels := levelsTo(700)

	return []damaged{
		{"as asked for", func(all []map[string]any) any { return all }, true},
		{"no places", func([]map[string]any) any { return []any{} }, false},
		{"one place less", func(all []map[string]any) any { return all[1:] }, false},
		{"one of the places", func(all []map[string]any) any { return all[0] }, false},
		{"in another order", func(all []map[string]any) any {
			slices.Reverse(all)

			return all
		}, false},
		{"a text", func([]map[string]any) any { return "no" }, false},
		{"nothing", func([]map[string]any) any { return nil }, false},
		{"a place too far north", lastMember("latitude", 50.69), false},
		{"a place too far east", lastMember("longitude", 7.51), false},
		{"a place near enough", lastMember("longitude", 7.49), true},
		{"a place around the world", lastMember("longitude", 367.2), true},
		{"no hours", lastMember("hourly", nil), false},
		{"an hour less", eachList("time", func(v []any) []any { return v[1:] }), false},
		{"another hour", eachList("time", firstValue(1)), false},
		{"an hour of null", eachList("time", firstValue(nil)), false},
		{"hours as texts", eachList("time", firstValue("2026-06-20T10:00")), false},
		{"a level's speed in another unit", unitOfAll(speed, "km/h"), true},
		{"a level's direction in another unit", unitOfAll(direction, "rad"), true},
		{"a level's height in another unit", unitOfAll(height, "ft"), true},
		{"all speeds in another unit", func(all []map[string]any) any {
			for _, hPa := range levels {
				unitOfAll(windSpeed+pressureName(hPa), "km/h")(all)
			}

			return all
		}, false},
		{"a level of fewer hours", eachList(speed, func(v []any) []any { return v[1:] }), false},
		{"a level missing", func(all []map[string]any) any {
			for _, one := range all {
				hourly, _ := one["hourly"].(map[string][]any)
				delete(hourly, direction)
			}

			return all
		}, true},
		{"a level empty", eachList(speed, empty), true},
		{"a level of null", withoutLevels(850), true},
		{
			"a level the model hasn't got",
			twice(withoutLevels(700), unitOfAll(levelHeight+"700hPa", "undefined")),
			true,
		},
		{"the two highest levels missing", withoutLevels(700, 725), true},
		{"the two highest levels missing for an hour", func(all []map[string]any) any {
			eachList(windSpeed+"700hPa", firstValue(nil))(all)

			return eachList(windSpeed+"725hPa", firstValue(nil))(all)
		}, true},
		{"every other level missing", withoutLevels(975, 925, 875, 825, 775, 725), true},
		{"all levels but two missing", withoutLevels(levels[1 : len(levels)-1]...), true},
		{"all levels but one missing", withoutLevels(levels[:len(levels)-1]...), false},
		{"all levels missing", withoutLevels(levels...), false},
		{"an hour of null in a level", eachList(speed, firstValue(nil)), true},
		{"a wind too strong", eachList(speed, firstValue(401)), true},
		{"a wind below nothing", eachList(speed, firstValue(-1)), true},
		{"a direction there isn't", eachList(direction, firstValue(361)), true},
		{"a level too low", eachList(height, firstValue(-2001)), true},
		{"a level too high", eachList(height, firstValue(40001)), true},
		{"a level below the one before", eachList(height, firstValue(0)), true},
		{"all levels at one height", func(all []map[string]any) any {
			for _, hPa := range levels {
				eachList(levelHeight+pressureName(hPa), firstValue(1000))(all)
			}

			return all
		}, false},
	}
}

// An answer that isn't what was asked for is refused, and what is missing in
// one that is changes the wind there only a little.
func TestWindsAnswers(t *testing.T) {
	t.Parallel()

	full := openedPlanner(t, opening{Name: exampleFile})
	asked := *askedFor(t, full, 0, nil, exampleAt(10, 42)).URL

	r, err := requestOf(asked)
	if err != nil {
		t.Fatal(err)
	}

	id := full.flights[0].Head.ID

	for _, tc := range damages() {
		data, err := json.Marshal(tc.change(placesIn(r, fresh)))
		if err != nil {
			t.Fatal(err)
		}

		p := openedPlanner(t, opening{Name: exampleFile})

		got, err := p.winds(WindsArg{URL: asked, Status: http200, Got: 1}, data)
		if (err == nil) != tc.ok || err != nil && problemOf(err).Code != ProblemWindAnswer {
			t.Errorf("%s: %v", tc.name, err)
		}

		if err != nil {
			continue
		}

		// From its first hour on, which is the one changed.
		plan, err := p.plan(FlightArg{
			Flight: id, Air: &Air{Winds: got.ID, Departure: r.First.UnixMilli()},
		})
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}

		checkPlan(t, &plan)

		if tail := *plan.Flown.Wind.Tail; *plan.Flown.Minutes != 38 || tail < 10 || tail > 12 {
			t.Errorf("%s: %d min, %d kt", tc.name, *plan.Flown.Minutes, tail)
		}
	}
}

// A value is taken up to its bounds, and one beyond them leaves its level
// out.
func TestWindsBounds(t *testing.T) {
	t.Parallel()

	r, err := requestOf(exampleURL)
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name        string
		last, wrong float64
	}{
		{windSpeed + "850hPa", 0, -0.1},
		{windSpeed + "850hPa", 400, 400.1},
		{windDirection + "850hPa", 0, -0.1},
		{windDirection + "850hPa", 360, 360.1},
		{levelHeight + "1000hPa", -2000, -2000.1},
		{levelHeight + "675hPa", 40000, 40000.1},
	} {
		for value, want := range map[float64]int{
			tc.last: len(r.Levels), tc.wrong: len(r.Levels) - 1,
		} {
			places := placesIn(r, fresh)
			eachList(tc.name, firstValue(value))(places)

			got := emptyWinds(r)

			err := got.read(answerJSONOf(t, places))
			if err != nil {
				t.Fatal(err)
			}

			if all := got.Corners[r.Corners[0]]; len(all[0]) != want ||
				len(all[1]) != len(r.Levels) {
				t.Errorf("%s of %v: %d levels, then %d", tc.name, value, len(all[0]), len(all[1]))
			}
		}
	}
}

// One place is answered by itself, not in a list.
func TestWindsOnePlace(t *testing.T) {
	t.Parallel()

	f := northFlight(t, 4500, plainPerf())
	f.Routes[0].Route.Points[1].Lat = 50.2

	p := New("test")
	p.flights = []*flight{f}
	asked := askedFor(t, p, 0, nil, exampleAt(10, 42))

	for _, data := range []string{
		string(answerTo(t, *asked.URL, fresh)),
		"\n[" + string(answerTo(t, *asked.URL, fresh)) + "]\n",
	} {
		got, err := p.winds(WindsArg{URL: *asked.URL, Status: http200, Got: 1}, []byte(data))
		if err != nil || got.Places != 1 || asked.Places != 1 {
			t.Errorf("%.20q: %+v, %v", data, got, err)
		}
	}
}

// What Open-Meteo refuses is told in its own words, as text.
func TestWindsRefused(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("ü", 300)

	for _, tc := range []struct {
		name   string
		status int
		data   string
		code   ProblemCode
		detail string
	}{
		{
			"too often", 429, `{"error":true,"reason":"Minutely limit exceeded."}`,
			ProblemWindLimit, "Minutely limit exceeded.",
		},
		{"too often, no word", 429, "", ProblemWindLimit, "status 429"},
		{
			"refused", 400, `{"reason":"No  <b>such</b>\n model","error":true}`,
			ProblemWindRefused, "No <b>such</b> model",
		},
		{"at length", 400, `{"reason":"` + long + `"}`, ProblemWindRefused, long[:400]},
		{
			"another page", 502, "<html><body>Bad gateway</body></html>",
			ProblemWindRefused, "status 502",
		},
		{"another reason", 400, `{"reason":{"a":1}}`, ProblemWindRefused, "status 400"},
		{"no reason", 400, `{"reason":" "}`, ProblemWindRefused, "status 400"},
		{"too deep", 400, strings.Repeat("[", 5000), ProblemWindRefused, "status 400"},
		{"an answer too deep", 200, strings.Repeat("[", 5000), ProblemWindAnswer, "too deep in each other"},
		{"an answer too large", 200, strings.Repeat(" ", MaxFile+1), ProblemTooLarge, "a forecast"},
	} {
		_, err := New("test").winds(WindsArg{URL: exampleURL, Status: tc.status}, []byte(tc.data))

		got := problemOf(err)
		if got.Code != tc.code || got.Detail != tc.detail ||
			(got.Max != nil) != (tc.code == ProblemTooLarge) {
			t.Errorf("%s: %+v", tc.name, got)
		}
	}
}

// A flight in a wind has its figures in all calls, the rows in one air, and
// one in a forecast that is gone none, but in a trip those of still air.
func TestWindCalls(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	there, back := p.flights[0].Head.ID, p.flights[1].Head.ID
	now := exampleAt(10, 42)
	air := airIn(t, p, exampleAt(14, 0), now, fresh)
	home := Air{Winds: air.Winds, Departure: exampleAt(17, 0).UnixMilli()}
	gone := Air{Winds: "w", Departure: air.Departure}

	still := planOf(t, p, 0, Picks{})

	plan, err := p.plan(FlightArg{Flight: there, Air: &air})
	if err != nil {
		t.Fatal(err)
	}

	checkPlan(t, &plan)

	if still.Still != nil || still.Flown.Wind != nil || still.Points[1].Leg.Wind != nil {
		t.Errorf("in still air %+v, %+v", still.Still, still.Flown.Wind)
	}

	if *plan.Flown.Minutes >= *still.Flown.Minutes || plan.Planned.Minutes != *plan.Flown.Minutes ||
		plan.Still.Minutes != *still.Flown.Minutes || plan.Still.Trip != *still.Flown.Trip {
		t.Errorf("%d min, %+v, %+v", *plan.Flown.Minutes, plan.Planned, plan.Still)
	}

	for _, question := range p.flights[0].Head.Questions {
		got, err := p.choices(ChoicesArg{Flight: there, Question: question, Air: &air})
		if err != nil {
			t.Fatal(err)
		}

		checkRows(t, got.Choices)

		calm := rowsFor(t, p, 0, question, Picks{})
		if namesOf(got.Choices) != namesOf(calm) {
			t.Errorf(
				"%s: %s in the wind, %s without",
				question,
				namesOf(got.Choices),
				namesOf(calm),
			)
		}

		for i := range got.Choices {
			checkWind(t, &got.Choices[i])

			if got.Choices[i].Plan && !slices.Equal(got.Choices[i].Path, plan.Flown.Path) {
				t.Errorf("%s: the plan isn't the flight", question)
			}
		}
	}

	for _, tc := range []struct {
		name    string
		air     map[string]Air
		wind    bool
		minutes int
	}{
		{"still air", nil, false, 83},
		{"in the wind", map[string]Air{there: air, back: home}, true, 85},
		{"one in the wind", map[string]Air{there: air}, false, 83},
		{"one gone", map[string]Air{there: air, back: gone}, false, 83},
	} {
		got, err := p.trip(TripArg{Trip: p.trips[0].Head.ID, Air: tc.air})
		if err != nil {
			t.Fatal(err)
		}

		if got.Wind != tc.wind || *got.Minutes != tc.minutes {
			t.Errorf("%s: %d min, in the wind %t", tc.name, *got.Minutes, got.Wind)
		}
	}

	for name, call := range map[string]func() error{
		"plan": func() error {
			_, err := p.plan(FlightArg{Flight: there, Air: &gone})

			return err
		},
		"choices": func() error {
			_, err := p.choices(ChoicesArg{Flight: there, Question: QuestionAltitude, Air: &gone})

			return err
		},
		"simbriefLink": func() error {
			_, err := p.simbriefLink(SimBriefLinkArg{Flight: there, Air: &gone})

			return err
		},
	} {
		if code := problemOf(call()).Code; code != ProblemWindGone {
			t.Errorf("%s: %s", name, code)
		}
	}
}

// What a flight in too strong a wind leaves in the tanks nobody knows, so
// neither what the ones after it in the same aircraft do.
func TestWindStopsTrip(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	there, back := p.flights[0].Head.ID, p.flights[1]
	now, id := exampleAt(10, 42), back.Head.ID
	air := airIn(t, p, exampleAt(14, 0), now, fresh)
	storm := airIn(t, p, exampleAt(14, 0), now.Add(time.Minute),
		func(_, _, _ float64, _ time.Time) (float64, float64) { return 135, 200 })
	home := Air{Winds: air.Winds, Departure: exampleAt(17, 0).UnixMilli()}

	for _, tc := range []struct {
		name  string
		first Air
		picks Picks
		left  [2]bool
	}{
		{"in no storm", air, Picks{}, [2]bool{true, true}},
		{"in a storm at first", storm, Picks{}, [2]bool{false, false}},
		{"back in another aircraft", storm, Picks{Aircraft: back.Crafts[1].Head.ID}, [2]bool{false, true}},
	} {
		got, err := p.trip(TripArg{
			Trip: p.trips[0].Head.ID, Air: map[string]Air{there: tc.first, id: home},
			Picks: map[string]Picks{id: tc.picks},
		})
		if err != nil {
			t.Fatal(err)
		}

		counted := tc.first == air
		if !got.Wind || (got.Minutes != nil) != counted || (got.Left != nil) != counted ||
			(got.Flights[0].Minutes != nil) != counted || got.Flights[1].Burned == nil {
			t.Errorf("%s: %+v", tc.name, got)
		}

		for i, one := range got.Flights {
			if (one.Left != nil) != tc.left[i] || (one.Spare != nil) != tc.left[i] {
				t.Errorf("%s: it is known what flight %d leaves: %t", tc.name, i+1, one.Left != nil)
			}

			// Nor what it weighs then: it isn't its aircraft's first.
			if (one.TakeoffKg != nil) != tc.left[i] || (one.Balance != nil) != tc.left[i] {
				t.Errorf("%s: flight %d has a weight: %t", tc.name, i+1, one.TakeoffKg != nil)
			}

			if one.Blown != (i == 0 && !counted) {
				t.Errorf("%s: flight %d is in too strong a wind: %t", tc.name, i+1, one.Blown)
			}
		}
	}
}

// A flight whose fuel can't be told in the trip's unit isn't added up in any
// wind, but only too strong a one is said to be that.
func TestWindOfUnits(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile}, opening{Name: exampleBack, With: []string{
		`Registration="D-EXXX"`, `Registration="D-EYYY"`,
		`FuelType="MoDiesel"`, `FuelType="Other"`,
		`FuelMeasurementType="Volume"`, `FuelMeasurementType="Mass"`,
	}})
	there, back := p.flights[0].Head.ID, p.flights[1].Head.ID
	now := exampleAt(10, 42)

	for i, tc := range []struct {
		kt    float64
		blown bool
	}{{0, false}, {10, false}, {200, true}} {
		arg := TripArg{Trip: p.trips[0].Head.ID}

		if tc.kt > 0 {
			air := airIn(t, p, exampleAt(14, 0), now.Add(time.Duration(i)*time.Minute),
				func(_, _, _ float64, _ time.Time) (float64, float64) { return 40, tc.kt })
			home := Air{Winds: air.Winds, Departure: exampleAt(17, 0).UnixMilli()}
			arg.Air = map[string]Air{there: air, back: home}
		}

		got, err := p.trip(arg)
		if err != nil {
			t.Fatal(err)
		}

		if got.Minutes != nil || got.Flights[1].Minutes != nil || got.Wind != (tc.kt > 0) ||
			got.Flights[0].Blown != tc.blown || got.Flights[1].Blown != tc.blown {
			t.Errorf("%v kt: %+v", tc.kt, got)
		}
	}
}

// checkWind fails for a row whose wind isn't that of its figures.
func checkWind(tb testing.TB, c *Choice) {
	tb.Helper()

	w := c.Wind
	if w == nil || len(w.At) > mostPlaces || (w.Tail == nil) != (len(w.At) == 0) {
		tb.Fatalf("%s: %+v", c.Name, w)
	}

	before, level := 0.0, levelParts(c.Path)

	for _, one := range w.At {
		tail, from, speed := one[1], one[2], one[3]
		if one[0] < before || from < 1 || from > 360 || speed < 0 || math.Abs(tail) > speed+1 {
			tb.Errorf("%s: %v after %v NM", c.Name, one, before)
		}

		// A place is shown to a tenth of a NM.
		if !slices.ContainsFunc(level, func(part [2]float64) bool {
			return one[0] >= part[0]-0.05 && one[0] <= part[1]+0.05
		}) {
			tb.Errorf("%s: %v isn't in level flight", c.Name, one)
		}

		before = one[0]
	}
}

// The wind of a leg and of the level flight is that of their altitudes.
func TestWindShown(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	rising := func(_, _, ft float64, _ time.Time) (float64, float64) { return 310, min(ft/100, 45) }
	air := airIn(t, p, exampleAt(14, 0), exampleAt(10, 42), rising)

	plan, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Air: &air})
	if err != nil {
		t.Fatal(err)
	}

	if at := plan.Flown.Wind; *at.Tail != 43 || len(at.At) != 26 {
		t.Errorf("%d kt, %d places", *at.Tail, len(at.At))
	}

	for i, want := range []LegWind{{15, 310, 15}, {40, 310, 40}, {42, 310, 42}, {22, 310, 23}} {
		if got := *plan.Points[i+1].Leg.Wind; got != want {
			t.Errorf("leg %d: %+v, want %+v", i+1, got, want)
		}
	}

	// A long flight has as many places as there is room for.
	long := New("test")
	f := northFlight(t, 3000, &route.Performance{})
	f.Routes[0].Route.Points[1].Lat = 58
	long.flights = []*flight{f}
	air = airIn(t, long, exampleAt(14, 0), exampleAt(10, 42), fresh)

	row, err := long.plan(FlightArg{Flight: "f", Air: &air})
	if err != nil {
		t.Fatal(err)
	}

	checkWind(t, &row.Flown)

	if places := len(row.Flown.Wind.At); places < 30 || row.Flown.Wind.At[0][0] < 5 {
		t.Errorf("%d places of 480 NM, the first after %v", places, row.Flown.Wind.At[0][0])
	}
}

// SimBrief gets the departure of the air, and SkyDemon the same file in any.
func TestWindHandedOver(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	id, now := p.flights[0].Head.ID, exampleAt(10, 42)
	air := airIn(t, p, exampleAt(16, 20), now, fresh)
	own := air
	own.Departure = exampleAt(14, 0).UnixMilli()
	past := air
	past.Departure = exampleAt(10, 45).UnixMilli()
	later := airIn(t, p, exampleAt(16, 20).AddDate(0, 0, 3), now, fresh)

	for _, tc := range []struct {
		name    string
		air     *Air
		want    time.Time
		planned bool
	}{
		{"still air", nil, exampleAt(14, 0), true},
		{"another time", &air, exampleAt(16, 20), false},
		{"the route's", &own, exampleAt(14, 0), true},
		{"too soon", &past, exampleAt(11, 0), false},
		{"days ahead", &later, exampleAt(16, 20).AddDate(0, 0, 3), false},
	} {
		got, err := p.simbriefLink(SimBriefLinkArg{Flight: id, Air: tc.air, Now: now.UnixMilli()})
		if err != nil {
			t.Fatal(err)
		}

		link, err := url.Parse(got.URL)
		if err != nil {
			t.Fatal(err)
		}

		sent := link.Query()
		hour := sent.Get("deph") + ":" + sent.Get("depm")

		day := strings.ToUpper(tc.want.Format("02Jan06"))
		if sent.Get("date") != day {
			t.Errorf("%s: %s, want %s", tc.name, sent.Get("date"), day)
		}

		if *got.Departure != tc.want.UnixMilli() || got.Planned != tc.planned ||
			hour != tc.want.Format("15:04") {
			t.Errorf("%s: %s, %v, planned %t", tc.name, hour, *got.Departure, got.Planned)
		}
	}

	picks := Picks{Altitude: "6500"}

	still, data, err := p.skydemon(FlightArg{Flight: id, Picks: picks})
	if err != nil {
		t.Fatal(err)
	}

	for _, one := range []Air{air, {Winds: "gone", Departure: 1}} {
		got, windy, err := p.skydemon(FlightArg{Flight: id, Picks: picks, Air: &one})
		if err != nil || got != still || !bytes.Equal(windy, data) {
			t.Errorf("another file in the wind: %+v, %v", got, err)
		}
	}
}

// FuzzWinds reads any answer: it is refused, or a flight in it has figures.
func FuzzWinds(f *testing.F) {
	p := openedPlanner(f, opening{Name: exampleFile})
	asked := *askedFor(f, p, 0, nil, exampleAt(10, 42)).URL

	r, err := requestOf(asked)
	if err != nil {
		f.Fatal(err)
	}

	for _, one := range damages() {
		data, err := json.Marshal(one.change(placesIn(r, fresh)))
		if err != nil {
			f.Fatal(err)
		}

		f.Add(asked, data)
	}

	f.Add(exampleURL, []byte("[]"))
	f.Add("", []byte("{}"))

	f.Fuzz(func(t *testing.T, address string, data []byte) {
		here := openedPlanner(t, opening{Name: exampleFile})

		got, err := here.winds(WindsArg{URL: address, Status: http200, Got: 1}, data)
		if err != nil {
			code := problemOf(err).Code
			if code != ProblemWindAnswer && code != ProblemBadCall && code != ProblemTooLarge {
				t.Fatal(err)
			}

			return
		}

		plan, err := here.plan(FlightArg{
			Flight: here.flights[0].Head.ID,
			Air:    &Air{Winds: got.ID, Departure: exampleAt(14, 0).UnixMilli()},
		})
		if err != nil {
			if problemOf(err).Code != ProblemWindGone {
				t.Fatal(err)
			}

			return
		}

		checkPlan(t, &plan)
	})
}
