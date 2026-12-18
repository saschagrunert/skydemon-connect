package openaip

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

const (
	// freshFor is how long a country's items are used without asking
	// again: an AIRAC cycle, in which openAIP's data changes little. After
	// it they are still used, but asked for again.
	freshFor = 28 * 24 * time.Hour
	// cacheVersion is the format of the files: another is read as none.
	// Bump it with what is asked of openAIP, e.g. a field's name, so that
	// what was kept without it is asked for anew.
	cacheVersion = 2
	// maxCached bounds a file, unpacked: the USA's reporting points.
	maxCached = 64 << 20
	// keepFor is how long after they were fetched a country's items are
	// deleted by Prune: those not used for that long likely won't be soon.
	keepFor  = 90 * 24 * time.Hour
	cacheExt = ".json.gz"
)

// Cache keeps countries' items on disk, one gzipped JSON file per
// endpoint and country, with when they were fetched, and those the last
// route needed in memory while their files don't change, see retain,
// also those it couldn't write. Errors aren't kept.
type Cache struct {
	files diskcache.Dir
	// now is time.Now, a test's clock.
	now func() time.Time
	// load is the package's load, a test's.
	load func(path string) ([]Item, time.Time, error)
	// loads lets one goroutine at a time read a file, see loaded.
	loads diskcache.Loads[need]

	mu sync.Mutex
	// read are the files read or written, by endpoint and country: each
	// is read and unpacked once, not for each try of a route's names.
	read map[need]readFile
}

// readFile is a cache file's items, when they were fetched, and the
// file's modification time and size, by which it is read again once
// changed: noFile for items that couldn't be written while there is no
// file. unusable is a file that can't be used, see errUnusable: it isn't
// read again while it doesn't change, e.g. for each /route request while
// a route is first named.
type readFile struct {
	items    []Item
	fetched  time.Time
	mod      time.Time
	size     int64
	unusable bool
}

// noFile is a readFile's size without a file.
const noFile = -1

// of reports whether f is of the file as it is, by its info, or of none,
// by a Stat's error.
func (f *readFile) of(info os.FileInfo, err error) bool {
	if err != nil {
		return f.size == noFile
	}

	return f.size == info.Size() && f.mod.Equal(info.ModTime())
}

// cached is a cache file.
type cached struct {
	Version int       `json:"version"`
	Fetched time.Time `json:"fetched"`
	Items   []Item    `json:"items"`
}

// NewCache returns a cache in dir, which it creates when needed; "" keeps
// no files, only those of the last route in memory, see Put.
func NewCache(dir string) *Cache {
	return &Cache{
		files: diskcache.New(dir, cacheExt, keepFor), now: time.Now, load: load,
		read: map[need]readFile{},
	}
}

// Get is ep's items in a country as kept, whether they are fresh, and
// whether any are kept. Items fetched at a time ahead, by a clock that
// was wrong then, aren't fresh. A cache that keeps no files has those
// put in memory, see Put.
func (c *Cache) Get(ep Endpoint, country string) ([]Item, bool, bool) {
	if !places.IsCountry(country) {
		return nil, false, false
	}

	key := need{ep: ep, country: country}

	if !c.files.Keeps() {
		c.mu.Lock()
		f, ok := c.read[key]
		c.mu.Unlock()

		if !ok {
			return nil, false, false
		}

		return f.items, diskcache.Fresh(f.fetched, c.now(), freshFor), true
	}

	f, ok := c.loaded(key)
	if !ok {
		return nil, false, false
	}

	return f.items, diskcache.Fresh(f.fetched, c.now(), freshFor), true
}

// Peek is endpoint's items in a country as kept, as Get, but read from its
// file without keeping them read, and without forgetting those read: for
// a route that isn't about to be served, see Namer.Peek. A cache that
// keeps no files has those put in memory, as Get.
func (c *Cache) Peek(endpoint Endpoint, country string) []Item {
	if !places.IsCountry(country) {
		return nil
	}

	key := need{ep: endpoint, country: country}

	if !c.files.Keeps() {
		c.mu.Lock()
		f, ok := c.read[key]
		c.mu.Unlock()

		if !ok {
			return nil
		}

		return f.items
	}

	defer c.loads.Lock(key)()

	path := c.path(endpoint, country)
	info, err := os.Stat(path)

	c.mu.Lock()
	f, ok := c.read[key]
	c.mu.Unlock()

	if ok && f.of(info, err) {
		return f.items
	}

	if err != nil {
		return nil
	}

	items, _, _ := c.load(path)

	return items
}

