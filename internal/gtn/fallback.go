package gtn

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
)

// oldFallbackName is the name of the fallback plan versions before wrote
// next to Name's, with the points by the sim's fixes by their positions
// only, should the GTN fail to import Name: no longer written, as the GTN
// imports those points by their idents.
const oldFallbackName = Name + "P"

// ourPlan is a plan as GFP writes it: what a fallback plan of ours is,
// see removeOldFallback.
var ourPlan = regexp.MustCompile(`^FPN/RI(?::F:(?:[A-Z0-9]+,)?[NS]\d{5}[EW]\d{6})+$`)

// removeOldFallback removes the fallback plan a version before wrote next
// to the plan, see oldFallbackName, once the plan is written, so that the
// pilot doesn't import its earlier route: only if it is ours, see
// removeOurs. One not SkyDemonConnect's is left alone and only logged,
// not told: the tray names that file nowhere, so the pilot has no reason
// to import it. Once it is gone or left alone, as logged, it isn't looked
// at again. A failure is logged once and tried again with the next write,
// without a retry of its own: it leaves Ready and the other files as they
// are.
func (w *Writer) removeOldFallback() {
	if w.oldFallbackDone {
		return
	}

	path := filepath.Join(w.dir, oldFallbackName+".gfp")
	err := w.removeOurs(path)

	switch {
	case err == nil:
		w.log.Printf("route: GTN: %s of a version before removed, as it is no longer written",
			path)
	case errors.Is(err, fs.ErrNotExist):
	case errors.Is(err, errNotOurs):
		w.log.Printf("route: GTN: %s isn't SkyDemonConnect's, left alone", path)
	default:
		if !w.oldFallbackFailed {
			w.oldFallbackFailed = true
			w.log.Printf("route: GTN: %s of a version before couldn't be removed, tried again "+
				"with the next write: %v", path, err)
		}

		return
	}

	w.oldFallbackDone = true
}

// removeOurs removes the plan at path if it is ours, a plan as GFP
// writes it, see own, else returns why not: an error fs.ErrNotExist
// matches for none, errNotOurs for one not SkyDemonConnect's. The folder
// is checked, see checkDir, only before a file is removed: it is read
// without following a link.
func (w *Writer) removeOurs(path string) error {
	_, err := w.own(path, maxPlan, ourPlan.Match)
	if err != nil {
		return err
	}

	held, err := checkDir(filepath.Dir(path), w.check)
	if err != nil {
		return err
	}

	defer held.release()

	err = os.Remove(path)
	if err != nil {
		return fmt.Errorf("remove: %w", err)
	}

	return nil
}
