package main

import (
	"bytes"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const airportsName = "airports.gz"

const (
	// cacheRetry is how long after a kept file that couldn't be read,
	// e.g. as a virus scanner held it, it is read again, cacheTries times
	// in all: a broken one isn't read at each call for good.
	cacheRetry = time.Minute
	cacheTries = 3
)

// airportStore holds the sim's airports for the forms and Save route for
// MSFS, and keeps them in a file, so that a plan made at the desk, without
// the sim, gets the airports' codes too.
type airportStore struct {
	log *log.Logger
	// cache is the file the airports are kept in, "" for none.
	cache string
	// loading is held while the cache is read, outside mu, so that one
	// read serves every caller, and the sim's airports aren't held up.
	loading sync.Mutex
	// work is known's read in the background, which close waits for.
	work background.Work

	mu       sync.Mutex
	airports []position.Airport
	// read: the cache was read, or the sim's whole list came first, or
	// it failed cacheTries times; failed counts the failures, and
	// retryAt is when to read it again after one. reading: known started
	// a read in the background, which hasn't ended.
	read    bool
	failed  int
	retryAt time.Time
	reading bool
}

// newAirportStore returns the store of the airports kept in cache.
func newAirportStore(cache string, l *log.Logger) *airportStore {
	return &airportStore{log: l, cache: cache}
}

// airportsFile is where the sim's airports are kept: SkyDemonConnect's
// folder in %LOCALAPPDATA%, where its log goes when the exe's folder is
// read-only. "" without one.
func airportsFile() string {
	dir := appDir()
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, airportsName)
}

// set hands over the sim's airports, as they come once a session, and
// keeps a whole list. A short one, as MSFS gives in its main menu, doesn't
// replace a longer one, e.g. the kept one.
func (s *airportStore) set(a []position.Airport) {
	whole := position.IsWholeWorld(a)

	s.mu.Lock()
	if whole || len(a) >= len(s.airports) {
		s.airports = a
	}

	if whole {
		s.read = true
	}
	s.mu.Unlock()

	if !whole || s.cache == "" {
		return
	}

	err := writeAirports(s.cache, a)
	if err != nil {
		s.log.Printf("route: airports for the forms not kept: %v", err)

		return
	}

	s.log.Printf("route: %d airports kept for the forms in %s", len(a), s.cache)
}

// current are the sim's, else, at the desk, the ones kept.
func (s *airportStore) current() []position.Airport {
	s.readCache()

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.airports
}

// known are the airports current gives, as far as known now: it never
// waits for the ones kept to be read, which it has read in the
// background instead, for the next time.
func (s *airportStore) known() []position.Airport {
	s.mu.Lock()
	a, start := s.airports, s.toRead() && !s.reading
	s.reading = s.reading || start
	s.mu.Unlock()

	done := func() {
		s.mu.Lock()
		s.reading = false
		s.mu.Unlock()
	}

	// Not run once closed, it isn't reading either.
	if start && !s.work.Run(func() (string, bool) {
		s.readCache()
		done()

		return "", false
	}, nil) {
		done()
	}

	return a
}

// close starts no more reads in the background, and returns once the
// one running, if any, ended.
func (s *airportStore) close() { s.work.Close() }

// toRead reports, with s.mu held, whether the cache is to be read now.
func (s *airportStore) toRead() bool {
	return !s.read && s.cache != "" && !time.Now().Before(s.retryAt)
}

// readCache reads the airports kept, once, unless the sim's whole list
// came first, also while the file is read: that one counts. One that
// can't be read is read again after cacheRetry, see cacheTries.
func (s *airportStore) readCache() {
	s.loading.Lock()
	defer s.loading.Unlock()

	s.mu.Lock()
	toRead := s.toRead()
	s.mu.Unlock()

	if !toRead {
		return
	}

	a, err := readAirports(s.cache)
	gaveUp := s.cacheRead(a, err)

	switch {
	case err == nil || errors.Is(err, os.ErrNotExist):
	case gaveUp:
		s.log.Printf("route: airports for the forms: %v; not read again after %d tries: "+
			"the forms get MSFS's airports once it sends them", err, cacheTries)
	default:
		s.log.Printf("route: airports for the forms: %v", err)
	}
}

// cacheRead takes the airports kept, a, read with err, see readCache,
// unless the sim's list came first. It reports whether this failure was
// the last read, which the log says, as the earlier ones' lines are the
// same.
func (s *airportStore) cacheRead(a []position.Airport, err error) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.read {
		return false
	}

	if err == nil || errors.Is(err, os.ErrNotExist) {
		s.read = true

		if err == nil && len(a) > len(s.airports) {
			s.airports = a
		}

		return false
	}

	s.failed++
	s.read = s.failed >= cacheTries
	s.retryAt = time.Now().Add(cacheRetry)

	return s.read
}

// writeAirports writes a to path whole, see fileio.WriteMkdir, making
// its folder if needed.
func writeAirports(path string, a []position.Airport) error {
	var b bytes.Buffer

	err := position.WriteAirports(&b, a)
	if err == nil {
		err = fileio.WriteMkdir(path, b.Bytes())
	}

	if err != nil {
		return fmt.Errorf("airports: %w", err)
	}

	return nil
}

// readAirports reads the airports kept at path. A file another program
// has open, e.g. a virus scanner as Windows starts, is read again for
// about a second, see fileio.WhileInUse, as settings.txt is: whether it
// keeps the file from being opened or its bytes from being read.
func readAirports(path string) ([]position.Airport, error) {
	var a []position.Airport

	err := fileio.WhileInUse(func() error {
		f, err := fileio.OpenOnce(path)
		if err != nil {
			return fmt.Errorf("airports: %w", err)
		}

		defer func() { _ = f.Close() }()

		a, err = position.ReadAirports(f)
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}

		return nil
	})

	return a, err
}
