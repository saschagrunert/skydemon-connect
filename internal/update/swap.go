package update

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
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
// files if it doesn't. Once done, it stays, with the files of the
// version installed, for the next update.
const JournalName = "SkyDemonConnect-update.json"

const (
	// maxJournal bounds the journal read.
	maxJournal = 64 << 10
	// DiscardExt ends the name a file in use that restoreGuarded moved
	// aside keeps until removeDiscarded deletes it, e.g.
	// SkyDemonConnect.exe.discard.
	DiscardExt = ".discard"
	// NewExt ends the name a new file has in the exe's folder for the
	// moment between its move from the staging folder, which a virus
	// scanner may hold up, and the rename into place.
	NewExt = ".new"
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
// without one. A journal naming a file outside dir is an error.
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

// Unfinished reports whether the journal in dir is of an update swapped
// in or being undone, which Swap won't cut short, or one that can't be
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
// none.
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
	if now.Before(next) {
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
// extracted with, see Staged.Sums: else it swaps nothing, ErrChanged.
func SwapStaged(dir string, s *Staged, j *Journal) error {
	return swapHeld(dir, s.Dir, s.Files, j, s.check)
}

// swapHeld swaps in files of staging, see swap, with check, unless nil,
// run first: staging is held meanwhile, see fileio.HoldDir, and removed
// once swapped.
func swapHeld(dir, staging string, files []string, j *Journal, check func() error) error {
	release, err := fileio.HoldDir(staging)
	if err != nil {
		return fmt.Errorf("staging folder: %w", err)
	}

	if check != nil {
		err = check()
	}

	if err == nil {
		err = swap(dir, staging, files, j, guard(dir, osOps()))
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
	before, err := previous(dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}

	order := slices.Clone(files)
	slices.SortStableFunc(order, func(a, b string) int {
		return cmp.Compare(boolInt(a == ExeName), boolInt(b == ExeName))
	})

	j.Files, j.Was = slices.Sorted(slices.Values(files)), before.installed(j.From)
	j.carry(before)

	err = prepare(dir, order, before, j, fops)
	if err != nil {
		// Nothing was moved yet.
		j.Retry = true
		failed(j, fops)

		return errors.Join(err, writeJournal(dir, j, fops))
	}

	err = move(dir, staging, order, j, fops)
	if err != nil {
		j.Retry = true

		return errors.Join(err, restore(dir, j, fops))
	}

	return nil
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
