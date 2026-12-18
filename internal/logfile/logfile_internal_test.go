package logfile

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// openLog is OpenAside without aside: a log busy in a folder is left
// alone, and this start logs in none.
func openLog(dirs ...string) Opened { return openWith(os.Rename, "", dirs...) }

// writeLog writes text to the log openLog opens in dir and returns its
// path.
func writeLog(t *testing.T, dir, text string) string {
	t.Helper()

	f := openLog(dir).File
	if f == nil {
		t.Fatal("no log")
	}

	newLogger(f).Print(text)

	_ = f.Close()

	return f.Name()
}

// What another process appends to the log, e.g. the old copy while an
// update hands over, isn't overwritten by this one's next lines.
func TestOpenLogAppends(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	opened := openLog(dir)
	if opened.File == nil {
		t.Fatal("no log")
	}

	defer func() { _ = opened.File.Close() }()

	path := filepath.Join(dir, Name)
	write := func(f *os.File, line string) {
		t.Helper()

		_, err := f.WriteString(line)
		if err != nil {
			t.Fatal(err)
		}
	}

	write(opened.File, "new copy\n")

	other, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, logMode)
	if err != nil {
		t.Fatal(err)
	}

	write(other, "old copy\n")
	_ = other.Close()

	write(opened.File, "new copy again\n")

	if got := testutil.ReadFile(t, dir, Name); got != "new copy\nold copy\nnew copy again\n" {
		t.Errorf("log %q", got)
	}
}

func TestOpenLog(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	if path := writeLog(t, dir, "first run"); path != filepath.Join(dir, Name) {
		t.Fatalf("log %q", path)
	}

	// The second start keeps the first one's log.
	path := writeLog(t, dir, "second run")

	prev, err := os.ReadFile(filepath.Join(dir, Previous))
	if err != nil || !strings.HasSuffix(string(prev), " first run\n") {
		t.Errorf("previous log %q, %v", prev, err)
	}

	cur, err := os.ReadFile(path)
	if err != nil || !strings.HasSuffix(string(cur), " second run\n") {
		t.Errorf("log %q, %v", cur, err)
	}
}

// Each start keeps the logs of the two runs before, as Previous and
// Older, and drops the one before them; nothing else in the folder.
func TestOpenLogKeepsThree(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	others := map[string]string{
		"notes.txt": "mine\n", "SkyDemonConnect.123.log": "another copy's\n", Crash: "a crash\n",
		Other: "a copy that ended at once\n",
	}
	writeLogs(t, dir, others)

	run := func(n int) string { return fmt.Sprintf(" run %d\n", n) }

	for n := 1; n <= 4; n++ {
		writeLog(t, dir, strings.TrimSpace(run(n)))

		for name, of := range map[string]int{Name: n, Previous: n - 1, Older: n - 2} {
			got := testutil.ReadFile(t, dir, name)
			if of >= 1 && !strings.HasSuffix(got, run(of)) || of < 1 && got != "" {
				t.Errorf("start %d: %s %q, want run %d's", n, name, got, of)
			}
		}
	}

	got := dirLogs(t, dir)
	for name := range others {
		if got[name] != others[name] {
			t.Errorf("%s %q, want %q", name, got[name], others[name])
		}

		delete(got, name)
	}

	if names := slices.Sorted(maps.Keys(got)); !slices.Equal(names,
		[]string{Name, Older, Previous}) {
		t.Errorf("logs %q", names)
	}

	if strings.Contains(fmt.Sprint(got), run(1)) {
		t.Errorf("the first run's log kept: %q", got)
	}
}

