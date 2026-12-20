// Package fileio writes files whole or not at all, and opens and reads
// them, up to a size, again for about a second while another program has
// them open: SkyDemonConnect's own files and those of other programs it
// changes or reads, e.g. MSFS's exe.xml, the GTN's flight plan and
// SkyDemon's routes. The app's other packages read files through it
// only, which the linter checks; the dev tools under
// internal/plugin/genscripts are the exception.
package fileio

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const (
	// Mode is the permission of the files Write writes, elsewhere.
	// Windows ignores it but for its write bit: a new file takes the
	// permissions its folder passes on, e.g. those of %LOCALAPPDATA%, the
	// user's own, or of a folder directly under D:\, which every user
	// may change.
	Mode = 0o644
	// DirMode is the permission of the folders WriteMkdir makes, the
	// user's own, elsewhere. Windows ignores it as Mode's: see there.
	DirMode = 0o700
	// replaceTries and replaceWait bound the retries of replacing a file
	// that another program, e.g. a virus scanner or MSFS, has open.
	replaceTries = 10
	replaceWait  = 100 * time.Millisecond
	// tempExt ends the name of a new file of Write's: the file's name, a
	// random number and tempExt, e.g. AT.bin.gz.123.tmp.
	tempExt = ".tmp"
	// MaxTempSuffix is the longest a new file of Write's, or WriteNew's,
	// adds to the file's name: "." and os.CreateTemp's random number, of
	// up to 10 digits, and tempExt. A caller leaves room for it in a name.
	MaxTempSuffix = len(".4294967295") + len(tempExt)
)

// Errors of a file not of the kind wanted, for the callers of this and
// other packages to wrap with the file's name.
var (
	// ErrTooBig is a file larger than ReadAtMost reads.
	ErrTooBig = errors.New("file too large")
	// ErrNotRegular is a file that isn't a regular one, e.g. a folder, or
	// a link where none is followed.
	ErrNotRegular = errors.New("is not a regular file")
	// ErrNotDir is a folder that isn't one, e.g. a file, or a link where
	// none is followed.
	ErrNotDir = errors.New("is not a folder")
)

// noSync is SkipSyncs': the new files aren't synced.
var noSync atomic.Bool //nolint:gochecknoglobals // a test's switch, see SkipSyncs

// SkipSyncs stops syncing the new files of Write and the others to the
// disk, for tests only, from a TestMain: syncs guard against a power cut,
// which a test doesn't have, and make up most of the time of the tests
// that write many files, e.g. at each step of an update. Outside a test
// binary it does nothing, so the app always syncs. The tests of this
// package keep syncing.
func SkipSyncs() { noSync.Store(testing.Testing()) }

// Write writes data to path through a new file in the same folder, synced
// and then renamed over path, so that no program ever reads half of it. On
// an error the new file is removed and path is left as it was. A path
// another program has open is tried again for about a second. A new file
// of path's that an earlier write left, e.g. on a crash, is removed.
func Write(path string, data []byte) error { return write(path, data, replaceTries) }

// WriteMkdir is Write, making path's folder, and those above it, first
// if needed, see DirMode.
func WriteMkdir(path string, data []byte) error {
	err := os.MkdirAll(filepath.Dir(path), DirMode)
	if err != nil {
		return err
	}

	return Write(path, data)
}

// WriteOnce is Write without waiting for a path another program has open,
// for a caller that tries again later by itself. A new file left open by
// another program is removed in the background.
func WriteOnce(path string, data []byte) error { return write(path, data, 1) }

// WriteDated is Write of a file modified at modified, as the new file is
// dated before it is renamed over path: no program sees it at path with
// another time.
func WriteDated(path string, data []byte, modified time.Time) error {
	return writeDated(path, data, replaceTries, modified)
}

// write is Write, tried tries times.
func write(path string, data []byte, tries int) error {
	return writeDated(path, data, tries, time.Time{})
}

// writeDated is write of a file modified at modified, the time it is
// written for the zero time.
func writeDated(path string, data []byte, tries int, modified time.Time) error {
	tmp, err := temp(path, data)
	if err == nil && !modified.IsZero() {
		// A virus scanner checking the new file may hold it a moment, as
		// for replace.
		err = whileBusy(tries, func() error { return os.Chtimes(tmp, modified, modified) },
			busy, time.Sleep)
	}

	if err == nil {
		err = replace(tmp, path, tries, os.Rename, busy, time.Sleep)
	}

	if err != nil {
		if tmp != "" {
			removeNew(tmp, tries, os.Remove, busy, time.Sleep, func(f func()) { go f() })
		}

		return fmt.Errorf("write: %w", err)
	}

	return nil
}

