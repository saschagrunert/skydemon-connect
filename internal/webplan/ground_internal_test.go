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

// The air of an airfield is asked for also where the way from there is nearer
// to other corners, and a forecast without does for the flight all the same.
func TestGroundCorners(t *testing.T) {
	t.Parallel()

	f := northFlight(t, 4500, plainPerf())
	points := f.Routes[0].Route.Points
	points[0].Lat, points[1].Lat = 50.249, 50.751

	from, dest := cornerAt(&points[0]), cornerAt(&points[1])
	way, asked := f.area().Corners, f.asks(alsoFields).Corners

	if slices.Contains(way, from) || slices.Contains(way, dest) ||
		!slices.Contains(asked, from) || !slices.Contains(asked, dest) ||
		len(asked) != len(way)+2 {
		t.Errorf("%v on the way, %v asked for", way, asked)
	}
}

// groundOf is the air at a place 100 m high, on 20 June 2026 at 14:00 UTC and
// some minutes, of an answer changed.
func groundOf(tb testing.TB, minute int, change func([]map[string]any) any) *airfieldAir {
	tb.Helper()

	r, err := requestOf(exampleURL)
	if err != nil {
		tb.Fatal(err)
	}

	places := placesIn(r, fresh)
	change(places)

	read := &winds{Asked: r, Corners: map[corner][]profile{}, Ground: map[corner]*ground{}}

	err = read.read(answerJSONOf(tb, places))
	if err != nil {
		tb.Fatal(err)
	}

	return read.groundAt(&flightplan.Point{Lat: 50, Lon: 7.5}, exampleAt(14, minute))
}

// airText is the air at an airfield so high, in short.
func airText(a *airfieldAir, elevationFt *int) string {
	if a == nil {
		return "none"
	}

	text := func(v *float64) string {
		if v == nil {
			return "?"
		}

		return strconv.FormatFloat(tenth(*v), 'f', -1, 64)
	}

	wind := "?"
	if a.Wind != nil {
		wind = fmt.Sprintf("%d/%d", a.Wind.Deg, a.Wind.Kt)
	}

	if a.Wind != nil && a.Wind.Kt == 0 {
		wind = "calm"
	}

	temp := a.tempAt(elevationFt)

	return strings.TrimSpace(
		fmt.Sprintf("%s°C %s hPa %s %s", text(temp), text(a.QNH), wind, a.hint(temp)))
}

