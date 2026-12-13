package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

var errTestDocuments = errors.New("no Documents folder")

// The tray's Save route for MSFS is off with -no-route, says why there is
// no plan, saves the newest route's into the folder, made if needed, as
// the route's name, the same plan again into the same file, and says
// where, with, until the sim's whole list of airports came, that the
// aerodromes it lacks are user waypoints; or why it couldn't.
func TestSaveMSFSPlan(t *testing.T) {
	t.Parallel()

	l, logs := testutil.Logger()
	v := testLink(l)
	plans := filepath.Join(t.TempDir(), "SkyDemonConnect", "Flight plans")
	dir := func() (string, error) { return plans, nil }

	if v.planForTray(dir, true) != nil || v.planForTray(dir, false) == nil {
		t.Error("planForTray")
	}

	if got, _, isErr := v.saveMSFSPlan(dir); got != formsReadyText || isErr {
		t.Errorf("not ready: %q", got)
	}

	routes := t.TempDir()
	serveForms(v, &routeserver.Config{Dir: routes, Log: l})

	if got, _, isErr := v.saveMSFSPlan(dir); got != "No flight plan for MSFS: "+
		"no route saved yet." || !isErr {
		t.Errorf("no route: %q", got)
	}

	b, err := os.ReadFile("../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(routes, "Padova - TrevisoS.Angelo.flightplan"), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	v.airports.set([]position.Airport{{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478}})

	want := "Saved Padova - TrevisoS.Angelo.pln in " + plans + ": load it in MSFS's World Map."
	noAirports := " Its aerodromes are user waypoints until MSFS gives its airports: " +
		"start a flight in MSFS once, then click Save route for MSFS again."

	if got, _, isErr := v.saveMSFSPlan(dir); got != want+noAirports || isErr {
		t.Errorf("saved without the airports: %q", got)
	}

	// The whole world's airports, which lack Treviso's too.
	world := []position.Airport{{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478}}
	for len(world) < position.WholeWorld {
		world = append(world, position.Airport{Ident: "FAR", Lat: -80, Lon: 0})
	}

	v.airports.set(world)

	if got, folder, isErr := v.saveMSFSPlan(dir); got != want || folder != plans || isErr {
		t.Errorf("saved: %q in %q", got, folder)
	}

	files, err := os.ReadDir(plans)
	if err != nil || len(files) != 1 {
		t.Fatalf("%v, %v", files, err)
	}

	plan, err := os.ReadFile(filepath.Join(plans, "Padova - TrevisoS.Angelo.pln"))
	if err != nil || !strings.Contains(string(plan), "<DepartureID>LIPU</DepartureID>") ||
		!strings.Contains(string(plan), "<DestinationID>AD01</DestinationID>") {
		t.Errorf("plan %s, %v", plan, err)
	}

	logged := `route: "Padova - TrevisoS.Angelo" for MSFS as ` + plans +
		string(filepath.Separator) + "Padova - TrevisoS.Angelo.pln, " +
		"airports LIPU, user waypoints AD01\n"
	if !strings.Contains(logs.String(), logged) {
		t.Errorf("log:\n%s", logs)
	}

	// A route's name too long for a plan's file with its copies' numbers
	// is cut.
	long := "Padova " + strings.Repeat("x", 228)
	path := filepath.Join(routes, long+".flightplan")

	err = os.WriteFile(path, b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	later := time.Now().Add(time.Hour)

	err = os.Chtimes(path, later, later)
	if err != nil {
		t.Fatal(err)
	}

	if got, _, isErr := v.saveMSFSPlan(dir); got != "Saved "+long[:231]+".pln in "+plans+
		": load it in MSFS's World Map." || isErr {
		t.Errorf("long name: %q", got)
	}

	noDocuments := func() (string, error) { return "", errTestDocuments }

	got, _, isErr := v.saveMSFSPlan(noDocuments)
	if got != "Couldn't save the flight plan for MSFS: no Documents folder." || !isErr {
		t.Errorf("no folder: %q", got)
	}

	// Without SkyDemon's folder, the routes never come.
	none := testLink(l)
	none.servesOff("")

	if got, _, isErr := none.saveMSFSPlan(dir); got != "No flight plan for MSFS: "+
		"SkyDemon's Routes folder not found." || !isErr {
		t.Errorf("no routes: %q", got)
	}
}

// The tray's item saves in the background, hands what to tell to the
// tray's report, or, once saved, with the folder to saved, and saves
// nothing once closed.
func TestMSFSPlanForTray(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	v := testLink(l)
	told := make(chan string, 1)
	report := func(text string, _ bool) { told <- text }
	saved := func(text, folder string) { told <- folder + ": " + text }
	plans := filepath.Join(t.TempDir(), "Flight plans")
	save := v.planForTray(func() (string, error) { return plans, nil }, false)

	save(report, saved)

	if got := <-told; got != formsReadyText {
		t.Errorf("told %q", got)
	}

	routes := t.TempDir()
	testutil.CopyFile(t, "../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan",
		filepath.Join(routes, "Padova - TrevisoS.Angelo.flightplan"), time.Now())
	serveForms(v, &routeserver.Config{Dir: routes, Log: l})

	save(report, saved)

	if got := <-told; !strings.HasPrefix(got, plans+": Saved Padova - TrevisoS.Angelo.pln in ") {
		t.Errorf("saved %q", got)
	}

	v.close()
	save(report, saved)

	if len(told) != 0 {
		t.Errorf("saved once closed: %q", <-told)
	}
}

// The plans go into SkyDemonConnect\Flight plans in the Documents folder.
func TestMSFSPlansDir(t *testing.T) {
	t.Parallel()

	dir, err := msfsPlansDir()
	if err != nil || filepath.Base(dir) != "Flight plans" ||
		filepath.Base(filepath.Dir(dir)) != "SkyDemonConnect" {
		t.Errorf("%q, %v", dir, err)
	}
}

// A write denied in the Documents folder, as Controlled folder access
// does, says how to allow the app.
func TestSaveMSFSPlanBlocked(t *testing.T) {
	t.Parallel()

	l := testutil.Log(t)
	v := testLink(l)

	if v.docs == nil {
		t.Fatal("no Documents folder to tell")
	}

	docs, routes := t.TempDir(), t.TempDir()
	v.docs = func() (string, error) { return docs, nil }
	serveForms(v, &routeserver.Config{Dir: routes, Log: l})

	b, err := os.ReadFile("../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan")
	if err == nil {
		err = os.WriteFile(filepath.Join(routes, "Padova - TrevisoS.Angelo.flightplan"), b, 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	testutil.ReadOnly(t, docs)

	plans := filepath.Join(docs, "SkyDemonConnect", "Flight plans")

	got, folder, isErr := v.saveMSFSPlan(func() (string, error) { return plans, nil })
	if !isErr || folder != "" || !strings.HasPrefix(got, msfsFailedText) ||
		!strings.HasSuffix(got, "."+userfolders.BlockedHint) {
		t.Errorf("%q", got)
	}
}
