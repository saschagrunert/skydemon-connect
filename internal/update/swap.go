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
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// NewExt ends the name a new file has in the exe's folder for the moment
// between its move from the staging folder, which a virus scanner may
// hold up, and the rename into place.
const NewExt = ".new"

// ops are the file operations of Swap, restore, Recover, cleanup and
// the journal's writes: os's, or a test's that fail.
type ops struct {
	rename   func(from, to string) error
	remove   func(name string) error
	lstat    func(name string) (fs.FileInfo, error)
	mkdirAll func(name string, mode fs.FileMode) error
	write    func(name string, b []byte) error
	sleep    func(time.Duration)
	now      func() time.Time
}

// osOps are os's operations.
func osOps() ops {
	return ops{
		rename: os.Rename, remove: os.Remove, lstat: os.Lstat, mkdirAll: os.MkdirAll,
		write: fileio.Write, sleep: time.Sleep, now: time.Now,
	}
}

// errLinkedFolder is a folder below the exe's that is a link, e.g. a
// junction, on the way to a file of an update: a rename or delete
// through it would act where it leads, with the rights of a copy that
// may run as administrator.
var errLinkedFolder = errors.New("is a link, e.g. a junction, which the update doesn't follow")

// guard is fops, whose renames, removes and folders made fail with
// errLinkedFolder for a path through a folder below dir that is a link,
// see plainFolders: the journal names files of dir, e.g. docs/x.md,
// whose folders may have been swapped for one since.
func guard(dir string, fops ops) ops {
	guarded := fops
	guarded.rename = func(from, dst string) error {
		err := plainFolders(dir, filepath.Dir(from), fops.lstat)
		if err == nil {
			err = plainFolders(dir, filepath.Dir(dst), fops.lstat)
		}

		if err != nil {
			return err
		}

		return fops.rename(from, dst)
	}
	guarded.remove = func(name string) error {
		err := plainFolders(dir, filepath.Dir(name), fops.lstat)
		if err != nil {
			return err
		}

		return fops.remove(name)
	}
	guarded.mkdirAll = func(name string, mode fs.FileMode) error {
		err := plainFolders(dir, name, fops.lstat)
		if err != nil {
			return err
		}

		return fops.mkdirAll(name, mode)
	}

	return guarded
}

// plainFolders returns errLinkedFolder for folder, or one between dir
// and it, that is no folder itself, as lstat tells, e.g. a link to one,
// or a junction, which Go doesn't take for a folder; nil if each is one,
// or isn't there, or folder isn't below dir. OneDrive's folders, reparse
// points of another kind, are folders.
func plainFolders(dir, folder string, lstat func(string) (fs.FileInfo, error)) error {
	rel, err := filepath.Rel(dir, folder)
	if err != nil || rel == "." || !filepath.IsLocal(rel) {
		return nil
	}

	p := dir

	for part := range strings.SplitSeq(rel, string(filepath.Separator)) {
		p = filepath.Join(p, part)

		info, err := lstat(p)

		switch {
		case errors.Is(err, fs.ErrNotExist):
			return nil
		case err != nil:
			return err
		case !info.IsDir():
			return fmt.Errorf("%s %w", p, errLinkedFolder)
		}
	}

	return nil
}

const (
	// renameTries and renameWait bound the tries of a rename of the swap,
	// which a virus scanner checking the file just extracted may refuse
	// for a moment.
	renameTries = 10
	renameWait  = 100 * time.Millisecond
)

// renameRetried renames from to dst with fops, trying again a while,
// but for a from that isn't there, or a folder on the way that is a
// link, see guard.
func renameRetried(from, dst string, fops ops) error {
	var err error

	for try := range renameTries {
		if try > 0 {
			fops.sleep(renameWait)
		}

		err = fops.rename(from, dst)
		if err == nil || errors.Is(err, fs.ErrNotExist) || errors.Is(err, errLinkedFolder) {
			return err
		}
	}

	return err
}

// Swap swaps in files of staging into dir, see swap, without SwapStaged's
// check: for a test of a file taken after the check, as by a virus
// scanner during the swap.
func Swap(dir, staging string, files []string, j *Journal) error {
	return swapHeld(dir, staging, files, j, nil)
}

// SwapStaged swaps in the files of s, see swap, which are read again
// first, with s.Dir held, and must still have the SHA-256 they were
// extracted with, see Staged.Sums: else it swaps nothing, ErrChanged,
// and notes so, see stopped.
func SwapStaged(dir string, s *Staged, j *Journal) error {
	return swapHeld(dir, s.Dir, s.Files, j, s.check)
}

