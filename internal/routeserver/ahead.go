package routeserver

import (
	"cmp"
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// maxAhead is how many files dated ahead are kept in Config's
	// AheadFile, far more than a pilot has, and maxAheadFile how large
	// that file may be read.
	maxAhead     = 64
	maxAheadFile = 64 << 10
)

// ahead are the route files dated ahead of the PC's clock when they were
// first seen, e.g. saved on a PC whose clock is ahead and synced by
// OneDrive, by path: their sizes, modification times, and when they were
// first seen, kept in Config's AheadFile across starts. Such a file
// counts as saved then, not on its date, which would keep it the newest
// until the clock got there, also over the routes saved after it. One
// found by the first look of a start without a record counts as older
// than any other route, as when it came isn't known: it may have come
// days ago, while SkyDemonConnect didn't run: unless the PC's clock was
// behind then, and is set right while it runs, see settled. looked is set
// once a look ended. unread is whether Config's AheadFile is there but
// couldn't be read at the start, e.g. held by a virus scanner: it isn't
// written then, so that the record lasts for the next start. Only the
// look running uses it, see lookNow.
type ahead struct {
	files  map[string]seenAhead
	looked bool
	unread bool
	// passed is how long after then now is, by the clock that setting the
	// PC's doesn't change, see passed: a test's.
	passed func(then, now time.Time) time.Duration
}

// seenAhead is a file of ahead: its size and modification time, and when
// it was first seen, the zero time for not known. found is when this
// start's first look found one not known ahead, also one a start before
// found, the zero time for others: it isn't kept in Config's AheadFile, as
// without this start's monotonic clock it tells nothing, see settled.
// settled is whether it isn't ahead any more, see there: nor is it kept.
type seenAhead struct {
	mod, seen, found time.Time
	size             int64
	settled          bool
}

// passed is how long after then now is, both of time.Now: by its
// monotonic clock, which setting the PC's clock doesn't change. On
// Windows it goes on while the PC sleeps.
func passed(then, now time.Time) time.Duration { return now.Sub(then) }

// settled is was, a file of a at now, whose first sight wasn't known,
// known after all where the PC's clock was behind at it and was set
// forward since, e.g. by Windows' time sync minutes after a start that
// found the hardware clock hours behind, as Linux beside Windows leaves
// it: found, by the clock as it is now, the file wasn't dated ahead, so
// it isn't one of a PC whose clock is, but was saved before the start.
// It counts as saved when found, by the clock as it was then: newer than
// the routes of before, and older than those saved since, also than one
// saved while the clock was still behind. Only until SkyDemonConnect
// ends: at the next start its date tells, as any file's, rather than a
// time of the clock that was behind, which says nothing beside another
// start's, e.g. of a PC whose clock begins at the same date each time.
// One dated ahead also by the clock set right stays not known.
// One a start before found, still ahead at this start's first look, e.g. as
// the clock is still behind, counts as found at it.
func (a *ahead) settled(was seenAhead, now time.Time) seenAhead {
	if !a.looked && was.seen.IsZero() && was.mod.After(now) {
		was.found = now
	}

	if was.found.IsZero() || a.passed == nil || was.mod.After(now.Add(-a.passed(was.found, now))) {
		return was
	}

	was.seen, was.found, was.settled = was.found, time.Time{}, true

	return was
}

// aheadTolerance is how far ahead of the PC's clock a file counts as
// saved now, also at a start's first look: a clock a little off, e.g.
// of the PC the route was saved on, isn't a route of another day.
const aheadTolerance = 2 * time.Minute

// savedAt is when f, found at now, counts as saved, as a, the files ahead
// of the look before, tells: its modification time, unless after now.
// One seen ahead before with the same size and time counts as saved when
// it was first seen, or, not known when, as the zero time, also once its
// date passed, which would make it the newest over a route saved since,
// but see settled.
// One newly ahead counts as saved now, at a start's first look only if
// within aheadTolerance, else as the zero time; once seen, a later look
// takes that, not its own now, which would keep it the newest over a
// route saved since. Those ahead it notes in seen, the files ahead of
// this look.
func (a *ahead) savedAt(f file, now time.Time, seen map[string]seenAhead) time.Time {
	was, ok := a.files[f.path]
	ok = ok && was.mod.Equal(f.mod) && was.size == f.size

	switch {
	case !f.mod.After(now) && !ok:
		return f.mod
	case ok:
		was = a.settled(was, now)
		seen[f.path] = was

		return was.seen
	case !f.mod.After(now.Add(aheadTolerance)):
		seen[f.path] = seenAhead{mod: f.mod, seen: now, size: f.size}

		return now
	}

	first := seenAhead{mod: f.mod, seen: now, size: f.size}
	if !a.looked {
		first.seen, first.found = time.Time{}, now
	}

	seen[f.path] = first

	return first.seen
}

// sameAhead reports whether a and b are the same file, seen at the same
// time.
func sameAhead(a, b seenAhead) bool {
	return a.mod.Equal(b.mod) && a.seen.Equal(b.seen) && a.size == b.size &&
		a.settled == b.settled
}

// keep takes seen as the files ahead now, from a look that ended, with
// those of before below skipped, folders the look couldn't read: their
// files may still be there, and would count as new ones else.
func (a *ahead) keep(seen map[string]seenAhead, skipped []string) {
	for path, f := range a.files {
		if _, ok := seen[path]; !ok && below(path, skipped) {
			seen[path] = f
		}
	}

	a.files, a.looked = seen, true
}

