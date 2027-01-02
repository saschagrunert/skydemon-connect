package webplan

import (
	"cmp"
	"fmt"
	"strings"
	"testing"
	"time"
)

// stormFrom is a sky with a thunderstorm over EDKB alone in the hours from first to
// last.
func stormFrom(first, last time.Time) someSky {
	return func(lat, lon float64, when time.Time, _ string, v map[string]float64) {
		if lat > 50.7 && lat < 50.9 && lon > 7 && lon < 7.3 &&
			!when.Before(first) && !when.After(last) {
			v[groundCode] = 95
		}
	}
}

// What is at home as the flights back land there, each at its time, is told once
// where it is so for all of them, and else at the one it is for.
func TestDestinationsHome(t *testing.T) {
	t.Parallel()

	windy := func(_, _ float64, _ time.Time, _ string, v map[string]float64) {
		v[groundSpeed], v[groundGust] = 20, 24
	}
	both := func(all ...someSky) someSky {
		return func(lat, lon float64, when time.Time, model string, v map[string]float64) {
			for _, one := range all {
				one(lat, lon, when, model, v)
			}
		}
	}

	const (
		long = "=11 1500 asphalt 0 0"
		// fine are those found where nothing is to be told of them.
		fine = "EBWW back, EDEE back, EDNN back, EDSS back, EDSX back"
	)

	for _, tc := range []struct {
		name string
		// edkb is what changes of it, see outingIn.
		edkb string
		back time.Time
		sky  someSky
		home string
		want string
		// found is fine for "".
		found string
	}{
		{name: "fine", edkb: long, back: exampleAt(17, 0), want: "17:44 to 17:51"},
		{
			name: "a storm as all land", edkb: long, back: exampleAt(17, 0),
			sky:  stormFrom(exampleAt(18, 0), exampleAt(18, 0)),
			want: "17:44 to 17:51 (thunderstorms)",
		},
		{
			name: "a storm once all are there", edkb: long, back: exampleAt(17, 0),
			sky:  stormFrom(exampleAt(19, 0), exampleAt(20, 0)),
			want: "17:44 to 17:51",
		},
		{
			// It counts against those that land in it.
			name: "a storm as some land", edkb: long, back: exampleAt(17, 10),
			sky:   both(windy, stormFrom(exampleAt(19, 0), exampleAt(19, 0))),
			want:  "17:50 to 18:08",
			found: "EBWW back, EDNN back, EDSS back, EDSX back, EDEE back (home: thunderstorms)",
		},
		{
			name: "dark at home", edkb: long, back: exampleAt(19, 15),
			want: "19:59 to 20:06 (after sunset)",
		},
		{
			name: "closed", edkb: "\t\t- * 1500/1700", back: exampleAt(17, 0),
			home: "!Opens 15:00Z", want: "17:44 to 17:51 (!runway tight; !Closed from 17:00Z)",
		},
		{
			// The lighter ones need some metres less, which is told once all the same.
			name: "too short", edkb: "=11 380 asphalt 0 0", back: exampleAt(17, 0),
			home: "!!runway 100 m too short",
			want: "17:44 to 17:51 (!!runway 220 m too short)",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			p, arg := outingPlanner(t, map[string]string{"EDKB": tc.edkb})
			arg.Back = new(tc.back.UnixMilli())

			got := findIn(t, p, arg, tc.sky)
			clock := func(ms int64) string { return time.UnixMilli(ms).UTC().Format("15:04") }

			if text := strings.Trim(signsOf(got.Home.Marks), " ()"); text != tc.home {
				t.Errorf("home %q, want %q", text, tc.home)
			}

			if text := fmt.Sprintf("%s to %s%s", clock(got.Back.At), clock(*got.BackLast),
				signsOf(got.Back.Marks)); text != tc.want {
				t.Errorf("back %q, want %q", text, tc.want)
			}

			if text, want := codesFound(&got), cmp.Or(tc.found, fine); text != want {
				t.Errorf("found %q, want %q", text, want)
			}
		})
	}
}

