package webplan

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// someSky changes the values that a model has for a place and a time.
type someSky func(lat, lon float64, when time.Time, model string, values map[string]float64)

// calmSky is a fine day with 8 kt from the west everywhere.
func calmSky() map[string]float64 {
	return map[string]float64{
		groundTemp: 15, groundQNH: 1018, groundSpeed: 8, groundDirection: 270,
		groundRain: 0, groundGust: 12, groundLow: 10, groundCode: 1,
	}
}

// answersTo is what Open-Meteo would answer to o: about the airfields, and about the
// ways there, on which the wind is as on the ground.
func answersTo(tb testing.TB, search *outing, sky someSky) ([]byte, []byte) {
	tb.Helper()

	first, last := search.hours()
	place := func(lat, lon float64, names []string, suffix string, levels []int) map[string]any {
		units, hourly := map[string]string{"time": "unixtime"}, map[string][]any{}

		for when := first; !when.After(last); when = when.Add(time.Hour) {
			hourly["time"] = append(hourly["time"], when.Unix())

			for _, model := range names {
				values := calmSky()
				if sky != nil {
					sky(lat, lon, when, model, values)
				}

				for name, value := range values {
					full := name + fmt.Sprintf(suffix, model)
					units[full] = map[string]string{groundGust: unitSpeed}[name] + groundUnits()[name]
					hourly[full] = append(hourly[full], value)
				}

				for _, hPa := range levels {
					for name, value := range map[string]float64{
						windSpeed: values[groundSpeed], windDirection: values[groundDirection],
						levelHeight: standardFt(hPa) * position.FeetToMeters,
					} {
						full := name + pressureName(hPa)
						units[full] = map[string]string{
							windSpeed: unitSpeed, windDirection: "°", levelHeight: "m",
						}[name]
						hourly[full] = append(hourly[full], value)
					}
				}
			}
		}

		return map[string]any{
			"latitude": lat, "longitude": lon, "elevation": 100.0,
			"hourly_units": units, "hourly": hourly,
		}
	}

	names := make([]string, 0, len(models()))
	for _, one := range models() {
		names = append(names, one.Asked)
	}

	fields := make([]map[string]any, 0, len(search.spots()))

	for _, one := range search.spots() {
		lat, lon := one.degrees()
		fields = append(fields, place(lat, lon, names, "_%s", nil))
	}

	asked := search.way()
	way := make([]map[string]any, 0, len(asked.Of.Corners))

	for _, one := range asked.Of.Corners {
		lat, lon := one.degrees()
		way = append(way, place(lat, lon, []string{gfs().Asked}, "%.0s", asked.Of.Levels))
	}

	return answerJSONOf(tb, fields), answerJSONOf(tb, way)
}

// findIn are the destinations of p for arg in a sky, nil for a calm one.
func findIn(tb testing.TB, p *Planner, arg DestinationsArg, sky someSky) Destinations {
	tb.Helper()

	search, why, err := p.outingOf(&arg)
	if err != nil || why != nil {
		tb.Fatal(why, err)
	}

	search.fly()

	fields, way := answersTo(tb, search, sky)

	out, err := p.destinations(DestinationsFindArg{
		Search: arg, FieldsStatus: 200, FieldsSize: len(fields), WayStatus: 200,
	}, slices.Concat(fields, way))
	if err != nil {
		tb.Fatal(err)
	}

	return out
}