// temp writes data to a new file in path's folder, synced, and returns
// its name; "" when none was made. On an error the new file is still
// there, for the caller to remove. New files of path's left over by
// earlier writes, e.g. a crash's, are removed first, see sweeper.
func temp(path string, data []byte) (string, error) {
	leftovers.sweep(path)

	f, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*"+tempExt)
	if err != nil {
		return "", err
	}

	tmp := f.Name()

	return tmp, writeTemp(f, data, func() error { return os.Chmod(tmp, Mode) })
}

// writeTemp writes data to f, a new file, syncs and closes it, and then
// gives it its mode with chmod, see Mode. Its error is the first, on one
// line, as the log takes it: closing matters only once the rest worked.
func writeTemp(f *os.File, data []byte, chmod func() error) error {
	_, err := f.Write(data)
	if err == nil && !noSync.Load() {
		err = f.Sync()
	}

	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}

	if err == nil {
		err = chmod()
	}

	return err
}

// IsTemp reports whether the file of name is a new file of Write's, see
// temp, of a file whose name ends in ext, e.g. AT.bin.gz.123.tmp of
// .bin.gz: one left over, e.g. by a crash, for a caller to delete.
func IsTemp(name, ext string) bool {
	rest, ok := strings.CutSuffix(name, tempExt)
	i := strings.LastIndexByte(rest, '.')

	return ok && i > 0 && i < len(rest)-1 && strings.HasSuffix(rest[:i], ext)
}

// WriteNew writes data to path as Write does, but only if there is no
// file at path, also one made meanwhile by another program: then it
// returns an error that is fs.ErrExist. How the new file is put at path
// without replacing one is placeNew's, of each system.
func WriteNew(path string, data []byte) error { return writeNew(path, data, placeNew) }

// writeNew is WriteNew, with place putting the new file at path, or a
// test's.
func writeNew(path string, data []byte, place func(tmp, path string) error) error {
	f, err := newStaged(path, data)
	if err != nil {
		return err
	}

	defer f.remove()

	err = place(f.tmp, f.path)
	if err != nil {
		return fmt.Errorf("write: %w", err)
	}

	return nil
}

// staged is a new file of WriteNew's, written and synced beside the file
// it is for, to be put there later: see newStaged.
type staged struct {
	tmp, path string
}

// newStaged writes data to a new file in path's folder, synced, as
// WriteNew does, for placeAt to put at path, or a name beside it, later:
// path then changes only by the rename, not for as long as the write
// takes. Call remove once done.
func newStaged(path string, data []byte) (*staged, error) {
	tmp, err := temp(path, data)
	f := &staged{tmp: tmp, path: path}

	if err != nil {
		f.remove()

		return nil, fmt.Errorf("write: %w", err)
	}

	return f, nil
}

// placeAt puts the new file at path, the one it was written for or
// another name in its folder, as WriteNew does: only if there is no file
// at path, also one made meanwhile by another program, else it returns
// an error that is fs.ErrExist. A file is written once for the names a
// caller tries in turn, e.g. Copies', until one is free, see
// SaveFirstFree. Once placed, the file is at path only.
func (f *staged) placeAt(path string) error {
	err := placeNew(f.tmp, path)
	if err != nil {
		return fmt.Errorf("write: %w", err)
	}

	return nil
}

// remove removes the new file if it is still there, e.g. not put at its
// path, or linked there, see placeNew: a virus scanner's hold on it is
// waited for, as Write does.
func (f *staged) remove() {
	if f.tmp != "" {
		removeTemp(f.tmp, replaceTries, os.Remove, busy, time.Sleep)
	}
}

// removeNew removes tmp, the new file of a write that failed, which a
// virus scanner may still have open, as in writeNew: tried tries times,
// as often as the replace, so that WriteOnce doesn't wait. Still there,
// the rest of replaceTries go on in the background, by spawn, so that a
// caller that tries again later doesn't leave a file each time.
func removeNew(
	tmp string,
	tries int,
	remove func(string) error,
	busy func(error) bool,
	sleep func(time.Duration),
	spawn func(func()),
) {
	if removeTemp(tmp, tries, remove, busy, sleep) || tries >= replaceTries {
		return
	}

	spawn(func() {
		sleep(replaceWait)
		removeTemp(tmp, replaceTries-tries, remove, busy, sleep)
	})
}

// removeTemp removes tmp, if it is still there: a new file another
// program, e.g. a virus scanner, has open is tried again, tries times in
// all, replaceTries for about a second, so that none is left beside the
// file written. It reports whether trying again is no use: tmp is gone,
// or the error isn't one of a file open.
func removeTemp(
	tmp string,
	tries int,
	remove func(string) error,
	busy func(error) bool,
	sleep func(time.Duration),
) bool {
	for try := range tries {
		if try > 0 {
			sleep(replaceWait)
		}

		err := remove(tmp)
		if err == nil || errors.Is(err, fs.ErrNotExist) || !busy(err) {
			return true
		}
	}

	return false
}

