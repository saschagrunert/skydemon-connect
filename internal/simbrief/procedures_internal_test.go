package simbrief

import (
	"bytes"
	"slices"
	"testing"
)

// An IFR plan's route leaves out its SID's fixes but the last and all
// its STAR's, and names both, with the fixes they start and end at, and the
// SID's runway. As VFR, the same navlog keeps every fix, without
// procedures.
func TestDecodeOFPProcedures(t *testing.T) {
	t.Parallel()

	b := readFixture(t, "ofp-ifr.json")

	p, err := DecodePlan(b)
	if err != nil {
		t.Fatal(err)
	}

	want := "KAAA:Aerodrome > BRAVO:Unknown > CHRLY:RadioAid > DELTA:Unknown > " +
		"KBBB:Aerodrome"
	if got := identsOf(p.Points); got != want || p.VFR || !p.FlightLevel {
		t.Errorf("points %s, want %s; %+v", got, want, p)
	}

	if got := p.Procedures.String(); got != "SID ALPHA2 via ALPHA to BRAVO (runway 16R), "+
		"STAR DELTA3 via DELTA to FOXXY" {
		t.Errorf("procedures %q", got)
	}

	if got := p.Procedures.ArrivalRunway; got != "21" {
		t.Errorf("the arrival's runway %q", got)
	}

	p, err = DecodePlan(bytes.Replace(b, []byte(`"flight_rules": "I"`),
		[]byte(`"flight_rules": "V"`), 1))
	if err != nil {
		t.Fatal(err)
	}

	want = "KAAA:Aerodrome > ALPHA:Unknown > BRAVO:Unknown > CHRLY:RadioAid > DELTA:Unknown > " +
		"ECHOO:Unknown > FOXXY:Unknown > KBBB:Aerodrome"
	if got := identsOf(p.Points); got != want || !p.VFR || p.Procedures != (Procedures{}) {
		t.Errorf("VFR: points %s, want %s; %+v", got, want, p.Procedures)
	}
}

// navFixes are fixes of the idents, those after a * a SID's or STAR's,
// each reached by via.
func navFixes(via string, idents ...string) []navFix {
	out := make([]navFix, 0, len(idents))

	for _, id := range idents {
		sidStar := id[0] == '*'
		if sidStar {
			id = id[1:]
		}

		out = append(out, navFix{Ident: id, sidStar: sidStar, via: via})
	}

	return out
}

// navlog are the fixes of the parts, each of a via and its fixes as
// navFixes has them.
func navlog(parts ...[]navFix) []navFix {
	var out []navFix
	for _, p := range parts {
		out = append(out, p...)
	}

	return out
}

