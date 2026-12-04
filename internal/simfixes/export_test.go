package simfixes

import (
	"io"
	"time"
)

// SetWait sets how long Names waits for the lists while MSFS is
// connected, for its tests.
func (n *Namer) SetWait(d time.Duration) { n.wait = d }

// SetLimit sets how many fixes of a kind s keeps and reads, for its
// tests.
func SetLimit(s *Store, n int) { s.limit = n }

// Read is read of MaxFixes at most, for its tests.
func Read(r io.Reader, kind Kind) ([]Fix, error) { return read(r, kind, MaxFixes) }