// swapHeld swaps in files of staging, see swap, with check, unless nil,
// run first: staging is held meanwhile, see fileio.HoldDir, and removed
// once swapped. One that can't be held, or a check that fails, stops
// the swap before it begins, see stopped.
func swapHeld(dir, staging string, files []string, j *Journal, check func() error) error {
	fops := guard(dir, osOps())

	release, err := fileio.HoldDir(staging)
	if err != nil {
		return stopped(dir, files, j, fmt.Errorf("staging folder: %w", err), fops)
	}

	if check != nil {
		err = check()
	}

	if err == nil {
		err = swap(dir, staging, files, j, fops)
	} else {
		err = stopped(dir, files, j, err, fops)
	}

	release()

	if err != nil {
		return err
	}

	_ = os.RemoveAll(staging)

	return nil
}

// swap moves files, extracted into staging, into dir, where each one
// there already is kept with OldExt added, and writes j, of the update,
// first, as Pending: a running exe, and a DLL it loaded, can be renamed
// on Windows, not replaced. The files of the version before that files
// lacks, as the journal before tells them, are kept so too, and go with
// the old ones. The exe goes last, so that a new exe in dir means all
// files are new. On an error, the files moved are put back, and the
// journal says Failed, to Retry later, or Restoring, if some couldn't be
// put back. While the journal of an update before says Pending,
// Provisional or Restoring, it swaps nothing: ErrUnfinished. Nothing is
// moved, nor deleted, through a folder below dir that is a link, see
// guard; staging is removed by swapHeld once swapped.
func swap(dir, staging string, files []string, j *Journal, fops ops) error {
	before, err := begin(dir, files, j)
	if err != nil {
		return err
	}

	order := slices.Clone(files)
	slices.SortStableFunc(order, func(a, b string) int {
		return cmp.Compare(boolInt(a == ExeName), boolInt(b == ExeName))
	})

	err = prepare(dir, order, before, j, fops)
	if err != nil {
		return errors.Join(err, notMoved(dir, before, j, fops))
	}

	err = move(dir, staging, order, j, fops)
	if err != nil {
		j.Retry = true

		return errors.Join(err, restore(dir, j, fops))
	}

	return nil
}

// begin notes in j, of an update of files into dir, its files, those of
// the version before, as the journal before tells them, and the tries of
// the same update before, see carry, and returns the journal before, nil
// without one; an error for one that can't be read, or ErrUnfinished,
// see previous, which leaves j as it was.
func begin(dir string, files []string, j *Journal) (*Journal, error) {
	before, err := previous(dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}

	j.Files, j.Was = slices.Sorted(slices.Values(files)), before.installed(j.From)
	j.carry(before)

	return before, nil
}

// stopped notes in dir that j's update of files failed with err before
// its swap began, e.g. as a virus scanner took a file staged: as one
// whose files couldn't be moved, see notMoved, so that it is tried again
// only later, see Journal.Skip. Otherwise each start would extract it
// anew and fail again, a minute after the start before, see LaterCheck.
// It returns err, and why it couldn't note it, e.g. ErrUnfinished, whose
// journal stays.
func stopped(dir string, files []string, j *Journal, err error, fops ops) error {
	before, beginErr := begin(dir, files, j)
	if beginErr != nil {
		return errors.Join(err, beginErr)
	}

	return errors.Join(err, notMoved(dir, before, j, fops))
}

// notMoved notes in dir that j's update failed before any file of it
// was moved, to Retry later. A Confirmed journal before, which it
// replaces, has its old files deleted first, as no start after would
// delete them, see cleanup; those it can't delete are left, as j is
// noted all the same: else the update, not waiting, would be tried at
// each start. Should j not be written, it isn't Failed either, so that
// the log doesn't tell a wait that wasn't noted.
func notMoved(dir string, before, j *Journal, fops ops) error {
	var left error

	if before != nil && before.State == Confirmed {
		err := cleanup(dir, before, fops)
		if err != nil {
			left = fmt.Errorf("the old files of %s are left: %w", before.To, err)
		}
	}

	state := j.State
	j.Retry = true
	failed(j, fops)

	err := writeJournal(dir, j, fops)
	if err != nil {
		j.State = state
	}

	return errors.Join(left, err)
}

// previous is the journal in dir before an update, nil and an error
// that is fs.ErrNotExist without one; ErrUnfinished if its update is.
func previous(dir string) (*Journal, error) {
	before, err := ReadJournal(dir)

	switch {
	case err != nil:
		return nil, err
	case before.unfinished():
		return nil, fmt.Errorf("%w: from %s to %s, %s", ErrUnfinished, before.From, before.To,
			before.State)
	}

	return before, nil
}

// carry takes over the failed tries of the same update from before,
// see Retry.
func (j *Journal) carry(before *Journal) {
	j.Retry, j.Cut, j.Tries, j.At, j.Starts, j.CleanEnds = false, false, 0, time.Time{}, 0, 0

	if before != nil && before.State == Failed && before.Retry && before.From == j.From &&
		before.To == j.To {
		j.Tries, j.At = before.Tries, before.At
	}
}