// Previous moves on to Older before the log moves to Previous: should
// Older be held open, the log replaces Previous, as before Older was
// kept; should Previous, both stay, and the log is busy, also when Windows
// refuses the log's move onto it as denied; in a folder this user may not
// change, it isn't. A busy log, or a start ended between the moves,
// leaves Previous moved on early: the next start keeps the last three
// runs all the same. Without a log, nothing moves.
func TestRotate(t *testing.T) {
	t.Parallel()

	const (
		last   = "the run before\n"
		second = "two runs ago\n"
		third  = "three runs ago\n"
	)

	three := map[string]string{Name: last, Previous: second, Older: third}
	renamed := func(string) func(string, string) error { return os.Rename }
	// denied refuses the log's move, as of another user's log.
	denied := func(dir string) func(string, string) error {
		return func(from, dest string) error {
			if from == filepath.Join(dir, Name) {
				return &os.LinkError{Op: "rename", Old: from, New: dest, Err: os.ErrPermission}
			}

			return os.Rename(from, dest)
		}
	}

	for _, tc := range []struct {
		name   string
		before map[string]string
		in     func(dir string) func(from, to string) error
		want   map[string]string
		// busy is the file the busy error is of, "" if not busy.
		busy    string
		rotated bool
		// next is what the start after leaves, nil for none.
		next map[string]string
	}{
		{
			"older held", three,
			func(dir string) func(string, string) error {
				return heldOpen(filepath.Join(dir, Older))
			},
			map[string]string{Name: "", Previous: last, Older: third},
			"", true, nil,
		},
		{
			"previous held", three,
			func(dir string) func(string, string) error {
				return heldOpen(filepath.Join(dir, Previous))
			},
			three, Name, false, nil,
		},
		{
			"previous held, the log's move denied", three,
			func(dir string) func(string, string) error {
				held := heldOpen(filepath.Join(dir, Previous))

				return func(from, dest string) error {
					if from == filepath.Join(dir, Name) {
						return &os.LinkError{Op: "rename", Old: from, New: dest, Err: os.ErrPermission}
					}

					return held(from, dest)
				}
			},
			three, Previous, false, nil,
		},
		{
			"not permitted", three,
			func(string) func(string, string) error {
				return func(from, dest string) error {
					return &os.LinkError{Op: "rename", Old: from, New: dest, Err: os.ErrPermission}
				}
			},
			three, "-", false, nil,
		},
		{
			"the log's move denied", three, denied,
			map[string]string{Name: last, Older: second},
			"-", false, nil,
		},
		{
			"no previous, the log's move denied",
			map[string]string{Name: last, Older: third},
			denied,
			map[string]string{Name: last, Older: third},
			"-", false, nil,
		},
		{
			"log busy", three,
			func(dir string) func(string, string) error {
				return heldOpen(filepath.Join(dir, Name))
			},
			map[string]string{Name: last, Older: second},
			Name, false,
			map[string]string{Name: "", Previous: last, Older: second},
		},
		{
			"ended between the moves",
			map[string]string{Name: last, Older: second},
			renamed,
			map[string]string{Name: "", Previous: last, Older: second},
			"", true, nil,
		},
		{
			"no log",
			map[string]string{Previous: second, Older: third},
			renamed,
			map[string]string{Name: "", Previous: second, Older: third},
			"", false, nil,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			writeLogs(t, dir, tc.before)

			opened, err := createWith(dir, tc.in(dir))
			if opened.File != nil {
				_ = opened.File.Close()
			}

			switch got := dirLogs(t, dir); {
			case !maps.Equal(got, tc.want) || opened.Rotated != tc.rotated:
				t.Errorf("logs %q, rotated %v; want %q", got, opened.Rotated, tc.want)
			case tc.busy == "" && (err != nil || opened.File == nil):
				t.Errorf("log %+v, %v", opened, err)
			case tc.busy == "-" && (opened.File != nil || err == nil || isBusy(err)):
				t.Errorf("log %+v, %v, want not busy", opened, err)
			case tc.busy != "" && tc.busy != "-" && (opened.File != nil ||
				!errors.Is(err, errHeld) || !isBusy(err) ||
				!strings.HasPrefix(err.Error(), "rename "+filepath.Join(dir, tc.busy)+" ")):
				t.Errorf("log %+v, %v, want busy of %s", opened, err, tc.busy)
			}

			if tc.next == nil {
				return
			}

			opened = openLog(dir)
			if opened.File == nil || !opened.Rotated || opened.Busy != nil {
				t.Fatalf("next: log %+v", opened)
			}

			_ = opened.File.Close()

			if got := dirLogs(t, dir); !maps.Equal(got, tc.next) {
				t.Errorf("next: logs %q, want %q", got, tc.next)
			}
		})
	}
}

// A link where a log before goes is replaced, not written through, as
// the logs are moved by name.
func TestRotateLink(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	target := filepath.Join(t.TempDir(), "elsewhere.txt")

	err := os.WriteFile(target, []byte("not the log's\n"), 0o600)
	if err == nil {
		err = os.Symlink(target, filepath.Join(dir, Older))
	}

	if err != nil {
		t.Skip("no links here:", err)
	}

	writeLogs(t, dir, map[string]string{Name: "the run before\n", Previous: "two runs ago\n"})

	opened := openLog(dir)
	if opened.File == nil || !opened.Rotated {
		t.Fatalf("log %+v", opened)
	}

	_ = opened.File.Close()

	got, err := os.ReadFile(target)
	if err != nil || string(got) != "not the log's\n" {
		t.Errorf("written through the link: %q %v", got, err)
	}

	info, err := os.Lstat(filepath.Join(dir, Older))
	if err != nil || !info.Mode().IsRegular() ||
		testutil.ReadFile(t, dir, Older) != "two runs ago\n" {
		t.Errorf("older log %v %v", info, err)
	}
}