// Put keeps endpoint's items in a country, as fetched now. Items it
// can't write, e.g. to a full disk, it keeps in memory while the file
// stays as it was, or none, see retain: they aren't fetched again for
// each route. It waits for a read of the file to end, see loaded, which
// would put what it read over the items. A cache that keeps no files,
// e.g. without the app's folder, keeps them in memory alone, as long as
// retain does.
func (c *Cache) Put(endpoint Endpoint, country string, items []Item) error {
	if !places.IsCountry(country) {
		return nil
	}

	if items == nil {
		items = []Item{}
	}

	if !c.files.Keeps() {
		c.remember(need{ep: endpoint, country: country},
			readFile{items: items, fetched: c.now().UTC(), size: noFile})

		return nil
	}

	defer c.loads.Lock(need{ep: endpoint, country: country})()

	fetched := c.now().UTC()
	path := c.path(endpoint, country)
	err := c.write(fileKey(endpoint, country), items, fetched)

	// Kept as written, not to be read back for the next route; not
	// written, as fetched, while the file stays as it is.
	f := readFile{items: items, fetched: fetched, size: noFile}

	info, statErr := os.Stat(path)
	if statErr == nil {
		f.mod, f.size = info.ModTime(), info.Size()
	}

	c.remember(need{ep: endpoint, country: country}, f)

	return err
}

// Prune deletes the countries' items fetched more than keepFor ago, by
// their files' modification time, files of items being written left
// over, and the tiles of earlier versions, e.g.
// airports_51.25_12.00.json.gz, which none asks for any more, and
// returns how many. See diskcache.Dir.Prune.
func (c *Cache) Prune() int { return c.files.Prune(c.now(), tiles) }

// write writes items, fetched at fetched, as key's file.
func (c *Cache) write(key string, items []Item, fetched time.Time) error {
	raw, err := json.Marshal(cached{Version: cacheVersion, Fetched: fetched, Items: items})
	if err == nil {
		raw, err = diskcache.Gzip(raw)
	}

	if err == nil {
		err = c.files.Put(key, raw)
	}

	if err != nil {
		return fmt.Errorf("openAIP cache: %w", err)
	}

	return nil
}

// loaded is key's file as read or written before, unless it changed
// since, else as read now; false for none, or one that can't be read or
// used. One that can't be used is noted, so that it isn't read again
// until it changes; one that couldn't be read, e.g. as another program
// had it open for a moment, is read again next time.
// One goroutine at a time reads it: another, e.g. a newer route's Kept
// while the names of the one before are looked up, waits for it and
// takes what it read, rather than reading the same file at once.
func (c *Cache) loaded(key need) (readFile, bool) {
	defer c.loads.Lock(key)()

	path := c.path(key.ep, key.country)

	info, err := os.Stat(path)

	c.mu.Lock()
	f, ok := c.read[key]
	c.mu.Unlock()

	if ok && f.of(info, err) {
		return f, !f.unusable
	}

	if err != nil {
		c.forget(key)

		return readFile{}, false
	}

	items, fetched, err := c.load(path)
	switch {
	case errors.Is(err, errUnusable):
		c.remember(key, readFile{mod: info.ModTime(), size: info.Size(), unusable: true})

		return readFile{}, false
	case err != nil:
		c.forget(key)

		return readFile{}, false
	}

	f = readFile{items: items, fetched: fetched, mod: info.ModTime(), size: info.Size()}
	c.remember(key, f)

	return f, true
}

// errUnusable is a cache file that can't be used as it is: damaged, too
// big or of another version. Unlike one that couldn't be opened or read,
// e.g. as another program had it open for a moment, it isn't read again
// until it changes, see loaded.
var errUnusable = errors.New("openAIP cache: file can't be used")

// load is the items of a cache file, and when they were fetched; an error
// for one that can't be read, errUnusable for one that can but can't be
// used, see errUnusable. One that another program has open for a moment,
// e.g. a virus scanner, is tried again for about a second, see
// fileio.WhileInUse.
func load(path string) ([]Item, time.Time, error) {
	var raw []byte

	err := fileio.WhileInUse(func() error {
		var err error

		raw, err = diskcache.ReadGzip(path, maxCached)

		return err
	})

	if _, ok := errors.AsType[*fs.PathError](err); ok {
		return nil, time.Time{}, fmt.Errorf("openAIP cache: %w", err)
	}

	var f cached

	if err == nil {
		err = json.Unmarshal(raw, &f)
	}

	if err != nil || f.Version != cacheVersion {
		return nil, time.Time{}, errUnusable
	}

	return f.Items, f.Fetched, nil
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

// tiles keeps the file of name, a tile of an earlier version, for 0, so
// that Prune deletes it; false for a file of another name.
func tiles(name string) (time.Duration, bool) {
	// A country's has one underscore, a tile's two.
	const tileParts = 3

	return 0, strings.HasSuffix(name, cacheExt) && len(strings.Split(name, "_")) == tileParts
}

// fileKey is the key of ep's items in a country, e.g. airports_DE.
func fileKey(ep Endpoint, country string) string { return string(ep) + "_" + country }

// path is the file of ep's items in a country, e.g. airports_DE.json.gz.
func (c *Cache) path(ep Endpoint, country string) string {
	return c.files.Path(fileKey(ep, country))
}
