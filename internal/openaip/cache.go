package openaip

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// FreshFor is how long a tile is used without asking again: an AIRAC
	// cycle, in which openAIP's data changes little. After it the tile is
	// still used, but asked for again.
	FreshFor = 28 * 24 * time.Hour
	// cacheVersion is the format of the files: another is read as none.
	cacheVersion = 1
	// maxCached bounds a file, unpacked.
	maxCached    = 32 << 20
	cacheDirMode = 0o700
	// KeepFor is how long after it was fetched a tile is deleted by
	// Prune: one not used for that long likely won't be soon.
	KeepFor  = 90 * 24 * time.Hour
	cacheExt = ".json.gz"
)

// Cache keeps tiles' items on disk, one gzipped JSON file per endpoint
// and tile, with when they were fetched. Errors aren't kept.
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

// Get is ep's items in t as kept, whether they are fresh, and whether any
// are kept.
func (c *Cache) Get(ep Endpoint, t Tile) ([]Item, bool, bool) {
	if c.dir == "" {
		return nil, false, false
	}

	b, err := os.ReadFile(c.path(ep, t))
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

// Put keeps endpoint's items in t, as fetched now.
func (c *Cache) Put(endpoint Endpoint, t Tile, items []Item) error {
	if c.dir == "" {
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

	return fileio.Write(c.path(endpoint, t), b.Bytes())
}

// Prune deletes the tiles fetched more than KeepFor ago, by their files'
// modification time, and returns how many.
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

		info, err := entry.Info()
		if err != nil || c.now().Sub(info.ModTime()) <= KeepFor {
			continue
		}

		if os.Remove(filepath.Join(c.dir, entry.Name())) == nil {
			pruned++
		}
	}

	return pruned
}

// path is the file of ep's items in t, e.g. airports_51.25_12.00.json.gz.
func (c *Cache) path(ep Endpoint, t Tile) string {
	lat, lon, _, _ := t.Bounds()

	return filepath.Join(c.dir, string(ep)+"_"+strconv.FormatFloat(lat, 'f', 2, 64)+"_"+
		strconv.FormatFloat(lon, 'f', 2, 64)+cacheExt)
}