func TestOpenLogFallback(t *testing.T) {
	t.Parallel()

	// A file where the folder should be: no log can go there, on any OS
	// and as any user, which a read-only folder doesn't give.
	readOnly := filepath.Join(t.TempDir(), "not-a-folder")

	err := os.WriteFile(readOnly, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	fallback := t.TempDir()

	opened := openLog(readOnly, fallback)
	f := opened.File

	if f == nil || f.Name() != filepath.Join(fallback, Name) || opened.Busy != nil {
		t.Errorf("log %+v, want it in the fallback", opened)
	}

	if f != nil {
		_ = f.Close()
	}

	f = openLog(readOnly).File
	if f != nil {
		t.Errorf("log %q without a writable folder", f.Name())
	}

	newLogger(f).Print("discarded")
}

// BusyText names the file whose move or creation failed: the log, or
// Previous, held open, e.g. by a viewer, see rotate.
func TestBusyText(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	afresh := "log: " + Name + " couldn't be started afresh there, so this copy logs here: "
	previous := "log: " + Previous + " couldn't be moved aside, so " + Name + " couldn't be " +
		"started afresh there, and this copy logs here: "

	for _, tc := range []struct {
		busy error
		want string
	}{
		{
			&os.LinkError{Op: "rename", Old: filepath.Join(dir, Name), New: "x", Err: errHeld},
			afresh,
		},
		{
			&os.LinkError{Op: "rename", Old: filepath.Join(dir, Previous), New: "x", Err: errHeld},
			previous,
		},
		{&fs.PathError{Op: "open", Path: filepath.Join(dir, Name), Err: errHeld}, afresh},
		{errHeld, afresh},
	} {
		if got := BusyText(tc.busy); got != tc.want+tc.busy.Error() {
			t.Errorf("%v: %q, want %q", tc.busy, got, tc.want+tc.busy.Error())
		}
	}
}

// errHeld is the error of a move of a file another process has open,
// which Windows refuses.
var errHeld = errors.New("the process cannot access the file")

// heldOpen is os.Rename, but for a move of one of paths, or onto one,
// which fails as one of a file another process has open does on Windows.
func heldOpen(paths ...string) func(from, to string) error {
	return func(from, dest string) error {
		if slices.Contains(paths, from) || slices.Contains(paths, dest) {
			return &os.LinkError{Op: "rename", Old: from, New: dest, Err: errHeld}
		}

		return os.Rename(from, dest)
	}
}

// writeLogs writes each of files in dir, a name to its text.
func writeLogs(t *testing.T, dir string, files map[string]string) {
	t.Helper()

	for name, text := range files {
		testutil.WriteFile(t, filepath.Join(dir, name), text)
	}
}

// dirLogs is what dir holds, a name to its text.
func dirLogs(t *testing.T, dir string) map[string]string {
	t.Helper()

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}

	got := make(map[string]string, len(entries))

	for _, entry := range entries {
		if entry.IsDir() {
			got[entry.Name()] = "a folder"
		} else {
			got[entry.Name()] = testutil.ReadFile(t, dir, entry.Name())
		}
	}

	return got
}

// When the log can't be moved aside, as when another copy in another
// Windows session has it open, it is left alone, and so are the logs
// before: this start logs aside, and in none if the log is busy there
// too, or without aside. The next of dirs, which may be another user's,
// is never taken for a busy log.
func TestOpenLogKeepsBusyLog(t *testing.T) {
	t.Parallel()

	dir, fallback := t.TempDir(), t.TempDir()
	before := map[string]string{
		Name: "another session\n", Previous: "the run before\n", Older: "the one before that\n",
	}
	writeLogs(t, dir, before)

	busy := filepath.Join(dir, Name)

	opened := openWith(heldOpen(busy), fallback, dir)
	if f := opened.File; f == nil || f.Name() != filepath.Join(fallback, Name) ||
		!errors.Is(opened.Busy, errHeld) || opened.Rotated {
		t.Fatalf("log %+v", opened)
	}

	_ = opened.File.Close()

	if text := BusyText(opened.Busy); !strings.Contains(text,
		"log: "+Name+" couldn't be started afresh there, so this copy logs here: ") ||
		!strings.Contains(text, opened.Busy.Error()) {
		t.Errorf("busy %q", text)
	}

	// The run before is moved on early, the one before that dropped, as
	// the next start would.
	want := map[string]string{Name: "another session\n", Older: "the run before\n"}
	if got := dirLogs(t, dir); !maps.Equal(got, want) {
		t.Errorf("logs %q, want %q", got, want)
	}

	opened = openWith(heldOpen(busy, filepath.Join(fallback, Name)), fallback, dir)
	if opened.File != nil || !errors.Is(opened.Busy, errHeld) {
		t.Errorf("both busy: log %+v", opened)
	}

	if got := dirLogs(t, fallback); !maps.Equal(got, map[string]string{Name: ""}) {
		t.Errorf("both busy: the fallback's logs %q", got)
	}

	untrusted := t.TempDir()

	for _, aside := range []string{"", dir, filepath.Join(dir, ".")} {
		opened = openWith(heldOpen(busy), aside, dir, untrusted)
		if opened.File != nil || !errors.Is(opened.Busy, errHeld) {
			t.Errorf("aside %q: log %+v", aside, opened)
		}
	}

	if got := dirLogs(t, untrusted); len(got) != 0 {
		t.Errorf("logs in the next folder: %q", got)
	}
	// Let go of before the start tries aside, the same folder: it logs
	// there, not busy after all.
	held := true
	once := func(from, dest string) error {
		if from == busy && held {
			held = false

			return &os.LinkError{Op: "rename", Old: from, New: dest, Err: errHeld}
		}

		return os.Rename(from, dest)
	}

	opened = openWith(once, dir, dir)
	if opened.File == nil || opened.File.Name() != busy || opened.Busy != nil {
		t.Fatalf("let go of: log %+v", opened)
	}

	_ = opened.File.Close()
}

