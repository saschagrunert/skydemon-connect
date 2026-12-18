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
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// longRecord is a record of maxRecorded files in dir, each with an
// alternate of maxFixes points: far more than maxRecordFile.
func longRecord(dir string) record {
	alternate := make([]string, maxFixes)
	for i := range alternate {
		alternate[i] = flightplan.Position(50+float64(i)/1000, 7)
	}

	var r record
	for i := range maxRecorded {
		r = r.add(filepath.Join(dir, "SimBrief EDDF-EGLL "+strconv.Itoa(i)+".flightplan"),
			[]byte(strconv.Itoa(i)), alternate)
	}

	return r
}

// A record of long alternates is written of its newest files only, as
// many as are read back: never one too large to read, which would lose
// them all, the import's files then counted as the pilot's, nor their
// alternates withheld.
func TestRecordFits(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	long := longRecord(dir)

	err := long.write(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	info, err := os.Stat(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	if info.Size() > maxRecordFile {
		t.Fatalf("record of %d bytes", info.Size())
	}

	got, err := loadRecord(recordPath)
	if err != nil || len(got.Files) == 0 || len(got.Files) == maxRecorded ||
		!slices.EqualFunc(got.Files, long.Files[maxRecorded-len(got.Files):], sameRecorded) {
		t.Fatalf("read back %d files, %v", len(got.Files), err)
	}

	// The import, with an alternate, after such a record: its file is
	// its own and its alternate withheld still.
	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	for range 2 {
		err := writer.Save(dir, p, nil, recordPath, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}
	}

	path := filepath.Join(dir, FileName)
	if !readRecord(recordPath).own(path, nil, func(fs.FileInfo) bool { return false }) {
		t.Error("not its own")
	}

	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	if held := heldIn(t, recordPath, path, parsed(t, data)); !slices.Equal(held, []int{2}) {
		t.Errorf("withheld %v", held)
	}
}

// sameRecorded reports whether a and b are the same entry.
func sameRecorded(a, b recorded) bool {
	return a.Path == b.Path && a.SHA256 == b.SHA256 && slices.Equal(a.Alternate, b.Alternate)
}

// A record whose newest file alone is too large isn't written: the one
// there stays.
func TestRecordTooLarge(t *testing.T) {
	t.Parallel()

	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")
	before := record{}.add(`C:\Routes\SimBrief EDDK-EDLN.flightplan`, []byte("x"), nil)

	err := before.write(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	huge := before.add(strings.Repeat("x", maxRecordFile), []byte("y"), nil)

	err = huge.write(recordPath)
	if !errors.Is(err, errTooLarge) {
		t.Errorf("written: %v", err)
	}

	if got := readRecord(recordPath); !slices.EqualFunc(got.Files, before.Files, sameRecorded) {
		t.Errorf("record %+v", got)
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
	r := readRecord(recordPath).also(path, FlightPlan(&newer, nil), nil).
		named(routeName(&newer), planKey(&newer))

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

// NewestRoute is the modification time of the route the pilot saved
// last, also in a folder of SkyDemon's routes folder, but not deeper than
// the route server looks, nor of another kind of file: a file the import
// wrote doesn't count, FileName nor one of an earlier version's names,
// unless changed since, nor one dated after until.
// Without a route it is none; a folder that isn't there is an error.
func TestNewestRoute(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	base := time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC)

	newest, err := NewestRoute(dir, recordPath, base.Add(4*time.Hour))
	if err != nil || !newest.IsZero() {
		t.Fatalf("empty: %v, %v", newest, err)
	}

	write := func(name string, saved time.Time) string {
		t.Helper()

		path := filepath.Join(dir, name)

		err := os.MkdirAll(filepath.Dir(path), 0o700)
		if err == nil {
			err = os.WriteFile(path, []byte(name), 0o600)
		}

		if err == nil {
			err = os.Chtimes(path, saved, saved)
		}

		if err != nil {
			t.Fatal(err)
		}

		return path
	}

	write("Mine.flightplan", base)
	write(filepath.Join("Trips", "Other.FLIGHTPLAN"), base.Add(time.Minute))
	write(filepath.Join("a", "b", "c", "Deep.flightplan"), base.Add(time.Hour))
	write("Notes.txt", base.Add(time.Hour))

	// The import's FileName, and a file of the names earlier versions
	// wrote, both as written.
	own := write("SimBrief EDDK-EDLN.flightplan", base.Add(2*time.Hour))
	fixed := write(FileName, base.Add(150*time.Minute))

	err = record{}.add(own, []byte("SimBrief EDDK-EDLN.flightplan"), nil).
		add(fixed, []byte(FileName), nil).write(recordPath)
	if err != nil {
		t.Fatal(err)
	}

	newest, err = NewestRoute(dir, recordPath, base.Add(4*time.Hour))
	if err != nil || !newest.Equal(base.Add(time.Minute)) {
		t.Errorf("newest %v, %v", newest, err)
	}

	// Saved over in SkyDemon: the pilot's.
	err = os.WriteFile(own, []byte("saved in SkyDemon"), 0o600)
	if err == nil {
		err = os.Chtimes(own, base.Add(3*time.Hour), base.Add(3*time.Hour))
	}

	if err != nil {
		t.Fatal(err)
	}

	newest, err = NewestRoute(dir, recordPath, base.Add(4*time.Hour))
	if err != nil || !newest.Equal(base.Add(3*time.Hour)) {
		t.Errorf("saved over: %v, %v", newest, err)
	}

	// The file the record names, in the cloud, as OneDrive leaves it, is
	// the import's unread: a read would download it, or fail offline.
	cloud := func(info fs.FileInfo) bool { return info.Name() == filepath.Base(own) }

	newest, err = newestRoute(dir, recordPath, base.Add(4*time.Hour), cloud)
	if err != nil || !newest.Equal(base.Add(time.Minute)) {
		t.Errorf("in the cloud: %v, %v", newest, err)
	}

	// Dated after until, as synced from a PC whose clock is ahead: left
	// out, else no plan would be newer until then.
	write("Ahead.flightplan", base.Add(5*time.Hour))

	newest, err = NewestRoute(dir, recordPath, base.Add(4*time.Hour))
	if err != nil || !newest.Equal(base.Add(3*time.Hour)) {
		t.Errorf("ahead: %v, %v", newest, err)
	}

	_, err = NewestRoute(filepath.Join(dir, "gone"), recordPath, base)
	if err == nil {
		t.Error("no folder: no error")
	}
}

// KeepChanges copies FileName, as the pilot changed it since it was
// written, to KeptName, of the plan written or another, at the time the
// pilot saved it, recorded as written here, named after its routes, its
// alternate withheld as FileName's: not before the first import, nor of
// a file unchanged, nor of one that is a link, see TestKeepChangesLink.
func TestKeepChanges(t *testing.T) {
	t.Parallel()

	var writer Writer

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.Alternate == nil {
		t.Fatalf("%v, alternate %v", err, p.Alternate)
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
	if !r.own(kept, info, func(fs.FileInfo) bool { return false }) ||
		nameIn(t, recordPath, kept) != routeName(p)+" (your changes)" {
		t.Errorf("record %+v", r)
	}

	// Its alternate withheld, as FileName's was.
	routes := parsed(t, FlightPlan(p, nil))
	if got := heldIn(t, recordPath, kept, routes); !slices.Equal(got, []int{2}) {
		t.Errorf("withheld %v", got)
	}

	newest, err := NewestRoute(dir, recordPath, time.Now())
	if err != nil || !newest.Equal(saved) {
		t.Errorf("newest %v, %v: the copy, not FileName, is the import's", newest, err)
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

// The names of the copies are told from others'; the record drops its
// oldest files to fit, the copies after the others, the newest never.
func TestKeptInRecord(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		kept bool
	}{
		{KeptName, true},
		{keptName(2), true},
		{keptName(maxKept), true},
		{"SimBrief (your changes 1).flightplan", false},
		{"SimBrief (your changes 02).flightplan", false},
		{"SimBrief (your changes 100).flightplan", false},
		{"SimBrief (your changes2).flightplan", false},
		{"SimBrief (your changes x).flightplan", false},
		{FileName, false},
	} {
		if got := isKept(filepath.Join("Routes", tc.name)); got != tc.kept {
			t.Errorf("%s: %v", tc.name, got)
		}
	}

	// Two files of these alternates are more than the record holds, one
	// is less.
	pos := flightplan.Position(50, 7)
	big := slices.Repeat([]string{pos}, maxRecordFile*2/3/(len(pos)+8))

	r := record{Files: []recorded{
		{Path: "Routes/" + KeptName, SHA256: "2"},
		{Path: "Routes/Old.flightplan", SHA256: "1", Alternate: big},
		{Path: "Routes/Older.flightplan", SHA256: "3", Alternate: big},
		{Path: "Routes/" + FileName, SHA256: "4"},
	}}

	b, err := r.fitted()
	if err != nil {
		t.Fatal(err)
	}

	var got record

	err = json.Unmarshal(b, &got)
	if err != nil {
		t.Fatal(err)
	}

	paths := make([]string, 0, len(got.Files))
	for _, e := range got.Files {
		paths = append(paths, e.Path)
	}

	if !slices.Equal(paths, []string{
		"Routes/" + KeptName, "Routes/Older.flightplan", "Routes/" + FileName,
	}) {
		t.Errorf("kept %q", paths)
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
		err := save(dir, []byte(text), nil, name, name, recordPath, testutil.Log(t), write)
		if err != nil {
			t.Fatal(err)
		}
	}

	saveText("first", "SimBrief EDDK-EDLN", record.write)

	calls := 0

	saveText("second", "SimBrief EDDK-EDDP", func(r record, path string) error {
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

	saveText("third", "SimBrief EDDK-EDDL", record.write)

	if got := testutil.ReadFile(t, dir, KeptName); got != "mine" {
		t.Errorf("kept %q", got)
	}

	if got := nameIn(t, recordPath, filepath.Join(dir, KeptName)); got !=
		"SimBrief EDDK-EDDP (your changes)" {
		t.Errorf("named %q", got)
	}
}

// While the record is there but can't be read, it isn't known whether
// the pilot changed the file: nothing is kept, saved, nor told of the
// pilot's newest route, each ErrRecord; once it can be, all are. One that
// is none for good, corrupt or a folder, holds up no save; the file, which
// may hold the pilot's changes, is kept first even then.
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

	_, _, err = RouteInfo(recordPath, path, nil)
	if !errors.Is(err, ErrRecord) {
		t.Errorf("route info: %v", err)
	}

	_, err = NewestRoute(dir, recordPath, time.Now().Add(time.Hour))
	if !errors.Is(err, ErrRecord) {
		t.Errorf("newest route: %v", err)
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

// nameIn is the name RouteInfo tells of the routes of the file at path,
// as the record at recordPath has them.
func nameIn(t *testing.T, recordPath, path string) string {
	t.Helper()

	name, _, err := RouteInfo(recordPath, path, nil)
	if err != nil {
		t.Fatal(err)
	}

	return name
}

// heldIn are the numbers of the routes, those of the file at path, that
// RouteInfo withholds as its plan's alternate, as the record at
// recordPath has it.
func heldIn(t *testing.T, recordPath, path string, routes []flightplan.Route) []int {
	t.Helper()

	_, held, err := RouteInfo(recordPath, path, routes)
	if err != nil {
		t.Fatal(err)
	}

	return held
}
