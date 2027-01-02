package main

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/feed"
	fill "github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/gtn"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

var errTestBrowser = errors.New("no browser")

// The tray's File on VATSIM is off with -no-route, and says why the form
// doesn't open: the routes not ready yet or never, no route saved, no
// browser that opens, just opened.
func TestVATSIMForm(t *testing.T) {
	t.Parallel()

	var opened []string

	v := testLink(testutil.Log(t))

	// The first open fails, the others work.
	v.open = func(u string) error {
		opened = append(opened, u)
		if len(opened) == 1 {
			return errTestBrowser
		}

		return nil
	}

	if v.forTray(vatsimTray(), true) != nil || v.forTray(vatsimTray(), false) == nil {
		t.Error("forTray")
	}

	f := vatsimTray()

	if got, isErr := v.fileNow(&f, 0, ""); got != formsReadyText || isErr {
		t.Errorf("not ready: %q", got)
	}

	dir := t.TempDir()
	serveForms(v, &routeserver.Config{Dir: dir, Log: log.New(&testutil.Buffer{}, "", 0)})

	if got, isErr := v.fileNow(
		&f,
		0,
		"",
	); got != "No flight plan for VATSIM: no route saved yet." ||
		!isErr {
		t.Errorf("no route: %q", got)
	}

	b, err := os.ReadFile("../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(dir, "Padova - TrevisoS.Angelo.flightplan"), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	v.airports.set([]position.Airport{{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478}})

	failed := "Couldn't open VATSIM's flight plan form in the browser."
	if got, isErr := v.fileNow(&f, 0, ""); got != failed || !isErr || len(opened) != 1 ||
		!strings.Contains(opened[0], "%0A-LIPU") {
		t.Errorf("no browser: %q, opened %q", got, opened)
	}

	// Opened, then just opened, by the EFB or here: the tray says so.
	if got, _ := v.fileNow(&f, 0, ""); got != "" || len(opened) != 2 {
		t.Errorf("opened: %q", got)
	}

	if got, isErr := v.fileNow(&f, 0, ""); got != f.justText() || isErr || len(opened) != 2 ||
		!strings.HasPrefix(got, "VATSIM's flight plan form was opened a moment ago") {
		t.Errorf("just opened: %q", got)
	}

	// Without SkyDemon's folder, the routes never come.
	none := testLink(testutil.Log(t))
	none.servesOff()

	got, isErr := none.fileNow(&f, 0, "")
	if got != "No flight plan for VATSIM: SkyDemon's Routes folder not found." || !isErr {
		t.Errorf("no routes: %q", got)
	}
}

// The tray's Plan in SimBrief opens SimBrief's dispatch page for the same
// route, also without a registration, and says why not as File on VATSIM
// does, with its own few seconds: VATSIM's form opens meanwhile.
func TestSimBriefForm(t *testing.T) {
	t.Parallel()

	var opened []string

	v := testLink(testutil.Log(t))
	v.open = func(u string) error {
		opened = append(opened, u)
		if len(opened) == 1 {
			return errTestBrowser
		}

		return nil
	}

	f, file := simbriefTray(), vatsimTray()

	if v.forTray(f, true) != nil || v.forTray(f, false) == nil {
		t.Error("forTray")
	}

	dir := t.TempDir()
	serveForms(v, &routeserver.Config{Dir: dir, Log: log.New(&testutil.Buffer{}, "", 0)})

	if got, isErr := v.fileNow(
		&f,
		0, "",
	); got != "No plan for SimBrief: no route saved yet." ||
		!isErr {
		t.Errorf("no route: %q", got)
	}

	b, err := os.ReadFile("../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	// Without a registration: no VATSIM form, but SimBrief's page.
	b = []byte(strings.ReplaceAll(string(b), `Registration="D-EXXX"`, `Registration=""`))

	err = os.WriteFile(filepath.Join(dir, "Padova - TrevisoS.Angelo.flightplan"), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	v.airports.set([]position.Airport{{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478}})

	got, isErr := v.fileNow(&f, 0, "")
	if got != "Couldn't open SimBrief's dispatch page in the browser." || !isErr ||
		len(opened) != 1 || !strings.HasPrefix(opened[0], fill.SimBriefURL+"?orig=LIPU&") {
		t.Errorf("no browser: %q, opened %q", got, opened)
	}

	if got, _ := v.fileNow(&f, 0, ""); got != "" || len(opened) != 2 {
		t.Errorf("opened: %q", got)
	}

	if got, isErr := v.fileNow(
		&f,
		0,
		"",
	); got != "SimBrief's dispatch page was opened a moment ago,"+
		" from the EFB or here. If it didn't come up, try again in a few seconds." ||
		isErr {
		t.Errorf("just opened: %q", got)
	}

	if got, isErr := v.fileNow(
		&file,
		0,
		"",
	); !strings.HasPrefix(got, "No flight plan for VATSIM: ") ||
		!strings.Contains(got, "registration") || !isErr ||
		len(opened) != 2 {
		t.Errorf("VATSIM without a registration: %q", got)
	}

	none := testLink(testutil.Log(t))
	none.servesOff()

	got, isErr = none.fileNow(&f, 0, "")
	if got != "No plan for SimBrief: SkyDemon's Routes folder not found." || !isErr {
		t.Errorf("no routes: %q", got)
	}
}

// The tray's Open in Navigraph Charts opens that with the same route, and says
// why not as File on VATSIM does.
func TestChartsForm(t *testing.T) {
	t.Parallel()

	var opened []string

	v := testLink(testutil.Log(t))
	v.open = func(u string) error {
		opened = append(opened, u)

		return nil
	}

	f := chartsTray()
	dir := t.TempDir()
	serveForms(v, &routeserver.Config{Dir: dir, Log: testutil.Log(t)})

	got, isErr := v.fileNow(&f, 0, "")
	if got != "No route for Navigraph Charts: no route saved yet." || !isErr {
		t.Errorf("no route: %q", got)
	}

	testutil.CopyFile(t, "../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan",
		filepath.Join(dir, "Padova - TrevisoS.Angelo.flightplan"), time.Now())
	v.airports.set([]position.Airport{{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478}})

	got, _ = v.fileNow(&f, 0, "")
	if got != "" || len(opened) != 1 ||
		!strings.HasPrefix(opened[0], "https://charts.navigraph.com/flights/import?route=LIPU%20") {
		t.Errorf("%q, opened %q", got, opened)
	}
}

// A whole list of the sim's airports is kept for the next start, without
// the sim; a short one isn't, nor is a file that isn't one read.
func TestVATSIMAirportsKept(t *testing.T) {
	t.Parallel()

	cache := filepath.Join(t.TempDir(), "SkyDemonConnect", airportsName)
	whole := make([]position.Airport, position.WholeWorld)

	for i := range whole {
		whole[i] = position.Airport{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}
	}

	var out testutil.Buffer

	v := keepingLink(cache, log.New(&out, "", 0))
	v.airports.set(whole[:10])

	_, err := os.Stat(cache)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("short list kept: %v", err)
	}

	v.airports.set(whole)

	// The airports known now don't wait for the kept ones, which are read
	// in the background, for the next time.
	known := keepingLink(cache, log.New(&out, "", 0))
	if a := known.airports.known(); a != nil {
		t.Errorf("known before the read: %d airports", len(a))
	}

	if !testutil.WaitFor(func() bool {
		return len(known.airports.known()) == position.WholeWorld
	}) {
		t.Errorf("kept airports not read in the background, log:\n%s", out.String())
	}

	next := keepingLink(cache, log.New(&out, "", 0))
	if a := next.airports.current(); len(a) != position.WholeWorld || a[0] != whole[0] {
		t.Errorf("read %d airports, log:\n%s", len(a), out.String())
	}

	// A short list of the sim's, as in its main menu, doesn't replace the
	// kept one, neither before nor after it was read; a whole one does.
	next.airports.set(whole[:1])

	if a := next.airports.current(); len(a) != position.WholeWorld {
		t.Errorf("%d airports after a short list", len(a))
	}

	menu := keepingLink(cache, log.New(&out, "", 0))
	menu.airports.set(whole[:1])

	if a := menu.airports.current(); len(a) != position.WholeWorld {
		t.Errorf("%d airports, the short list first", len(a))
	}

	other := make([]position.Airport, position.WholeWorld)
	for i := range other {
		other[i] = position.Airport{Ident: "LKKV", Lat: 50.2030, Lon: 12.9150}
	}

	next.airports.set(other)

	if a := next.airports.current(); len(a) != position.WholeWorld || a[0] != other[0] {
		t.Errorf("the sim's whole list didn't win: %v", a[0])
	}

	err = os.WriteFile(cache, []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	broken := keepingLink(cache, log.New(&out, "", 0))
	if a := broken.airports.current(); a != nil ||
		!strings.Contains(out.String(), "airports for the forms") {
		t.Errorf("read %v, log:\n%s", a, out.String())
	}

	// Without a file, nothing, quietly.
	gone := keepingLink(filepath.Join(t.TempDir(), airportsName), log.New(&out, "", 0))
	if a := gone.airports.current(); a != nil {
		t.Errorf("read %v", a)
	}
}

// A kept file that can't be read, e.g. held by a virus scanner, is read
// again after cacheRetry, not at each call, and cacheTries times at most.
func TestAirportsKeptRetry(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		cache := filepath.Join(t.TempDir(), airportsName)
		whole := make([]position.Airport, position.WholeWorld)

		for i := range whole {
			whole[i] = position.Airport{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}
		}

		err := os.WriteFile(cache, []byte("not gzip"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var out testutil.Buffer

		v := keepingLink(cache, log.New(&out, "", 0))
		failed := func() int { return strings.Count(out.String(), "airports for the forms:") }

		if a := v.airports.current(); a != nil || failed() != 1 {
			t.Fatalf("broken: %d airports, log:\n%s", len(a), out.String())
		}

		// Read again only after cacheRetry.
		v.airports.known()
		synctest.Wait()

		if a := v.airports.current(); a != nil || failed() != 1 {
			t.Errorf("at once: %d airports, failed %d", len(a), failed())
		}

		err = writeAirports(cache, whole)
		if err != nil {
			t.Fatal(err)
		}

		time.Sleep(cacheRetry)

		if a := v.airports.current(); len(a) != position.WholeWorld {
			t.Errorf("readable again: %d airports, log:\n%s", len(a), out.String())
		}

		// One that stays broken: cacheTries reads.
		err = os.WriteFile(cache, []byte("not gzip"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var again testutil.Buffer

		broken := keepingLink(cache, log.New(&again, "", 0))
		for range cacheTries + 2 {
			broken.airports.current()
			time.Sleep(cacheRetry)
		}

		// The last says it was.
		last := "; not read again after 3 tries: the forms get MSFS's airports once it " +
			"sends them\n"
		if n := strings.Count(again.String(), "airports for the forms:"); n != cacheTries ||
			strings.Count(again.String(), "not read again") != 1 ||
			!strings.HasSuffix(again.String(), last) {
			t.Errorf("read %d times, log:\n%s", n, again.String())
		}
	})
}

// Closed, as the app stops, the link reads the airports kept in the
// background no more.
func TestAirportsKeptClosed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		cache := filepath.Join(t.TempDir(), airportsName)

		err := writeAirports(cache, []position.Airport{{Ident: "EDDP", Lat: 51.4, Lon: 12.2}})
		if err != nil {
			t.Fatal(err)
		}

		v := keepingLink(cache, testutil.Log(t))
		v.close()
		v.airports.known()
		synctest.Wait()

		if a := v.airports.known(); a != nil {
			t.Errorf("read after the close: %v", a)
		}
	})
}

// Closing waits for a read of the airports kept that runs already: none
// is left running once the app stopped.
func TestAirportsCloseWaits(t *testing.T) {
	t.Parallel()

	cache := filepath.Join(t.TempDir(), airportsName)

	err := writeAirports(cache, []position.Airport{{Ident: "EDDP", Lat: 51.4, Lon: 12.2}})
	if err != nil {
		t.Fatal(err)
	}

	v := keepingLink(cache, testutil.Log(t))

	// The read waits for loading, let go of a while after close starts.
	v.airports.loading.Lock()
	v.airports.known()

	released := make(chan struct{})

	go func() {
		time.Sleep(20 * time.Millisecond)
		close(released)
		v.airports.loading.Unlock()
	}()

	v.close()

	select {
	case <-released:
	default:
		t.Fatal("closed while the read ran")
	}

	if a := v.airports.current(); len(a) != 1 {
		t.Errorf("not read: %v", a)
	}
}

// Closing waits for a form being opened from the tray, and opens none
// after: nothing runs once the app stopped.
func TestVATSIMFormClose(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		v := testLink(testutil.Log(t))
		told := make(chan string, 2)
		report := func(text string, _ bool) { told <- text }

		f := vatsimTray()

		v.forTray(f, false)(0, "", report)
		v.close()

		if len(told) != 1 || <-told != formsReadyText {
			t.Error("closed before the form was done")
		}

		v.forTray(f, false)(0, "", report)
		synctest.Wait()

		if len(told) != 0 {
			t.Errorf("filed once closed: %q", <-told)
		}
	})
}

