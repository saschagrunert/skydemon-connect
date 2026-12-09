package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// testSim is a made-up aircraft as the EFB app sends it, checked.
func testSim(t *testing.T) *aircraft.Sim {
	t.Helper()

	s, err := aircraft.Parse([]byte(`{"title":"Test Trainer","atcId":"D-EXXX",` +
		`"atcModel":"C172","emptyLbs":1680,"maxGrossLbs":2550,"engineType":0,` +
		`"fuelLbsPerGal":6,"unusableGal":0,"tanks":[{"name":"Left main tank","gal":28}],` +
		`"stations":[{"name":"Pilot","lbs":170}],"climbKt":74,"cruiseKt":120,` +
		`"cruiseAltFt":6000,"fuelFlowPph":51}`))
	if err != nil {
		t.Fatal(err)
	}

	return s
}

// testMaker is a maker with the user in appDir, saving below docs, and
// latest's answer, counting its calls; the log goes to out.
func testMaker(t *testing.T, user string, latest func() (*simbrief.Airframe, error)) (
	*aircraftMaker, string, *int, *testutil.Buffer,
) {
	t.Helper()

	app, docs := t.TempDir(), t.TempDir()

	if user != "" {
		err := os.WriteFile(filepath.Join(app, simbriefUserFile), []byte(user+"\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	folder := filepath.Join(docs, "SkyDemonConnect", "Aircraft")
	calls := 0

	l, out := testutil.Logger()
	maker := newAircraftMaker(filepath.Join(docs, "SkyDemon", "Routes"), new(savedFile), l)
	maker.appDir = app
	maker.latest = func(context.Context, simbrief.User) (*simbrief.Airframe, error) {
		calls++

		return latest()
	}
	maker.docs = func() (string, error) { return docs, nil }

	return maker, folder, &calls, out
}

// testAirframe is SimBrief's airframe of the test aircraft, of the type
// and registration given.
func testAirframe(icao, reg string) func() (*simbrief.Airframe, error) {
	return func() (*simbrief.Airframe, error) {
		return &simbrief.Airframe{
			ICAO: icao, Registration: reg, COMNAV: "SBDFGRY", Surveillance: "S", PBN: "B2C2D2O2S1",
			HexCode: "3C0001",
		}, nil
	}
}

// With the pilot's latest SimBrief plan for the sim's aircraft, the
// profile has its equipment; it goes into SkyDemonConnect's own folder,
// made, and the result says where, and where it goes in SkyDemon, each
// below the Documents folder, without its full path; the log has it.
func TestAircraftMakerWithSimBrief(t *testing.T) {
	t.Parallel()

	maker, folder, calls, out := testMaker(t, testSimBriefName, testAirframe("C172", "DEXXX"))

	r, err := maker.make(t.Context(), testSim(t))
	if err != nil || r.File != "Test Trainer (D-EXXX).aircraft" ||
		r.Folder != filepath.Join("Documents", "SkyDemonConnect", "Aircraft") ||
		r.SkyDemonFolder != filepath.Join("Documents", "SkyDemon", "Aircraft") ||
		r.SimBrief != "" || len(r.FromSimBrief) != 3 || *calls != 1 {
		t.Fatalf("%+v, %v; log %s", r, err, out.String())
	}

	b, err := os.ReadFile(filepath.Join(folder, r.File))
	if err != nil || !strings.Contains(string(b), `Equipment1="BDFGLORVY"`) ||
		!strings.Contains(string(b), `PbnEquipment="B2C2D2O2S1"`) {
		t.Errorf("%s, %v", b, err)
	}

	log := out.String()
	if !strings.Contains(log, "aircraft: fetching the aircraft of the latest SimBrief plan of "+
		"your SimBrief user") || !strings.Contains(log, `aircraft: "Test Trainer" (D-EXXX) saved as `+
		filepath.Join(folder, r.File)+", with SimBrief's equipment") ||
		strings.Contains(log, testSimBriefName) {
		t.Errorf("log:\n%s", log)
	}

	// The tray tells of it, once: a click shows it in Explorer.
	var shown []string

	maker.saved.show = func(path string) error {
		shown = append(shown, path)

		return errNoBrowserTest
	}

	saved := maker.saved.take()
	if saved == nil || saved.Title != aircraftSavedTitle ||
		saved.Text != "Saved "+filepath.Join(folder, r.File)+aircraftSavedText ||
		maker.saved.take() != nil {
		t.Fatalf("saved %+v", saved)
	}

	err = saved.Show()
	if !slices.Equal(shown, []string{filepath.Join(folder, r.File)}) ||
		!errors.Is(err, errNoBrowserTest) {
		t.Errorf("shown %q, %v", shown, err)
	}

	// Again: another file, never over the first.
	r, err = maker.make(t.Context(), testSim(t))
	if err != nil || r.File != "Test Trainer (D-EXXX) 2.aircraft" {
		t.Errorf("again: %+v, %v", r, err)
	}
}

// errNoBrowserTest is a file that can't be shown.
var errNoBrowserTest = errors.New("no Explorer")

// A file saved with a long path is told cut short, to fit the balloon;
// none saved, or no one to tell, tells nothing.
func TestSavedFileCut(t *testing.T) {
	t.Parallel()

	var none *savedFile
	none.set("x")

	if none.take() != nil || new(savedFile).take() != nil {
		t.Error("told of none")
	}

	long := new(savedFile)
	long.set(`C:\` + strings.Repeat("a", 300) + ".aircraft")

	if got := long.take(); got == nil || len(got.Text) >= tray.MaxBalloon ||
		!strings.HasSuffix(got.Text, "…"+aircraftSavedText) {
		t.Errorf("long %+v", got)
	}

	// Told in the tray only: the EFB app, which made it, says so, so it
	// isn't told while MSFS runs.
	long.set(`C:\x.aircraft`)

	if n := long.notice(); n == nil || !n.trayOnly || n.show == nil || n.title !=
		aircraftSavedTitle || long.notice() != nil || none.notice() != nil {
		t.Errorf("notice %+v", n)
	}
}

// Without a SimBrief user, SimBrief isn't asked; with SimBrief's answer
// failing, or for another aircraft, e.g. of the same registration but
// another type, the profile has no equipment, and the result says why.
// Neither names the user.
func TestAircraftMakerWithoutSimBrief(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, user string
		latest     func() (*simbrief.Airframe, error)
		calls      int
		want       string
	}{
		{"no user", "", testAirframe("C172", "D-EXXX"), 0, "no SimBrief user set up (Settings…"},
		{"bad user", "a b", testAirframe("C172", "D-EXXX"), 0, "couldn't read your SimBrief user: "},
		{
			"huge user file", strings.Repeat("x", maxAppFile+1), testAirframe("C172", "D-EXXX"), 0,
			"couldn't read your SimBrief user: " + simbriefUserFile + ": file too large",
		},
		{
			"unknown user", testSimBriefName,
			func() (*simbrief.Airframe, error) { return nil, simbrief.ErrUnknownUser },
			1, "SimBrief doesn't know your SimBrief user: check the username or pilot ID in ",
		},
		{
			"offline", testSimBriefName,
			func() (*simbrief.Airframe, error) {
				return nil, fmt.Errorf("%w: %w", simbrief.ErrUnreachable, errTestOffline)
			},
			1, "Couldn't reach SimBrief",
		},
		{
			"same registration, other type", testSimBriefName, testAirframe("DA40", "D-EXXX"), 1,
			"SimBrief's latest plan is for DA40 D-EXXX, not the sim's C172 D-EXXX",
		},
		{
			"same type, other registration", testSimBriefName, testAirframe("C172", "D-EXXY"), 1,
			"SimBrief's latest plan is for C172 D-EXXY",
		},
	} {
		maker, folder, calls, out := testMaker(t, tc.user, tc.latest)

		r, err := maker.make(t.Context(), testSim(t))
		if err != nil || !strings.HasPrefix(r.SimBrief, tc.want) || len(r.FromSimBrief) != 0 ||
			*calls != tc.calls {
			t.Errorf("%s: %+v, %v, %d calls", tc.name, r, err, *calls)

			continue
		}

		b, err := os.ReadFile(filepath.Join(folder, r.File))
		if err != nil || !strings.Contains(string(b), `Equipment1=""`) {
			t.Errorf("%s: %s, %v", tc.name, b, err)
		}

		// The EFB app puts the full stop after it.
		if strings.HasSuffix(r.SimBrief, ".") ||
			strings.Contains(r.SimBrief+out.String(), testSimBriefName) ||
			strings.Contains(r.SimBrief, maker.appDir) ||
			!strings.Contains(out.String(), "without SimBrief's equipment") {
			t.Errorf("%s: %q, log %q", tc.name, r.SimBrief, out.String())
		}
	}
}

// A folder that can't be written is the error, with Windows Security's
// hint where it was denied in the Documents folder.
func TestAircraftMakerFails(t *testing.T) {
	t.Parallel()

	maker, folder, _, out := testMaker(t, "", nil)

	err := os.MkdirAll(filepath.Dir(folder), 0o700)
	if err == nil {
		err = os.WriteFile(folder, nil, 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	_, err = maker.make(t.Context(), testSim(t))

	docsDir := filepath.Dir(filepath.Dir(folder))
	if !errors.Is(err, errNotSaved) ||
		!strings.HasPrefix(err.Error(), "couldn't save the aircraft: ") ||
		strings.Contains(err.Error(), docsDir) ||
		!strings.Contains(err.Error(), filepath.Join("Documents", "SkyDemonConnect", "Aircraft")) ||
		!strings.Contains(out.String(), "aircraft: ") || !strings.Contains(out.String(), docsDir) {
		t.Errorf("%v; log %s", err, out.String())
	}

	docs := maker.docs
	maker.docs = func() (string, error) { return "", errTestNoDocuments }

	_, err = maker.make(t.Context(), testSim(t))
	if err == nil || err.Error() != "couldn't save the aircraft: no Documents folder." {
		t.Errorf("no folder: %v", err)
	}

	// Denied in the Documents folder: the hint.
	if text := blockedText(os.ErrPermission, folder, docs); text != blockedHint {
		t.Errorf("hint %q", text)
	}
}

var errTestNoDocuments = errors.New("no Documents folder")

// A folder below the Documents folder is told relative to it, one that
// isn't, not at all; an error's text loses the Documents folder's path,
// also in Windows' form of a long path.
func TestInDocuments(t *testing.T) {
	t.Parallel()

	docs := filepath.Join(t.TempDir(), "Documents")

	for _, tc := range []struct{ path, want string }{
		{filepath.Join(docs, "SkyDemon", "Aircraft"), filepath.Join("Documents", "SkyDemon", "Aircraft")},
		{docs, "Documents"},
		{filepath.Join(filepath.Dir(docs), "SkyDemon"), ""},
	} {
		if got := inDocuments(docs, tc.path); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.path, got, tc.want)
		}
	}

	if got := inDocuments("", docs); got != "" {
		t.Errorf("without the Documents folder: %q", got)
	}

	text := "make " + filepath.Join(docs, "x") + ": denied; " + `\\?\` + docs + `\y`
	want := "make " + filepath.Join("Documents", "x") + `: denied; Documents\y`

	if got := withoutDocuments(text, docs); got != want {
		t.Errorf("%q, want %q", got, want)
	}

	if got := withoutDocuments(text, ""); got != text {
		t.Errorf("without the Documents folder: %q", got)
	}
}

// The profiles go into SkyDemonConnect\Aircraft in the Documents folder.
func TestAircraftFolder(t *testing.T) {
	t.Parallel()

	if f := aircraftFolder(); f != filepath.Join("SkyDemonConnect", "Aircraft") {
		t.Errorf("%s", f)
	}
}

// Canceled while SimBrief was asked, e.g. as the app quits, nothing is
// saved; past the deadline, the profile is saved without SimBrief's.
func TestAircraftMakerCanceled(t *testing.T) {
	t.Parallel()

	maker, folder, _, _ := testMaker(t, "pilot", testAirframe("C172", "D-EXXX"))

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	_, err := maker.make(ctx, testSim(t))
	if !errors.Is(err, errNotSaved) || !errors.Is(err, context.Canceled) {
		t.Errorf("canceled: %v", err)
	}

	if entries, _ := os.ReadDir(folder); len(entries) != 0 {
		t.Errorf("canceled: saved %v", entries)
	}

	// SimBrief as the real client answers once the deadline passed.
	maker.latest = func(ctx context.Context, _ simbrief.User) (*simbrief.Airframe, error) {
		<-ctx.Done()

		return nil, fmt.Errorf("simbrief: %w", ctx.Err())
	}

	ctx, cancel = context.WithDeadline(t.Context(), time.Now())
	defer cancel()

	r, err := maker.make(ctx, testSim(t))
	if err != nil || r.File == "" || r.SimBrief == "" || len(r.FromSimBrief) != 0 {
		t.Errorf("past the deadline: %+v, %v", r, err)
	}
}

// take is the balloon of f's notice, nil for none.
func (f *savedFile) take() *tray.Balloon {
	if n := f.notice(); n != nil {
		return n.balloon()
	}

	return nil
}
