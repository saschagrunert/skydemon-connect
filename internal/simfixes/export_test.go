package simfixes

import (
	"io"
	"time"
)

// MaxFixes is maxFixes, for its tests.
const MaxFixes = maxFixes

// SetWait sets how long Names waits for the lists while MSFS is
// connected, for its tests.
func (n *Namer) SetWait(d time.Duration) { n.wait = d }

// SetLimit sets how many fixes of a kind s keeps and reads, for its
// tests.
func SetLimit(s *Store, n int) { s.limit = n }

// Read is read of MaxFixes at most, for its tests.
func Read(r io.Reader, kind Kind) ([]Fix, error) { return read(r, kind, MaxFixes) }

// ReadAtMost is read of limit fixes at most, for its tests.
func ReadAtMost(r io.Reader, kind Kind, limit int) ([]Fix, error) { return read(r, kind, limit) }

// Write is write of MaxFixes at most, as writeFixes writes, for its
// tests.
func Write(w io.Writer, fixes []Fix) error { return write(w, fixes, MaxFixes) }

// Set is SetFor of a list of the MSFS session now, for its tests.
func (s *Store) Set(kind Kind, fixes []Fix) { s.SetFor(s.Session(), kind, fixes) }
