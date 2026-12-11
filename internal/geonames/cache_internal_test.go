package geonames

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/diskcache"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

// austria is a dump of Austria of one village.
func austria() Dump {
	return Dump{
		Source: "GeoNames AT", Date: "2026-11-29", SHA256: "ab",
		Places: []places.Place{
			{
				Name:    "Moosbichl",
				Lat:     47.23456,
				Lon:     13.34567,
				Country: "AT",
				Kind:    places.KindPlace,
			},
		},
		Skipped: 0,
	}
}

// age sets the modification time of path to age ago.
func age(t *testing.T, path string, age time.Duration) {
	t.Helper()

	at := time.Now().Add(-age)

	err := os.Chtimes(path, at, at)
	if err != nil {
		t.Fatal(err)
	}
}

// A country's places kept are read back with when they were fetched; a
// broken file, one of an older format or of another country is none.
func TestCache(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "geonames")
	c := NewCache(dir)

	if _, _, ok := c.Get("AT"); ok {
		t.Error("kept before put")
	}

	p, err := c.Put("AT", austria())
	if err != nil || p.Len() != 1 {
		t.Fatalf("%v, %+v", err, p)
	}

	got, fetched, ok := c.Get("AT")
	if !ok || got.Len() != 1 || time.Since(fetched) > time.Minute {
		t.Errorf("%+v, %s, %v", got, fetched, ok)
	}

	// Of another country, under Austria's name.
	other := austria()
	other.Source = "GeoNames DE"

	_, err = c.Put("DE", other)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Rename(filepath.Join(dir, "DE.bin.gz"), filepath.Join(dir, "IT.bin.gz"))
	if err != nil {
		t.Fatal(err)
	}

	if _, _, ok := c.Get("IT"); ok {
		t.Error("another country's places taken")
	}

	err = os.WriteFile(filepath.Join(dir, "CH.bin.gz"), []byte("broken"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	for _, country := range []string{"CH", "../AT", ""} {
		if _, _, ok := c.Get(country); ok {
			t.Errorf("%q kept", country)
		}
	}

	// Nowhere to keep them: they are only returned.
	none := NewCache("")

	p, err = none.Put("AT", austria())
	if err != nil || p.Len() != 1 || none.Downloads() != "" {
		t.Errorf("without a folder: %v, %+v", err, p)
	}

	if _, _, ok := none.Get("AT"); ok || none.Prune() != 0 {
		t.Error("kept without a folder")
	}

	if c.Downloads() != dir {
		t.Errorf("downloads in %q", c.Downloads())
	}
}

// Prune deletes countries' places fetched more than 90 days ago, and
// downloads and files of places being written left over for a day,
// nothing else.
func TestCachePrune(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	files := map[string]time.Duration{
		"AT.bin.gz":         keepFor - time.Hour,
		"DE.bin.gz":         keepFor + time.Hour,
		"IT-1.zip.part":     diskcache.PartsFor + time.Hour,
		"CH-2.zip.part":     time.Minute,
		"notes.txt":         keepFor + time.Hour,
		"stale.bin.gz.tmp1": keepFor + time.Hour,
		"AT.bin.gz.123.tmp": diskcache.PartsFor + time.Hour,
		"CH.bin.gz.456.tmp": time.Minute,
		"notes.tmp":         keepFor + time.Hour,
	}

	for name, old := range files {
		path := filepath.Join(dir, name)

		err := os.WriteFile(path, []byte("x"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		age(t, path, old)
	}

	if n := NewCache(dir).Prune(); n != 3 {
		t.Errorf("%d pruned", n)
	}

	for name := range files {
		_, err := os.Stat(filepath.Join(dir, name))

		gone := os.IsNotExist(err)
		if gone != (name == "DE.bin.gz" || name == "IT-1.zip.part" || name == "AT.bin.gz.123.tmp") {
			t.Errorf("%s: %v", name, err)
		}
	}
}
