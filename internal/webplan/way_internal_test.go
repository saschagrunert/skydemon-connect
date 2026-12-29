package webplan

import (
	"bytes"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// openSteps opens the plan of ofp-steps.json in p, whose SID goes by XX261
// 40 NM to the west, as if by a detour, and whose STAR by YY401.
func openSteps(t *testing.T, p *Planner, with ...string) *flight {
	t.Helper()

	data := bytes.Replace(simbriefFile(t, "ofp-steps.json"),
		[]byte(`"pos_long": "11.900000"`), []byte(`"pos_long": "10.900000"`), 1)

	data = []byte(strings.NewReplacer(with...).Replace(string(data)))

	_, err := p.simbriefAnswer(SimBriefAnswerArg{Status: http200}, data)
	if err != nil {
		t.Fatal(err)
	}

	return p.flights[len(p.flights)-1]
}

// The page counts a SimBrief plan with the points of its SID and STAR, by leg,
// and shows them as its own: the file made of it hasn't got them, so another
// planner that opens it counts less, and says so.
func TestProceduresCounted(t *testing.T) {
	t.Parallel()

	p := New("test")
	exampleOpen(t, p, exampleDA40)
	f := openSteps(t, p)
	n := len(p.flights) - 1
	got := planOf(t, p, n, Picks{})

	points := make([]string, 0, len(got.Points))

	for i, pt := range got.Points {
		word := pt.ID
		if pt.Procedure != nil {
			word = *pt.Procedure + " " + word
		}

		if pt.Extra {
			word += " extra"
		}

		points = append(points, word)

		other := &got.Flown.Points[i]
		if other.ID != pt.ID || other.Extra != pt.Extra ||
			(other.Procedure == nil) != (pt.Procedure == nil) {
			t.Errorf("%s is %+v in the drawing", word, other)
		}
	}

	if want := []string{
		"EDXX", "SID XX261 extra", "SID ABCDE", "FGHIJ", "KLMNO", "PQRST", "UVWXY",
		"STAR YY401 extra", "STAR EDYY",
	}; !slices.Equal(points, want) {
		t.Errorf("points %q", points)
	}

	if want := []PlanProcedure{
		{Kind: "SID", Name: "ABCDE3N", Ends: "to ABCDE", Runway: "26R"},
		{Kind: "STAR", Name: "UVWXY2B", Ends: "via UVWXY", Runway: "26R"},
	}; !slices.Equal(got.Procedures, want) {
		t.Errorf("procedures %+v", got.Procedures)
	}

	head := f.Head.Routes[0]
	if len(got.Flown.Uncounted) > 0 || head.NM != got.Flown.Dist {
		t.Errorf("%+v, %+v", got.Flown.Uncounted, head)
	}

	link, err := p.simbriefLink(SimBriefLinkArg{
		Flight: f.Head.ID, Picks: Picks{}, Now: exampleNow().UnixMilli(),
	})
	if err != nil || strings.Contains(link.URL, "XX261") || strings.Contains(link.URL, "YY401") {
		t.Errorf("the link: %+v, %v", link, err)
	}

	// The same flight by the file for SkyDemon, which has the way without them.
	_, file, err := p.skydemon(FlightArg{Flight: f.Head.ID})
	if err != nil {
		t.Fatal(err)
	}

	if bytes.Contains(file, []byte("0105400")) {
		t.Errorf("the file for SkyDemon: %s", file)
	}

	theirs := New("test")
	exampleOpen(t, theirs, exampleDA40)

	_, err = theirs.openData(simbrief.FileName, file)
	if err != nil {
		t.Fatal(err)
	}

	other := planOf(t, theirs, 0, Picks{})
	if !slices.Equal(other.Flown.Uncounted, []Uncounted{UncountedProcedures}) ||
		len(other.Procedures) > 0 || len(other.Points) != len(got.Points)-2 {
		t.Errorf("SkyDemon's: %+v", other.Flown)
	}

	more := got.Flown.Dist - other.Flown.Dist
	if more < 20 || *got.Flown.Minutes <= *other.Flown.Minutes ||
		*got.Flown.Trip <= *other.Flown.Trip || *got.Flown.Left >= *other.Flown.Left {
		t.Errorf("%g NM more: %+v and %+v", more, got.Flown, other.Flown)
	}
}

// One of both that the plan doesn't tell the points of isn't counted, and
// told.
func TestProcedureUncounted(t *testing.T) {
	t.Parallel()

	p := New("test")
	exampleOpen(t, p, exampleDA40)

	// Longer than an ident.
	openSteps(t, p, `"ident": "XX261"`, `"ident": "XX2612345"`)

	got := planOf(t, p, 0, Picks{})
	if !slices.Equal(got.Flown.Uncounted, []Uncounted{UncountedSID}) ||
		len(got.Procedures) != 1 || got.Procedures[0].Kind != "STAR" ||
		textOf(got.Notes, "the way of the SID isn't counted here") == "" ||
		!slices.Equal(p.flights[0].Head.Routes[0].SimBrief.Procedures, []string{"SID"}) {
		t.Errorf("%+v, %+v, %+v", got.Flown.Uncounted, got.Procedures, got.Notes)
	}
}

// A change of the altitude at the start of the STAR is at that of its first
// leg, not of each.
func TestProcedureStep(t *testing.T) {
	t.Parallel()

	r := openSteps(t, New("test")).Routes[0]
	r.Route.Points[len(r.Route.Points)-1].LevelAtEnd = true
	r.Way = nil

	way := r.way()
	for i, want := range map[int]bool{len(way) - 3: true, len(way) - 2: true, len(way) - 1: false} {
		if way[i].LevelAtEnd != want {
			t.Errorf("the leg to %s: %t", way[i].Ident, way[i].LevelAtEnd)
		}
	}
}

// No route is called by a point of its SID, not even by a radio aid.
func TestViaNoProcedure(t *testing.T) {
	t.Parallel()

	f := openSteps(t, New("test"), "\"name\": \"XX261\",\n        \"type\": \"wpt\"",
		"\"name\": \"XX261\",\n        \"type\": \"vor\"")
	if way := f.Routes[0].way(); pointKind(&way[1].Point) != PointRadioAid {
		t.Fatalf("no radio aid: %+v", way[1])
	}

	if via := f.Head.Routes[0].Via; via == nil || *via == "XX261" {
		t.Errorf("via %v", via)
	}
}

// The wind is asked for along the way counted, and blows on each of its legs by
// the course of that.
func TestProceduresInWind(t *testing.T) {
	t.Parallel()

	p := New("test")
	exampleOpen(t, p, exampleDA40)

	r := openSteps(t, p).Routes[0]
	way := r.way()
	pieces := r.pieces()
	along, tracks := r.lengths()

	if end := pieces[len(pieces)-1].End; math.Abs(end-along[len(along)-1]) > tinyNM {
		t.Errorf("pieces up to %g of %g NM", end, along[len(along)-1])
	}

	for i := range way[1:] {
		middle := (along[i] + along[i+1]) / 2
		at := slices.IndexFunc(pieces, func(p piece) bool { return p.End > middle })
		track := math.Mod(math.Atan2(pieces[at].Sin, pieces[at].Cos)*180/math.Pi+360, 360)

		if math.Abs(track-tracks[i+1]) > 1 {
			t.Errorf("the leg to %s: %g instead of %g", way[i+1].Ident, track, tracks[i+1])
		}
	}

	if off := math.Abs(tracks[1] - tracks[2]); off < 90 {
		t.Errorf("the SID's legs: %g and %g", tracks[1], tracks[2])
	}
}
