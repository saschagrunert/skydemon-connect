package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

// testLCOVScripts are two scripts, each of a fragment of its own and of
// the shared one, src's.
func testLCOVScripts() ([]script, fstest.MapFS) {
	scripts := []script{
		{path: "package/one.js", parts: []string{"one/head.js", "shared/x.js"}},
		{path: "package/two.js", parts: []string{"shared/x.js", "two/tail.js"}},
	}
	src := fstest.MapFS{
		"one/head.js": &fstest.MapFile{Data: []byte("a\nb\n")},
		"shared/x.js": &fstest.MapFile{Data: []byte("x1\nx2\nx3\n")},
		"two/tail.js": &fstest.MapFile{Data: []byte("t\n")},
	}

	return scripts, src
}

// The coverage of the scripts goes onto their fragments, the blank lines
// between them left out: of the shared one each line's most hits, of
// either copy, and each line's functions and branches of the copy that
// leaves the fewest unrun, of as many the first, numbered anew, those
// that never ran not counted as hit; another file's record stays as it
// is, also one of a path that only ends in a script's, and what node
// can't place is left out. Lines may end in CRLF.
func TestMapLCOV(t *testing.T) {
	t.Parallel()

	scripts, src := testLCOVScripts()

	// one.js: a, b, "", x1, x2, x3; two.js: x1, x2, x3, "", t.
	report := `TN:
SF:internal/plugin/other.js
DA:1,1
end_of_record
SF:xinternal/plugin/package/one.js
DA:1,1
end_of_record
SF:internal/plugin/package/one.js
FN:1,anonymous_0
FN:2,unused
FN:4,shared
FN:undefined,globalThis.__get
FN:5,anonymous_1
FNDA:1,anonymous_0
FNDA:0,unused
FNDA:0,shared
FNDA:3,globalThis.__get
FNDA:0,anonymous_1
FNF:5
FNH:2
BRDA:1,0,0,1
BRDA:2,4,0,0
BRDA:5,1,0,7
BRDA:undefined,2,0,5
BRDA:6,3,0,-
BRF:5
BRH:3
DA:1,1
DA:2,0
DA:3,1
DA:4,1
DA:5,0
DA:6,5
LF:6
LH:4
end_of_record
SF:/w/internal/plugin/package/two.js
FN:1,shared
FN:2,anonymous_7
FNDA:2,shared
FNDA:4,anonymous_7
BRDA:2,0,0,4
BRDA:3,1,0,0
BRDA:3,2,0,0
DA:1,2
DA:2,4
DA:3,0
DA:4,1
DA:5,1
end_of_record
`

	want := `TN:
SF:internal/plugin/other.js
DA:1,1
end_of_record
SF:xinternal/plugin/package/one.js
DA:1,1
end_of_record
SF:internal/plugin/src/one/head.js
FN:1,anonymous_0
FN:2,unused
FNDA:1,anonymous_0
FNDA:0,unused
FNF:2
FNH:1
BRDA:1,0,0,1
BRDA:2,1,0,0
BRF:2
BRH:1
DA:1,1
DA:2,0
LF:2
LH:1
end_of_record
SF:internal/plugin/src/shared/x.js
FN:1,shared
FN:2,anonymous_0
FNDA:2,shared
FNDA:4,anonymous_0
FNF:2
FNH:2
BRDA:2,0,0,7
BRDA:3,1,0,-
BRF:2
BRH:1
DA:1,2
DA:2,4
DA:3,5
LF:3
LH:3
end_of_record
SF:internal/plugin/src/two/tail.js
FNF:0
FNH:0
BRF:0
BRH:0
DA:1,1
LF:1
LH:1
end_of_record
`

	for name, in := range map[string]string{
		"LF": report, "CRLF": strings.ReplaceAll(report, "\n", "\r\n"),
	} {
		got, err := mapLCOV([]byte(in), scripts, src)
		if err != nil {
			t.Fatal(err)
		}

		if string(got) != want {
			t.Errorf("%s: got\n%s\nwant\n%s", name, got, want)
		}
	}
}

