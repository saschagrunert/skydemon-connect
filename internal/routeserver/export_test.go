package routeserver

import "time"

// SetWriteTimeout sets the write timeout RunOn serves with, for a test to
// pass it quickly.
func SetWriteTimeout(s *Server, d time.Duration) { s.writeTimeout = d }
