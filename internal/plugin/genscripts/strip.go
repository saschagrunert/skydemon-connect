package main

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/barejs"
)

// strip writes the scripts in dir, internal/plugin, without their comments
// into out, and next to them overlay.json, with which go build embeds those
// in the place of the package's: nearly half of what the scripts are is for
// who reads them. The lines stay those of the scripts, so that the ones a
// pilot's log names do.
func strip(dir, out string) error {
	replace := map[string]string{}

	for _, s := range scripts() {
		from := filepath.Join(dir, filepath.FromSlash(s.path))
		bare := filepath.Join(out, filepath.FromSlash(s.path))

		b, err := fs.ReadFile(os.DirFS(dir), s.path)
		if err != nil {
			return fmt.Errorf("strip: %w", err)
		}

		text, err := barejs.WithoutComments(string(b))
		if err != nil {
			return fmt.Errorf("%s: %w", s.path, err)
		}

		err = os.MkdirAll(filepath.Dir(bare), dirMode)
		if err == nil {
			err = os.WriteFile(bare, []byte(text), fileMode)
		}

		if err == nil {
			from, err = filepath.Abs(from)
		}

		if err == nil {
			replace[from], err = filepath.Abs(bare)
		}

		if err != nil {
			return fmt.Errorf("strip: %w", err)
		}
	}

	b, err := json.Marshal(map[string]any{"Replace": replace})
	if err == nil {
		err = os.WriteFile(filepath.Join(out, "overlay.json"), b, fileMode)
	}

	if err != nil {
		return fmt.Errorf("strip: %w", err)
	}

	return nil
}

const dirMode = 0o755