// outingFields are made-up airfields about 80 NM around EDKB, one in each direction,
// and eight that are no destination.
func outingFields() []string {
	const paved, tail = "\t500\t09 1500 asphalt 0 0,18 1500 asphalt 0 0\t", "\t"

	return []string{
		"airports\t2026-06-20",
		"A\tEDSS\tSouthfield\t49.37000\t7.16000" + paved + "DE" + tail,
		// Not as far as from the others, and like it.
		"A\tEDSX\tSouthfield Two\t49.45000\t7.30000" + paved + "DE" + tail,
		"A\tEDNA\tToo near\t50.45000\t7.16000" + paved + "DE" + tail,
		"A\tEDGR\tGrass\t50.60000\t9.30000\t500\t09 1500 grass 0 0\tDE" + tail,
		"A\tEDKZ\tToo short\t50.62000\t9.20000\t500\t09 400 asphalt 0 0\tDE" + tail,
		"H\tEDHH\tHospital\t50.64000\t9.20000\t500\t\tDE" + tail,
		"A\tETAA\tOf the forces Air Base\t50.66000\t9.30000" + paved + "DE" + tail,
		"A\tUKAA\tWithout flights\t50.70000\t9.30000" + paved + "UA" + tail,
		"A\tEDKB\tBonn-Hangelar\t50.76900\t7.16300\t197\t11 800 asphalt 0 0\tDE" + tail,
		"A\tEDEE\tEastfield\t50.77000\t9.36000" + paved + "DE" + tail,
		"A\tEBWW\tWestfield\t50.77100\t4.96000" + paved + "BE" + tail,
		"A\tEDNN\tNorthfield\t52.17000\t7.16000" + paved + "DE" + tail,
		"A\tEDFF\tToo far\t54.77000\t7.16000" + paved + "DE" + tail,
	}
}

// outingPlanner has these and an aircraft, and each change made to one of the lines:
// more behind it, or behind "=" other runways.
func outingPlanner(tb testing.TB, more map[string]string) (*Planner, DestinationsArg) {
	tb.Helper()

	return outingIn(tb, quickPlanner(tb), more)
}

// outingIn is the same of a planner that has the aircraft.
func outingIn(tb testing.TB, p *Planner, more map[string]string) (*Planner, DestinationsArg) {
	tb.Helper()

	lines := outingFields()
	for i, line := range lines {
		for code, text := range more {
			if !strings.Contains(line, "\t"+code+"\t") {
				continue
			}

			if runway, ok := strings.CutPrefix(text, "="); ok {
				parts := strings.Split(line, "\t")
				parts[6] = runway
				lines[i] = strings.Join(parts, "\t")
			} else {
				lines[i] += text
			}
		}
	}

	_, err := p.airports(None{}, []byte(strings.Join(lines, "\n")+"\n"))
	if err != nil {
		tb.Fatal(err)
	}

	return p, DestinationsArg{
		From: "edkb", Aircraft: p.listing().Aircraft[0].ID, Ready: "",
		Departure: exampleAt(14, 0).UnixMilli(), Back: nil, Minutes: 60,
		Now: exampleNow().UnixMilli(),
	}
}

// codesFound are those of the destinations, each with its marks.
func codesFound(got *Destinations) string {
	out := make([]string, 0, len(got.Found))

	for i := range got.Found {
		one := &got.Found[i]

		text := one.Place.Airfield.ID + signsOf(one.Place.Marks)
		if one.Back != nil {
			text += " back" + signsOf(one.Back.Place.Marks)
		}

		out = append(out, text)
	}

	return strings.Join(out, ", ")
}

// signsOf are marks as text, "!" for what to look at.
func signsOf(marks []Mark) string {
	out := make([]string, 0, len(marks))

	for _, one := range marks {
		sign := map[MarkKind]string{MarkWarning: "!", MarkKnown: "", MarkBad: "!!"}[one.Kind]
		out = append(out, sign+spaced(strings.Join(one.Words, " ")))
	}

	if len(out) == 0 {
		return ""
	}

	return " (" + strings.Join(out, "; ") + ")"
}

// Those asked about are open to all, as far as the aircraft flies, and have a paved
// runway that it lands on and leaves again.
func TestDestinationsAsked(t *testing.T) {
	t.Parallel()

	p, arg := outingPlanner(t, nil)

	search, why, err := p.outingOf(&arg)
	if err != nil || why != nil {
		t.Fatal(why, err)
	}

	got := make([]string, 0, len(search.Goals))
	for i := range search.Goals {
		got = append(got, search.Goals[i].Field.ID)
	}

	slices.Sort(got)

	if want := []string{"EBWW", "EDEE", "EDNN", "EDSS", "EDSX"}; !slices.Equal(got, want) {
		t.Errorf("%v, want %v", got, want)
	}

	asked, err := p.destinationsRequest(arg)
	if err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(asked.Terrain, []string{"N40E000.gz"}) ||
		!strings.Contains(*asked.FieldsURL, "latitude=49.4,49.5,50.8,50.8,50.8,52.2&") ||
		!strings.Contains(
			*asked.FieldsURL,
			"&start_hour=2026-06-20T14:00&end_hour=2026-06-20T17:00",
		) ||
		!strings.Contains(
			*asked.WayURL,
			"&hourly=cloud_cover_low,weather_code,wind_speed_925hPa,",
		) {
		t.Errorf("%+v %s %s", asked, *asked.FieldsURL, *asked.WayURL)
	}

	// Until after the flight back.
	arg.Back = new(exampleAt(30, 0).UnixMilli())

	asked, err = p.destinationsRequest(arg)
	if err != nil || !strings.Contains(*asked.FieldsURL, "&end_hour=2026-06-21T09:00") {
		t.Errorf("%v %s", err, *asked.FieldsURL)
	}
}

