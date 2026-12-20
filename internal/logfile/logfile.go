// Package logfile keeps the app's log files: a fresh log each start, the
// two before kept aside, one in %LOCALAPPDATA% while another copy has the
// log open, see OpenAside, one kept of a run that stopped unexpectedly,
// one of a copy that ends at once with something to say, and the logs
// appended to as an update is installed.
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
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	stem = "SkyDemonConnect"
	// Name is the log.
	Name = stem + ".log"
	// Previous is the log before, which the next start moves Name to.
	Previous = "SkyDemonConnect.previous.log"
	// Older is the log before Previous, which the next start moves
	// Previous to, dropping the one it held. removeOld leaves it, as
	// isOwn doesn't take its name.
	Older = "SkyDemonConnect.previous-2.log"
	// Other is the log of a copy that ends at once with something to
	// say, e.g. a wrong option in exe.xml, replaced each time: it never
	// moves the main log aside, which the copy running may have, or of a
	// crash the next start is to tell; at most maxOther of it.
	Other    = "SkyDemonConnect.other.log"
	maxOther = 64 << 10
	// Crash keeps a copy of the log of a run that stopped
	// unexpectedly, which the next starts move on to Older and drop.
	Crash = "SkyDemonConnect.crash.log"
	// logMode is the logs' permission elsewhere. Windows ignores it but
	// for its write bit: a new log takes the permissions its folder
	// passes on, e.g. one next to an exe directly under D:\ is readable
	// by every user of the PC.
	logMode = 0o640
	// ByeLine ends the log of a run that ended as it should; maxCrash
	// bounds the log read for it, and of a longer one, the end read,
	// crashTail, holds it, as a panic's stack.
	ByeLine   = "bye"
	maxCrash  = 64 << 20
	crashTail = 4 << 20
	// SessionEndLine is logged as Windows ends the session, which may end
	// the process before ByeLine: a log with it ended as it should too.
	SessionEndLine = "session: Windows ends the session"
	// updateLine starts the updater's lines, which say e.g. why an update
	// wasn't installed: past maxLog too, see capped.
	updateLine = "update: "
	// swappedLine starts the last line of the log of a copy of v0.6.1-3
	// and the builds of main after it, before this one, that installed an
	// update: it ended without ByeLine.
	swappedLine = updateLine + "swapped in "
	// flags are the log's line prefix: date and time.
	flags = log.Ldate | log.Ltime
	// oldAge is when a per-process log of an earlier version is cleaned
	// up, see removeOld.
	oldAge = 7 * 24 * time.Hour
	// maxLog bounds the log a File writes to, e.g. of a run that logs the
	// same error for days: within maxCrash, so that KeepCrash keeps all
	// of it, and then a panic's stack too. Past it, truncatedLine is
	// logged, once, and then only the updater's lines and those that
	// tell how the run ended, see capped.
	maxLog        = 32 << 20
	truncatedLine = "log: this log reached 32 MiB: the next lines are left out, but the " +
		"updater's and how this run ends"
	// linePrefix is how flags start a line, for truncatedLine.
	linePrefix = "2006/01/02 15:04:05 "
)

// errNotLog is a log before that isn't a file, e.g. a link.
var errNotLog = errors.New("not a file")

// isFile reports whether info, of Lstat, is of a file: not a folder,
// nor a link, which may lead elsewhere, e.g. one another user put where
// the log goes. Any other file is: OneDrive's files, e.g., are reparse
// points, which Go reports as irregular.
func isFile(info fs.FileInfo) bool {
	return !info.IsDir() && info.Mode()&fs.ModeSymlink == 0
}

// Opened is a log OpenAside opened: File, nil without one; Busy, why the
// log couldn't be started afresh in the folder tried, see isBusy, nil
// else; Rotated: the log before was moved aside as Previous, see rotate.
type Opened struct {
	File    *os.File
	Busy    error
	Rotated bool
}

// OpenAside starts a fresh log in the first of dirs it can write to,
// keeping the previous run's there as Previous and the one before as
// Older, and returns it; without any, its File is nil, and then logging
// is discarded rather than stopping the app. A log busy in a folder, see
// isBusy, is left alone, and this start logs in aside instead, the
// user's own folder, or in none without it: not in the next of dirs,
// which may be one another user can read and put a link in, taken only
// when the first can't be written to at all. One held for a moment, e.g.
// by a virus scanner, is waited for, see fileio.Rename.
func OpenAside(aside string, dirs ...string) Opened {
	return openWith(fileio.Rename, aside, dirs...)
}

