package simfixes

import (
	"bytes"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// wholeWaypoints and wholeNavaids are the least number of fixes of a
// list of the whole world, see IsWhole: fewer, e.g. while MSFS is in its
// main menu, is only part of it. The whole world has some hundred
// thousand waypoints and some thousand VORs and NDBs.
const (
	wholeWaypoints = 20000
	wholeNavaids   = 1000
)

// IsWhole reports whether n fixes of kind are a whole world's list.
func IsWhole(kind Kind, n int) bool {
	if kind == Waypoint {
		return n >= wholeWaypoints
	}

	return n >= wholeNavaids
}

// fileName is the file the fixes of kind are kept in.
func fileName(kind Kind) string {
	switch kind {
	case Waypoint:
		return "waypoints.gz"
	case VOR:
		return "vors.gz"
	case NDB, Kinds:
	}

	return "ndbs.gz"
}

// Store holds the sim's fixes of each kind, as they come once a session,
// and keeps whole lists in files, so that a route read at the desk, or
// before MSFS gave them, is named by them too.
type Store struct {
	log *log.Logger
	// dir is the folder the files are kept in, "" for none.
	dir string
	// loading is held while the files are read, outside mu, so that one
	// read serves every caller, and the sim's lists aren't held up.
	loading sync.Mutex

	// limit is MaxFixes, a test's.
	limit int

	mu      sync.Mutex
	indexes [Kinds]*Index
	// whole is whether a kind's list is a whole world's, from the sim or
	// a file, and sims whether it is this MSFS session's, whole, see
	// Ended; read whether the files were read; session counts the
	// sessions ended, see Session.
	whole, sims [Kinds]bool
	read        bool
	session     int
	// changed is closed as a list comes, and made anew.
	changed chan struct{}
}

// NewStore returns a store that keeps the whole lists in dir, "" for
// none, and logs to l.
func NewStore(dir string, l *log.Logger) *Store {
	return &Store{log: l, dir: dir, limit: MaxFixes, changed: make(chan struct{})}
}

// Set is SetFor of a list of the MSFS session now.
func (s *Store) Set(kind Kind, fixes []Fix) { s.SetFor(s.Session(), kind, fixes) }

// Session is the MSFS session now, as a count of those ended, see Ended:
// taken as a list comes, for SetFor, which may run after the session
// ended.
func (s *Store) Session() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.session
}

// SetFor hands over the sim's list of kind, as it comes once a session,
// in session, see Session, and keeps a whole one. A short one, as MSFS
// gives in its main menu, replaces only a shorter one, e.g. not a kept
// one; a whole one replaces any, but this session's own. One of a
// session that ended since counts as kept, not as this session's, see
// Lists. Fixes of another kind, and those past MaxFixes, are left out.
// It sorts the list in place, and may take a second for a whole world's
// waypoints: not on SimConnect's goroutine.
func (s *Store) SetFor(session int, kind Kind, fixes []Fix) {
	if kind >= Kinds {
		return
	}

	fixes = slices.DeleteFunc(fixes, func(f Fix) bool { return f.kind != kind })
	fixes = fixes[:min(len(fixes), s.limit)]
	whole := IsWhole(kind, len(fixes))
	index := NewIndex(fixes)

	s.mu.Lock()
	ended := session != s.session

	switch {
	case ended && s.sims[kind]:
		// This session's came first.
	case whole || index.Len() > s.indexes[kind].Len():
		s.indexes[kind] = index
		s.whole[kind], s.sims[kind] = whole, whole && !ended
	}

	close(s.changed)
	s.changed = make(chan struct{})
	s.mu.Unlock()

	if !whole || s.dir == "" {
		return
	}

	path := filepath.Join(s.dir, fileName(kind))

	err := writeFixes(path, index.All())
	if err != nil {
		s.log.Printf("route: the sim's %ss not kept: %v", kind, err)

		return
	}

	s.log.Printf("route: %d %ss of the sim's kept in %s", index.Len(), kind, path)
}

// Ended tells that the MSFS session ended: its lists are kept, but the
// next session's name the routes anew, see Lists.
func (s *Store) Ended() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.sims = [Kinds]bool{}
	s.session++
}

// Lists are the fixes of each kind, the sim's, else those kept, whether
// all are whole lists, and whether all are whole lists of this MSFS
// session, not kept ones nor an earlier session's, see Ended; the files
// are read first, once.
func (s *Store) Lists() ([Kinds]*Index, bool, bool) {
	s.readFiles()

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.indexes, allOf(s.whole), allOf(s.sims)
}

// Changed is closed at the next Set.
func (s *Store) Changed() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.changed
}

// allOf reports whether every kind's flag is set.
func allOf(flags [Kinds]bool) bool { return !slices.Contains(flags[:], false) }

// readFiles reads the lists kept, once: where the sim's whole list came
// first, also while the files are read, that one counts.
func (s *Store) readFiles() {
	s.loading.Lock()
	defer s.loading.Unlock()

	s.mu.Lock()
	read := s.read || s.dir == ""
	s.mu.Unlock()

	if read {
		return
	}

	var kept [Kinds]*Index

	for kind := range Kinds {
		fixes, err := readFixes(filepath.Join(s.dir, fileName(kind)), kind, s.limit)
		if err != nil {
			if !errors.Is(err, os.ErrNotExist) {
				s.log.Printf("route: the sim's %ss kept: %v", kind, err)
			}

			continue
		}

		kept[kind] = NewIndex(fixes)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	s.read = true

	for kind, index := range kept {
		// Only whole lists are kept.
		if !s.whole[kind] && index.Len() > s.indexes[kind].Len() {
			s.indexes[kind], s.whole[kind] = index, IsWhole(Kind(kind), index.Len())
		}
	}
}

// writeFixes writes fixes to path whole, see fileio.WriteMkdir, making
// its folder if needed.
func writeFixes(path string, fixes []Fix) error {
	var b bytes.Buffer

	err := Write(&b, fixes)
	if err == nil {
		err = fileio.WriteMkdir(path, b.Bytes())
	}

	if err != nil {
		return fmt.Errorf("fixes: %w", err)
	}

	return nil
}

// readFixes reads the fixes of kind kept at path, limit at most.
func readFixes(path string, kind Kind, limit int) ([]Fix, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("fixes: %w", err)
	}

	defer func() { _ = f.Close() }()

	fixes, err := read(f, kind, limit)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	return fixes, nil
}
