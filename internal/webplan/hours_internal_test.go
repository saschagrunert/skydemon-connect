package webplan

import (
	"maps"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// departuresOf are the departures to compare for the n-th flight of p, in air.
func departuresOf(
	tb testing.TB, p *Planner, n int, air Air, own map[string]int64, now time.Time,
) Hours {
	tb.Helper()

	got, err := p.hours(&HoursArg{
		Flight: p.flights[n].Head.ID, Picks: Picks{}, Air: air, Departures: own,
		Now: now.UnixMilli(),
	})
	if err != nil {
		tb.Fatal(err)
	}

	return got
}

// departuresText are departures in short, one that is planned with a star, and the
// flight as planned with two.
func departuresText(got *Hours) string {
	names := make([]string, 0, len(got.Choices))

	for i := range got.Choices {
		one, stars := &got.Choices[i], 0

		for _, is := range []bool{one.Planned, one.Plan} {
			if is {
				stars++
			}
		}

		names = append(names, one.Short+strings.Repeat("*", stars))
	}

	return strings.Join(names, " ")
}

// Whole hours around a departure, as many as there are altitudes: six for the
// example, which leaves at 14:00Z. The forecast is got for around.
func TestHours(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		around, now time.Time
		// own is the route's own departure, the zero time for none.
		own  time.Time
		want string
	}{
		"as planned": {
			exampleAt(14, 0), exampleAt(10, 42), exampleAt(14, 0),
			"12:00 13:00 14:00** 15:00 16:00 17:00",
		},
		"soon": {
			exampleAt(14, 0), exampleAt(13, 42), exampleAt(14, 0),
			"14:00** 15:00 16:00 17:00 18:00 19:00",
		},
		"an hour that is too soon": {
			exampleAt(14, 0), exampleAt(12, 50), exampleAt(14, 0),
			"14:00** 15:00 16:00 17:00 18:00 19:00",
		},
		"another one": {
			exampleAt(18, 0), exampleAt(10, 42), exampleAt(14, 0),
			"14:00** 16:00 17:00 18:00 19:00 20:00",
		},
		"not on the hour": {
			exampleAt(18, 40), exampleAt(10, 42), exampleAt(14, 0),
			"14:00** 17:00 18:00 18:40 20:00 21:00",
		},
		"near to its own": {
			exampleAt(14, 5), exampleAt(10, 42), exampleAt(14, 0),
			"12:00 13:00 14:00** 14:05 15:00 16:00",
		},
		"its own is past": {
			exampleAt(17, 5), exampleAt(16, 48), exampleAt(14, 0),
			"17:05* 18:00 19:00 20:00 21:00 22:00",
		},
		"its own is another day's": {
			exampleAt(14, 0).AddDate(0, 0, 1), exampleAt(10, 42), exampleAt(14, 0),
			"12:00 13:00 14:00* 15:00 16:00 17:00",
		},
		"without its own": {
			exampleAt(14, 0), exampleAt(10, 42),
			time.Time{},
			"12:00 13:00 14:00* 15:00 16:00 17:00",
		},
		"past itself": {
			exampleAt(14, 0), exampleAt(15, 22), exampleAt(14, 0),
			"14:00** 15:40 17:00 18:00 19:00 20:00",
		},
		"through midnight": {
			exampleAt(23, 0), exampleAt(10, 42),
			time.Time{},
			"21:00 22:00 23:00* 00:00 01:00 02:00",
		},
	} {
		p := openedPlanner(t, opening{Name: exampleFile})
		p.flights[0].Routes[0].Head.OffBlocks = nil

		if !tc.own.IsZero() {
			p.flights[0].Routes[0].Head.OffBlocks = new(tc.own.UnixMilli())
		}

		// Got earlier, where the departure is past by now.
		got := tc.now
		if tc.around.Before(got) {
			got = tc.around.Add(-time.Hour)
		}

		hours := departuresOf(t, p, 0, airIn(t, p, tc.around, got, fresh), nil, tc.now)
		if text := departuresText(&hours); text != tc.want {
			t.Errorf("%s: %s", name, text)
		}

		// One that is picked has the others stay as they are.
		if first := hours.Choices[0]; first.Name != first.Short+"Z" ||
			hours.Departures[first.ID] == nil {
			t.Errorf("%s: %s, %v", name, first.Name, hours.Departures)
		}
	}
}

