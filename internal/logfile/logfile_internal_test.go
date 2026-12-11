package logfile

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// writeLog writes text to the log Open opens in dir and returns its
// path.
func writeLog(t *testing.T, dir, text string) string {
	t.Helper()

	f := Open(dir).File
	if f == nil {
		t.Fatal("no log")
	}

	New(f).Print(text)

	_ = f.Close()

	return f.Name()
}

// What another process appends to the log, e.g. the old copy while an
// update hands over, isn't overwritten by this one's next lines.
func TestOpenLogAppends(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	opened := Open(dir)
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

	other, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, Mode)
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

	opened := Open(readOnly, fallback)
	f := opened.File

	if f == nil || f.Name() != filepath.Join(fallback, Name) || opened.Busy != nil {
		t.Errorf("log %+v, want it in the fallback", opened)
	}

	if f != nil {
		_ = f.Close()
	}

	f = Open(readOnly).File
	if f != nil {
		t.Errorf("log %q without a writable folder", f.Name())
	}

	New(f).Print("discarded")
}

// When the previous log can't be moved aside, as when another copy in
// another Windows session has it open, it is left alone: this start logs
// to a file of its own.
func TestOpenLogKeepsBusyLog(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	busy := filepath.Join(dir, Name)

	err := os.WriteFile(busy, []byte("another session\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// A non-empty directory where the previous log would go makes the
	// move fail, as an open file does on Windows.
	err = os.MkdirAll(filepath.Join(dir, Previous, "x"), 0o750)
	if err != nil {
		t.Fatal(err)
	}

	opened := Open(dir)
	if f := opened.File; f == nil || f.Name() == busy || !isPerProcessLog(f.Name()) ||
		opened.Busy == nil {
		t.Fatalf("log %+v", opened)
	}

	_ = opened.File.Close()

	if text := BusyText(opened.Busy); !strings.Contains(text, "log: "+Name+" is in use") ||
		!strings.Contains(text, opened.Busy.Error()) {
		t.Errorf("busy %q", text)
	}

	got, err := os.ReadFile(busy)
	if err != nil || string(got) != "another session\n" {
		t.Errorf("the other log: %q, %v", got, err)
	}
}

// A log another copy created between our move and our create is not
// truncated: the exclusive create fails, and this start gets its own.
func TestCreateLogExclusive(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	theirs := filepath.Join(dir, Name)

	// The move finds nothing, and the other copy creates its log right
	// after: it is there when this one creates its own.
	rename := func(string, string) error {
		err := os.WriteFile(theirs, []byte("other copy\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		return os.ErrNotExist
	}

	opened, err := createWith(dir, rename)
	if err != nil {
		t.Fatal(err)
	}

	_ = opened.File.Close()

	if !isPerProcessLog(opened.File.Name()) || !errors.Is(opened.Busy, fs.ErrExist) {
		t.Errorf("log %+v, want a per-process one", opened)
	}

	got, err := os.ReadFile(theirs)
	if err != nil || string(got) != "other copy\n" {
		t.Errorf("the other copy's log: %q, %v", got, err)
	}
}

// A per-process log left by an exited process whose PID we now have is
// overwritten, not a reason to log elsewhere.
func TestCreateLogReusedPID(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	stale := filepath.Join(dir, fmt.Sprintf("%s.%d.log", stem, os.Getpid()))

	err := os.WriteFile(stale, []byte("a process long gone\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// The main log is busy, so this start needs its own.
	busy := func(string, string) error { return os.ErrPermission }

	opened, err := createWith(dir, busy)
	if err != nil || !errors.Is(opened.Busy, os.ErrPermission) {
		t.Fatal(err, opened.Busy)
	}

	f := opened.File
	_ = f.Close()

	got, err := os.ReadFile(stale)
	if f.Name() != stale || err != nil || len(got) != 0 {
		t.Errorf("log %q, old content %q, %v", f.Name(), got, err)
	}
}

// A start that mustn't touch the main log, e.g. an -auto copy while another
// copy runs, gets one of its own, in the first folder it can write to.
func TestOpenOwnLog(t *testing.T) {
	t.Parallel()

	notADir := filepath.Join(t.TempDir(), "file")

	err := os.WriteFile(notADir, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()

	f := openOwn(notADir, dir)
	if f == nil {
		t.Fatal("no log")
	}

	_ = f.Close()

	if f.Name() != Own(dir) || !isPerProcessLog(f.Name()) {
		t.Errorf("log %q, want %q", f.Name(), Own(dir))
	}

	if f := openOwn(notADir); f != nil {
		t.Errorf("log %q without a writable folder", f.Name())
	}
}

func isPerProcessLog(path string) bool {
	return strings.HasPrefix(filepath.Base(path), stem+".") &&
		filepath.Base(path) != Name && filepath.Base(path) != Previous
}

// Per-process logs are cleaned up after a week; the current and previous
// log are not, nor a log kept under another name; also in a folder whose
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
			"SkyDemonConnect.123.log", "SkyDemonConnect.456.log", Previous, Name, kept,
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

		want := []string{"SkyDemonConnect.456.log", kept, Name, Previous} // sorted
		if !slices.Equal(left, want) {
			t.Errorf("%s: left %q, want %q", folder, left, want)
		}
	}
}

// A process's own log of the name is made anew, not written through: a
// link of that name, e.g. one another user made, leads nowhere.
func TestCreateOwnLogLink(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	target := filepath.Join(t.TempDir(), "elsewhere.txt")

	err := os.WriteFile(target, []byte("not the log's\n"), 0o600)
	if err == nil {
		err = os.Symlink(target, Own(dir))
	}

	if err != nil {
		t.Skip("no links here:", err)
	}

	f, err := createOwn(dir)
	if err != nil {
		t.Fatal(err)
	}

	New(f).Print("mine")
	_ = f.Close()

	got, err := os.ReadFile(target)
	if err != nil || string(got) != "not the log's\n" {
		t.Errorf("written through the link: %q %v", got, err)
	}

	info, err := os.Lstat(Own(dir))
	if err != nil || !info.Mode().IsRegular() {
		t.Errorf("own log %v %v", info, err)
	}
}

// Open tells whether it moved a log before aside.
func TestOpenLogRotated(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	for _, want := range []bool{false, true} {
		opened := Open(dir)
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

	if note := KeepCrash(dir); !strings.Contains(note, Crash) {
		t.Errorf("note %q", note)
	}

	if got := testutil.ReadFile(t, dir, Crash); got != "2026/12/02 10:00:00 start\npanic: boom\n" {
		t.Errorf("crash log %q", got)
	}

	prev := filepath.Join(dir, Previous)
	testutil.WriteFile(t, prev, "2026/12/02 10:00:00 start\n2026/12/02 10:00:01 bye\n")

	if note := KeepCrash(dir); note != "" || testutil.ReadFile(t, dir, Crash) == "" {
		t.Errorf("note %q", note)
	}

	if note := KeepCrash(t.TempDir()); note != "" {
		t.Errorf("no log: %q", note)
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

		note := KeepCrash(dir)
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

	f, err := os.OpenFile(own, os.O_APPEND|os.O_WRONLY, Mode)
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

	// Let go of: it can be moved aside.
	err = os.Rename(own, filepath.Join(dir, Previous))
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
	err := os.WriteFile(path, nil, Mode)
	if err == nil {
		err = os.Truncate(path, maxLog-1)
	}

	var f *os.File
	if err == nil {
		f, err = os.OpenFile(path, os.O_APPEND|os.O_WRONLY, Mode)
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

	f := Open(dir).File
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
