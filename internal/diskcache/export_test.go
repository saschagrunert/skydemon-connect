package diskcache

import "time"

// PruneDir is pruneDir, for its test.
func PruneDir(dir string, now time.Time, keepFor func(name string) (time.Duration, bool)) int {
	return pruneDir(dir, now, keepFor)
}