// Between two hours a value is between theirs, but what falls is of the later
// one, and what isn't there isn't known: never 0.
func TestGround(t *testing.T) {
	t.Parallel()

	// 14:00 is the fifth hour asked for.
	const at = 4

	hours := func(name string, first, next any) func([]map[string]any) any {
		return eachList(name, func(values []any) []any {
			values[at], values[at+1] = first, next

			return values
		})
	}
	all := func(changes ...func([]map[string]any) any) func([]map[string]any) any {
		return func(places []map[string]any) any {
			for _, change := range changes {
				change(places)
			}

			return places
		}
	}
	each := func(key string, value any) func([]map[string]any) any {
		return func(places []map[string]any) any {
			for _, one := range places {
				one[key] = value
			}

			return places
		}
	}
	unit := func(name, unit string) func([]map[string]any) any {
		return func(places []map[string]any) any {
			for _, one := range places {
				units, _ := one["hourly_units"].(map[string]string)
				units[name] = unit
			}

			return places
		}
	}

	const (
		metres100 = 328
		rain      = "Rain is forecast."
		snow      = "Snow is forecast."
	)

	for _, tc := range []struct {
		name   string
		minute int
		change func([]map[string]any) any
		// feet are the airfield's, -1 for not known.
		feet int
		want string
	}{
		{"on the hour", 0, all(), metres100, "18°C 1023 hPa 260/10"},
		{"half an hour later", 30, all(), metres100, "18.5°C 1023 hPa 260/10"},
		{"1,000 ft higher", 0, all(), metres100 + 1000, "16°C 1023 hPa 260/10"},
		{"200 ft lower", 0, all(), metres100 - 200, "18.4°C 1023 hPa 260/10"},
		{"a height not known", 0, each("elevation", nil), 2000, "18°C 1023 hPa 260/10"},
		{"a height beyond belief", 0, each("elevation", 99999), 2000, "18°C 1023 hPa 260/10"},
		{"an elevation not known", 0, all(), -1, "18°C 1023 hPa 260/10"},
		{"the wind turns by the north", 30, all(
			hours(groundDirection, 350.0, 10.0), hours(groundSpeed, 10.0, 10.0),
		), metres100, "18.5°C 1023 hPa 360/10"},
		{
			"null then", 30, all(hours(groundTemp, nil, 20.0), hours(groundQNH, 1000.0, nil)),
			metres100, "?°C ? hPa 260/10",
		},
		{
			"null in an hour", 0, all(hours(groundTemp, 7.0, nil), hours(groundQNH, 1000.0, nil)),
			metres100, "7°C 1000 hPa 260/10",
		},
		{"no speed", 0, hours(groundSpeed, nil, 10.0), metres100, "18°C 1023 hPa ?"},
		{"no direction", 30, hours(groundDirection, 10.0, nil), metres100, "18.5°C 1023 hPa ?"},
		{"calm", 0, hours(groundSpeed, 0.0, 0.0), metres100, "18°C 1023 hPa calm"},
		{"beyond belief", 0, all(
			hours(groundTemp, 99.0, 99.0), hours(groundQNH, 0.0, 0.0),
			hours(groundSpeed, 401.0, 401.0), hours(groundRain, -1.0, -1.0),
		), metres100, "?°C ? hPa ?"},
		{"another unit", 0, all(
			unit(groundTemp, "°F"), unit(groundQNH, "inHg"), unit(groundSpeed, "km/h"),
			unit(groundRain, "inch"), hours(groundRain, 5.0, 5.0),
		), metres100, "?°C ? hPa ?"},
		{"not there", 0, all(
			eachList(groundTemp, func([]any) []any { return nil }),
			eachList(groundRain, func([]any) []any { return nil }),
		), metres100, "?°C 1023 hPa 260/10"},
		// What falls until 15:00.
		{"rain", 0, hours(groundRain, 0.0, 0.1), metres100, "18°C 1023 hPa 260/10 " + rain},
		{"rain before", 30, hours(groundRain, 3.0, 0.09), metres100, "18.5°C 1023 hPa 260/10"},
		{"rain not known", 30, hours(groundRain, 3.0, nil), metres100, "18.5°C 1023 hPa 260/10"},
		{"rain at no temperature", 0, all(
			hours(groundRain, 0.0, 2.0), hours(groundTemp, nil, nil),
		), metres100, "?°C 1023 hPa 260/10 " + rain},
		{"snow", 0, all(
			hours(groundRain, 0.0, 2.0), hours(groundTemp, 1.0, 1.0),
		), metres100, "1°C 1023 hPa 260/10 " + snow},
		{"just rain", 0, all(
			hours(groundRain, 0.0, 2.0), hours(groundTemp, 1.1, 1.0),
		), metres100, "1.1°C 1023 hPa 260/10 " + rain},
		{"snow up there", 0, all(
			hours(groundRain, 0.0, 2.0), hours(groundTemp, 4.0, 4.0),
		), metres100 + 2000, "0°C 1023 hPa 260/10 " + snow},
		{"before the first hour", -5 * 60, all(), metres100, "none"},
		{"in the last hour", 20 * 60, all(), metres100, "38°C 1023 hPa 260/10"},
		{"after it", 20*60 + 1, all(), metres100, "none"},
	} {
		feet := &tc.feet
		if tc.feet < 0 {
			feet = nil
		}

		if got := airText(groundOf(t, tc.minute, tc.change), feet); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}

	// A list of another length is no answer to what was asked.
	r, err := requestOf(exampleURL)
	if err != nil {
		t.Fatal(err)
	}

	places := placesIn(r, fresh)
	eachList(groundQNH, func(values []any) []any { return values[1:] })(places)

	_, err = New("test").winds(WindsArg{URL: exampleURL, Status: http200},
		answerJSONOf(t, places))
	if problemOf(err).Code != ProblemWindAnswer {
		t.Errorf("a pressure less: %v", err)
	}
}

// turning is a wind of 10 kt at the ground whose direction is by the hour: 90
// degrees at 14:00Z and ten more each hour, of which there is none above.
func turning(_, _, ft float64, at time.Time) (float64, float64) {
	if ft > 0 {
		return 90, 0
	}

	return 90 + 10*at.Sub(exampleAt(14, 0)).Hours(), 10
}

