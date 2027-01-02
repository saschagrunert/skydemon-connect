package main

import (
	"cmp"
	"encoding/json/v2"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// The heads of OurAirports' lists.
const (
	airportsHead = "id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent," +
		"iso_country,iso_region,municipality,scheduled_service,icao_code,iata_code,gps_code," +
		"local_code,home_link,wikipedia_link,keywords\n"
	navaidsHead = "id,filename,ident,name,type,frequency_khz,latitude_deg,longitude_deg," +
		"elevation_ft,iso_country\n"
	runwaysHead = "id,airport_ref,airport_ident,length_ft,width_ft,surface,lighted,closed," +
		"le_ident,le_latitude_deg,le_longitude_deg,le_elevation_ft,le_heading_degT," +
		"le_displaced_threshold_ft,he_ident,he_latitude_deg,he_longitude_deg,he_elevation_ft," +
		"he_heading_degT,he_displaced_threshold_ft\n"
)

// testLine is a line of airports.csv, its ident that of its ICAO code.
func testLine(typ, name, position, icao, gps, local string) string {
	return `1,` + cmp.Or(
		icao,
		"XX-0001",
	) + `,` + typ + `,"` + name + `",` + position + `,196.6,EU,XX,XX-X,Town,no,` +
		icao + `,,` + gps + `,` + local + ",,,\n"
}

// testRunway is a line of runways.csv, each end by its number, elevation,
// course and displaced threshold.
func testRunway(ident, feet, surface, closed, lower, higher string) string {
	at := func(s string) string { return strings.Replace(s, ",", ",,,", 1) }

	return "1,2," + ident + "," + feet + ",60," + surface + ",0," + closed + "," + at(lower) + "," +
		at(higher) + "\n"
}

// made is the file made of the lists and of openAIP's in folder, and what run tells of it.
func made(t *testing.T, airports, navaids, runways, folder string) (string, string) {
	t.Helper()

	dir := t.TempDir()
	from := &lists{
		Airports: filepath.Join(dir, "a.csv"), Navaids: filepath.Join(dir, "n.csv"),
		Runways: filepath.Join(dir, "r.csv"), Points: folder,
		DFS: filepath.Join(filepath.Dir(folder), "none"),
	}
	out := filepath.Join(dir, "o")

	for path, text := range map[string]string{
		from.Airports: airports, from.Navaids: navaids, from.Runways: runways,
	} {
		err := os.WriteFile(path, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	told, err := run(from, out, time.Date(2026, time.June, 20, 1, 2, 3, 0, time.UTC), nil)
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
		// Of a country that isn't a code.
		strings.Replace(testLine("small_airport", "Local Airstrip", "50.4,7.1", "", "", "X1"),
			",EU,XX,", ",EU,?,", 1)+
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
			`2,b,XX_,Bad,NDB,400,50.45,7.2,,XX`+"\n",
		// The longest first, and none of an airfield left out.
		runwaysHead+
			testRunway("EDXA", "2198", "GRS", "0", "08R,,86,394", "26L,,266,624")+
			// The only one with lights.
			strings.Replace(testRunway("EDXA", "4593", "ASP", "0", "08,371,84,", "26,385,264,768"),
				",ASP,0,", ",ASP,1,", 1)+
			testRunway("EDXC", "2000", "GRS", "0", "18,,,", "36,,,")+
			testRunway("EDXD", "2000", "GRS", "1", "18,,,", "36,,,")+
			testRunway("EDXH", "50", "CON", "0", "H1,,,", ",,,"),
		// South of the radio aid, but not by as many digits as it has.
		putAids(t, openaipFolder(
			t,
			testPoint("NOVEMBER 1", "7.12344,50.44996", "a")+","+
				testPoint("Made Up Town", "7.1,50.6")+","+testPoint("", "7.1,50.6"),
			testAirports+","+
				testRadio("EDXA", "7.101,51.001", `{"value":"118.6","type":14,"publicUse":true}`)+
				","+testRadio("EDXD", "7.1,50.301", `{"value":"123.5","type":16,"publicUse":true}`)+
				// Another one of that code.
				","+testRadio("EDXB", "8.1,50.5", `{"value":"123.5","type":16,"publicUse":true}`),
			testSector(
				"PROBE INFORMATION",
				`{"value":"123.45","primary":true}`,
			),
			testSector("NONE", ""),
			// Not as the others.
			`{"name":5}`,
		), testAid("XYZ", "7.2,50.45", lastVOR)))

	want := `airports	2026-06-20
M	FAXX	South	-10.500	-7.123	197		XX
H	EDXH	Roof	50.200	7.100	197		XX
A	EDXD	Twice	50.301	7.100	197		XX	R123.500
A	X1	Local	50.400	7.100	197
R	N1		50.4500	7.1234		EDXA
N	XYZ	Test	50.450	7.200	` + `
A	EDXB	Middle	50.500	7.100	197		XX
R	Made Up Town		50.6000	7.1000	` + `
A	EDXA	North Field	51.000	7.100	197	08 1400 asphalt 4 4  234,08R 670 grass 6  120 190	XX	T118.600	L
S	Probe Information	123.450	0	10000	50.000 7.000,51.000 7.000,51.000 8.000,50.000 8.000
`
	if got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}

	if !strings.HasPrefix(told, "genairports: 6 airfields, 1 of them likely to have METARs, "+
		"and 1 radio aids, 1 of them in service, of 2026-06-20, "+
		"11 lines left out; 3 runways, 2 left out, 0 by DFS's number, 0 double, "+
		"0 of DFS's not found, 0 airfields with DFS's alone; "+
		"2 reporting points, 2 airfields with frequencies and 1 sectors of the FIS, "+
		"3 left out; 0 IFR waypoints; 1 airfields with facts, 0 with hours, "+
		"0 with a page of the AIP and 0 with less runway declared than it has; "+
		"airports.csv SHA-256 ") {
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
	runways := runwaysHead + testRunway("EDXA", "2000", "GRS", "0", "18,,,", "36,,,")

	for name, tc := range map[string]struct {
		airports, navaids, runways string
		want                       error
	}{
		"columns":    {"id,ident\n1,EDXA\n", navaids, runways, errNoColumn},
		"nothing":    {airportsHead, navaids, runways, errNone},
		"no aids":    {airports, navaidsHead, runways, errNone},
		"missing":    {airports, "", runways, fs.ErrNotExist},
		"cut":        {airports + "1,XX", navaids, runways, nil},
		"empty":      {"", navaids, runways, nil},
		"no runways": {airports, navaids, runwaysHead, errNone},
		"a column less": {
			airports, navaids, strings.Replace(runways, "he_displaced", "displaced", 1), errNoColumn,
		},
	} {
		dir := t.TempDir()
		from := &lists{
			Airports: filepath.Join(dir, "a"), Navaids: filepath.Join(dir, "n"),
			Runways: filepath.Join(dir, "r"), Points: filepath.Join(dir, "none"),
		}
		out := filepath.Join(dir, "o")

		err := errors.Join(os.WriteFile(from.Airports, []byte(tc.airports), 0o600),
			os.WriteFile(from.Runways, []byte(tc.runways), 0o600))
		if tc.navaids != "" {
			err = errors.Join(err, os.WriteFile(from.Navaids, []byte(tc.navaids), 0o600))
		}

		if err != nil {
			t.Fatal(err)
		}

		_, err = run(from, out, time.Now(), nil)
		if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}

		_, err = os.Stat(out)
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s: a file: %v", name, err)
		}
	}
}

