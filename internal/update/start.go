package update

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"time"
)

const (
	// CleanupEvery is how often Tidy tries to delete the old files, which
	// the old copy runs for a moment still, and cleanupTries how often;
	// what is left goes at the next start.
	CleanupEvery = 2 * time.Second
	cleanupTries = 60
)

// RecoverOutcome is what Recover found and did, for the app to tell.
type RecoverOutcome int

const (
	// Nothing was to do, or to tell.
	Nothing RecoverOutcome = iota
	// Forgotten is a journal of other versions, whose files were put in
	// by hand since: removed.
	Forgotten
	// Unreadable is a journal that can't be read: no update is installed
	// until it is deleted.
	Unreadable
	// Installing is an update its installer, still running, installs
	// right now: this copy, not of the new version, is to end at once,
	// for the new one to start.
	Installing
	// Restored are the old files put back: the journal says Failed.
	Restored
	// HandOver is the old files put back by this copy, of the new
	// version, its exe too, which it is to start in its place, and end.
	HandOver
	// Held is old files not all back yet, e.g. as one is held, to tell
	// once, see Journal.ToldHeld.
	Held
	// StillHeld is Held, told before.
	StillHeld
)

// StartOutcome is what Started found of an update, for the app to tell
// once.
type StartOutcome int

const (
	// NothingToTell is an update told before, or none.
	NothingToTell StartOutcome = iota
	// Updated is an update to this version that ran, not told yet.
	Updated
	// NotRun is an update whose new version didn't run, not told yet:
	// its version isn't tried again.
	NotRun
	// NotSwapped is an update whose files couldn't be swapped in, e.g.
	// as one was held, not told yet: it is tried again later.
	NotSwapped
	// CutShort is an update whose install was cut short, e.g. as Windows
	// shut down, and is undone, not told yet: it is tried again later.
	CutShort
)

// Recover finishes, at the start of version self, the update the journal
// in dir tells of, if a crash or a file held cut it short, before the
// app loads any of its files, e.g. SimConnect.dll: one being restored,
// by a start of one of its versions, or a pending or provisional one
// from self, whose install was cut short, is restored, see restore, the
// latter to be tried again later. A pending one whose installer still
// runs, as alive tells, is its own: left for the new version to
// confirm, and Installing for any other. A pending or provisional one to
// self counts the start, and is restored once maxStarts didn't confirm
// it, see also EndedCleanly. One of other versions, whose files were
// replaced by hand since, is forgotten, its journal removed, so that it
// doesn't keep later updates waiting, and none of the files there are
// touched. Of a finished one, the files restore moved aside are deleted,
// as far as they can be. Nothing is moved or deleted through a folder
// that is a link, see guard. It returns the journal, what it did, and
// why that went wrong, if it did; without a journal, an error that is
// fs.ErrNotExist.
func Recover(dir, self string, alive func(Owner) bool) (*Journal, RecoverOutcome, error) {
	return recoverWith(dir, self, alive, guard(dir, osOps()))
}

func recoverWith(
	dir, self string,
	alive func(Owner) bool,
	fops ops,
) (*Journal, RecoverOutcome, error) {
	j, err := ReadJournal(dir)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, Nothing, err
	case err != nil:
		return nil, Unreadable, err
	}

	switch {
	case j.installing(alive):
		return j, installingFor(j, self), nil
	case j.State == Restoring:
		return restoringFor(dir, self, j, fops)
	case j.unfinished():
		return unfinishedFor(dir, self, j, fops)
	case j.State == Failed, j.State == Confirmed, j.State == Done:
		_ = removeDiscarded(dir, j, fops)
	}

	return j, Nothing, nil
}

const (
	// installerWait bounds how long GivesWay waits for the installer that
	// started this process to end, polled every installerPoll.
	installerWait = 10 * time.Second
	installerPoll = 100 * time.Millisecond
)

