package gtn_test

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// exported is what SkyDemon itself exports for the route as GFP.
const exported = "FPN/RI:F:EDDP,N51254E012142:F:N51326E012116:F:EDAD,N51499E012111:" +
	"F:EDAZ,N52122E013096:F:ETSH,N51461E013100"

// leipzigHolzdorf is the test route as the route server serves it.
func leipzigHolzdorf(t *testing.T) *route.Route {
	t.Helper()

	f, err := os.Open("../flightplan/testdata/LeipzigHalle - Holzdorf.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	plans, _, err := flightplan.ParseRoutes(f, nil)
	if err != nil {
		t.Fatal(err)
	}

	plan := plans[0]

	r := &route.Route{
		ID:      "1",
		Name:    "LeipzigHalle - Holzdorf",
		Points:  nil,
		LevelFt: 2000,
		VFR:     true,
	}

	for _, p := range plan.Points {
		r.Points = append(r.Points,
			route.Point{Lat: p.Lat, Lon: p.Lon, Aerodrome: p.Aerodrome})
	}

	return r
}

// fplDir is a new FPL folder, in a GTNXi folder of its own, for the user
// waypoints.
func fplDir(t *testing.T) string {
	t.Helper()

	dir := filepath.Join(t.TempDir(), "GTNXi", "FPL")

	err := os.MkdirAll(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	return dir
}

// simAirports are the sim's airports of the route, a few hundred metres
// from SkyDemon's positions, and two others nearby.
func simAirports() []position.Airport {
	return []position.Airport{
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364},
		{Ident: "EDAD", Lat: 51.8313, Lon: 12.1861},
		{Ident: "EDAZ", Lat: 52.2040, Lon: 13.1586},
		{Ident: "ETSH", Lat: 51.7678, Lon: 13.1675},
		// Leipzig's other airfield, 25 km off: never chosen.
		{Ident: "EDAC", Lat: 50.9817, Lon: 12.5061},
		// 1.5 NM from Dessau: further than EDAD itself.
		{Ident: "XXXX", Lat: 51.8550, Lon: 12.1861},
	}
}

func TestGFP(t *testing.T) {
	t.Parallel()

	plan, idents := gtn.GFP(leipzigHolzdorf(t), simAirports())
	if plan != exported {
		t.Errorf("got\n%s\nwant\n%s", plan, exported)
	}

	if strings.Join(idents, " ") != "EDDP EDAD EDAZ ETSH" {
		t.Errorf("airports %q", idents)
	}

	// A heliport by an airport, nearer to SkyDemon's aerodrome, has a code
	// the GTN doesn't take: the airport is the aerodrome still.
	r := leipzigHolzdorf(t)
	heliport := position.Airport{Ident: "DE-0123", Lat: r.Points[0].Lat, Lon: r.Points[0].Lon}

	if plan, _ = gtn.GFP(r, append(simAirports(), heliport)); plan != exported {
		t.Errorf("with a heliport\n%s", plan)
	}

	// Without the airports, every point by its position.
	plan, idents = gtn.GFP(leipzigHolzdorf(t), nil)
	if strings.Contains(plan, "ED") || idents != nil {
		t.Errorf("without airports %q, %q", plan, idents)
	}

	south := &route.Route{ID: "2", Name: "x", Points: []route.Point{
		{Lat: -33.780417, Lon: -70.245, Aerodrome: false},
		{Lat: -0.0001, Lon: 179.99999, Aerodrome: true},
	}, LevelFt: 0, VFR: false}

	if plan, _ := gtn.GFP(south, nil); plan != "FPN/RI:F:S33468W070147:F:N00000E180000" {
		t.Errorf("south and west %q", plan)
	}
}

// simNamed is a route of points the sim's fixes name, and of others
// with names from elsewhere, or idents the plan can't take.
func simNamed() *route.Route {
	named := func(lat, lon float64, typ, id, from string) route.Point {
		return route.Point{Lat: lat, Lon: lon, Type: typ, Name: id, Ident: id, NameFrom: from}
	}
	sim := func(lat, lon float64, typ, id string) route.Point {
		p := named(lat, lon, typ, id, route.FromSim)
		p.Fix = &route.Fix{Ident: id, Lat: lat, Lon: lon}

		return p
	}

	waypoint := sim(51.5, 12.2, "ReportingPoint", "TESTA")
	// The sim's waypoint is 130 m north and 20 m east of SkyDemon's point.
	waypoint.Fix.Lat, waypoint.Fix.Lon = 51.5012, 12.2003

	noFix := sim(51.8, 12.5, "Unknown", "TESTB")
	noFix.Fix.Lat, noFix.Fix.Lon = 0, 0

	aerodrome := sim(51.7678, 13.1675, "Aerodrome", "TESTD")
	aerodrome.Aerodrome = true

	unknown := sim(52.6, 13.3, "Aerodrome", "TESTE")
	unknown.Aerodrome = true

	// openAIP's name goes first, the sim's fix with it.
	mike := named(52.25, 12.95, "ReportingPoint", "M3", route.FromOpenAIP)
	mike.Name, mike.Fix = "MIKE 3 (TEST)", &route.Fix{Ident: "VP047", Lat: 52.25, Lon: 12.95}

	return &route.Route{ID: "sim", Name: "Sim", Points: []route.Point{
		{Lat: 51.4239, Lon: 12.2364, Aerodrome: true, Type: "Aerodrome"},
		waypoint,
		sim(51.6, 12.3, "RadioAid", "TST"),
		sim(51.7, 12.4, "RadioAid", "TS"),
		noFix,
		sim(51.9, 12.6, "Unknown", "TESTAB"),
		sim(52.0, 12.7, "Unknown", "TS-1"),
		sim(52.1, 12.8, "Unknown", "testa"),
		named(52.2, 12.9, "ReportingPoint", "TESTC", route.FromOpenAIP),
		mike,
		named(52.3, 13.0, "Town", "TOWNA", route.FromGeoNames),
		named(52.4, 13.1, "UserWaypoint", "USRWP", route.FromSkyDemon),
		named(52.5, 13.2, "ReportingPoint", "TESTF", ""),
		unknown,
		aerodrome,
	}}
}

// simNamedPlan is simNamed's plan with simAirports.
const simNamedPlan = "FPN/RI:F:EDDP,N51254E012142:F:TESTA,N51301E012120:" +
	"F:TST,N51360E012180:F:TS,N51420E012240:F:TESTB,N51480E012300:F:N51540E012360:" +
	"F:N52000E012420:F:N52060E012480:F:N52120E012540:F:VP047,N52150E012570:" +
	"F:N52180E013000:F:N52240E013060:" +
	"F:N52300E013120:F:N52360E013180:F:ETSH,N51461E013100"

// A point that is the sim's waypoint, VOR or NDB goes by its ident and
// the fix's position, SkyDemon's without one, whoever names it; one of an
// ident the plan can't take, or named by anyone else without a fix, by
// its position, and an aerodrome as an airport. The plan holds only what
// Garmin's guideline allows.
func TestGFPSimFixes(t *testing.T) {
	t.Parallel()

	plan, idents := gtn.GFP(simNamed(), simAirports())
	if plan != simNamedPlan {
		t.Errorf("got\n%s\nwant\n%s", plan, simNamedPlan)
	}

	if !slices.Equal(idents, []string{"EDDP", "ETSH"}) {
		t.Errorf("airports %q", idents)
	}

	allowed := regexp.MustCompile(`^FPN/RI(?::F:[A-Z0-9]+(?:,[NS]\d{5}[EW]\d{6})?)+$`)
	if !allowed.MatchString(plan) {
		t.Errorf("not as the guideline allows: %s", plan)
	}

	// Without the airports, the sim's fixes all the same.
	plan, _ = gtn.GFP(simNamed(), nil)
	if !strings.Contains(plan, ":F:TESTA,N51301E012120:F:TST,") ||
		!strings.HasSuffix(plan, ":F:N51461E013100") || strings.Contains(plan, "TESTD") {
		t.Errorf("without airports %s", plan)
	}
}

// A fix's position as the sim has it, kept to the centimetre, is the one
// published, to a tenth of a minute, in the plan: everywhere on the
// globe, and SkyDemon's point off it makes no difference.
func TestGFPFixPositions(t *testing.T) {
	t.Parallel()

	const tenths = 600

	gfp := func(v int, degWidth int, pos, neg string) string {
		hemi := pos
		if v < 0 {
			hemi, v = neg, -v
		}

		return fmt.Sprintf("%s%0*d%03d", hemi, degWidth, v/tenths, v%tenths)
	}

	for latTenths := -90 * tenths; latTenths <= 90*tenths; latTenths += 7 {
		// Longitudes within ±180°, none 0 with a latitude 0.
		lonTenths := 2*latTenths - 1
		if latTenths <= 0 {
			lonTenths = 2*latTenths + 1
		}

		lat, lon := float64(latTenths)/tenths, float64(lonTenths)/tenths

		f, ok := simfixes.New(simfixes.Waypoint, "TESTA", "", lat, lon)
		if !ok {
			t.Fatalf("%v, %v: no fix", lat, lon)
		}

		r := &route.Route{Points: []route.Point{{
			Lat: lat + 0.0015, Lon: lon - 0.0015, Type: "ReportingPoint", Ident: "TESTA",
			NameFrom: route.FromSim, Fix: &route.Fix{Ident: "TESTA", Lat: f.Lat(), Lon: f.Lon()},
		}}}

		want := "FPN/RI:F:TESTA," + gfp(latTenths, 2, "N", "S") + gfp(lonTenths, 3, "E", "W")
		if plan, _ := gtn.GFP(r, nil); plan != want {
			t.Fatalf("%v, %v: %s, want %s", lat, lon, plan, want)
		}
	}
}

// A plan with the sim's fixes, as a whole list of airports wrote it, is
// kept at a restart with a short one; another fix's, or a point without
// its fix's name, is written anew.
func TestWriterKeepsSimFixes(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := filepath.Join(dir, gtn.Name+".gfp")
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	w.SetAirports(simAirports())
	w.SetRoute(simNamed())
	w.Close()

	if b, _ := os.ReadFile(path); string(b) != simNamedPlan ||
		!strings.Contains(out.String(), `route: "Sim" for the GTN as SKYDEMON, with the `+
			"airports EDDP, ETSH; 5 points by ident (TESTA, TST, TS, TESTB, VP047); "+
			"8 by position\n") {
		t.Fatalf("plan %s\n%s", b, out.String())
	}

	again := gtn.New(dir, testutil.Log(t))
	defer again.Close()

	again.SetAirports(simAirports()[:1])
	again.SetRoute(simNamed())

	if b, _ := os.ReadFile(path); string(b) != simNamedPlan {
		t.Errorf("not kept %s", b)
	}

	other := simNamed()
	other.ID = "other"
	other.Points[1].Fix.Ident = "TESTG"
	again.SetRoute(other)

	if b, _ := os.ReadFile(path); !strings.Contains(string(b), ":F:TESTG,N51301E012120:") ||
		strings.Contains(string(b), "ETSH") {
		t.Errorf("another fix %s", b)
	}

	// Its user waypoints have none of the sim's fixes.
	if b, _ := os.ReadFile(waypointsOf(dir)); strings.Contains(string(b), "TESTG") ||
		strings.Contains(string(b), "SDC TST") || strings.Contains(string(b), "SDC TS,") ||
		strings.Contains(string(b), "TESTB") || strings.Contains(string(b), "MIKE") ||
		!strings.Contains(string(b), "TESTC") {
		t.Errorf("user waypoints %q", b)
	}

	unnamed := simNamed()
	unnamed.Points[1].Fix = nil
	again.SetRoute(unnamed)

	if b, _ := os.ReadFile(path); !strings.Contains(string(b), ":F:N51300E012120:") ||
		strings.Contains(string(b), "ETSH") {
		t.Errorf("without its name %s", b)
	}

	if b, _ := os.ReadFile(waypointsOf(dir)); !strings.HasPrefix(string(b), "TESTA,SDC TESTA,") {
		t.Errorf("user waypoints without its name %q", b)
	}
}

func TestWriter(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)

	l, out := testutil.Logger()

	w := gtn.New(dir, l)

	// Airports first: nothing to write yet.
	w.SetAirports(nil)

	path := filepath.Join(dir, gtn.Name+".gfp")

	_, err := os.Stat(path)
	if !os.IsNotExist(err) {
		t.Errorf("written without a route: %v", err)
	}

	r := leipzigHolzdorf(t)

	w.SetRoute(r)

	if b, _ := os.ReadFile(path); strings.Contains(string(b), "EDDP") {
		t.Errorf("airports before they came: %s", b)
	}

	w.SetAirports(simAirports())

	if b, _ := os.ReadFile(path); string(b) != exported {
		t.Errorf("with airports %s", b)
	}

	// The same again: not written again.
	w.SetRoute(r)

	if n := strings.Count(out.String(), "for the GTN"); n != 2 {
		t.Errorf("written %d times:\n%s", n, out.String())
	}

	if !strings.Contains(out.String(), "by positions only") ||
		!strings.Contains(out.String(), "with the airports EDDP, EDAD, EDAZ, ETSH") {
		t.Errorf("log:\n%s", out.String())
	}

	if left, _ := filepath.Glob(filepath.Join(dir, ".*")); len(left) > 0 {
		t.Errorf("left behind %v", left)
	}
}

