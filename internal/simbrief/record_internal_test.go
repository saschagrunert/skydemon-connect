package simbrief

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The record of an earlier version, whose entries hold the points of the
// plan's alternate's route too, is read, and written without them.
func TestRecordOfEarlierVersion(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path := filepath.Join(dir, FileName)
	p := testPlan(t)
	data := FlightPlan(p, nil)
	ends := endsOf(p)

	b, err := json.Marshal(map[string]any{"files": []map[string]any{{
		"path": path, "sha256": sum(data), "name": "SimBrief EDDK-EDLN", "ends": ends,
		"alternate": slices.Repeat(ends, maxFixes/2), "plan": planKey(p),
	}}})
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, recordPath, string(b))
	testutil.WriteFile(t, path, string(data))

	start := parsed(t, data)[0].Points[0]

	r, err := loadRecord(recordPath)
	if err != nil || !r.matches(path) || EndCodes(recordPath, path)(&start) != "EDDK" {
		t.Errorf("record %+v, %v", r, err)
	}

	err = r.write(recordPath)
	if got := testutil.ReadFile(t, recordPath); err != nil || strings.Contains(got, "alternate") {
		t.Errorf("written %s, %v", got, err)
	}
}

// A record that is there but can't be read is logged, and begins anew
// with the file saved; none there, the first import's case, isn't.
func TestSaveUnreadableRecord(t *testing.T) {
	t.Parallel()

	var writer Writer

	for _, tc := range []struct {
		name   string
		record []byte // nil for none
		logged bool
	}{
		{"none", nil, false},
		{"empty", []byte{}, true},
		{"not JSON", []byte("{files"), true},
		{"too large", []byte(`{"files": []}` + strings.Repeat(" ", maxRecordFile)), true},
	} {
		dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")

		if tc.record != nil {
			err := os.WriteFile(recordPath, tc.record, 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}

		l, out := testutil.Logger()

		err := writer.Save(dir, testPlan(t), nil, recordPath, l)
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}

		if logged := strings.Contains(out.String(), "can't be read"); logged != tc.logged {
			t.Errorf("%s: logged %q", tc.name, out.String())
		}

		r, err := loadRecord(recordPath)
		if err != nil || len(r.Files) != 1 || filepath.Base(r.Files[0].Path) != FileName {
			t.Errorf("%s: record %+v, %v", tc.name, r, err)
		}
	}
}

