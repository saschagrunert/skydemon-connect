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

// xmlFile is an exe.xml as readXML reads it: path, the file the path
// given names, its symlinks followed, see resolve; orig, its bytes, and
// exists, whether it is there, see readRaw; doc and enc, its text and how
// it is stored, see decodeFile.
type xmlFile struct {
	path, doc string
	orig      []byte
	exists    bool
	enc       encoding
}

// readXML reads and decodes the exe.xml at path, see xmlFile: a symlinked
// one is read, and so edited, where it points to, and stays a symlink.
func readXML(path string) (xmlFile, error) {
	path, err := resolve(path)
	if err != nil {
		return xmlFile{}, err
	}

	orig, exists, err := readRaw(path)
	if err != nil {
		return xmlFile{}, err
	}

	doc, enc, err := decodeFile(orig)
	if err != nil {
		return xmlFile{}, err
	}

	return xmlFile{path: path, doc: doc, orig: orig, exists: exists, enc: enc}, nil
}

func update(path string, enable bool, target exe, commandLine string) error {
	f, err := readXML(path)
	if err != nil {
		return err
	}

	b, existed, err := f.change(enable, target, commandLine)
	if err != nil || b == nil {
		return err
	}

	// Also a blank file that is there can't be replaced when read-only.
	if f.exists && readOnly(f.path) {
		return errReadOnly
	}

	// A file that wasn't there, or is blank, is backed up as one without
	// entries.
	before := f.orig
	if !existed {
		before = []byte(skeleton)
	}

	return save(f.path, f.orig, f.exists, before, b)
}

// settable returns the text of the file at path, as update reads it, the
// exe's path as written into it, see exe.in, and whether update could add
// our entry to it: it can be read and decoded, and has room for the
// entry, or has it already. A file that can't hold the path, see
// errNoShortName, counts as long as update could remove the entry: one
// an older version wrote with character references, which matches the
// path itself, reads as ours, so that unticking removes it.
func settable(path string, target exe, commandLine string) (string, string, bool) {
	f, err := readXML(path)
	if err != nil {
		return "", "", false
	}

	// Without a name the file holds, what counts is whether the entry
	// could be removed.
	exePath, err := target.in(f.enc)

	enable := err == nil
	if !enable {
		exePath = target.path
	}

	b, _, err := f.change(enable, target, commandLine)
	if err != nil || b != nil && f.exists && readOnly(f.path) {
		return "", "", false
	}

	return f.doc, exePath, true
}

// change returns the file f with our entry for target added or removed,
// nil if that changes nothing, and whether f is a file at all, not
// missing or blank.
func (f *xmlFile) change(enable bool, target exe, commandLine string) ([]byte, bool, error) {
	existed := f.doc != ""
	if !existed && !enable {
		return nil, existed, nil // nothing to remove, and no reason to create the file
	}

	var err error

	exePath := target.path
	if enable {
		exePath, err = target.in(f.enc)
		if err != nil {
			return nil, existed, err
		}
	}

	if enable && entryState(f.doc, exePath, commandLine) == Ours {
		return nil, existed, nil // already there, e.g. on a retry after another file failed
	}

	out, err := edited(f.doc, enable, exePath, commandLine, f.enc)
	if err != nil || out == f.doc {
		return nil, existed, err
	}

	b, err := f.enc.encode(out)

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

	target, err := filepath.EvalSymlinks(path)

	switch {
	case err == nil:
		return target, nil
	case info.Mode()&fs.ModeSymlink == 0:
		// Not a link itself, whose folders, linked ones followed, didn't
		// resolve: the file is there, as it is.
		return path, nil
	default:
		return "", errBrokenLink
	}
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
		return fmt.Errorf("%s %w", filepath.Base(bak), fileio.ErrNotRegular)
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
		return fmt.Errorf("%s %w", filepath.Base(prev), fileio.ErrNotRegular)
	}

	return fileio.Write(prev, orig)
}

// maxXML is far more than any exe.xml: MSFS's are a few KiB.
const maxXML = 1 << 20

// readRaw returns the file's bytes, and whether it is there: a missing
// file has none, nor has a blank one. One larger than maxXML is
// errTooBig, and not read further.
func readRaw(path string) ([]byte, bool, error) {
	b, err := fileio.ReadFileAtMost(path, maxXML)

	switch {
	case errors.Is(err, os.ErrNotExist):
		return nil, false, nil
	case errors.Is(err, fileio.ErrTooBig):
		return nil, true, errTooBig
	}

	return b, err == nil, err
}