// openWith is OpenAside with rename, see rotate, replaced in tests.
func openWith(rename func(from, to string) error, aside string, dirs ...string) Opened {
	for _, d := range dirs {
		if os.MkdirAll(d, fileio.DirMode) != nil {
			continue
		}

		opened, err := createIn(d, rename)
		if err == nil {
			return opened
		}

		if !isBusy(err) {
			continue
		}

		if aside != "" && os.MkdirAll(aside, fileio.DirMode) == nil {
			opened, _ = createIn(aside, rename)
		}

		// Unless the log is in the same folder after all, as the busy one
		// was let go of meanwhile.
		if opened.File == nil || !strings.EqualFold(filepath.Clean(aside), filepath.Clean(d)) {
			opened.Busy = err
		}

		return opened
	}

	return Opened{File: nil, Busy: nil, Rotated: false}
}

// createIn is createWith in dir, which then is cleaned of the
// per-process logs of earlier versions, see removeOld.
func createIn(dir string, rename func(from, to string) error) (Opened, error) {
	opened, err := createWith(dir, rename)
	if err == nil {
		removeOld(dir, time.Now().Add(-oldAge))
	}

	return opened, err
}

// isBusy reports whether err, why the log couldn't be started afresh,
// is likely of another copy: one that has the log open, which Windows
// doesn't let move, or just created it; not a folder or file this user
// may not change, e.g. a read-only folder or another user's log, see
// rotate.
func isBusy(err error) bool { return !errors.Is(err, fs.ErrPermission) }

// createWith creates the log in dir, with rename, see rotate. The
// previous log is moved aside and a new one created exclusively; if
// either fails, the error says why. The log is appended to, also by this
// process: another copy may append to it too, e.g. the old one while an
// update hands over, see File.Reopen, whose lines this one's next don't
// overwrite then.
func createWith(dir string, rename func(from, to string) error) (Opened, error) {
	const create = os.O_CREATE | os.O_WRONLY | os.O_EXCL | os.O_APPEND

	err := rotate(dir, rename)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return Opened{File: nil, Busy: nil, Rotated: false}, err
	}

	//nolint:forbidigo // a write, no read
	f, err2 := os.OpenFile(filepath.Join(dir, Name), create, logMode)
	if err2 != nil {
		return Opened{File: nil, Busy: nil, Rotated: false}, err2
	}

	return Opened{File: f, Busy: nil, Rotated: err == nil}, nil
}

// rotate moves, if there is a log in dir, Previous on to Older,
// dropping the one Older held, and then the log to Previous, with
// rename. The error is the log's move's: nil if it is Previous now.
//
// A start ended between the moves, or that finds the log busy, has only
// moved Previous on early: the next start still leaves the last three
// runs. Two starts at the same moment, in two Windows sessions, may drop
// Older, or not tell of a crash.
//
// If Older is held open, e.g. by a viewer, Previous stays, and the log
// replaces it. If Previous is held open, both stay; Windows then refuses
// the log's move with access denied, which isBusy doesn't take for busy,
// so the error is Previous's own move's.
//
// A rename moves a link itself, never what it links to.
func rotate(dir string, rename func(from, to string) error) error {
	path := filepath.Join(dir, Name)
	prev := filepath.Join(dir, Previous)

	_, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return err
	}

	moved := rename(prev, filepath.Join(dir, Older))

	err = rename(path, prev)
	if errors.Is(err, fs.ErrPermission) && moved != nil &&
		!errors.Is(moved, fs.ErrNotExist) {
		err = moved
	}

	return err
}

