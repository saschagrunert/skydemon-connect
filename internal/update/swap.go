package update

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/zipname"
)

// JournalName is the file next to the exe that tells how far an update
// got, see Journal: the old version writes it before it swaps the files,
// the new one confirms it once it runs, and the old one restores its
// files if it doesn't.
const JournalName = "SkyDemonConnect-update.json"

const (
	// maxJournal bounds the journal read.
	maxJournal = 64 << 10
	// DiscardExt ends the name a file in use that Restore moved aside
	// keeps until RemoveDiscarded deletes it, e.g.
	// SkyDemonConnect.exe.discard.
	DiscardExt = ".discard"
)

// State is how far an update got.
type State string

const (
	// Pending is an update whose files are swapped, and whose new version
	// wasn't seen running yet.
	Pending State = "pending"
	// Confirmed is an update whose new version ran; the files of the old
	// one, ending in OldExt, are left to delete.
	Confirmed State = "confirmed"
	// Failed is an update that couldn't be swapped in, or whose new
	// version didn't run, and the old one's files are back; the version
	// isn't tried again.
	Failed State = "failed"
	// Restoring is an update whose old files couldn't all be put back
	// yet, e.g. as a file was held: a later start puts back the rest, and
	// no update is swapped in meanwhile, so that the old files, ending in
	// OldExt, stay.
	Restoring State = "restoring"
)

var (
	// ErrUnfinished is an update swapped in or being undone, see Pending
	// and Restoring, which another update mustn't cut short.
	ErrUnfinished = errors.New("an update before isn't finished")
	// ErrConfirmed is an update its new version confirmed, which Restore
	// doesn't undo.
	ErrConfirmed = errors.New("the update is confirmed")
)

var errJournal = errors.New("update journal")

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
	// and Added those it added, which weren't there.
	Replaced []string `json:"replaced"`
	Added    []string `json:"added"`
	// Told: the pilot was told how it ended; ToldHeld: that files are
	// held, which keep it Restoring.
	Told     bool `json:"told"`
	ToldHeld bool `json:"toldHeld"`
}

// ReadJournal reads the journal in dir: an error that is fs.ErrNotExist
// without one. A journal naming a file outside dir is an error.
func ReadJournal(dir string) (*Journal, error) {
	f, err := os.Open(filepath.Join(dir, JournalName))
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxJournal)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errJournal, err)
	}

	var j Journal

	err = json.Unmarshal(b, &j)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errJournal, err)
	}

	for _, name := range slices.Concat(j.Replaced, j.Added) {
		if !zipname.Valid(name) {
			return nil, fmt.Errorf("%w: file %q", errJournal, name)
		}
	}

	return &j, nil
}

// WriteJournal writes j into dir, whole or not at all.
func WriteJournal(dir string, j *Journal) error {
	b, err := json.MarshalIndent(j, "", "  ")
	if err != nil {
		return fmt.Errorf("%w: %w", errJournal, err)
	}

	return fileio.Write(filepath.Join(dir, JournalName), append(b, '\n'))
}

// RemoveJournal removes the journal in dir, if it is still of the update
// of j, confirmed: not one of an update after it.
func RemoveJournal(dir string, j *Journal) error {
	now, err := ReadJournal(dir)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil
	case err != nil:
		return err
	case now.State != Confirmed || now.From != j.From || now.To != j.To:
		return nil
	}

	err = os.Remove(filepath.Join(dir, JournalName))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	return err
}

// ops are the file operations of Swap, Restore and Cleanup: os's, or a
// test's that fail.
type ops struct {
	rename   func(from, to string) error
	remove   func(name string) error
	lstat    func(name string) (fs.FileInfo, error)
	mkdirAll func(name string, mode fs.FileMode) error
	sleep    func(time.Duration)
}

// osOps are os's operations.
func osOps() ops {
	return ops{
		rename: os.Rename, remove: os.Remove, lstat: os.Lstat, mkdirAll: os.MkdirAll,
		sleep: time.Sleep,
	}
}

const (
	// renameTries and renameWait bound the tries of a rename of the swap,
	// which a virus scanner checking the file just extracted may refuse
	// for a moment.
	renameTries = 10
	renameWait  = 100 * time.Millisecond
)

// renameRetried renames from to dst with fops, trying again a while,
// but for a from that isn't there.
func renameRetried(from, dst string, fops ops) error {
	var err error

	for try := range renameTries {
		if try > 0 {
			fops.sleep(renameWait)
		}

		err = fops.rename(from, dst)
		if err == nil || errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}

	return err
}

// Swap moves files, extracted into staging, into dir, where each one
// there already is kept with OldExt added, and writes j, of the update,
// first, as Pending: a running exe, and a DLL it loaded, can be renamed
// on Windows, not replaced. The exe goes last, so that a new exe in dir
// means all files are new. On an error, the files moved are put back,
// and the journal says Failed, so that the version isn't tried again, or
// Restoring, if some couldn't be put back. Files of dir that files lacks
// are left as they are. While the journal of an update before says
// Pending or Restoring, it swaps nothing: ErrUnfinished.
func Swap(dir, staging string, files []string, j *Journal) error {
	return swap(dir, staging, files, j, osOps())
}

