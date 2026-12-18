package geonames

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

const (
	// freshFor is how long a country's places are used without fetching
	// them again, as openAIP's: GeoNames' change little. After it they
	// are still used, but fetched again.
	freshFor = 28 * 24 * time.Hour
	// keepFor is how long after they were fetched a country's places are
	// deleted by Prune: those not used for that long likely won't be soon.
	keepFor  = 90 * 24 * time.Hour
	cacheExt = ".bin.gz"
)

// Cache keeps countries' places on disk, a file of places per country,
// e.g. AT.bin.gz, fetched when it was last changed.
type Cache struct {
	files diskcache.Dir
	// now is time.Now, a test's clock.
	now func() time.Time
	// load is places.Load, a test's.
	load func(path string) (*places.Places, error)

	mu sync.Mutex
	// bad are the files that couldn't be used, by country, as they were
	// then: one isn't read again while it doesn't change, e.g. for each
	// /route request while its country is fetched.
	bad map[string]stamp
}

// stamp is a file's modification time and size, by which it is told
// changed.
type stamp struct {
	mod  time.Time
	size int64
}

// of reports whether s is the stamp of a file by its info.
func (s stamp) of(info os.FileInfo) bool {
	return s.size == info.Size() && s.mod.Equal(info.ModTime())
}

// NewCache returns a cache in dir, which it creates when needed; "" keeps
// nothing.
func NewCache(dir string) *Cache {
	return &Cache{
		files: diskcache.New(dir, cacheExt, keepFor), now: time.Now, load: places.Load,
		bad: map[string]stamp{},
	}
}

// Get is a country's places as kept, and when they were fetched; false
// for none, also for a file that is broken or of an older format, which
// isn't read again until it changes, and one that couldn't be read,
// which is.
func (c *Cache) Get(country string) (*places.Places, time.Time, bool) {
	if !c.files.Keeps() || !places.IsCountry(country) {
		return nil, time.Time{}, false
	}

	path := c.path(country)

	info, err := os.Stat(path)
	if err != nil {
		return nil, time.Time{}, false
	}

	c.mu.Lock()
	bad, ok := c.bad[country]
	c.mu.Unlock()

	if ok && bad.of(info) {
		return nil, time.Time{}, false
	}

	p, err := c.load(path)

	// A file that couldn't be opened or read, e.g. held by another
	// program past the retries, is read again by the next Get; only one
	// read but unusable isn't, while it doesn't change.
	if _, ok := errors.AsType[*fs.PathError](err); ok {
		return nil, time.Time{}, false
	}

	if err != nil || p.Source != sourcePrefix+country {
		c.mu.Lock()
		c.bad[country] = stamp{mod: info.ModTime(), size: info.Size()}
		c.mu.Unlock()

		return nil, time.Time{}, false
	}

	return p, info.ModTime(), true
}

// Put keeps the places of a country's dump, as fetched now, and returns
// them as Get would. The dump, e.g. the US's of millions, is checked and
// encoded once, for both.
func (c *Cache) Put(country string, dump Dump) (*places.Places, error) {
	if !c.files.Keeps() || !places.IsCountry(country) {
		p, err := places.Of(dump.Origin, dump.Places)
		if err != nil {
			return nil, fmt.Errorf("GeoNames cache: %w", err)
		}

		return p, nil
	}

	gz, p, err := places.Encode(dump.Origin, dump.Places)
	if err != nil {
		return nil, fmt.Errorf("GeoNames cache: %w", err)
	}

	err = c.files.Put(country, gz)
	if err != nil {
		return p, fmt.Errorf("GeoNames cache: %w", err)
	}

	return p, nil
}

// Downloads is the folder to download into, made if needed: the cache's,
// on the same disk, else "", the system's temporary folder.
func (c *Cache) Downloads() string {
	if !c.files.Keeps() {
		return ""
	}

	dir, err := c.files.Make()
	if err != nil {
		return ""
	}

	return dir
}

// Prune deletes the countries' places fetched more than keepFor ago, by
// their files' modification time, and downloads and files of places
// being written left over, and returns how many. See diskcache.Dir.Prune.
func (c *Cache) Prune() int { return c.files.Prune(c.now(), downloads) }

// downloads keeps the file of name, a download left over, as a file of
// places being written, for diskcache.PartsFor; false for a file of
// another name.
func downloads(name string) (time.Duration, bool) {
	return diskcache.PartsFor, strings.HasSuffix(name, partExt)
}

// path is the file of a country's places, e.g. AT.bin.gz.
func (c *Cache) path(country string) string { return c.files.Path(country) }
