package webplan

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// The hours of an airfield as a flight is there, in words, by its state, with "!"
// where that is to look at.
func TestTimesheets(t *testing.T) {
	t.Parallel()

	const (
		// Its own hours at times, and all others on request.
		asks = "S-E * 0600/1830<SS+30,E-S * 0800/SS+30;?"
		// Without any word on the others.
		shuts = "0401-1031 W 0800/1600,0401-1031 67H 0700/1700"
	)

	for _, tc := range []struct{ text, at, want string }{
		{asks, "2027-07-01T05:59Z", "ask! PPR before 06:00Z"},
		{asks, "2027-07-01T06:00Z", "open Open to 18:30Z"},
		{asks, "2027-07-01T18:30Z", "ask! PPR from 18:30Z"},
		{asks, "2027-01-05T06:00Z", "ask! PPR before 08:00Z"},
		{asks, "2027-01-05T12:00Z", "open Open to 16:11Z"},
		// The day before summer time, its first, its last and the one after.
		{asks, "2027-03-27T07:00Z", "ask! PPR before 08:00Z"},
		{asks, "2027-03-28T07:00Z", "open Open to 18:27Z"},
		{asks, "2027-10-30T07:00Z", "open Open to 16:40Z"},
		{asks, "2027-10-31T07:00Z", "ask! PPR before 08:00Z"},
		{"- * 1700>SS/2000", "2027-07-01T19:00Z", "shut! Opens 19:48Z"},
		{"- * 1700>SS/2000", "2027-01-05T17:30Z", "open Open to 20:00Z"},
		// A Thursday, a Saturday, and Whit Monday.
		{shuts, "2027-07-01T07:30Z", "shut! Opens 08:00Z"},
		{shuts, "2027-07-03T07:30Z", "open Open to 17:00Z"},
		{shuts, "2027-05-17T07:30Z", "open Open to 17:00Z"},
		{shuts, "2027-05-18T07:30Z", "shut! Opens 08:00Z"},
		{shuts, "2027-07-01T16:30Z", "shut! Closed from 16:00Z"},
		{shuts, "2027-10-31T07:30Z", "open Open to 17:00Z"},
		{shuts, "2027-11-01T07:30Z", "shut! Closed"},
		// Without one for holidays they are as on other days but for W.
		{"- W 0800/1600", "2027-12-27T10:00Z", "open Open to 16:00Z"},
		{"- W 0800/1600", "2027-10-04T10:00Z", "open Open to 16:00Z"},
		{"- W 0800/1600", "2027-05-06T10:00Z", "shut! Closed"},
		{"- 12345 0800/1600", "2027-05-06T10:00Z", "open Open to 16:00Z"},
		{"- H 0800/1600", "2027-03-26T10:00Z", "open Open to 16:00Z"},
		{"- H 0800/1600", "2027-03-29T10:00Z", "open Open to 16:00Z"},
		// Over the new year.
		{"1101-0331 * 0800/1600", "2027-01-05T10:00Z", "open Open to 16:00Z"},
		{"1101-0331 * 0800/1600", "2027-04-01T10:00Z", "shut! Closed"},
		// The clock's.
		{"- * 0700/1900 L", "2027-07-01T06:30Z", "open Open to 18:00Z"},
		{"- * 0700/1900 L", "2027-01-05T06:30Z", "shut! Opens 07:00Z"},
		// All of the day, and over midnight.
		{"- * 0000/2400", "2027-07-01T23:59Z", "open Open"},
		{"- * 0000/0000", "2027-07-01T12:00Z", "open Open"},
		{"- * 2000/0400", "2027-07-01T01:00Z", "open Open to 04:00Z"},
		{"- * 2000/0400", "2027-07-01T21:00Z", "open Open"},
		{"- 4 2000/0400", "2027-07-01T01:00Z", "shut! Opens 20:00Z"},
		// Only on request it is as always.
		{"- * 0000/2400 ?", "2027-07-01T12:00Z", "ask PPR"},
		{"S-E * 0800/1600,E-S * 0000/2400 ?", "2027-01-05T12:00Z", "ask PPR"},
		// A part of the day, of all of which something else is told.
		{"- * 0000/2400 ?,- * 0800/1600", "2027-07-01T12:00Z", "open Open to 16:00Z"},
		{"- * 0800/1600,- * 1100/1300 ?", "2027-07-01T12:00Z", "ask! PPR from 11:00Z"},
		{"- * 0800/1600,- * 0800/1600 ?", "2027-07-01T12:00Z", "ask! PPR"},
		{"- * 0000/2400 ~", "2027-07-01T12:00Z", "unclear Hours in the AIP"},
		{"- * 0800/1600 L~;?", "2027-07-01T12:00Z", "unclear Hours in the AIP"},
	} {
		when, err := time.Parse("2006-01-02T15:04Z", tc.at)
		if err != nil {
			t.Fatal(err)
		}

		sheets := timesheetsOf(tc.text)
		got := sheets.told(&when, when, 50.769, 7.164)
		look := map[bool]string{true: "!", false: ""}[got.Look]

		if text := fmt.Sprintf("%s%s %s", got.State, look, got.Words); text != tc.want {
			t.Errorf("%s at %s: %q, want %q", tc.text, tc.at, text, tc.want)
		}

		// All of the day, without a gap.
		until := 0
		for _, one := range got.Spans {
			if one.From != until || one.To <= one.From {
				t.Errorf("%s at %s: %v", tc.text, tc.at, got.Spans)
			}

			until = one.To
		}

		if until != 1440 || got.Day != when.Truncate(day).UnixMilli() {
			t.Errorf("%s at %s: %v from %d", tc.text, tc.at, got.Spans, got.Day)
		}

		// Without a time there are those of today, and nothing of the flight.
		if got = sheets.told(nil, when, 50.769, 7.164); got.State+HoursState(got.Words) != "" ||
			got.Look || len(got.Spans) == 0 {
			t.Errorf("%s without a time: %+v", tc.text, got)
		}
	}
}

// What isn't hours is none.
func TestTimesheetsNone(t *testing.T) {
	t.Parallel()

	for _, text := range []string{"", ";?", "- *", "- * 0800", "0401 * 0800/1600", "- * 0800/1600 ? ?"} {
		if got := timesheetsOf(text); got != nil {
			t.Errorf("%q: %+v", text, got)
		}
	}

	// A time that can't be read is left out.
	when := time.Date(2027, 7, 1, 12, 0, 0, 0, time.UTC)
	for _, window := range []string{"08/1600", "0800/xxxx", "SR+x/1600", "x800<SS/1600", "1600/SR"} {
		if got := timesheetsOf("- * "+window).told(&when, when, 50, 7); got.State != HoursShut {
			t.Errorf("%s: %+v", window, got)
		}
	}

	if timesheetsOf("").told(&when, when, 50, 7) != nil {
		t.Error("hours of none")
	}
}

// The holidays of a year.
func TestHolidays(t *testing.T) {
	t.Parallel()

	var got []string

	for at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC); at.Year() < 2028; at = at.AddDate(0, 0, 1) {
		if isHoliday(at) {
			got = append(got, at.Format("06-01-02"))
		}
	}

	want := "26-01-01 26-04-03 26-04-06 26-05-01 26-05-14 26-05-25 26-10-03 26-12-25 26-12-26 " +
		"27-01-01 27-03-26 27-03-29 27-05-01 27-05-06 27-05-17 27-10-03 27-12-25 27-12-26"
	if text := strings.Join(got, " "); text != want {
		t.Errorf("got %s, want %s", text, want)
	}
}
