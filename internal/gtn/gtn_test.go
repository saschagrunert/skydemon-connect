package gtn_test

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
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

	gtn.New(filepath.Join(t.TempDir(), "gone"), l).SetRoute(leipzigHolzdorf(t))

	if !strings.Contains(out.String(), "route: GTN flight plan: GTN folder") {
		t.Errorf("log:\n%s", out.String())
	}
}

// A checked Writer asks before each write, and writes nothing while the
// folder isn't safe, which is logged as a failed write.
func TestWriterChecked(t *testing.T) {
	t.Parallel()

	dir := fplDir(t)
	l, out := testutil.Logger()
	checks := 0

	w := gtn.NewChecked(dir, func(d string) error {
		checks++

		return fmt.Errorf("%s %w", d, gtn.ErrLinked)
	}, l)
	defer w.Close()

	w.SetRoute(leipzigHolzdorf(t))

	_, err := os.Stat(filepath.Join(dir, gtn.Name+".gfp"))
	if err == nil || checks != 1 ||
		!strings.Contains(out.String(), "not written as administrator: "+dir+" is a link") {
		t.Errorf("written: %v, checked %d times; log:\n%s", err == nil, checks, out.String())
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

	if got := w.Warning(); got != "" {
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

	got := w.Warning()
	if !strings.Contains(got, path+" belongs to another user") || w.Warning() != "" {
		t.Errorf("warning %q", got)
	}

	r.Name = "Once more"
	w.SetRoute(r)

	if got := w.Warning(); got != "" {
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

	if got := w.Warning(); got == "" {
		t.Error("not told again after a write")
	}

	own, refuse = true, false

	other()

	refuse = true

	other()

	if got := w.Warning(); got != "" {
		t.Errorf("the user's own: %q", got)
	}

	if n := strings.Count(out.String(), "belongs to another user of the PC"); n != 2 {
		t.Errorf("logged %d times:\n%s", n, out)
	}
}

var errDenied = errors.New("access denied")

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
// a link on its whole path, and with each folder below %PROGRAMDATA%
// trusted; %PROGRAMDATA% and the folders above it needn't be.
func TestCheckFolder(t *testing.T) {
	t.Parallel()

	programData := filepath.Join(t.TempDir(), "ProgramData")
	tds := filepath.Join(programData, "TDS")
	fpl := filepath.Join(tds, "GTNXi", "FPL")

	among := func(paths ...string) func(string) (bool, error) {
		return func(p string) (bool, error) { return slices.Contains(paths, p), nil }
	}
	outside := func(paths ...string) func(string) (bool, error) {
		return func(p string) (bool, error) { return !slices.Contains(paths, p), nil }
	}
	failing := func(string) (bool, error) { return false, errFailed }

	for _, tc := range []struct {
		name            string
		linked, trusted func(string) (bool, error)
		want            error
	}{
		{"safe", among(), outside(programData, filepath.Dir(programData)), nil},
		{"FPL linked", among(fpl), among(fpl, filepath.Dir(fpl), tds), gtn.ErrLinked},
		{"above linked", among(filepath.Dir(programData)), outside(), gtn.ErrLinked},
		{"TDS untrusted", among(), outside(tds), gtn.ErrNotTrusted},
		{"FPL untrusted", among(), outside(fpl), gtn.ErrNotTrusted},
		{"links unknown", failing, outside(), errFailed},
		{"owner unknown", among(), failing, errFailed},
	} {
		err := gtn.CheckFolder(programData, fpl, tc.linked, tc.trusted)

		switch {
		case tc.want == nil && err != nil:
			t.Errorf("%s: %v", tc.name, err)
		case tc.want != nil && !errors.Is(err, tc.want):
			t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
		}
	}
}

var errFailed = errors.New("failed")

// A write that fails, e.g. while the GTN holds the file, is tried again,
// and logged once.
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

		time.Sleep(12 * time.Second)
		synctest.Wait()

		if n := strings.Count(out.String(), "trying again"); n != 1 {
			t.Errorf("logged %d times:\n%s", n, out.String())
		}

		err = os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		time.Sleep(6 * time.Second)
		synctest.Wait()

		b, err := os.ReadFile(path)
		if err != nil || !strings.HasPrefix(string(b), "FPN/RI:") {
			t.Errorf("not written again: %q, %v", b, err)
		}

		// Nothing pending any more: the bubble ends without a timer.
		time.Sleep(6 * time.Second)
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
		err := os.Remove(path)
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

		w.SetRoute(leipzigHolzdorf(t))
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
