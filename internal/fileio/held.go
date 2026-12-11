package fileio

import (
	"fmt"
	"path/filepath"
)

// Held is a folder held open, see Hold, to write files in.
type Held struct {
	path string
	dir  *heldDir
}

// Hold is HoldDir, for files written in the folder at path with Held's
// WriteOnce and WriteNew: they check, once the new file is there, that
// the folder is still no link. A user who may only add files to it may
// still make it a junction while it is empty, as holding it doesn't
// keep its attributes from changing; once a file is in it, it can't
// be one. Call Release once done.
//
// The new file is still made by path, not relative to the handle held:
// that would take NtCreateFile with the handle as its root, and renames
// and links of FileRenameInfo and FileLinkInformation relative to it,
// for each of Write's ways of putting the file in place. A junction made
// before the new file is there leads only that file, of a random name,
// elsewhere, for a moment: the check finds it then, and it is removed,
// never put in place. os.Root, which opens relative to a handle, would
// do for the new file, but not for those renames: Write's replacing of
// a file keeps going by path.
func Hold(path string) (*Held, error) {
	dir, err := holdDir(path)
	if err != nil {
		return nil, err
	}

	return &Held{path: path, dir: dir}, nil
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
func (h *Held) Release() { h.dir.release() }

// WriteOnce is fileio's WriteOnce of the file of name in the folder,
// see Hold.
func (h *Held) WriteOnce(name string, data []byte) error {
	path, err := h.file(name)
	if err != nil {
		return err
	}

	return write(path, data, 1, h.still)
}

// WriteNew is fileio's WriteNew of the file of name in the folder, see
// Hold.
func (h *Held) WriteNew(name string, data []byte) error {
	path, err := h.file(name)
	if err != nil {
		return err
	}

	return writeNew(path, data, placeNew, h.still)
}

// Path is the folder's path.
func (h *Held) Path() string { return h.path }

// Still returns why the folder held is no longer the one written to: it
// became a link, see Hold. A caller that writes in it by itself asks
// once its new file is there, before it puts it in place.
func (h *Held) Still() error { return h.still() }

// still is Still.
func (h *Held) still() error {
	err := h.dir.still()
	if err != nil {
		return fmt.Errorf("%s %w", h.path, err)
	}

	return nil
}

// file is the path of the file of name, a name only, in the folder.
func (h *Held) file(name string) (string, error) {
	if name == "" || filepath.Base(name) != name || name == "." || name == ".." {
		return "", fmt.Errorf("write %q in %s: %w", name, h.path, ErrNotRegular)
	}

	return filepath.Join(h.path, name), nil
}