// BusyText is what the log of a process that couldn't start Name
// afresh in the first folder says why, as busy has it, of the file whose
// move or creation failed, e.g. Previous, held open by a viewer, see
// rotate: the one a move's error names, else Name, the only file
// createWith looks at or creates.
func BusyText(busy error) string {
	failed := Name
	if link, ok := errors.AsType[*os.LinkError](busy); ok {
		failed = filepath.Base(link.Old)
	}

	if failed != Name {
		return fmt.Sprintf("log: %s couldn't be moved aside, so %s couldn't be started afresh "+
			"there, and this copy logs here: %v", failed, Name, busy)
	}

	return fmt.Sprintf("log: %s couldn't be started afresh there, so this copy logs here: %v",
		Name, busy)
}

// Writef writes one line, formatted, as Other in the first of dirs it
// can, replacing the one there, and reports whether it could: for a copy
// that ends at once with something to say. It is written whole or not at
// all, see fileio.Write; a link of that name is replaced by the file,
// not written through. A line longer than maxOther is cut short, at a
// character's start.
func Writef(dirs []string, format string, args ...any) bool {
	line := time.Now().AppendFormat(nil, linePrefix)
	line = fmt.Appendf(line, format, args...)

	if cut := maxOther - 1; len(line) > cut {
		for cut > 0 && !utf8.RuneStart(line[cut]) {
			cut--
		}

		line = line[:cut]
	}

	line = append(line, '\n')

	for _, d := range dirs {
		if os.MkdirAll(d, fileio.DirMode) == nil &&
			fileio.Write(filepath.Join(d, Other), line) == nil {
			return true
		}
	}

	return false
}

// isOwn reports whether name is that of a process's own log,
// SkyDemonConnect.<pid>.log, which earlier versions wrote while another
// copy had the log open, not e.g. a log kept for a bug report under
// another name.
func isOwn(name string) bool {
	pid, ok := strings.CutPrefix(name, stem+".")
	if !ok {
		return false
	}

	pid, ok = strings.CutSuffix(pid, ".log")
	if !ok {
		return false
	}

	_, err := strconv.Atoi(pid)

	return err == nil
}

// appendFirst opens Name in the first of dirs it can, to append to, and
// returns a logger to it and how to close it, see File: for
// -finish-update, which adds to the log of the copy that started it.
// Without any, its logger discards.
func appendFirst(dirs ...string) (*log.Logger, func()) {
	for _, d := range dirs {
		//nolint:forbidigo // an append, no read
		f, err := os.OpenFile(filepath.Join(d, Name), os.O_APPEND|os.O_CREATE|os.O_WRONLY,
			logMode)
		if err == nil {
			return appended(f)
		}
	}

	return newLogger(nil), func() {}
}

// AppendIn opens the log at path to append to, if it is one of the
// logs of dirs, the main one, or a process's own of an earlier version,
// as the journal names the one of the copy that installed an update, or
// else as appendFirst.
func AppendIn(path string, dirs ...string) (*log.Logger, func()) {
	name := filepath.Base(path)
	if path != "" && slices.Contains(dirs, filepath.Dir(path)) &&
		(strings.EqualFold(name, Name) || isOwn(name)) {
		//nolint:forbidigo // an append, no read
		f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, logMode)
		if err == nil {
			return appended(f)
		}
	}

	return appendFirst(dirs...)
}

// appended is a logger to f, opened to append to, and how to close it,
// see File.
func appended(f *os.File) (*log.Logger, func()) {
	file := Attach(f)

	return file.Logger(), file.Close
}

// File is a log a panic's stack goes to as well: the GUI subsystem has no
// standard error to print it to. Close ends it with ByeLine and lets go
// of every handle of it, so that the next start, or an update's new
// version, can move it aside; Reopen opens it again to append to, for
// the same logger.
type File struct {
	l    *log.Logger
	f    *os.File
	path string
}

// Attach is the File of f, opened to write to; nil for none, whose logger
// discards. Its logger writes up to maxLog to it, see capped.
func Attach(f *os.File) *File {
	file := &File{l: newLogger(nil), f: f, path: ""}
	if f != nil {
		file.path = f.Name()
		file.l.SetOutput(capTo(f))
		CrashTo(f)
	}

	return file
}

// capped writes a log's lines to w until it holds limit bytes, the line
// that gets it there too, then truncatedLine once, and after it only the updater's lines, e.g. of
// -finish-update, and those that tell how the run ended, ByeLine and
// SessionEndLine, which Crashed looks for. A panic's stack goes to the
// file itself, see CrashTo. Its logger writes each line at once, one at
// a time.
type capped struct {
	w           io.Writer
	size, limit int64
	full        bool
}

