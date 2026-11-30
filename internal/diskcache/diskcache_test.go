package diskcache_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// A folder keeps a file per key, made with the folder; Prune deletes the
// old ones, the parts of writes left over and what more names, but no
// other files. Without a folder nothing is kept.
func TestDir(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "cache")
	d := diskcache.New(dir, ".bin.gz", 48*time.Hour)

	err := d.Put("AT", []byte("places"))
	if err != nil || !d.Keeps() || d.Path("AT") != filepath.Join(dir, "AT.bin.gz") {
		t.Fatalf("%v, path %s", err, d.Path("AT"))
	}

	now := time.Now()

	for name, age := range map[string]time.Duration{
		"AT.bin.gz":         time.Hour,
		"DE.bin.gz":         72 * time.Hour,
		"IT.bin.gz.123.tmp": 25 * time.Hour,
		"FR.bin.gz.456.tmp": time.Hour,
		"IT-1.zip.part":     time.Hour,
		"notes.txt":         1000 * time.Hour,
	} {
		path := filepath.Join(dir, name)

		err := os.WriteFile(path, nil, 0o600)
		if err == nil {
			err = os.Chtimes(path, now.Add(-age), now.Add(-age))
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	parts := func(name string) (time.Duration, bool) { return 0, strings.HasSuffix(name, ".part") }
	if n := d.Prune(now, parts); n != 3 {
		t.Errorf("%d pruned", n)
	}

	for name, wantGone := range map[string]bool{
		"AT.bin.gz": false, "DE.bin.gz": true, "IT.bin.gz.123.tmp": true,
		"FR.bin.gz.456.tmp": false, "IT-1.zip.part": true, "notes.txt": false,
	} {
		_, err := os.Stat(filepath.Join(dir, name))
		if gone := os.IsNotExist(err); gone != wantGone {
			t.Errorf("%s: gone %v", name, gone)
		}
	}

	none := diskcache.New("", ".bin.gz", time.Hour)
	if none.Keeps() || none.Prune(now, nil) != 0 {
		t.Error("kept without a folder")
	}
}

// Data is read back as gzipped, up to a size.
func TestGzip(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "x.gz")

	zipped, err := diskcache.Gzip([]byte("places"))
	if err == nil {
		err = os.WriteFile(path, zipped, 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	b, err := diskcache.ReadGzip(path, 6)
	if err != nil || string(b) != "places" {
		t.Errorf("%q, %v", b, err)
	}

	_, err = diskcache.ReadGzip(path, 5)
	if !errors.Is(err, fileio.ErrTooBig) {
		t.Errorf("larger: %v", err)
	}

	_, err = diskcache.ReadGzip(filepath.Join(path, "none"), 6)
	if err == nil {
		t.Error("read none")
	}
}

// Fresh is younger than its time, and not ahead of now.
func TestFresh(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		age  time.Duration
		want bool
	}{
		{0, true},
		{time.Hour, true},
		{24 * time.Hour, false},
		{-time.Second, false},
		{-365 * 24 * time.Hour, false},
	} {
		if got := diskcache.Fresh(now.Add(-tc.age), now, 24*time.Hour); got != tc.want {
			t.Errorf("%s old: %v", tc.age, got)
		}
	}
}

// PruneDir deletes the files it is told to keep for less than their age,
// and those it is told to keep for 0, also dated ahead, but not others,
// nor folders, nor files dated ahead, as by a clock that is behind.
func TestPruneDir(t *testing.T) {
	t.Parallel()

	now := time.Now()
	dir := t.TempDir()

	for name, age := range map[string]time.Duration{
		"old.keep":    3 * time.Hour,
		"new.keep":    time.Hour,
		"ahead.keep":  -time.Hour,
		"future.keep": -48 * time.Hour,
		"old.other":   1000 * time.Hour,
		"new.never":   0,
		"ahead.never": -time.Hour,
	} {
		path := filepath.Join(dir, name)

		err := os.WriteFile(path, nil, 0o600)
		if err == nil {
			err = os.Chtimes(path, now.Add(-age), now.Add(-age))
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	err := os.Mkdir(filepath.Join(dir, "old.keep.d"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	keepFor := func(name string) (time.Duration, bool) {
		if strings.HasSuffix(name, ".never") {
			return 0, true
		}

		return 2 * time.Hour, strings.Contains(name, ".keep")
	}

	if n := diskcache.PruneDir(dir, now, keepFor); n != 3 {
		t.Errorf("%d pruned", n)
	}

	for name, wantGone := range map[string]bool{
		"old.keep": true, "new.keep": false, "ahead.keep": false, "future.keep": false,
		"old.other": false, "old.keep.d": false, "new.never": true, "ahead.never": true,
	} {
		_, err := os.Stat(filepath.Join(dir, name))
		if gone := os.IsNotExist(err); gone != wantGone {
			t.Errorf("%s: gone %v", name, gone)
		}
	}

	if diskcache.PruneDir("", now, keepFor) != 0 ||
		diskcache.PruneDir(filepath.Join(dir, "none"), now, keepFor) != 0 {
		t.Error("pruned without a folder")
	}
}
