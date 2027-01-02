package webplan

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const exampleFieldsURL = "https://api.open-meteo.com/v1/forecast?" +
	"latitude=50,50.8&longitude=8.6,7.2&cell_selection=land" +
	"&models=dwd_icon_d2_native,dwd_icon_eu,ecmwf_ifs,ncep_gfs_global" +
	"&hourly=temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m," +
	"precipitation,wind_gusts_10m,cloud_cover_low,weather_code" +
	"&wind_speed_unit=kn&timeformat=unixtime" +
	"&start_hour=2026-06-20T10:00&end_hour=2026-06-21T10:00"

// fieldPlaces is an answer in which each model has values of its own: the
// n-th blows from 280° + n with 12 + n kt and gusts of 20 + n, at 15 + n °C.
func fieldPlaces(tb testing.TB, address string, with *request) []map[string]any {
	tb.Helper()

	r, err := fieldsRequestOf(address, with)
	if err != nil {
		tb.Fatal(err)
	}

	out := make([]map[string]any, 0, len(r.Spots))

	for _, s := range r.Spots {
		lat, lon := s.degrees()
		units, hourly := map[string]string{"time": "unixtime"}, map[string][]any{}

		for hour := range with.hours() {
			when := r.First.Add(time.Duration(hour) * time.Hour)
			hourly["time"] = append(hourly["time"], when.Unix())

			for n, one := range models() {
				for name, value := range map[string]float64{
					groundTemp: 15, groundQNH: 1018, groundSpeed: 12, groundDirection: 280,
					groundRain: 0, groundGust: 20, groundLow: 30, groundCode: 1,
				} {
					units[name+"_"+one.Asked] = map[string]string{groundGust: unitSpeed}[name] +
						groundUnits()[name]
					if name != groundRain && name != groundQNH && name != groundCode {
						value += float64(n)
					}

					hourly[name+"_"+one.Asked] = append(hourly[name+"_"+one.Asked], value)
				}
			}
		}

		out = append(out, map[string]any{
			"latitude": lat, "longitude": lon, "elevation": 100.0,
			"hourly_units": units, "hourly": hourly,
		})
	}

	return out
}

// Of an airfield all values are of the first model that has them, and what
// doesn't come leaves what there is without.
func TestFieldWinds(t *testing.T) {
	t.Parallel()

	set := func(name, model string, from, to int, value any) func([]map[string]any) {
		return func(places []map[string]any) {
			hourly, _ := places[1]["hourly"].(map[string][]any)
			for hour := from; hour <= to; hour++ {
				hourly[name+"_"+model][hour] = value
			}
		}
	}

	const iconD2, iconEU = "dwd_icon_d2_native", "dwd_icon_eu"

	for name, tc := range map[string]struct {
		change func([]map[string]any)
		want   string
	}{
		"all":         {func([]map[string]any) {}, "ICON-D2 280/12 G20"},
		"hour before": {set(groundTemp, iconD2, 0, 3, nil), "ICON-D2 280/12 G20"},
		// 14:00 is hour 4 of the answer: the values are exactly that hour's.
		"wind":      {set(groundSpeed, iconD2, 0, 24, nil), "ICON-EU 281/13 G21"},
		"direction": {set(groundDirection, iconD2, 0, 24, nil), "ICON-EU 281/13 G21"},
		"pressure":  {set(groundQNH, iconD2, 0, 24, 5.0), "ICON-EU 281/13 G21"},
		"two": {func(p []map[string]any) {
			set(groundTemp, iconD2, 0, 24, nil)(p)
			set(groundTemp, iconEU, 0, 24, nil)(p)
		}, "ECMWF IFS 282/14 G22"},
		"gust":     {set(groundGust, iconD2, 0, 24, nil), "ICON-D2 280/12 G?"},
		"calm":     {set(groundGust, iconD2, 5, 5, 7.0), "ICON-D2 280/12 G12"},
		"far away": {func(p []map[string]any) { p[1]["latitude"] = 40.0 }, "corner"},
		"no names": {noNames, "corner"},
		"other hours": {func(p []map[string]any) {
			hourly, _ := p[1]["hourly"].(map[string][]any)
			hourly["time"] = append(hourly["time"][1:], exampleAt(35, 0).Unix())
		}, "corner"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := New("test")
			exampleOpen(t, p, exampleFile)

			asked := askedFor(t, p, 0, nil, exampleAt(10, 42))
			if *asked.FieldsURL != exampleFieldsURL {
				t.Fatal(*asked.FieldsURL)
			}

			air := airIn(t, p, exampleAt(14, 0), exampleAt(10, 42), fresh)
			before := p.fieldAir(air, exampleAt(14, 0))

			if before.Model != "GFS" || before.Near || before.Wind.GustKt != nil {
				t.Errorf("before %+v", before)
			}

			places := fieldPlaces(t, exampleFieldsURL, p.forecasts[0].Asked)
			tc.change(places)

			_, err := p.fieldWinds(
				FieldWindsArg{Winds: air.Winds, URL: exampleFieldsURL, Status: http200},
				answerJSONOf(t, places),
			)
			if err != nil {
				t.Fatal(err)
			}

			got := p.fieldAir(air, exampleAt(14, 0))
			if !got.Near && *got != *before {
				t.Errorf("%+v, was %+v", got, before)
			}

			text := toldText(got)
			if text != tc.want {
				t.Errorf("%s, not %s", text, tc.want)
			}

			if again := askedFor(
				t,
				p,
				0,
				nil,
				exampleAt(10, 42),
			); again.Have == nil ||
				again.Lacks {
				t.Errorf("%+v", again)
			}
		})
	}
}

