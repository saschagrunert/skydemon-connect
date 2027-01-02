package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

const (
	// distancesFile holds the pilot's own takeoff and landing distances, see
	// ownDistances, in the app's folder.
	distancesFile = "distances.json"
	// maxOwn is how many aircraft's are kept: the one changed longest ago goes
	// first. maxDistances is how large the file may be, in bytes, far more
	// than those.
	maxOwn       = 200
	maxDistances = 128 << 10
)

// errOwnNotKept: the file couldn't be read or written, logged with why. The
// route server's answer says it, to the plugins of any package: it names the
// folder without the full path, which holds the Windows user name.
var errOwnNotKept = errors.New(
	`couldn't keep your own figures in %LOCALAPPDATA%\SkyDemonConnect`)

// ownDistances keeps the pilot's own takeoff and landing distances, and the
// most crosswind the pilot wants, see routeserver.OwnFigures, by the aircraft
// as SkyDemon names it, in dir's distancesFile: SkyDemon's own files have no
// place for them, and are never written. The file is read once, and written as
// the pilot changes them.
type ownDistances struct {
	log *log.Logger
	// dir is the app's folder, "" for none.
	dir string
	// mu is held from the read to the write. kept is what the file holds,
	// once it was read, and failed why it last couldn't be, logged once, as
	// the EFB app asks every few seconds.
	mu     sync.Mutex
	kept   []routeserver.OwnFigures
	read   bool
	failed string
}

// Of are those of the aircraft of the name and registration, see
// routeserver.OwnDistances.
func (o *ownDistances) Of(name, registration string) routeserver.OwnFigures {
	o.mu.Lock()
	defer o.mu.Unlock()

	if o.load() != nil {
		return routeserver.OwnFigures{}
	}

	return o.of(name, registration)
}

// Keep keeps what change makes of the aircraft's, or lets go of them, where it
// leaves none, and logs it. A file that is there but can't be read just now,
// e.g. as another program holds it, isn't written: the EFB app asks again. One
// that is no list of the app's is written anew.
func (o *ownDistances) Keep(
	name, registration string, change func(own *routeserver.OwnFigures),
) error {
	if o.dir == "" {
		return errNoAppDir
	}

	o.mu.Lock()
	defer o.mu.Unlock()

	if o.load() != nil {
		return errOwnNotKept
	}

	newest := o.of(name, registration)
	newest.Name, newest.Registration = name, registration
	change(&newest)

	kept := slices.DeleteFunc(slices.Clone(o.kept), func(own routeserver.OwnFigures) bool {
		return own.Is(name, registration)
	})
	if !newest.IsNone() {
		kept = append(kept, newest)
	}

	kept = kept[max(len(kept)-maxOwn, 0):]

	text, err := marshalOwn(kept)
	if err == nil {
		err = userfolders.WriteAppFile(o.dir, distancesFile, text)
	}

	if err != nil {
		o.log.Printf("distances: your own for %q aren't kept: %v", newest.Name, err)

		return errOwnNotKept
	}

	o.kept = kept
	o.log.Printf("distances: your own for %q: %s", name, ownText(&newest))

	return nil
}

// of is Of, of the file as it was read.
func (o *ownDistances) of(name, registration string) routeserver.OwnFigures {
	for _, own := range o.kept {
		if own.Is(name, registration) {
			return own
		}
	}

	return routeserver.OwnFigures{}
}

// ownText is own for the log.
func ownText(own *routeserver.OwnFigures) string {
	text := func(m int) string {
		if m == 0 {
			return "the handbook's"
		}

		return fmt.Sprintf("%d m", m)
	}

	out := "takeoff " + text(own.TakeoffM) + ", landing " + text(own.LandingM)
	if own.CrossLimitKt > 0 {
		out += fmt.Sprintf(", at most %d kt of crosswind", own.CrossLimitKt)
	}

	return out
}

// load reads the file, unless it was read: nothing without it, or for one that
// is none of the app's or too big, which is logged. The error is that of a
// file there which can't be read now.
func (o *ownDistances) load() error {
	if o.read || o.dir == "" {
		return nil
	}

	text, err := userfolders.ReadAppFileAtMost(filepath.Join(o.dir, distancesFile), maxDistances)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		err = nil
	case errors.Is(err, fileio.ErrTooBig):
	case err != nil:
		if why := err.Error(); why != o.failed {
			o.failed = why
			o.log.Printf("distances: without your own: %s: %v", distancesFile, err)
		}

		return err
	default:
		o.kept, err = parseOwn(text)
	}

	if err != nil {
		o.log.Printf("distances: %s is none of SkyDemonConnect's, so it is noted anew: %v",
			distancesFile, err)
	}

	o.read = true

	return nil
}

// parseOwn reads those marshalOwn wrote: one that can't be an aircraft's is
// left out, as edited by hand. The error is that of a text that isn't such a
// list at all.
func parseOwn(text string) ([]routeserver.OwnFigures, error) {
	var kept []routeserver.OwnFigures

	err := json.Unmarshal([]byte(text), &kept)
	if err != nil {
		return nil, fmt.Errorf("your own figures: %w", err)
	}

	return slices.DeleteFunc(kept, func(own routeserver.OwnFigures) bool {
		return !own.IsValid()
	}), nil
}

// marshalOwn is the text of those kept, JSON, an aircraft a line.
func marshalOwn(kept []routeserver.OwnFigures) (string, error) {
	lines := make([]string, 0, len(kept))

	for i := range kept {
		line, err := json.Marshal(&kept[i])
		if err != nil {
			return "", fmt.Errorf("your own figures: %w", err)
		}

		lines = append(lines, string(line))
	}

	return "[\n" + strings.Join(lines, ",\n") + "\n]\n", nil
}