// A fragment's anonymous functions are numbered anew, in their order, and
// a line node can't place is left out.
func TestMapLCOVAnonymous(t *testing.T) {
	t.Parallel()

	scripts, src := testLCOVScripts()
	report := `SF:internal/plugin/package/one.js
FN:1,anonymous_4
FN:2,anonymous_9
FNDA:1,anonymous_4
FNDA:0,anonymous_9
DA:undefined,3
DA:1,1
DA:2,1
end_of_record
`
	want := `SF:internal/plugin/src/one/head.js
FN:1,anonymous_0
FN:2,anonymous_1
FNDA:1,anonymous_0
FNDA:0,anonymous_1
FNF:2
FNH:1
BRF:0
BRH:0
DA:1,1
DA:2,1
LF:2
LH:2
end_of_record
`

	got, err := mapLCOV([]byte(report), scripts, src)
	if err != nil {
		t.Fatal(err)
	}

	if !strings.HasPrefix(string(got), want) {
		t.Errorf("got\n%s\nwant first\n%s", got, want)
	}
}

// Coverage that doesn't fit the fragments fails: of a line past a script's
// end, as of a script not generated anew, an FNDA line without its FN, or
// a line of too few or too many fields.
func TestMapLCOVMisfit(t *testing.T) {
	t.Parallel()

	scripts, src := testLCOVScripts()

	for name, record := range map[string]string{
		"past the end": "DA:7,1",
		"no line 0":    "DA:0,1",
		"FNDA alone":   "FNDA:1,f",
		"another FNDA": "FN:1,f\nFNDA:1,g",
		"no number":    "DA:x,1",
		"short BRDA":   "BRDA:1,0,0",
		"long BRDA":    "BRDA:1,0,0,1,2",
		"short DA":     "DA:1",
	} {
		in := "SF:internal/plugin/package/one.js\n" + record + "\nend_of_record\n"

		_, err := mapLCOV([]byte(in), scripts, src)
		if !errors.Is(err, errCoverage) {
			t.Errorf("%s: %v", name, err)
		}
	}

	_, err := mapLCOV([]byte("SF:internal/plugin/package/one.js\nend_of_record\n"), scripts,
		fstest.MapFS{})
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("without the fragments: %v", err)
	}
}

// Of the real scripts, each fragment's line gets the hits of its own line
// in a script: here its number there, which holds the same text.
func TestMapFile(t *testing.T) {
	t.Parallel()

	var report strings.Builder

	texts := map[string][]string{}

	for _, s := range scripts() {
		b, err := os.ReadFile(filepath.Join("..", filepath.FromSlash(s.path)))
		if err != nil {
			t.Fatal(err)
		}

		texts[s.path] = strings.Split(strings.TrimSuffix(string(b), "\n"), "\n")
		fmt.Fprintf(&report, "SF:internal/plugin/%s\n", s.path)

		for i := range texts[s.path] {
			fmt.Fprintf(&report, "DA:%d,%d\n", i+1, i+1)
		}

		report.WriteString("end_of_record\n")
	}

	path := filepath.Join(t.TempDir(), "js-lcov.info")

	err := os.WriteFile(path, []byte(report.String()), fileMode)
	if err == nil {
		err = mapFile(path, filepath.Join("..", "..", ".."))
	}

	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	checkMapped(t, string(b), texts)
}

// checkMapped checks that each line of each fragment in out, by its DA
// lines, has as its hits the number of a line of one of texts, the
// scripts' lines, that is its own, and that each fragment has its every
// line once.
func checkMapped(t *testing.T, out string, texts map[string][]string) {
	t.Helper()

	var (
		part  []string
		lines int
	)

	for line := range strings.Lines(out) {
		line = strings.TrimSuffix(line, "\n")

		if file, ok := strings.CutPrefix(line, "SF:internal/plugin/src/"); ok {
			b, err := os.ReadFile(filepath.Join("..", "src", filepath.FromSlash(file)))
			if err != nil {
				t.Fatal(err)
			}

			part, lines = strings.Split(strings.TrimSuffix(string(b), "\n"), "\n"), 0
		}

		value, ok := strings.CutPrefix(line, "DA:")
		if !ok {
			if line == "end_of_record" && lines != len(part) {
				t.Errorf("%d lines of %d", lines, len(part))
			}

			continue
		}

		at, hits, _ := strings.Cut(value, ",")
		n, _ := strconv.Atoi(at)
		h, _ := strconv.Atoi(hits)
		lines++

		if n < 1 || n > len(part) {
			t.Errorf("line %d of %d", n, len(part))

			continue
		}

		if !hasLine(texts, h, part[n-1]) {
			t.Errorf("line %d %q: hits %d, of no script's line of it", n, part[n-1], h)
		}
	}
}

// hasLine reports whether line n of one of texts is text.
func hasLine(texts map[string][]string, n int, text string) bool {
	for _, lines := range texts {
		if n >= 1 && n <= len(lines) && lines[n-1] == text {
			return true
		}
	}

	return false
}