// below reports whether path is in one of folders, or below it.
func below(path string, folders []string) bool {
	return slices.ContainsFunc(folders, func(folder string) bool {
		return path == folder || strings.HasPrefix(path, folder+string(filepath.Separator))
	})
}

// savedAtMilli is saved as route.Route.SavedAt has it: 0 for the zero
// time, not known, which the plugins take as from an older
// SkyDemonConnect.
func savedAtMilli(saved time.Time) int64 {
	if saved.IsZero() {
		return 0
	}

	return saved.UnixMilli()
}

// logAhead logs, once, that f, the newest file, is dated ahead of the
// PC's clock, as the files ahead of the look before, was, didn't hold it
// so; or that it isn't any more, see settled.
func (s *Server) logAhead(f file, was ahead) {
	if f.saved.Equal(f.mod) {
		return
	}

	if before, ok := was.files[f.path]; ok && before.mod.Equal(f.mod) && before.size == f.size {
		if before.seen.IsZero() && !f.saved.IsZero() {
			s.log.Printf("route: %s isn't dated ahead any more, as this PC's clock was set "+
				"forward: it counts as saved as SkyDemonConnect started", f.path)
		}

		return
	}

	if f.saved.IsZero() {
		s.log.Printf("route: %s is dated %s, ahead of this PC's clock, and wasn't seen "+
			"before: it counts as older than the other routes; save it again on this PC "+
			"to make it the newest", f.path, f.mod.Format(time.DateTime))

		return
	}

	s.log.Printf("route: %s is dated %s, ahead of this PC's clock: it counts as saved now, "+
		"so that routes saved after it are newer", f.path, f.mod.Format(time.DateTime))
}

// aheadRecord is a file of ahead as Config's AheadFile keeps it: times in
// nanoseconds since 1970, seen 0 for not known.
type aheadRecord struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
	Mod  int64  `json:"mod"`
	Seen int64  `json:"seen"`
}

// readAhead is the files ahead kept in path, none for "" or a file that
// can't be read, which is logged unless it isn't there. It is read again
// for a moment while another program has it open. unread is whether it is
// there but still couldn't be read: not one too large or damaged, which
// may be replaced.
func (s *Server) readAhead(path string) (map[string]seenAhead, bool) {
	files := map[string]seenAhead{}
	if path == "" {
		return files, false
	}

	b, err := fileio.ReadRegularWhileBusy(path, maxAheadFile)
	unread := err != nil && !errors.Is(err, fs.ErrNotExist) && !errors.Is(err, fileio.ErrTooBig)

	var records []aheadRecord

	if err == nil {
		err = json.Unmarshal(b, &records)
	}

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return files, false
	case unread:
		s.log.Printf("route: the routes dated ahead of this PC's clock: %v: "+
			"not written in this run", err)

		return files, true
	case err != nil:
		s.log.Printf("route: the routes dated ahead of this PC's clock: %v", err)

		return files, false
	}

	return aheadOf(records), false
}

// aheadOf is the files ahead records keep, maxAhead of them at most.
func aheadOf(records []aheadRecord) map[string]seenAhead {
	files := map[string]seenAhead{}

	for _, r := range records {
		if len(files) == maxAhead {
			break
		}

		seen := time.Time{}
		if r.Seen != 0 {
			seen = time.Unix(0, r.Seen)
		}

		files[r.Path] = seenAhead{mod: time.Unix(0, r.Mod), seen: seen, size: r.Size}
	}

	return files
}

// keptFirst orders the times files ahead were first seen as keepAhead
// keeps them: the zero time, not known, first, then the latest.
func keptFirst(a, b time.Time) int {
	switch {
	case a.IsZero() && !b.IsZero():
		return -1
	case b.IsZero() && !a.IsZero():
		return 1
	}

	return b.Compare(a)
}

// keepAhead writes the files ahead to Config's AheadFile, at most
// maxAhead of them, if they changed since was; a failed write is logged.
// Those first seen at a time not known are kept first, see keptFirst:
// one left out would count as saved on its date again, as those settled
// are to. One that couldn't be read at the start isn't written, see
// ahead's unread.
func (s *Server) keepAhead(was ahead) {
	if s.cfg.AheadFile == "" || s.ahead.unread ||
		maps.EqualFunc(was.files, s.ahead.files, sameAhead) {
		return
	}

	files := maps.Clone(s.ahead.files)
	maps.DeleteFunc(files, func(_ string, f seenAhead) bool { return f.settled })

	paths := slices.SortedFunc(maps.Keys(files), func(a, b string) int {
		return cmp.Or(keptFirst(files[a].seen, files[b].seen), strings.Compare(a, b))
	})

	records := make([]aheadRecord, 0, min(len(paths), maxAhead))

	for _, path := range paths[:min(len(paths), maxAhead)] {
		f := files[path]

		seen := int64(0)
		if !f.seen.IsZero() {
			seen = f.seen.UnixNano()
		}

		records = append(records, aheadRecord{
			Path: path, Size: f.size, Mod: f.mod.UnixNano(), Seen: seen,
		})
	}

	b, _ := json.Marshal(records) //nolint:errchkjson // plain values

	err := fileio.WriteMkdir(s.cfg.AheadFile, b)
	if err != nil {
		s.log.Printf("route: the routes dated ahead of this PC's clock: %v", err)
	}
}