// Where a forecast ends, or the flight is flown otherwise.
func TestHoursWithin(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	id := p.flights[0].Head.ID
	air := airIn(t, p, exampleAt(14, 0), exampleAt(10, 42), fresh)

	// It is for 18 hours after 14:00Z, and as long as the flight may take.
	air.Departure = exampleAt(14, 0).Add(17 * time.Hour).UnixMilli()

	hours := departuresOf(t, p, 0, air, nil, exampleAt(10, 42))
	if text := departuresText(&hours); text != "03:00 04:00 05:00 06:00 07:00* 08:00" {
		t.Errorf("at its end: %s", text)
	}

	air.Departure = exampleAt(14, 0).AddDate(0, 0, 1).UnixMilli()

	_, err := p.hours(&HoursArg{Flight: id, Air: air})
	if problemOf(err).Code != ProblemWindGone {
		t.Errorf("after it: %v", err)
	}

	_, err = p.hours(&HoursArg{Flight: "f", Air: air})
	if problemOf(err).Code != ProblemGone {
		t.Errorf("of no flight: %v", err)
	}

	// At another altitude none is as planned, but one is at the planned time.
	air.Departure = exampleAt(14, 0).UnixMilli()

	hours, err = p.hours(&HoursArg{
		Flight: id, Picks: Picks{Altitude: "6500"}, Air: air, Now: exampleAt(13, 30).UnixMilli(),
	})
	if text := departuresText(&hours); err != nil ||
		text != "14:00* 15:00 16:00 17:00 18:00 19:00" || hours.Choices[0].Top != 6500 {
		t.Errorf("higher: %s, %v", text, err)
	}
}

// Each is as the plan for that departure has it.
func TestHoursAsPlanned(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})
	air := airIn(t, p, exampleAt(14, 0), exampleAt(13, 30),
		func(_, _, _ float64, at time.Time) (float64, float64) {
			return 300, 5 * at.Sub(exampleAt(13, 0)).Hours()
		})

	minutes := make([]int, 0, 6)

	hours := departuresOf(t, p, 0, air, nil, exampleAt(13, 30))
	for i, off := range []int{14, 15, 16, 17, 18, 19} {
		air.Departure = exampleAt(off, 0).UnixMilli()

		got, want := hours.Choices[i], planIn(t, p, &air).Flown
		if *got.Minutes != *want.Minutes || *got.Trip != *want.Trip ||
			*got.Wind.Tail != *want.Wind.Tail {
			t.Errorf("at %d: %d min, %.1f L, want %d min, %.1f L",
				off, *got.Minutes, *got.Trip, *want.Minutes, *want.Trip)
		}

		minutes = append(minutes, *got.Minutes)
	}

	if !slices.IsSortedFunc(minutes, func(a, b int) int { return b - a }) ||
		minutes[0] == minutes[5] {
		t.Errorf("more wind from behind, and %v min", minutes)
	}
}

// planIn is the plan of the first flight of p in air.
func planIn(tb testing.TB, p *Planner, air *Air) Plan {
	tb.Helper()

	got, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Air: air})
	if err != nil {
		tb.Fatal(err)
	}

	return got
}

// marksText are the marks of hours that have any, by their longest or their
// shortest words.
func marksText(hours *Hours, isShort bool) string {
	var out []string

	for i := range hours.Choices {
		one := &hours.Choices[i]
		if len(one.Marks) == 0 {
			continue
		}

		words := make([]string, len(one.Marks))

		for k, mark := range one.Marks {
			words[k] = string(mark.Kind) + " " + mark.Words[0]
			if isShort {
				words[k] = mark.Words[len(mark.Words)-1]
			}
		}

		out = append(out, one.Short+" "+strings.Join(words, " and "))
	}

	return strings.Join(out, ", ")
}

