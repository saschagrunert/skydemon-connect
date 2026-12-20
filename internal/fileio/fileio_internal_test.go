package fileio

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

var errOther = errors.New("other")

var errBusy = errors.New("busy")

// Replacing a file another program has open is retried for a while.
func TestReplaceRetries(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		fails int
		err   error
		calls int
	}{
		{"works", 0, nil, 1},
		{"busy for a moment", 3, nil, 4},
		{"busy for too long", replaceTries + 5, errBusy, replaceTries},
		{"another error", 1, errOther, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			calls, slept := 0, time.Duration(0)
			rename := func(string, string) error {
				calls++
				if calls <= tc.fails {
					if errors.Is(tc.err, errOther) {
						return errOther
					}

					return errBusy
				}

				return nil
			}

			err := replace("a", "b", replaceTries, rename,
				func(err error) bool { return errors.Is(err, errBusy) },
				func(d time.Duration) { slept += d })
			if !errors.Is(err, tc.err) || calls != tc.calls {
				t.Errorf("err %v after %d calls, want %v after %d", err, calls, tc.err, tc.calls)
			}

			if slept > time.Second {
				t.Errorf("waited %v", slept)
			}
		})
	}
}

func TestWriteFileCleansUp(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	target := filepath.Join(dir, "exe.xml")

	err := os.Mkdir(target, 0o750) // the rename onto a directory fails
	if err != nil {
		t.Fatal(err)
	}

	err = Write(target, []byte("x"))
	if err == nil {
		t.Fatal("writing over a directory succeeded")
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("temp file left behind: %v %v", entries, err)
	}
}

func TestReadAtMost(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		in   string
		want error
	}{
		{"", nil},
		{"abcd", nil},
		{"abcde", ErrTooBig},
	} {
		b, err := ReadAtMost(strings.NewReader(tc.in), 4)
		if !errors.Is(err, tc.want) || (err == nil && string(b) != tc.in) {
			t.Errorf("%q: %q, %v", tc.in, b, err)
		}
	}
}

// What Write writes is all there, readable by others, with no file left
// next to it.
func TestWrite(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "plan.gfp")

	for _, text := range []string{"first", "second"} {
		err := Write(path, []byte(text))
		if err != nil {
			t.Fatal(err)
		}

		b, err := os.ReadFile(path)
		if err != nil || string(b) != text {
			t.Errorf("holds %q, %v", b, err)
		}
	}

	info, err := os.Stat(path)
	if err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != Mode) {
		t.Errorf("mode %v, %v", info.Mode(), err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("files left: %v, %v", entries, err)
	}
}

// WriteDated writes as Write does, the file modified at the time given,
// replacing one there; no file is left next to it.
func TestWriteDated(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "route.flightplan")
	modified := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)

	for _, text := range []string{"first", "second"} {
		err := WriteDated(path, []byte(text), modified)
		if err != nil {
			t.Fatal(err)
		}

		b, err := os.ReadFile(path)
		if err != nil || string(b) != text {
			t.Errorf("holds %q, %v", b, err)
		}
	}

	info, err := os.Stat(path)
	if err != nil || !info.ModTime().Equal(modified) {
		t.Errorf("modified %v, %v", info, err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("files left: %v, %v", entries, err)
	}
}

// WriteNew writes a file that isn't there, and not one that is, which
// Write then replaces: also one WriteNew made, as a second import
// replaces the first's file. No new file is left behind.
func TestWriteNewThenWrite(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "route.flightplan")

	err := WriteNew(path, []byte("new"))
	if err != nil {
		t.Fatal(err)
	}

	err = WriteNew(path, []byte("newer"))
	if !errors.Is(err, fs.ErrExist) {
		t.Errorf("again: %v", err)
	}

	b, err := os.ReadFile(path)
	if err != nil || string(b) != "new" {
		t.Errorf("file %q, %v", b, err)
	}

	err = Write(path, []byte("replaced"))
	if err != nil {
		t.Fatal(err)
	}

	b, err = os.ReadFile(path)
	if err != nil || string(b) != "replaced" {
		t.Errorf("replaced %q, %v", b, err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("files %v, %v", entries, err)
	}

	err = WriteNew(filepath.Join(dir, "gone", "x"), []byte("x"))
	if err == nil {
		t.Error("no folder: no error")
	}
}