// Which fixes stay of the SID's and the STAR's, and what is named.
func TestProcedures(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		fixes []navFix
		want  []string
		proc  Procedures
	}{
		{"none", navFixes("J1", "A", "B"), []string{"A", "B"}, Procedures{}},
		// An airway's fixes, never flagged, are no procedure's, also at
		// either end.
		{
			"airways at both ends", navlog(
				navFixes("J1", "A", "B"), navFixes("J2", "C"), navFixes("J3", "D", "E"),
			),
			[]string{"A", "B", "C", "D", "E"},
			Procedures{},
		},
		{"empty", nil, []string{}, Procedures{}},
		// As SimBrief's plan has them: the SID's last fix and the
		// STAR's first, where it starts, not flagged.
		{
			"SID's last and STAR's entry not flagged", navlog(
				navFixes("SID1", "*S1", "*S2", "S3"), navFixes("J1", "EA", "EB"),
				navFixes("J2", "EC"), navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"S3", "EA", "EB", "EC"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "EC"},
		},
		// One reached via a SID's or STAR's name between its flagged
		// ones is one of its fixes too.
		{
			"not flagged among them", navlog(
				navFixes("SID1", "*S1", "S2", "*S3", "S4"), navFixes("J1", "EA"),
				navFixes("STAR2", "T1", "*T2", "T3", "*T4"),
			),
			[]string{"S4", "EA"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "EA"},
		},
		{
			"SID's last and STAR's entry flagged", navlog(
				navFixes("SID1", "*S1", "*S2"), navFixes("J1", "EA", "*EB"),
				navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"S2", "EA", "EB"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "EB"},
		},
		{
			"SID and STAR", navlog(
				navFixes("SID1", "*S1", "*S2"), navFixes("J1", "EA"),
				navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"S2", "EA"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "EA"},
		},
		{
			"SID alone", navFixes("SID1", "*S1", "*S2"),
			[]string{"S2"},
			Procedures{SID: "SID1"},
		},
		{
			"SID alone, its last not flagged", navlog(
				navFixes("SID1", "*S1", "S2"), navFixes("J1", "E1"),
			),
			[]string{"S2", "E1"},
			Procedures{SID: "SID1"},
		},
		// A run of one name is a procedure's with any of its fixes
		// flagged, not only the first or the last.
		{
			"SID's first not flagged", navlog(
				navFixes("SID1", "S1", "*S2", "S3"), navFixes("J1", "E1"),
			),
			[]string{"S3", "E1"},
			Procedures{SID: "SID1"},
		},
		// Only the SID's name is the SID's: a fix reached via it later
		// on stays.
		{
			"SID's name en route", navlog(
				navFixes("SID1", "*S1"), navFixes("J1", "E1"), navFixes("SID1", "X"),
			),
			[]string{"S1", "E1", "X"},
			Procedures{SID: "SID1"},
		},
		{
			"STAR alone", navlog(navFixes("DCT", "EA"), navFixes("STAR2", "*T1", "*T2")),
			[]string{"EA"},
			Procedures{STAR: "STAR2", Via: "EA"},
		},
		{
			"STAR's last not flagged", navlog(
				navFixes("J1", "EA"), navFixes("STAR2", "*T1", "T2"),
			),
			[]string{"EA"},
			Procedures{STAR: "STAR2", Via: "EA"},
		},
		// A procedure's fix elsewhere is en route.
		{
			"flagged fix between airways", navlog(
				navFixes("J1", "A"), navFixes("PROC1", "*X"), navFixes("J2", "B"),
			),
			[]string{"A", "X", "B"},
			Procedures{},
		},
		{
			"another procedure's fix en route", navlog(
				navFixes("J1", "EA"), navFixes("PROC1", "*XX"), navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"EA", "XX"},
			Procedures{STAR: "STAR2", Via: "XX"},
		},
		// The STAR starts at the SID's last fix.
		{
			"SID straight into the STAR", navlog(
				navFixes("SID1", "*A", "*BB"), navFixes("STAR1", "*C", "*D"),
			),
			[]string{"BB"},
			Procedures{
				SID: "SID1", SIDVia: "A", SIDTo: "BB", STAR: "STAR1", Via: "BB", STARTo: "D",
			},
		},
		{
			"SID straight into the STAR, not flagged", navlog(
				navFixes("SID1", "*A", "BB"), navFixes("STAR1", "C", "*D"),
			),
			[]string{"BB"},
			Procedures{
				SID: "SID1", SIDVia: "A", SIDTo: "BB", STAR: "STAR1", Via: "BB", STARTo: "D",
			},
		},
		// A procedure reached direct, which the avionics can't load by
		// name, keeps its fixes.
		{
			"SID reached direct, unnamed", navlog(
				navFixes("DCT", "*S1", "*S2", "E1"), navFixes("J1", "E2"),
			),
			[]string{"S1", "S2", "E1", "E2"},
			Procedures{},
		},
		{
			"STAR reached direct, unnamed", navlog(
				navFixes("J1", "E1"), navFixes("DCT", "E2", "*T1", "*T2"),
			),
			[]string{"E1", "E2", "T1", "T2"},
			Procedures{},
		},
		{
			"one STAR fix reached direct", navlog(navFixes("J1", "E1"), navFixes("DCT", "*X")),
			[]string{"E1", "X"},
			Procedures{},
		},
		{
			"no via", navlog(navFixes("", "*S1", "E1"), navFixes("J1", "E2"), navFixes("", "*T1")),
			[]string{"S1", "E1", "E2", "T1"},
			Procedures{},
		},
	} {
		got, proc := procedures(tc.fixes)

		idents := make([]string, 0, len(got))
		for _, f := range got {
			idents = append(idents, f.Ident)
		}

		if !slices.Equal(idents, tc.want) || proc != tc.proc {
			t.Errorf("%s: %v %+v, want %v %+v", tc.name, idents, proc, tc.want, tc.proc)
		}
	}
}

