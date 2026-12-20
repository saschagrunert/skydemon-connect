package main

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// The coverage of the scripts, as node writes it in LCOV for Codecov, see
// the Makefile's JS_COVERAGE, is of each script: a change to a shared
// fragment would read as covered in one copy and not in the other.
// mapLCOV puts it onto the fragments instead, of src/shared the best of
// both copies, so that a line either script's tests run counts.

// errCoverage is coverage that doesn't fit the scripts' fragments.
var errCoverage = errors.New("doesn't fit the fragments in internal/plugin/src")

// coverage is what an LCOV record tells of a file, by line: each line's
// hits, and the functions and branches that start on it.
type coverage struct {
	lines    map[int]int
	funcs    map[int][]hit
	branches map[int][]hit
}

// hit is a function, by its name, or a branch, by its block and branch
// numbers, and how often it ran, -1 for a branch never reached.
type hit struct {
	name string
	hits int
}

// newCoverage is the coverage of a file before any of its lines.
func newCoverage() coverage {
	return coverage{lines: map[int]int{}, funcs: map[int][]hit{}, branches: map[int][]hit{}}
}

// lcovRecord is an LCOV record: the file it is of, SF, and its lines.
type lcovRecord struct {
	file  string
	lines []string
}

// pluginDir is internal/plugin, in the checkout, which the scripts' and
// the fragments' paths are relative to.
const pluginDir = "internal/plugin/"

// mapLCOV is the LCOV report with the records of scripts, by their
// paths, relative to the checkout or absolute, put onto their fragments
// in src, see coverageOf: each fragment once, by its path in the
// checkout, after the records of other files, unchanged.
func mapLCOV(report []byte, scripts []script, src fs.FS) ([]byte, error) {
	head, records := splitRecords(report)

	var (
		out    bytes.Buffer
		parts  []string
		copies = map[string][]coverage{}
	)

	out.WriteString(head)

	for _, r := range records {
		s, ok := scriptOf(r.file, scripts)
		if !ok {
			out.WriteString("SF:" + r.file + "\n")

			for _, line := range r.lines {
				out.WriteString(line + "\n")
			}

			out.WriteString("end_of_record\n")

			continue
		}

		byPart, err := coverageOf(r, s, src)
		if err != nil {
			return nil, err
		}

		for _, part := range s.parts {
			path := pluginDir + "src/" + part
			if copies[path] == nil {
				parts = append(parts, path)
			}

			copies[path] = append(copies[path], byPart[part])
		}
	}

	for _, path := range parts {
		writeRecord(&out, path, best(copies[path]))
	}

	return out.Bytes(), nil
}

// splitRecords is report's lines before its first record, e.g. TN:, and
// its records, each without its SF: and end_of_record lines. A line may
// end in CRLF: the scanner drops the CR.
func splitRecords(report []byte) (string, []lcovRecord) {
	var (
		head    strings.Builder
		records []lcovRecord
		r       *lcovRecord
	)

	sc := bufio.NewScanner(bytes.NewReader(report))
	sc.Buffer(nil, len(report)+1)

	for sc.Scan() {
		line := sc.Text()

		switch file, ok := strings.CutPrefix(line, "SF:"); {
		case ok:
			records = append(records, lcovRecord{file: file, lines: nil})
			r = &records[len(records)-1]
		case line == "end_of_record":
			r = nil
		case r != nil:
			r.lines = append(r.lines, line)
		case len(records) == 0:
			head.WriteString(line + "\n")
		}
	}

	return head.String(), records
}

// scriptOf is the script of scripts that file is, by its path.
func scriptOf(file string, scripts []script) (script, bool) {
	file = filepath.ToSlash(file)

	for _, s := range scripts {
		if dir, ok := strings.CutSuffix(file, pluginDir+s.path); ok &&
			(dir == "" || strings.HasSuffix(dir, "/")) {
			return s, true
		}
	}

	return script{path: "", parts: nil}, false
}

// layout is where a script's fragments are in it: the line each starts
// on, and end, the script's last line.
type layout struct {
	s      script
	starts []int
	end    int
}

// layoutOf is the layout of s, of its fragments in src.
func layoutOf(s script, src fs.FS) (layout, error) {
	l := layout{s: s, starts: make([]int, len(s.parts)), end: 0}

	for i, part := range s.parts {
		b, err := fs.ReadFile(src, part)
		if err != nil {
			return l, fmt.Errorf("%s: %w", s.path, err)
		}

		// A blank line apart, see generate.
		l.starts[i] = 1
		if i > 0 {
			l.starts[i] = l.end + 1 + 1
		}

		l.end = l.starts[i] + bytes.Count(b, []byte("\n")) - 1
	}

	return l, nil
}