// Files gone, e.g. as the pilot or a new GTN cleared the folders, are
// written again as the same route comes again, and not told as ready
// until then.
func TestWriterFilesGone(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(named())

	const ready = "GTN: SKYDEMON + 8 user waypoints ready"

	plan, waypoints := filepath.Join(dir, gtn.Name+".gfp"), waypointsOf(dir)

	for _, gone := range [][]string{{plan}, {waypoints}, {plan, waypoints}} {
		for _, path := range gone {
			err := os.Remove(path)
			if err != nil {
				t.Fatal(err)
			}
		}

		if got := w.Ready(); got != "" {
			t.Errorf("%v gone: ready %q", gone, got)
		}

		w.SetRoute(named())

		if b, _ := os.ReadFile(waypoints); string(b) != namedWaypoints {
			t.Errorf("%v gone: user waypoints %q", gone, b)
		}

		_, err := os.Stat(plan)
		if err != nil || w.Ready() != ready {
			t.Errorf("%v gone: %v, ready %q\n%s", gone, err, w.Ready(), out.String())
		}
	}
}

// A plan or waypoints truncated in place no longer count as ready.
// A save of the same route restores both.
func TestWriterFilesChanged(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)

	w := gtn.New(dir, testutil.Log(t))
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(named())

	for _, path := range []string{filepath.Join(dir, gtn.Name+".gfp"), waypointsOf(dir)} {
		want := testutil.ReadFile(t, path)
		testutil.WriteFile(t, path, "")

		if got := w.Ready(); got != "" {
			t.Errorf("%s truncated: ready %q", path, got)
		}

		w.SetRoute(named())

		if got := testutil.ReadFile(t, path); got != want || w.Ready() == "" {
			t.Errorf("%s: got %q, want %q, ready %q", path, got, want, w.Ready())
		}
	}

	// A replacement user.wpt may be the pilot's. Leave it alone.
	path := waypointsOf(dir)
	testutil.WriteFile(t, path, "mine")
	w.SetRoute(named())

	if got := testutil.ReadFile(t, path); got != "mine" || w.Ready() != "GTN: SKYDEMON ready" {
		t.Errorf("user waypoints %q, ready %q", got, w.Ready())
	}
}

