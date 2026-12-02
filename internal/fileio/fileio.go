// Package fileio writes files whole or not at all, and reads them up to a
// size, for the files of other programs that SkyDemonConnect changes or
// reads: MSFS's exe.xml, the GTN's flight plan and SkyDemon's routes.
package fileio

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	// Mode is the permission of the files Write writes.
	Mode = 0o644
	// DirMode is the permission of the folders WriteMkdir makes: the
	// user's own.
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

// ErrTooBig is a file larger than ReadAtMost reads.
var ErrTooBig = errors.New("file too large")

// Write writes data to path through a new file in the same folder, synced
// and then renamed over path, so that no program ever reads half of it. On
// an error the new file is removed and path is left as it was. A path
// another program has open is tried again for about a second.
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

func write(path string, data []byte, tries int) error {
	tmp, err := temp(path, data)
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
// there, for the caller to remove.
func temp(path string, data []byte) (string, error) {
	f, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*"+tempExt)
	if err != nil {
		return "", err
	}

	tmp := f.Name()

	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}

	err = errors.Join(err, f.Close())
	if err == nil {
		err = os.Chmod(tmp, Mode)
	}

	return tmp, err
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
	f, err := NewTemp(path, data)
	if err != nil {
		return err
	}

	defer f.Remove()

	return f.place(place)
}

// Temp is a new file of WriteNew's, written and synced beside the file it
// is for, to be put there later: see NewTemp.
type Temp struct {
	tmp, path string
}

// NewTemp writes data to a new file in path's folder, synced, as WriteNew
// does, for Place to put at path later: path then changes only by the
// rename, not for as long as the write takes. Call Remove once done.
func NewTemp(path string, data []byte) (*Temp, error) {
	tmp, err := temp(path, data)
	f := &Temp{tmp: tmp, path: path}

	if err != nil {
		f.Remove()

		return nil, fmt.Errorf("write: %w", err)
	}

	return f, nil
}

// Place puts the new file at its path, as WriteNew does: only if there
// is no file at path, also one made meanwhile by another program, else
// it returns an error that is fs.ErrExist.
func (f *Temp) Place() error { return f.place(placeNew) }

// Remove removes the new file if it is still there, e.g. not put at its
// path, or linked there, see placeNew: a virus scanner's hold on it is
// waited for, as Write does.
func (f *Temp) Remove() {
	if f.tmp != "" {
		removeTemp(f.tmp, replaceTries, os.Remove, busy, time.Sleep)
	}
}

// place is Place, with place putting the new file at path, or a test's.
func (f *Temp) place(place func(tmp, path string) error) error {
	err := place(f.tmp, f.path)
	if err != nil {
		return fmt.Errorf("write: %w", err)
	}

	return nil
}

// MoveNew moves the file at src to dst, unless there is a file at dst,
// also one made meanwhile by another program: then it returns an error
// that is fs.ErrExist. A file another program has open for a moment is
// tried again, as Write does. How the file is moved without replacing one
// is moveNew's, of each system.
func MoveNew(src, dst string) error {
	err := replace(src, dst, replaceTries, moveNew, busy, time.Sleep)
	if err != nil {
		return fmt.Errorf("move: %w", err)
	}

	return nil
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
	var err error

	for try := range tries {
		if try > 0 {
			sleep(replaceWait)
		}

		err = rename(tmp, path)
		if err == nil || !busy(err) {
			return err
		}
	}

	return err
}

// ReadAtMost reads r to its end, at most n bytes of it: with more, it
// returns ErrTooBig.
func ReadAtMost(r io.Reader, n int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, n+1))
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	if int64(len(b)) > n {
		return nil, ErrTooBig
	}

	return b, nil
}
