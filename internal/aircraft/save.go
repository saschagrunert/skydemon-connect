package aircraft

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// Ext is the extension of SkyDemon's aircraft files.
const Ext = ".aircraft"

// errNotLocal: the folder to save into isn't below the one given.
var errNotLocal = errors.New("not a folder below")

// FileBase is the name of p's file without its extension, as SkyDemon
// names its aircraft's files, "<name> (<registration>)", e.g. "Cessna
// 172S (D-EXXX)", with one space before the parenthesis: a name SkyDemon
// keeps with a space at its end, as typed, makes two. It is as a Windows
// file's name can hold it, see fileio.SafeName, and ends in the
// parenthesis, which Windows keeps. The name and the registration are
// clean and bounded already, see Parse.
func (p *Profile) FileBase() string {
	return fileio.SafeName(p.Name + " (" + p.Registration + ")")
}

// Save writes data into the folder rel below root, e.g.
// SkyDemonConnect\Aircraft below the Documents folder, making the folders
// below root as needed, as base and Ext, and returns the file's name:
// never over a file, also one made meanwhile, but as "base 2", "base 3"
// and so on, the first free one. A folder below root that is a link, or
// on Windows a junction, isn't saved into, nor made a folder in: a
// program could point it anywhere. Each is held meanwhile, see
// fileio.Hold, so that none is swapped for one.
func Save(root, rel, base string, data []byte) (string, error) {
	dir, release, err := holdFolders(root, rel)
	if err != nil {
		return "", err
	}

	defer release()

	// Written once, for each name tried.
	f, err := fileio.NewTemp(filepath.Join(dir.Path(), base+Ext), data)
	if err != nil {
		return "", fmt.Errorf("save %s: %w", base+Ext, err)
	}

	defer f.Remove()

	// With the new file in it, the folder can't be made a link any more.
	err = dir.Still()
	if err != nil {
		return "", fmt.Errorf("save %s: %w", base+Ext, err)
	}

	name, err := fileio.FirstFree(dir.Path(), fileio.Numbered(base, Ext),
		func(path string) (bool, error) { return f.TryAt(path, nil) })

	switch {
	case errors.Is(err, fileio.ErrNoFreeName):
		return "", fmt.Errorf("%w for %s: delete old ones in %s", err, base, dir.Path())
	case err != nil:
		return "", fmt.Errorf("save %w", err)
	}

	return name, nil
}

// holdFolders makes the folders of rel, a local path, below root, the
// first in root, each in the one before, and holds each, see
// fileio.Hold, until release is called; it returns the last: an error
// for one that is no folder itself, e.g. a link, or on Windows a
// junction, which nothing is made in. Each is checked again once the next
// is in it, see fileio.Held.Still.
func holdFolders(root, rel string) (*fileio.Held, func(), error) {
	if !filepath.IsLocal(rel) {
		return nil, nil, fmt.Errorf("%s: %w", rel, errNotLocal)
	}

	var held []*fileio.Held

	release := func() {
		for _, h := range slices.Backward(held) {
			h.Release()
		}
	}

	dir := filepath.Clean(root)

	for part := range strings.SplitSeq(filepath.Clean(rel), string(filepath.Separator)) {
		dir = filepath.Join(dir, part)

		err := os.Mkdir(dir, fileio.DirMode)
		if err != nil && !errors.Is(err, fs.ErrExist) {
			release()

			return nil, nil, fmt.Errorf("make %s: %w", dir, err)
		}

		h, err := fileio.Hold(dir)
		if err != nil {
			release()

			if errors.Is(err, fileio.ErrNotDir) {
				return nil, nil, fmt.Errorf("%s %w itself, e.g. a link: not saved into it", dir,
					fileio.ErrNotDir)
			}

			return nil, nil, fmt.Errorf("%s: %w", dir, err)
		}

		// The folder before, held empty, may have been made a junction
		// before this one was in it, which leads this one elsewhere; with
		// it in it, it can't be one any more.
		if len(held) > 0 {
			err = held[len(held)-1].Still()
			if err != nil {
				h.Release()
				release()

				return nil, nil, fmt.Errorf("%w itself, e.g. a link: not saved into it", err)
			}
		}

		held = append(held, h)
	}

	return held[len(held)-1], release, nil
}
