package simbrief

import (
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
		err := Save(dir, p, nil, recordPath, testutil.Log(t))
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

	if held := Withheld(recordPath, path, parsed(t, data)); !slices.Equal(held, []int{2}) {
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

		err := Save(dir, testPlan(t), nil, recordPath, l)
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

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	p := testPlan(t)
	p.ID = "196259292"
	path := filepath.Join(dir, FileName)

	if Edited(dir, recordPath, p) {
		t.Error("edited before the first import")
	}

	err := Save(dir, p, nil, recordPath, testutil.Log(t))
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

	err = Save(dir, p, nil, recordPath, testutil.Log(t))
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

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	p := testPlan(t)
	p.ID = "196259292"
	path := filepath.Join(dir, FileName)

	err := Save(dir, p, nil, recordPath, testutil.Log(t))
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

	if Save(dir, &newer, nil, recordPath, testutil.Log(t)) == nil {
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