// Each gap in the list of runways leaves out as little as it has to.
func TestRunwayOf(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct{ line, want string }{
		"all": {
			testRunway("A", "4593", "ASP", "0", "08,371,84,", "26,385,264,768"),
			"08 1400 asphalt 4 4  234",
		},
		"nothing but the length": {testRunway("A", "3000", "", "0", ",,,", ",,,"), " 914"},
		"nothing but the surface": {
			testRunway("A", "3000", "GRS", "0", "18,,,", "36,,,"),
			"18 914 grass",
		},
		"the higher end first": {
			testRunway("A", "4593", "ASP", "0", "26,385,264,768", "8,371,84,"),
			"08 1400 asphalt 4 4  234",
		},
		"one end": {
			testRunway("A", "3000", "ASP", "0", "19L,100,,50", ",,,"),
			"01R 914 asphalt    15",
		},
		"the other end": {
			testRunway("A", "3000", "ASP", "0", ",,,", "19C,,185,"),
			"01C 914 asphalt -5",
		},
		"one course": {testRunway("A", "3000", "ASP", "0", "08,,,", "26,,264,"), "08 914 asphalt 4"},
		"over the north": {
			testRunway("A", "3000", "ASP", "0", "01,,356,", "19,,176,"),
			"01 914 asphalt -14",
		},
		"a course of the other end": {
			testRunway("A", "3000", "ASP", "0", "08,,264,", "26,,84,"),
			"08 914 asphalt",
		},
		"one elevation": {
			testRunway("A", "3000", "ASP", "0", "08,300,,", "26,,,"),
			"08 914 asphalt",
		},
		"down": {
			testRunway("A", "3000", "ASP", "0", "08,300,,", "26,200,,"),
			"08 914 asphalt  -30",
		},
		// From which side it is flown isn't known, nor which way is up.
		"by the compass": {
			testRunway("A", "3000", "ASP", "0", "N,100,356,100", "S,200,176,"),
			" 914 asphalt   30",
		},
		"a number there is not": {
			testRunway("A", "3000", "ASP", "0", "37,,,", "00,,,"),
			" 914 asphalt",
		},
		"closed":     {testRunway("A", "3000", "ASP", "1", "08,,,", "26,,,"), ""},
		"water":      {testRunway("A", "3000", "WATER", "0", "08,,,", "26,,,"), ""},
		"a helipad":  {testRunway("A", "3000", "ASP", "0", "H1,,,", ",,,"), ""},
		"too short":  {testRunway("A", "400", "ASP", "0", "08,,,", "26,,,"), ""},
		"no length":  {testRunway("A", "", "ASP", "0", "08,,,", "26,,,"), ""},
		"odd length": {testRunway("A", "long", "ASP", "0", "08,,,", "26,,,"), ""},
	} {
		head := strings.Split(strings.TrimSpace(runwaysHead), ",")
		values := strings.Split(strings.TrimSuffix(tc.line, "\n"), ",")

		if len(values) != len(head) {
			t.Fatalf("%s: %d values", name, len(values))
		}

		got, ok := runwayOf(
			func(column string) string { return values[slices.Index(head, column)] },
		)
		if got.text() != tc.want || ok != (tc.want != "") || ok && got.ident != "A" {
			t.Errorf("%s: %q, %t, want %q", name, got.text(), ok, tc.want)
		}
	}
}