// The tray's item opens the form in the background and hands what to
// tell to the tray's report.
func TestFormForTray(t *testing.T) {
	t.Parallel()

	v := testLink(testutil.Log(t))
	told := make(chan string, 1)

	v.forTray(simbriefTray(), false)(0, "", func(text string, _ bool) { told <- text })

	if got := <-told; got != formsReadyText {
		t.Errorf("told %q", got)
	}

	v.close()
}

var errTestNoAerodrome = errors.New("the route starts at no aerodrome")

// What the tray tells as the route server opens the form, or why not:
// nothing once opened, that it is being opened or was a moment ago, no
// browser, or why the route makes no plan, which the log has too.
func TestFileNowTexts(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	v := testLink(l)
	serveForms(v, &routeserver.Config{Dir: t.TempDir(), Log: testutil.Log(t)})

	f := vatsimTray()

	for _, tc := range []struct {
		err   error
		want  string
		isErr bool
	}{
		{nil, "", false},
		{formopen.ErrBeingOpened, "VATSIM's flight plan form is being opened in the browser.", false},
		{formopen.ErrJustOpened, f.justText(), false},
		{formopen.ErrNotOpened, f.failedText(), true},
		{errTestNoAerodrome, "No flight plan for VATSIM: the route starts at no aerodrome.", true},
	} {
		f.open = func(*routeserver.Server, string, int, string) error { return tc.err }

		if got, isErr := v.fileNow(&f, 0, ""); got != tc.want || isErr != tc.isErr {
			t.Errorf("%v: %q, %v; want %q, %v", tc.err, got, isErr, tc.want, tc.isErr)
		}
	}

	if want := "route: No flight plan for VATSIM: the route starts at no aerodrome\n"; out.String() != want {
		t.Errorf("logged %q, want %q", out.String(), want)
	}

	// Without SkyDemon's folder, the routes never come.
	none := testLink(l)
	none.servesOff()
	_, _ = none.fileNow(&f, 0, "")

	if !strings.HasSuffix(out.String(),
		"route: No flight plan for VATSIM: SkyDemon's Routes folder not found\n") {
		t.Errorf("logged %q", out.String())
	}
}