// place is the fragment the script's line n is in, and its line there;
// "" for the blank line after a fragment.
func (l layout) place(n int) (string, int, error) {
	if n < 1 || n > l.end {
		return "", 0, fmt.Errorf("%s: line %d %w: run go generate ./internal/plugin",
			l.s.path, n, errCoverage)
	}

	i, _ := slices.BinarySearch(l.starts, n+1)
	if i < len(l.starts) && n == l.starts[i]-1 {
		return "", 0, nil
	}

	return l.s.parts[i-1], n - l.starts[i-1] + 1, nil
}

// coverageOf is the coverage of r, of the script s, by its fragments in
// src, each by its own lines: none of the blank lines between them.
func coverageOf(r lcovRecord, s script, src fs.FS) (map[string]coverage, error) {
	l, err := layoutOf(s, src)
	if err != nil {
		return nil, err
	}

	whole := newCoverage()

	err = parseRecord(r, &whole)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", s.path, err)
	}

	out := make(map[string]coverage, len(s.parts))
	for _, part := range s.parts {
		out[part] = newCoverage()
	}

	err = placeAll(l, whole.lines, func(part string) map[int]int { return out[part].lines })

	for _, kind := range hitKinds() {
		into := func(part string) map[int][]hit { return kind(out[part]) }
		if err == nil {
			err = placeAll(l, kind(whole), into)
		}
	}

	if err != nil {
		return nil, err
	}

	return out, nil
}

// placeAll puts each of byLine, by the line of l's script, at its line of
// its fragment, in what into gives of that fragment.
func placeAll[V any](l layout, byLine map[int]V, into func(part string) map[int]V) error {
	for n, v := range byLine {
		part, line, err := l.place(n)
		if err != nil {
			return err
		}

		if part != "" {
			into(part)[line] = v
		}
	}

	return nil
}

// hitKinds are the hits of a coverage by line: its functions' and its
// branches'.
func hitKinds() []func(c coverage) map[int][]hit {
	return []func(c coverage) map[int][]hit{
		func(c coverage) map[int][]hit { return c.funcs },
		func(c coverage) map[int][]hit { return c.branches },
	}
}

// noLine is the line node gives of what it can't place, e.g. a getter
// of globalThis: such a function, branch or line is left out.
const noLine = "undefined"

// fnRef is a function of an FN line: the line it starts on, and its
// index among those there; line is 0 for one at noLine.
type fnRef struct {
	name      string
	line, idx int
}

// parseRecord adds r's functions, branches and lines to c. A function's
// FNDA line goes with its FN line by their order, as node writes them,
// as names may repeat. The counts, e.g. LF:, are counted anew.
func parseRecord(r lcovRecord, c *coverage) error {
	var (
		fns    []fnRef
		called int
	)

	for _, line := range r.lines {
		kind, value, _ := strings.Cut(line, ":")
		fields := strings.Split(value, ",")

		var err error

		switch kind {
		case "FN":
			fns, err = parseFunc(fields, c, fns)
		case "FNDA":
			err = parseCalls(fields, c, fns, &called)
		case "BRDA":
			err = parseBranch(fields, c)
		case "DA":
			err = parseLine(fields, c)
		}

		if err != nil {
			return fmt.Errorf("%q: %w", line, err)
		}
	}

	return nil
}

// parseFunc adds the function of an FN line's fields to c, and to fns,
// which it returns: at noLine to fns only.
func parseFunc(fields []string, c *coverage, fns []fnRef) ([]fnRef, error) {
	f := fnRef{name: strings.Join(fields[1:], ","), line: 0, idx: 0}

	if fields[0] != noLine {
		n, err := atoiAt(fields, 0)
		if err != nil {
			return fns, err
		}

		f.line, f.idx = n, len(c.funcs[n])
		c.funcs[n] = append(c.funcs[n], hit{name: f.name, hits: 0})
	}

	return append(fns, f), nil
}

// parseCalls sets the hits of the function of an FNDA line's fields, the
// next of fns, of which called went before, unless it is at noLine.
func parseCalls(fields []string, c *coverage, fns []fnRef, called *int) error {
	if *called >= len(fns) || strings.Join(fields[1:], ",") != fns[*called].name {
		return fmt.Errorf("FNDA without its FN: %w", errCoverage)
	}

	f := fns[*called]
	*called++

	if f.line == 0 {
		return nil
	}

	hits, err := atoiAt(fields, 0)
	c.funcs[f.line][f.idx].hits = hits

	return err
}

// parseBranch adds the branch of a BRDA line's fields to c: its line,
// block, branch and hits, "-" for never reached; none at noLine.
func parseBranch(fields []string, c *coverage) error {
	const (
		brdaFields = 4
		brdaHits   = 3
	)

	if len(fields) != brdaFields {
		return errCoverage
	}

	if fields[0] == noLine {
		return nil
	}

	n, err := atoiAt(fields, 0)
	if err != nil {
		return err
	}

	hits := -1
	if fields[brdaHits] != "-" {
		hits, err = atoiAt(fields, brdaHits)
	}

	c.branches[n] = append(c.branches[n], hit{name: fields[1] + "," + fields[2], hits: hits})

	return err
}

