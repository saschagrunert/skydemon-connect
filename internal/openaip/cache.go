package openaip

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// FreshFor is how long a country's items are used without asking
	// again: an AIRAC cycle, in which openAIP's data changes little. After
	// it they are still used, but asked for again.
	FreshFor = 28 * 24 * time.Hour
	// cacheVersion is the format of the files: another is read as none.
	// Bump it with what is asked of openAIP, e.g. a field's name, so that
	// what was kept without it is asked for anew.
	cacheVersion = 2
	// maxCached bounds a file, unpacked: the USA's reporting points.
	maxCached    = 64 << 20
	cacheDirMode = 0o700
	// KeepFor is how long after they were fetched a country's items are
	// deleted by Prune: those not used for that long likely won't be soon.
	KeepFor = 90 * 24 * time.Hour
	// partsFor is how old a file of items being written, left over, e.g.
	// by a crash, is deleted by Prune: one being written is never as old.
	partsFor = 24 * time.Hour
	cacheExt = ".json.gz"
	// tmpExt ends the name of a file of items being written, e.g.
	// airports_DE.json.gz.123.tmp, see fileio.Write.
	tmpExt = ".tmp"
)

// Cache keeps countries' items on disk, one gzipped JSON file per
// endpoint and country, with when they were fetched, and those the last
// route needed in memory while their files don't change, see retain.
// Errors aren't kept.
type Cache struct {
	dir string
	// now is time.Now, a test's clock.
	now func() time.Time

	mu sync.Mutex
	// read are the files read or written, by endpoint and country: each
	// is read and unpacked once, not for each try of a route's names.
	read map[need]readFile
}

// readFile is a cache file's items, when they were fetched, and the
// file's modification time and size, by which it is read again once
// changed.
type readFile struct {
	items   []Item
	fetched time.Time
	mod     time.Time
	size    int64
}

// cached is a cache file.
type cached struct {
	Version int       `json:"version"`
	Fetched time.Time `json:"fetched"`
	Items   []Item    `json:"items"`
}

// NewCache returns a cache in dir, which it creates when needed; "" keeps
// nothing.
func NewCache(dir string) *Cache {
	return &Cache{dir: dir, now: time.Now, mu: sync.Mutex{}, read: map[need]readFile{}}
}

// Get is ep's items in a country as kept, whether they are fresh, and
// whether any are kept. Items fetched at a time ahead, by a clock that
// was wrong then, aren't fresh.
func (c *Cache) Get(ep Endpoint, country string) ([]Item, bool, bool) {
	if c.dir == "" || !isCountry(country) {
		return nil, false, false
	}

	key := need{ep: ep, country: country}

	f, ok := c.loaded(key)
	if !ok {
		return nil, false, false
	}

	return f.items, throttle.Fresh(f.fetched, c.now(), FreshFor), true
}

// Put keeps endpoint's items in a country, as fetched now.
func (c *Cache) Put(endpoint Endpoint, country string, items []Item) error {
	if c.dir == "" || !isCountry(country) {
		return nil
	}

	if items == nil {
		items = []Item{}
	}

	fetched := c.now().UTC()

	raw, err := json.Marshal(cached{Version: cacheVersion, Fetched: fetched, Items: items})
	if err != nil {
		return fmt.Errorf("openAIP cache: %w", err)
	}

	var b bytes.Buffer

	zw := gzip.NewWriter(&b)

	_, err = zw.Write(raw)

	err = errors.Join(err, zw.Close())
	if err != nil {
		return fmt.Errorf("openAIP cache: %w", err)
	}

	err = os.MkdirAll(c.dir, cacheDirMode)
	if err != nil {
		return fmt.Errorf("openAIP cache: %w", err)
	}

	key, path := need{ep: endpoint, country: country}, c.path(endpoint, country)

	err = fileio.Write(path, b.Bytes())
	if err != nil {
		c.forget(key)

		return err
	}

	// Kept as written, not to be read back for the next route.
	info, err := os.Stat(path)
	if err == nil {
		c.remember(key, readFile{
			items: items, fetched: fetched, mod: info.ModTime(), size: info.Size(),
		})
	}

	return nil
}

// Prune deletes the countries' items fetched more than KeepFor ago, by
// their files' modification time, files of items being written left
// over, and the tiles of earlier versions, e.g.
// airports_51.25_12.00.json.gz, which none asks for any more, and
// returns how many. See throttle.PruneDir.
func (c *Cache) Prune() int { return throttle.PruneDir(c.dir, c.now(), keepFor) }

// loaded is key's file as read before, unless it changed since, else
// as read now; false for none, or one that can't be read.
func (c *Cache) loaded(key need) (readFile, bool) {
	path := c.path(key.ep, key.country)

	info, err := os.Stat(path)
	if err != nil {
		c.forget(key)

		return readFile{}, false
	}

	c.mu.Lock()
	f, ok := c.read[key]
	c.mu.Unlock()

	if ok && f.mod.Equal(info.ModTime()) && f.size == info.Size() {
		return f, true
	}

	items, fetched, ok := load(path)
	if !ok {
		c.forget(key)

		return readFile{}, false
	}

	f = readFile{items: items, fetched: fetched, mod: info.ModTime(), size: info.Size()}
	c.remember(key, f)

	return f, true
}

// load is the items of a cache file, and when they were fetched; false
// for one that can't be read, or is of another version.
func load(path string) ([]Item, time.Time, bool) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, time.Time{}, false
	}

	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, time.Time{}, false
	}

	raw, err := fileio.ReadAtMost(zr, maxCached)
	if err != nil {
		return nil, time.Time{}, false
	}

	var f cached

	err = json.Unmarshal(raw, &f)
	if err != nil || f.Version != cacheVersion {
		return nil, time.Time{}, false
	}

	return f.Items, f.Fetched, true
}

// remember keeps f as key's file read.
func (c *Cache) remember(key need, f readFile) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.read[key] = f
}

// forget drops key's file read.
func (c *Cache) forget(key need) {
	c.mu.Lock()
	defer c.mu.Unlock()

	delete(c.read, key)
}

// retain drops the files read but those of keys, a route's needs: a
// country flown in before, e.g. the USA's reporting points, tens of MB
// read, isn't held for the rest of the session.
func (c *Cache) retain(keys []need) {
	c.mu.Lock()
	defer c.mu.Unlock()

	for key := range c.read {
		if !slices.Contains(keys, key) {
			delete(c.read, key)
		}
	}
}

// keepFor is how long Prune keeps the file of name, false for one it
// keeps; a tile always goes.
func keepFor(name string) (time.Duration, bool) {
	// A country's has one underscore, a tile's two.
	const tileParts = 3

	switch {
	case strings.HasSuffix(name, tmpExt) && strings.Contains(name, cacheExt+"."):
		return partsFor, true
	case !strings.HasSuffix(name, cacheExt):
		return 0, false
	case len(strings.Split(name, "_")) == tileParts:
		return 0, true
	default:
		return KeepFor, true
	}
}

// path is the file of ep's items in a country, e.g. airports_DE.json.gz.
func (c *Cache) path(ep Endpoint, country string) string {
	return filepath.Join(c.dir, string(ep)+"_"+country+cacheExt)
}

// isCountry reports whether s is an ISO 3166-1 alpha-2 code, as a file's
// name may hold it.
func isCountry(s string) bool {
	return len(s) == 2 && s[0] >= 'A' && s[0] <= 'Z' && s[1] >= 'A' && s[1] <= 'Z'
}
