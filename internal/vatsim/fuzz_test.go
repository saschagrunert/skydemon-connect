package vatsim_test

import (
	"errors"
	"net/url"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/vatsim"
)

// pageQuery is the query of a page's URL s, which is at most
// vatsim.MaxURL long and on the page base.
func pageQuery(t *testing.T, s, base string) url.Values {
	t.Helper()

	u, err := url.Parse(s)
	if err != nil || len(s) > vatsim.MaxURL || u.Scheme+"://"+u.Host+u.Path != base {
		t.Fatalf("URL %q: %v", s, err)
	}

	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		t.Fatalf("URL %q: %v", s, err)
	}

	return q
}

// Whatever SkyDemon's aircraft and openAIP's codes say, and however many
// points a route has, the pages' URLs are URLs on the pages, of at most
// vatsim.MaxURL characters, else ErrTooLong, and give the plan's route
// and remarks as they are.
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

		p, err := vatsim.Draft(&r, airports(), codes, now())
		if err != nil {
			t.Fatal(err)
		}

		s, err := p.URL()
		if err == nil {
			q := pageQuery(t, s, vatsim.FormURL)
			if q.Get("route") != p.Route || q.Get("rmk") != p.Remarks {
				t.Errorf("URL %q of plan %+v", s, p)
			}
		} else if !errors.Is(err, vatsim.ErrTooLong) {
			t.Errorf("URL: %v", err)
		}

		s, err = p.SimBrief()
		if err == nil {
			want := strings.TrimPrefix(p.PreciseRoute, "DCT ")
			if want == "" {
				want = "DCT"
			}

			if q := pageQuery(t, s, vatsim.SimBriefURL); q.Get("route") != want {
				t.Errorf("SimBrief %q of plan %+v", s, p)
			}
		} else if !errors.Is(err, vatsim.ErrTooLongSimBrief) {
			t.Errorf("SimBrief: %v", err)
		}
	})
}