// serveForms hands v a route server of cfg, which opens the forms
// through v.
func serveForms(v *serverLink, cfg *routeserver.Config) {
	v.configure(cfg)
	v.setServer(routeserver.New(cfg))
}

// The tray's status lines name the route handed out, once the route
// server runs, cut to fit the menu, and the GTN's files once they hold
// it.
func TestRouteStatus(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	v := testLink(l)
	fpl := filepath.Join(t.TempDir(), "GTNXi", "FPL")

	err := os.MkdirAll(fpl, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	w := gtn.NewChecked(fpl, nil, l)
	defer w.Close()

	problems := new(routeProblems)

	status := routeStatus(v, w, problems)
	if got := status(); len(got) != 0 {
		t.Errorf("before the server: %q", got)
	}

	routes := t.TempDir()
	long := strings.Repeat("Long name ", 8)
	testutil.CopyFile(t, "../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan",
		filepath.Join(routes, long+".flightplan"), time.Now().Add(-time.Minute))
	serveForms(v, &routeserver.Config{Dir: routes, Log: l})

	// The GTN's files don't hold a route yet. The route shows once looked
	// up, which the menu doesn't wait for.
	var got []string

	testutil.WaitFor(func() bool {
		got = status()

		return len(got) > 0
	})

	// Not served yet, as before Serve listens.
	if len(got) != 1 || len(got[0]) > tray.MaxMenuLine ||
		!strings.HasPrefix(got[0], "Route not served: Long") || !strings.HasSuffix(got[0], "…") {
		t.Errorf("saved: %q", got)
	}

	w.SetFileRoute(&route.Route{
		Name: "Test", Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}},
	}, true, nil)

	if got := status(); len(got) != 2 || got[1] != "GTN: SKYDEMON + 2 user waypoints ready" {
		t.Errorf("GTN: %q", got)
	}

	// The problems that last come last, as long as they last.
	problems.set(problemPort)
	problems.set(problemToken)

	want := "Routes not served: " + routeserver.Addr + " in use"
	if got := status(); len(got) != 3 || got[2] != want {
		t.Errorf("port taken: %q", got)
	}

	problems.portFree()

	if got := status(); len(got) != 2 {
		t.Errorf("port free again: %q", got)
	}
}

