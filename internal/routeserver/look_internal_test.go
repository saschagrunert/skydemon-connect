package routeserver

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

var errTestRecord = errors.New("record failed")

// Only the record of the file served, unchanged and read with it, failing
// keeps the route chosen: not of one counting as saved at another time,
// which is saved anew. The log says so once, also as the record changes
// while it fails.
func TestRecordFailedOnly(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	record := filepath.Join(t.TempDir(), "record.json")
	several := filepath.Join("..", "flightplan", "testdata", "Kamenz - Rothenburg.flightplan")
	testutil.CopyFile(t, several, filepath.Join(dir, "SimBrief X.flightplan"),
		time.Now().Add(-time.Hour))

	err := os.WriteFile(record, []byte(`{}`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	s := New(&Config{Dir: dir, Log: l, SimBriefRecord: record})
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	was := s.src

	// sight is the file read again, its record of size, failing.
	sight := func(size int64) *sight {
		read := readRoutes{routes: was.routes, recordErr: errTestRecord, info: was.info}
		read.at = time.Now()
		got := &sight{f: was.read, record: file{path: record, size: size}, read: read}
		got.changed = true

		return got
	}

	if len(was.routes) != 3 || was.info == nil {
		t.Fatalf("%d routes read, record %+v", len(was.routes), was.info)
	}

	saved := sight(1)
	saved.f.saved = saved.f.saved.Add(time.Second)

	if recordFailedOnly(saved, &was) {
		t.Error("kept the routes of a file saved anew")
	}

	for size := range int64(2) {
		got := sight(size)
		if !recordFailedOnly(got, &was) {
			t.Fatalf("record of size %d: not kept", size)
		}

		got.keep = true
		s.saw(got)
	}

	if n := strings.Count(out.String(), "kept until the record can be read"); n != 1 ||
		!s.src.recordFailed || len(s.src.routes) != 3 {
		t.Errorf("logged %d times, record failed %t, %d routes:\n%s", n, s.src.recordFailed,
			len(s.src.routes), out)
	}
}
