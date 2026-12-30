package main

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

var (
	errStart = errors.New("its first lines aren't in the script once: change it by hand")
	errStyle = errors.New("the script's STYLE changed: change it by hand")
	errBoth  = errors.New("changed otherwise in each script: change it by hand")
)

// startLines is how many of a fragment's first lines tell where it starts in
// a script, at most.
const startLines = 12

// split writes what changed in the scripts in dir, internal/plugin, e.g. as
// Prettier formatted them, back into their fragments in dir's src, and makes
// the scripts anew, as a fragment of src/shared is in both.
func split(dir string) error {
	src := os.DirFS(filepath.Join(dir, "src"))
	made := map[string][]byte{}

	for _, s := range scripts() {
		b, err := fs.ReadFile(os.DirFS(dir), s.path)
		if err != nil {
			return fmt.Errorf("split: %w", err)
		}

		made[s.path] = b
	}

	changed, err := changedParts(src, made)
	if err != nil {
		return err
	}

	for part, b := range changed {
		err = os.WriteFile(filepath.Join(dir, "src", filepath.FromSlash(part)), b, fileMode)
		if err != nil {
			return fmt.Errorf("split: %w", err)
		}
	}

	return write(dir)
}

// changedParts are the fragments in src that differ in the scripts made, by
// their path in src.
func changedParts(src fs.FS, made map[string][]byte) (map[string][]byte, error) {
	out := map[string][]byte{}

	for _, s := range scripts() {
		texts, err := partsOf(src, s, made[s.path])
		if err != nil {
			return nil, fmt.Errorf("%s: %w", s.path, err)
		}

		for i, part := range s.parts {
			err = addChanged(out, src, part, texts[i])
			if err != nil {
				return nil, fmt.Errorf("%s: %s: %w", s.path, part, err)
			}
		}
	}

	return out, nil
}

// addChanged adds the fragment part, as a script has it, to out, if it
// differs from src's.
func addChanged(out map[string][]byte, src fs.FS, part string, text []byte) error {
	was, err := scriptOf(src, part)
	if err != nil || bytes.Equal(was, text) {
		return err
	}

	if part == styleFragment {
		return errStyle
	}

	if other, ok := out[part]; ok && !bytes.Equal(other, text) {
		return errBoth
	}

	out[part] = text

	return nil
}

// scriptOf is the fragment part of src as a script has it.
func scriptOf(src fs.FS, part string) ([]byte, error) {
	b, err := fs.ReadFile(src, part)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	if part == styleFragment {
		return styleScript(b)
	}

	return b, nil
}

// partsOf are the fragments of s as its text has them, each found by its
// first lines in src, behind the blank line between two: as few as only it
// has, of the text behind the fragment before.
func partsOf(src fs.FS, s script, text []byte) ([][]byte, error) {
	out := make([][]byte, 0, len(s.parts))
	rest := string(text)

	for _, part := range s.parts[1:] {
		b, err := scriptOf(src, part)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", part, err)
		}

		start := startOf(rest, string(b))
		if start < 0 {
			return nil, fmt.Errorf("%s: %w", part, errStart)
		}

		out = append(out, []byte(rest[:start]))
		rest = rest[start+1:]
	}

	return append(out, []byte(rest)), nil
}

// startOf is where the blank line before part is in text, -1 for not known.
func startOf(text, part string) int {
	lines := strings.SplitAfterN(part, "\n", startLines+1)

	for n := 1; n <= min(startLines, len(lines)); n++ {
		start := "\n\n" + strings.Join(lines[:n], "")

		switch strings.Count(text, start) {
		case 0:
			return -1
		case 1:
			return strings.Index(text, start) + 1
		}
	}

	return -1
}