// A log that can't be moved aside as this user may not, e.g. another
// user's, or in a read-only folder, isn't busy: no other copy is told of
// as the next folder is taken.
func TestOpenLogNotPermitted(t *testing.T) {
	t.Parallel()

	dir, fallback := t.TempDir(), t.TempDir()
	writeLogs(t, dir, map[string]string{Name: "another user's\n"})

	denied := func(from, dest string) error {
		if filepath.Dir(from) == dir {
			return &os.LinkError{Op: "rename", Old: from, New: dest, Err: os.ErrPermission}
		}

		return os.Rename(from, dest)
	}

	opened := openWith(denied, "", dir, fallback)
	if opened.File == nil || opened.File.Name() != filepath.Join(fallback, Name) ||
		opened.Busy != nil {
		t.Errorf("log %+v", opened)
	}

	if opened.File != nil {
		_ = opened.File.Close()
	}
}

// A log another copy created between our move and our create is not
// truncated: the exclusive create fails, and this start logs in the next
// folder.
func TestCreateLogExclusive(t *testing.T) {
	t.Parallel()

	dir, fallback := t.TempDir(), t.TempDir()
	theirs := filepath.Join(dir, Name)

	writeLogs(t, dir, map[string]string{Name: "the run before\n"})

	// The other copy creates its log right after this one moved the log
	// aside: it is there when this one creates its own.
	rename := func(from, dest string) error {
		err := os.Rename(from, dest)
		if err == nil && from == theirs {
			testutil.WriteFile(t, theirs, "other copy\n")
		}

		return err
	}

	opened := openWith(rename, fallback, dir)
	if opened.File == nil {
		t.Fatal("no log")
	}

	_ = opened.File.Close()

	if opened.File.Name() != filepath.Join(fallback, Name) ||
		!errors.Is(opened.Busy, fs.ErrExist) {
		t.Errorf("log %+v, want one in the fallback", opened)
	}

	got, err := os.ReadFile(theirs)
	if err != nil || string(got) != "other copy\n" {
		t.Errorf("the other copy's log: %q, %v", got, err)
	}
}

// Writef writes its line as Other in the first folder it can, replacing
// the one there, at most maxOther of it, and never touches the logs: not
// the one of the copy running, which it would move aside, nor those
// before, whose crash the next start tells; nor creates the log, which
// the copy that runs then couldn't start.
func TestWritef(t *testing.T) {
	t.Parallel()

	notADir := filepath.Join(t.TempDir(), "file")
	testutil.WriteFile(t, notADir, "")

	dir := t.TempDir()
	logs := map[string]string{
		Name: "the copy running\n", Previous: "a crashed run\n", Older: "older\n",
	}
	writeLogs(t, dir, logs)

	for _, line := range []string{"first", "second"} {
		if !Writef([]string{notADir, dir}, "line %s", line) {
			t.Fatalf("%s: not written", line)
		}
	}

	got := dirLogs(t, dir)
	if other := got[Other]; !strings.HasSuffix(other, " line second\n") ||
		strings.Count(other, "\n") != 1 {
		t.Errorf("other %q", other)
	}

	delete(got, Other)

	if !maps.Equal(got, logs) {
		t.Errorf("logs %q, want %q", got, logs)
	}

	empty := t.TempDir()
	if !Writef([]string{empty}, "%s", strings.Repeat("x", 2*maxOther)) {
		t.Fatal("not written")
	}

	if got := dirLogs(t, empty); len(got) != 1 || len(got[Other]) != maxOther {
		t.Errorf("logs of %d bytes: %v", len(got[Other]), slices.Collect(maps.Keys(got)))
	}

	if Writef([]string{notADir}, "x") {
		t.Error("written without a folder")
	}
}