// The tray's forms of a file of several: its routes, by the sim's
// airports, the one handed out told; one picked opens that route's form,
// one the file hasn't says why; Route for the avionics hands one out, and
// says why not alike. None before the route server runs.
func TestFormRoutesForTray(t *testing.T) {
	t.Parallel()

	var opened []string

	v := testLink(testutil.Log(t))
	v.open = func(u string) error {
		opened = append(opened, u)

		return nil
	}

	if got, _ := v.formRoutes(); len(got) != 0 {
		t.Errorf("before the server: %+v", got)
	}

	dir := t.TempDir()
	testutil.CopyFile(t, "../../internal/flightplan/testdata/Kamenz - Rothenburg.flightplan",
		filepath.Join(dir, "Kamenz - Rothenburg.flightplan"), time.Now().Add(-time.Minute))
	v.airports.set([]position.Airport{
		{Ident: "EDXK", Lat: 51 + 17.0/60 + 48.0/3600, Lon: 14 + 7.0/60 + 42.0/3600},
		{Ident: "EDXB", Lat: 51 + 11.0/60 + 36.0/3600, Lon: 14 + 31.0/60 + 12.0/3600},
	})
	serveForms(v, &routeserver.Config{Dir: dir, Log: log.New(&testutil.Buffer{}, "", 0)})

	// The tray's item of route 2 opens it in the background, telling
	// nothing; it is done once the work is closed.
	var told []string

	f := simbriefTray()
	v.forTray(f, false)(2, "", func(text string, _ bool) { told = append(told, text) })
	v.work.Close()

	if len(told) != 0 || len(opened) != 1 || !strings.Contains(opened[0], "orig=EDXB") {
		t.Errorf("route 2: told %q, opened %q", told, opened)
	}

	want := []tray.FormRoute{
		{Number: 1, Name: "EDXK-EDXB", Now: true}, {Number: 2}, {Number: 3},
	}
	got, revision := v.formRoutes()

	if revision == "" || !slices.Equal(got, want) {
		t.Errorf("routes %+v, want %+v", got, want)
	}

	// Another route opens at once, here as from the tray's work.
	if got, isErr := v.fileNow(&f, 1, revision); got != "" || isErr || len(opened) != 2 ||
		!strings.Contains(opened[1], "orig=EDXK") {
		t.Errorf("route 1: %q, opened %q", got, opened)
	}

	if got, isErr := v.fileNow(
		&f,
		5,
		revision,
	); got != "No plan for SimBrief: route 5: not in the file "+
		"saved last, of 3 routes." ||
		!isErr {
		t.Errorf("route 5: %q", got)
	}

	avionics := avionicsTray()
	if got, isErr := v.fileNow(&avionics, 2, revision); got != "" || isErr || len(opened) != 2 {
		t.Errorf("route 2 to the avionics: %q, opened %q", got, opened)
	}

	if got, _ := v.formRoutes(); got[0].Now || !got[1].Now {
		t.Errorf("handed out: %+v", got)
	}

	// The menu stays open while a new save replaces its routes.
	testutil.CopyFile(t, "../../internal/flightplan/testdata/Kamenz - Rothenburg.flightplan",
		filepath.Join(dir, "New.flightplan"), time.Now())

	if text, isErr := v.fileNow(&f, 2, revision); !isErr || len(opened) != 2 ||
		text != "No plan for SimBrief: the route file changed, pick the route again." {
		t.Errorf("stale menu: %q, opened %q", text, opened)
	}

	if text, isErr := v.fileNow(&avionics, 2, revision); !isErr ||
		text != "Route not handed out: the route file changed, pick the route again." {
		t.Errorf("stale menu, to the avionics: %q", text)
	}
}