// A staged file is written in full before it is put at its path, where it
// replaces no file, also one made in between; remove leaves nothing
// beside the file.
func TestStaged(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "route.flightplan")

	f, err := newStaged(path, []byte("new"))
	if err != nil {
		t.Fatal(err)
	}

	temps, err := filepath.Glob(filepath.Join(dir, "route.flightplan.*"+tempExt))
	if err != nil || len(temps) != 1 {
		t.Fatalf("new files %q, %v", temps, err)
	}

	b, err := os.ReadFile(temps[0])
	if err != nil || string(b) != "new" {
		t.Errorf("before it is put: %q, %v", b, err)
	}

	err = os.WriteFile(path, []byte("other"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = f.placeAt(f.path)
	if !errors.Is(err, fs.ErrExist) {
		t.Errorf("over another: %v", err)
	}

	err = os.Remove(path)
	if err != nil {
		t.Fatal(err)
	}

	err = f.placeAt(f.path)
	if err != nil {
		t.Fatal(err)
	}

	f.remove()

	b, err = os.ReadFile(path)
	if err != nil || string(b) != "new" {
		t.Errorf("file %q, %v", b, err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("files %v, %v", entries, err)
	}

	_, err = newStaged(filepath.Join(dir, "gone", "x"), []byte("x"))
	if err == nil {
		t.Error("no folder: no error")
	}
}

// A staged file written once is put at the first of the names tried that is
// free, beside the taken ones, which keep what they hold, and is there
// only, once removed.
func TestStagedPlaceAt(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	for _, name := range []string{"route.pln", "route (2).pln"} {
		err := os.WriteFile(filepath.Join(dir, name), []byte(name), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	f, err := newStaged(filepath.Join(dir, "route.pln"), []byte("new"))
	if err != nil {
		t.Fatal(err)
	}

	placed := ""

	for name := range Copies("route", ".pln") {
		err = f.placeAt(filepath.Join(dir, name))
		if !errors.Is(err, fs.ErrExist) {
			placed = name

			break
		}
	}

	f.remove()

	if err != nil || placed != "route (3).pln" {
		t.Fatalf("placed at %q, %v", placed, err)
	}

	for name, want := range map[string]string{
		"route.pln": "route.pln", "route (2).pln": "route (2).pln", placed: "new",
	} {
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(b) != want {
			t.Errorf("%s: %q, %v, want %q", name, b, err, want)
		}
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 3 {
		t.Errorf("files %v, %v", entries, err)
	}
}

// ReadFileAtMost reads a file of up to n bytes; its errors name the file,
// one too large ErrTooBig. ReadRegularFileAtMost reads none through a
// link, nor a folder. Their Once variants read as they do.
func TestReadFileAtMost(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	small, large := filepath.Join(dir, "small"), filepath.Join(dir, "large")

	for path, text := range map[string]string{small: "abcd", large: "abcde"} {
		err := os.WriteFile(path, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	link := filepath.Join(dir, "link")
	linked := os.Symlink(small, link) == nil

	for _, tc := range []struct {
		name, path string
		regular    bool
		want       string
		err        error
	}{
		{name: "small", path: small, want: "abcd"},
		{name: "small, regular", path: small, regular: true, want: "abcd"},
		{name: "large", path: large, err: ErrTooBig},
		{name: "large, regular", path: large, regular: true, err: ErrTooBig},
		{name: "missing", path: filepath.Join(dir, "x"), err: fs.ErrNotExist},
		{name: "missing, regular", path: filepath.Join(dir, "x"), regular: true, err: fs.ErrNotExist},
		{name: "folder, regular", path: dir, regular: true, err: ErrNotRegular},
		{name: "link", path: link, want: "abcd"},
		{name: "link, regular", path: link, regular: true, err: ErrNotRegular},
	} {
		if tc.path == link && !linked {
			continue
		}

		reads := map[string]func(string, int64) ([]byte, error){
			"": ReadFileAtMost, ", once": ReadFileAtMostOnce,
		}
		if tc.regular {
			reads = map[string]func(string, int64) ([]byte, error){
				"": ReadRegularFileAtMost, ", once": ReadRegularFileAtMostOnce,
			}
		}

		for variant, read := range reads {
			b, err := read(tc.path, 4)
			if !errors.Is(err, tc.err) || string(b) != tc.want {
				t.Errorf("%s%s: %q, %v, want %q, %v", tc.name, variant, b, err, tc.want, tc.err)
			}

			if err != nil && !strings.Contains(err.Error(), tc.path) {
				t.Errorf("%s%s: %v doesn't name the file", tc.name, variant, err)
			}
		}
	}
}

// The reads and opens that wait try again while a file is in use, here
// missing as in use, until it no longer is, and for about a second at
// most; any other error ends them at once.
func TestWhileInUseReads(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "user-simbrief.txt")
	missing := func(err error) bool { return errors.Is(err, fs.ErrNotExist) }
	read := func() ([]byte, error) { return ReadFileAtMostOnce(path, 16) }

	slept := 0

	b, err := whileInUse(read, missing, func(time.Duration) {
		slept++
		if slept == 2 {
			err := os.WriteFile(path, []byte("pilot"), 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}
	})
	if err != nil || string(b) != "pilot" || slept != 2 {
		t.Errorf("in use for a moment: %q, %v, slept %d", b, err, slept)
	}

	var waited time.Duration

	b, err = whileInUse(func() ([]byte, error) { return ReadFileAtMostOnce(path+"x", 16) },
		missing, func(d time.Duration) { waited += d })
	if !errors.Is(err, fs.ErrNotExist) || len(b) != 0 || waited > time.Second {
		t.Errorf("in use for too long: %q, %v, waited %v", b, err, waited)
	}

	slept = 0

	b, err = whileInUse(func() ([]byte, error) { return ReadFileAtMostOnce(path, 2) },
		missing, func(time.Duration) { slept++ })
	if !errors.Is(err, ErrTooBig) || len(b) != 0 || slept != 0 {
		t.Errorf("another error: %q, %v, slept %d", b, err, slept)
	}
}

// Open, OpenIn and OpenFS open a file for reading, and return another
// error than one of a file in use at once, naming the file.
func TestOpen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := os.WriteFile(filepath.Join(dir, "route.flightplan"), []byte("route"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = root.Close() }()

	for name, open := range map[string]func(string) (fs.File, error){
		"Open":     func(n string) (fs.File, error) { return Open(filepath.Join(dir, n)) },
		"OpenOnce": func(n string) (fs.File, error) { return OpenOnce(filepath.Join(dir, n)) },
		"OpenIn":   func(n string) (fs.File, error) { return OpenIn(root, n) },
		"OpenFS":   func(n string) (fs.File, error) { return OpenFS(os.DirFS(dir), n) },
	} {
		f, err := open("route.flightplan")
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}

		b, err := ReadAtMost(f, 16)
		_ = f.Close()

		if err != nil || string(b) != "route" {
			t.Errorf("%s: %q, %v", name, b, err)
		}

		_, err = open("gone.flightplan")
		if !errors.Is(err, fs.ErrNotExist) || !strings.Contains(err.Error(), "gone.flightplan") {
			t.Errorf("%s of none: %v", name, err)
		}
	}
}

// A regular file swapped for another between its look and its open,
// e.g. for a link to another file, is read from none: ErrNotRegular.
func TestReadRegularSwapped(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path, other := filepath.Join(dir, "file"), filepath.Join(dir, "other")

	for p, text := range map[string]string{path: "mine", other: "theirs"} {
		err := os.WriteFile(p, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	b, err := readRegular(path, 16, func() {
		err := os.Remove(path)
		if err == nil {
			err = os.Rename(other, path)
		}

		if err != nil {
			t.Fatal(err)
		}
	})
	if !errors.Is(err, ErrNotRegular) || len(b) != 0 {
		t.Errorf("%q, %v", b, err)
	}
}

// ReadRegularWhileBusy reads a file busy for a moment once it no longer
// is, here missing as busy, and tells another error at once, a link one,
// and one busy for too long after about a second.
func TestReadRegularWhileBusy(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "route.flightplan")
	missing := func(err error) bool { return errors.Is(err, fs.ErrNotExist) }

	slept := 0

	b, err := readRegularWhileBusy(path, 16, missing, func(time.Duration) {
		slept++
		if slept == 2 {
			err := os.WriteFile(path, []byte("mine"), 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}
	})
	if err != nil || string(b) != "mine" || slept != 2 {
		t.Errorf("busy for a moment: %q, %v, slept %d", b, err, slept)
	}

	link := filepath.Join(dir, "link")
	if os.Symlink(path, link) == nil {
		slept = 0

		b, err = readRegularWhileBusy(link, 16, missing, func(time.Duration) { slept++ })
		if !errors.Is(err, ErrNotRegular) || len(b) != 0 || slept != 0 {
			t.Errorf("link: %q, %v, slept %d", b, err, slept)
		}
	}

	var waited time.Duration

	b, err = readRegularWhileBusy(filepath.Join(dir, "gone"), 16, missing,
		func(d time.Duration) { waited += d })
	if !errors.Is(err, fs.ErrNotExist) || len(b) != 0 || waited > time.Second {
		t.Errorf("busy for too long: %q, %v, waited %v", b, err, waited)
	}

	b, err = ReadRegularWhileBusy(path, 16)
	if err != nil || string(b) != "mine" {
		t.Errorf("of the system's busy: %q, %v", b, err)
	}
}

// A failed write's new file, still open after the tries of the write, is
// tried the rest of Write's in the background: WriteOnce doesn't wait,
// nor leaves a file for each of its caller's retries.
func TestRemoveNew(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name         string
		errs         []error
		tries        int
		calls, waits int
		spawned      bool
	}{
		{"removed", []error{nil}, 1, 1, 0, false},
		{"another error", []error{errOther}, 1, 1, 0, false},
		{"busy, once", []error{errBusy, nil}, 1, 2, 1, true},
		{"busy for too long, once", nil, 1, replaceTries, replaceTries - 1, true},
		{"busy for too long", nil, replaceTries, replaceTries, replaceTries - 1, false},
	} {
		calls, waits, spawned := 0, 0, false
		remove := func(string) error {
			calls++
			if calls <= len(tc.errs) {
				return tc.errs[calls-1]
			}

			return errBusy
		}

		removeNew("x.tmp", tc.tries, remove,
			func(err error) bool { return errors.Is(err, errBusy) },
			func(time.Duration) { waits++ },
			func(f func()) {
				if calls != tc.tries {
					t.Errorf("%s: in the background after %d calls", tc.name, calls)
				}

				spawned = true

				f()
			})

		if calls != tc.calls || waits != tc.waits || spawned != tc.spawned {
			t.Errorf("%s: %d calls, %d waits, in the background %v", tc.name, calls, waits, spawned)
		}
	}
}

// The new file is removed also while another program has it open for a
// moment, but not forever, nor after another error. Tried once, as by
// WriteOnce, it isn't waited for.
func TestRemoveTemp(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name         string
		errs         []error
		tries        int
		calls, waits int
	}{
		{"removed", []error{nil}, replaceTries, 1, 0},
		{"gone", []error{fs.ErrNotExist}, replaceTries, 1, 0},
		{"busy for a moment", []error{errBusy, errBusy, nil}, replaceTries, 3, 2},
		{"another error", []error{errOther}, replaceTries, 1, 0},
		{"busy for too long", nil, replaceTries, replaceTries, replaceTries - 1},
		{"busy, once", nil, 1, 1, 0},
	} {
		calls, waits := 0, 0
		remove := func(string) error {
			calls++
			if calls <= len(tc.errs) {
				return tc.errs[calls-1]
			}

			return errBusy
		}

		removeTemp("x.tmp", tc.tries, remove,
			func(err error) bool { return errors.Is(err, errBusy) },
			func(time.Duration) { waits++ })

		if calls != tc.calls || waits != tc.waits {
			t.Errorf("%s: %d calls, %d waits", tc.name, calls, waits)
		}
	}
}

// A file being written of a kept one is named by it, a number and .tmp,
// as temp names it.
func TestIsTemp(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		want bool
	}{
		{"AT.bin.gz.123.tmp", true},
		{"airports_DE.json.gz.456.tmp", false},
		{"AT.bin.gz", false},
		{"AT.bin.gz.tmp1", false},
		{"notes.tmp", false},
		{"AT.bin.gz.123.tmp.x", false},
		{"AT.bin.gz..tmp", false},
		{".bin.gz.1.tmp", true},
	} {
		if got := IsTemp(tc.name, ".bin.gz"); got != tc.want {
			t.Errorf("%s: %v", tc.name, got)
		}
	}
}

// WhileInUse returns at once what isn't of a file in use: none, a file
// not there and one that may not be read, so that they hold up no start.
func TestIsFile(t *testing.T) {
	t.Parallel()

	for mode, want := range map[fs.FileMode]bool{
		0o600:                         true,
		fs.ModeIrregular | 0o600:      true,
		fs.ModeSymlink:                false,
		fs.ModeDir | 0o700:            false,
		fs.ModeDir | fs.ModeIrregular: false,
		fs.ModeNamedPipe:              false,
		fs.ModeSocket:                 false,
		fs.ModeDevice:                 false,
	} {
		if got := IsFile(mode); got != want {
			t.Errorf("%s: %v", mode, got)
		}
	}
}

func TestWhileInUse(t *testing.T) {
	t.Parallel()

	for _, want := range []error{nil, fs.ErrNotExist, fs.ErrPermission} {
		calls := 0

		err := WhileInUse(func() error {
			calls++

			return want
		})
		if !errors.Is(err, want) || calls != 1 {
			t.Errorf("%v: %v, %d calls", want, err, calls)
		}
	}
}

// A file whose write and close both fail has the write's error alone, on
// one line, as the log takes it.
func TestWriteTempFirstError(t *testing.T) {
	t.Parallel()

	f, err := os.Create(filepath.Join(t.TempDir(), "file"))
	if err != nil {
		t.Fatal(err)
	}

	_ = f.Close() // so that the write and the close fail

	chmods := 0

	err = writeTemp(f, []byte("data"), func() error {
		chmods++

		return nil
	})
	if !errors.Is(err, os.ErrClosed) || strings.Contains(err.Error(), "\n") ||
		!strings.HasPrefix(err.Error(), "write ") || chmods != 0 {
		t.Errorf("%q, %d chmods", err, chmods)
	}
}
