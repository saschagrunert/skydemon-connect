package userwaypoints_test

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// gpxOf is a file of user waypoints as SkyDemon writes it, of the given
// <wpt> elements.
func gpxOf(wpts ...string) string {
	return `<?xml version="1.0" encoding="utf-8"?>` + "\n" +
		`<gpx xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
		`xmlns:xsd="http://www.w3.org/2001/XMLSchema" version="1.1" creator="SkyDemon" ` +
		`xmlns="http://www.topografix.com/GPX/1/1">` + "\n" +
		strings.Join(wpts, "\n") + "\n</gpx>\n"
}

// wpt is a <wpt> element as SkyDemon writes one, its name and identifier
// XML already.
func wpt(lat, lon, name, identifier string) string {
	id := "<identifier />"
	if identifier != "" {
		id = "<identifier>" + identifier + "</identifier>"
	}

	return `  <wpt lat="` + lat + `" lon="` + lon + `"><name>` + name +
		`</name><sym>YellowDot</sym><extensions>` + id + `<category /></extensions></wpt>`
}

// The waypoints are read with their names unescaped, an identifier where
// one is set, a declared Windows-1252 too; one without a valid position
// is left out.
func TestParse(t *testing.T) {
	t.Parallel()

	got, err := userwaypoints.Parse(strings.NewReader(gpxOf(
		wpt("51.50472000", "12.10111000", "Test 1", ""),
		wpt("51.60000000", "12.20000000", "Kirche &amp; Turm &lt;Nord&gt; &#228;", "KTN"),
		wpt("91.00000000", "12.20000000", "Off the globe", ""),
		wpt("x", "12.20000000", "No number", ""),
		`<wpt lat="50.1" lon="-7.5"><name> Bare </name></wpt>`,
		`<rte><rtept lat="1" lon="1"><name>Route point</name></rtept></rte>`,
	)))
	if err != nil {
		t.Fatal(err)
	}

	want := []userwaypoints.Waypoint{
		{Lat: 51.50472, Lon: 12.10111, Name: "Test 1", Identifier: ""},
		{Lat: 51.6, Lon: 12.2, Name: "Kirche & Turm <Nord> ä", Identifier: "KTN"},
		{Lat: 50.1, Lon: -7.5, Name: " Bare ", Identifier: ""},
	}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}

	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%d: %+v, want %+v", i, got[i], want[i])
		}
	}

	latin := strings.Replace(gpxOf(wpt("50", "12", "M\xfchle", "")), "utf-8", "windows-1252", 1)

	got, err = userwaypoints.Parse(strings.NewReader(latin))
	if err != nil || len(got) != 1 || got[0].Name != "Mühle" {
		t.Errorf("Windows-1252: %+v, %v", got, err)
	}

	// Its bytes in a file that says it is UTF-8, or says nothing, are
	// read as Windows-1252 too.
	for _, text := range []string{
		gpxOf(wpt("50", "12", "M\xfchle \x80", "")),
		`<gpx><wpt lat="50" lon="12"><name>M` + "\xfc" + `hle €</name></wpt></gpx>`,
	} {
		got, err = userwaypoints.Parse(strings.NewReader(text))
		if err != nil || len(got) != 1 || !strings.HasPrefix(got[0].Name, "Mühle ") {
			t.Errorf("%q: %+v, %v", text, got, err)
		}
	}
}

// Anything but a GPX file, or one too large, is an error.
func TestParseErrors(t *testing.T) {
	t.Parallel()

	for _, text := range []string{
		"",
		"not XML",
		gpxOf(wpt("50", "12", "Open", ""))[:120],
		`<?xml version="1.0"?><route><wpt lat="50" lon="12"/></route>`,
		strings.Replace(gpxOf(), "utf-8", "shift_jis", 1),
	} {
		got, err := userwaypoints.Parse(strings.NewReader(text))
		if err == nil {
			t.Errorf("%q: %+v", text, got)
		}
	}

	big := gpxOf(strings.Repeat(wpt("50", "12", "Padding", ""), 8<<20/100))

	_, err := userwaypoints.Parse(strings.NewReader(big))
	if err == nil || err.Error() != "larger than 8 MiB, too large to read" {
		t.Errorf("too big: %v", err)
	}
}

// A user waypoint's name is its name in full, on one line, else its
// identifier; its ident the identifier if valid, else made short from
// it, else from the name; never a code.
func TestNameOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, identifier string
		want             route.Name
	}{
		{"Test 1", "", route.Name{Name: "Test 1", Ident: "TEST1"}},
		{"Kirche & Turm", "ktn", route.Name{Name: "Kirche & Turm", Ident: "KTN"}},
		{"Erster Punkt", "alfa", route.Name{Name: "Erster Punkt", Ident: "ALFA"}},
		{"Farm", " FRM2 ", route.Name{Name: "Farm", Ident: "FRM2"}},
		{"Farm", "My farm 3", route.Name{Name: "Farm", Ident: "MYFA3"}},
		{"Farm", "--", route.Name{Name: "Farm", Ident: "FARM"}},
		{"", "TST", route.Name{Name: "TST", Ident: "TST"}},
		{" \n ", "", route.Name{}},
		{"Mühlwiese\nan der Probe", "", route.Name{Name: "Mühlwiese an der Probe", Ident: "MUHLW"}},
		{strings.Repeat("Langer Name ", 5), "", route.Name{
			Name: strings.TrimSpace(strings.Repeat("Langer Name ", 4)[:40]), Ident: "LANGE",
		}},
	} {
		want := tc.want
		if want.Name != "" {
			want.From = route.FromSkyDemon
		}

		got := userwaypoints.NameOf(
			&userwaypoints.Waypoint{Name: tc.name, Identifier: tc.identifier},
		)
		if got != want {
			t.Errorf("%q, %q: %+v, want %+v", tc.name, tc.identifier, got, want)
		}
	}
}

// Name names a user waypoint by the nearest one of the list within MatchM, and
// no other point, as a Namer does.
func TestName(t *testing.T) {
	t.Parallel()

	const lat, lon = 51.5, 12.1

	north := testutil.MetresNorth
	list := []userwaypoints.Waypoint{
		{Lat: lat + north(20), Lon: lon, Name: "Mill", Identifier: ""},
		{Lat: lat + north(4), Lon: lon, Name: "Barn", Identifier: ""},
	}

	for _, tc := range []struct {
		typ     string
		northOf float64
		want    string
	}{
		{route.TypeUserWaypoint, 0, "Barn"},
		{route.TypeUserWaypoint, 30, "Mill"},
		{route.TypeUserWaypoint, 20 + userwaypoints.MatchM + 1, ""},
		{route.TypeTown, 0, ""},
		{"Unknown", 0, ""},
	} {
		point := route.Point{Lat: lat + north(tc.northOf), Lon: lon, Type: tc.typ}
		if got := userwaypoints.Name(list, &point); got.Name != tc.want {
			t.Errorf("%s %v m north: %+v, want %q", tc.typ, tc.northOf, got, tc.want)
		}
	}

	point := route.Point{Lat: lat, Lon: lon, Type: route.TypeUserWaypoint}
	if got := userwaypoints.Name(nil, &point); got != (route.Name{}) {
		t.Errorf("of none: %+v", got)
	}
}

// writeFile writes text to name in dir, modified at mod.
func writeFile(t *testing.T, dir, name, text string, mod time.Time) {
	t.Helper()

	testutil.WriteFileAt(t, filepath.Join(dir, name), text, mod)
}

// Of all the folder's files of user waypoints, a broken one left out, the
// user waypoints of a route are named by the nearest within MatchM;
// another point at one, e.g. a town, is not. What was read and named is
// logged, once.
func TestNamer(t *testing.T) {
	t.Parallel()

	north := testutil.MetresNorth

	dir := t.TempDir()
	now := time.Now()

	lat, lon := 51.5, 12.1

	writeFile(t, dir, "NoSync_SkyDemon Waypoints.userwaypoints.gpx", gpxOf(
		wpt("51.50000000", "12.10000000", "Test &amp; 1", ""),
		wpt("51.60000000", "12.10000000", "Weit", "WEIT"),
	), now)
	writeFile(t, dir, "Synced.USERWAYPOINTS.GPX", gpxOf(
		wpt(fmtDeg(lat+north(400)), "12.10000000", "Nordfeld", "nf"),
	), now)
	writeFile(t, dir, "Broken.userwaypoints.gpx", "<gpx><wpt", now)
	writeFile(t, dir, "Track.gpx", gpxOf(wpt("51.70000000", "12.1", "Track", "")), now)

	l, out := testutil.Logger()
	n := userwaypoints.NewNamer(dir, l)

	logged := out.String()
	if !strings.Contains(logged, "route: user waypoints: "+filepath.Join(dir,
		"Broken.userwaypoints.gpx")+": no GPX file") ||
		!strings.Contains(logged, "names of your user waypoints in SkyDemon on: 2 in "+
			"NoSync_SkyDemon Waypoints.userwaypoints.gpx, 1 in Synced.USERWAYPOINTS.GPX, in "+dir) {
		t.Fatalf("log:\n%s", logged)
	}

	points := []route.Point{
		{Lat: lat, Lon: lon, Type: "Aerodrome", Aerodrome: true},
		{Lat: lat + north(userwaypoints.MatchM-1), Lon: lon, Type: "UserWaypoint"},
		{Lat: lat, Lon: lon, Type: "Town"},
		{Lat: lat, Lon: lon, Type: "Unknown"},
		{Lat: lat + north(400+userwaypoints.MatchM+1), Lon: lon, Type: "UserWaypoint"},
		{Lat: lat + north(400-3), Lon: lon, Type: "userwaypoint"},
		{Lat: 51.6, Lon: 12.1, Type: "UserWaypoint"},
	}

	got := n.Local(points)
	want := []route.Name{
		{},
		{Name: "Test & 1", Ident: "TEST1", From: route.FromSkyDemon},
		{},
		{},
		{},
		{Name: "Nordfeld", Ident: "NF", From: route.FromSkyDemon},
		{Name: "Weit", Ident: "WEIT", From: route.FromSkyDemon},
	}

	if len(got) != len(want) {
		t.Fatalf("names %+v", got)
	}

	for i := range want {
		if got[i] != want[i] {
			t.Errorf("point %d: %+v, want %+v", i+1, got[i], want[i])
		}
	}

	// Local logs nothing of the points: LogNames does, for the route
	// served.
	if out.String() != logged {
		t.Errorf("Local logged:\n%s", out.String()[len(logged):])
	}

	n.LogNames(points)

	logged = out.String()
	for _, line := range []string{
		`route: point 2 (UserWaypoint) is your user waypoint "Test & 1" (TEST1), 24 m away, ` +
			"of NoSync_SkyDemon Waypoints.userwaypoints.gpx",
		"route: point 5 (UserWaypoint) is none of your user waypoints in SkyDemon within 25 m, " +
			"the nearest is 26 m away",
		`route: point 6 (userwaypoint) is your user waypoint "Nordfeld" (NF), 3 m away, ` +
			"of Synced.USERWAYPOINTS.GPX",
		"route: 3 of 4 user waypoints named from SkyDemon's Waypoints folder",
	} {
		if !strings.Contains(logged, line) {
			t.Errorf("no %q in log:\n%s", line, logged)
		}
	}

	if strings.Contains(logged, "Track") {
		t.Errorf("read another GPX file:\n%s", logged)
	}

	// The same names again aren't logged again, nor the files read again.
	state := n.State()
	_ = n.Local(points)
	n.LogNames(points)

	if out.String() != logged || n.State() != state {
		t.Errorf("logged again:\n%s", out.String()[len(logged):])
	}

	// A file saved again is read again, with its new names.
	writeFile(t, dir, "Synced.USERWAYPOINTS.GPX", gpxOf(
		wpt(fmtDeg(lat+north(400)), "12.10000000", "Nordwiese", ""),
	), now.Add(time.Second))

	if n.State() == state {
		t.Fatal("state unchanged")
	}

	got = n.Local(points)
	if got[5].Name != "Nordwiese" || got[5].Ident != "NORDW" ||
		!strings.Contains(out.String()[len(logged):], "1 in Synced.USERWAYPOINTS.GPX") {
		t.Errorf("read again: %+v, log:\n%s", got[5], out)
	}
}

// fmtDeg is deg as a GPX file has it, to 8 decimals.
func fmtDeg(deg float64) string { return strconv.FormatFloat(deg, 'f', 8, 64) }

// Without the folder, or without files of user waypoints in it, nothing
// is named, as the log says once; a file added later is read.
func TestNamerWithout(t *testing.T) {
	t.Parallel()

	parent := t.TempDir()
	dir := filepath.Join(parent, "Waypoints")
	point := []route.Point{{Lat: 50, Lon: 12, Type: "UserWaypoint"}}

	l, out := testutil.Logger()
	n := userwaypoints.NewNamer(dir, l)

	if got := n.Local(point); got[0] != (route.Name{}) ||
		strings.Count(out.String(), "names of your user waypoints in SkyDemon off: no folder "+
			dir) != 1 {
		t.Errorf("%+v, log:\n%s", got, out)
	}

	err := os.Mkdir(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	_ = n.Local(point)
	_ = n.Local(point)

	if strings.Count(out.String(), "off: no *.userwaypoints.gpx in "+dir) != 1 {
		t.Errorf("log:\n%s", out)
	}

	writeFile(t, dir, "A.userwaypoints.gpx", gpxOf(wpt("50", "12", "Da", "")), time.Now())

	if got := n.Local(point); got[0].Name != "Da" {
		t.Errorf("%+v, log:\n%s", got, out)
	}

	// A folder that is a file can't be listed.
	file := filepath.Join(parent, "File")
	writeFile(t, parent, "File", "", time.Now())

	l, out = testutil.Logger()
	_ = userwaypoints.NewNamer(file, l)

	if !strings.Contains(out.String(), "names of your user waypoints in SkyDemon off: "+
		file+" is a file, not a folder") || strings.Contains(out.String(), "no folder") {
		t.Errorf("log:\n%s", out)
	}
}

// namesOf is n's names of points, all of them, as the log has them.
func namesOf(n *userwaypoints.Namer, points ...route.Point) []string {
	names := n.Local(points)
	out := make([]string, 0, len(names))

	for _, name := range names {
		out = append(out, name.Name+"/"+name.Ident)
	}

	return out
}

// Of user waypoints at one position, the first file's by name goes; a
// folder of the files' name isn't one; and only the first 16 files by
// name are read, the others logged.
func TestNamerFiles(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()

	writeFile(t, dir, "B.userwaypoints.gpx", gpxOf(wpt("50", "12", "Zweite", "")), now)
	writeFile(t, dir, "A.userwaypoints.gpx", gpxOf(wpt("50", "12", "Erste", "")), now)

	err := os.Mkdir(filepath.Join(dir, "C.userwaypoints.gpx"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	n := userwaypoints.NewNamer(dir, l)

	at := route.Point{Lat: 50, Lon: 12, Type: "UserWaypoint"}
	if got := namesOf(n, at); got[0] != "Erste/ERSTE" ||
		strings.Contains(out.String(), "C.userwaypoints.gpx") {
		t.Errorf("names %v, log:\n%s", got, out)
	}

	// The 17th file isn't read.
	for i := range 14 {
		writeFile(t, dir, "D"+strconv.Itoa(10+i)+".userwaypoints.gpx", gpxOf(), now)
	}

	writeFile(t, dir, "E.userwaypoints.gpx", gpxOf(wpt("51", "12", "Siebzehn", "")), now)

	far := route.Point{Lat: 51, Lon: 12, Type: "UserWaypoint"}
	skipped := "1 more *.userwaypoints.gpx in " + dir + " not read: 16 files at most"

	if got := namesOf(n, far); got[0] != "/" || strings.Contains(out.String(), "E.userwaypoints") ||
		!strings.Contains(out.String(), skipped) {
		t.Errorf("names %v, log:\n%s", got, out)
	}
}

// A file saved again is read again when only its time changed, as by a
// rename to a name of the same length, or only its size.
func TestNamerChanges(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now().Truncate(time.Second)
	name := "W.userwaypoints.gpx"

	writeFile(t, dir, name, gpxOf(wpt("50", "12", "Adler", "")), now)

	n := userwaypoints.NewNamer(dir, testutil.Log(t))
	point := route.Point{Lat: 50, Lon: 12, Type: "UserWaypoint"}

	for _, tc := range []struct {
		name string
		mod  time.Time
	}{
		{"Biber", now.Add(time.Second)},
		{"Dachse", now.Add(time.Second)},
	} {
		writeFile(t, dir, name, gpxOf(wpt("50", "12", tc.name, "")), tc.mod)

		if got := namesOf(n, point); got[0] != tc.name+"/"+strings.ToUpper(tc.name[:5]) {
			t.Errorf("%s: %v", tc.name, got)
		}
	}
}

// A user waypoint exactly MatchM away is named; one without an ident
// is logged without.
func TestNamerEdge(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeFile(t, dir, "W.userwaypoints.gpx", gpxOf(
		wpt("0", "12", "Am Rand", ""),
		wpt("10", "12", "Тест", ""),
	), time.Now())

	l, out := testutil.Logger()
	n := userwaypoints.NewNamer(dir, l)

	// 0.00022483009093113445 degrees north of the equator is 25 m to the
	// bit.
	points := []route.Point{
		{Lat: 0.00022483009093113445, Lon: 12, Type: "UserWaypoint"},
		{Lat: 10, Lon: 12, Type: "UserWaypoint"},
	}
	got := namesOf(n, points...)
	n.LogNames(points)

	if got[0] != "Am Rand/AMRAN" || got[1] != "Тест/" ||
		!strings.Contains(out.String(), `"Am Rand" (AMRAN), 25 m away`) ||
		!strings.Contains(out.String(), `user waypoint "Тест", 0 m away`) {
		t.Errorf("names %v, log:\n%s", got, out)
	}
}

// A route without user waypoints logs nothing of them.
func TestNamerNoUserWaypoints(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeFile(t, dir, "W.userwaypoints.gpx", gpxOf(wpt("50", "12", "Adler", "")), time.Now())

	l, out := testutil.Logger()
	n := userwaypoints.NewNamer(dir, l)
	logged := out.String()

	point := route.Point{Lat: 50, Lon: 12, Type: "Town"}
	got := namesOf(n, point)
	n.LogNames([]route.Point{point})

	if got[0] != "/" || out.String() != logged {
		t.Errorf("names %v, log:\n%s", got, out.String()[len(logged):])
	}
}

// A file changed to one that can't be read, e.g. held by another program,
// goes by what was read of it last, until it is read again or gone.
func TestNamerKept(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now().Truncate(time.Second)
	kept := "W.userwaypoints.gpx"
	other := "X.userwaypoints.gpx"

	writeFile(t, dir, kept, gpxOf(wpt("50", "12", "Adler", "")), now)
	writeFile(t, dir, other, gpxOf(wpt("51", "12", "Biber", "")), now)

	l, out := testutil.Logger()
	n := userwaypoints.NewNamer(dir, l)
	points := []route.Point{
		{Lat: 50, Lon: 12, Type: "UserWaypoint"}, {Lat: 51, Lon: 12, Type: "UserWaypoint"},
	}

	names := func(step, want string) {
		t.Helper()

		if got := strings.Join(namesOf(n, points...), " "); got != want {
			t.Errorf("%s: %s, want %s, log:\n%s", step, got, want, out)
		}
	}

	writeFile(t, dir, kept, "<gpx><wpt", now.Add(time.Second))
	names("not read", "Adler/ADLER Biber/BIBER")

	// The other file changes meanwhile: the names stay for longer.
	writeFile(t, dir, other, gpxOf(wpt("51", "12", "Dachs", "")), now.Add(time.Second))
	names("not read twice", "Adler/ADLER Dachs/DACHS")

	writeFile(t, dir, kept, gpxOf(wpt("50", "12", "Elster", "")), now.Add(2*time.Second))
	names("read again", "Elster/ELSTE Dachs/DACHS")

	writeFile(t, dir, kept, "<gpx><wpt", now.Add(3*time.Second))
	names("not read again", "Elster/ELSTE Dachs/DACHS")

	err := os.Remove(filepath.Join(dir, kept))
	if err != nil {
		t.Fatal(err)
	}

	names("deleted", "/ Dachs/DACHS")

	// Back, but not read since: nothing of before counts.
	writeFile(t, dir, kept, "<gpx><wpt", now.Add(4*time.Second))
	names("back", "/ Dachs/DACHS")
}

// A file that couldn't be read is read again after a minute, then after
// twice as long each time, although it didn't change: e.g. one OneDrive
// has in the cloud only, offline.
func TestNamerRetry(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		mod := time.Now().Add(-time.Hour)
		good := gpxOf(wpt("50", "12", "Adler", ""))
		// As long as good, so that only the contents differ.
		broken := strings.Replace(good, "</gpx>", "</gpz>", 1)

		writeFile(t, dir, "W.userwaypoints.gpx", broken, mod)

		l, out := testutil.Logger()
		n := userwaypoints.NewNamer(dir, l)
		state := n.State()
		point := route.Point{Lat: 50, Lon: 12, Type: "UserWaypoint"}

		// Due after a minute: State says so, and the file is read again,
		// still broken.
		time.Sleep(time.Minute - time.Second)

		if n.State() != state {
			t.Error("retry before a minute")
		}

		time.Sleep(time.Second)

		if n.State() == state {
			t.Error("no retry after a minute")
		}

		if got := namesOf(n, point); got[0] != "/" {
			t.Errorf("names %v", got)
		}

		// Mended, without a change to its size or time: read after two
		// minutes more, not one.
		writeFile(t, dir, "W.userwaypoints.gpx", good, mod)
		time.Sleep(time.Minute)

		if got := namesOf(n, point); got[0] != "/" {
			t.Errorf("after a minute: %v", got)
		}

		time.Sleep(time.Minute)

		if got := namesOf(n, point); got[0] != "Adler/ADLER" ||
			strings.Count(out.String(), ": no GPX file") != 2 {
			t.Errorf("after two minutes: %v, log:\n%s", got, out)
		}

		// Read, no more retries.
		state = n.State()

		time.Sleep(time.Hour)

		if n.State() != state {
			t.Error("retry after a read")
		}
	})
}
