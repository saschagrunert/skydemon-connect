package forms_test

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// pageQuery is the query of a page's URL s, which is at most
// forms.MaxURL long and on the page base.
func pageQuery(t *testing.T, s, base string) url.Values {
	t.Helper()

	u, err := url.Parse(s)
	if err != nil || len(s) > forms.MaxURL || u.Scheme+"://"+u.Host+u.Path != base {
		t.Fatalf("URL %q: %v", s, err)
	}

	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		t.Fatalf("URL %q: %v", s, err)
	}

	return q
}

// Whatever SkyDemon's aircraft, its seats and openAIP's codes say, and
// however many points a route has, the pages' URLs are URLs on the pages,
// of at most forms.MaxURL characters, else ErrTooLong, and give the
// plan's route and remarks as they are, and SimBrief's the registration
// and the passengers, and its units only with a weight.
func FuzzURL(f *testing.F) {
	f.Add("D-EXXX", "DA40", "SDGLOVY", "S", "B2", "RNVINS", "VHF", "3C6DD4", "NVO", uint8(3))
	f.Add("", "", "", "", "", "", "", "", "", uint8(0))
	f.Add("D EX&X=Y", "C 172?#", "a b", "%", "+", "&raw=", "\x00\n", "zz", "ED-1", uint8(1))
	f.Add(
		"ÄÖÜ",
		"\u6771\u4eac",
		"\xff",
		"\r\n",
		"PBN/X",
		"NAV/",
		"COM/ X",
		"000000",
		"EDDK",
		uint8(255),
	)
	f.Add("DEXXX", "ZZZZ", "", "", "", "", "", "", "ECHO1", uint8(120))

	f.Fuzz(func(t *testing.T, reg, typ, comnav, surveillance, pbn, nav, com, hex, code string,
		n uint8,
	) {
		r := flightplan.Route{
			LevelFt: 5500, FlightLevel: true,
			Equipment: flightplan.Equipment{
				COMNAV: comnav, Surveillance: surveillance, PBN: pbn, COM: com, NAV: nav,
				HexCode: hex, MaxWeightKg: 1200,
			},
		}
		r.Aircraft.Registration, r.Aircraft.Type = reg, typ
		// A seat of the name, holding n kg: 3 passengers at most, of
		// SimBrief's 79 kg, and the pilot.
		r.Loads = []route.Load{{Name: "Pilot", Amount: 80}, {Name: pbn, Amount: float64(n)}}

		r.Points = append(r.Points, flightplan.Point{Lat: 50.8659, Lon: 7.1427, Aerodrome: true})
		codes := []string{code}

		for i := range int(n) {
			r.Points = append(r.Points, flightplan.Point{
				Lat: 50 + float64(i)/100, Lon: 7 + float64(i)/50, LevelFt: 5500, FlightLevel: true,
			})

			// Every other point by the code, the others by coordinates.
			if i%2 == 0 {
				codes = append(codes, code)
			} else {
				codes = append(codes, "")
			}
		}

		r.Points = append(r.Points, flightplan.Point{Lat: 51.4239, Lon: 12.2364, Aerodrome: true})
		codes = append(codes, code)

		p, err := forms.Draft(&r, airports(), codes, now())
		if err != nil {
			t.Fatal(err)
		}

		s, err := p.URL()
		if err == nil {
			q := pageQuery(t, s, forms.FormURL)
			if q.Get("route") != p.Route || q.Get("rmk") != p.Remarks {
				t.Errorf("URL %q of plan %+v", s, p)
			}
		} else if !errors.Is(err, forms.ErrTooLong) {
			t.Errorf("URL: %v", err)
		}

		s, err = p.SimBrief()
		if err == nil {
			want := strings.TrimPrefix(p.PreciseRoute, "DCT ")
			if want == "" {
				want = "DCT"
			}

			q := pageQuery(t, s, forms.SimBriefURL)
			if q.Get("route") != want || q.Get("reg") != p.Registration ||
				p.PassengersKnown && q.Get("pax") != strconv.Itoa(p.Passengers) ||
				!p.PassengersKnown && q.Has("pax") || p.Passengers < 1 || p.Passengers > 4 ||
				q.Has("units") != (q.Has("minfob") || q.Has("cargo")) {
				t.Errorf("SimBrief %q of plan %+v", s, p)
			}
		} else if !errors.Is(err, forms.ErrTooLongSimBrief) {
			t.Errorf("SimBrief: %v", err)
		}
	})
}
