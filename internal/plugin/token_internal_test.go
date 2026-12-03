package plugin

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A package is SkyDemonConnect's by its manifest's creator, else, without
// a manifest or with one that isn't JSON, by its plugin list; a manifest
// that can't be read is an error, as the package may be ours.
func TestIsOurs(t *testing.T) {
	t.Parallel()

	plugins := filepath.Join("html_ui", "Plugins", pluginsXML)

	for _, tc := range []struct {
		name  string
		files map[string]string
		// unreadable makes the manifest a folder, which can't be read.
		unreadable, want, fails bool
	}{
		{name: "ours", files: map[string]string{manifestName: `{"creator":"` + creator + `"}`}, want: true},
		{name: "another's", files: map[string]string{
			manifestName: `{"creator":"Someone"}`, plugins: "<plugins/>",
		}},
		{name: "no manifest, our plugins", files: map[string]string{plugins: "<plugins/>"}, want: true},
		{name: "no manifest, no plugins", files: map[string]string{"other.txt": "x"}},
		{name: "garbled manifest, our plugins", files: map[string]string{
			manifestName: "{", plugins: "<plugins/>",
		}, want: true},
		{name: "garbled manifest, no plugins", files: map[string]string{manifestName: "{"}},
		{name: "unreadable manifest", files: map[string]string{plugins: "<plugins/>"}, unreadable: true, fails: true},
	} {
		target := filepath.Join(t.TempDir(), Name)

		for name, body := range tc.files {
			p := filepath.Join(target, name)

			err := os.MkdirAll(filepath.Dir(p), 0o700)
			if err != nil {
				t.Fatal(err)
			}

			testutil.WriteFile(t, p, body)
		}

		if tc.unreadable {
			err := os.MkdirAll(filepath.Join(target, manifestName), 0o700)
			if err != nil {
				t.Fatal(err)
			}
		}

		got, err := isOurs(target)
		if got != tc.want || (err != nil) != tc.fails {
			t.Errorf("%s: %v, %v", tc.name, got, err)
		}
	}
}