func swap(dir, staging string, files []string, j *Journal, fops ops) error {
	before, err := ReadJournal(dir)

	switch {
	case err == nil && (before.State == Pending || before.State == Restoring):
		return fmt.Errorf("%w: from %s to %s, %s", ErrUnfinished, before.From, before.To,
			before.State)
	case err != nil && !errors.Is(err, fs.ErrNotExist):
		return err
	}

	order := slices.Clone(files)
	slices.SortStableFunc(order, func(a, b string) int {
		return cmp.Compare(boolInt(a == ExeName), boolInt(b == ExeName))
	})

	err = prepare(dir, order, j, fops)
	if err != nil {
		// Nothing was moved yet.
		j.State = Failed

		return errors.Join(err, WriteJournal(dir, j))
	}

	for _, f := range order {
		err = swapFile(dir, staging, f, slices.Contains(j.Replaced, f), fops)
		if err != nil {
			return errors.Join(err, restore(dir, j, fops))
		}
	}

	_ = os.RemoveAll(staging)

	return nil
}

// prepare plans the swap of files into dir in j, removes the old files
// left, e.g. by an update whose cleanup didn't finish, as Restore would
// take them for the swap's, and writes j, Pending.
func prepare(dir string, files []string, j *Journal, fops ops) error {
	err := plan(dir, files, j, fops)
	if err != nil {
		return err
	}

	for _, f := range j.Replaced {
		err := fops.remove(zipPath(dir, f) + OldExt)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}

	return WriteJournal(dir, j)
}

// plan notes in j, as Pending, which of files replace one in dir, and
// which are added; a folder where a file goes is an error.
func plan(dir string, files []string, j *Journal, fops ops) error {
	j.State, j.Replaced, j.Added = Pending, nil, nil

	for _, f := range files {
		info, err := fops.lstat(zipPath(dir, f))

		switch {
		case errors.Is(err, fs.ErrNotExist):
			j.Added = append(j.Added, f)
		case err != nil:
			return err
		case !info.Mode().IsRegular():
			return fmt.Errorf("%w: %s isn't a file", ErrBadZip, zipPath(dir, f))
		default:
			j.Replaced = append(j.Replaced, f)
		}
	}

	return nil
}

// boolInt is 1 for true, 0 for false.
func boolInt(b bool) int {
	if b {
		return 1
	}

	return 0
}

// swapFile moves f from staging into dir, keeping the file there, if
// replaced, with OldExt added; Restore puts it back if the move fails,
// tried a while.
func swapFile(dir, staging, f string, replaced bool, fops ops) error {
	dst := zipPath(dir, f)

	if replaced {
		err := renameRetried(dst, dst+OldExt, fops)
		if err != nil {
			return err
		}
	}

	err := fops.mkdirAll(filepath.Dir(dst), dirMode)
	if err != nil {
		return err
	}

	return renameRetried(zipPath(staging, f), dst, fops)
}

// Restore puts back the files that j's update replaced, from their
// copies with OldExt, the exe first, and removes those it added: the
// update failed. It notes in the journal first that it is Restoring,
// then, once all is back, that it Failed, so that the version isn't
// tried again; until then a start puts back what is left. A file not
// swapped yet is left as it is. A file in use, e.g. the exe running or a
// DLL loaded, which can be renamed but not replaced, nor removed, is
// moved aside first, with DiscardExt, for RemoveDiscarded to delete.
func Restore(dir string, j *Journal) error { return restore(dir, j, osOps()) }

func restore(dir string, j *Journal, fops ops) error {
	// The new version may have confirmed the update just now: its files
	// stay, and the old ones may be gone already.
	now, err := ReadJournal(dir)
	if err == nil && now.State == Confirmed && now.From == j.From && now.To == j.To {
		return fmt.Errorf("%w: from %s to %s", ErrConfirmed, j.From, j.To)
	}

	if j.State != Restoring {
		j.State = Restoring

		err = WriteJournal(dir, j)
		if err != nil {
			return err
		}
	}

	var errs []error

	exeFirst := slices.Clone(j.Replaced)
	slices.SortStableFunc(exeFirst, func(a, b string) int {
		return cmp.Compare(boolInt(b == ExeName), boolInt(a == ExeName))
	})

	for _, f := range exeFirst {
		errs = append(errs, restoreFile(zipPath(dir, f), fops))
	}

	for _, f := range j.Added {
		errs = append(errs, removeFile(zipPath(dir, f), fops))
	}

	err = errors.Join(errs...)
	if err != nil {
		return err
	}

	j.State = Failed

	return WriteJournal(dir, j)
}

