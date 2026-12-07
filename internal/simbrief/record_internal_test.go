package simbrief

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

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
		r = r.add(filepath.Join(dir, "SimBrief EDDF-EGLL "+strconv.Itoa(i)+ext),
			[]byte(strconv.Itoa(i)), alternate)
	}

	return r
}

// A record of long alternates is written of its newest files only, as
// many as are read back: never one too large to read, which would lose
// them all, the import's files then never replaced, nor their alternates
// withheld.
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
	// replaced and its alternate withheld still.
	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	for range 2 {
		name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
		if err != nil || name != fileBase(p)+ext {
			t.Fatalf("saved %q, %v", name, err)
		}
	}

	path := filepath.Join(dir, fileBase(p)+ext)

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

		name, err := Save(dir, testPlan(t), nil, nil, nil, recordPath, l)
		if err != nil {
			t.Fatalf("%s: saved %q, %v", tc.name, name, err)
		}

		if logged := strings.Contains(out.String(), "can't be read"); logged != tc.logged {
			t.Errorf("%s: logged %q", tc.name, out.String())
		}

		r, err := loadRecord(recordPath)
		if err != nil || len(r.Files) != 1 || filepath.Base(r.Files[0].Path) != name {
			t.Errorf("%s: record %+v, %v", tc.name, r, err)
		}
	}
}