// Writef replaces a link of Other's name, not writing through it.
func TestWritefLink(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	target := filepath.Join(t.TempDir(), "elsewhere.txt")

	err := os.WriteFile(target, []byte("not the log's\n"), 0o600)
	if err == nil {
		err = os.Symlink(target, filepath.Join(dir, Other))
	}

	if err != nil {
		t.Skip("no links here:", err)
	}

	if !Writef([]string{dir}, "mine") {
		t.Fatal("not written")
	}

	got, err := os.ReadFile(target)
	if err != nil || string(got) != "not the log's\n" {
		t.Errorf("written through the link: %q %v", got, err)
	}

	info, err := os.Lstat(filepath.Join(dir, Other))
	if err != nil || !info.Mode().IsRegular() {
		t.Errorf("other log %v %v", info, err)
	}
}

// A start cleans the folder it logs in of the per-process logs of earlier
// versions, see removeOld.
func TestOpenLogRemovesOld(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	week := time.Now().Add(-oldAge - time.Hour)
	testutil.WriteFileAt(t, filepath.Join(dir, "SkyDemonConnect.123.log"), "old\n", week)

	opened := openLog(dir)
	if opened.File == nil {
		t.Fatal("no log")
	}

	_ = opened.File.Close()

	if got := dirLogs(t, dir); !maps.Equal(got, map[string]string{Name: ""}) {
		t.Errorf("logs %q", got)
	}
}

// Writef cuts a line longer than maxOther short at a character's start.
func TestWritefCutsAtRune(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	if !Writef([]string{dir}, "%s", strings.Repeat("ä", maxOther)) {
		t.Fatal("not written")
	}

	got := testutil.ReadFile(t, dir, Other)
	if !utf8.ValidString(got) || len(got) > maxOther || len(got) < maxOther-4 ||
		!strings.HasSuffix(got, "ä\n") {
		t.Errorf("%d bytes, valid %v", len(got), utf8.ValidString(got))
	}
}

// Per-process logs are cleaned up after a week; the current and the two
// before are not, nor a log kept under another name; also in a folder whose
// name holds pattern characters.
func TestRemoveOldLogs(t *testing.T) {
	t.Parallel()

	for _, folder := range []string{"logs", "MSFS [2024]"} {
		dir := filepath.Join(t.TempDir(), folder)

		err := os.Mkdir(dir, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		week := time.Now().Add(-oldAge - time.Hour)
		kept := "SkyDemonConnect.crash-2026-05.log"

		for _, name := range []string{
			"SkyDemonConnect.123.log", "SkyDemonConnect.456.log", Previous, Older, Name, kept,
			Other,
		} {
			p := filepath.Join(dir, name)

			err := os.WriteFile(p, nil, 0o600)
			if err != nil {
				t.Fatal(err)
			}

			if name != "SkyDemonConnect.456.log" {
				err = os.Chtimes(p, week, week)
				if err != nil {
					t.Fatal(err)
				}
			}
		}

		removeOld(dir, time.Now().Add(-oldAge))

		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}

		left := make([]string, 0, len(entries))
		for _, entry := range entries {
			left = append(left, entry.Name())
		}

		want := []string{
			"SkyDemonConnect.456.log", kept, Name, Other, Older, Previous,
		} // sorted
		if !slices.Equal(left, want) {
			t.Errorf("%s: left %q, want %q", folder, left, want)
		}
	}
}

// A start tells whether it moved a log before aside.
func TestOpenLogRotated(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	for _, want := range []bool{false, true} {
		opened := openLog(dir)
		if opened.File == nil || opened.Rotated != want {
			t.Errorf("rotated %v, want %v", opened.Rotated, want)
		}

		if opened.File != nil {
			_ = opened.File.Close()
		}
	}
}

// A log with a panic's or fatal error's stack, or without ByeLine at its
// end, is of a run that stopped unexpectedly; an empty one, or one that
// ended as it should, isn't.
func TestCrashed(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		text string
		want bool
	}{
		{"", false},
		{"2026/12/02 10:00:00 start\n2026/12/02 10:01:00 bye\n", false},
		{"2026/12/02 10:00:00 start\r\n2026/12/02 10:01:00 bye\r\n", false},
		{"2026/12/02 10:00:00 start\n", true},
		{"2026/12/02 10:00:00 start\npanic: boom\n\ngoroutine 1 [running]:\n", true},
		{"2026/12/02 10:00:00 start\nfatal error: concurrent map writes\n", true},
		{"2026/12/02 10:00:00 start\npanic: boom\n2026/12/02 10:01:00 bye\n", true},
		{"2026/12/02 10:00:00 the route is called bye\n2026/12/02 10:00:01 goodbye\n", true},
		// Windows ended the session, which may end the process before
		// the shutdown's lines are done.
		{"2026/12/02 10:00:00 start\n2026/12/02 10:00:01 " + SessionEndLine +
			"\n2026/12/02 10:00:01 feed: stopping\n", false},
		{"2026/12/02 10:00:00 start\n2026/12/02 10:00:01 " + SessionEndLine +
			"\npanic: boom\n", true},
		// The log of a copy of the builds of main before this one, which
		// ended without ByeLine as it installed an update.
		{"2026/12/02 10:00:00 SkyDemonConnect v0.6.1-3-gb8c2f24 starting ()\n" +
			"2026/12/02 10:00:05 update: swapped in v0.7.0: replaced SimConnect.dll " +
			"SkyDemonConnect.exe, added none, the old files kept with .old until it runs; " +
			"starting C:\\SkyDemonConnect\\SkyDemonConnect.exe \n", false},
		{"2026/12/02 10:00:05 update: swapped in v0.7.0: …\n2026/12/02 10:00:06 later\n", true},
	} {
		text, want := tc.text, tc.want
		if got := Crashed([]byte(text)); got != want {
			t.Errorf("%q: %v, want %v", text, got, want)
		}
	}
}

