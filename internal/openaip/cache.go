package openaip

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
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
	KeepFor  = 90 * 24 * time.Hour
	cacheExt = ".json.gz"
)

// Cache keeps countries' items on disk, one gzipped JSON file per
// endpoint and country, with when they were fetched. Errors aren't kept.
type Cache struct {
	dir string
	// now is time.Now, a test's clock.
	now func() time.Time
}

// cached is a cache file.
type cached struct {
	Version int       `json:"version"`
	Fetched time.Time `json:"fetched"`
	Items   []Item    `json:"items"`
}

// NewCache returns a cache in dir, which it creates when needed; "" keeps
// nothing.
func NewCache(dir string) *Cache { return &Cache{dir: dir, now: time.Now} }

// Get is ep's items in a country as kept, whether they are fresh, and
// whether any are kept.
func (c *Cache) Get(ep Endpoint, country string) ([]Item, bool, bool) {
	if c.dir == "" || !isCountry(country) {
		return nil, false, false
	}

	b, err := os.ReadFile(c.path(ep, country))
	if err != nil {
		return nil, false, false
	}

	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, false, false
	}

	raw, err := fileio.ReadAtMost(zr, maxCached)
	if err != nil {
		return nil, false, false
	}

	var f cached

	err = json.Unmarshal(raw, &f)
	if err != nil || f.Version != cacheVersion {
		return nil, false, false
	}

	return f.Items, c.now().Sub(f.Fetched) < FreshFor, true
}

// Put keeps endpoint's items in a country, as fetched now.
func (c *Cache) Put(endpoint Endpoint, country string, items []Item) error {
	if c.dir == "" || !isCountry(country) {
		return nil
	}

	if items == nil {
		items = []Item{}
	}

	raw, err := json.Marshal(cached{Version: cacheVersion, Fetched: c.now().UTC(), Items: items})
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

	return fileio.Write(c.path(endpoint, country), b.Bytes())
}

// Prune deletes the countries' items fetched more than KeepFor ago, by
// their files' modification time, and the tiles of earlier versions, e.g.
// airports_51.25_12.00.json.gz, which none asks for any more, and
// returns how many.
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
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), cacheExt) {
			continue
		}

		// A country's has one underscore, a tile's two.
		const tileParts = 3

		tile := len(strings.Split(entry.Name(), "_")) == tileParts

		info, err := entry.Info()
		if err != nil || !tile && c.now().Sub(info.ModTime()) <= KeepFor {
			continue
		}

		if os.Remove(filepath.Join(c.dir, entry.Name())) == nil {
			pruned++
		}
	}

	return pruned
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