// replace renames tmp to path, which replaces path, also on Windows. A
// file another program has open, e.g. a virus scanner just checking the
// new one, can't be replaced for a moment: busy errors are tried again,
// tries times in all.
func replace(
	tmp, path string,
	tries int,
	rename func(string, string) error,
	busy func(error) bool,
	sleep func(time.Duration),
) error {
	return whileBusy(tries, func() error { return rename(tmp, path) }, busy, sleep)
}

// whileBusy calls attempt, and again after replaceWait while it fails as
// busy tells, tries times in all, and returns its last error.
func whileBusy(
	tries int,
	attempt func() error,
	busy func(error) bool,
	sleep func(time.Duration),
) error {
	var err error

	for try := range tries {
		if try > 0 {
			sleep(replaceWait)
		}

		err = attempt()
		if err == nil || !busy(err) {
			return err
		}
	}

	return err
}

// ReadAtMost reads r to its end, at most n bytes of it: with more, it
// returns ErrTooBig.
func ReadAtMost(r io.Reader, n int64) ([]byte, error) {
	b, more, err := readLimited(r, n)

	switch {
	case err != nil:
		return nil, fmt.Errorf("read: %w", err)
	case more:
		return nil, ErrTooBig
	}

	return b, nil
}

// readLimited reads r to its end, at most n bytes of it, and reports
// whether it has more, of which it reads one byte only.
func readLimited(r io.Reader, n int64) ([]byte, bool, error) {
	b, err := io.ReadAll(io.LimitReader(r, n+1))

	return b, int64(len(b)) > n, err //nolint:wrapcheck // its callers wrap it as they need
}

// ReadFileAtMost reads the file at path, at most n bytes of it. A file
// another program has open for a moment, e.g. SkyDemon saving it or a
// virus scanner checking it, is read again for about a second, see
// WhileInUse. Each error names path: os's *fs.PathError, or, with more
// than n bytes, ErrTooBig, which is none, as the file could be read.
func ReadFileAtMost(path string, n int64) ([]byte, error) {
	return readWaiting(ReadFileAtMostOnce, path, n, time.Sleep)
}

// ReadFileAtMostOnce is ReadFileAtMost read once, without waiting for a
// file another program has open: for a caller that mustn't wait, or that
// tries again by itself soon, each of which says why.
func ReadFileAtMostOnce(path string, n int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	return readOpened(f, path, n)
}

// ReadRegularFileAtMost is ReadFileAtMost of a regular file only, not
// one through a link, for a folder another program, or user, may put a
// link in: a link or another kind of file, also one swapped for a link
// as it is opened, is ErrNotRegular, naming path too. A file of a folder
// OneDrive syncs isn't one, see IsFile. It is read again as
// ReadFileAtMost is.
func ReadRegularFileAtMost(path string, n int64) ([]byte, error) {
	return readWaiting(ReadRegularFileAtMostOnce, path, n, time.Sleep)
}

// ReadRegularFileAtMostOnce is ReadRegularFileAtMost read once, as
// ReadFileAtMostOnce is.
func ReadRegularFileAtMostOnce(path string, n int64) ([]byte, error) {
	return readRegular(path, n, func() {})
}

// ReadRegularWhileBusy is ReadRegularFileAtMost read again also while
// access to the file is refused, as Windows refuses it for a file being
// replaced, e.g. as SkyDemon saves it: as Write tries again, see busy. A
// real refusal shows after about a second. Any other error is returned
// at once, one still busy after the retries too.
func ReadRegularWhileBusy(path string, n int64) ([]byte, error) {
	return readRegularWhileBusy(path, n, busy, time.Sleep)
}

// Open opens the file at path for reading. One another program has open
// for a moment is opened again for about a second, see WhileInUse. Only
// the open is: a caller whose reads of it may be held up too, e.g. by
// another program's lock on its bytes, calls OpenOnce and reads the file
// in WhileInUse.
func Open(path string) (*os.File, error) {
	return whileInUse(func() (*os.File, error) { return os.Open(path) }, InUse, time.Sleep)
}

// OpenOnce is Open opened once, without waiting for a file another
// program has open: for a caller that mustn't wait, which says why, or in
// WhileInUse, which tries the whole read again.
func OpenOnce(path string) (*os.File, error) { return os.Open(path) }

// OpenIn is Open of the file of name in root, e.g. through no link out
// of a folder another user of the PC shares.
func OpenIn(root *os.Root, name string) (*os.File, error) {
	return whileInUse(func() (*os.File, error) { return root.Open(name) }, InUse, time.Sleep)
}

// OpenFS is Open of the file of name in fsys, e.g. os.DirFS's of a
// folder, or a test's.
func OpenFS(fsys fs.FS, name string) (fs.File, error) {
	return whileInUse(func() (fs.File, error) { return fsys.Open(name) }, InUse, time.Sleep)
}

