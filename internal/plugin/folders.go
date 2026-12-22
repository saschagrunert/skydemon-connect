package plugin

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

// check returns why dir, the Community folder or one below it, isn't safe
// to change, see installAs; nil if it is, or there is no one to ask.
func (inst installing) check(dir string) error {
	if inst.owners == nil {
		return nil
	}

	return inst.eachLevel(dir, inst.checkOne)
}

// eachLevel calls visit with each folder on the way from the Community
// folder down to dir, below it, a level at a time, the one in the
// Community folder first, dir last, and stops at the first error, which
// it returns. Of the Community folder itself, it visits none; a dir that
// isn't below it is an error of errNotBelow.
func (inst installing) eachLevel(dir string, visit func(p string) error) error {
	rel, err := filepath.Rel(inst.community, dir)

	switch {
	case err == nil && rel == ".":
		return nil
	case err != nil || !filepath.IsLocal(rel):
		return fmt.Errorf("%s %w", dir, errNotBelow)
	}

	p := inst.community
	for name := range strings.SplitSeq(rel, string(filepath.Separator)) {
		p = filepath.Join(p, name)

		err = visit(p)
		if err != nil {
			return err
		}
	}

	return nil
}

// hold holds the Community folder open, for a copy run as administrator,
// see fileio.Hold, to Release once done, nil where it can't, and returns
// why it isn't safe to change: it, or a folder above it, is a link,
// others may replace it, or what is in it, or move a folder above it, or
// it can't be told, see installAs; nil if it is safe. blind reports that
// it isn't even safe to look in it: a link on the way that others may
// have put there, which could lead a read, as the administrator, e.g. to
// a share of theirs. The folders are asked from the drive's root down,
// so that none is opened through such a link: only the path as written
// is asked, not where a link of the user's own leads, which writes
// through it then refuse, see errUnsafeLink.
func (inst installing) hold() (*fileio.Held, bool, error) {
	above := inst.checkAboveAll()
	if above.behind != nil {
		return nil, true, above.behind
	}

	held, err := fileio.Hold(inst.community)
	link := errors.Is(err, fileio.ErrNotDir)

	switch {
	case link && above.exposure != nil:
		return nil, true, fmt.Errorf("%s %w, below %w", inst.community, errUnsafeLink,
			above.exposure)
	case link:
		err = fmt.Errorf("%s %w", inst.community, errUnsafeLink)
	case errors.Is(err, fs.ErrNotExist):
		err = fmt.Errorf("community folder: %w", err)
	case err != nil:
		err = unchecked(inst.community, "whether it is a folder", err)
	default:
		err = inst.checkOne(inst.community)
	}

	if above.unsafe != nil {
		err = above.unsafe
	}

	return held, false, err
}

// blind reports whether a copy run as administrator isn't to look in
// inst's Community folder at all, as hold tells, but without holding it:
// e.g. to read the token there, see Token. A Community folder that isn't
// there, e.g. on a drive unplugged, is none.
func (inst installing) blind() bool {
	above := inst.checkAboveAll()

	switch {
	case above.behind != nil:
		return true
	case above.exposure == nil:
		return false
	}

	link, err := inst.owners.Linked(inst.community)
	if errors.Is(err, fs.ErrNotExist) {
		return false
	}

	return link || err != nil
}

// aboveChecked is what checkAboveAll tells of the folders above the
// Community folder: the first reason one isn't safe, unsafe, nil for
// none; why the first that others may move, or what is in it, or that
// couldn't be told, is, exposure, nil for none, also of where a link of
// the user's own leads; and, once a link came below that one, why it is
// a link there, behind.
type aboveChecked struct {
	unsafe, exposure, behind error
}

// checkAboveAll asks the folders above the Community folder, from the
// drive's root down, see checkAbove, and stops at a link below one
// exposed, not to open anything through that link: see aboveChecked.
// Only the path as written is asked, and, of a link on it, who may move
// where it leads, as others could put a link of theirs there. A folder
// that isn't there, e.g. on a drive unplugged, exposes nothing.
func (inst installing) checkAboveAll() aboveChecked {
	var (
		above []string
		got   aboveChecked
	)

	for p := inst.community; filepath.Dir(p) != p; {
		p = filepath.Dir(p)
		above = append(above, p)
	}

	for _, p := range slices.Backward(above) {
		err := inst.checkAbove(p)

		switch {
		case err == nil:
			continue
		case errors.Is(err, errUnsafeLink) && got.exposure != nil:
			got.behind = fmt.Errorf("%w, below %w", err, got.exposure)

			return got
		case errors.Is(err, errUnsafeLink):
			got.exposure = inst.whereLeads(p)
		case !errors.Is(err, fs.ErrNotExist):
			got.exposure = cmpOr(got.exposure, err)
		}

		got.unsafe = cmpOr(got.unsafe, err)
	}

	return got
}

// whereLeads returns why where the link p, of the user's own, leads
// exposes what is below it: others may move it, or what is in it, or it
// can't be told; nil if not, or if it leads nowhere.
func (inst installing) whereLeads(p string) error {
	who, err := inst.owners.Above(p)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil
	case err != nil:
		return unchecked(p, "who may move where it leads", err)
	case len(who) > 0:
		return fmt.Errorf("where %s leads %w: %s", p, errUntrusted, strings.Join(who, ", "))
	}

	return nil
}

