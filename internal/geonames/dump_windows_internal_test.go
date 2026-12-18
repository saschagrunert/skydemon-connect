//go:build windows

package geonames

import (
	"errors"
	"io/fs"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A download another program holds for a moment, e.g. a virus scanner
// checking it, is read all the same, also where it can be opened but not
// read meanwhile; one held for longer is a *fs.PathError, see zipErr.
func TestReadZipWhileInUse(t *testing.T) {
	t.Parallel()

	path := writeZip(t, zipOf(t, "AT.txt", village("Moosbichl", 47.23456, 13.34567)))

	letGo := testutil.Hold(t, path)
	timer := time.AfterFunc(200*time.Millisecond, letGo)

	defer timer.Stop()

	dump, err := ReadZip(path, "AT")
	if err != nil || len(dump.Places) != 1 {
		t.Errorf("%+v, %v", dump, err)
	}

	testutil.Hold(t, path)

	_, err = ReadZip(path, "AT")
	if _, ok := errors.AsType[*fs.PathError](err); !ok {
		t.Errorf("held: %v", err)
	}
}
