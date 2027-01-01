package webplan

import "testing"

// Navigraph Charts gets the route of any flight, also as a way back, by a
// SimBrief plan's own codes, and without a registration.
func TestChartsRoute(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why   string
		with  []string
		open  func(p *Planner)
		index int
		want  string
	}{
		{
			why:  "as planned",
			want: "EDKB DCT 504149N0071833E DCT 502703N0074818E DCT 500317N0083236E DCT EDFE",
		},
		{
			why:  "without a registration",
			with: []string{"D-EXXX", ""},
			want: "EDKB DCT 504149N0071833E DCT 502703N0074818E DCT 500317N0083236E DCT EDFE",
		},
		{
			why:   "a way back",
			open:  func(p *Planner) { addBack(t, p, 0, Picks{}) },
			index: 1,
			want:  "EDFE DCT 500317N0083236E DCT 502703N0074818E DCT 504149N0071833E DCT EDKB",
		},
		{
			why:   "a SimBrief plan",
			open:  func(p *Planner) { openAnswer(t, p) },
			index: 1,
			want:  "EDKB DCT SGB DCT EDFE",
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, opening{Name: exampleFile, With: tc.with})
			if tc.open != nil {
				tc.open(p)
			}

			got, err := p.chartsRoute(
				GroundArg{Flight: p.flights[tc.index].Head.ID, Picks: Picks{}},
			)
			if err != nil || got.Text != tc.want || !got.Coded {
				t.Errorf("%+v, %v, want %q", got, err, tc.want)
			}
		})
	}

	_, err := New("").chartsRoute(GroundArg{Flight: "a", Picks: Picks{}})
	if err == nil || problemOf(err).Code != ProblemGone {
		t.Errorf("no flight: %v", err)
	}
}

// A field without a code is its position, which is told.
func TestChartsRouteUncoded(t *testing.T) {
	t.Parallel()

	const text = `<DivelementsFlightPlanner><AircraftReference Name="Glider" Registration="D-EYYY" />` +
		`<PrimaryRoute Start="N505157.30 E0070833.90" Level="3000" CruiseProfile="Best">` +
		`<RhumbLineRoute To="N504921.60 E0063811.50" /></PrimaryRoute></DivelementsFlightPlanner>`

	p := New("test")
	testOpen(t, p, "local.flightplan", []byte(text))

	got, err := p.chartsRoute(GroundArg{Flight: p.flights[0].Head.ID, Picks: Picks{}})
	if err != nil || got.Coded || got.Text != "505157N0070834E DCT 504922N0063812E" {
		t.Errorf("%+v, %v", got, err)
	}
}