// Of many airfields beside each other some are asked about everywhere.
func TestDestinationsSpread(t *testing.T) {
	t.Parallel()

	p, arg := outingPlanner(t, nil)
	lines := outingFields()[:1]

	for i := range 300 {
		lines = append(lines, fmt.Sprintf(
			"A\tED%02d\tOne of many\t%.5f\t%.5f\t500\t09 1500 asphalt 0 0\tDE\t",
			i, 49.3+float64(i)*0.005, 9.1+float64(i%7)*0.02))
		if i == 290 {
			lines = append(lines, outingFields()[9])
		}
	}

	lines = append(lines, outingFields()[12])
	slices.SortStableFunc(lines[1:], func(a, b string) int {
		return strings.Compare(strings.Split(a, "\t")[3], strings.Split(b, "\t")[3])
	})

	_, err := p.airports(None{}, []byte(strings.Join(lines, "\n")+"\n"))
	if err != nil {
		t.Fatal(err)
	}

	search, why, err := p.outingOf(&arg)
	if err != nil || why != nil {
		t.Fatal(why, err)
	}

	hasNorth := slices.ContainsFunc(search.Goals, func(g goal) bool { return g.Field.ID == "EDNN" })
	if len(search.Goals) >= mostAsked || len(search.Goals) < mostAsked/2 || !hasNorth {
		t.Errorf("%d airfields, the one in the north %t", len(search.Goals), hasNorth)
	}

	if way := search.fly(); len(way) != 1 || len(search.way().Of.Corners) > mostCells {
		t.Errorf("%v, %d places on the ways", way, len(search.way().Of.Corners))
	}
}

// The best weather comes first, and what speaks against a place is told: by the
// model that has it, where the finest one doesn't.
func TestDestinations(t *testing.T) {
	t.Parallel()

	const (
		south, east = 49.5, 9.0
		north, west = 52.0, 5.5
	)

	for _, tc := range []struct {
		name string
		more map[string]string
		mine int
		back time.Duration
		sky  someSky
		want string
	}{
		{
			name: "fine", want: "EBWW, EDNN, EDSS, EDEE, EDSX",
		},
		{
			name: "rain in the east, a storm in the south",
			sky: func(lat, lon float64, _ time.Time, _ string, v map[string]float64) {
				if lon > east {
					v[groundCode], v[groundRain], v[groundLow] = 61, 1.5, 60
				}

				if lat < south {
					v[groundCode] = 95
				}
			},
			want: "EBWW, EDNN, EDSX, EDEE, EDSS (thunderstorms)",
		},
		{
			name: "fog by the coarsest alone, and a full sky",
			sky: func(lat, lon float64, _ time.Time, model string, v map[string]float64) {
				if lon > east && model == gfs().Asked {
					v[groundCode] = 45
				}

				if lat > north {
					v[groundLow] = 97
				}
			},
			want: "EBWW, EDSS, EDSX, EDNN (low cloud), EDEE (fog by GFS)",
		},
		{
			name: "much wind from the south in the west, and snow",
			mine: 10,
			sky: func(lat, lon float64, _ time.Time, _ string, v map[string]float64) {
				if lon < west {
					v[groundDirection], v[groundSpeed], v[groundGust] = 225, 20, 32
				}

				if lat > north {
					v[groundCode] = 73
				}
			},
			want: "EDSS, EDEE, EDSX, EDNN (snow), EBWW (!23 kt across, over your 10 kt; gusts 32 kt)",
		},
		{
			name: "closed, and to be asked",
			more: map[string]string{
				"EDEE": "\t\t- * 0700/1000", "EDSS": "\tP",
				"EDNN": "\t\t- * 0700/1000;?",
			},
			want: "EBWW, EDSX, EDNN (PPR from 10:00Z), EDSS (PPR), EDEE (!Closed from 10:00Z)",
		},
		{
			name: "closed as the flight leaves for home",
			more: map[string]string{"EDEE": "\t\t- * 0700/1600"},
			back: 3 * time.Hour,
			want: "EBWW back, EDNN back, EDSS back, EDSX back, EDEE back (!Closed from 16:00Z)",
		},
		{
			name: "a storm when the flight leaves for home, and in the dark",
			back: 6 * time.Hour,
			sky: func(lat, _ float64, when time.Time, _ string, v map[string]float64) {
				if lat > north && when.After(exampleAt(18, 0)) {
					v[groundCode] = 95
				}
			},
			want: "EBWW back (after sunset), " +
				"EDEE back (after sunset), " +
				"EDSS back (after sunset), " +
				"EDSX back (after sunset), " +
				"EDNN back (thunderstorms; after sunset)",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			p, arg := outingPlanner(t, tc.more)
			if tc.mine > 0 {
				one := p.listing().Aircraft[0]

				_, err := p.takeMine(Mine{Distances: []OwnOf{{
					Name: one.Name, Registration: one.Registration, CrossLimitKt: tc.mine,
				}}})
				if err != nil {
					t.Fatal(err)
				}
			}

			if tc.back > 0 {
				arg.Back = new(exampleAt(14, 0).Add(tc.back).UnixMilli())
			}

			got := findIn(t, p, arg, tc.sky)
			if text := codesFound(&got); text != tc.want {
				t.Errorf("%s, want %s", text, tc.want)
			}
		})
	}
}

