// Package fileio writes files whole or not at all, and reads them up to a
// size, for the files of other programs that SkyDemonConnect changes or
// reads: MSFS's exe.xml, the GTN's flight plan and SkyDemon's routes.
package fileio

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"
)

const (
	// Mode is the permission of the files Write writes.
	Mode = 0o644
	// replaceTries and replaceWait bound the retries of replacing a file
	// that another program, e.g. a virus scanner or MSFS, has open.
	replaceTries = 10
	replaceWait  = 100 * time.Millisecond
)

// ErrTooBig is a file larger than ReadAtMost reads.
var ErrTooBig = errors.New("file too large")

// Write writes data to path through a new file in the same folder, synced
// and then renamed over path, so that no program ever reads half of it. On
// an error the new file is removed and path is left as it was. A path
// another program has open is tried again for about a second.
func Write(path string, data []byte) error { return write(path, data, replaceTries) }

// WriteOnce is Write without waiting for a path another program has open,
// for a caller that tries again later by itself.
func WriteOnce(path string, data []byte) error { return write(path, data, 1) }

func write(path string, data []byte, tries int) error {
	f, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*.tmp")
	if err != nil {
		return fmt.Errorf("write: %w", err)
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

	if err == nil {
		err = replace(tmp, path, tries, os.Rename, busy, time.Sleep)
	}

	if err != nil {
		_ = os.Remove(tmp)

		return fmt.Errorf("write: %w", err)
	}

	return nil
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
