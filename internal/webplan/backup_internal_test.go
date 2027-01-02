package webplan

import (
	"archive/zip"
	"bytes"
	"io"
	"reflect"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

func testMine() Mine {
	return Mine{
		Distances: []OwnOf{{
			Name: "Cessna 172", Registration: "D-EYYY", TakeoffM: 500, LandingM: 450,
			CrossLimitKt: 15,
		}},
		Runways: []MyRunway{{Code: "EDKB", Name: "29", LengthM: 800, Surface: "paved"}},
		Rates: []MyRate{
			{Name: "Cessna 172", Registration: "D-EYYY", Hourly: 180, WithFuel: true},
		},
		Prices: []FuelPrice{{Fuel: "avgas", Price: 2.9, Per: "L"}},
		Powers: []MyPower{{Name: "Cessna 172", Registration: "D-EYYY", Power: "65 %"}},
		Minima: []Minima{{CeilingFt: 2000, VisibilityM: 8000}},
	}
}

func fileIn(name, text string) zipped { return zipped{Name: name, Data: []byte(text)} }

// keeping has the example's two aircraft kept.
func keeping(t *testing.T) *Planner {
	t.Helper()

	p := New("dev")
	for _, f := range testFiles(t, aircraftExt) {
		testKeep(t, p, testOpen(t, p, f.Name, []byte(f.Text)).Craft.Head.ID)
	}

	if len(p.kept) < 2 {
		t.Fatalf("%d aircraft", len(p.kept))
	}

	return p
}

// What a backup holds is there again on another device, and each aircraft is a
// file that SkyDemon opens.
func TestBackup(t *testing.T) {
	t.Parallel()

	p := keeping(t)

	made, data, err := p.backup(BackupArg{Saved: 1000, Currency: "EUR", Mine: testMine()})
	if err != nil {
		t.Fatal(err)
	}

	files, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(files.File) != len(p.kept)+1 {
		t.Fatalf("%v, %v", files, err)
	}

	for i, c := range p.kept {
		in, err := files.Open(c.Stored)
		if err != nil {
			t.Fatal(err)
		}

		text, err := io.ReadAll(in)
		if err != nil || !bytes.Equal(text, c.file()) || made.Aircraft[i].Kept != KeptSame {
			t.Errorf("%s: %v, %+v", c.Stored, err, made.Aircraft[i])
		}
	}

	other := New("dev")

	has, err := other.readBackup(None{}, data)
	if err != nil || has.Saved != 1000 || has.Currency != "EUR" ||
		!reflect.DeepEqual(has.Mine, testMine()) || len(has.Aircraft) != len(p.kept) {
		t.Fatalf("%+v, %v", has, err)
	}

	for _, one := range has.Aircraft {
		if one.Kept != KeptNo || one.Name == "" {
			t.Errorf("%+v", one)
		}
	}

	if len(other.kept) != 0 {
		t.Errorf("reading keeps %d", len(other.kept))
	}

	back, err := other.restoreBackup(None{}, data)
	if err != nil || len(back.Aircraft) != len(p.kept) {
		t.Fatalf("%+v, %v", back, err)
	}

	for i, c := range p.kept {
		if got := other.kept[i]; got.Head.ID != c.Head.ID || got.Head.ID != back.Aircraft[i] ||
			got.Stored != c.Stored {
			t.Errorf("%+v, not %+v", got.Head, c.Head)
		}
	}
}

// Another version of an aircraft is told before it is replaced, and an aircraft
// that has the file's name here stays beside the one of the backup.
func TestBackupOverOthers(t *testing.T) {
	t.Parallel()

	p := keeping(t)

	_, data, err := p.backup(BackupArg{})
	if err != nil {
		t.Fatal(err)
	}

	first := p.kept[0]
	changed := bytes.Replace(first.file(), []byte(`MaximumWeight="`), []byte(`MaximumWeight="1`), 1)

	other := New("dev")
	testKeep(t, other, testOpen(t, other, "changed.aircraft", changed).Craft.Head.ID)

	has, err := other.readBackup(None{}, data)
	if err != nil || has.Aircraft[0].Kept != KeptOther || has.Aircraft[1].Kept != KeptNo {
		t.Fatalf("%+v, %v", has, err)
	}

	// The name of the second is taken by another.
	other.kept[0].Head.Name, other.kept[0].Stored = "Another", p.kept[1].Stored

	_, err = other.restoreBackup(None{}, data)
	if err != nil || len(other.kept) != len(p.kept)+1 {
		t.Fatalf("%d, %v", len(other.kept), err)
	}

	names := map[string]bool{}
	for _, c := range other.kept {
		names[c.Stored] = true
	}

	if len(names) != len(other.kept) {
		t.Errorf("stored as %v", names)
	}
}

// What the page doesn't take of its own figures stays out of a backup, and is left
// out of one that somebody changed.
func TestBackupOfInvalid(t *testing.T) {
	t.Parallel()

	wrong := testMine()
	wrong.Runways[0].LengthM = 1
	wrong.Minima[0].CeilingFt = -1

	_, data, err := New("dev").backup(BackupArg{Mine: wrong})
	if err != nil {
		t.Fatal(err)
	}

	has, err := New("dev").readBackup(None{}, data)
	if err != nil || len(has.Mine.Runways)+len(has.Mine.Minima) != 0 || len(has.Mine.Rates) != 1 {
		t.Errorf("%+v, %v", has, err)
	}
}

// Any other file is none, and one that is damaged changes nothing.
func TestBackupProblems(t *testing.T) {
	t.Parallel()

	packed := func(files ...zipped) []byte {
		data, err := zipOf(files, "")
		if err != nil {
			t.Fatal(err)
		}

		return data
	}
	craft := testFiles(t, aircraftExt)[0]
	good := fileIn(figuresFile, `{"version":1,"saved":1,"currency":"","mine":{}}`)

	for name, tc := range map[string]struct {
		data []byte
		want ProblemCode
	}{
		"nothing":        {nil, ProblemNotSkyDemon},
		"no zip":         {[]byte(craft.Text), ProblemNotSkyDemon},
		"aircraft alone": {packed(fileIn(craft.Name, craft.Text)), ProblemNotSkyDemon},
		"no figures":     {packed(fileIn(figuresFile, "x")), ProblemDamaged},
		"a later one":    {packed(fileIn(figuresFile, `{"version":2}`)), ProblemDamaged},
		"no aircraft":    {packed(good, fileIn("a.aircraft", "x")), ProblemNotSkyDemon},
		"too large": {
			packed(good, fileIn("a.aircraft", strings.Repeat(" ", flightplan.MaxFile+1))),
			ProblemTooLarge,
		},
	} {
		p := New("dev")

		_, err := p.restoreBackup(None{}, tc.data)
		if got := problemOf(err); err == nil || got.Code != tc.want {
			t.Errorf("%s: %+v", name, got)
		}

		if len(p.kept) != 0 {
			t.Errorf("%s: %d kept", name, len(p.kept))
		}
	}

	// As a Mac makes it anew: in a folder, and with a file beside each.
	_, err := New("dev").readBackup(None{}, packed(
		fileIn("backup/"+figuresFile, string(good.Data)),
		fileIn("__MACOSX/backup/._"+figuresFile, "x"),
		fileIn("backup/"+craft.Name, craft.Text),
		fileIn("__MACOSX/backup/._"+craft.Name, "x"),
	))
	if err != nil {
		t.Errorf("made anew: %v", err)
	}
}