// A destination has the figures of its flight in the wind of then, and the weather.
func TestDestinationsFigures(t *testing.T) {
	t.Parallel()

	p, arg := outingPlanner(t, nil)
	arg.Back = new(exampleAt(17, 0).UnixMilli())

	windy := func(_, _ float64, _ time.Time, _ string, v map[string]float64) {
		v[groundSpeed], v[groundGust], v[groundRain] = 20, 24, 0.26
	}
	got := findIn(t, p, arg, windy)

	figures := func(code string) string {
		i := slices.IndexFunc(got.Found, func(d Destination) bool {
			return d.Place.Airfield.ID == code
		})
		one := &got.Found[i]
		air := one.Place.Weather

		return fmt.Sprintf("%q %v NM %03d° %d min, %d back, %d m, "+
			"%s %d °C %03d° %d kt G%d", one.Country,
			one.NM, one.Track, one.Minutes, one.Back.Minutes,
			one.LengthM, air.Sky, *air.TempC,
			air.Wind.From, air.Wind.Kt, *air.Wind.GustKt)
	}

	const calm = ", 1500 m, clear 15 °C 270° 20 kt G24"

	for code, want := range map[string]string{
		"EBWW": `"Belgium" 83.7 NM 270° 59 min, 40 back` + calm,
		"EDEE": `"" 83.4 NM 090° 40 min, 58 back` + calm,
	} {
		if text := figures(code); text != want {
			t.Errorf("%s: %s, want %s", code, text, want)
		}
	}

	if !got.Wind || !slices.Equal(got.By, []string{"ICON-D2"}) ||
		got.Home.Airfield.ID != "EDKB" || got.Home.Weather.Sky != SkyClear ||
		got.Home.At != arg.Departure ||
		got.Back.At != *arg.Back+(40*time.Minute).Milliseconds() ||
		*got.BackLast != *arg.Back+(58*time.Minute).Milliseconds() {
		t.Errorf("%+v", got)
	}

	// Without an answer about the ways it is as far both ways.
	search, _, err := p.outingOf(&arg)
	if err != nil {
		t.Fatal(err)
	}

	search.fly()

	fields, way := answersTo(t, search, windy)
	for _, answer := range [][]byte{nil, []byte("{}"), way[:len(way)/2]} {
		got, err = p.destinations(DestinationsFindArg{
			Search: arg, FieldsStatus: 200, FieldsSize: len(fields), WayStatus: 200,
		}, slices.Concat(fields, answer))
		if err != nil || got.Wind || got.Found[0].Minutes != got.Found[0].Back.Minutes {
			t.Errorf("%v, %+v", err, got.Found)
		}
	}
}