// A file the import wrote is edited once it changed since, e.g. saved in
// SkyDemon, while the record has it of the same plan: by SimBrief's ID
// and when it made it. Not as written, nor of another plan, nor once
// gone, nor of an earlier version's record without the plan.
func TestEdited(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	p := testPlan(t)
	p.ID = "196259292"
	path := filepath.Join(dir, FileName)

	if Edited(dir, recordPath, p) {
		t.Error("edited before the first import")
	}

	err := writer.Save(dir, p, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	if Edited(dir, recordPath, p) {
		t.Error("edited as written")
	}

	err = os.WriteFile(path, []byte("<DivelementsFlightPlanner />"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	newer := *p
	newer.Generated = p.Generated.Add(time.Hour)

	if !Edited(dir, recordPath, p) || Edited(dir, recordPath, &newer) {
		t.Error("saved in SkyDemon: not edited, or edited of a newer plan")
	}

	// A write of the newer plan that failed, the file held busy, its
	// record left beside the entry before: the file, the pilot's edit of
	// the plan before, is no edit of the newer plan, nor, as the record
	// can't tell, of the plan before.
	r := readRecord(recordPath).also(path, FlightPlan(&newer, nil)).
		named(newer.Name(), endsOf(&newer), planKey(&newer))

	err = r.write(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	if Edited(dir, recordPath, &newer) || Edited(dir, recordPath, p) {
		t.Error("edited after a failed write of the newer plan")
	}

	err = writer.Save(dir, p, nil, recordPath, testutil.Log(t))
	if err == nil {
		err = os.WriteFile(path, []byte("<DivelementsFlightPlanner />"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	noID := *p
	noID.ID = ""

	if Edited(dir, recordPath, &noID) || Edited(dir, "", p) {
		t.Error("edited of a plan without an ID, or without a record")
	}

	r = readRecord(recordPath)
	r.Files[0].Plan = ""

	err = r.write(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	if Edited(dir, recordPath, p) {
		t.Error("edited of a record without the plan")
	}

	err = os.Remove(path)
	if err != nil {
		t.Fatal(err)
	}

	if Edited(dir, recordPath, p) {
		t.Error("edited once gone")
	}
}

// A save whose write fails writes the record before back: the pilot's
// edit of the plan before stays an edit of it, and isn't one of the plan
// not written.
func TestSaveFailedKeepsRecord(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	p := testPlan(t)
	p.ID = "196259292"
	path := filepath.Join(dir, FileName)

	err := writer.Save(dir, p, nil, recordPath, testutil.Log(t))
	if err == nil {
		err = os.WriteFile(path, []byte("<DivelementsFlightPlanner />"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	before := readRecord(recordPath)
	newer := *p
	newer.Generated = p.Generated.Add(time.Hour)

	// A folder in the file's place fails the write.
	err = os.Rename(path, path+".edited")
	if err == nil {
		err = os.Mkdir(path, 0o700)
	}

	if err != nil {
		t.Fatal(err)
	}

	if writer.Save(dir, &newer, nil, recordPath, testutil.Log(t)) == nil {
		t.Fatal("saved over a folder")
	}

	err = os.Remove(path)
	if err == nil {
		err = os.Rename(path+".edited", path)
	}

	if err != nil {
		t.Fatal(err)
	}

	if r := readRecord(recordPath); !reflect.DeepEqual(r, before) {
		t.Errorf("record %+v, want %+v", r, before)
	}

	if !Edited(dir, recordPath, p) || Edited(dir, recordPath, &newer) {
		t.Error("after the failed write: not edited, or edited of the newer plan")
	}
}

// KeepChanges copies FileName, as the pilot changed it since it was
// written, to KeptName, of the plan written or another, at the time the
// pilot saved it, recorded as written here, named after its routes: not
// before the first import, nor of a file unchanged, nor of one that is a
// link, see TestKeepChangesLink.
func TestKeepChanges(t *testing.T) {
	t.Parallel()

	var writer Writer

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path, kept := filepath.Join(dir, FileName), filepath.Join(dir, KeptName)
	saved := time.Now().Truncate(time.Second).Add(-time.Hour)

	keep := func(want string) {
		t.Helper()

		got, err := writer.KeepChanges(dir, recordPath)
		if got != want || err != nil {
			t.Fatalf("kept %q, %v, want %q", got, err, want)
		}
	}

	edit := func(edited string) {
		t.Helper()

		err := os.WriteFile(path, []byte(edited), 0o600)
		if err == nil {
			err = os.Chtimes(path, saved, saved)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	keep("")

	err = writer.Save(dir, p, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	keep("")
	edit("<DivelementsFlightPlanner />")
	keep(KeptName)

	b, err := os.ReadFile(kept)
	if err != nil || string(b) != "<DivelementsFlightPlanner />" {
		t.Fatalf("copy %q, %v", b, err)
	}

	info, err := os.Stat(kept)
	if err != nil || !info.ModTime().Equal(saved) {
		t.Errorf("copy saved %v, %v", info, err)
	}

	r := readRecord(recordPath)
	if !r.matches(kept) || r.matches(path) || len(r.entriesOf(kept)) != 1 ||
		r.entriesOf(kept)[0].Name != p.Name() ||
		!slices.Equal(r.entriesOf(kept)[0].Ends, endsOf(p)) {
		t.Errorf("record %+v", r)
	}
}

// keptEnv is a Routes folder of FileName as Save wrote it, with the
// record at recordPath, for KeepChanges' tests.
type keptEnv struct {
	writer                Writer
	t                     *testing.T
	p                     *Plan
	dir, recordPath, path string
	saved                 time.Time
}

// newKeptEnv is a keptEnv of the IFR plan, saved.
func newKeptEnv(t *testing.T) *keptEnv {
	t.Helper()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	env := &keptEnv{
		t: t, p: p, dir: t.TempDir(),
		recordPath: filepath.Join(t.TempDir(), "simbrief-written.json"),
		saved:      time.Now().Truncate(time.Second).Add(-time.Hour),
	}
	env.path = filepath.Join(env.dir, FileName)
	env.resave()

	return env
}

// resave saves a plan newer than the last.
func (env *keptEnv) resave() {
	env.t.Helper()

	env.p.Generated = env.p.Generated.Add(time.Hour)

	err := env.writer.Save(env.dir, env.p, nil, env.recordPath, testutil.Log(env.t))
	if err != nil {
		env.t.Fatal(err)
	}
}

// edit has the pilot save FileName as edited.
func (env *keptEnv) edit(edited string) {
	env.t.Helper()

	err := os.WriteFile(env.path, []byte(edited), 0o600)
	if err == nil {
		err = os.Chtimes(env.path, env.saved, env.saved)
	}

	if err != nil {
		env.t.Fatal(err)
	}
}

// keep keeps the changes, into want.
func (env *keptEnv) keep(want string) {
	env.t.Helper()

	got, err := env.writer.KeepChanges(env.dir, env.recordPath)
	if got != want || err != nil {
		env.t.Fatalf("kept %q, %v, want %q", got, err, want)
	}
}

// Another plan written, changed again, the record's copy is replaced; one
// the pilot saved since in SkyDemon stays, and the next copy is numbered,
// which in turn is replaced as the record's. A folder of a copy's name is
// no copy either.
func TestKeepChangesNumbered(t *testing.T) {
	t.Parallel()

	env := newKeptEnv(t)
	kept := filepath.Join(env.dir, KeptName)

	env.edit("<DivelementsFlightPlanner />")
	env.keep(KeptName)
	env.resave()
	env.edit(`<DivelementsFlightPlanner Changed="1" />`)
	env.keep(KeptName)

	if got := testutil.ReadFile(t, env.dir, KeptName); !strings.Contains(got, "Changed") {
		t.Errorf("copy again %q", got)
	}

	err := os.WriteFile(kept, []byte(`<DivelementsFlightPlanner Mine="1" />`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	second := keptName(2)

	for range 2 {
		env.resave()
		env.edit(`<DivelementsFlightPlanner Changed="2" />`)
		env.keep(second)
	}

	if got := testutil.ReadFile(t, env.dir, KeptName); !strings.Contains(got, "Mine") {
		t.Errorf("the pilot's copy %q", got)
	}

	if second != "SimBrief (your changes 2).flightplan" ||
		testutil.ReadFile(t, env.dir, second) != `<DivelementsFlightPlanner Changed="2" />` {
		t.Errorf("numbered %q", second)
	}

	err = os.Mkdir(filepath.Join(env.dir, keptName(3)), 0o700)
	if err == nil {
		err = os.WriteFile(filepath.Join(env.dir, second), []byte("<DivelementsFlightPlanner />"),
			0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	env.resave()
	env.edit(`<DivelementsFlightPlanner Changed="4" />`)
	env.keep(keptName(4))
}

// With each of the copies' names taken by the pilot's files, the oldest
// of them, by its modification time, takes the copy, the first by its
// number of those as old, never a folder: the import doesn't fail for
// want of a name. Of folders only, it does.
func TestKeepChangesAllTaken(t *testing.T) {
	t.Parallel()

	env := newKeptEnv(t)
	base := time.Date(2026, 11, 1, 9, 0, 0, 0, time.UTC)
	mine := `<DivelementsFlightPlanner Mine="1" />`

	for n := 1; n <= maxKept; n++ {
		path := filepath.Join(env.dir, keptName(n))

		var (
			modified time.Time
			err      error
		)

		switch n {
		case 1:
			// Older than all, but a folder.
			modified = base.Add(-time.Hour)
			err = os.Mkdir(path, 0o700)
		case 40, 41:
			modified = base
			err = os.WriteFile(path, []byte(mine), 0o600)
		default:
			modified = base.Add(time.Duration(n) * time.Hour)
			err = os.WriteFile(path, []byte(mine), 0o600)
		}

		if err == nil {
			err = os.Chtimes(path, modified, modified)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	oldest, changed := keptName(40), `<DivelementsFlightPlanner Changed="1" />`

	// Even with no record, an unchanged import mustn't displace a
	// real edit when every backup name is already taken.
	kept, keepErr := env.writer.KeepChanges(env.dir, "")
	if keepErr != nil || kept != "" || testutil.ReadFile(t, env.dir, oldest) != mine {
		t.Errorf("unchanged import kept as %q, %v", kept, keepErr)
	}

	env.edit(changed)
	env.keep(oldest)

	if got := testutil.ReadFile(t, env.dir, oldest); got != changed ||
		testutil.ReadFile(t, env.dir, keptName(41)) != mine {
		t.Errorf("oldest %q", got)
	}

	// The copy is the record's now: the next replaces it.
	env.resave()
	env.edit(`<DivelementsFlightPlanner Changed="2" />`)
	env.keep(oldest)

	only := t.TempDir()

	for n := 1; n <= maxKept; n++ {
		err := os.Mkdir(filepath.Join(only, keptName(n)), 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	_, err := record{}.keptPath(only, func(fs.FileInfo) bool { return false })
	if !errors.Is(err, errNoKeptName) {
		t.Errorf("folders only: %v", err)
	}
}

// The last of the copies' names, free while the others are the pilot's
// files, takes the copy: the oldest of those isn't written over.
func TestKeptPathLastName(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	base := time.Date(2026, 11, 1, 9, 0, 0, 0, time.UTC)

	for n := 1; n < maxKept; n++ {
		path := filepath.Join(dir, keptName(n))
		modified := base.Add(time.Duration(n) * time.Hour)

		err := os.WriteFile(path, []byte(`<DivelementsFlightPlanner Mine="1" />`), 0o600)
		if err == nil {
			err = os.Chtimes(path, modified, modified)
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	got, err := record{}.keptPath(dir, func(fs.FileInfo) bool { return false })
	if want := filepath.Join(dir, keptName(maxKept)); got != want || err != nil {
		t.Errorf("kept in %q, %v; want %q", got, err, want)
	}
}

// A copy whose record can't be written is kept all the same:
// ErrNotRecorded, its name told.
func TestKeepChangesNotRecorded(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")

	err := writer.Save(dir, testPlan(t), nil, recordPath, testutil.Log(t))
	if err == nil {
		err = os.WriteFile(filepath.Join(dir, FileName), []byte("<DivelementsFlightPlanner />"),
			0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	got, err := writer.keepChanges(dir, recordPath, func(fs.FileInfo) bool { return false },
		func(record, string) error { return errDiskFull })
	if got != KeptName || !errors.Is(err, ErrNotRecorded) || !errors.Is(err, errDiskFull) {
		t.Errorf("%q, %v", got, err)
	}

	if testutil.ReadFile(t, dir, KeptName) != "<DivelementsFlightPlanner />" {
		t.Error("not kept")
	}
}

// FileName of the record that can't be read, e.g. too large, as one
// another program holds or that is in the cloud offline would be, is an
// error: it may hold the pilot's changes, so it isn't to be replaced.
// FileName gone has nothing to keep.
func TestKeepChangesUnreadable(t *testing.T) {
	t.Parallel()

	env := newKeptEnv(t)

	err := os.WriteFile(env.path, bytes.Repeat([]byte("x"), maxOwnFile+1), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	got, err := env.writer.KeepChanges(env.dir, env.recordPath)
	if got != "" || !errors.Is(err, fileio.ErrTooBig) {
		t.Errorf("too large: %q, %v", got, err)
	}

	_, err = os.Lstat(filepath.Join(env.dir, KeptName))
	if err == nil {
		t.Error("kept")
	}

	err = os.Remove(env.path)
	if err != nil {
		t.Fatal(err)
	}

	env.keep("")
}

// Of a link, nothing is read, nor followed: it isn't edited either.
func TestKeepChangesLink(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	target := filepath.Join(t.TempDir(), "elsewhere.flightplan")
	p := testPlan(t)
	p.ID = "196259292"

	err := writer.Save(dir, p, nil, recordPath, testutil.Log(t))
	if err == nil {
		err = os.WriteFile(target, []byte("<DivelementsFlightPlanner />"), 0o600)
	}

	if err == nil {
		err = os.Remove(filepath.Join(dir, FileName))
	}

	if err == nil {
		err = os.Symlink(target, filepath.Join(dir, FileName))
	}

	if err != nil {
		t.Skip(err)
	}

	got, err := writer.KeepChanges(dir, recordPath)
	_, statErr := os.Lstat(filepath.Join(dir, KeptName))

	if got != "" || err != nil || statErr == nil {
		t.Errorf("link: kept %q, %v", got, err)
	}

	if Edited(dir, recordPath, p) {
		t.Error("link: edited")
	}
}

// A save cut short, or whose record couldn't be written once the file
// was, leaves the record with two entries of the file: one of them as
// the file is, it has no changes to keep, and as neither, e.g. saved in
// SkyDemon since, it does, and the next plan doesn't lose them.
func TestKeepChangesSaveCutShort(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path := filepath.Join(dir, FileName)

	saveText := func(text, name string, write func(record, string) error) {
		err := save(dir, []byte(text), name, nil, name, recordPath, testutil.Log(t), write)
		if err != nil {
			t.Fatal(err)
		}
	}

	saveText("first", "EDDK-EDLN", record.write)

	calls := 0

	saveText("second", "EDDK-EDDP", func(r record, path string) error {
		calls++
		if calls > 1 {
			return errDiskFull
		}

		return r.write(path)
	})

	if n := len(readRecord(recordPath).entriesOf(path)); n != 2 {
		t.Fatalf("%d entries", n)
	}

	for _, text := range []string{"first", "second"} {
		testutil.WriteFile(t, path, text)

		kept, err := writer.KeepChanges(dir, recordPath)
		if err != nil || kept != "" {
			t.Errorf("%s as written: kept %q, %v", text, kept, err)
		}
	}

	testutil.WriteFile(t, path, "mine")

	kept, err := writer.KeepChanges(dir, recordPath)
	if err != nil || kept != KeptName {
		t.Fatalf("changed: kept %q, %v", kept, err)
	}

	saveText("third", "EDDK-EDDL", record.write)

	if got := testutil.ReadFile(t, dir, KeptName); got != "mine" {
		t.Errorf("kept %q", got)
	}

	copies := readRecord(recordPath).entriesOf(filepath.Join(dir, KeptName))
	if len(copies) != 1 || copies[0].Name != "EDDK-EDDP" {
		t.Errorf("the copy's %+v", copies)
	}
}

// While the record is there but can't be read, it isn't known whether
// the pilot changed the file: nothing is kept nor saved, each
// ErrRecord; once it can be, both are. The plan's codes aren't known
// meanwhile.
// One that is none for good, corrupt or a folder, holds up no save; the
// file, which may hold the pilot's changes, is kept first even then.
func TestRecordHeld(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path := filepath.Join(dir, FileName)

	err := writer.Save(dir, testPlan(t), nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, path, "mine")

	letGo := testutil.Hold(t, recordPath)

	kept, err := writer.KeepChanges(dir, recordPath)
	if !errors.Is(err, ErrRecord) || kept != "" {
		t.Errorf("kept %q, %v", kept, err)
	}

	start := parsed(t, FlightPlan(testPlan(t), nil))[0].Points[0]
	if code := EndCodes(recordPath, path)(&start); code != "" {
		t.Errorf("the start's code: %q", code)
	}

	err = writer.Save(dir, testPlan(t), nil, recordPath, testutil.Log(t))
	if !errors.Is(err, ErrRecord) || testutil.ReadFile(t, path) != "mine" {
		t.Errorf("saved: %v", err)
	}

	letGo()

	kept, err = writer.KeepChanges(dir, recordPath)
	if err != nil || kept != KeptName || testutil.ReadFile(t, dir, KeptName) != "mine" {
		t.Errorf("let go: kept %q, %v", kept, err)
	}

	for name, spoil := range map[string]func() error{
		"corrupt": func() error { return os.WriteFile(recordPath, []byte("{"), 0o600) },
		"folder":  func() error { return os.Mkdir(recordPath, 0o700) },
	} {
		err := os.Remove(recordPath)
		if err == nil {
			err = spoil()
		}

		if err != nil {
			t.Fatal(err)
		}

		testutil.WriteFile(t, path, name)

		kept, err := writer.KeepChanges(dir, recordPath)

		var wantErr error
		if name == "folder" {
			wantErr = ErrNotRecorded
		}

		if !errors.Is(err, wantErr) || kept == "" || testutil.ReadFile(t, dir, kept) != name {
			t.Errorf("%s: kept %q, %v", name, kept, err)
		}

		// Changed again, as the plan couldn't be written: kept too.
		if name == "corrupt" {
			testutil.WriteFile(t, path, "again")

			kept, err = writer.KeepChanges(dir, recordPath)
			if err != nil || kept == "" || testutil.ReadFile(t, dir, kept) != "again" {
				t.Errorf("%s, again: kept %q, %v", name, kept, err)
			}
		}

		err = writer.Save(dir, testPlan(t), nil, recordPath, testutil.Log(t))
		if err != nil && !errors.Is(err, ErrNotRecorded) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// A recorded copy changed on another PC may be only a cloud placeholder.
// Its name is no proof that the copy is still ours to replace.
func TestKeepChangesCloudCopy(t *testing.T) {
	t.Parallel()

	env := newKeptEnv(t)
	env.edit("first edit")
	env.keep(KeptName)
	env.resave()

	path := filepath.Join(env.dir, KeptName)
	testutil.WriteFile(t, path, "pilot edited the first backup")
	env.edit("second edit")

	cloud := func(info fs.FileInfo) bool { return info.Name() == KeptName }

	name, err := env.writer.keepChanges(env.dir, env.recordPath, cloud, record.write)
	if err != nil || name != keptName(2) ||
		testutil.ReadFile(t, path) != "pilot edited the first backup" {
		t.Errorf("kept as %q, %v", name, err)
	}
}

// A synced file can arrive on a PC with no record or without an entry
// for this path. Both are as uncertain as a damaged record.
func TestKeepChangesUnknown(t *testing.T) {
	t.Parallel()

	for _, missing := range []bool{false, true} {
		env := newKeptEnv(t)
		env.edit("mine")

		if missing {
			err := os.Remove(env.recordPath)
			if err != nil {
				t.Fatal(err)
			}
		} else {
			testutil.WriteFile(t, env.recordPath, "{}")
		}

		env.keep(KeptName)

		if got := testutil.ReadFile(t, env.dir, KeptName); got != "mine" {
			t.Errorf("copy %q", got)
		}
	}
}
