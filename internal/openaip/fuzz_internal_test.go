package openaip

import (
	"os"
	"path/filepath"
	"testing"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Any page has a title or none, never a panic, on one line of at most
// maxTitle characters.
func FuzzPageTitle(f *testing.F) {
	f.Add([]byte("<html><head><title>Just a moment...</title></head></html>"))
	f.Add([]byte("<html>\xe9\xe9\xe9\xe9\xe9<title>x"))
	f.Add([]byte("İİİİ<TITLE>x</TITLE>"))
	f.Add([]byte("<title"))
	f.Add([]byte{})

	f.Fuzz(func(t *testing.T, b []byte) {
		title := pageTitle(b)
		if utf8.RuneCountInString(title) > maxTitle || title != ident.OneLine(title, maxTitle) {
			t.Errorf("title %q", title)
		}
	})
}

// decodePage never panics: its items have a name and a position on the
// globe, and the next page is after this one, or none.
func FuzzDecodePage(f *testing.F) {
	files, err := filepath.Glob("testdata/*.json")
	if err != nil {
		f.Fatal(err)
	}

	for _, name := range files {
		b, err := os.ReadFile(name)
		if err != nil {
			f.Fatal(err)
		}

		f.Add(b, 1)
	}

	f.Add([]byte(`{"items":[{"name":"X","geometry":{"coordinates":[12]}}],"nextPage":-1}`), 3)
	f.Add([]byte(`{"items":[],"totalPages":1e9}`), 0)

	f.Fuzz(func(t *testing.T, b []byte, n int) {
		items, next, err := decodePage(b, n)
		if err != nil {
			return
		}

		if next != 0 && next <= n {
			t.Errorf("page %d: next %d", n, next)
		}

		for i, it := range items {
			if it.Name == "" || !position.ValidLatLon(it.Lat, it.Lon) {
				t.Errorf("item %d: %+v", i, it)
			}
		}
	})
}