// A runway without a course has it by the others of its airfield, else by
// those of the airfields around, also across 180 degrees, and by none far off
// or of an airfield left out.
func TestWithCourses(t *testing.T) {
	t.Parallel()

	const (
		beside = "A"
		lone   = "B"
		far    = "C"
		fiji   = "D"
		east   = "E"
	)

	field := func(ident string, lat, lon float64) place {
		return place{ident: ident, lat: lat, lon: lon}
	}
	strip := func(ident, name, off string) runway {
		return runway{ident: ident, parts: []string{name, "900", "grass", off, "", "", ""}}
	}
	runways := []runway{
		strip(beside, "11", "29"), strip(beside, "11G", ""), strip(beside, "", ""),
		strip("near", "18", "22"), strip("near", "09", "23"), strip("near", "05", "9"),
		strip(lone, "07", ""), strip(far, "07", ""),
		strip(fiji, "03", "12"), strip(east, "03", ""),
		strip("left out", "07", ""), strip("left out", "08", "-40"),
	}

	withCourses([]place{
		field(beside, -44.7, 169.2), field("near", -42.5, 171.5), field(lone, -41.5, 172.5),
		field(far, 50, 7), field(fiji, -17.5, 179.5), field(east, -17.5, -179.5),
	}, runways)

	got := make([]string, 0, len(runways))
	for i := range runways {
		got = append(got, runways[i].parts[courseAt])
	}

	want := []string{"29", "29", "", "22", "23", "9", "23", "", "12", "12", "", "-40"}
	if !slices.Equal(got, want) {
		t.Errorf("%q, want %q", got, want)
	}
}

// OurAirports' surfaces, as they are written, are what the figures tell
// apart, and unknown where they say nothing: that counts as grass.
func TestSurfaceOf(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]distances.Surface{
		"ASP": distances.Asphalt, "Asphalt - Good": distances.Asphalt, "bitumen": distances.Asphalt,
		"CON": distances.Concrete, "CONC-G": distances.Concrete, "PEM": distances.Paved,
		"ASPH-CONC": distances.Paved, "GRS": distances.Grass, "TURF-F": distances.Grass,
		"ASPH/ TURF": distances.Grass, "Gravel": distances.Gravel, "PIÇARRA": distances.Gravel,
		"TURF-GRVL": distances.Grass, "Dirt": distances.Earth, "CLA": distances.Earth,
		"Hard mud": distances.Earth, "Hard loam": distances.Earth, "Hard silt": distances.Earth,
		"Hard": distances.Paved, "SAND": distances.Sand, "Packed snow": distances.Snow, "GRAVEL/ICE": distances.Ice,
		"WATER": water, "": "", "G": "", "UNK": "", "MATS": "", "UNPAVED": "", "MAC": "",
	} {
		if got := surfaceOf(text); got != want {
			t.Errorf("%s: %q, want %q", text, got, want)
		}
	}
}