// The log of a run that stopped unexpectedly is kept as Crash, which
// the next start doesn't replace, and the start tells of it; one that
// ended as it should is told of no more.
func TestKeepCrashLog(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	testutil.WriteFile(t, filepath.Join(dir, Previous), "2026/12/02 10:00:00 start\npanic: boom\n")

	note, err := KeepCrash(dir)
	if !strings.Contains(note, Crash) || err != nil {
		t.Errorf("note %q, %v", note, err)
	}

	if got := testutil.ReadFile(t, dir, Crash); got != "2026/12/02 10:00:00 start\npanic: boom\n" {
		t.Errorf("crash log %q", got)
	}

	prev := filepath.Join(dir, Previous)
	testutil.WriteFile(t, prev, "2026/12/02 10:00:00 start\n2026/12/02 10:00:01 bye\n")

	note, err = KeepCrash(dir)
	if note != "" || err != nil || testutil.ReadFile(t, dir, Crash) == "" {
		t.Errorf("note %q, %v", note, err)
	}

	note, err = KeepCrash(t.TempDir())
	if note != "" || err != nil {
		t.Errorf("no log: %q, %v", note, err)
	}
}

// A crash whose log can't be kept as Crash, e.g. as a folder is in the
// way, is told with Previous, and why.
func TestKeepCrashNotWritten(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	testutil.WriteFile(t, filepath.Join(dir, Previous), "2026/12/02 10:00:00 start\npanic: boom\n")

	err := os.MkdirAll(filepath.Join(dir, Crash, "x"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	note, err := KeepCrash(dir)
	if err == nil || !strings.Contains(note, Previous) || strings.Contains(note, Crash) ||
		strings.Contains(note, "last time") {
		t.Errorf("note %q, %v", note, err)
	}
}

// fileInfo is an fs.FileInfo of mode.
type fileInfo struct {
	fs.FileInfo

	mode fs.FileMode
}

func (fi fileInfo) Mode() fs.FileMode { return fi.mode }

func (fi fileInfo) IsDir() bool { return fi.mode.IsDir() }

// A log before is a file unless it is a folder or a link: one Go reports
// as irregular, e.g. OneDrive's reparse points, is.
func TestIsFile(t *testing.T) {
	t.Parallel()

	for mode, want := range map[fs.FileMode]bool{
		0: true, fs.ModeIrregular: true, fs.ModeDir: false, fs.ModeSymlink: false,
	} {
		if got := isFile(fileInfo{FileInfo: nil, mode: mode}); got != want {
			t.Errorf("%v: %v, want %v", mode, got, want)
		}
	}
}

// A log before that isn't a file, e.g. a link another user put where
// the log goes, isn't read through, nor kept as Crash.
func TestKeepCrashLink(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	target := filepath.Join(t.TempDir(), "secret.txt")

	err := os.WriteFile(target, []byte("panic: not the log's\n"), 0o600)
	if err == nil {
		err = os.Symlink(target, filepath.Join(dir, Previous))
	}

	if err != nil {
		t.Skip("no links here:", err)
	}

	if note, _ := KeepCrash(dir); note != "" || testutil.ReadFile(t, dir, Crash) != "" {
		t.Errorf("note %q, crash log %q", note, testutil.ReadFile(t, dir, Crash))
	}
}

// A log larger than maxCrash is told by its end: kept from its first
// whole line there, as it says, with a panic's stack; not without one,
// ending as it should.
func TestKeepCrashLong(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, end string
		kept      bool
	}{
		{"panic", "2026/12/02 10:00:00 still\npanic: boom\n", true},
		{"bye", "2026/12/02 10:00:00 still\n2026/12/02 10:00:01 bye\n", false},
	} {
		dir := t.TempDir()
		prev := filepath.Join(dir, Previous)

		// Sparse where it can be: maxCrash bytes of a line, then the end.
		f, err := os.Create(prev)
		if err == nil {
			_, err = f.WriteString("2026/12/02 09:00:00 start\n")
		}

		if err == nil {
			err = f.Truncate(maxCrash)
		}

		if err == nil {
			_, err = f.WriteAt([]byte("\n"+tc.end), maxCrash)
		}

		if err == nil {
			err = f.Close()
		}

		if err != nil {
			t.Fatal(err)
		}

		note, _ := KeepCrash(dir)
		if (note != "") != tc.kept {
			t.Errorf("%s: note %q", tc.name, note)
		}

		if !tc.kept {
			continue
		}

		want := fmt.Sprintf("[the log's first %d bytes left out]\n%s", maxCrash+1, tc.end)

		if got := testutil.ReadFile(t, dir, Crash); got != want {
			t.Errorf("%s: crash log of %d bytes, %q, want %q", tc.name, len(got),
				got[:min(len(got), 80)], want)
		}
	}
}

// appendFirst adds to the log, made if needed, in the first folder it can.
func TestAppendLog(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	testutil.WriteFile(t, filepath.Join(dir, Name), "before\n")

	l, closeLog := appendFirst(filepath.Join(dir, "missing"), dir)
	l.Print("after")
	closeLog()

	if got := testutil.ReadFile(t, dir, Name); !strings.HasPrefix(got, "before\n") ||
		!strings.Contains(got, " after\n") || !strings.HasSuffix(got, " bye\n") {
		t.Errorf("log %q", got)
	}

	l, closeLog = appendFirst()
	l.Print("nowhere")
	closeLog()
}

// A File ends its log with ByeLine once as it closes it, adds to the log
// it closed again, whichever it was, and lets go of it each time.
func TestFile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	own := filepath.Join(dir, "SkyDemonConnect.123.log")
	testutil.WriteFile(t, own, "own\n")
	testutil.WriteFile(t, filepath.Join(dir, Name), "main\n")

	f, err := os.OpenFile(own, os.O_APPEND|os.O_WRONLY, logMode)
	if err != nil {
		t.Fatal(err)
	}

	logFile := Attach(f)
	logFile.Logger().Print("first")
	logFile.Close()
	logFile.Close()
	logFile.Reopen()
	logFile.Logger().Print("again")
	logFile.Close()

	got := testutil.ReadFile(t, dir, "SkyDemonConnect.123.log")
	if logFile.Path() != own || !strings.HasPrefix(got, "own\n") ||
		strings.Count(got, " bye\n") != 2 || !strings.HasSuffix(got, " bye\n") ||
		!strings.Contains(got, " first\n") ||
		strings.Index(got, " first\n") > strings.Index(got, " again\n") ||
		testutil.ReadFile(t, dir, Name) != "main\n" {
		t.Errorf("log:\n%s", got)
	}

	// Let go of: it can be moved aside, once a virus scanner did too.
	err = fileio.Rename(own, filepath.Join(dir, Previous))
	if err != nil {
		t.Error(err)
	}

	// Closed and gone, it isn't made again.
	logFile.Close()
	logFile.Reopen()

	_, err = os.Stat(own)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("made again: %v", err)
	}

	// Without a log, nothing is written, nor opened again.
	none := Attach(nil)
	none.Logger().Print("nowhere")
	none.Close()
	none.Reopen()

	if none.Path() != "" {
		t.Errorf("path %q", none.Path())
	}
}

