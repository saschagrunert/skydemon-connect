package fileio

import (
	"errors"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

const (
	// maxTempTries bounds the random names a new file of Held's tries, as
	// os.CreateTemp does.
	maxTempTries = 10000
	// tempMode is a new file's mode until written, as os.CreateTemp's.
	tempMode = 0o600
)

// Held is a folder held open, see Hold, to write files in.
type Held struct {
	path string
	dir  *heldDir
	root *os.Root
}

// Hold is HoldDir, for files written in the folder at path with Held's
// WriteOnce and WriteNew: they check, once the new file is there, that
// the folder is still no link. A user who may only add files to it may
// still make it a junction while it is empty, as holding it doesn't
// keep its attributes from changing; once a file is in it, it can't
// be one. Call Release once done.
//
// The new file is made, put in place and removed relative to the folder
// held, through an os.Root of it, not by path: a junction made of the
// folder, or, elsewhere, a link put in its place, leads nothing written
// elsewhere, not even the new file for a moment, and a name can't lead
// out of the folder. On Windows, WriteNew puts its new file in place by
// path, once the folder was found still to be the one held, see
// placeHeld.
func Hold(path string) (*Held, error) {
	dir, err := holdDir(path)
	if err != nil {
		return nil, err
	}

	root, err := os.OpenRoot(path)
	if err == nil {
		err = dir.same(root)
		if err != nil {
			_ = root.Close()
		}
	}

	if err != nil {
		dir.release()

		return nil, fmt.Errorf("hold %s: %w", path, err)
	}

	return &Held{path: path, dir: dir, root: root}, nil
}

// HoldDir holds the folder at path, see Hold, until release is called.
func HoldDir(path string) (func(), error) {
	h, err := Hold(path)
	if err != nil {
		return nil, err
	}

	return h.Release, nil
}

// Release lets the folder go.
func (h *Held) Release() {
	_ = h.root.Close()
	h.dir.release()
}

// WriteOnce is fileio's WriteOnce of the file of name in the folder,
// see Hold.
func (h *Held) WriteOnce(name string, data []byte) error {
	return h.writeOnce(name, data, h.still)
}

// WriteNew is fileio's WriteNew of the file of name in the folder, see
// Hold.
func (h *Held) WriteNew(name string, data []byte) error {
	return h.writeNew(name, data, h.still)
}

// Path is the folder's path.
func (h *Held) Path() string { return h.path }

// Still returns why the folder held is no longer the one written to: it
// became a link, see Hold. A caller that writes in it by itself asks
// once its new file is there, before it puts it in place.
func (h *Held) Still() error { return h.still() }

// writeOnce is WriteOnce, with still, e.g. a test's, asked once the new
// file is there, as write does.
func (h *Held) writeOnce(name string, data []byte, still func() error) error {
	err := h.name(name)
	if err != nil {
		return err
	}

	h.sweep(name)

	tmp, err := h.temp(name, data)

	moved := still()
	if moved == nil && err == nil {
		err = replace(tmp, name, 1, h.root.Rename, busy, time.Sleep)
	}

	if moved != nil || err != nil {
		if tmp != "" {
			removeNew(tmp, 1, h.remove, busy, time.Sleep, func(f func()) { go f() })
		}

		return h.writeErr(moved, err)
	}

	return nil
}

// writeNew is WriteNew, with still, e.g. a test's, asked once the new
// file is there, as writeOnce does.
func (h *Held) writeNew(name string, data []byte, still func() error) error {
	err := h.name(name)
	if err != nil {
		return err
	}

	h.sweep(name)

	tmp, err := h.temp(name, data)
	if tmp != "" {
		defer removeTemp(tmp, replaceTries, h.remove, busy, time.Sleep)
	}

	moved := still()
	if moved == nil && err == nil {
		err = placeHeld(h, tmp, name)
	}

	if moved != nil || err != nil {
		return h.writeErr(moved, err)
	}

	return nil
}

// writeErr is the error of a write in the folder: moved, still's, which
// names the folder, where it was swapped once the new file was made, as
// that may be why it couldn't be made, e.g. in a folder made a junction;
// else err, whose names, os.Root's, are relative to the folder, after
// its path.
func (h *Held) writeErr(moved, err error) error {
	if moved != nil {
		return fmt.Errorf("write: %w", moved)
	}

	return fmt.Errorf("write in %s: %w", h.path, err)
}

// temp writes data to a new file in the folder, of name, a random number
// and tempExt, as fileio's temp does, and returns its name; "" when none
// was made.
func (h *Held) temp(name string, data []byte) (string, error) {
	for range maxTempTries {
		//nolint:gosec // a name to try, not a secret: O_EXCL takes a free one
		tmp := name + "." + strconv.FormatUint(uint64(rand.Uint32()), 10) + tempExt

		f, err := h.root.OpenFile(tmp, os.O_RDWR|os.O_CREATE|os.O_EXCL, tempMode)

		switch {
		case errors.Is(err, fs.ErrExist):
			continue
		case err != nil:
			return "", err
		}

		return tmp, writeTemp(f, data, func() error { return h.root.Chmod(tmp, Mode) })
	}

	return "", fmt.Errorf("new file for %s: %w", name, fs.ErrExist)
}

// sweep removes the new files of the folder's writes left over of name,
// e.g. by a crash between a write and its rename, see sweeper: listed,
// looked at and removed through the folder held, never by path.
func (h *Held) sweep(name string) {
	dir, _ := filepath.Split(filepath.Join(h.path, name))
	open := func() (*os.File, error) { return h.root.Open(".") }

	for _, tmp := range leftovers.take(dir, name, open, h.root.Lstat) {
		_ = h.root.Remove(tmp)
	}
}

// remove removes the file of name in the folder; once released, by path,
// for a new file still there whose removal goes on in the background.
func (h *Held) remove(name string) error {
	err := h.root.Remove(name)
	if errors.Is(err, os.ErrClosed) {
		return os.Remove(filepath.Join(h.path, name))
	}

	return err
}

// still is Still.
func (h *Held) still() error {
	err := h.dir.still()
	if err != nil {
		return fmt.Errorf("%s %w", h.path, err)
	}

	return nil
}

// name checks that name, of a file in the folder, is a name only.
func (h *Held) name(name string) error {
	if name == "" || filepath.Base(name) != name || name == "." || name == ".." {
		return fmt.Errorf("write %q in %s: %w", name, h.path, ErrNotRegular)
	}

	return nil
}