// What there is to look at then: the wind turns across the runways 11 and 29 of
// EDKB and 08 and 26 of EDFE after 16:30Z, and the sun sets at 19:38Z at EDFE.
func TestHoursMarks(t *testing.T) {
	t.Parallel()

	turns := func(_, _, _ float64, at time.Time) (float64, float64) {
		if at.Before(exampleAt(17, 0)) {
			return 280, 20
		}

		return 190, 20
	}

	for _, tc := range []struct {
		name    string
		limitKt int
		around  time.Time
		want    string
		short   string
	}{
		{
			"without a limit", 0, exampleAt(14, 0), "19:00 known lands after sunset", "19:00 dark",
		},
		{
			"a crosswind", 12, exampleAt(15, 0),
			"17:00 warning crosswind at EDKB and EDFE, 18:00 warning crosswind at EDKB and EDFE, " +
				"19:00 warning crosswind at EDKB and EDFE and known lands after sunset",
			"17:00 cross, 18:00 cross, 19:00 cross and dark",
		},
		{
			"the night", 0, exampleAt(19, 0),
			"19:00 known lands after sunset, 20:00 known leaves and lands after sunset, " +
				"21:00 known leaves and lands after sunset",
			"19:00 dark, 20:00 dark, 21:00 dark",
		},
		{
			"a crosswind at night", 12, exampleAt(21, 0).Add(3 * time.Hour),
			"22:00 warning crosswind at EDKB and EDFE and known leaves and lands after sunset, " +
				"23:00 warning crosswind at EDKB and EDFE and known leaves and lands after sunset, " +
				"00:00 warning crosswind at EDKB and EDFE and known leaves and lands before sunrise, " +
				"01:00 warning crosswind at EDKB and EDFE and known leaves and lands before sunrise, " +
				"02:00 warning crosswind at EDKB and EDFE and known leaves and lands before sunrise, " +
				"03:00 warning crosswind at EDKB and EDFE and known leaves before sunrise",
			"22:00 cross and dark, 23:00 cross and dark, 00:00 cross and dark, " +
				"01:00 cross and dark, 02:00 cross and dark, 03:00 cross and dark",
		},
	} {
		p := limited(t, tc.limitKt)

		hours := departuresOf(t, p, 0, airIn(t, p, tc.around, exampleAt(13, 0), turns), nil,
			exampleAt(13, 0))
		// The first is the route's own.
		if text := marksText(&hours, false); text != tc.want {
			t.Errorf("%s: %s", tc.name, text)
		}

		if text := marksText(&hours, true); text != tc.short {
			t.Errorf("%s, in short: %s", tc.name, text)
		}
	}
}

// The weather of then, by the TAF, and runways that are too short.
func TestHoursMarksOfWeather(t *testing.T) {
	t.Parallel()

	now := exampleAt(13, 42)
	p := reportedPlanner(t)
	takeMine(t, p, `{"distances":[{"name":"Diamond DA40D","registration":"D-EXXX",`+
		`"takeoffM":0,"landingM":2000,"crossLimitKt":0}],"minima":[{"ceilingFt":1000,"visibilityM":0}]}`)
	takeReport(t, p, KindTAF, "EDFE",
		"TAF EDFE 201100Z 2012/2112 29006KT 9999 FEW042 BECMG 2016/2017 BKN005", now)

	air := airIn(t, p, exampleAt(14, 0), now, fresh)
	hours := departuresOf(t, p, 0, air, nil, now)

	text := marksText(&hours, false)
	for _, want := range []string{
		"14:00 bad EDFE too short,", "17:00 bad EDFE too short and warning weather at EDFE",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("no %q in %s", want, text)
		}
	}

	if text := marksText(&hours, true); !strings.Contains(text, "18:00 rwy and wx") {
		t.Errorf("in short: %s", text)
	}
}