// testLink is a link to the route server that logs to l, whose airports
// aren't kept.
func testLink(l *log.Logger) *serverLink { return keepingLink("", l) }

// keepingLink is testLink with the airports kept in cache.
func keepingLink(cache string, l *log.Logger) *serverLink {
	return newServerLink(newAirportStore(cache, l), "", l)
}

// The GTN's warning that a write keeps failing goes stale once a write
// works; its others don't; none is told without the GTN.
func TestGTNWarning(t *testing.T) {
	t.Parallel()

	if gtnWarning(nil)() != nil {
		t.Error("told without the GTN")
	}

	synctest.Test(t, func(t *testing.T) {
		fpl := filepath.Join(t.TempDir(), "FPL")
		path := filepath.Join(fpl, gtn.Name+".gfp")

		// A folder in the plan's place: its write fails.
		err := os.MkdirAll(path, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		w := gtn.NewChecked(fpl, nil, testutil.Log(t))
		defer w.Close()

		w.SetFileRoute(&route.Route{
			Name: "Test", Points: []route.Point{{Lat: 51, Lon: 12}, {Lat: 52, Lon: 13}},
		}, true, nil)

		time.Sleep(6 * time.Second)
		synctest.Wait()

		n := gtnWarning(w)()
		if n == nil || !n.Warning || n.Stale == nil || n.Stale() {
			t.Fatalf("failing: %+v", n)
		}

		err = os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		time.Sleep(10 * time.Second)
		synctest.Wait()

		if !n.Stale() || gtnWarning(w)() != nil {
			t.Error("not stale once written")
		}
	})
}

// The route server tells the sim's flight by the link's simFlight, none
// without.
func TestSimFlightConfigured(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	links := testLinks(t, nil)

	if commonConfig(links, l).SimFlight != nil {
		t.Fatal("a sim's flight without one")
	}

	links.server.simFlight = func() int { return 2 }

	if got := commonConfig(links, l).SimFlight; got == nil || got() != 2 {
		t.Error("the sim's flight not told")
	}
}

// The route server takes the sim's METARs by the link's weather, none
// without.
func TestWeatherConfigured(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	links := testLinks(t, nil)

	if commonConfig(links, l).Weather != nil {
		t.Fatal("weather without one")
	}

	f := feed.New(feed.Outputs{}, l)
	links.server.weather = f

	if commonConfig(links, l).Weather != f {
		t.Error("the weather not handed on")
	}
}

// pounds is c's SimBriefPounds as text.
func pounds(c *routeserver.Config) string {
	switch pounds, known := c.SimBriefPounds(); {
	case !known:
		return "not known"
	case pounds:
		return "lb"
	default:
		return "kg"
	}
}

// SimBriefPounds is the units of the plan the import fetched last, after
// a fetch that failed, or a plan whose units can't be read, those before;
// not known before one, nor once the SimBrief user set up is another than
// the plan's, or none.
func TestSimBriefUnitsConfigured(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	link := newServerLink(newAirportStore("", l), dir, l)
	link.setup = offSetup{}
	user := filepath.Join(dir, simbriefimport.UserFile)
	testutil.WriteFile(t, user, "123456\r\n")

	pilot, err := simbrief.ParseUser("123456")
	if err != nil {
		t.Fatal(err)
	}

	var cfg routeserver.Config

	link.configure(&cfg)

	// A fetch that failed counts for none, whatever it returned.
	plans := []*simbrief.Plan{{UnitsUnread: true}, {Pounds: true}, {}, {UnitsUnread: true}, {}}
	errs := []error{nil, nil, simbrief.ErrNoPlan, nil, nil}
	latest := latestHandedTo(func(context.Context, simbrief.User) (*simbrief.Plan, error) {
		p, err := plans[0], errs[0]
		plans, errs = plans[1:], errs[1:]

		return p, err
	}, link.fetched)

	if got := pounds(&cfg); got != "not known" {
		t.Fatalf("at first: %s", got)
	}

	for i, want := range []string{"not known", "lb", "lb", "lb", "kg"} {
		_, _ = latest(t.Context(), pilot)

		if got := pounds(&cfg); got != want {
			t.Errorf("fetch %d: %s, want %s", i, got, want)
		}
	}

	link.fetched(&simbrief.Plan{Pounds: true}, pilot)

	if got := pounds(&cfg); got != "lb" {
		t.Errorf("pounds again: %s", got)
	}

	testutil.WriteFile(t, user, "someone\r\n")

	if got := pounds(&cfg); got != "not known" {
		t.Errorf("another user: %s", got)
	}

	err = os.Remove(user)
	if err != nil {
		t.Fatal(err)
	}

	if got := pounds(&cfg); got != "not known" {
		t.Errorf("no user: %s", got)
	}
}

// The units of the plan fetched last hold after a restart, before a plan
// is fetched, so that Plan in SimBrief doesn't switch a pilot who plans
// in pounds to kg; not for another SimBrief user.
func TestSimBriefUnitsAfterRestart(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	user := filepath.Join(dir, simbriefimport.UserFile)
	testutil.WriteFile(t, user, "123456\r\n")

	pilot, err := simbrief.ParseUser("123456")
	if err != nil {
		t.Fatal(err)
	}

	before := newServerLink(newAirportStore("", l), dir, l)
	before.fetched(&simbrief.Plan{Pounds: true}, pilot)

	link := newServerLink(newAirportStore("", l), dir, l)
	link.setup = offSetup{}

	var cfg routeserver.Config

	link.configure(&cfg)

	if got := pounds(&cfg); got != "lb" {
		t.Errorf("restarted: %s", got)
	}

	testutil.WriteFile(t, user, "someone\r\n")

	if got := pounds(&cfg); got != "not known" {
		t.Errorf("another user: %s", got)
	}
}

// Plan in SimBrief's airframe is the one of the plan fetched last for the
// route's registration, of the SimBrief user set up in the link's
// folder, kept there for the next start: none without a user set up,
// for another user, or of a fetch that failed.
func TestSimBriefAirframeConfigured(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	link := newServerLink(newAirportStore("", l), dir, l)
	// Nothing of the cockpit set-up in the app's folder.
	link.setup = offSetup{}

	var cfg routeserver.Config

	link.configure(&cfg)

	pilot, err := simbrief.ParseUser("123456")
	if err != nil {
		t.Fatal(err)
	}

	plans := []*simbrief.Plan{
		{
			Registration: "DEXXX", AircraftType: "C82T", AirframeID: "123456_1582090020",
			AirframeType: "C182",
		},
		{Registration: "DEXXX", AirframeType: "DA40", AirframeID: "123456_1"},
	}
	errs := []error{nil, simbrief.ErrNoPlan}
	latest := latestHandedTo(func(context.Context, simbrief.User) (*simbrief.Plan, error) {
		p, err := plans[0], errs[0]
		plans, errs = plans[1:], errs[1:]

		return p, err
	}, link.fetched)

	_, _ = latest(t.Context(), pilot)

	if got := cfg.SimBriefAirframes("D-EXXX"); got != nil {
		t.Errorf("no user set up: %+v", got)
	}

	testutil.WriteFile(t, filepath.Join(dir, simbriefimport.UserFile), "123456\r\n")

	want := []fill.SimBriefAirframe{{ID: "123456_1582090020", Type: "C182", ICAO: "C82T"}}
	if got := cfg.SimBriefAirframes("D-EXXX"); !slices.Equal(got, want) {
		t.Errorf("%+v, want %+v", got, want)
	}

	_, _ = latest(t.Context(), pilot)

	restarted := newServerLink(newAirportStore("", l), dir, l)
	if got := restarted.simbriefAirframes("d-exxx"); !slices.Equal(got, want) {
		t.Errorf("after a restart, a fetch failed: %+v, want %+v", got, want)
	}

	testutil.WriteFile(t, filepath.Join(dir, simbriefimport.UserFile), "someone\r\n")

	if got := cfg.SimBriefAirframes("D-EXXX"); got != nil {
		t.Errorf("another user: %+v", got)
	}
}