// GivesWay reports whether a start of version self is to end at once,
// as the journal in dir is of an update its installer, as alive tells,
// installs right now, to another version, which is to start; and
// returns the journal. An installer that started this process, as one
// does that put its old files back, to start again, is waited for a
// while, see installerWait, as it ends right after: its journal may
// still say Pending, if it couldn't be written as it put them back, and
// no copy would run then. It changes nothing: see Recover.
func GivesWay(dir, self string, alive func(Owner) bool) (*Journal, bool) {
	return givesWay(dir, self, alive, os.Getppid(), time.Sleep)
}

// givesWay is GivesWay of a process that parent started.
func givesWay(
	dir, self string,
	alive func(Owner) bool,
	parent int,
	sleep func(time.Duration),
) (*Journal, bool) {
	j, err := ReadJournal(dir)
	if err != nil || !j.installing(alive) || self == j.To {
		return nil, false
	}

	if j.Installer.PID == parent {
		for range installerWait / installerPoll {
			sleep(installerPoll)

			if !alive(j.Installer) {
				return nil, false
			}
		}
	}

	return j, true
}

// installingFor is what a start of version self does while j's update
// is installed: Nothing for its new version, which confirms it, and
// Installing for any other, which ends.
func installingFor(j *Journal, self string) RecoverOutcome {
	if self == j.To {
		return Nothing
	}

	return Installing
}

// unfinishedFor recovers j, pending or provisional, in dir, at a start
// of version self, see Recover. Of self, the old version, the install
// was cut short, by a crash, or a copy of it still in memory found it:
// it is tried again later. Of neither, see forgottenOther.
func unfinishedFor(dir, self string, j *Journal, fops ops) (*Journal, RecoverOutcome, error) {
	switch self {
	case j.From:
		j.Retry, j.Cut = true, true

		return restored(dir, self, j, fops)
	case j.To:
		return counted(dir, self, j, fops)
	}

	return forgottenOther(dir, j, fops)
}

// restoringFor recovers j, Restoring, in dir, at a start of version
// self: of its versions, it puts back the rest. Of neither, see
// forgottenOther.
func restoringFor(dir, self string, j *Journal, fops ops) (*Journal, RecoverOutcome, error) {
	if self == j.From || self == j.To {
		return restored(dir, self, j, fops)
	}

	return forgottenOther(dir, j, fops)
}

// forgottenOther forgets j, in dir, of an update of versions neither of
// which starts: one was put in by hand since, whose files stay. Only the
// old, new and discarded files of j's update, which aren't the
// version's, are removed, which nothing would put back or remove later.
func forgottenOther(dir string, j *Journal, fops ops) (*Journal, RecoverOutcome, error) {
	for _, f := range slices.Concat(j.Replaced, j.Removed) {
		_ = fops.remove(zipPath(dir, f) + OldExt)
	}

	for _, f := range slices.Concat(j.Replaced, j.Added) {
		_ = fops.remove(zipPath(dir, f) + NewExt)
	}

	_ = removeDiscarded(dir, j, fops)

	return forgotten(dir, j, fops)
}

// counted counts the start of version self, the new one of j's update,
// pending or provisional, in dir, and restores it after maxStarts, or
// once maxCleanEnds ended on an error of their own.
func counted(dir, self string, j *Journal, fops ops) (*Journal, RecoverOutcome, error) {
	j.Starts++
	if j.Starts > maxStarts || j.CleanEnds >= maxCleanEnds {
		return restored(dir, self, j, fops)
	}

	return j, Nothing, writeJournal(dir, j, fops)
}

// EndedCleanly takes back the count of the start of version self, see
// Recover, of a pending or provisional update to it in dir, as that
// start ended on its own before its tray, e.g. on an error of its
// settings or a port in use, and counts it as such: only starts that
// crash, or are ended, put the old files back after maxStarts, those
// that end so after maxCleanEnds, so that a version that never gets as
// far as its tray, whose updates don't run, doesn't stay for good. It
// reports whether it took one back.
func EndedCleanly(dir, self string) (bool, error) {
	j, err := ReadJournal(dir)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return false, nil
	case err != nil:
		return false, err
	case j.State != Pending && j.State != Provisional, j.To != self, j.Starts == 0:
		return false, nil
	}

	j.Starts--
	j.CleanEnds++

	return true, WriteJournal(dir, j)
}