// WhileInUse calls read, which reads a file, and again for about a second
// while it fails as another program has the file open, see InUse, and
// returns its last error. Any other error is returned at once, also a
// refused access, unlike ReadRegularWhileBusy: a file that isn't there,
// or that may not be read, holds up no start. The reads of this package,
// and Open, do so by themselves; read calls OpenOnce, or another Once,
// so that it doesn't wait twice.
func WhileInUse(read func() error) error {
	return whileBusy(replaceTries, read, InUse, time.Sleep)
}

// whileInUse is what attempt returns, which opens or reads a file, called
// again as WhileInUse calls read, with inUse telling the errors tried
// again and sleep waiting between: InUse and time.Sleep, or a test's.
//
//nolint:ireturn // T is the caller's own, not an interface of this package's
func whileInUse[T any](
	attempt func() (T, error),
	inUse func(error) bool,
	sleep func(time.Duration),
) (T, error) {
	var v T

	err := whileBusy(replaceTries, func() error {
		var err error

		v, err = attempt()

		return err
	}, inUse, sleep)

	return v, err
}

// readWaiting is read, a Once read, of path, at most n bytes, read again
// as WhileInUse calls its read, with sleep waiting between: time.Sleep,
// or a test's.
func readWaiting(
	read func(string, int64) ([]byte, error),
	path string,
	n int64,
	sleep func(time.Duration),
) ([]byte, error) {
	return whileInUse(func() ([]byte, error) { return read(path, n) }, InUse, sleep)
}

// readRegularWhileBusy is ReadRegularWhileBusy, with busy telling the
// errors tried again, and sleep waiting between: a test's.
func readRegularWhileBusy(
	path string,
	n int64,
	busy func(error) bool,
	sleep func(time.Duration),
) ([]byte, error) {
	return whileInUse(func() ([]byte, error) { return ReadRegularFileAtMostOnce(path, n) },
		busy, sleep)
}

// IsFile reports whether mode, as os.Lstat has it, is a file's: not a
// folder's, a link's, a pipe's or a device's. A file of a folder OneDrive
// syncs counts, a reparse point on Windows, which Go reports as irregular
// and fs.FileMode.IsRegular doesn't take. So does any other such point:
// one that leads to another file is told as it is opened, see readRegular.
func IsFile(mode fs.FileMode) bool { return mode.Type()&^fs.ModeIrregular == 0 }

// readRegular is ReadRegularFileAtMost, calling between after the file
// was looked at and before it is opened, e.g. a test's swap.
func readRegular(path string, n int64, between func()) ([]byte, error) {
	link, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}

	// On Windows, Lstat leaves the file's ID to SameFile, which reads it
	// then by path, of whatever is there by then: read now, as SameFile
	// keeps it, of the file looked at. One whose ID can't be read can't
	// be told from another.
	if !IsFile(link.Mode()) || !os.SameFile(link, link) {
		return nil, fmt.Errorf("%s %w", path, ErrNotRegular)
	}

	between()

	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	opened, err := f.Stat()
	if err != nil {
		return nil, err
	}

	if !os.SameFile(link, opened) {
		return nil, fmt.Errorf("%s %w", path, ErrNotRegular)
	}

	return readOpened(f, path, n)
}

// readOpened reads f, opened at path, at most n bytes of it, see
// ReadFileAtMost.
func readOpened(f *os.File, path string, n int64) ([]byte, error) {
	b, more, err := readLimited(f, n)

	switch {
	case err != nil:
		return nil, err // f's *fs.PathError, which names the file
	case more:
		return nil, fmt.Errorf("%s: %w", path, ErrTooBig)
	}

	return b, nil
}

// SamePath reports whether a and b name the same file, as Windows' paths
// do: ignoring case, and of their clean forms, e.g. without a trailing
// separator.
func SamePath(a, b string) bool { return strings.EqualFold(filepath.Clean(a), filepath.Clean(b)) }

// OnShare reports whether path starts with two separators, either kind,
// as a share's, \\host\share, or a device's, \\?\ or \\.\, does, or
// with an NT path's \??\, which may lead to a share too.
func OnShare(path string) bool {
	sep := func(c byte) bool { return c == '\\' || c == '/' }

	return len(path) >= 2 && sep(path[0]) && (sep(path[1]) || path[1] == '?')
}

// IsFolder is an error unless dir is a folder: ErrNotDir for one that
// isn't, e.g. a file.
func IsFolder(dir string) error {
	info, err := os.Stat(dir)

	switch {
	case err != nil:
		return err
	case !info.IsDir():
		return fmt.Errorf("%s %w", dir, ErrNotDir)
	}

	return nil
}
