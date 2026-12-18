package appupdate

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

// AtStart is what a start does once Recover looked at the journal.
type AtStart int

const (
	// GoOn starts as usual.
	GoOn AtStart = iota
	// HandBack starts the old version, whose files this copy, of the new
	// one, put back, in its place, see HandOver.
	HandBack
	// GiveWay ends this copy at once: another copy installs an update
	// right now, whose new version is to start.
	GiveWay
)

// Recover finishes the update before of the copy of exe, of version
// self, as update.Recover does, with alive telling whether an update's
// installer still runs, before the app loads any of its files, e.g.
// SimConnect.dll, and returns what to tell, "" for nothing: that its
// files can't be put back yet, or that the journal can't be read, which
// keep updates from installing; see Updates.Tell. It also says whether
// to go on, hand back to the old version, or give way to a new one.
func Recover(exe, self string, alive func(update.Owner) bool, l *log.Logger) (string, AtStart) {
	dir, ok := ExeDir(exe)
	if !ok {
		return "", GoOn
	}

	return recoverJournal(dir, self, alive, l)
}

// HandOver starts exe, the old version this copy put back, with args,
// the options this copy was started with, once it let go of the
// single-instance mutex, and of its log, with release, and returns why
// it couldn't: the caller logs that, as the log may be closed.
func HandOver(
	exe string,
	args []string,
	start func(string, []string) (update.Child, error),
	release func(),
	l *log.Logger,
) error {
	l.Printf("update: the old version is back; starting it in this copy's place")
	release()

	_, err := start(exe, args)

	return err
}

// EndedCleanly notes, for the copy of exe, of version self, that its
// start ended on its own before its tray, e.g. on an error of its
// settings, see update.EndedCleanly: that doesn't count toward putting
// the old version back, as a crash does.
func EndedCleanly(exe, self string, l *log.Logger) {
	dir, ok := ExeDir(exe)
	if !ok {
		return
	}

	took, err := update.EndedCleanly(dir, self)
	logErr(err, l)

	if took {
		l.Printf("update: this start of %s ended on an error of its own; it doesn't count "+
			"toward putting the old version back", self)
	}
}

// ExeDir is the folder of exe, the app's, which the update replaces the
// files of, and whether it is known: exe is a full path.
func ExeDir(exe string) (string, bool) {
	if !filepath.IsAbs(exe) {
		return "", false
	}

	return filepath.Dir(exe), true
}

// recoverJournal is Recover in dir, for this copy, of version
// self, with alive telling whether an update's installer still runs.
func recoverJournal(
	dir, self string,
	alive func(update.Owner) bool,
	l *log.Logger,
) (string, AtStart) {
	j, did, err := update.Recover(dir, self, alive)

	switch did {
	case update.Unreadable:
		l.Printf("update: %v; no update is installed until it is deleted", err)

		return fmt.Sprintf(journalText, update.JournalName), GoOn
	case update.Installing:
		l.Printf("update: process %d installs %s right now; this copy ends for it",
			j.Installer.PID, j.To)

		return "", GiveWay
	case update.HandOver:
		// The new version, which runs here against the old one's files.
		l.Printf("update: %s put back the files of %s, as the update didn't work%s", self,
			j.From, why(err))

		return "", HandBack
	case update.Held, update.StillHeld:
		l.Printf("update: the files of %s not all back yet, as the update to %s didn't work; "+
			"tried again at the next start%s", j.From, j.To, why(err))

		if did == update.Held {
			return fmt.Sprintf(heldText, j.To), GoOn
		}
	case update.Nothing, update.Forgotten, update.Restored:
		logRecovered(j, did, self, err, l)
	}

	return "", GoOn
}

// logRecovered logs the outcome of update.Recover, did, and its error,
// at the start of version self, but for one recoverJournal tells of.
func logRecovered(
	j *update.Journal,
	did update.RecoverOutcome,
	self string,
	err error,
	l *log.Logger,
) {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return
	case did == update.Forgotten:
		l.Printf("update: the journal of an update from %s to %s forgotten: this is %s, "+
			"put in since", j.From, j.To, self)
	case did == update.Restored:
		l.Printf("update: the files of %s put back, as the update to %s was cut short or "+
			"failed", j.From, j.To)
	case j != nil && j.To == self && j.Starts > 0 &&
		(j.State == update.Pending || j.State == update.Provisional):
		// Counted until its tray confirms it; once confirmed, Starts
		// stays as it was.
		l.Printf("update: start %d of %s since the update from %s, which its tray confirms",
			j.Starts, self, j.From)
	}

	logErr(err, l)
}

