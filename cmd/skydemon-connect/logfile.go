package main

import (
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

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	logStem     = "SkyDemonConnect"
	logName     = logStem + ".log"
	previousLog = "SkyDemonConnect.previous.log"
	// crashLog keeps a copy of the log of a run that stopped
	// unexpectedly, which the next start's previousLog would replace.
	crashLog    = "SkyDemonConnect.crash.log"
	logFileMode = 0o640
	// byeLine ends the log of a run that ended as it should; maxCrashLog
	// bounds the log read for it.
	byeLine     = "bye"
	maxCrashLog = 64 << 20
	// sessionEndLine is logged as Windows ends the session, which may end
	// the process before byeLine: a log with it ended as it should too.
	sessionEndLine = "session: Windows ends the session"
	// swappedLine starts the last line of the log of a copy of v0.6.1-3
	// and the builds of main after it, before this one, that installed an
	// update: it ended without byeLine.
	swappedLine = "update: swapped in "
	// logFlags are the log's line prefix: date and time.
	logFlags = log.Ldate | log.Ltime
	// oldLogAge is when a per-process log is cleaned up.
	oldLogAge = 7 * 24 * time.Hour
)

// openedLog is a log openLog opened: file, nil without one, and busy, why
// it is this process's own rather than logName, nil for logName; rotated:
// the log before was moved aside as previousLog.
type openedLog struct {
	file    *os.File
	busy    error
	rotated bool
}

// openLog starts a fresh log in the first of dirs it can write to, keeping
// the previous run's there as previousLog, and returns it; without any,
// its file is nil, and then logging is discarded rather than stopping the
// app.
func openLog(dirs ...string) openedLog {
	for _, d := range dirs {
		_ = os.MkdirAll(d, dirMode)

		opened, err := createLog(d)
		if err == nil {
			removeOldLogs(d, time.Now().Add(-oldLogAge))

			return opened
		}
	}

	return openedLog{file: nil, busy: nil, rotated: false}
}

// createLog creates the log in dir. The previous log is moved aside and a
// new one created exclusively. If either fails because another copy, e.g.
// in another Windows session, has the log open or just created it, its log
// is left alone and this one gets a log of its own, named after its PID,
// with busy saying why. One of those may be left from an exited process
// whose PID was reused; no running one shares ours, so it is replaced.
func createLog(dir string) (openedLog, error) { return createLogWith(dir, os.Rename) }

// createLogWith is createLog with rename, replaced in tests.
func createLogWith(dir string, rename func(from, to string) error) (openedLog, error) {
	const create = os.O_CREATE | os.O_WRONLY | os.O_EXCL

	path := filepath.Join(dir, logName)

	busy := rename(path, filepath.Join(dir, previousLog))
	if busy == nil || errors.Is(busy, fs.ErrNotExist) {
		f, err := os.OpenFile(path, create, logFileMode)
		if !errors.Is(err, fs.ErrExist) {
			return openedLog{file: f, busy: nil, rotated: busy == nil}, err
		}

		busy = err
	}

	f, err := createOwnLog(dir)

	return openedLog{file: f, busy: busy, rotated: false}, err
}

// busyText is what the log of a process that couldn't start logName
// afresh says why, as busy has it.
func busyText(busy error) string {
	return fmt.Sprintf("log: %s is in use, e.g. by another copy, so this copy logs here: %v",
		logName, busy)
}

// ownLog is the path of this process's own log in dir, which removeOldLogs
// deletes after a week.
func ownLog(dir string) string {
	return filepath.Join(dir, fmt.Sprintf("%s.%d.log", logStem, os.Getpid()))
}

// createOwnLog creates this process's own log in dir, ownLog, anew: one
// an exited process with its PID left, or anything else of the name,
// e.g. a link, is removed first, not written through.
func createOwnLog(dir string) (*os.File, error) {
	const create = os.O_CREATE | os.O_WRONLY | os.O_EXCL

	path := ownLog(dir)

	f, err := os.OpenFile(path, create, logFileMode)
	if !errors.Is(err, fs.ErrExist) {
		return f, err
	}

	err = os.Remove(path)
	if err != nil {
		return nil, err
	}

	return os.OpenFile(path, create, logFileMode)
}

