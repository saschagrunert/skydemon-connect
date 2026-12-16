package simfixes

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/report"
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

// readRetry is how long after a kept file that couldn't be read, e.g. as
// a virus scanner held it, it is read again: the points are named anew
// about as often while only lists kept are there, see Namer.lists.
const readRetry = time.Minute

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

	// limit is maxFixes, a test's.
	limit int

	mu      sync.Mutex
	indexes [Kinds]*Index
	// whole is whether a kind's list is a whole world's, from the sim or
	// a file, and sims whether it is this MSFS session's, whole, see
	// Ended; read whether its file was read, or isn't there, see
	// readFiles; session counts the sessions ended, see Session.
	whole, sims, read [Kinds]bool
	session           int
	// retryAt is when the files that couldn't be read are read again, and
	// unread why they couldn't, logged as it changes.
	retryAt time.Time
	unread  report.Changes
	// changed is closed as a list comes, and made anew.
	changed chan struct{}
}

// NewStore returns a store that keeps the whole lists in dir, "" for
// none, and logs to l.
func NewStore(dir string, l *log.Logger) *Store {
	return &Store{log: l, dir: dir, limit: maxFixes, changed: make(chan struct{})}
}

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
// Lists. Fixes of another kind, and those past maxFixes, are left out.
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
// are read first, once, see readFiles.
func (s *Store) Lists() ([Kinds]*Index, bool, bool) {
	s.readFiles()

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.indexes, allOf(s.whole), allOf(s.sims)
}

// Changed is closed at the next SetFor.
func (s *Store) Changed() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.changed
}

// allOf reports whether every kind's flag is set.
func allOf(flags [Kinds]bool) bool { return !slices.Contains(flags[:], false) }

// readFiles reads the lists kept, once: where the sim's whole list came
// first, also while the files are read, that one counts. A file that is
// there but can't be read now, e.g. while another program has it open,
// also when tried again for about a second, is read again after
// readRetry, the others aren't; one that is none, e.g. damaged, isn't.
func (s *Store) readFiles() {
	s.loading.Lock()
	defer s.loading.Unlock()

	kinds := s.toRead()
	if len(kinds) == 0 {
		return
	}

	var failed []string

	for _, kind := range kinds {
		fixes, err := readFixes(filepath.Join(s.dir, fileName(kind)), kind, s.limit)
		again := unreadNow(err)

		switch {
		case again:
			failed = append(failed, fmt.Sprintf("the sim's %ss kept, read again later: %v",
				kind, err))
		case err != nil && !errors.Is(err, os.ErrNotExist):
			s.log.Printf("route: the sim's %ss kept: %v", kind, err)
		}

		s.keptRead(kind, NewIndex(fixes), !again)
	}

	if s.unread.Changed(strings.Join(failed, "\n")) {
		for _, line := range failed {
			s.log.Printf("route: %s", line)
		}
	}
}

// toRead are the kinds whose files are to be read now, see readFiles:
// none while readRetry after a read that failed isn't over, which it
// starts anew.
func (s *Store) toRead() []Kind {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	if s.dir == "" || now.Before(s.retryAt) {
		return nil
	}

	var kinds []Kind

	for kind := range Kinds {
		if !s.read[kind] {
			kinds = append(kinds, kind)
		}
	}

	if len(kinds) > 0 {
		s.retryAt = now.Add(readRetry)
	}

	return kinds
}

// keptRead takes index as the list of kind its file keeps, empty for
// none, with read whether the file was read, see readFiles.
func (s *Store) keptRead(kind Kind, index *Index, read bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.read[kind] = read

	// Only whole lists are kept.
	if !s.whole[kind] && index.Len() > s.indexes[kind].Len() {
		s.indexes[kind], s.whole[kind] = index, IsWhole(kind, index.Len())
	}
}

// unreadNow reports whether err, of readFixes, is of a file that is
// there but can't be read now, rather than of what it holds.
func unreadNow(err error) bool {
	var pathErr *fs.PathError

	return errors.As(err, &pathErr) && !errors.Is(err, fs.ErrNotExist)
}

// writeFixes writes fixes to path whole, see fileio.WriteMkdir, making
// its folder if needed.
func writeFixes(path string, fixes []Fix) error {
	var b bytes.Buffer

	err := write(&b, fixes, maxFixes)
	if err == nil {
		err = fileio.WriteMkdir(path, b.Bytes())
	}

	if err != nil {
		return fmt.Errorf("fixes: %w", err)
	}

	return nil
}

// readFixes reads the fixes of kind kept at path, limit at most. A file
// another program has open is tried again for about a second, see
// fileio.WhileInUse.
func readFixes(path string, kind Kind, limit int) ([]Fix, error) {
	var f *os.File

	err := fileio.WhileInUse(func() error {
		var err error

		f, err = os.Open(path)

		return err
	})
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