// Each airfield has the air of the time the flight is there, by which its
// runway is chosen, and the figures say so.
func TestFieldsInWind(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{
		Name: exampleFile, With: []string{exampleLast, exampleLast + eastAlternate},
	})
	now, off := exampleAt(10, 42), exampleAt(14, 0)
	arg := FlightArg{Flight: p.flights[0].Head.ID, Air: new(airIn(t, p, off, now, turning))}

	got, err := p.plan(arg)
	if err != nil {
		t.Fatal(err)
	}

	text := func(plan *Plan) string {
		out := make([]string, len(plan.Fields))

		for i := range plan.Fields {
			one := &plan.Fields[i]

			temp := "?"
			if one.TempC != nil {
				temp = fmt.Sprintf("%d °C", *one.TempC)
			}

			out[i] = fmt.Sprintf("%s %s %s", one.Role, temp, one.Sums.Why)

			if len(one.Sums.Ends) > 0 {
				if end := &one.Sums.Ends[0]; end.HeadKt != nil {
					out[i] += fmt.Sprintf(" %s %d/%d", end.Name, *end.HeadKt, *end.CrossKt)
				}
			}

			out[i] += fmt.Sprintf(" %d", len(one.Sums.Assumed))
		}

		return strings.Join(out, ", ")
	}

	// It lands 41 min later, in a wind from 97°.
	if s := text(&got); s != "from 18 °C wind 11 9/-3 0, to 19 °C wind 08 10/2 0, "+
		"alternate 19 °C  0" {
		t.Error(s)
	}

	// The model's place is 200 m lower than EDFE, where it snows then.
	for place, tempC := range map[*flightplan.Point]float64{
		p.flights[0].Routes[0].end():             2,
		p.flights[0].Routes[0].diversion().end(): 30,
	} {
		at := p.forecasts[0].Ground[cornerAt(place)]
		at.HeightM = new(-100.0)

		for i := range at.TempC {
			at.TempC[i], at.Rain[i] = &tempC, new(1.0)
		}
	}

	got, err = p.plan(arg)
	if err != nil {
		t.Fatal(err)
	}

	for i, want := range []struct {
		tempC int
		hint  string
	}{{18, ""}, {1, "Snow is forecast."}, {30, "Rain is forecast."}} {
		if one := got.Fields[i]; *one.TempC != want.tempC || one.Hint != want.hint {
			t.Errorf("%s: %d °C, %q", one.Role, *one.TempC, one.Hint)
		}

		if one := got.Fields[i]; one.QNH == nil || *one.QNH != 1023 {
			t.Errorf("%s: QNH %v", one.Role, one.QNH)
		}
	}

	arg.Air = nil

	got, err = p.plan(arg)
	if err != nil {
		t.Fatal(err)
	}

	if s := text(&got); s != "from ? longest 3, to ? longest 3, alternate ?  0" {
		t.Errorf("in still air: %s", s)
	}

	if qnh := got.Fields[0].QNH; qnh != nil {
		t.Errorf("in still air: QNH %d", *qnh)
	}
}

// A landing is when the flight is there, also where that isn't counted in the
// wind, and the one at the alternate after the way on. Where nobody knows
// when it is, its air isn't known.
func TestGroundTimes(t *testing.T) {
	t.Parallel()

	now, off := exampleAt(10, 42), exampleAt(14, 0)
	with := opening{Name: exampleFile, With: []string{exampleLast, exampleLast + eastAlternate}}

	// The temperatures tell the minutes after 14:00Z, a degree each hour.
	minutes := func(p *Planner, blows weather) string {
		air := airIn(t, p, off, now, blows)
		f := p.flights[0]

		blown, err := p.aloft(f, &air)
		if err != nil {
			t.Fatal(err)
		}

		picked := (&stop{Flight: f, Route: f.Routes[0]}).pick(Picks{})
		picked.Air = blown

		s, err := sumsOf(picked)
		if err != nil {
			t.Fatal(err)
		}

		// Without an aircraft nothing is flown.
		if one := (&sums{Pick: picked}).groundAir(); one.From == nil || one.To != nil ||
			one.Alternate != nil {
			t.Errorf("no aircraft: %+v", one)
		}

		all := s.groundAir()

		var out []string

		for _, one := range []*airfieldAir{all.From, all.To, all.Alternate} {
			if one == nil {
				out = append(out, "?")
			} else {
				out = append(out, strconv.Itoa(whole((*one.TempC-18)*60)))
			}
		}

		return strings.Join(out, " ")
	}

	calm := func(_, _, _ float64, _ time.Time) (float64, float64) { return 0, 0 }
	storm := func(_, _, _ float64, _ time.Time) (float64, float64) { return 120, 300 }

	if got := minutes(openedPlanner(t, with), calm); got != "0 41 58" {
		t.Errorf("calm: %s", got)
	}

	if got := minutes(openedPlanner(t, with), storm); got != "0 41 ?" {
		t.Errorf("too much wind: %s", got)
	}

	// Of SimBrief's it is as long as it plans.
	p := New("test")
	exampleOpen(t, p, exampleDA40)
	openAnswer(t, p).SimBrief.AlternateTime = 90 * time.Minute

	if got := minutes(p, calm); got != "0 41 131" {
		t.Errorf("SimBrief's: %s", got)
	}

	p.flights[0].Routes[0].File.SimBrief.AlternateTime = 0

	if got := minutes(p, calm); got != "0 41 ?" {
		t.Errorf("SimBrief's, not known: %s", got)
	}
}
