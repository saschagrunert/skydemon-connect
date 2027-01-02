package webplan

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

// weatherText is the weather a flight runs into in short, each with its parts:
// "ice 7-48".
func weatherText(all []Weather) string {
	out := make([]string, 0, len(all))

	for _, one := range all {
		parts := []string{string(one.Kind)}
		for _, in := range one.In {
			parts = append(parts, fmt.Sprintf("%.0f-%.0f", in[0], in[1]))
		}

		out = append(out, strings.Join(parts, " "))
	}

	return strings.Join(out, ", ")
}

func TestShowersOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		code, cape *float64
		want       WeatherKind
	}{
		{nil, new(3000.0), ""},
		{new(3.0), new(3000.0), ""},
		{new(63.0), new(3000.0), ""},
		{new(79.0), nil, ""},
		{new(80.0), nil, WeatherShowers},
		{new(82.0), new(999.0), WeatherShowers},
		{new(80.0), new(1000.0), WeatherThunder},
		{new(83.0), new(3000.0), ""},
		{new(85.0), new(0.0), WeatherShowers},
		{new(86.0), new(-1.0), WeatherShowers},
		{new(95.0), nil, WeatherThunder},
		{new(99.0), nil, WeatherThunder},
		{new(100.0), nil, ""},
	} {
		if got := showersOf(tc.code, tc.cape); got != tc.want {
			t.Errorf("code %v, CAPE %v: %q, want %q", tc.code, tc.cape, got, tc.want)
		}
	}
}

// The example's way is 74.1 NM, flown at 4,500 ft within 41 minutes, and the
// clouds at 850 hPa are from about 4,400 to 5,200 ft.
func TestWeather(t *testing.T) {
	t.Parallel()

	clouds := allValues(levelCover+"850hPa", 80)

	for name, tc := range map[string]struct {
		change func([]map[string]any) any
		picks  Picks
		rules  Rules
		want   string
	}{
		"none":             {change: allValues(groundCode, 3)},
		"clouds":           {change: clouds, want: "cloud 12-65"},
		"below the clouds": {change: clouds, picks: Picks{Altitude: "3500"}},
		"above them":       {change: clouds, picks: Picks{Altitude: "6500"}, want: "cloud 12-15 62-65"},
		"clouds by IFR":    {change: clouds, rules: RulesIFR},
		"icy clouds": {
			change: twice(clouds, allValues(groundZero, 1000)), want: "ice 12-65",
		},
		"icy clouds by IFR": {
			change: twice(clouds, allValues(groundZero, 1000)), rules: RulesIFR, want: "ice 12-65",
		},
		"icy only on top": {
			change: twice(clouds, allValues(groundZero, 1433)), picks: Picks{Altitude: "6500"},
			want: "ice 13-15 62-64, cloud 12-13 64-65",
		},
		"too cold to be water": {
			change: twice(clouds, allValues(groundZero, -1900)), want: "cloud 12-65",
		},
		"showers": {change: allValues(groundCode, 81), want: "showers 0-74"},
		"a thunderstorm in icy clouds": {
			change: twice(
				twice(clouds, allValues(groundZero, 1000)), allValues(groundCode, 95)),
			want: "thunder 0-74, ice 12-65",
		},
		"showers with much energy": {
			change: twice(allValues(groundCode, 80), allValues(groundCAPE, 1500)),
			want:   "thunder 0-74",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, opening{Name: exampleFile})
			if tc.rules != "" {
				p.flights[0].Routes[0].Head.Rules = tc.rules
			}

			air := skyIn(t, p, exampleAt(14, 0), tc.change)

			s := sumsIn(t, p, tc.picks, air)
			if got := weatherText(s.weather()); got != tc.want {
				t.Errorf("%q, want %q", got, tc.want)
			}
		})
	}
}

// sumsIn is the first flight of p as picked in an air.
func sumsIn(tb testing.TB, p *Planner, picks Picks, air *Air) *sums {
	tb.Helper()

	picked, err := p.pickOf(p.flights[0].Head.ID, picks, air)
	if err != nil {
		tb.Fatal(err)
	}

	s, err := sumsOf(picked)
	if err != nil {
		tb.Fatal(err)
	}

	return s
}

// A shower is there in the hour that the forecast sums it up at the end of: who
// leaves at 14:30 is in that of 15:00 for half an hour, and nothing of it in
// still air.
func TestWeatherByTheHour(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	air := skyIn(t, p, exampleAt(14, 30), eachList(groundCode, func(all []any) []any {
		for hour := range all {
			// The first hour is 10:00.
			all[hour] = map[bool]int{true: 80, false: 3}[hour == 5]
		}

		return all
	}))

	s := sumsIn(t, p, Picks{}, air)
	got := s.weather()

	if len(got) != 1 || got[0].Kind != WeatherShowers || got[0].In[0][0] != 0 {
		t.Fatalf("%s", weatherText(got))
	}

	const halfHour = 30
	if end, then := got[0].In[0][1], nmAt(s.Flown.moments(), halfHour); end < then-pieceNM ||
		end > then+pieceNM {
		t.Errorf("until %.1f NM, at %.1f NM at 15:00", end, then)
	}

	if got := sumsIn(t, p, Picks{}, nil).weather(); got != nil {
		t.Errorf("in still air %s", weatherText(got))
	}
}

func TestOutside(t *testing.T) {
	t.Parallel()

	got := outside([]span{{0, 10}, {20, 30}, {40, 50}}, []span{{5, 22}, {25, 26}, {40, 60}})
	if want := []span{{0, 5}, {22, 25}, {26, 30}}; !reflect.DeepEqual(got, want) {
		t.Errorf("%v, want %v", got, want)
	}

	got = gathered([]span{{20, 30}, {0, 10}, {10, 12}})
	if want := []span{{0, 12}, {20, 30}}; !reflect.DeepEqual(got, want) {
		t.Errorf("%v, want %v", got, want)
	}
}