// writerFunc is a writer of its function.
type writerFunc func([]byte) (int, error)

func (w writerFunc) Write(b []byte) (int, error) { return w(b) }

// As Close writes ByeLine, the logger already writes nowhere: a line of a
// goroutine still running, e.g. a read that hung and ends now, can't come
// after ByeLine, before the file is closed, which would tell the next
// start of a crash. Asked while ByeLine is written, the logger's writer is
// io.Discard, not still the file's, busy with ByeLine.
func TestCloseDiscardsFirst(t *testing.T) {
	t.Parallel()

	f, err := os.Create(filepath.Join(t.TempDir(), "SkyDemonConnect.1.log"))
	if err != nil {
		t.Fatal(err)
	}

	logFile := Attach(f)

	var during io.Writer

	logFile.Logger().SetOutput(writerFunc(func(b []byte) (int, error) {
		if bytes.Contains(b, []byte(ByeLine)) {
			got := make(chan io.Writer, 1)

			go func() { got <- logFile.Logger().Writer() }()

			select {
			case during = <-got:
			case <-time.After(time.Second):
				// Still busy with ByeLine: a line would follow it.
			}
		}

		return len(b), nil
	}))

	logFile.Close()

	if during != io.Discard {
		t.Errorf("logger writes to %v as ByeLine is written", during)
	}
}

