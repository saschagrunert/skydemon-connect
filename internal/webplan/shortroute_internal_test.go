package webplan

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// sameRoute fails where two planners don't read texts as the same points at the
// same altitudes, and a page reads the route as it is made.
func sameRoute(t *testing.T, got, want []RoutePoint) {
	t.Helper()

	if len(got) != len(want) {
		t.Fatalf("%+v, not %+v", got, want)
	}

	for i := range want {
		has, wants := &got[i], &want[i]

		if i == len(want)-1 {
			wants.Kind = PointAerodrome
		}

		if position.DistanceM(has.Lat, has.Lon, wants.Lat, wants.Lon) > withinM(wants.Kind) ||
			has.LevelFt != wants.LevelFt || has.FlightLevel != wants.FlightLevel {
			t.Errorf("point %d: %+v, not %+v", i, has, wants)
		}
	}
}

// The route alone is a text that another pilot's page reads as the same points
// at the same altitudes, each by its code where that page finds it by that.
func TestShortRoute(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]string{
		"EDKB N0110A045 SGB EDFE":             "EDKB/N0109A045 SGB EDFE",
		"EDKB N0110A045 SGB/N0110A055 EDFE":   "EDKB/N0109A045 SGB/N0109A055 EDFE",
		"EDKB N0110F065 QQV QQQQA EDKM QQQQB": "EDKB/N0111F065 QQV QQQQA EDKM QQQQB",
		"EDKB N0110A045 503338N0071029E EDFE": "EDKB/N0109A045 503338N0071029E EDFE",
		"EDKB N0110A045 E SGB EDFE":           "EDKB/N0109A045 E SGB EDFE",
		// A flight that ends beside an airfield is one to that.
		"SGB N0110A045 500317N0083236E": "330000S0180000E/N0109A045 EDDF",
		// Its code is an airway's.
		"EDKB N0110A045 502924N0080000E EDFE": "EDKB/N0109A045 502924N0080000E EDFE",
		"EDKB N0110A045 SGB EDKB":             "EDKB/N0109A045 SGB EDKB",
		// The other SGB, which the text doesn't mean by that.
		"EDKB N0110A045 512703N0074818E EDFE": "EDKB/N0109A045 512703N0074818E EDFE",
		// What the pilot calls it is theirs.
		"EDKB N0110A045 501500N0081500E EDFE": "EDKB/N0109A045 501500N0081500E EDFE",
	} {
		p := pastePlanner(t)
		// As the page's own are, which another page has, too.
		p.places.Example = false

		p.known.addOwn([]userwaypoints.Waypoint{
			{Lat: 50.25, Lon: 8.25, Name: "Grandma", Identifier: "GRAN"},
		})

		made, data, err := p.paste(PasteArg{Text: text, Aircraft: p.listing().Aircraft[0].ID})
		if err != nil {
			t.Fatal(text, err)
		}

		flight := testOpen(t, p, made.Name, data).Head.Flights[0]

		got, err := p.shortRoute(GroundArg{Flight: flight, Picks: Picks{}})
		if err != nil || got.Text != want {
			t.Errorf("%s: %q, %v, want %q", text, got.Text, err, want)
		}

		sameRoute(t, pastePlanner(t).readText(got.Text).Points, p.readText(text).Points)
	}

	// The names of the example's own places no other page knows.
	p := pastePlanner(t)

	made, data, err := p.paste(PasteArg{
		Text: "EDKB SGB EDFE", Aircraft: p.listing().Aircraft[0].ID,
	})
	if err != nil {
		t.Fatal(err)
	}

	got, err := p.shortRoute(GroundArg{
		Flight: testOpen(t, p, made.Name, data).Head.Flights[0], Picks: Picks{},
	})
	if want := "EDKB/N0108A035 502703N0074818E EDFE"; err != nil || got.Text != want {
		t.Errorf("the example's: %q, %v, want %q", got.Text, err, want)
	}

	_, err = New("").shortRoute(GroundArg{Flight: "a", Picks: Picks{}})
	if err == nil || problemOf(err).Code != ProblemGone {
		t.Errorf("no flight: %v", err)
	}
}
