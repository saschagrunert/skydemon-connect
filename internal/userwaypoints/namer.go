//go:build !js

package userwaypoints

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// maxFiles bounds how many files of user waypoints are read, by name:
	// far more than SkyDemon's own, one not synced and maybe some synced.
	maxFiles = 16
	// retryRead is when files are read again after one couldn't be,
	// although none changed, e.g. one OneDrive has in the cloud only,
	// offline, or one read while SkyDemon wrote it. Each read that fails
	// again doubles it, up to maxRetryRead.
	retryRead    = time.Minute
	maxRetryRead = 30 * time.Minute
)

// Namer names the pilot's user waypoints in a route by the files of
// SkyDemon's Waypoints folder, read again when they change.
type Namer struct {
	dir string
	log *log.Logger

	mu sync.Mutex
	// read is whether the files were read, and state their state then,
	// see State; byFile are the waypoints of each file listed, by its name,
	// as last read; list the waypoints of all, from by the file of each.
	read   bool
	state  string
	byFile map[string][]Waypoint
	list   []Waypoint
	from   []string
	// retryAt is when the files are read again as one couldn't be, zero
	// when all were, and retry the waits for it.
	retryAt time.Time
	retry   throttle.Backoff
	// logged is what was logged last of a route's points.
	logged []string
}

// NewNamer returns a namer of the user waypoints in the files of dir, the
// Waypoints folder, see Ext, which it reads, and logs what it read.
func NewNamer(dir string, l *log.Logger) *Namer {
	n := &Namer{dir: dir, log: l, retry: throttle.Backoff{Min: retryRead, Max: maxRetryRead}}

	n.mu.Lock()
	n.readIfChanged()
	n.mu.Unlock()

	return n
}

// State is what the files are now, each one's name, size and time, or
// why the folder can't be listed: it changes when a file is saved, added
// or deleted, and when a file that couldn't be read is due to be read
// again.
func (n *Namer) State() string {
	files, _, err := n.files()

	n.mu.Lock()
	defer n.mu.Unlock()

	return n.stateLocked(files, err)
}

// stateOf is State of the files listed, or the error of their listing.
func stateOf(files []file, err error) string {
	if err != nil {
		return "error: " + err.Error()
	}

	var b strings.Builder

	for _, f := range files {
		b.WriteString(f.name + "\x00" + strconv.FormatInt(f.size, 10) + "\x00" +
			strconv.FormatInt(f.mod, 10) + "\n")
	}

	return b.String()
}

// Local is a name for each of points, see nameOf: for one SkyDemon has
// as a user waypoint, see isUserWaypoint, the nearest of the files' user
// waypoints within matchM; empty for any other. The files are read again
// first if they changed. It logs nothing of the points, see LogNames: it
// names every route of a file, not only the one served.
func (n *Namer) Local(points []route.Point) []route.Name {
	n.mu.Lock()
	defer n.mu.Unlock()

	n.readIfChanged()

	names, _ := n.namesLocked(points)

	return names
}

// LogNames logs the points named, and the user waypoints not, of points,
// those of the route served, by the files as last read, without reading
// them: unless the same were logged last.
func (n *Namer) LogNames(points []route.Point) {
	n.mu.Lock()
	defer n.mu.Unlock()

	_, lines := n.namesLocked(points)

	if !slices.Equal(lines, n.logged) {
		n.logged = lines
		for _, line := range lines {
			n.log.Printf("route: %s", line)
		}
	}
}

// namesLocked are Local's names of points, by the files as last read,
// and what to log of them, see LogNames; with mu held.
func (n *Namer) namesLocked(points []route.Point) ([]route.Name, []string) {
	names := make([]route.Name, len(points))
	lines := []string{}
	named, users := 0, 0

	for i := range points {
		p := &points[i]
		if !isUserWaypoint(p) {
			continue
		}

		users++

		name, line := n.nameOf(i, p)
		if name.Name != "" {
			names[i] = name
			named++
		}

		if line != "" {
			lines = append(lines, line)
		}
	}

	if users > 0 {
		lines = append(lines, fmt.Sprintf("%d of %d user waypoints named from SkyDemon's "+
			"Waypoints folder", named, users))
	}

	return names, lines
}

// stateLocked is State of the files listed, or the error of their
// listing; with mu held.
func (n *Namer) stateLocked(files []file, err error) string {
	state := stateOf(files, err)
	if !n.retryAt.IsZero() && !time.Now().Before(n.retryAt) {
		state += "\x00retry"
	}

	return state
}