// logErr logs err, unless nil, on one line.
func logErr(err error, l *log.Logger) {
	if err != nil {
		l.Printf("update: %s", prose.OneLineErr(err))
	}
}

// why is ": " and err, on one line, to end a log entry, "" without err.
func why(err error) string {
	if err == nil {
		return ""
	}

	return ": " + prose.OneLineErr(err)
}

// Started confirms the update to this version, once the tray runs, and
// deletes the old files in the background, and keeps what to tell.
func (a *Updates) Started() {
	if a.u == nil {
		return
	}

	j, note := confirmJournal(a.dir, a.self, a.logPath, a.l)
	a.tellNote(note)

	if j != nil && j.State == update.Confirmed {
		ctx := a.context()

		a.work.Go(func() { cleanupOld(ctx, a.dir, j, a.l) })
	}
}

// confirmJournal confirms the update to this copy, of version self, in
// dir, see update.Started, and returns the journal and what to tell,
// once, of no text for nothing, naming the logs next to logPath, this
// copy's: of the update just installed, with the page of its release.
func confirmJournal(dir, self, logPath string, l *log.Logger) (*update.Journal, updateNote) {
	var none updateNote

	j, did, err := update.Started(dir, self)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, none
	case j == nil:
		logErr(err, l)

		return nil, none
	}

	logErr(err, l)

	switch did {
	case update.Updated:
		l.Printf("update: %s runs, updated from %s (%s)", self, j.From, j.Channel)

		return j, updateNote{
			text: fmt.Sprintf(updatedText, j.To, channelTitle(j.Channel)),
			page: update.ReleasePage(j.To, j.Channel),
		}
	case update.NotRun:
		return j, updateNote{text: fmt.Sprintf(failedText, j.To, j.From, logOf(j, logPath))}
	case update.NotSwapped:
		return j, updateNote{text: fmt.Sprintf(retryText, j.To, j.From, logOf(j, logPath))}
	case update.CutShort:
		return j, updateNote{text: fmt.Sprintf(cutText, j.To, j.From)}
	case update.NothingToTell:
	}

	return j, none
}

// logOf is the name of the log that says why j's update failed: of one
// undone after starts of its new version that didn't get as far as its
// tray, the crash log, if one was kept then, next to logPath, this
// copy's log, as the log before is of the short start that put the old
// version back; else the one before of the copy that started anew
// since, or the installer's own of an earlier version, as the main log
// was busy; or the installer's itself, by its path, in another folder
// than this copy's log, as the log next to the exe was busy then.
func logOf(j *update.Journal, logPath string) string {
	if j.Starts > 0 && logPath != "" {
		info, err := os.Stat(filepath.Join(filepath.Dir(logPath), logfile.Crash))
		if err == nil && !info.ModTime().Before(j.At.Add(-time.Minute)) {
			return logfile.Crash
		}
	}

	if j.Log != "" && logPath != "" &&
		!strings.EqualFold(filepath.Dir(j.Log), filepath.Dir(logPath)) {
		return j.Log
	}

	if name := filepath.Base(j.Log); j.Log != "" && !strings.EqualFold(name, logfile.Name) {
		return name
	}

	return logfile.Previous
}

// channelTitle is the title of the channel named name, as the journal
// has it.
func channelTitle(name string) string {
	ch, err := update.ParseChannel(name)
	if err != nil {
		return name
	}

	return ch.Title()
}

// cleanupOld deletes the old files of j, confirmed, in dir, see
// update.Tidy, until ctx is done, as an update is installed.
func cleanupOld(ctx context.Context, dir string, j *update.Journal, l *log.Logger) {
	err := update.Tidy(ctx, dir, j)

	switch {
	case err == nil:
		l.Printf("update: the old files of %s deleted", j.From)
	case ctx.Err() != nil:
	default:
		l.Printf("update: the old files of %s are left, deleted at the next start: %s", j.From,
			prose.OneLineErr(err))
	}
}
