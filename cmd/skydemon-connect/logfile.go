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
	logDirMode  = 0o750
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
		_ = os.MkdirAll(d, logDirMode)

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
	const (
		create = os.O_CREATE | os.O_WRONLY | os.O_EXCL
		reuse  = os.O_CREATE | os.O_WRONLY | os.O_TRUNC
	)

	path := filepath.Join(dir, logName)

	busy := rename(path, filepath.Join(dir, previousLog))
	if busy == nil || errors.Is(busy, fs.ErrNotExist) {
		f, err := os.OpenFile(path, create, logFileMode)
		if !errors.Is(err, fs.ErrExist) {
			return openedLog{file: f, busy: nil}, err
		}

		busy = err
	}

	f, err := os.OpenFile(ownLog(dir), reuse, logFileMode)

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

// openOwnLog opens this process's own log in the first of dirs it can
// write to, for a start that mustn't touch the main log; nil without any.
func openOwnLog(dirs ...string) *os.File {
	for _, d := range dirs {
		_ = os.MkdirAll(d, logDirMode)

		f, err := os.OpenFile(ownLog(d), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, logFileMode)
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
	f := openOwnLog(dirs...)
	if f == nil {
		return false
	}

	defer func() { _ = f.Close() }()

	// Its first line: the rest is how to see the options.
	text, _, _ = strings.Cut(text, "\n")
	newLogger(f).Printf("SkyDemonConnect %s not started, an option in exe.xml is wrong: %s",
		version, text)

	return true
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
// leads to, that weren't written since before.
func removeOldLogs(dir string, before time.Time) {
	old, _ := filepath.Glob(filepath.Join(dir, logStem+".*.log"))

	for _, p := range old {
		// Only SkyDemonConnect.<pid>.log, not e.g. a log kept for a bug
		// report under another name.
		pid := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(p), logStem+"."), ".log")

		_, err := strconv.Atoi(pid)
		if err != nil {
			continue
		}

		info, err := os.Stat(p)
		if err == nil && info.ModTime().Before(before) {
			_ = os.Remove(p)
		}
	}
}