// nameOf is the name of the ith point, p, by the nearest user waypoint
// within matchM, and what to log of it, "" for nothing; with mu held.
func (n *Namer) nameOf(i int, p *route.Point) (route.Name, string) {
	w, metres := nearest(n.list, p.Lat, p.Lon)

	switch {
	case w < 0:
		return route.Name{}, ""
	case metres > matchM:
		return route.Name{}, fmt.Sprintf("point %d (%s) is none of your user waypoints "+
			"in SkyDemon within %d m, the nearest is %.0f m away", i+1, p.Type, matchM, metres)
	}

	name := nameOf(&n.list[w])
	if name.Name == "" {
		return name, ""
	}

	id := ""
	if name.Ident != "" {
		id = " (" + name.Ident + ")"
	}

	return name, fmt.Sprintf("point %d (%s) is your user waypoint %q%s, %.0f m away, of %s",
		i+1, p.Type, name.Name, id, metres, n.from[w])
}

// readIfChanged reads the files again if they changed since they were
// read, and logs what it read; one that can't be read, e.g. as another
// program has it open, goes by what was read of it last. With mu held.
func (n *Namer) readIfChanged() {
	files, skipped, err := n.files()

	if n.read && n.stateLocked(files, err) == n.state {
		return
	}

	// Without the retry due: what State says until a file changes or
	// another retry is.
	last := n.byFile
	n.read, n.state, n.list, n.from = true, stateOf(files, err), nil, nil
	n.byFile = make(map[string][]Waypoint, len(files))
	n.retryAt = time.Time{}

	if n.logUnlisted(files, err) {
		return
	}

	read := []string{}
	failed := false

	for _, f := range files {
		list, err := readFile(filepath.Join(n.dir, f.name))
		if err != nil {
			n.log.Printf("route: user waypoints: %s: %v", filepath.Join(n.dir, f.name), err)

			failed = true
			list = last[f.name]
		} else {
			read = append(read, fmt.Sprintf("%d in %s", len(list), f.name))
		}

		n.byFile[f.name] = list

		n.list = append(n.list, list...)
		for range list {
			n.from = append(n.from, f.name)
		}
	}

	if len(read) > 0 {
		n.log.Printf("route: names of your user waypoints in SkyDemon on: %s, in %s",
			strings.Join(read, ", "), n.dir)
	}

	if skipped > 0 {
		n.log.Printf("route: user waypoints: %d more *%s in %s not read: %d files at most",
			skipped, Ext, n.dir, maxFiles)
	}

	n.retryLater(failed)
}

// retryLater has the files read again after a while if failed, a file
// couldn't be read, each time later, else as they change only; with mu
// held.
func (n *Namer) retryLater(failed bool) {
	if !failed {
		n.retry.Reset()

		return
	}

	n.retryAt = time.Now().Add(n.retry.Next())
}

// logUnlisted logs why there are no files to read, the folder's listing
// failed with err or found none, and reports whether so.
func (n *Namer) logUnlisted(files []file, err error) bool {
	switch {
	case notFolder(n.dir, err):
		n.log.Printf("route: names of your user waypoints in SkyDemon off: %s is a file, "+
			"not a folder", n.dir)

		return true
	case errors.Is(err, fs.ErrNotExist):
		n.log.Printf("route: names of your user waypoints in SkyDemon off: no folder %s", n.dir)

		return true
	case err != nil:
		n.log.Printf("route: names of your user waypoints in SkyDemon off: %v", err)

		return true
	case len(files) == 0:
		n.log.Printf("route: names of your user waypoints in SkyDemon off: no *%s in %s",
			Ext, n.dir)

		return true
	}

	return false
}

// notFolder reports whether dir, whose listing failed with err, is a
// file: Windows says such a path isn't found, as one that isn't there.
func notFolder(dir string, err error) bool {
	if err == nil {
		return false
	}

	info, statErr := os.Stat(dir)

	return statErr == nil && !info.IsDir()
}

// file is a file of user waypoints in the folder: its name, size and
// modification time, in nanoseconds.
type file struct {
	name      string
	size, mod int64
}

// files are the folder's files of user waypoints, by name, at most
// maxFiles of them, and how many more there are, left out.
func (n *Namer) files() ([]file, int, error) {
	entries, err := os.ReadDir(n.dir)
	if err != nil {
		return nil, 0, err
	}

	var (
		out     []file
		skipped int
	)

	for _, entry := range entries {
		// Not IsRegular: in a Documents folder synced by OneDrive the files
		// are reparse points, which Go reports as irregular.
		if !strings.HasSuffix(strings.ToLower(entry.Name()), Ext) {
			continue
		}

		if entry.IsDir() {
			continue
		}

		if len(out) == maxFiles {
			skipped++

			continue
		}

		info, err := entry.Info()
		if err != nil || info.IsDir() {
			continue // gone since the listing, or a folder
		}

		out = append(out, file{
			name: entry.Name(), size: info.Size(), mod: info.ModTime().UnixNano(),
		})
	}

	return out, skipped, nil
}

// readFile reads the user waypoints of the file at path, once, without
// waiting for a file another program has open, e.g. SkyDemon saving it:
// the files are read with mu held, which LogNames holds with the route
// server's lock, so that a wait would hold up every answer, once for
// each file; one that fails is read again later, see retryLater.
func readFile(path string) ([]Waypoint, error) {
	f, err := fileio.OpenOnce(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	return Parse(f)
}