// restoreFile moves dst with OldExt, if there, back to dst: at once, as
// one rename, or, with dst in use, after moving it aside.
func restoreFile(dst string, fops ops) error {
	old := dst + OldExt

	_, err := fops.lstat(old)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	err = fops.rename(old, dst)
	if err == nil {
		return nil
	}

	aside, asideErr := setAside(dst, fops)
	if asideErr != nil {
		return errors.Join(err, asideErr)
	}

	err = fops.rename(old, dst)
	if err != nil && aside != "" {
		// No file at dst is worse than the new one.
		return errors.Join(err, fops.rename(aside, dst))
	}

	return err
}

// removeFile removes dst, a file an update added, or, in use, moves it
// aside.
func removeFile(dst string, fops ops) error {
	err := fops.remove(dst)
	if err == nil || errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	_, asideErr := setAside(dst, fops)
	if asideErr != nil {
		return errors.Join(err, asideErr)
	}

	return nil
}

// maxAside bounds the names setAside tries.
const maxAside = 100

// setAside renames dst to the first free name of dst, a number and
// DiscardExt, e.g. SimConnect.dll.discard or SimConnect.dll.1.discard,
// and returns it.
func setAside(dst string, fops ops) (string, error) {
	for n := range maxAside {
		name := dst + DiscardExt
		if n > 0 {
			name = dst + "." + strconv.Itoa(n) + DiscardExt
		}

		_, err := fops.lstat(name)
		if errors.Is(err, fs.ErrNotExist) {
			return name, fops.rename(dst, name)
		}
	}

	return "", fmt.Errorf("%w: no name left to move %s aside", fs.ErrExist, dst)
}

// RemoveDiscarded deletes the files that Restore moved aside, of the
// files of j in dir, as far as they aren't in use any more, and reports
// why any is left.
func RemoveDiscarded(dir string, j *Journal) error {
	var errs []error

	for _, f := range slices.Concat(j.Replaced, j.Added) {
		dst := zipPath(dir, f)
		base := filepath.Base(dst)

		entries, err := os.ReadDir(filepath.Dir(dst))
		if err != nil {
			continue
		}

		for _, e := range entries {
			if discardOf(e.Name(), base) {
				err := os.Remove(filepath.Join(filepath.Dir(dst), e.Name()))
				if err != nil && !errors.Is(err, fs.ErrNotExist) {
					errs = append(errs, err)
				}
			}
		}
	}

	return errors.Join(errs...)
}

// discardOf reports whether name is one setAside gives base.
func discardOf(name, base string) bool {
	rest, ok := strings.CutPrefix(name, base)
	if !ok {
		return false
	}

	rest, ok = strings.CutSuffix(rest, DiscardExt)
	if !ok {
		return false
	}

	if rest == "" {
		return true
	}

	n, ok := strings.CutPrefix(rest, ".")

	return ok && n != "" && strings.Trim(n, "0123456789") == ""
}

// Cleanup deletes the old files that j's update kept, once the new
// version runs, and reports why any is left, e.g. the old exe, which
// still runs for a moment.
func Cleanup(dir string, j *Journal) error { return cleanup(dir, j, osOps()) }

func cleanup(dir string, j *Journal, fops ops) error {
	var errs []error

	for _, f := range j.Replaced {
		err := fops.remove(zipPath(dir, f) + OldExt)
		if !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}

	return errors.Join(errs...)
}

// Recover finishes, at the start of version self, the update the journal
// in dir tells of, if a crash or a file held cut it short, before the
// app loads any of its files, e.g. SimConnect.dll: one being restored,
// or a pending one from self, which the old copy didn't confirm nor put
// back, is restored, see Restore; a pending one to self is left for
// Confirm; a pending one of other versions, whose files were replaced by
// hand since, is forgotten, its journal removed. Of a finished one, the
// files Restore moved aside are deleted, as far as they can be. It
// returns the journal and what it did; without one, an error that is
// fs.ErrNotExist.
func Recover(dir, self string) (*Journal, Outcome, error) {
	j, err := ReadJournal(dir)
	if err != nil {
		return nil, Nothing, err
	}

	switch {
	case j.State == Restoring || (j.State == Pending && self == j.From):
		return j, Restored, Restore(dir, j)
	case j.State == Pending && self != j.To:
		err = os.Remove(filepath.Join(dir, JournalName))
		if errors.Is(err, fs.ErrNotExist) {
			err = nil
		}

		return j, Forgotten, err
	case j.State == Failed || j.State == Confirmed:
		_ = RemoveDiscarded(dir, j)
	}

	return j, Nothing, nil
}

// Outcome is what Recover did.
type Outcome int

const (
	// Nothing was to do.
	Nothing Outcome = iota
	// Forgotten is a journal of other versions, removed.
	Forgotten
	// Restored are the old files put back, or tried to: the journal says
	// Failed, or still Restoring.
	Restored
)

// Confirm confirms the pending update to self, once self runs, and
// reports whether it did.
func Confirm(dir, self string) (*Journal, bool, error) {
	j, err := ReadJournal(dir)
	if err != nil || j.State != Pending || j.To != self {
		return j, false, err
	}

	j.State = Confirmed

	return j, true, WriteJournal(dir, j)
}