// Between which fixes the SID and the STAR go: where a chart shows them.
func TestProceduresBetween(t *testing.T) {
	t.Parallel()

	enroute := navFixes("J1", "BRAVO", "ENTRY")
	sid := func(idents ...string) []navFix {
		return navlog(navFixes("SID1A", idents...), enroute)
	}
	star := func(idents ...string) []navFix {
		return navlog(enroute, navFixes("STAR2B", idents...))
	}

	for _, tc := range []struct {
		name  string
		fixes []navFix
		want  string
	}{
		{"SID", sid("*AAAAA", "*XXXXX", "BBBBB"), "SID SID1A via AAAAA to BBBBB"},
		{"its last flagged too", sid("*AAAAA", "*BBBBB"), "SID SID1A via AAAAA to BBBBB"},
		{"of an RNAV point and a navaid", sid("*XX148", "ABC"), "SID SID1A via XX148 to ABC"},
		{"of an NDB", sid("*AB", "BBBBB"), "SID SID1A via AB to BBBBB"},
		{"of an NDB of one letter", sid("*B", "BBBBB"), "SID SID1A via B to BBBBB"},
		{"to an NDB of one letter", sid("*AAAAA", "B"), "SID SID1A via AAAAA to B"},
		// Without a clear start, where it ends still tells the transition.
		{"from a runway", sid("*RW29", "*AAAAA", "BBBBB"), "SID SID1A to BBBBB"},
		{"from one of several", sid("*RW16R", "BBBBB"), "SID SID1A to BBBBB"},
		{"from a fix made up", sid("*D261H", "*AAAAA", "BBBBB"), "SID SID1A to BBBBB"},
		{"from a radial's distance", sid("*ABC16", "BBBBB"), "SID SID1A to BBBBB"},
		{"from a position", sid("*5033N00710E", "BBBBB"), "SID SID1A to BBBBB"},
		{"from a fix without an ident", sid("*", "BBBBB"), "SID SID1A to BBBBB"},
		{"to a fix made up", sid("*AAAAA", "*D261H"), "SID SID1A"},
		{"to a fix without an ident", sid("*AAAAA", "*"), "SID SID1A"},
		{"of one point", sid("*AAAAA"), "SID SID1A"},
		{"of one point, twice", sid("*AAAAA", "AAAAA"), "SID SID1A"},
		{"back to its first", sid("*AAAAA", "*XXXXX", "AAAAA"), "SID SID1A"},
		{"STAR", star("*XXXXX", "*TTTTT"), "STAR STAR2B via ENTRY to TTTTT"},
		{"STAR of one point after its entry", star("*TTTTT"), "STAR STAR2B via ENTRY to TTTTT"},
		{"STAR to a runway", star("*TTTTT", "*RW08L"), "STAR STAR2B via ENTRY"},
		{"STAR of its entry alone", star("*ENTRY"), "STAR STAR2B via ENTRY"},
		{
			"both, one after the other",
			navlog(navFixes("SID1A", "*AAAAA", "BBBBB"), navFixes("STAR2B", "*TTTTT")),
			"SID SID1A via AAAAA to BBBBB, STAR STAR2B via BBBBB to TTTTT",
		},
		{
			"STAR joined at an NDB of one letter",
			navlog(navFixes("J1", "B"), navFixes("STAR2B", "*TTTTT")),
			"STAR STAR2B via B to TTTTT",
		},
		{
			"STAR joined at a fix made up",
			navlog(navFixes("J1", "D261H"), navFixes("STAR2B", "*TTTTT")),
			"STAR STAR2B to TTTTT",
		},
		{
			"STAR joined at a position",
			navlog(navFixes("J1", "5033N00710E"), navFixes("STAR2B", "*TTTTT")),
			"STAR STAR2B to TTTTT",
		},
		{
			"both, met at a fix made up",
			navlog(navFixes("SID1A", "*AAAAA", "D261H"), navFixes("STAR2B", "*TTTTT")),
			"SID SID1A, STAR STAR2B to TTTTT",
		},
		{
			"STAR from a fix made up to a runway",
			navlog(navFixes("J1", "D261H"), navFixes("STAR2B", "*TTTTT", "*RW08L")),
			"STAR STAR2B",
		},
	} {
		if _, got := procedures(tc.fixes); got.String() != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got.String(), tc.want)
		}
	}
}

func TestProceduresString(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		p    Procedures
		want string
	}{
		{Procedures{}, ""},
		{
			Procedures{SID: "LAVAA5", Runway: "10R", STAR: "HELNS5", Via: "SEA"},
			"SID LAVAA5 (runway 10R), STAR HELNS5 via SEA",
		},
		{
			Procedures{
				SID: "LAVAA5", SIDVia: "AAAAA", SIDTo: "BBBBB", Runway: "10R",
				STAR: "HELNS5", Via: "SEA", STARTo: "CCCCC",
			},
			"SID LAVAA5 via AAAAA to BBBBB (runway 10R), STAR HELNS5 via SEA to CCCCC",
		},
		{Procedures{SID: "LAVAA5"}, "SID LAVAA5"},
		{Procedures{STAR: "HELNS5"}, "STAR HELNS5"},
		// A runway or a fix without its procedure is none.
		{Procedures{Runway: "10R", Via: "SEA", SIDTo: "BBBBB", STARTo: "CCCCC"}, ""},
	} {
		if got := tc.p.String(); got != tc.want {
			t.Errorf("%+v: %q, want %q", tc.p, got, tc.want)
		}
	}
}