// isOwnLog reports whether name is that of a process's own log,
// SkyDemonConnect.<pid>.log, not e.g. a log kept for a bug report under
// another name.
func isOwnLog(name string) bool {
	pid, ok := strings.CutPrefix(name, logStem+".")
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

// openOwnLog opens this process's own log in the first of dirs it can
// write to, for a start that mustn't touch the main log; nil without any.
func openOwnLog(dirs ...string) *os.File {
	for _, d := range dirs {
		_ = os.MkdirAll(d, dirMode)

		f, err := createOwnLog(d)
		if err == nil {
			return f
		}
	}

	return nil
}

// logUsage writes text, the usage error of a start by MSFS, to this
// process's own log in the first of dirs it can, and reports whether it
// could: a box would wait unseen at MSFS's start.
func logUsage(text string, dirs ...string) bool {
	// Its first line: the rest is how to see the options.
	text, _, _ = strings.Cut(text, "\n")

	return logOwnf(dirs, "SkyDemonConnect %s not started, an option in exe.xml is wrong: %s",
		version, text)
}

// logNotStarted writes why a start by MSFS didn't start, text, to this
// process's own log in the first of dirs it can, and reports whether it
// could, as logUsage.
func logNotStarted(text string, dirs ...string) bool {
	return logOwnf(dirs, "SkyDemonConnect %s not started: %s", version, text)
}

// logOwnf writes one line, formatted, to this process's own log in the
// first of dirs it can, and reports whether it could.
func logOwnf(dirs []string, format string, args ...any) bool {
	f := openOwnLog(dirs...)
	if f == nil {
		return false
	}

	defer func() { _ = f.Close() }()

	newLogger(f).Printf(format, args...)

	return true
}

// appendLog opens logName in the first of dirs it can, to append to, and
// returns a logger to it and how to close it, see appendLogFile: for
// -finish-update, which adds to the log of the copy that started it.
// Without any, its logger discards.
func appendLog(dirs ...string) (*log.Logger, func()) {
	for _, d := range dirs {
		f, err := os.OpenFile(filepath.Join(d, logName), os.O_APPEND|os.O_CREATE|os.O_WRONLY,
			logFileMode)
		if err == nil {
			return appended(f)
		}
	}

	return newLogger(nil), func() {}
}

// appendLogIn opens the log at path to append to, if it is one of the
// logs of dirs, the main one or a process's own, as the journal names
// the one of the copy that installed an update, or else as appendLog.
func appendLogIn(path string, dirs ...string) (*log.Logger, func()) {
	name := filepath.Base(path)
	if path != "" && slices.Contains(dirs, filepath.Dir(path)) &&
		(strings.EqualFold(name, logName) || isOwnLog(name)) {
		f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, logFileMode)
		if err == nil {
			return appended(f)
		}
	}

	return appendLog(dirs...)
}

// appendLogFile opens the log at path, to append to, and returns a
// logger to it and how to close it: for a copy that closed its log, and
// adds to it again, whichever it was, e.g. its own as the main one was
// busy. Without it, or path "", its logger discards.
func appendLogFile(path string) (*log.Logger, func()) {
	if path == "" {
		return newLogger(nil), func() {}
	}

	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, logFileMode)
	if err != nil {
		return newLogger(nil), func() {}
	}

	return appended(f)
}

// appended is a logger to f, opened to append to, which a panic's stack
// goes to as well, and how to close it, which ends it with byeLine and
// lets go of every handle of it, so that the next start can move it
// aside.
func appended(f *os.File) (*log.Logger, func()) {
	l := newLogger(f)
	_ = debug.SetCrashOutput(f, debug.CrashOptions{})

	return l, func() {
		l.Print(byeLine)
		closeLogFile(f)
	}
}

// closeLogFile closes f, the log, and the handle of it the runtime keeps
// for a panic's stack, if any: without, Windows wouldn't let the next
// start move the log aside while this process still runs, e.g. as the
// old copy waits for the new one.
func closeLogFile(f *os.File) {
	_ = debug.SetCrashOutput(nil, debug.CrashOptions{})
	_ = f.Close()
}

// keepCrashLog keeps a copy of the log before in dir, previousLog, as
// crashLog, if its run stopped unexpectedly: it has a panic's or a fatal
// error's stack, or doesn't end with byeLine. It returns what to tell
// then, "" else.
func keepCrashLog(dir string) string {
	prev := filepath.Join(dir, previousLog)

	b, err := readLog(prev)
	if err != nil || !crashed(b) {
		return ""
	}

	err = fileio.Write(filepath.Join(dir, crashLog), b)
	if err != nil {
		return "SkyDemonConnect stopped unexpectedly last time: please report it with " +
			previousLog + ", next to " + logName + ", before it starts again."
	}

	return "SkyDemonConnect stopped unexpectedly last time: please report it with " + crashLog +
		", next to " + logName + "."
}

// readLog reads the log at path, maxCrashLog at most.
func readLog(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	return fileio.ReadAtMost(f, maxCrashLog)
}

// crashed reports whether b, a log, is of a run that stopped
// unexpectedly: with a panic's or the runtime's fatal error, or without
// byeLine at its end, unless Windows ended the session, or a build
// before this one ended so as it installed an update, see swappedLine.
// An empty log is of a start that didn't get far enough to write, which
// says nothing.
func crashed(b []byte) bool {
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
		case strings.HasSuffix(line, " "+sessionEndLine):
			ended = true
		}
	}

	last := strings.TrimRight(text[strings.LastIndexByte(text, '\n')+1:], "\r")

	return !ended && !strings.HasSuffix(last, " "+byeLine) &&
		!strings.Contains(last, " "+swappedLine)
}

// newLogger returns a logger writing to f, which openLog opened, or one
// that discards its output when f is nil.
func newLogger(f *os.File) *log.Logger {
	if f == nil {
		return log.New(io.Discard, "", logFlags)
	}

	return log.New(f, "", logFlags)
}

// removeOldLogs deletes the per-process logs in dir, which a busy log
// leads to, that weren't written since before. The folder is listed
// rather than globbed: its path may hold pattern characters, as
// "D:\MSFS [2024]\SkyDemonConnect" does.
func removeOldLogs(dir string, before time.Time) {
	entries, _ := os.ReadDir(dir)

	for _, entry := range entries {
		name := entry.Name()
		if !isOwnLog(name) {
			continue
		}

		p := filepath.Join(dir, name)

		info, err := os.Stat(p)
		if err == nil && info.ModTime().Before(before) {
			_ = os.Remove(p)
		}
	}
}
