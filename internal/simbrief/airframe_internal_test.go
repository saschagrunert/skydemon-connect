package simbrief

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// The airframe of an OFP: its type and registration, item 10a and 10b,
// the PBN codes without PBN/ and the Mode S address, of the airframe's own
// data, a string of JSON.
func TestDecodeAirframe(t *testing.T) {
	t.Parallel()

	a, err := decodeAirframe(readFixture(t, "airframe.json"))
	if err != nil || *a != (Airframe{
		ICAO: "C172", Registration: "D-EXXX", COMNAV: "SBDFGRY", Surveillance: "S",
		PBN: "B2C2D2O2S1", HexCode: "3C0001",
	}) {
		t.Errorf("%+v, %v", a, err)
	}

	// SimBrief's own airframes have no data of their own: no PBN codes
	// nor Mode S address.
	a, err = decodeAirframe(readFixture(t, "ofp.json"))
	if err != nil ||
		*a != (Airframe{ICAO: "DA40", Registration: "D-EXXX", COMNAV: "SDFGY", Surveillance: "S"}) {
		t.Errorf("ofp: %+v, %v", a, err)
	}
}

// What of an airframe is missing, or not as expected, is left out; the
// data may be an object too.
func TestDecodeAirframeCases(t *testing.T) {
	t.Parallel()

	const ok = `{"fetch":{"status":"Success"},`

	for _, tc := range []struct {
		name, js string
		want     Airframe
	}{
		{
			"equip only", ok + `"aircraft":{"icao_code":"c172","reg":"d-exxx","equip":"L-SDGRY/SB1"}}`,
			Airframe{ICAO: "C172", Registration: "D-EXXX", COMNAV: "SDGRY", Surveillance: "SB1"},
		},
		{
			"equip without category", ok + `"aircraft":{"equip":"SDG/C"}}`,
			Airframe{COMNAV: "SDG", Surveillance: "C"},
		},
		{"equip without 10b", ok + `"aircraft":{"equip":"L-SDG"}}`, Airframe{COMNAV: "SDG"}},
		{"its own parts first", ok + `"aircraft":{"equip":"L-S/C","equip_navigation":"SDG",` +
			`"equip_transponder":"S"}}`, Airframe{COMNAV: "SDG", Surveillance: "S"}},
		{
			"data as an object", ok + `"aircraft":{},"api_params":{"acdata_parsed":{"icao":"BE36",` +
				`"reg":"N1234","hexcode":"ABCDEF","pbn":"B2"}}}`,
			Airframe{ICAO: "BE36", Registration: "N1234", PBN: "B2", HexCode: "ABCDEF"},
		},
		{"data not JSON", ok + `"api_params":{"acdata_parsed":"{"}}`, Airframe{}},
		{"data a number", ok + `"api_params":{"acdata_parsed":5}}`, Airframe{}},
		{"data empty", ok + `"api_params":{"acdata_parsed":{}}}`, Airframe{}},
		{"aircraft empty", ok + `"aircraft":{}}`, Airframe{}},
		{
			"no Mode S address", ok + `"api_params":{"acdata_parsed":"{\"hexcode\":\"000000\"}"}}`,
			Airframe{},
		},
		{
			"bad Mode S address", ok + `"api_params":{"acdata_parsed":"{\"hexcode\":\"3C00G1\"}"}}`,
			Airframe{},
		},
		{
			"short Mode S address", ok + `"api_params":{"acdata_parsed":"{\"hexcode\":\"3C00\"}"}}`,
			Airframe{},
		},
		{
			"hostile", ok + `"aircraft":{"icao_code":"<C172>","reg":"D-E\"X/X\\nX",` +
				`"equip_navigation":"S&D<>","equip_transponder":"S\u0000"}}`,
			Airframe{ICAO: "C172", Registration: "D-EXXNX", COMNAV: "SD", Surveillance: "S"},
		},
		{"registration too long", ok + `"aircraft":{"reg":"ABCDEFGHIJK"}}`, Airframe{}},
		{
			"PBN too long", ok + `"api_params":{"acdata_parsed":"{\"pbn\":\"PBN/A1B1C1D1L1O1S1S2T1\"}"}}`,
			Airframe{PBN: "A1B1C1D1L1O1S1S2"},
		},
	} {
		a, err := decodeAirframe([]byte(tc.js))
		if err != nil || *a != tc.want {
			t.Errorf("%s: %+v, %v, want %+v", tc.name, a, err, tc.want)
		}
	}
}

// A refusal, or an answer that isn't an OFP, is an error.
func TestDecodeAirframeFails(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		body []byte
		err  error
	}{
		{"unknown user", readFixture(t, "unknown-user.json"), ErrUnknownUser},
		{"no plan", readFixture(t, "no-plan.json"), ErrNoPlan},
		{"array", []byte(`[]`), errAnswer},
		{"not JSON", []byte(`{`), errAnswer},
		{"no status", []byte(`{"aircraft":{}}`), errAnswer},
	} {
		_, err := decodeAirframe(tc.body)
		if !errors.Is(err, tc.err) {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.err)
		}
	}
}

// LatestAirframe asks as Latest does, and fails alike, never naming the
// user; also a plan whose route can't be read has its airframe.
func TestLatestAirframe(t *testing.T) {
	t.Parallel()

	f, c := serve(t, maxBody, withBody(http.StatusOK, readFixture(t, "airframe.json")))
	u, _ := ParseUser(testUser)

	a, err := c.LatestAirframe(t.Context(), u)
	if err != nil || a.ICAO != "C172" || len(f.queries) != 1 ||
		f.queries[0].Get("username") != testUser || f.queries[0].Get("json") != "1" {
		t.Errorf("%+v, %v, %v", a, err, f.queries)
	}

	// No route in it: the plan isn't one, but the airframe is there.
	_, err = decodeOFP(readFixture(t, "airframe.json"))
	if err == nil {
		t.Error("the fixture has a route")
	}

	for _, tc := range []struct {
		name   string
		answer func(http.ResponseWriter, *http.Request)
		err    error
	}{
		{"unknown user", withBody(http.StatusBadRequest, readFixture(t, "unknown-user.json")), ErrUnknownUser},
		{"down", withBody(http.StatusServiceUnavailable, []byte("down")), errStatus},
		{"not an OFP", withBody(http.StatusOK, []byte(`{}`)), errAnswer},
	} {
		_, c := serve(t, maxBody, tc.answer)

		_, err := c.LatestAirframe(t.Context(), u)
		if !errors.Is(err, tc.err) || strings.Contains(fmt.Sprint(err), testUser) {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.err)
		}
	}
}
