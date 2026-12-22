package main

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

// The scripts in the package are what their fragments make: a change made
// to a script alone, or to a fragment without generating, fails here.
func TestScriptsUpToDate(t *testing.T) {
	t.Parallel()

	made, err := generate(os.DirFS(filepath.Join("..", "src")))
	if err != nil {
		t.Fatal(err)
	}

	for path, want := range made {
		got, err := os.ReadFile(filepath.Join("..", filepath.FromSlash(path)))
		if err != nil {
			t.Fatal(err)
		}

		if !bytes.Equal(got, want) {
			t.Errorf("%s differs from its fragments in internal/plugin/src: edit those, not "+
				"the script, and run go generate ./internal/plugin", path)
		}
	}
}

// The route plugin and the EFB app share the fragments of src/shared, each
// between its "shared" lines, which say so in the scripts. Every fragment
// is in a script, once.
func TestFragments(t *testing.T) {
	t.Parallel()

	used := map[string]int{}
	ins := map[string]map[string]bool{}

	for _, s := range scripts() {
		ins[s.path] = map[string]bool{}

		for _, part := range s.parts {
			if ins[s.path][part] {
				t.Errorf("%s: %s twice", s.path, part)
			}

			ins[s.path][part] = true
			used[part]++
		}
	}

	for path, in := range ins {
		for part := range used {
			if strings.HasPrefix(part, "shared/") && !in[part] {
				t.Errorf("%s: no %s", path, part)
			}
		}
	}

	src := os.DirFS(filepath.Join("..", "src"))

	err := fs.WalkDir(src, ".", func(part string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}

		if used[part] == 0 {
			t.Errorf("%s is in no script", part)
		}

		if strings.HasPrefix(part, "shared/") {
			b, err := fs.ReadFile(src, part)
			if err != nil {
				t.Fatal(err)
			}

			checkShared(t, part, string(b))
		}

		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// checkShared checks that the shared fragment part, of text, starts and
// ends with its "shared" lines, named by its file.
func checkShared(t *testing.T, part, text string) {
	t.Helper()

	name := strings.TrimSuffix(strings.TrimPrefix(part, "shared/"), ".js")
	lines := strings.Split(strings.TrimSuffix(text, "\n"), "\n")

	if strings.TrimSpace(lines[0]) != "// ---- shared: "+name+" ----" ||
		strings.TrimSpace(lines[len(lines)-1]) != "// ---- end shared: "+name+" ----" {
		t.Errorf("%s: not between its \"shared\" lines: %q ... %q", part, lines[0],
			lines[len(lines)-1])
	}
}

// The fragments of a script are joined a blank line apart, and each is
// to have no blank line of its own at either end.
func TestGenerateJoins(t *testing.T) {
	t.Parallel()

	src := fstest.MapFS{}

	for _, s := range scripts() {
		for _, part := range s.parts {
			src[part] = &fstest.MapFile{Data: []byte(part + "\n")}
		}
	}

	src[styleFragment].Data = []byte(":root {}\n" + styleFragment + "\n")
	style := "  // The page's style, made of src/efb/style.css.\n  const STYLE = `" +
		styleFragment + "`;"

	made, err := generate(src)
	if err != nil {
		t.Fatal(err)
	}

	for _, s := range scripts() {
		want := strings.Join(s.parts, "\n\n") + "\n"
		if want = strings.Replace(want, styleFragment, style, 1); string(made[s.path]) != want {
			t.Errorf("%s: %q, want %q", s.path, made[s.path], want)
		}
	}

	for _, bad := range []string{"no line break", "a blank line\n\n", "\nat its start\n"} {
		src["shared/names.js"] = &fstest.MapFile{Data: []byte(bad)}

		_, err = generate(src)
		if !errors.Is(err, errFragment) {
			t.Errorf("%q: %v", bad, err)
		}
	}

	delete(src, "shared/names.js")

	_, err = generate(src)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("without a fragment: %v", err)
	}
}

// The page's style is in the script as one text, a rule a line, its
// colours in the place of their names; what would break the script, or
// leave a part without its colour, fails.
func TestStyleScript(t *testing.T) {
	t.Parallel()

	const root = "/* Its colours. */\n:root {\n  --a: #123456; /* a */\n" +
		"  --b-c: rgba(1, 2, 3, 0.4);\n}\n\n"

	got, err := styleScript([]byte(root + "/* A { rule }. */\n.a > *,\n.b {\n  color: var(--a);\n" +
		"  border: 1px solid var(--b-c);\n}\n.c {\n  top: 0;\n}\n"))
	want := "  // The page's style, made of src/efb/style.css.\n" +
		"  const STYLE = `.a > *, .b { color: #123456; border: 1px solid rgba(1, 2, 3, 0.4); }\n" +
		".c { top: 0; }`;\n"

	if err != nil || string(got) != want {
		t.Errorf("%q, %v, want %q", got, err, want)
	}

	for css, want := range map[string]error{
		".a { top: 0; }":                     errColours,
		root + ".a { color: var(--d); }":     errNoColour,
		root + ".a { content: \"`\"; }":      errText,
		root + ".a { content: \"\\2014\"; }": errText,
		root + ".a { content: \"${b}\"; }":   errText,
	} {
		_, err := styleScript([]byte(css))
		if !errors.Is(err, want) {
			t.Errorf("%q: %v, want %v", css, err, want)
		}

		src := fstest.MapFS{}

		for _, s := range scripts() {
			for _, part := range s.parts {
				src[part] = &fstest.MapFile{Data: []byte(part + "\n")}
			}
		}

		src[styleFragment].Data = []byte(css + "\n")

		_, err = generate(src)
		if !errors.Is(err, want) {
			t.Errorf("%q: made: %v, want %v", css, err, want)
		}
	}
}

// write writes the scripts below the folder given, from its src.
func TestWrite(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := os.CopyFS(filepath.Join(dir, "src"), os.DirFS(filepath.Join("..", "src")))
	if err != nil {
		t.Fatal(err)
	}

	for _, s := range scripts() {
		err = os.MkdirAll(filepath.Dir(filepath.Join(dir, filepath.FromSlash(s.path))), 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	err = write(dir)
	if err != nil {
		t.Fatal(err)
	}

	for _, s := range scripts() {
		got, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(s.path)))
		if err != nil {
			t.Fatal(err)
		}

		want, err := os.ReadFile(filepath.Join("..", filepath.FromSlash(s.path)))
		if err != nil {
			t.Fatal(err)
		}

		if !bytes.Equal(got, want) {
			t.Errorf("%s: written differs", s.path)
		}
	}
}