// Where no report tells the weather of then, a ring has what the forecast has of
// it: the worst alone, and only against minima that the pilot has.
func TestHoursMarksForeseen(t *testing.T) {
	t.Parallel()

	const (
		iconD2 = "_dwd_icon_d2_native"
		// Nobody has minima for a flight by IFR but the pilot.
		vfr, ifr = `Rules="Vfr"`, `Rules="Ifr"`
		// The first hour of the forecast is 13:00, and a code is of the hour
		// before its time.
		at15 = 3
	)

	now := exampleAt(13, 42)

	for name, tc := range map[string]struct {
		rules   string
		reports bool
		change  func(hourly map[string][]any)
		want    string
		short   string
	}{
		"nothing": {vfr, false, func(map[string][]any) {}, "", ""},
		"a storm": {ifr, false, func(hourly map[string][]any) {
			hourly[groundCode+iconD2][at15] = 95.0
			hourly[groundLow+iconD2][at15] = 100.0
		}, "15:00 known thunderstorms forecast at EDKB and EDFE", "15:00 storm"},
		"fog": {vfr, false, func(hourly map[string][]any) {
			hourly[groundCode+iconD2][at15] = 45.0
			hourly[groundLow+iconD2][at15] = 100.0
		}, "15:00 known fog forecast at EDKB and EDFE, " +
			"16:00 known low cloud forecast at EDKB and EDFE", "15:00 fog, 16:00 cloud"},
		"without minima": {ifr, false, func(hourly map[string][]any) {
			hourly[groundCode+iconD2][at15] = 45.0
			hourly[groundLow+iconD2][at15] = 100.0
		}, "", ""},
		"not all of the sky": {vfr, false, func(hourly map[string][]any) {
			hourly[groundLow+iconD2][at15] = 93.0
		}, "", ""},
		// The report that reaches the time has the say.
		"with a TAF": {vfr, true, func(hourly map[string][]any) {
			hourly[groundCode+iconD2][at15] = 95.0
		}, "15:00 known thunderstorms forecast at EDKB", "15:00 storm"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, opening{Name: exampleFile, With: []string{vfr, tc.rules}})

			air := withDay(t, p, exampleAt(14, 0), now, tc.change)
			if tc.reports {
				takeReport(t, p, KindTAF, "EDFE", "TAF EDFE"+fairTAF, now)
			}

			hours := departuresOf(t, p, 0, air, nil, now)
			if got := marksText(&hours, false); !strings.HasPrefix(got, tc.want) ||
				tc.want == "" && strings.Contains(got, "forecast") {
				t.Errorf("%q, want %q", got, tc.want)
			}

			if got := marksText(&hours, true); !strings.HasPrefix(got, tc.short) {
				t.Errorf("in short %q, want %q", got, tc.short)
			}
		})
	}
}

// The others of a trip leave by it, too: the way back after the landing, and
// none before the one ahead of it has landed.
func TestHoursOfTrip(t *testing.T) {
	t.Parallel()

	p, now := examplePlanner(t), exampleAt(10, 42)
	there, back := p.flights[0].Head.ID, p.flights[1].Head.ID
	air := airIn(t, p, exampleAt(14, 0), now, fresh)

	// textOf are the departures of a flight with those of another one.
	textOf := func(hours *Hours, other string) string {
		out := make([]string, 0, len(hours.Choices))

		for i := range hours.Choices {
			one := &hours.Choices[i]
			leaves := "-"

			if ms, ok := hours.Departures[one.ID][other]; ok {
				leaves = time.UnixMilli(ms).UTC().Format("15:04")
			}

			out = append(out, one.Short+" "+leaves)
		}

		return strings.Join(out, ", ")
	}

	hours := departuresOf(t, p, 0, air, nil, now)

	const want = "12:00 16:30, 13:00 16:30, 14:00 16:30, 15:00 16:30, 16:00 17:15, 17:00 18:15"
	if text := textOf(&hours, back); text != want {
		t.Errorf("there: %s", text)
	}

	for id, all := range hours.Departures {
		if strconv.FormatInt(all[there], 10) != id || !maps.Equal(all,
			map[string]int64{there: all[there], back: all[back]}) {
			t.Errorf("%s: %v", id, all)
		}
	}

	// The way back isn't flown before the landing of a later way there.
	air.Departure = exampleAt(18, 0).UnixMilli()
	own := map[string]int64{there: exampleAt(16, 0).UnixMilli()}
	hours = departuresOf(t, p, 1, air, own, now)

	const home = "17:00 16:00, 18:00 16:00, 19:00 16:00, 20:00 16:00, 21:00 16:00, 22:00 16:00"
	if text := textOf(&hours, there); text != home {
		t.Errorf("back: %s", text)
	}

	// The others don't count in a forecast that isn't for them.
	air = airIn(t, p, exampleAt(14, 0), now, fresh)
	p.flights[1].PlannedFt += 10000
	hours = departuresOf(t, p, 0, air, nil, now)

	if text := textOf(&hours, back); !strings.HasPrefix(text, "12:00 -, 13:00 -, 14:00 -,") {
		t.Errorf("alone: %s", text)
	}
}

func BenchmarkHours(b *testing.B) {
	p := examplePlanner(b)
	air := airIn(b, p, exampleAt(14, 0), exampleAt(10, 42), fresh)

	for b.Loop() {
		departuresOf(b, p, 0, air, nil, exampleAt(10, 42))
	}
}
