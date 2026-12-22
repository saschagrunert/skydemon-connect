package update

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/zipname"
)

// JournalName is the file next to the exe that tells how far an update
// got, see Journal: the old version writes it before it swaps the files,
// the new one confirms it once it runs, and the old one restores its
// files if it doesn't. Once done, it stays, with the files of the
// version installed, for the next update.
const JournalName = "SkyDemonConnect-update.json"

const (
	// maxJournal bounds the journal read.
	maxJournal = 64 << 10
	// maxStarts is how many starts of the new version that don't get as
	// far as its tray put the old files back at the next.
	maxStarts = 3
	// maxCleanEnds is how many starts of the new version that end on an
	// error of their own, before its tray, see EndedCleanly, put the old
	// files back at the next.
	maxCleanEnds = 5
	// maxTries is how often a version that couldn't be swapped in is
	// tried, the first try after an hour, each after twice as long.
	maxTries   = 4
	firstRetry = time.Hour
)

// State is how far an update got.
type State string

const (
	// Pending is an update whose files are swapped, and whose new version
	// wasn't seen running yet.
	Pending State = "pending"
	// Provisional is an update whose new version ran its -finish-update,
	// but not yet as far as its tray: the first start that does confirms
	// it; after maxStarts that don't, the old files come back.
	Provisional State = "provisional"
	// Confirmed is an update whose new version ran; the files of the old
	// one, ending in OldExt, are left to delete.
	Confirmed State = "confirmed"
	// Done is an update confirmed and cleaned up: the journal stays for
	// the files of the version installed, Files, which the next update
	// replaces, and removes those its zip lacks.
	Done State = "done"
	// Failed is an update that couldn't be swapped in, and is tried
	// again later, see Retry, or whose new version didn't run, and isn't
	// tried again; the old one's files are back.
	Failed State = "failed"
	// Restoring is an update whose old files couldn't all be put back
	// yet, e.g. as a file was held: a later start puts back the rest, and
	// no update is swapped in meanwhile, so that the old files, ending in
	// OldExt, stay.
	Restoring State = "restoring"
)

var (
	// ErrUnfinished is an update swapped in or being undone, see Pending,
	// Provisional and Restoring, which another update mustn't cut short.
	ErrUnfinished = errors.New("an update before isn't finished")
	// ErrConfirmed is an update its new version confirmed, which
	// restoreGuarded doesn't undo.
	ErrConfirmed = errors.New("the update is confirmed")
)

var errJournal = errors.New("update journal")

// Owner is a process: its ID, and when it started, as the system tells,
// which tells it from a later one with the same ID.
type Owner struct {
	PID     int   `json:"pid"`
	Started int64 `json:"started"`
}

// Journal is what JournalName holds.
type Journal struct {
	// From and To are the versions the update went from and to, Channel
	// its channel's name.
	From    string `json:"from"`
	To      string `json:"to"`
	Channel string `json:"channel"`
	State   State  `json:"state"`
	// Replaced are the files, with forward slashes, that the update
	// replaced, each kept with OldExt added until the new version runs,
	// and Added those it added, which weren't there. Removed are files of
	// From that To lacks, kept so too, and Dirs the folders made for
	// Added, which restoreGuarded removes again.
	Replaced []string `json:"replaced"`
	Added    []string `json:"added"`
	Removed  []string `json:"removed,omitempty"`
	Dirs     []string `json:"dirs,omitempty"`
	// Files are all files of To, Was those of From as the journal before
	// knew them, nil if it didn't, e.g. for a copy extracted by hand.
	Files []string `json:"files,omitempty"`
	Was   []string `json:"was,omitempty"`
	// Installer is the copy that swapped the files in and waits for the
	// new version: while it runs, the update is its own, see Recover.
	// Log is its log, which -finish-update adds to, and which says why
	// the update failed, if it did.
	Installer Owner  `json:"installer,omitzero"`
	Log       string `json:"log,omitempty"`
	// Retry: the update failed as its files couldn't be swapped in, e.g.
	// as one was held, or the install was cut short, Cut, not as the new
	// version didn't run; it is tried again, see Skip. Tries is how often
	// it failed so; At is when it failed last.
	Retry bool      `json:"retry,omitempty"`
	Cut   bool      `json:"cut,omitempty"`
	Tries int       `json:"tries,omitempty"`
	At    time.Time `json:"at,omitzero"`
	// Starts are the starts of To, since the swap, that read the journal
	// before their tray confirmed it, but for those that ended on an
	// error of their own, CleanEnds, see EndedCleanly.
	Starts    int `json:"starts,omitempty"`
	CleanEnds int `json:"cleanEnds,omitempty"`
	// Told: the pilot was told how it ended; ToldHeld: that files are
	// held, which keep it Restoring.
	Told     bool `json:"told"`
	ToldHeld bool `json:"toldHeld"`
}

// ReadJournal reads the journal in dir: an error that is fs.ErrNotExist
// without one. A journal naming a file outside dir is an error. One that
// another program has open for a moment, e.g. a virus scanner checking
// the new files as -finish-update starts, is tried again for about a
// second, see fileio.ReadFileAtMost.
func ReadJournal(dir string) (*Journal, error) {
	b, err := fileio.ReadFileAtMost(filepath.Join(dir, JournalName), maxJournal)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, err
	case err != nil:
		return nil, fmt.Errorf("%w: %w", errJournal, err)
	}

	return parseJournal(b)
}