// A log is written up to its limit, then told so, once, and then only
// the updater's lines and how the run ended: that it did as it should, or
// Windows ended the session, so that the next start doesn't take it for a
// crash.
func TestCapped(t *testing.T) {
	t.Parallel()

	var out bytes.Buffer

	c := &capped{w: &out, size: 0, limit: 100, full: false}
	l := log.New(c, "", flags)

	for range 10 {
		l.Print("0123456789")
	}

	l.Print(SessionEndLine)
	l.Print("more")
	l.Print("update: not installed")
	l.Print("log: update: left out")
	l.Print(ByeLine)

	got := out.String()
	lines := strings.Split(strings.TrimSuffix(got, "\n"), "\n")

	if len(lines) != 8 || strings.Count(got, " 0123456789\n") != 4 ||
		!strings.HasSuffix(lines[4], " "+truncatedLine) ||
		!strings.HasSuffix(lines[5], " "+SessionEndLine) ||
		!strings.HasSuffix(lines[6], " update: not installed") ||
		!strings.HasSuffix(lines[7], " "+ByeLine) || Crashed(out.Bytes()) {
		t.Errorf("log:\n%s", got)
	}

	if !strings.Contains(truncatedLine, fmt.Sprintf(" %d MiB:", maxLog>>20)) {
		t.Errorf("%q doesn't tell maxLog", truncatedLine)
	}

	// A short line after a long one that got the log past limit is left
	// out too.
	out.Reset()

	c = &capped{w: &out, size: 90, limit: 100, full: false}
	l = log.New(c, "", flags)
	l.Print(strings.Repeat("x", 400))
	l.Print("short")

	if lines = strings.Split(out.String(), "\n"); len(lines) != 3 ||
		!strings.HasSuffix(lines[0], strings.Repeat("x", 400)) ||
		!strings.HasSuffix(lines[1], " "+truncatedLine) || !c.full {
		t.Errorf("log:\n%s", out.String())
	}

	// A line that passes is told left out of the lines after it too.
	out.Reset()

	c = &capped{w: &out, size: 90, limit: 100, full: false}
	log.New(c, "", flags).Print(ByeLine)

	if lines = strings.Split(out.String(), "\n"); len(lines) != 3 ||
		!strings.HasSuffix(lines[0], " "+truncatedLine) || !strings.HasSuffix(lines[1], " bye") {
		t.Errorf("log:\n%s", out.String())
	}
}

// A File's log that gets full, e.g. one appended to, gets no more lines
// but the one that tells so, the updater's, and ByeLine as it closes;
// opened again, it isn't told so again.
func TestFileCapped(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, Name)

	// Sized before it's opened to append to: Windows doesn't let a file
	// opened so be truncated.
	err := os.WriteFile(path, nil, logMode)
	if err == nil {
		err = os.Truncate(path, maxLog-1)
	}

	var f *os.File
	if err == nil {
		f, err = os.OpenFile(path, os.O_APPEND|os.O_WRONLY, logMode)
	}

	if err != nil {
		t.Fatal(err)
	}

	logFile := Attach(f)
	logFile.Logger().Print("left out")
	logFile.Logger().Print("left out too")
	logFile.Close()
	logFile.Reopen()
	logFile.Logger().Print("left out again")
	logFile.Close()

	l, closeLog := AppendIn(path, dir)
	l.Print("left out once more")
	l.Print("update: not installed")
	closeLog()

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	tail := string(b[maxLog-1:])
	if lines := strings.Split(tail, "\n"); len(lines) != 7 ||
		!strings.HasSuffix(lines[0], " left out") ||
		!strings.HasSuffix(lines[1], " "+truncatedLine) || !strings.HasSuffix(lines[2], " bye") ||
		!strings.HasSuffix(lines[3], " bye") ||
		!strings.HasSuffix(lines[4], " update: not installed") ||
		!strings.HasSuffix(lines[5], " bye") {
		t.Errorf("after %d bytes: %q", maxLog-1, tail)
	}
}

// The end of a log is read from its first whole line; one without a
// newline in it is a long line's end, read as it is.
func TestReadTail(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	for _, tc := range []struct{ text, want string }{
		{"0123456789", "[the log's first 6 bytes left out]\n6789"},
		{"01234\n6789", "[the log's first 6 bytes left out]\n6789"},
		{"0123456\n89", "[the log's first 8 bytes left out]\n89"},
		{"012", "012"},
	} {
		path := filepath.Join(dir, "log")
		testutil.WriteFile(t, path, tc.text)

		got, err := readTail(path, 4)
		if err != nil || string(got) != tc.want {
			t.Errorf("%q: %q, %v, want %q", tc.text, got, err, tc.want)
		}
	}
}

// closeFile lets go of the log, also of the runtime's handle for a
// panic's stack: the next start can move it aside.
func TestCloseFile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	f := openLog(dir).File
	if f == nil {
		t.Fatal("no log")
	}

	CrashTo(f)
	closeFile(f)

	err := os.Rename(filepath.Join(dir, Name), filepath.Join(dir, Previous))
	if err != nil {
		t.Error(err)
	}
}
