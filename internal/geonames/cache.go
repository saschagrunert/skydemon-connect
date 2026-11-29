package geonames

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

const (
	// FreshFor is how long a country's places are used without fetching
	// them again, as openAIP's: GeoNames' change little. After it they
	// are still used, but fetched again.
	FreshFor = 28 * 24 * time.Hour
	// KeepFor is how long after they were fetched a country's places are
	// deleted by Prune: those not used for that long likely won't be soon.
	KeepFor = 90 * 24 * time.Hour
	// partsFor is how old a download left over, e.g. by a crash, or a
	// file of places being written, is deleted by Prune: one being made is
	// never as old.
	partsFor     = 24 * time.Hour
	cacheDirMode = 0o700
	cacheExt     = ".bin.gz"
	// tmpExt ends the name of a file of places being written, e.g.
	// AT.bin.gz.123.tmp, see fileio.Write.
	tmpExt = ".tmp"
)

// Cache keeps countries' places on disk, a file of places per country,
// e.g. AT.bin.gz, fetched when it was last changed.
type Cache struct {
	dir string
	// now is time.Now, a test's clock.
	now func() time.Time
}

// NewCache returns a cache in dir, which it creates when needed; "" keeps
// nothing.
func NewCache(dir string) *Cache { return &Cache{dir: dir, now: time.Now} }

// Get is a country's places as kept, and when they were fetched; false
// for none, also for a file that is broken or of an older format.
func (c *Cache) Get(country string) (*places.Places, time.Time, bool) {
	if c.dir == "" || !places.IsCountry(country) {
		return nil, time.Time{}, false
	}

	path := c.path(country)

	info, err := os.Stat(path)
	if err != nil {
		return nil, time.Time{}, false
	}

	p, err := places.Load(path)
	if err != nil || p.Source != SourcePrefix+country {
		return nil, time.Time{}, false
	}

	return p, info.ModTime(), true
}

// Put keeps the places of a country's dump, as fetched now, and returns
// them as Get would.
func (c *Cache) Put(country string, dump Dump) (*places.Places, error) {
	p, err := places.Of(dump.Origin, dump.Places)
	if err != nil {
		return nil, fmt.Errorf("GeoNames cache: %w", err)
	}

	if c.dir == "" || !places.IsCountry(country) {
		return p, nil
	}

	var b bytes.Buffer

	err = places.Write(&b, dump.Origin, dump.Places)
	if err != nil {
		return p, fmt.Errorf("GeoNames cache: %w", err)
	}

	err = os.MkdirAll(c.dir, cacheDirMode)
	if err != nil {
		return p, fmt.Errorf("GeoNames cache: %w", err)
	}

	return p, fileio.Write(c.path(country), b.Bytes())
}

// Downloads is the folder to download into, made if needed: the cache's,
// on the same disk, else "", the system's temporary folder.
func (c *Cache) Downloads() string {
	if c.dir == "" || os.MkdirAll(c.dir, cacheDirMode) != nil {
		return ""
	}

	return c.dir
}

// Prune deletes the countries' places fetched more than KeepFor ago, by
// their files' modification time, and downloads and files of places
// being written left over, and returns how many.
func (c *Cache) Prune() int {
	if c.dir == "" {
		return 0
	}

	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return 0
	}

	pruned := 0

	for _, entry := range entries {
		keep, ok := keepFor(entry.Name())
		if !ok || entry.IsDir() {
			continue
		}

		info, err := entry.Info()
		if err != nil || c.now().Sub(info.ModTime()) <= keep {
			continue
		}

		if os.Remove(filepath.Join(c.dir, entry.Name())) == nil {
			pruned++
		}
	}

	return pruned
}

// keepFor is how long Prune keeps the file of name, false for one it
// keeps.
func keepFor(name string) (time.Duration, bool) {
	switch {
	case strings.HasSuffix(name, partExt),
		strings.HasSuffix(name, tmpExt) && strings.Contains(name, cacheExt+"."):
		return partsFor, true
	case strings.HasSuffix(name, cacheExt):
		return KeepFor, true
	default:
		return 0, false
	}
}

// path is the file of a country's places, e.g. AT.bin.gz.
func (c *Cache) path(country string) string {
	return filepath.Join(c.dir, country+cacheExt)
}