// parseLine adds the line of a DA line's fields to c: its line and hits;
// none at noLine.
func parseLine(fields []string, c *coverage) error {
	if fields[0] == noLine {
		return nil
	}

	n, err := atoiAt(fields, 0)
	if err == nil {
		c.lines[n], err = atoiAt(fields, 1)
	}

	return err
}

// atoiAt is fields[i], a number.
func atoiAt(fields []string, i int) (int, error) {
	if i >= len(fields) {
		return 0, errCoverage
	}

	n, err := strconv.Atoi(fields[i])
	if err != nil {
		return 0, fmt.Errorf("%w: %w", errCoverage, err)
	}

	return n, nil
}

// best is the coverage of a fragment of copies, one of each script it is
// in: of each line the most hits, and its functions and branches those
// of the copy that leaves the fewest of them unrun, of as many the first.
// The copies' branches differ in number where V8 merged those that ran
// as often as the code around them.
func best(copies []coverage) coverage {
	out := newCoverage()

	for _, c := range copies {
		for n, hits := range c.lines {
			out.lines[n] = max(out.lines[n], hits)
		}
	}

	for _, kind := range hitKinds() {
		for _, c := range copies {
			for n, hits := range kind(c) {
				if had, ok := kind(out)[n]; !ok || unrun(hits) < unrun(had) {
					kind(out)[n] = hits
				}
			}
		}
	}

	return out
}

// unrun is how many of hits never ran.
func unrun(hits []hit) int {
	n := 0

	for _, h := range hits {
		if h.hits <= 0 {
			n++
		}
	}

	return n
}

// writeRecord writes the LCOV record of c, of file, to out, by line: its
// anonymous functions numbered anew, as the copies' numbers differ, and
// so are its branches' blocks.
func writeRecord(out *bytes.Buffer, file string, c coverage) {
	fmt.Fprintf(out, "SF:%s\n", file)

	var fnda strings.Builder

	fnh, anonymous := 0, 0
	fns := sortedHits(c.funcs)

	for _, f := range fns {
		name := f.hit.name
		if strings.HasPrefix(name, "anonymous_") {
			name = "anonymous_" + strconv.Itoa(anonymous)
			anonymous++
		}

		fmt.Fprintf(out, "FN:%d,%s\n", f.line, name)
		fmt.Fprintf(&fnda, "FNDA:%d,%s\n", f.hit.hits, name)

		if f.hit.hits > 0 {
			fnh++
		}
	}

	fmt.Fprintf(out, "%sFNF:%d\nFNH:%d\n", fnda.String(), len(fns), fnh)

	brh := 0
	branches := sortedHits(c.branches)

	for i, b := range branches {
		_, branch, _ := strings.Cut(b.hit.name, ",")

		taken := "-"
		if b.hit.hits >= 0 {
			taken = strconv.Itoa(b.hit.hits)
		}

		fmt.Fprintf(out, "BRDA:%d,%d,%s,%s\n", b.line, i, branch, taken)

		if b.hit.hits > 0 {
			brh++
		}
	}

	fmt.Fprintf(out, "BRF:%d\nBRH:%d\n", len(branches), brh)

	linesHit := 0

	for _, n := range slices.Sorted(maps.Keys(c.lines)) {
		fmt.Fprintf(out, "DA:%d,%d\n", n, c.lines[n])

		if c.lines[n] > 0 {
			linesHit++
		}
	}

	fmt.Fprintf(out, "LF:%d\nLH:%d\nend_of_record\n", len(c.lines), linesHit)
}

// lineHit is a hit and the line it starts on.
type lineHit struct {
	hit  hit
	line int
}

// sortedHits are the hits of byLine, by their line, each line's in their
// order.
func sortedHits(byLine map[int][]hit) []lineHit {
	var out []lineHit

	for _, n := range slices.Sorted(maps.Keys(byLine)) {
		for _, h := range byLine[n] {
			out = append(out, lineHit{hit: h, line: n})
		}
	}

	return out
}

// mapFile maps the LCOV report at path onto the fragments of the
// checkout at root, see mapLCOV, in place.
func mapFile(path, root string) error {
	//nolint:forbidigo // the report a test run just wrote, open in no other program
	report, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("lcov: %w", err)
	}

	src := os.DirFS(filepath.Join(root, filepath.FromSlash(pluginDir+"src")))

	out, err := mapLCOV(report, scripts(), src)
	if err != nil {
		return fmt.Errorf("lcov: %w", err)
	}

	err = os.WriteFile(path, out, fileMode)
	if err != nil {
		return fmt.Errorf("lcov: %w", err)
	}

	return nil
}
