package update

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// DiscardExt ends the name a file in use that restoreGuarded moved
// aside keeps until removeDiscarded deletes it, e.g.
// SkyDemonConnect.exe.discard.
const DiscardExt = ".discard"

// restore puts back the files that j's update replaced or removed, from
// their copies with OldExt, the exe first, and removes those it added,
// and the folders made for them: the update failed. It notes in the
// journal first that it is Restoring, then, once all is back, that it
// Failed, so that the version isn't tried again, or only later, if j's
// swap failed, see Retry; until then a start puts back what is left. A
// file not swapped yet is left as it is. A file in use, e.g. the exe
// running or a DLL loaded, which can be renamed but not replaced, nor
// removed, is moved aside first, with DiscardExt, for removeDiscarded to
// delete, all with fops. An update its new version confirmed meanwhile
// stays: ErrConfirmed. See restoreGuarded.
func restore(dir string, j *Journal, fops ops) error {
	err := confirmedMeanwhile(dir, j)
	if err != nil {
		return err
	}

	if j.State != Restoring {
		j.State = Restoring

		err = writeJournal(dir, j, fops)
		if err != nil {
			return err
		}
	}

	err = putBack(dir, j, fops)
	if err != nil {
		return err
	}

	removeDirs(dir, j.Dirs, fops)
	failed(j, fops)

	return writeJournal(dir, j, fops)
}

// confirmedMeanwhile is ErrConfirmed if the new version of j's update
// confirmed it just now, as the journal in dir tells: its files stay,
// and the old ones may be gone already. A provisional one is undone only
// by a start that found it so.
func confirmedMeanwhile(dir string, j *Journal) error {
	now, err := ReadJournal(dir)
	if err != nil || now.From != j.From || now.To != j.To {
		return nil //nolint:nilerr // no journal of it is no confirmation
	}

	if now.confirmed() || (now.State == Provisional && j.State != Provisional) {
		return fmt.Errorf("%w: from %s to %s", ErrConfirmed, j.From, j.To)
	}

	return nil
}

// putBack puts back the files of j in dir, see restore.
func putBack(dir string, j *Journal, fops ops) error {
	exeFirst := slices.Concat(j.Replaced, j.Removed)
	errs := make([]error, 0, len(exeFirst)+len(j.Added))
	slices.SortStableFunc(exeFirst, func(a, b string) int {
		return cmp.Compare(boolInt(b == ExeName), boolInt(a == ExeName))
	})

	// A file whose old one didn't go back keeps its new one, which may be
	// all there is of it.
	kept := map[string]bool{}

	for _, f := range exeFirst {
		err := restoreFile(zipPath(dir, f), fops)
		if err != nil {
			kept[f] = true
		}

		errs = append(errs, err)
	}

	for _, f := range j.Added {
		errs = append(errs, removeFile(zipPath(dir, f), fops))
	}

	// Left by a swap cut short; one held goes with the next swap.
	for _, f := range slices.Concat(j.Replaced, j.Added) {
		if !kept[f] {
			_ = fops.remove(zipPath(dir, f) + NewExt)
		}
	}

	return errors.Join(errs...)
}

// removeDirs removes the folders dirs of dir, the deepest first, as far
// as they are empty.
func removeDirs(dir string, dirs []string, fops ops) {
	deepest := slices.Clone(dirs)
	slices.SortFunc(deepest, func(a, b string) int {
		return cmp.Or(cmp.Compare(strings.Count(b, "/"), strings.Count(a, "/")),
			strings.Compare(a, b))
	})

	for _, d := range deepest {
		_ = fops.remove(zipPath(dir, d))
	}
}

// putBackTries bounds the rounds of restoreFile once dst is moved aside,
// each rename of them tried a while, see renameRetried: a file at dst,
// the exe above all, without which nothing starts, is worth the wait.
const putBackTries = 5

// restoreFile moves dst with OldExt, if there, back to dst: at once, as
// one rename, or, with dst in use, after moving it aside. Each rename
// but the first, which dst in use refuses, is tried a while, as a virus
// scanner may hold a file for a moment. Should the old file still not
// go back, the one moved aside does: no file at dst is worse than the
// new one.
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

	switch {
	case errors.Is(asideErr, fs.ErrNotExist):
		// None at dst, e.g. as a swap cut short moved it away.
		aside = ""
	case asideErr != nil:
		return errors.Join(err, asideErr)
	}

	// Without one moved aside, the new file, if a swap cut short left it,
	// takes dst instead: no file at dst is worse than the new one.
	back := aside
	if back == "" {
		back = dst + NewExt
	}

	for range putBackTries {
		err = renameRetried(old, dst, fops)
		if err == nil {
			return nil
		}

		backErr := renameRetried(back, dst, fops)
		if backErr == nil {
			return err
		}

		err = errors.Join(err, backErr)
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
			return name, renameRetried(dst, name, fops)
		}
	}

	return "", fmt.Errorf("%w: no name left to move %s aside", fs.ErrExist, dst)
}

// removeDiscarded deletes the files that restore moved aside, of the
// files of j in dir, as far as they aren't in use any more, and reports
// why any is left.
func removeDiscarded(dir string, j *Journal, fops ops) error {
	var errs []error

	for _, f := range slices.Concat(j.Replaced, j.Added, j.Removed) {
		dst := zipPath(dir, f)
		base := filepath.Base(dst)

		// Not listed through a link, which leads elsewhere.
		if plainFolders(dir, filepath.Dir(dst), fops.lstat) != nil {
			continue
		}

		entries, err := os.ReadDir(filepath.Dir(dst))
		if err != nil {
			continue
		}

		for _, e := range entries {
			if discardOf(e.Name(), base) {
				err := fops.remove(filepath.Join(filepath.Dir(dst), e.Name()))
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

// cleanup deletes the old files that j's update kept, once the new
// version runs, and the folders the files it removed leave empty, and
// reports why any is left, e.g. the old exe, which still runs for a
// moment.
func cleanup(dir string, j *Journal, fops ops) error {
	var errs []error

	for _, f := range slices.Concat(j.Replaced, j.Removed) {
		err := fops.remove(zipPath(dir, f) + OldExt)
		if !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}

	var emptied []string

	for _, f := range j.Removed {
		for d := path.Dir(f); d != "."; d = path.Dir(d) {
			emptied = append(emptied, d)
		}
	}

	removeDirs(dir, slices.Compact(slices.Sorted(slices.Values(emptied))), fops)

	return errors.Join(errs...)
}