// The fuel is told as the flight's page tells it: what the rule asks for, and a trip
// that the usual fuel isn't enough for.
func TestDestinationsFuel(t *testing.T) {
	t.Parallel()

	const rule = "min of fuel, the rule is 30 min)"

	// In each of the two tanks.
	for _, tc := range []struct{ litres, holding, want string }{
		{"74", "45", "EBWW back, EDEE back, "},
		{"27", "0", "EBWW back, EDEE back, "},
		{"20", "0", "EBWW back (!refuel there), EDEE back (!refuel there), "},
		// More than its own reserves ask for, as it has no holding time.
		{"16.3", "0", "EBWW (!lands with 25 " + rule + " back, EDSX (!lands with 28 " + rule + " back, "},
		{"15", "0", "EBWW (!needs more fuel than usual) back (!needs more fuel than usual), "},
	} {
		p, arg := outingIn(t, openedPlanner(t, opening{Name: exampleDA40, With: []string{
			`DefaultValue="74.00"`, `DefaultValue="` + tc.litres + `"`,
			`HoldingMinutes="45"`, `HoldingMinutes="` + tc.holding + `"`,
		}}), nil)
		arg.Back = new(exampleAt(17, 0).UnixMilli())

		got := findIn(t, p, arg, nil)
		if text := codesFound(&got); !strings.HasPrefix(text, tc.want) {
			t.Errorf("%s l, %s min: %q, want %q", tc.litres, tc.holding, text, tc.want)
		}
	}
}

// At night the rule asks for more, by the time of each flight, also in still air.
func TestDestinationsFuelAtNight(t *testing.T) {
	t.Parallel()

	p, arg := outingPlanner(t, nil)
	arg.Departure, arg.Back = exampleAt(20, 0).UnixMilli(), new(exampleAt(23, 0).UnixMilli())

	search, why, err := p.outingOf(&arg)
	if err != nil || why != nil {
		t.Fatal(why, err)
	}

	search.fly()

	home, err := search.flown(search.Goals[0].Home, *search.Back, &outingSky{})
	if err != nil {
		t.Fatal(err)
	}

	if got := home.ruleMin(); got != nightReserveMin {
		t.Errorf("%d min at night", got)
	}
}

// The runway counted is a paved one that is long enough in the weather, wet where it
// rains.
func TestDestinationsRunway(t *testing.T) {
	t.Parallel()

	rain := func(_, _ float64, _ time.Time, _ string, v map[string]float64) { v[groundRain] = 1 }
	// The air is as thin as on a mountain.
	thin := func(lat, _ float64, _ time.Time, _ string, v map[string]float64) {
		if lat < 50 {
			v[groundTemp], v[groundQNH], v[groundRain] = 49, 900, 1
		}
	}

	for _, tc := range []struct {
		name string
		edss string
		sky  someSky
		want string
	}{
		{"dry", "09 720 asphalt 0 0", nil, "300 m left of 720, wet false"},
		{"wet", "09 720 asphalt 0 0", rain, "240 m left of 720, wet true"},
		{
			"the grass is longer and into the wind", "09 1500 grass 0 0,18 720 asphalt 0 0", nil,
			"300 m left of 720, wet false",
		},
		{"too short by then", "09 720 asphalt 0 0", thin, "left out"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			p, arg := outingPlanner(t, map[string]string{"EDSS": "=" + tc.edss})
			one := p.listing().Aircraft[0]

			_, err := p.takeMine(Mine{Distances: []OwnOf{{
				Name: one.Name, Registration: one.Registration, TakeoffM: 400, LandingM: 400,
			}}})
			if err != nil {
				t.Fatal(err)
			}

			text := "left out"
			got := findIn(t, p, arg, tc.sky)

			for _, one := range got.Found {
				if one.Place.Airfield.ID == "EDSS" {
					text = fmt.Sprintf("%d m left of %d, wet %t%s",
						*one.LeftM, one.LengthM, one.Wet, signsOf(one.Place.Marks))
				}
			}

			if text != tc.want {
				t.Errorf("%s, want %s", text, tc.want)
			}
		})
	}
}

// One beside several better ones counts less once.
func TestInTurn(t *testing.T) {
	t.Parallel()

	one := func(id string, lat, score float64) scored {
		return scored{
			Place: DestinationPlace{Airfield: Airfield{ID: id}, Lat: lat, Lon: 7},
			Score: score,
		}
	}
	all := []scored{
		one("Far", 52, 29), one("Third", 50.1, 2), one("First", 50, 0), one("Second", 50.05, 1),
		one("Farther", 53, 26.5),
	}
	inTurn(all)

	got := make([]string, 0, len(all))
	for _, each := range all {
		got = append(got, fmt.Sprintf("%s %v", each.Place.Airfield.ID, each.Score))
	}

	const want = "First 0, Second 26, Farther 26.5, Third 27, Far 29"
	if text := strings.Join(got, ", "); text != want {
		t.Errorf("%s, want %s", text, want)
	}
}
