package webplan

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// dayText are the hours of d in short, each with what it has, e.g.
// "10:00 ICON-D2: 0 30% 0mm 20kt fog, 5 90% 1.2mm 20kt": only those that differ
// from the one before.
func dayText(d *FieldDay) string {
	if d == nil {
		return "nil"
	}

	var (
		out  []string
		last string
	)

	for i, one := range d.Hours {
		said := ""
		if one.Low != nil {
			said += fmt.Sprintf(" %d%%", *one.Low)
		}

		if one.RainMm != nil {
			said += fmt.Sprintf(" %gmm", *one.RainMm)
		}

		if one.GustKt != nil {
			said += fmt.Sprintf(" %dkt", *one.GustKt)
		}

		if one.Fog {
			said += " fog"
		}

		if one.Thunder {
			said += " thunder"
		}

		if i == 0 || said != last {
			out = append(out, fmt.Sprintf("%d%s", i, said))
		}

		last = said
	}

	return fmt.Sprintf("%s %s: %s", time.UnixMilli(d.From).UTC().Format("02 15:04"),
		strings.Join(d.By, " and "), strings.Join(out, ", "))
}

// withDay has p know the example's airfields' own air, whose values a change is
// made to, asked for at now for a departure at off.
func withDay(
	tb testing.TB, p *Planner, off, now time.Time, change func(hourly map[string][]any),
) Air {
	tb.Helper()

	air := airIn(tb, p, off, now, fresh)
	asked := askedFor(tb, p, 0, map[string]int64{p.flights[0].Head.ID: off.UnixMilli()}, now)
	places := fieldPlaces(tb, *asked.FieldsURL, p.forecasts[0].Asked)

	for _, one := range places {
		hourly, _ := one["hourly"].(map[string][]any)
		change(hourly)
	}

	_, err := p.fieldWinds(
		FieldWindsArg{Winds: air.Winds, URL: *asked.FieldsURL, Status: http200},
		answerJSONOf(tb, places))
	if err != nil {
		tb.Fatal(err)
	}

	return air
}

// The hours at an airfield: from now on, as far as the flight leaves room.
func TestFieldDay(t *testing.T) {
	t.Parallel()

	const iconD2, iconEU = "_dwd_icon_d2_native", "_dwd_icon_eu"

	set := func(name string, at int, value any) func(map[string][]any) {
		return func(hourly map[string][]any) { hourly[name][at] = value }
	}

	for name, tc := range map[string]struct {
		// Since midnight.
		now, off time.Duration
		change   func(hourly map[string][]any)
		want     string
	}{
		"fair": {
			0, 0, func(map[string][]any) {},
			"20 10:00 ICON-D2: 0 30% 0mm 20kt",
		},
		// What falls is that of the hour before a value, and so is the code. Of the
		// clouds an hour has the more of both its ends.
		"each in its hour": {0, 0, func(hourly map[string][]any) {
			set(groundLow+iconD2, 5, 94.4)(hourly)
			set(groundRain+iconD2, 7, 1.25)(hourly)
			set(groundCode+iconD2, 7, 95.0)(hourly)
			set(groundCode+iconD2, 8, 45.0)(hourly)
			set(groundCode+iconD2, 9, 48.0)(hourly)
			set(groundCode+iconD2, 10, 99.0)(hourly)
			set(groundGust+iconD2, 12, 33.0)(hourly)
		}, "20 10:00 ICON-D2: 0 30% 0mm 20kt, 4 94% 0mm 20kt, 6 30% 1.3mm 20kt thunder, " +
			"7 30% 0mm 20kt fog, 9 30% 0mm 20kt thunder, 10 30% 0mm 20kt, 11 30% 0mm 33kt, " +
			"12 30% 0mm 20kt"},
		"not all known": {0, 0, func(hourly map[string][]any) {
			for _, one := range []string{groundLow, groundRain, groundCode, groundGust} {
				clear(hourly[one+iconD2])
			}
		}, "20 10:00 ICON-D2: 0"},
		// The next model goes on where the first one ends.
		"two models": {0, 0, func(hourly map[string][]any) {
			clear(hourly[groundTemp+iconD2][20:])
		}, "20 10:00 ICON-D2 and ICON-EU: 0 30% 0mm 20kt, 19 31% 0mm 21kt"},
		"an hour of none": {0, 0, func(hourly map[string][]any) {
			for _, one := range models() {
				hourly[groundTemp+"_"+one.Asked][5] = nil
			}
		}, "20 10:00 ICON-D2: 0 30% 0mm 20kt, 4, 5 30% 0mm 20kt"},
		"without any": {0, 0, func(hourly map[string][]any) {
			for _, one := range models() {
				clear(hourly[groundTemp+"_"+one.Asked])
			}
		}, "nil"},
		// No earlier than the forecast.
		"tomorrow": {
			10 * time.Hour, 30 * time.Hour, func(map[string][]any) {},
			"21 00:00 ICON-D2: 0 30% 0mm 20kt",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			p := New("test")
			exampleOpen(t, p, exampleFile)

			off, now := exampleAt(14, 0), exampleAt(10, 42)
			if tc.off > 0 {
				off, now = exampleAt(0, 0).Add(tc.off), exampleAt(0, 0).Add(tc.now)
			}

			withDay(t, p, off, now, tc.change)

			got := planAt(t, p, off, now).Fields[0].Day
			if s := dayText(got); s != tc.want {
				t.Errorf("%s, want %s", s, tc.want)
			}
		})
	}
}

// Without the airfields' own air there is no day, and with it there is one for
// both, whose hours are the same whatever is picked.
func TestFieldDays(t *testing.T) {
	t.Parallel()

	p := New("test")
	exampleOpen(t, p, exampleFile)

	now := exampleAt(10, 42)
	airIn(t, p, exampleAt(14, 0), now, fresh)

	before := planAt(t, p, exampleAt(14, 0), now)
	for i := range before.Fields {
		if before.Fields[i].Day != nil {
			t.Errorf("%+v", before.Fields[i].Day)
		}
	}

	withDay(t, p, exampleAt(14, 0), now, func(map[string][]any) {})

	for hour := 11; hour < 18; hour++ {
		got := planAt(t, p, exampleAt(hour, 30), now)
		for i := range got.Fields {
			one := &got.Fields[i]
			if s := dayText(one.Day); s != "20 10:00 ICON-D2: 0 30% 0mm 20kt" {
				t.Errorf("%s at %d: %s", one.Role, hour, s)
			}

			if len(one.Day.Hours) != dayHours {
				t.Errorf("%d hours", len(one.Day.Hours))
			}

			if at := (*one.At - one.Day.From) / time.Hour.Milliseconds(); at < 0 ||
				at >= dayHours-hoursAfter {
				t.Errorf("it is there in hour %d", at)
			}
		}
	}
}