// A replacement can have the same size and timestamp, as when another
// program copies a plan into the GTN folder.
func TestWriterPlanReplaced(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)

	w := gtn.New(dir, testutil.Log(t))
	defer w.Close()

	w.SetAirports(wholeList())
	w.SetRoute(named())

	path := filepath.Join(dir, gtn.Name+".gfp")
	want := testutil.ReadFile(t, path)

	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFileAt(t, path+".new", strings.Repeat("x", len(want)), info.ModTime())

	err = os.Rename(path+".new", path)
	if err != nil {
		t.Fatal(err)
	}

	if got := w.Ready(); got != "" {
		t.Errorf("replacement ready: %q", got)
	}

	w.SetRoute(named())

	if got := testutil.ReadFile(t, path); got != want || w.Ready() == "" {
		t.Errorf("got %q, want %q, ready %q", got, want, w.Ready())
	}
}

// A link planted in the shared FPL folder under the plan's name is
// replaced, and what it points to left alone.
func TestWriterReplacesLink(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	victim := filepath.Join(t.TempDir(), "victim.txt")

	err := os.WriteFile(victim, []byte("keep"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Symlink(victim, filepath.Join(dir, gtn.Name+".gfp"))
	if err != nil {
		t.Skipf("no symlinks here: %v", err)
	}

	gtn.New(dir, testutil.Log(t)).SetRoute(leipzigHolzdorf(t))

	if b, _ := os.ReadFile(victim); string(b) != "keep" {
		t.Errorf("link followed: %q", b)
	}

	fi, err := os.Lstat(filepath.Join(dir, gtn.Name+".gfp"))
	if err != nil || !fi.Mode().IsRegular() {
		t.Errorf("plan %v, %v", fi, err)
	}
}

func TestWriterFolderGone(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	w := gtn.New(filepath.Join(t.TempDir(), "gone"), l)
	defer w.Close()

	w.SetRoute(leipzigHolzdorf(t))

	if !strings.Contains(out.String(), "route: GTN flight plan: GTN folder") || w.Ready() != "" {
		t.Errorf("ready %q; log:\n%s", w.Ready(), out.String())
	}
}

// A checked Writer asks before each write, and writes nothing while the
// folder isn't safe, which is logged as a failed write, and told by why:
// a link, or other users who may replace it.
func TestWriterChecked(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	l, out := testutil.Logger()
	checks := 0
	refuse := gtn.ErrLinked

	w := gtn.NewChecked(dir, func(d string) error {
		checks++

		if refuse != nil {
			return fmt.Errorf("%s %w", d, refuse)
		}

		return nil
	}, l)
	defer w.Close()

	w.SetRoute(leipzigHolzdorf(t))

	_, err := os.Stat(filepath.Join(dir, gtn.Name+".gfp"))
	if err == nil || checks != 1 ||
		!strings.Contains(out.String(), "not written: the folder isn't safe: "+dir+" is a link") {
		t.Errorf("written: %v, checked %d times; log:\n%s", err == nil, checks, out.String())
	}

	// Told once in the tray, with what to do.
	if got := w.Warning(); got != gtn.LinkedText || w.Warning() != "" {
		t.Errorf("warning %q", got)
	}

	r := leipzigHolzdorf(t)
	r.Name = "Again"
	w.SetRoute(r)

	if got := w.Warning(); got != "" {
		t.Errorf("told again: %q", got)
	}

	// Again once a write worked.
	refuse = nil

	w.SetRoute(named())

	refuse = gtn.ErrNotTrusted

	w.SetRoute(leipzigHolzdorf(t))

	if got := w.Warning(); got != gtn.RefusedText {
		t.Errorf("not told again after a write: %q", got)
	}
}

// A file the Writer can't replace that another user made is told once,
// and again once a write worked and fails anew; one of the user's own,
// or without an owner check, isn't.
func TestWriterForeignFile(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := filepath.Join(dir, gtn.Name+".gfp")
	l, out := testutil.Logger()
	refuse, own := true, false

	w := gtn.NewChecked(dir, func(string) error {
		if refuse {
			return errDenied
		}

		return nil
	}, l)
	defer w.Close()

	w.SetRoute(leipzigHolzdorf(t))

	if got := warning(w); got != "" {
		t.Errorf("without an owner check: %q", got)
	}

	w.SetOwnerCheck(func(p string) (bool, error) {
		if p != path && p != filepath.Join(filepath.Dir(dir), gtn.WaypointsName) {
			t.Errorf("checked %s", p)
		}

		return own, nil
	})

	r := leipzigHolzdorf(t)
	r.Name = "Again"
	w.SetRoute(r)

	got := warning(w)
	if !strings.Contains(got, path+" belongs to another user") || warning(w) != "" {
		t.Errorf("warning %q", got)
	}

	r.Name = "Once more"
	w.SetRoute(r)

	if got := warning(w); got != "" {
		t.Errorf("told twice: %q", got)
	}

	// Other plans, by fewer points each.
	other := func() {
		r.Points = r.Points[:len(r.Points)-1]
		w.SetRoute(r)
	}

	refuse = false

	other()

	refuse = true

	other()

	if got := warning(w); got == "" {
		t.Error("not told again after a write")
	}

	own, refuse = true, false

	other()

	refuse = true

	other()

	if got := warning(w); got != "" {
		t.Errorf("the user's own: %q", got)
	}

	if n := strings.Count(out.String(), "belongs to another user of the PC"); n != 2 {
		t.Errorf("logged %d times:\n%s", n, out)
	}
}

var errDenied = errors.New("access denied")

// warning is w's next warning but those of writes refused as a check
// fails, e.g. with errDenied, see gtn.UncheckedText.
func warning(w *gtn.Writer) string {
	for {
		if got := w.Warning(); got != gtn.UncheckedText {
			return got
		}
	}
}

func TestFolder(t *testing.T) {
	t.Parallel()

	programData := t.TempDir()

	if got := gtn.Folder(programData); got != "" {
		t.Errorf("without the GTNXi: %q", got)
	}

	fpl := filepath.Join(programData, "TDS", "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	if got := gtn.Folder(programData); got != fpl {
		t.Errorf("got %q, want %q", got, fpl)
	}

	if got := gtn.Folder(""); got != "" {
		t.Errorf("no %%PROGRAMDATA%%: %q", got)
	}
}

// For a copy run as administrator, the GTN's folder is safe only without
// a link on its whole path, and with no folder below %PROGRAMDATA% that
// others may replace, which the error names; %PROGRAMDATA% and the
// folders above it may be.
func TestCheckFolder(t *testing.T) {
	t.Parallel()

	programData := filepath.Join(t.TempDir(), "ProgramData")
	tds := filepath.Join(programData, "TDS")
	fpl := filepath.Join(tds, "GTNXi", "FPL")

	among := func(paths ...string) func(string) (bool, error) {
		return func(p string) (bool, error) { return slices.Contains(paths, p), nil }
	}
	// changedBy are folders others may replace, by Authenticated Users.
	changedBy := func(paths ...string) func(string) ([]string, error) {
		return func(p string) ([]string, error) {
			if slices.Contains(paths, p) {
				return []string{"S-1-5-11 (NT AUTHORITY\\Authenticated Users)"}, nil
			}

			return nil, nil
		}
	}
	failing := func(string) (bool, error) { return false, errFailed }

	for _, tc := range []struct {
		name   string
		linked func(string) (bool, error)
		others func(string) ([]string, error)
		want   error
	}{
		{"safe", among(), changedBy(programData, filepath.Dir(programData)), nil},
		{"FPL linked", among(fpl), changedBy(), gtn.ErrLinked},
		{"above linked", among(filepath.Dir(programData)), changedBy(), gtn.ErrLinked},
		{"TDS changed by others", among(), changedBy(tds), gtn.ErrNotTrusted},
		{"FPL changed by others", among(), changedBy(fpl), gtn.ErrNotTrusted},
		{"links unknown", failing, changedBy(), errFailed},
		{
			"others unknown", among(),
			func(string) ([]string, error) { return nil, errFailed }, errFailed,
		},
		// Links only, as for a copy not run as administrator: from
		// %PROGRAMDATA%\TDS down, not %PROGRAMDATA% itself, e.g. moved.
		{"links only, TDS linked", among(tds), nil, gtn.ErrLinked},
		{"links only, ProgramData linked", among(programData, filepath.Dir(programData)), nil, nil},
	} {
		err := gtn.CheckFolder(programData, fpl, tc.linked, tc.others)

		switch {
		case tc.want == nil && err != nil:
			t.Errorf("%s: %v", tc.name, err)
		case tc.want != nil && !errors.Is(err, tc.want):
			t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
		case errors.Is(err, gtn.ErrNotTrusted) && !strings.Contains(err.Error(), "Authenticated"):
			t.Errorf("%s: who isn't named: %v", tc.name, err)
		}
	}
}

var errFailed = errors.New("failed")

// A write that fails, e.g. while the GTN holds the file, is tried again,
// and logged once; failing again as it is tried again, it is told once,
// see FailingText.
func TestWriterRetries(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := filepath.Join(dir, gtn.Name+".gfp")

		// A folder in its place: renaming the plan over it fails.
		err := os.Mkdir(path, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		l, out := testutil.Logger()

		w := gtn.New(dir, l)
		w.SetRoute(leipzigHolzdorf(t))

		if got := w.Warning(); got != "" {
			t.Errorf("told at the first failure: %q", got)
		}

		time.Sleep(12 * time.Second)
		synctest.Wait()

		if n := strings.Count(out.String(), "trying again"); n != 1 {
			t.Errorf("logged %d times:\n%s", n, out.String())
		}

		want := fmt.Sprintf(gtn.FailingText, "GTN flight plan")
		if got, failing := w.NextWarning(); got != want || !failing || !w.Failing() ||
			w.Warning() != "" {
			t.Errorf("warning %q, %v, want %q", got, failing, want)
		}

		time.Sleep(10 * time.Second)
		synctest.Wait()

		if got := w.Warning(); got != "" {
			t.Errorf("told again: %q", got)
		}

		err = os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		// The retry after 35 s.
		time.Sleep(14 * time.Second)
		synctest.Wait()

		b, err := os.ReadFile(path)
		if err != nil || !strings.HasPrefix(string(b), "FPN/RI:") || w.Failing() {
			t.Errorf("not written again: %q, %v, failing %v", b, err, w.Failing())
		}

		// Nothing pending any more: the bubble ends without a timer.
		time.Sleep(6 * time.Second)
	})
}

// A file of user waypoints not SkyDemonConnect's, left alone, ends a
// failure all the same, once the plan is written again: nothing is told
// as failing, and nothing is tried again.
func TestWriterForeignWaypointsSettle(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := filepath.Join(dir, gtn.Name+".gfp")
		own := "MYWPT,MY OWN POINT,51.5000000,12.2000000\r\n"

		err := os.WriteFile(filepath.Join(filepath.Dir(dir), gtn.WaypointsName),
			[]byte(own), 0o600)
		if err == nil {
			// A folder in its place: renaming the plan over it fails.
			err = os.Mkdir(path, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		l, out := testutil.Logger()

		w := gtn.New(dir, l)
		defer w.Close()

		w.SetRoute(leipzigHolzdorf(t))

		// Failing at the first retry too, after 5 s.
		time.Sleep(6 * time.Second)
		synctest.Wait()

		if _, failing := w.NextWarning(); !failing || !w.Failing() {
			t.Fatalf("not failing, log:\n%s", out)
		}

		err = os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		// The retry after 15 s.
		time.Sleep(10 * time.Second)
		synctest.Wait()

		b, err := os.ReadFile(path)
		if err != nil || !strings.HasPrefix(string(b), "FPN/RI:") {
			t.Fatalf("not written again: %q, %v", b, err)
		}

		got, failing := w.NextWarning()
		if !strings.Contains(got, gtn.WaypointsName+" isn't one SkyDemonConnect wrote") ||
			failing || w.Failing() || w.Warning() != "" || w.Ready() == "" {
			t.Errorf("warning %q, failing %v %v, ready %q", got, failing, w.Failing(), w.Ready())
		}

		// A failure later is logged anew, as a failure of its own.
		err = os.Remove(path)
		if err == nil {
			err = os.Mkdir(path, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		r := leipzigHolzdorf(t)
		r.Name = "Again"
		w.SetRoute(r)

		if n := strings.Count(out.String(), "trying again"); n != 2 {
			t.Errorf("failures logged %d times:\n%s", n, out)
		}

		if got := w.Warning(); got != "" {
			t.Errorf("told at the new failure's start: %q", got)
		}
	})
}

// A write that keeps failing, e.g. of a read-only plan, is tried less
// often, twice as late each time, up to every five minutes, as the log
// says: after 5 s, 15, 35, 75, 155, 315, 615 and 915.
func TestWriterBacksOff(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := filepath.Join(dir, gtn.Name+".gfp")

		err := os.Mkdir(path, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		l, out := testutil.Logger()
		start := time.Now()

		w := gtn.New(dir, l)
		defer w.Close()

		w.SetRoute(leipzigHolzdorf(t))

		if want := "trying again in 5s, then less often, up to every 5m0s"; !strings.Contains(
			out.String(), want) {
			t.Errorf("log %q, want %q", out.String(), want)
		}

		// Free from 200 s on: the try after 155 s is the one at 315, as
		// another plan failing meanwhile is told.
		time.Sleep(200*time.Second - time.Since(start))
		synctest.Wait()

		short := leipzigHolzdorf(t)
		short.Points = short.Points[:3]
		w.SetRoute(short)

		if want := "trying again in 1m55s, then less often"; !strings.Contains(out.String(), want) {
			t.Errorf("log %q, want %q", out.String(), want)
		}

		err = os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		for _, since := range []time.Duration{314 * time.Second, 316 * time.Second} {
			time.Sleep(since - time.Since(start))
			synctest.Wait()

			_, err := os.Stat(path)
			if written := err == nil; written != (since > 315*time.Second) {
				t.Errorf("after %v: written %v", since, written)
			}
		}

		// Once written, a failure starts over at 5 s.
		err = os.Remove(path)
		if err == nil {
			err = os.Mkdir(path, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		other := leipzigHolzdorf(t)
		other.Points = other.Points[:2]
		w.SetRoute(other)

		if n := strings.Count(out.String(), "trying again in 5s"); n != 2 {
			t.Errorf("not started over:\n%s", out.String())
		}
	})
}

// A failing plan that no longer matters, as the route is back to the plan
// written, is no longer tried, and a failure after is new: logged, and
// tried again after 5 s.
func TestWriterFailureEndsWithPlan(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		dir := fplDir(t)
		path := filepath.Join(dir, gtn.Name+".gfp")

		l, out := testutil.Logger()

		w := gtn.New(dir, l)
		defer w.Close()

		w.SetRoute(leipzigHolzdorf(t))

		// A folder in the plan's place: writing another plan fails.
		err := os.Rename(path, path+".before")
		if err == nil {
			err = os.Mkdir(path, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		short := leipzigHolzdorf(t)
		short.Points = short.Points[:3]
		w.SetRoute(short)

		time.Sleep(20 * time.Second) // retried after 5 s and 15
		synctest.Wait()

		// Restore the actual plan. The folder alone is no longer enough.
		err = os.Remove(path)
		if err == nil {
			err = os.Rename(path+".before", path)
		}

		if err != nil {
			t.Fatal(err)
		}

		w.SetRoute(leipzigHolzdorf(t))

		err = os.Remove(path)
		if err == nil {
			err = os.Mkdir(path, 0o700)
		}

		if err != nil {
			t.Fatal(err)
		}

		w.SetRoute(short)

		if n := strings.Count(out.String(), "trying again in 5s"); n != 2 {
			t.Errorf("not started over:\n%s", out.String())
		}
	})
}

// Closed, a writer writes nothing and stops retrying.
func TestWriterClose(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		l := testutil.Log(t)

		w := gtn.New(filepath.Join(t.TempDir(), "gone"), l)
		w.SetRoute(leipzigHolzdorf(t))
		w.Close()

		// The bubble would wait for a pending retry forever.
		time.Sleep(time.Minute)
		synctest.Wait()

		dir := fplDir(t)
		closed := gtn.New(dir, testutil.Log(t))
		closed.Close()
		closed.SetRoute(leipzigHolzdorf(t))

		_, err := os.Stat(filepath.Join(dir, gtn.Name+".gfp"))
		if !os.IsNotExist(err) {
			t.Errorf("written once closed: %v", err)
		}
	})
}

// At a start before the airports came, a plan of the same route with its
// codes is kept, not replaced by its positions.
func TestWriterKeepsCodes(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := filepath.Join(dir, gtn.Name+".gfp")

	err := os.WriteFile(path, []byte(exported), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	w := gtn.New(dir, testutil.Log(t))
	w.SetRoute(leipzigHolzdorf(t))

	if b, _ := os.ReadFile(path); string(b) != exported {
		t.Errorf("codes lost: %s", b)
	}

	// A short list, of some of its airports, keeps the codes too; the
	// whole one writes them again.
	w.SetAirports(simAirports()[:1])

	if b, _ := os.ReadFile(path); string(b) != exported {
		t.Errorf("codes lost to a short list: %s", b)
	}

	w.SetAirports(simAirports())

	if b, _ := os.ReadFile(path); string(b) != exported {
		t.Errorf("with the whole list %s", b)
	}

	// Another route is written, with the codes there are.
	other := leipzigHolzdorf(t)
	other.ID, other.Points = "other", other.Points[:2]
	w.SetRoute(other)

	if b, _ := os.ReadFile(path); string(b) != "FPN/RI:F:EDDP,N51254E012142:F:N51326E012116" {
		t.Errorf("other route %s", b)
	}
}

// manyAirports is a whole world's list as the sim gives it, holding only
// the route's first airport: EDDP.
func manyAirports() []position.Airport {
	many := make([]position.Airport, position.WholeWorld)
	for i := range many {
		many[i] = simAirports()[0]
	}

	return many
}

// A whole list replaces a plan with more codes, e.g. an airport that went
// with an add-on.
func TestWriterWholeListReplaces(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := filepath.Join(dir, gtn.Name+".gfp")

	err := os.WriteFile(path, []byte(exported), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()

	w := gtn.New(dir, l)
	w.SetRoute(leipzigHolzdorf(t))
	w.SetAirports(manyAirports())

	b, _ := os.ReadFile(path)
	if strings.Count(string(b), ",") != 1 || !strings.Contains(out.String(), "kept as") {
		t.Errorf("plan %s, log:\n%s", b, out.String())
	}
}

// A whole list replaces a plan kept for a short one, also when both give
// the same plan.
func TestWriterWholeListAfterKept(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	path := filepath.Join(dir, gtn.Name+".gfp")

	err := os.WriteFile(path, []byte(exported), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	w := gtn.New(dir, testutil.Log(t))
	w.SetRoute(leipzigHolzdorf(t))
	w.SetAirports(simAirports()[:1])

	if b, _ := os.ReadFile(path); string(b) != exported {
		t.Fatalf("not kept for a short list: %s", b)
	}

	w.SetAirports(manyAirports())

	if b, _ := os.ReadFile(path); strings.Count(string(b), ",") != 1 {
		t.Errorf("kept with the whole list: %s", b)
	}
}

// A link at the plan's name isn't read for codes, nor kept.
func TestWriterIgnoresLinkedPlan(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	elsewhere := filepath.Join(t.TempDir(), "plan.gfp")

	err := os.WriteFile(elsewhere, []byte(exported), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Symlink(elsewhere, filepath.Join(dir, gtn.Name+".gfp"))
	if err != nil {
		t.Skipf("no symlinks here: %v", err)
	}

	gtn.New(dir, testutil.Log(t)).SetRoute(leipzigHolzdorf(t))

	b, _ := os.ReadFile(filepath.Join(dir, gtn.Name+".gfp"))
	if strings.Contains(string(b), "EDDP") {
		t.Errorf("codes taken from a link: %s", b)
	}
}

// A checked Writer holds the folder as it writes: one that is a link,
// e.g. made so since the check looked, is refused, whatever the check
// says, and nothing is written where it leads.
func TestWriterCheckedHoldsFolder(t *testing.T) {
	t.Parallel()

	target := fplDir(t)
	link := filepath.Join(t.TempDir(), "FPL")

	err := os.Symlink(target, link)
	if err != nil {
		t.Skip("no links:", err)
	}

	l, out := testutil.Logger()

	w := gtn.NewChecked(link, func(string) error { return nil }, l)
	defer w.Close()

	w.SetRoute(leipzigHolzdorf(t))

	_, err = os.Stat(filepath.Join(target, gtn.Name+".gfp"))
	if err == nil || !strings.Contains(out.String(), "not written: the folder isn't safe: ") {
		t.Errorf("written through the link: %v; log:\n%s", err == nil, out.String())
	}

	// Told as a link, which it is.
	if got := w.Warning(); got != gtn.LinkedText {
		t.Errorf("warning %q", got)
	}

	// Unchecked, as elsewhere than on Windows, it writes there.
	plain := gtn.New(link, l)
	defer plain.Close()

	plain.SetRoute(leipzigHolzdorf(t))

	_, err = os.Stat(filepath.Join(target, gtn.Name+".gfp"))
	if err != nil {
		t.Errorf("not written unchecked: %v", err)
	}
}

// A plan with codes another user of the PC made isn't kept: it is
// written anew, as the user's own, also when the owner can't be told.
// The user's own is kept, as Windows always checks the owner.
func TestWriterKeepsOwnCodesOnly(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		owner func(string) (bool, error)
		kept  bool
	}{
		{"another user's", func(string) (bool, error) { return false, nil }, false},
		{"owner unknown", func(string) (bool, error) { return false, errDenied }, false},
		{"own", func(string) (bool, error) { return true, nil }, true},
	} {
		dir := fplDir(t)
		path := filepath.Join(dir, gtn.Name+".gfp")

		err := os.WriteFile(path, []byte(exported), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		l, out := testutil.Logger()

		w := gtn.New(dir, l)
		w.SetOwnerCheck(func(p string) (bool, error) {
			if p != path {
				t.Errorf("%s: owner of %s", tc.name, p)
			}

			return tc.owner(p)
		})
		w.SetRoute(leipzigHolzdorf(t))

		b, _ := os.ReadFile(path)
		if kept := string(b) == exported; kept != tc.kept ||
			strings.Contains(string(b), "EDDP") != tc.kept ||
			strings.Contains(out.String(), "kept as") != tc.kept {
			t.Errorf("%s: plan %s, log:\n%s", tc.name, b, out)
		}

		w.Close()
	}
}