// move moves the files j removes aside, and swaps in files, in order,
// from staging into dir, see swapFile.
func move(dir, staging string, files []string, j *Journal, fops ops) error {
	for _, f := range j.Removed {
		err := renameRetried(zipPath(dir, f), zipPath(dir, f)+OldExt, fops)
		if err != nil {
			return err
		}
	}

	for _, f := range files {
		err := swapFile(dir, staging, f, slices.Contains(j.Replaced, f), fops)
		if err != nil {
			return err
		}
	}

	return nil
}

// failed notes in j that its update failed, now: tried once more if it
// is to be retried.
func failed(j *Journal, fops ops) {
	j.State = Failed
	j.At = fops.now().UTC().Truncate(time.Second)

	if j.Retry {
		j.Tries++
	}
}

// prepare plans the swap of files into dir in j, removes the old and new
// files left, e.g. by an update whose cleanup didn't finish, of before's
// too, as restore would take them for the swap's, and writes j, Pending.
func prepare(dir string, files []string, before, j *Journal, fops ops) error {
	err := plan(dir, files, j, fops)
	if err != nil {
		return err
	}

	var left []string

	for _, f := range slices.Concat(j.Replaced, j.Removed) {
		left = append(left, zipPath(dir, f)+OldExt)
	}

	for _, f := range files {
		left = append(left, zipPath(dir, f)+NewExt)
	}

	if before != nil && before.State == Confirmed {
		for _, f := range slices.Concat(before.Replaced, before.Removed) {
			left = append(left, zipPath(dir, f)+OldExt)
		}
	}

	for _, p := range left {
		err := fops.remove(p)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}

	return writeJournal(dir, j, fops)
}

// plan notes in j, as Pending, which of files replace one in dir, which
// are added, and the folders made for them, and which files of the
// version before, j.Was, are removed; a folder or a link where a file
// goes is an error. Any other file is replaced: OneDrive's files, e.g.,
// are reparse points, which Go reports as irregular.
func plan(dir string, files []string, j *Journal, fops ops) error {
	j.State, j.Replaced, j.Added, j.Removed, j.Dirs = Pending, nil, nil, nil, nil

	for _, f := range files {
		info, err := fops.lstat(zipPath(dir, f))

		switch {
		case errors.Is(err, fs.ErrNotExist):
			j.Added = append(j.Added, f)
			j.Dirs = append(j.Dirs, missingDirs(dir, f, fops)...)
		case err != nil:
			return err
		case !replaceable(info):
			return fmt.Errorf("%w: %s isn't a file", ErrBadZip, zipPath(dir, f))
		default:
			j.Replaced = append(j.Replaced, f)
		}
	}

	slices.Sort(j.Dirs)
	j.Dirs = slices.Compact(j.Dirs)

	for _, f := range j.Was {
		if slices.ContainsFunc(files, func(n string) bool { return strings.EqualFold(n, f) }) {
			continue
		}

		info, err := fops.lstat(zipPath(dir, f))
		if err == nil && replaceable(info) {
			j.Removed = append(j.Removed, f)
		}
	}

	return nil
}

// replaceable reports whether info is of a file the update may replace:
// not a folder, nor a link, which may lead elsewhere.
func replaceable(info fs.FileInfo) bool {
	return !info.IsDir() && info.Mode()&fs.ModeSymlink == 0
}

// missingDirs are the folders of f, with forward slashes, that aren't in
// dir yet.
func missingDirs(dir, f string, fops ops) []string {
	var out []string

	for d := path.Dir(f); d != "."; d = path.Dir(d) {
		_, err := fops.lstat(zipPath(dir, d))
		if !errors.Is(err, fs.ErrNotExist) {
			break
		}

		out = append(out, d)
	}

	return out
}

// boolInt is 1 for true, 0 for false.
func boolInt(b bool) int {
	if b {
		return 1
	}

	return 0
}

// swapFile moves f from staging into dir, keeping the file there, if
// replaced, with OldExt added; restore puts it back if the move fails,
// tried a while. The move from staging, which a virus scanner may hold
// up, goes first, to a name with NewExt, while the file it replaces is
// still in place: then only two renames within dir are left, so that the
// moment without the exe in dir is short.
func swapFile(dir, staging, f string, replaced bool, fops ops) error {
	dst := zipPath(dir, f)

	err := fops.mkdirAll(filepath.Dir(dst), dirMode)
	if err != nil {
		return err
	}

	err = renameRetried(zipPath(staging, f), dst+NewExt, fops)
	if err != nil {
		return err
	}

	if replaced {
		err = renameRetried(dst, dst+OldExt, fops)
		if err != nil {
			return err
		}
	}

	return renameRetried(dst+NewExt, dst, fops)
}
