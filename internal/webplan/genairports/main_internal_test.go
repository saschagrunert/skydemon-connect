package main

import (
	"encoding/json/v2"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// The heads of OurAirports' lists.
const (
	airportsHead = "id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent," +
		"iso_country,iso_region,municipality,scheduled_service,icao_code,iata_code,gps_code," +
		"local_code,home_link,wikipedia_link,keywords\n"
	navaidsHead = "id,filename,ident,name,type,frequency_khz,latitude_deg,longitude_deg," +
		"elevation_ft,iso_country\n"
)

// testLine is a line of airports.csv.
func testLine(typ, name, position, icao, gps, local string) string {
	return `1,XX-0001,` + typ + `,"` + name + `",` + position + `,196.6,EU,XX,XX-X,Town,no,` +
		icao + `,,` + gps + `,` + local + ",,,\n"
}

// made is the file made of the two lists, and what run tells of it.
func made(t *testing.T, airports, navaids string) (string, string) {
	t.Helper()

	dir := t.TempDir()
	fields, aids := filepath.Join(dir, "a.csv"), filepath.Join(dir, "n.csv")
	out := filepath.Join(dir, "o")

	for path, text := range map[string]string{fields: airports, aids: navaids} {
		err := os.WriteFile(path, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	told, err := run(fields, aids, out, time.Date(2026, time.June, 20, 1, 2, 3, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}

	return string(b), told
}

// Of made-up lists: which lines are kept, by which code and name, the
// bigger of two in one place, and that the page reads the file.
func TestRun(t *testing.T) {
	t.Parallel()

	got, told := made(t, airportsHead+
		testLine("small_airport", "North\tField Airfield", "51.00049,7.1", "EDXA", "EDXG", "")+
		testLine("medium_airport", "Middle Airport", "50.5,7.1", "", "EDXB", "XB")+
		testLine("small_airport", "Beside Middle", "50.501,7.1", "EDXC", "", "")+
		testLine("large_airport", "South", "-10.5,-7.123456", "FAXX", "", "")+
		testLine("small_airport", "Local Airstrip", "50.4,7.1", "", "", "X1")+
		// Two of one size in one place: the one of ICAO's code.
		testLine("small_airport", "Twice", "50.3,7.1", "", "XX01", "")+
		testLine("small_airport", "Twice", "50.301,7.1", "EDXD", "", "")+
		testLine("heliport", "Roof", "50.2,7.1", "EDXH", "", "")+
		testLine("heliport", "Hospital", "50.1,7.1", "", "D001", "")+
		testLine("heliport", "At South", "-10.501,-7.123", "FAXH", "", "")+
		testLine("closed", "Closed", "50.0,7.1", "EDXX", "", "")+
		testLine("balloonport", "Balloons", "50.0,7.1", "EDXY", "", "")+
		testLine("small_airport", "No Code", "50.0,7.1", "", "", "")+
		testLine("small_airport", "Odd Code", "50.0,7.1", "", "XX-1", "")+
		testLine("small_airport", "[Duplicate] North", "51.0,7.1", "EDXZ", "", "")+
		testLine("small_airport", "Nowhere", "95.0,7.1", "EDXN", "", ""),
		navaidsHead+
			`1,a,XYZ,Test,VOR-DME,113900,50.45,7.2,100,XX`+"\n"+
			`2,b,XX_,Bad,NDB,400,50.45,7.2,,XX`+"\n")

	want := `airports	2026-06-20
A	FAXX	South	-10.500	-7.123	197
H	EDXH	Roof	50.200	7.100	197
A	EDXD	Twice	50.301	7.100	197
A	X1	Local	50.400	7.100	197
V	XYZ	Test	50.450	7.200	` + `
A	EDXB	Middle	50.500	7.100	197
A	EDXA	North Field	51.000	7.100	197
`
	if got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}

	if !strings.HasPrefix(told, "genairports: 6 airfields and 1 radio aids of 2026-06-20, "+
		"11 lines left out; airports.csv SHA-256 ") {
		t.Errorf("told %s", told)
	}

	answer, _ := webplan.New("dev").Call("airports", []byte("{}"), []byte(got))

	var read webplan.AirportsRead

	err := json.Unmarshal(answer, &read)
	if err != nil || read.Count != 6 {
		t.Errorf("the page reads %s: %v", answer, err)
	}
}

// A list that is missing, of other columns, cut, or of nothing to keep
// makes no file.
func TestRunErrors(t *testing.T) {
	t.Parallel()

	airports := airportsHead + testLine("small_airport", "Field", "50,7", "EDXA", "", "")
	navaids := navaidsHead + "1,a,XYZ,Test,VOR,113900,50.4,7.2,100,XX\n"

	for name, tc := range map[string]struct {
		airports, navaids string
		want              error
	}{
		"columns": {"id,ident\n1,EDXA\n", navaids, errNoColumn},
		"nothing": {airportsHead, navaids, errNone},
		"no aids": {airports, navaidsHead, errNone},
		"missing": {airports, "", fs.ErrNotExist},
		"cut":     {airports + "1,XX", navaids, nil},
		"empty":   {"", navaids, nil},
	} {
		dir := t.TempDir()
		fields, aids := filepath.Join(dir, "a"), filepath.Join(dir, "n")
		out := filepath.Join(dir, "o")

		err := os.WriteFile(fields, []byte(tc.airports), 0o600)
		if tc.navaids != "" {
			err = errors.Join(err, os.WriteFile(aids, []byte(tc.navaids), 0o600))
		}

		if err != nil {
			t.Fatal(err)
		}

		_, err = run(fields, aids, out, time.Now())
		if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}

		_, err = os.Stat(out)
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s: a file: %v", name, err)
		}
	}
}