// Over high ground a flight is told of its altitude, and there is none where the
// aircraft doesn't get over that.
func TestDestinationsHigh(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		ft   int
		want string
	}{
		{1000, "EBWW, EDNN, EDSS, EDEE, EDSX"},
		{9600, "EBWW, EDSS, EDEE, EDSX, EDNN (high ground, at 12,500 ft)"},
		{20000, "EBWW, EDSS, EDEE, EDSX"},
	} {
		p, arg := outingPlanner(t, nil)

		_, err := p.readTerrain(None{}, testTerrain(t, hill{Lat: 51.5, Lon: 7.16, Ft: tc.ft}))
		if err != nil {
			t.Fatal(err)
		}

		got := findIn(t, p, arg, nil)
		if text := codesFound(&got); text != tc.want {
			t.Errorf("%d ft: %s, want %s", tc.ft, text, tc.want)
		}
	}
}

// Why there is nothing to ask for, and what can't be asked.
func TestDestinationsWhyNot(t *testing.T) {
	t.Parallel()

	p, fine := outingPlanner(t, nil)

	for _, tc := range []struct {
		change func(*DestinationsArg)
		want   string
	}{
		{func(a *DestinationsArg) { a.From = "nowhere" }, "from"},
		{func(a *DestinationsArg) { a.From = "" }, "from"},
		{func(a *DestinationsArg) { a.From = "EDKB EDEE" }, "from"},
		{func(a *DestinationsArg) { a.Departure += 8 * day.Milliseconds() }, "ahead"},
		{func(a *DestinationsArg) { a.Back = new(a.Departure + 8*day.Milliseconds()) }, "ahead"},
		{func(a *DestinationsArg) { a.From = "UKAA"; a.Minutes = 15 }, "none"},
		{func(a *DestinationsArg) { a.Minutes = 10 }, "bad-call"},
		{func(a *DestinationsArg) { a.Minutes = 300 }, "bad-call"},
		{func(a *DestinationsArg) { a.Back = new(a.Departure) }, "bad-call"},
		{func(a *DestinationsArg) { a.Aircraft = "other" }, "gone"},
	} {
		arg := fine
		tc.change(&arg)

		asked, err := p.destinationsRequest(arg)
		got := ""

		if problem, ok := errors.AsType[*problemError](err); ok {
			got = string(problem.Code)
		} else if asked.Why != nil {
			got = string(*asked.Why)
		}

		if got != tc.want || asked.FieldsURL != nil {
			t.Errorf("%+v: %s, want %s", arg, got, tc.want)
		}

		// Nobody asked for it then.
		_, err = p.destinations(DestinationsFindArg{Search: arg}, nil)
		if err == nil {
			t.Errorf("%+v: an answer", arg)
		}
	}

	for status, data := range map[int]string{429: "{}", 500: "", 200: "[1, 2]"} {
		_, err := p.destinations(DestinationsFindArg{
			Search: fine, FieldsStatus: status, FieldsSize: len(data),
		}, []byte(data))
		if err == nil {
			t.Errorf("%d %s: no problem", status, data)
		}
	}
}

// What the sky looks like, by the model's code.
func TestLooks(t *testing.T) {
	t.Parallel()

	for code, want := range map[float64]DestinationSky{
		0: SkyClear, 1: SkyClear, 2: SkyPart, 3: SkyCloudy, 45: SkyFog, 48: SkyFog, 51: SkyRain,
		67: SkyRain, 71: SkySnow, 77: SkySnow, 80: SkyRain, 82: SkyRain, 85: SkySnow, 86: SkySnow,
		95: SkyStorm, 99: SkyStorm,
	} {
		if got := (&airfieldAir{Code: &code}).looks(); got != want {
			t.Errorf("%v: %s, want %s", code, got, want)
		}
	}

	if got := (&airfieldAir{}).looks(); got != "" {
		t.Errorf("%s without a code", got)
	}
}

