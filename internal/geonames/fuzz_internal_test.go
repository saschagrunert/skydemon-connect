package geonames

import (
	"bytes"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/places"
)

// Any text is places or an error, never a panic, and places read can be
// made places of, as a fetch's are kept.
func FuzzParse(f *testing.F) {
	f.Add([]byte(strings.Join([]string{
		village("Moosbichl", 47.23456, 13.34567),
		line("Großgemeinde", "Grossgemeinde", "P", "PPLA3", "AT", 47.12345, 13.45678),
		line("Hinterdorf", "Hinterdorf", "P", "PPLX", "AT", 47.1, 12.9),
		line("Тестово", "Testovo", "P", "PPL", "BG", 42.7, 23.3),
		line("Hoher Testkogel", "Hoher Testkogel", "T", "PK", "AT", 47.01234, 13.23456),
		"1\tKurz",
	}, "\n")))
	f.Add([]byte{})

	f.Fuzz(func(t *testing.T, b []byte) {
		list, skipped, err := Parse(bytes.NewReader(b))
		if err != nil {
			return
		}

		if skipped < 0 || len(list)+skipped > bytes.Count(b, []byte("\n"))+1 {
			t.Errorf("%d places, %d left out", len(list), skipped)
		}

		_, err = places.Of(places.Origin{Source: "GeoNames AT", Date: "d", SHA256: "s"}, list)
		if err != nil {
			t.Error(err)
		}
	})
}