// The alternates are asked for, too, and with more airfields than may be, the
// shown flight's are among them: from south to north, whichever that is.
func TestSpotsOf(t *testing.T) {
	t.Parallel()

	const flights = 30

	all := make([]going, 0, flights)

	for i := range flights {
		p := openedPlanner(t, opening{
			Name: exampleFile, With: []string{exampleLast, exampleLast + eastAlternate},
		})
		f := p.flights[0]
		f.Routes[0].start().Lat += float64(i) / spotsPerDeg

		all = append(all, going{Flight: f, Off: exampleAt(14, 0)})
	}

	for i, one := range all {
		got, way := spotsOf(all, one.Flight), one.Flight.Routes[0]

		for _, place := range []*flightplan.Point{way.start(), way.end(), way.diversion().end()} {
			if !slices.Contains(got, spotAt(place)) {
				t.Errorf("flight %d: %v lacks %v", i, got, spotAt(place))
			}
		}

		if len(got) != mostSpots || !slices.IsSortedFunc(got, func(a, b spot) int {
			return compareCorners(corner(a), corner(b))
		}) {
			t.Errorf("flight %d: %v", i, got)
		}
	}
}

// noNames leaves the second place the values of the first model alone, without
// its name, as with a request for one.
func noNames(places []map[string]any) {
	hourly, _ := places[1]["hourly"].(map[string][]any)
	units, _ := places[1]["hourly_units"].(map[string]string)

	for _, name := range append(groundValues(), groundGust) {
		for i, one := range models() {
			key := name + "_" + one.Asked
			if i == 0 {
				hourly[name], units[name] = hourly[key], units[key]
			}

			delete(hourly, key)
		}
	}
}

// toldText is whose air is told and its wind, "corner" for that of the corner.
func toldText(air *FieldAir) string {
	if !air.Near {
		return "corner"
	}

	gust := "?"
	if air.Wind.GustKt != nil {
		gust = strconv.Itoa(*air.Wind.GustKt)
	}

	return fmt.Sprintf("%s %d/%d G%s", air.Model, air.Wind.From, air.Wind.Kt, gust)
}

// fieldAir is the air told of the start of the first flight at a time.
func (p *Planner) fieldAir(air Air, when time.Time) *FieldAir {
	i := slices.IndexFunc(p.forecasts, func(w *winds) bool { return w.Head.ID == air.Winds })

	return p.forecasts[i].groundAt(p.flights[0].Routes[0].start(), when).told()
}