// The sky on the way counts, and is told, where the airfields have a fine day.
func TestDestinationsWay(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		code, low float64
		want      string
		least     float64
	}{
		"fine":   {1, 0, "", 0},
		"fog":    {45, 0, "", badWayFog},
		"storm":  {95, 0, "thunderstorms on the way", badWayStorm},
		"clouds": {3, 100, "low cloud on the way", badWayCloud},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p, arg := outingPlanner(t, nil)
			score := func(sky someSky) (float64, string) {
				search, _, err := p.outingOf(&arg)
				if err != nil {
					t.Fatal(err)
				}

				search.fly()

				fields, way := answersTo(t, search, sky)

				air, err := search.sky(fields)
				if err != nil {
					t.Fatal(err)
				}

				air.Way = search.wayAir(way)

				one, err := search.scored(&search.Goals[0], air)
				if err != nil || one == nil {
					t.Fatal(one, err)
				}

				return one.Score, strings.Trim(signsOf(one.Place.Marks), " ()")
			}

			// Only the places on the ways are at whole degrees.
			got, marks := score(
				func(lat, lon float64, _ time.Time, _ string, v map[string]float64) {
					if lat == math.Round(lat) && lon == math.Round(lon) {
						v[groundCode], v[groundLow] = tc.code, tc.low
					} else {
						v[groundLow] = 0
					}
				},
			)
			fine, _ := score(func(_, _ float64, _ time.Time, _ string, v map[string]float64) {
				v[groundLow] = 0
			})

			if more := got - fine; math.Abs(more-tc.least) > 1e-6 || marks != tc.want {
				t.Errorf("%v more and %q, want %v and %q", more, marks, tc.least, tc.want)
			}
		})
	}
}

// What else counts against a destination has its points, and its mark.
func TestJudged(t *testing.T) {
	t.Parallel()

	byDay := &pick{Route: &planned{Head: Route{Rules: RulesVFR}}}
	good := &takenEnd{Verdict: distances.OK}
	hours := func(state HoursState, words string) *FieldFacts {
		return &FieldFacts{Hours: &FieldHours{State: state, Words: words}}
	}

	for name, tc := range map[string]struct {
		judge func(*judged)
		want  string
		bad   float64
	}{
		"tight": {func(j *judged) {
			j.flight(&sums{Levels: []int{2500}}, &takenEnd{Verdict: distances.Tight})
		}, "!runway tight", badTight},
		"empty": {func(j *judged) {
			j.flight(&sums{Levels: []int{2500}, Fueled: true, Left: -1}, good)
		}, "!needs more fuel than usual", badFuel},
		"reserve": {func(j *judged) {
			need := &Needed{Spare: new(-2.0)}
			j.flight(&sums{Levels: []int{2500}, Fueled: true, Left: 1, Needed: need}, good)
		}, "!needs more fuel than usual", badFuel},
		"enough": {func(j *judged) {
			j.flight(&sums{Levels: []int{2500}, Pick: byDay, Fueled: true, Left: 1, LeftMin: 30}, good)
		}, "", 0},
		"rule": {func(j *judged) {
			j.flight(&sums{Levels: []int{2500}, Pick: byDay, Fueled: true, Left: 1, LeftMin: 29}, good)
		}, "!lands with 29 min of fuel, the rule is 30 min", badFuel},
		"short": {func(j *judged) {
			j.runway(&takenEnd{Verdict: distances.Short, LeftM: -1200, Wet: true})
		}, "!!runway 1,200 m too short when wet", badShort},
		"unknown hours": {func(j *judged) { j.hours(nil); j.hours(&FieldFacts{}) }, "", 0},
		"ppr":           {func(j *judged) { j.hours(&FieldFacts{PPR: true}) }, "PPR", badAsk},
		"closed":        {func(j *judged) { j.hours(hours(HoursShut, "closed")) }, "!closed", badShut},
		"ask":           {func(j *judged) { j.hours(hours(HoursAsk, "PPR then")) }, "PPR then", badAsk},
		"large": {func(j *judged) {
			j.size([]distances.End{{LengthM: 900}, {LengthM: largeM}})
		}, "", badLarge},
		"small": {func(j *judged) { j.size([]distances.End{{LengthM: largeM - 1}}) }, "", 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			j := (&outing{Figures: &craftFigures{}}).judge()
			tc.judge(j)

			if got := strings.Trim(signsOf(j.Marks), " ()"); got != tc.want || j.Score != tc.bad {
				t.Errorf("%q and %v, want %q and %v", got, j.Score, tc.want, tc.bad)
			}
		})
	}
}