// capTo is a capped of f, the log, which may hold lines already: e.g.
// one appended to, see File.Reopen. One of limit bytes or more holds
// truncatedLine already, see capped.Write, which isn't logged again.
func capTo(f *os.File) *capped {
	c := &capped{w: f, size: 0, limit: maxLog, full: false}

	info, err := f.Stat()
	if err == nil {
		c.size = info.Size()
		c.full = c.size >= c.limit
	}

	return c
}

func (c *capped) Write(line []byte) (int, error) {
	out := line

	switch {
	case c.full:
		if !passes(line) {
			return len(line), nil
		}
	case c.size+int64(len(line)) < c.limit:
	default:
		// With the line that gets the log to limit, so that a log of limit
		// bytes or more holds it, see capTo: before one that passes, as
		// ByeLine ends the log, else after it.
		c.full = true
		mark := time.Now().AppendFormat(nil, linePrefix)
		mark = append(mark, truncatedLine+"\n"...)

		if passes(line) {
			out = slices.Concat(mark, line)
		} else {
			out = slices.Concat(line, mark)
		}
	}

	n, err := c.w.Write(out)
	c.size += int64(n)

	if err != nil {
		return 0, err
	}

	return len(line), nil
}

// passes reports whether line is logged past limit: the updater's, or
// one that tells how the run ended, ByeLine or SessionEndLine.
func passes(line []byte) bool {
	text := strings.TrimRight(string(line), "\r\n")

	return strings.HasPrefix(text[min(len(text), len(linePrefix)):], updateLine) ||
		strings.HasSuffix(text, " "+ByeLine) || strings.HasSuffix(text, " "+SessionEndLine)
}

// Logger is the logger to the log.
func (lf *File) Logger() *log.Logger { return lf.l }

// Path is the log's, "" for none.
func (lf *File) Path() string { return lf.path }

// Close ends the log with ByeLine, which tells the next start that this
// one ended as it should, and lets go of it, once until Reopen. The
// logger writes nowhere first, so that no line of a goroutine still
// running, e.g. a read that hung and ends now, comes after ByeLine, which
// would tell the next start of a crash.
func (lf *File) Close() {
	if lf.f == nil {
		return
	}

	out := lf.l.Writer()
	lf.l.SetOutput(io.Discard)
	log.New(out, lf.l.Prefix(), lf.l.Flags()).Print(ByeLine)
	closeFile(lf.f)

	lf.f = nil
}

// Reopen opens the log Close closed again, to append to, for the same
// logger. Should that fail, the logger's lines are lost.
func (lf *File) Reopen() {
	if lf.f != nil || lf.path == "" {
		return
	}

	//nolint:forbidigo // an append, no read
	f, err := os.OpenFile(lf.path, os.O_APPEND|os.O_WRONLY, logMode)
	if err != nil {
		return
	}

	lf.f = f
	lf.l.SetOutput(capTo(f))
	CrashTo(f)
}

// CrashTo sends a panic's stack, or a fatal error's, to f, nil for none,
// see debug.SetCrashOutput: the one place the app sets it.
func CrashTo(f *os.File) {
	if f == nil {
		_ = debug.SetCrashOutput(nil, debug.CrashOptions{})

		return
	}

	_ = debug.SetCrashOutput(f, debug.CrashOptions{})
}

// closeFile closes f, the log, and the handle of it the runtime keeps
// for a panic's stack, if any: without, Windows wouldn't let the next
// start move the log aside while this process still runs, e.g. as the
// old copy waits for the new one.
func closeFile(f *os.File) {
	CrashTo(nil)

	_ = f.Close()
}

