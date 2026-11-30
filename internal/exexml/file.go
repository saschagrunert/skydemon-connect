package exexml

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// inFile names path in err, unless an error from the os package inside it
// already does.
func inFile(path string, err error) error {
	_, isPath := errors.AsType[*fs.PathError](err)
	_, isLink := errors.AsType[*os.LinkError](err)

	if isPath || isLink {
		return err
	}

	return fmt.Errorf("%s: %w", path, err)
}

func update(path string, enable bool, exePath, commandLine string) error {
	// A symlinked exe.xml stays a symlink: the file it points to is
	// edited.
	path, err := resolve(path)
	if err != nil {
		return err
	}

	orig, exists, err := readRaw(path)
	if err != nil {
		return err
	}

	b, existed, err := change(orig, enable, exePath, commandLine)
	if err != nil || b == nil {
		return err
	}

	// Also a blank file that is there can't be replaced when read-only.
	if exists && readOnly(path) {
		return errReadOnly
	}

	// A file that wasn't there, or is blank, is backed up as one without
	// entries.
	before := orig
	if !existed {
		before = []byte(skeleton)
	}

	return save(path, orig, exists, before, b)
}

// settable returns the text of the file at path, as update reads it, and
// whether update could add our entry to it: it can be read and decoded,
// and has room for the entry, or has it already.
func settable(path, exePath, commandLine string) (string, bool) {
	path, err := resolve(path)
	if err != nil {
		return "", false
	}

	orig, exists, err := readRaw(path)
	if err != nil {
		return "", false
	}

	b, _, err := change(orig, true, exePath, commandLine)
	if err != nil || b != nil && exists && readOnly(path) {
		return "", false
	}

	doc, _, err := decodeFile(orig)

	return doc, err == nil
}

// change returns the file orig with our entry added or removed, nil if
// that changes nothing, and whether orig is a file at all, not missing or
// blank.
func change(orig []byte, enable bool, exePath, commandLine string) ([]byte, bool, error) {
	doc, enc, err := decodeFile(orig)
	if err != nil {
		return nil, true, err
	}

	existed := doc != ""

	switch {
	case !existed && !enable:
		return nil, existed, nil // nothing to remove, and no reason to create the file
	case enable && entryState(doc, exePath, commandLine) == Ours:
		return nil, existed, nil // already there, e.g. on a retry after another file failed
	}

	out, err := edited(doc, enable, exePath, commandLine, enc)
	if err != nil || out == doc {
		return nil, existed, err
	}

	b, err := enc.encode(out)

	return b, existed, err
}

// save writes b over the file at path that held orig, or wasn't there
// unless exists, after backing up before, what orig means. It is checked
// for another installer's change before the backup, so that the backup is
// of what this change starts from, and again before the write, so as not
// to undo one made during the backup.
func save(path string, orig []byte, exists bool, before, b []byte) error {
	err := unchanged(path, orig, exists)
	if err != nil {
		return err
	}

	err = backup(path, before)
	if err != nil {
		return fmt.Errorf("backup: %w", err)
	}

	err = unchanged(path, orig, exists)
	if err != nil {
		return err
	}

	return fileio.Write(path, b)
}

// unchanged returns errChanged unless path still holds orig, or still
// isn't there unless exists: another installer changed it meanwhile, e.g.
// made it blank, whose change mustn't be undone.
func unchanged(path string, orig []byte, exists bool) error {
	now, there, err := readRaw(path)
	if err != nil {
		return err
	}

	if there != exists || !bytes.Equal(now, orig) {
		return errChanged
	}

	return nil
}

// resolve follows symlinks to the file path names. A missing file stays as
// it is, but a symlink that doesn't resolve is refused: replacing it with
// a new file would lose the link, e.g. to a synced drive not mounted now.
func resolve(path string) (string, error) {
	info, err := os.Lstat(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return path, nil
		}

		return "", err
	}

	if info.Mode()&fs.ModeSymlink == 0 {
		// Not a link itself; a linked folder above it is followed too.
		target, err := filepath.EvalSymlinks(path)
		if err != nil {
			return path, nil //nolint:nilerr // the file is there, as it is
		}

		return target, nil
	}

	target, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", errBrokenLink
	}

	return target, nil
}

// edited returns doc with our entry added or removed; an empty doc starts
// as the skeleton.
func edited(doc string, enable bool, exePath, commandLine string, enc encoding) (string, error) {
	if doc == "" {
		doc = skeleton
	}

	if !enable {
		return remove(doc), nil
	}

	return add(doc, exePath, commandLine, enc)
}

// backup keeps orig, the file at path as read before a change, twice: as
// prevExt, replaced before every change, so that the latest one can be
// undone, and as backupExt, written once before the first change ever and
// kept from then on.
func backup(path string, orig []byte) error {
	bak := path + backupExt

	info, err := os.Stat(bak)

	switch {
	case err == nil && !info.Mode().IsRegular():
		return fmt.Errorf("%s %w", filepath.Base(bak), errNotFile)
	case errors.Is(err, fs.ErrNotExist):
		err = fileio.Write(bak, orig)
		if err != nil {
			return err
		}
	case err != nil:
		return err
	}

	prev := path + prevExt

	info, err = os.Stat(prev)
	if err == nil && !info.Mode().IsRegular() {
		return fmt.Errorf("%s %w", filepath.Base(prev), errNotFile)
	}

	return fileio.Write(prev, orig)
}

// readRaw returns the file's bytes, and whether it is there: a missing
// file has none, nor has a blank one.
func readRaw(path string) ([]byte, bool, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}

	return b, err == nil, err
}
