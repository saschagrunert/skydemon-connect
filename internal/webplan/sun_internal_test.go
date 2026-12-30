package webplan

import (
	"testing"
	"time"
)

// The times almanacs have for places all over, to the minute, in UTC: what is
// worked out here is within two minutes of them.
func TestSun(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		lat, lon float64
		// Between sunset and sunrise there is one midnight, by the sun.
		sunset, sunrise string
	}{
		{"London, June", 51.51, -0.13, "2023-06-21 20:21", "2023-06-22 03:43"},
		{"London, December", 51.51, -0.13, "2023-12-21 15:53", "2023-12-22 08:04"},
		{"London, equinox", 51.51, -0.13, "2023-03-20 18:13", "2023-03-21 06:01"},
		{"New York, June", 40.71, -74.01, "2023-06-22 00:31", "2023-06-22 09:25"},
		{"New York, December", 40.71, -74.01, "2023-12-21 21:32", "2023-12-22 12:17"},
		{"Honolulu, June", 21.31, -157.86, "2023-06-22 05:16", "2023-06-22 15:50"},
		{"Singapore, equinox", 1.35, 103.82, "2023-03-20 11:16", "2023-03-20 23:10"},
		{"Quito, June", -0.22, -78.51, "2023-06-21 23:19", "2023-06-22 11:12"},
		{"Sydney, December", -33.87, 151.21, "2023-12-21 09:05", "2023-12-21 18:42"},
		{"Sydney, June", -33.87, 151.21, "2023-06-21 06:54", "2023-06-21 21:00"},
		{"Auckland, December", -36.85, 174.76, "2023-12-21 07:39", "2023-12-21 16:59"},
		{"Auckland, June", -36.85, 174.76, "2023-06-21 05:11", "2023-06-21 19:33"},
	} {
		parsed := func(text string) time.Time {
			when, err := time.Parse("2006-01-02 15:04", text)
			if err != nil {
				t.Fatal(err)
			}

			return when
		}

		sunset, sunrise := parsed(tc.sunset), parsed(tc.sunrise)

		// Also just behind the one and just before the other.
		for _, when := range []time.Time{
			sunset.Add(3 * time.Minute), sunset.Add(sunrise.Sub(sunset) / 2),
			sunrise.Add(-3 * time.Minute),
		} {
			got, ok := nightAt(tc.lat, tc.lon, when)
			if !ok || got.Sunset.Sub(sunset).Abs() > 2*time.Minute ||
				got.Sunrise.Sub(sunrise).Abs() > 2*time.Minute {
				t.Errorf("%s: at %v %t, from %v to %v", tc.name, when, ok, got.Sunset, got.Sunrise)
			}
		}

		for _, when := range []time.Time{
			sunset.Add(-3 * time.Minute), sunrise.Add(3 * time.Minute),
			sunrise.Add(sunset.Add(solarDay).Sub(sunrise) / 2),
		} {
			if got, ok := nightAt(tc.lat, tc.lon, when); ok {
				t.Errorf("%s: dark at %v, from %v to %v", tc.name, when, got.Sunset, got.Sunrise)
			}
		}
	}
}

// Where the sun stays up there is no night, and where it stays down one without
// an end. Between the two, one has only one.
func TestSunAtPoles(t *testing.T) {
	t.Parallel()

	const (
		north = 78.22
		east  = 15.65
	)

	for _, tc := range []struct {
		name     string
		lat, lon float64
		day      time.Time
		dark     bool
	}{
		{"Longyearbyen, June", north, east, time.Date(2023, time.June, 21, 0, 0, 0, 0, time.UTC), false},
		{"Longyearbyen, December", north, east, time.Date(2023, time.December, 21, 0, 0, 0, 0, time.UTC), true},
		{"McMurdo, June", -77.85, 166.67, time.Date(2023, time.June, 21, 0, 0, 0, 0, time.UTC), true},
		{"McMurdo, December", -77.85, 166.67, time.Date(2023, time.December, 21, 0, 0, 0, 0, time.UTC), false},
		{"the pole", 90, 0, time.Date(2023, time.June, 21, 0, 0, 0, 0, time.UTC), false},
		{"the other pole", -90, 0, time.Date(2023, time.June, 21, 0, 0, 0, 0, time.UTC), true},
	} {
		for hour := range 24 {
			got, ok := nightAt(tc.lat, tc.lon, tc.day.Add(time.Duration(hour)*time.Hour))
			if ok != tc.dark || got != (night{}) {
				t.Errorf("%s, %d h: %t, %+v", tc.name, hour, ok, got)
			}
		}
	}

	// Its first sunrise is in the middle of February, its last sunset at the end
	// of October.
	for name, tc := range map[string]struct {
		from  time.Time
		isEnd func(night) bool
		month time.Month
	}{
		"first sunrise": {
			time.Date(2023, time.January, 1, 0, 0, 0, 0, time.UTC),
			func(n night) bool { return n.Sunset.IsZero() && !n.Sunrise.IsZero() },
			time.February,
		},
		"last sunset": {
			time.Date(2023, time.September, 1, 0, 0, 0, 0, time.UTC),
			func(n night) bool { return n.Sunrise.IsZero() && !n.Sunset.IsZero() },
			time.October,
		},
	} {
		when := tc.from

		for when.Sub(tc.from) < 100*solarDay {
			if got, ok := nightAt(north, east, when); ok && tc.isEnd(got) {
				break
			}

			when = when.Add(time.Hour)
		}

		if when.Month() != tc.month || when.Day() < 10 {
			t.Errorf("%s: %v", name, when)
		}
	}
}

// Wherever and whenever, a night is around its time, within a day, and has a
// day before it and after it.
func TestSunEverywhere(t *testing.T) {
	t.Parallel()

	first := time.Date(2026, time.January, 1, 0, 0, 0, 0, time.UTC)

	for lat := -90; lat <= 90; lat += 10 {
		for lon := -180; lon <= 180; lon += 45 {
			for hours := 0; hours < 365*24; hours += 67 {
				when := first.Add(time.Duration(hours) * time.Hour)
				lat, lon := float64(lat), float64(lon)

				got, ok := nightAt(lat, lon, when)
				if !ok {
					continue
				}

				before, after := when.Sub(got.Sunset), got.Sunrise.Sub(when)
				if !got.Sunset.IsZero() && (before < -time.Minute || before > solarDay ||
					!isLight(lat, lon, got.Sunset.Add(-2*time.Minute))) ||
					!got.Sunrise.IsZero() && (after < -time.Minute || after > solarDay ||
						!isLight(lat, lon, got.Sunrise.Add(2*time.Minute))) {
					t.Fatalf("%v, %v at %v: %+v", lat, lon, when, got)
				}
			}
		}
	}
}
