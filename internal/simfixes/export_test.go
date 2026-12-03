package simfixes

import "time"

// SetWait sets how long Names waits for the lists while MSFS is
// connected, for its tests.
func (n *Namer) SetWait(d time.Duration) { n.wait = d }

// SetLimit sets how many fixes of a kind s keeps and reads, for its
// tests.
func SetLimit(s *Store, n int) { s.limit = n }