// parseJournal parses b, a journal.
func parseJournal(b []byte) (*Journal, error) {
	var j Journal

	err := json.Unmarshal(b, &j)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errJournal, err)
	}

	for _, name := range slices.Concat(j.Replaced, j.Added, j.Removed, j.Dirs, j.Files, j.Was) {
		if !zipname.Valid(name) {
			return nil, fmt.Errorf("%w: file %q", errJournal, name)
		}
	}

	return &j, nil
}

// WriteJournal writes j into dir, whole or not at all.
func WriteJournal(dir string, j *Journal) error { return writeJournal(dir, j, osOps()) }

func writeJournal(dir string, j *Journal, fops ops) error {
	b, err := json.MarshalIndent(j, "", "  ")
	if err != nil {
		return fmt.Errorf("%w: %w", errJournal, err)
	}

	return fops.write(filepath.Join(dir, JournalName), append(b, '\n'))
}

// finish notes in dir that j's update is done, once its old files are
// deleted: the journal keeps only the files of the version installed,
// for the next update. A journal of another update, e.g. one after it,
// stays as it is.
func finish(dir string, j *Journal, fops ops) error {
	now, err := ReadJournal(dir)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil
	case err != nil:
		return err
	case now.State != Confirmed || now.From != j.From || now.To != j.To:
		return nil
	}

	return writeJournal(dir, &Journal{
		From: now.From, To: now.To, Channel: now.Channel, State: Done, Files: now.Files,
		Told: now.Told,
	}, fops)
}

// Ran reports whether the journal in dir says that the update to version
// to ran, see Provisional and Confirmed: what the old copy waits for.
func Ran(dir, to string) bool {
	j, err := ReadJournal(dir)

	return err == nil && j.To == to && j.ran()
}

// FailedTo is the version whose update the journal in dir says failed,
// its old version, self, put back, also with some of its files still
// held: "" for none. That version may have run, and installed its plugin.
func FailedTo(dir, self string) string {
	j, err := ReadJournal(dir)
	if err != nil || j.From != self || j.State != Failed && j.State != Restoring {
		return ""
	}

	return j.To
}

// Unfinished reports whether the journal in dir is of an update swapped
// in or being undone, which SwapStaged won't cut short, or one that can't be
// read, which it won't either.
func Unfinished(dir string) bool {
	j, err := ReadJournal(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return false
	}

	return err != nil || j.unfinished()
}

// Skip is the version j keeps from installing at now, and why, see
// Config.Skip: one whose new version didn't run, or that couldn't be
// swapped in maxTries times, or tried less than its wait ago; "" for
// none. One tried at a time after now, of a clock that was ahead and was
// set right since, has waited: its wait would count from a time not yet
// come, a month for a clock a month ahead.
func (j *Journal) Skip(now time.Time) (string, string) {
	if j == nil || j.State != Failed {
		return "", ""
	}

	if !j.Retry {
		return j.To, "didn't start before"
	}

	if j.Tries >= maxTries {
		return j.To, fmt.Sprintf("couldn't be swapped in, %d times", j.Tries)
	}

	next := j.At.Add(firstRetry << max(j.Tries-1, 0))
	if !j.At.After(now) && now.Before(next) {
		return j.To, "couldn't be swapped in; tried again from " + next.Format(time.RFC3339)
	}

	return "", ""
}

// installed are the files of version self in the folder, as j tells:
// To's of an update that ran, From's of one that failed; nil if j
// doesn't know them.
func (j *Journal) installed(self string) []string {
	switch {
	case j == nil:
	case j.confirmed() && j.To == self:
		return j.Files
	case j.State == Failed && j.From == self:
		return j.Was
	}

	return nil
}

// ran reports whether j's update ran: its new version confirmed it, or
// its -finish-update did, for now.
func (j *Journal) ran() bool {
	return j.State == Provisional || j.State == Confirmed || j.State == Done
}

// unfinished reports whether j is of an update swapped in or being
// undone.
func (j *Journal) unfinished() bool {
	return j.State == Pending || j.State == Provisional || j.State == Restoring
}

// installing reports whether j is an update whose installer, as alive
// tells, still runs: its own while it waits for the new version.
func (j *Journal) installing(alive func(Owner) bool) bool {
	return j.State == Pending && j.Installer != (Owner{}) && alive != nil && alive(j.Installer)
}

// confirmed reports whether j's update was confirmed for good.
func (j *Journal) confirmed() bool { return j.State == Confirmed || j.State == Done }

// outcome is what to tell of j, for version self, see Started.
func (j *Journal) outcome(self string) StartOutcome {
	failed := j.State == Failed && (j.From == self || j.To == self)

	switch {
	case j.Told:
	case j.confirmed() && j.To == self:
		return Updated
	case failed:
		return j.failure()
	}

	return NothingToTell
}

// failure is how j's update, failed, failed: cut short, not swapped in,
// or not run.
func (j *Journal) failure() StartOutcome {
	switch {
	case j.Cut:
		return CutShort
	case j.Retry:
		return NotSwapped
	}

	return NotRun
}