// KeepCrash keeps a copy of the log before in dir, Previous, as
// Crash, if its run stopped unexpectedly: it has a panic's or a fatal
// error's stack, or doesn't end with ByeLine. Of a log larger than
// maxCrash, e.g. of an earlier version's run that logged the same error
// for days, as this one's stops at maxLog, its end is told so, and kept.
// It returns what to tell then, "" else, and why the copy couldn't be
// written, if so: the note then names Previous, which the next start
// renames. The note doesn't say "last time": a start that doesn't tell
// it may keep it for the next, see notice.Hub.KeepIn.
func KeepCrash(dir string) (string, error) {
	b, crashed := crashedLog(filepath.Join(dir, Previous))
	if !crashed {
		return "", nil
	}

	const stopped = "SkyDemonConnect stopped unexpectedly in an earlier run: please report it with "

	err := fileio.Write(filepath.Join(dir, Crash), b)
	if err != nil {
		return stopped + Previous + ", next to " + Name + "; the next start renames it " +
			Older + ".", err
	}

	return stopped + Crash + ", next to " + Name + ".", nil
}

// crashedLog is the log at path, see readCrash, and whether its run
// stopped unexpectedly, see Crashed: not for one that can't be read.
func crashedLog(path string) ([]byte, bool) {
	b, err := readCrash(path)

	return b, err == nil && Crashed(b)
}

// readCrash reads the log at path, of a run before, whole, or of one
// larger than maxCrash its end, see readTail: one known to be that large
// isn't read up to maxCrash first, only to be found so. Anything but a
// file, see isFile, is not read.
func readCrash(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}

	if !isFile(info) {
		return nil, fmt.Errorf("%s: %w", path, errNotLog)
	}

	if info.Size() > maxCrash {
		return readTail(path, crashTail)
	}

	b, err := fileio.ReadFileAtMost(path, maxCrash)
	if errors.Is(err, fileio.ErrTooBig) {
		return readTail(path, crashTail)
	}

	return b, err
}

// readTail reads the last n bytes of the file at path, from the start
// of the first whole line in them, after a line telling that the start
// of the log is left out.
func readTail(path string, n int64) ([]byte, error) {
	f, err := fileio.Open(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	info, err := f.Stat()
	if err != nil {
		return nil, err
	}

	start := max(info.Size()-n, 0)

	b, err := fileio.ReadAtMost(io.NewSectionReader(f, start, n), n)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	if start > 0 {
		// Without a newline, all of it is the tail of one long line, kept
		// as it is.
		if _, rest, found := bytes.Cut(b, []byte("\n")); found {
			b = rest
		}

		b = append(fmt.Appendf(nil, "[the log's first %d bytes left out]\n",
			info.Size()-int64(len(b))), b...)
	}

	return b, nil
}

// Crashed reports whether b, a log, is of a run that stopped
// unexpectedly: with a panic's or the runtime's fatal error, or without
// ByeLine at its end, unless Windows ended the session, or a build
// before this one ended so as it installed an update, see swappedLine.
// An empty log is of a start that didn't get far enough to write, which
// says nothing.
func Crashed(b []byte) bool {
	text := strings.TrimRight(string(b), "\r\n")
	if text == "" {
		return false
	}

	ended := false

	for line := range strings.SplitSeq(text, "\n") {
		line = strings.TrimRight(line, "\r")

		switch {
		case strings.HasPrefix(line, "panic: "), strings.HasPrefix(line, "fatal error: "):
			return true
		case strings.HasSuffix(line, " "+SessionEndLine):
			ended = true
		}
	}

	last := strings.TrimRight(text[strings.LastIndexByte(text, '\n')+1:], "\r")

	return !ended && !strings.HasSuffix(last, " "+ByeLine) &&
		!strings.Contains(last, " "+swappedLine)
}

// newLogger returns a logger writing to f, a log, or one that discards
// its output when f is nil.
func newLogger(f *os.File) *log.Logger {
	if f == nil {
		return log.New(io.Discard, "", flags)
	}

	return log.New(f, "", flags)
}

// removeOld deletes the per-process logs in dir, which earlier versions
// wrote while the log was busy, that weren't written since before: to be
// dropped a release or two after v0.9.1, once those are gone. The folder
// is listed rather than globbed: its path may hold pattern characters,
// as "D:\MSFS [2024]\SkyDemonConnect" does.
func removeOld(dir string, before time.Time) {
	entries, _ := os.ReadDir(dir)

	for _, entry := range entries {
		name := entry.Name()
		if !isOwn(name) {
			continue
		}

		p := filepath.Join(dir, name)

		info, err := os.Stat(p)
		if err == nil && info.ModTime().Before(before) {
			_ = os.Remove(p)
		}
	}
}
