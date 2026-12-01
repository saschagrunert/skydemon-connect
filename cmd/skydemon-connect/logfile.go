package main

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	logStem     = "SkyDemonConnect"
	logName     = logStem + ".log"
	previousLog = "SkyDemonConnect.previous.log"
	logFileMode = 0o640
	// logFlags are the log's line prefix: date and time.
	logFlags = log.Ldate | log.Ltime
	// oldLogAge is when a per-process log is cleaned up.
	oldLogAge = 7 * 24 * time.Hour
)

// openedLog is a log openLog opened: file, nil without one, and busy, why
// it is this process's own rather than logName, nil for logName.
type openedLog struct {
	file *os.File
	busy error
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

	return openedLog{file: nil, busy: nil}
}

// createLog creates the log in dir. The previous log is moved aside and a
// new one created exclusively. If either fails because another copy, e.g.
// in another Windows session, has the log open or just created it, its log
// is left alone and this one gets a log of its own, named after its PID,
// with busy saying why. One of those may be left from an exited process
// whose PID was reused; no running one shares ours, so it is overwritten.
func createLog(dir string) (openedLog, error) { return createLogWith(dir, os.Rename) }

// createLogWith is createLog with rename, replaced in tests.
func createLogWith(dir string, rename func(from, to string) error) (openedLog, error) {
	const create = os.O_CREATE | os.O_WRONLY | os.O_EXCL

	path := filepath.Join(dir, logName)

	busy := rename(path, filepath.Join(dir, previousLog))
	if busy == nil || errors.Is(busy, fs.ErrNotExist) {
		f, err := os.OpenFile(path, create, logFileMode)
		if !errors.Is(err, fs.ErrExist) {
			return openedLog{file: f, busy: nil}, err
		}

		busy = err
	}

	f, err := createOwnLog(dir)

	return openedLog{file: f, busy: busy}, err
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

// createOwnLog creates this process's own log in dir, ownLog, or empties
// one an exited process with its PID left.
func createOwnLog(dir string) (*os.File, error) {
	return os.OpenFile(ownLog(dir), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, logFileMode)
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
// returns a logger to it and how to close it: for -finish-update, which
// adds to the log of the copy that started it, and that copy, which adds
// to its log again once the update failed. Without any, its logger
// discards.
func appendLog(dirs ...string) (*log.Logger, func()) {
	for _, d := range dirs {
		f, err := os.OpenFile(filepath.Join(d, logName), os.O_APPEND|os.O_CREATE|os.O_WRONLY,
			logFileMode)
		if err == nil {
			return newLogger(f), func() { _ = f.Close() }
		}
	}

	return newLogger(nil), func() {}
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

	return newLogger(f), func() { _ = f.Close() }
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
		// Only SkyDemonConnect.<pid>.log, not e.g. a log kept for a bug
		// report under another name.
		name := entry.Name()

		pid, ok := strings.CutPrefix(name, logStem+".")
		if !ok {
			continue
		}

		pid, ok = strings.CutSuffix(pid, ".log")
		if !ok {
			continue
		}

		_, err := strconv.Atoi(pid)
		if err != nil {
			continue
		}

		p := filepath.Join(dir, name)

		info, err := os.Stat(p)
		if err == nil && info.ModTime().Before(before) {
			_ = os.Remove(p)
		}
	}
}