// forgotten removes j, of an update of other versions, from dir.
func forgotten(dir string, j *Journal, fops ops) (*Journal, RecoverOutcome, error) {
	err := fops.remove(filepath.Join(dir, JournalName))
	if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}

	return j, Forgotten, err
}

// restored restores j's update in dir, at the start of version self, and
// tells what came of it: the old files back, but for some held, which
// is told once; a copy of another version that put the old exe back
// hands over to it.
func restored(dir, self string, j *Journal, fops ops) (*Journal, RecoverOutcome, error) {
	err := restore(dir, j, fops)

	switch {
	case self != j.From && exeBack(dir, j, fops):
		return j, HandOver, err
	case j.State == Restoring && !j.ToldHeld:
		j.ToldHeld = true

		return j, Held, errors.Join(err, writeJournal(dir, j, fops))
	case j.State == Restoring:
		return j, StillHeld, err
	}

	return j, Restored, err
}

// exeBack reports whether the exe of j's update, in dir, is the old
// one's again.
func exeBack(dir string, j *Journal, fops ops) bool {
	_, err := fops.lstat(filepath.Join(dir, ExeName+OldExt))

	return slices.Contains(j.Replaced, ExeName) && errors.Is(err, fs.ErrNotExist)
}

// confirm confirms the pending or provisional update to self, once self
// runs, and reports whether it did.
func confirm(dir, self string) (*Journal, bool, error) {
	j, err := ReadJournal(dir)
	if err != nil || (j.State != Pending && j.State != Provisional) || j.To != self {
		return j, false, err
	}

	j.State = Confirmed

	return j, true, WriteJournal(dir, j)
}

// ConfirmFinish confirms, for now, the pending update to self, as its
// -finish-update runs, see Provisional, which the old copy waits for.
func ConfirmFinish(dir, self string) (*Journal, error) {
	j, err := ReadJournal(dir)

	switch {
	case err != nil:
		return nil, err
	case j.State != Pending || j.To != self:
		return j, fmt.Errorf("%w: the journal is %s, to %s", ErrUnfinished, j.State, j.To)
	}

	j.State = Provisional

	return j, WriteJournal(dir, j)
}

// Started confirms the update to self, as the app of version self got
// as far as its tray, and returns the journal and what to tell of it,
// once, which the journal then notes: Updated, NotRun or NotSwapped, as
// of self or of the version it came from, or NothingToTell.
func Started(dir, self string) (*Journal, StartOutcome, error) {
	j, _, err := confirm(dir, self)
	if err != nil {
		return nil, NothingToTell, err
	}

	out := j.outcome(self)
	if out != NothingToTell {
		j.Told = true
		err = WriteJournal(dir, j)
	}

	return j, out, err
}

// Tidy deletes the old files of j, confirmed, in dir, see cleanup, trying
// again every CleanupEvery, as the old copy runs for a moment still,
// until ctx is done, as an update is installed, and then notes that the
// update is done, see finish. It returns why files are left.
func Tidy(ctx context.Context, dir string, j *Journal) error {
	return tidy(ctx, dir, j, guard(dir, osOps()))
}

func tidy(ctx context.Context, dir string, j *Journal, fops ops) error {
	var err error

	for try := range cleanupTries {
		if try > 0 {
			timer := time.NewTimer(CleanupEvery)

			select {
			case <-ctx.Done():
				timer.Stop()

				return fmt.Errorf("cleanup stopped: %w", ctx.Err())
			case <-timer.C:
			}
		}

		err = cleanup(dir, j, fops)
		if err == nil {
			return finish(dir, j, fops)
		}
	}

	return err
}
