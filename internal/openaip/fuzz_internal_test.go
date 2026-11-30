package openaip

import (
	"testing"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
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
