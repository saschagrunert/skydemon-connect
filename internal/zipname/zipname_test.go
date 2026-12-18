package zipname_test

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/zipname"
)

// A name Windows extracts where it says is valid; one that leaves the
// folder, names a device or drive, or that Windows changes, isn't.
func TestValid(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]bool{
		"SkyDemonConnect.exe": true,
		"docs/reference.md":   true,
		"console.md":          true,
		"COM10":               true,
		".hidden":             true,
		"a b":                 true,
		"":                    false,
		".":                   false,
		"../x":                false,
		"a/../x":              false,
		"/etc/x":              false,
		"a//b":                false,
		`a\b`:                 false,
		`..\..\x`:             false,
		"C:/x":                false,
		"a:b":                 false,
		"NUL":                 false,
		"docs/con.md":         false,
		"Com1.txt":            false,
		"LPT\u00B3.txt":       false,
		"a.":                  false,
		"a ":                  false,
		"docs /x":             false,
		"a\tb":                false,
		"a?":                  false,
	} {
		if got := zipname.Valid(name); got != want {
			t.Errorf("%q: %v", name, got)
		}
	}
}

// Names that are one on Windows, by case or as a file and a folder,
// aren't free twice.
func TestTaken(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		names []string
		free  bool
	}{
		{[]string{"docs/a.md", "docs/b.md", "Docs/c/d.md"}, true},
		{[]string{"README.md", "readme.md"}, false},
		{[]string{"docs", "docs/x"}, false},
		{[]string{"docs/x", "DOCS"}, false},
		{[]string{"a/b", "a/bc"}, true},
		// NTFS upper-cases both sigmas to Σ, which lower case keeps apart.
		{[]string{"ς.txt", "σ.txt"}, false},
		{[]string{"docs/ς", "docs/Σ/x"}, false},
		{[]string{"straße.txt", "STRASSE.txt"}, true},
	} {
		taken, free := zipname.NewTaken(), true
		for _, name := range tc.names {
			free = taken.Add(name) && free
		}

		if free != tc.free {
			t.Errorf("%q: free %v", tc.names, free)
		}
	}
}
