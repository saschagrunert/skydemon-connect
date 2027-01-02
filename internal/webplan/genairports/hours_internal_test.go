package main

import "testing"

// noted is a note that says so, of a time or of all of them.
func noted(text string) []aixmNote { return []aixmNote{{About: "timeInterval", Text: text}} }

// The hours of made-up airfields, in the words that DFS's notes have for them.
func TestHoursOf(t *testing.T) {
	t.Parallel()

	const always, from, until = "0101", "01-01", "31-12"

	daily := func(starts, ends, note string) aixmSheet {
		out := aixmSheet{From: from, To: until, Day: "ANY", Starts: starts, Ends: ends}
		if note != "" {
			out.Notes = noted(note)
		}

		return out
	}
	bySun := daily("08:00", "", "")
	bySun.EndsAt, bySun.EndsBy = "SS", "30"

	earliest := daily("07:00", "18:30", "")
	earliest.From, earliest.To, earliest.EndsAt, earliest.EndsBy = "SDLST", "EDLST", "SS", "30"
	earliest.EndIs = "EARLIEST"

	latest := daily("", "16:00", "")
	latest.StartsAt, latest.StartsBy, latest.EndsAt, latest.EndIs = "SR", "-30", "SS", "LATEST"

	summer := daily("07:00", "19:00", "")
	summer.Summer = "YES"

	days := func(day, dayTo string) aixmSheet {
		out := daily("08:00", "16:00", "")
		out.From, out.To, out.Day, out.DayTo = "01-04", "31-10", day, dayTo

		return out
	}

	for name, tc := range map[string]struct {
		sheets []aixmSheet
		notes  []aixmNote
		want   string
	}{
		"none":              {nil, nil, ""},
		"all on request":    {nil, noted("PPR"), "- * 0000/2400 ?"},
		"in words alone":    {nil, noted("As the owner likes"), "- * 0000/2400 ~;+"},
		"of the aircraft":   {nil, []aixmNote{{About: "usage", Text: "PPR"}}, ""},
		"by the sun":        {[]aixmSheet{bySun}, nil, "- * 0800/SS+30"},
		"until the earlier": {[]aixmSheet{earliest}, nil, "S-E * 0700/1830<SS+30"},
		"until the later":   {[]aixmSheet{latest}, nil, "- * SR-30/1600>SS"},
		"by the clock":      {[]aixmSheet{summer}, nil, "- * 0700/1900 L"},
		"on days": {
			[]aixmSheet{days("SAT", "SUN"), days("HOL", ""), days("WORK_DAY", "")},
			nil,
			"0401-1031 67HW 0800/1600",
		},
		"over the weekend": {[]aixmSheet{days("FRI", "MON")}, nil, "0401-1031 1567 0800/1600"},
		"others on request": {
			[]aixmSheet{daily("08:00", "16:00", "")}, noted("O/T PPR"), "- * 0800/1600;?",
		},
		"which its note says": {
			[]aixmSheet{daily("08:00", "16:00", "O/T PPR 24 HR")}, nil, "- * 0800/1600;?",
		},
		"with more to say": {
			[]aixmSheet{daily("08:00", "16:00", "Lunch at noon")}, nil, "- * 0800/1600;+",
		},
		"on request then": {
			[]aixmSheet{daily("08:00", "16:00", "(PPR)")}, nil, "- * 0800/1600 ?",
		},
		"on request by phone": {
			[]aixmSheet{daily("08:00", "16:00", "PPR by phone")}, nil, "- * 0800/1600 ?;+",
		},
		"both on request": {
			[]aixmSheet{daily("08:00", "16:00", "PPR, O/T PPR")}, nil, "- * 0800/1600 ?;?",
		},
		"all of the day": {[]aixmSheet{daily("00:00", "24:00", "")}, nil, "- * 0000/2400"},
		// From midnight to itself, of which nobody says what it is.
		"no time of the day": {[]aixmSheet{daily("00:00", "00:00", "")}, nil, "- * 0000/2400 ~;+"},
		"the time in words": {
			[]aixmSheet{daily("00:00", "00:00", "0600 – ECET MAX 1900\nECET – 1900 PPR")},
			nil,
			"- * 0600/1900<SS+30;?+",
		},
		"that of the clock in words": {
			[]aixmSheet{daily("00:00", "00:00", "0700 (0600) – SS")}, nil, "- * 0700/SS L;+",
		},
		"a day in words": {
			[]aixmSheet{daily("00:00", "00:00", "When the cows are in")}, nil, "- * 0000/2400 ~;+",
		},
		"without an end": {[]aixmSheet{daily("08:00", "", "")}, nil, "- * 0000/2400 ~;+"},
		"of no day":      {[]aixmSheet{days("DOOMSDAY", "")}, nil, "- * 0000/2400 ~;+"},
		"of no season": {
			[]aixmSheet{{From: always, To: until, Day: "ANY", Starts: "08:00", Ends: "16:00"}},
			nil,
			"- * 0000/2400 ~;+",
		},
	} {
		field := aixmAirfield{Code: "QQQQ", Sheets: tc.sheets, Notes: tc.notes}
		if got := field.hoursOf(); got != tc.want {
			t.Errorf("%s: %q, want %q", name, got, tc.want)
		}
	}
}