// A model counts only for the hours it can know of, whatever the answer has
// under its name.
func TestFieldWindsReach(t *testing.T) {
	t.Parallel()

	const day = 24 * time.Hour

	for name, tc := range map[string]struct {
		// ahead is how long before its hour the answer came.
		ahead time.Duration
		want  string
	}{
		"within":           {2*day - time.Hour, "ICON-D2 280/12 G20"},
		"the last hour":    {2 * day, "ICON-D2 280/12 G?"},
		"beyond":           {2*day + time.Second, "ICON-EU 281/13 G21"},
		"60 h":             {60 * time.Hour, "ICON-EU 281/13 G21"},
		"before all hours": {4 * day, "ICON-EU 281/13 G21"},
		"EU's last hour":   {5 * day, "ICON-EU 281/13 G?"},
		"beyond EU's":      {5*day + time.Second, "ECMWF IFS 282/14 G22"},
		"a week":           {7 * day, "ECMWF IFS 282/14 G22"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := New("test")
			exampleOpen(t, p, exampleFile)

			off := exampleAt(14, 0)
			now := off.Add(-tc.ahead)
			air := airIn(t, p, off, now, fresh)
			asked := askedFor(t, p, 0, map[string]int64{p.flights[0].Head.ID: off.UnixMilli()}, now)

			_, err := p.fieldWinds(
				FieldWindsArg{Winds: air.Winds, URL: *asked.FieldsURL, Status: http200},
				answerJSONOf(t, fieldPlaces(t, *asked.FieldsURL, p.forecasts[0].Asked)))
			if err != nil {
				t.Fatal(err)
			}

			if got := toldText(p.fieldAir(air, off)); got != tc.want {
				t.Errorf("%s, not %s", got, tc.want)
			}
		})
	}
}

// What isn't the answer to what is asked for leaves the forecast as it is, and
// one without the airfields of a flight opened later is told as such.
func TestFieldWindsRefused(t *testing.T) {
	t.Parallel()

	p := New("test")
	exampleOpen(t, p, exampleFile)

	air := airIn(t, p, exampleAt(14, 0), exampleAt(10, 42), fresh)
	good := answerJSONOf(t, fieldPlaces(t, exampleFieldsURL, p.forecasts[0].Asked))

	for name, tc := range map[string]struct {
		winds, old, new string
		status          int
		data            []byte
		want            ProblemCode
	}{
		"forecast": {"w0", "", "", http200, good, ProblemWindGone},
		"hours":    {air.Winds, "T10:00&", "T11:00&", http200, good, ProblemBadCall},
		"model":    {air.Winds, "_native", "", http200, good, ProblemBadCall},
		"host":     {air.Winds, "api.", "", http200, good, ProblemBadCall},
		"order":    {air.Winds, "50,50.8&longitude=8.6,7.2", "50.8,50&longitude=7.2,8.6", http200, nil, ProblemWindAnswer},
		"often":    {air.Winds, "", "", http429, nil, ProblemWindLimit},
		"refused":  {air.Winds, "", "", 400, []byte(`{"reason":"no model"}`), ProblemWindRefused},
		"places":   {air.Winds, "", "", http200, []byte("[]"), ProblemWindAnswer},
		"json":     {air.Winds, "", "", http200, []byte("<p>"), ProblemWindAnswer},
	} {
		_, err := p.fieldWinds(FieldWindsArg{
			Winds:  tc.winds,
			URL:    strings.Replace(exampleFieldsURL, tc.old, tc.new, 1),
			Status: tc.status,
		}, tc.data)
		if problemOf(err).Code != tc.want || p.forecasts[0].Fields != nil {
			t.Errorf("%s: %v", name, err)
		}
	}

	_, err := p.fieldWinds(
		FieldWindsArg{Winds: air.Winds, URL: exampleFieldsURL, Status: http200},
		good,
	)
	if err != nil {
		t.Fatal(err)
	}

	delete(p.forecasts[0].Fields, spot{Lat: 500, Lon: 86})

	got := askedFor(t, p, 0, nil, exampleAt(10, 42))
	if got.Have == nil || !got.Lacks {
		t.Errorf("%+v", got)
	}
}