// cmpOr is first, unless nil, else then.
func cmpOr(first, then error) error {
	if first != nil {
		return first
	}

	return then
}

// stillAbove returns why the folder above p, a folder just made in it, or
// found there, of a copy run as administrator, may not have been the one
// checked when p was made: it became a link meanwhile, as an empty folder
// can be made a junction by one who may add to it; with p in it, it
// can't be any more. The Community folder is asked by its hold, see
// fileio.Held.Still, the others as Owners.Linked tells.
func (inst installing) stillAbove(p string) error {
	if inst.owners == nil {
		return nil
	}

	above := filepath.Dir(p)
	if above == inst.community && inst.held != nil {
		err := inst.held.Still()
		if err != nil {
			return fmt.Errorf("%s %w: %w", above, errUnsafeLink, err)
		}

		return nil
	}

	link, err := inst.owners.Linked(above)

	switch {
	case err != nil:
		return unchecked(above, "whether it is a link", err)
	case link:
		return fmt.Errorf("%s %w", above, errUnsafeLink)
	}

	return nil
}

// checkAbove returns why the folder p, above the Community folder, isn't
// safe on the way: it is a link, or others may move it, or what is in it.
func (inst installing) checkAbove(p string) error {
	return inst.checkWith(p, inst.owners.Above, "move")
}

// checkOne returns why the folder p, below the Community folder, isn't
// safe to change on the way: it is a link, or others may replace it.
func (inst installing) checkOne(p string) error {
	return inst.checkWith(p, inst.owners.Others, "replace")
}

// checkWith returns why the folder p isn't safe: it is a link, or others
// tells of others who may change it as what says, e.g. "replace".
func (inst installing) checkWith(
	p string,
	others func(string) ([]string, error),
	what string,
) error {
	link, err := inst.owners.Linked(p)

	switch {
	case err != nil:
		return unchecked(p, "whether it is a link", err)
	case link:
		return fmt.Errorf("%s %w", p, errUnsafeLink)
	}

	who, err := others(p)

	switch {
	case err != nil:
		return unchecked(p, "who may "+what+" it", err)
	case len(who) > 0:
		return fmt.Errorf("%s %w: %s", p, errUntrusted, strings.Join(who, ", "))
	}

	return nil
}

// unchecked is err, of asking of the folder p what says, e.g. "whether
// it is a link", as a refusal, see refused: a folder that can't be told
// safe isn't, e.g. one on a drive without access lists, such as FAT32,
// which everyone may change. One open in another program for a moment,
// see fileio.InUse, isn't, so that it is asked again, nor one that isn't
// there, e.g. on a drive unplugged.
func unchecked(p, what string, err error) error {
	if fileio.InUse(err) || errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("%s, %s: %w", p, what, err)
	}

	return fmt.Errorf("%s %w, as it can't tell %s: %w", p, errUntrusted, what, err)
}

// writeNew writes b to the new file p, in a folder of the package being
// written, which it makes first, see mkdirAll.
func (inst installing) writeNew(p string, b []byte) error {
	err := inst.mkdirAll(filepath.Dir(p))
	if err == nil {
		err = inst.writeIn(p, b)
	}

	if err != nil {
		return fmt.Errorf("install: %w", err)
	}

	return nil
}

// writeIn writes b to the new file p with fileio.WriteNew, in a folder
// checked: for a copy run as administrator, held meanwhile, see
// fileio.Hold, as another user who may add files to it could make it a
// junction while it is empty.
func (inst installing) writeIn(p string, b []byte) error {
	if inst.owners == nil {
		return fileio.WriteNew(p, b)
	}

	held, err := fileio.Hold(filepath.Dir(p))
	if errors.Is(err, fileio.ErrNotDir) {
		return fmt.Errorf("%s %w", filepath.Dir(p), errUnsafeLink)
	}

	if err != nil {
		return err
	}

	defer held.Release()

	err = held.WriteNew(filepath.Base(p), b)
	if errors.Is(err, fileio.ErrNotDir) {
		return fmt.Errorf("%s %w: %w", filepath.Dir(p), errUnsafeLink, err)
	}

	return err
}

// mkdirAll makes dir, below the Community folder, and the folders on the
// way, a level at a time, each checked, see checkOne, before going into
// it, and the one above it again once it is there, see stillAbove: a
// junction planted on the way stops it before anything is written there.
// The empty folder it made where such a junction leads, between the
// check and os.Mkdir, is left.
func (inst installing) mkdirAll(dir string) error {
	return inst.eachLevel(dir, func(p string) error {
		err := os.Mkdir(p, dirMode)
		if err != nil && !errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("make folder: %w", err)
		}

		return inst.checkMade(p)
	})
}

// checkMade returns why the folder p, just made or found by mkdirAll,
// isn't safe to go into, see checkOne, or the one above it is no longer
// the one checked, see stillAbove; nil without one to ask.
func (inst installing) checkMade(p string) error {
	if inst.owners == nil {
		return nil
	}

	err := inst.checkOne(p)
	if err != nil {
		return err
	}

	return inst.stillAbove(p)
}
