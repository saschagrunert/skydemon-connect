package update

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// zipFile is an entry of a test's zip.
type zipFile struct {
	name, body string
	mode       fs.FileMode
}

// appFiles are the files of the app's zip, as make bundle makes it.
func appFiles() []zipFile {
	return []zipFile{
		{name: ExeName, body: "MZ new exe"},
		{name: DLLName, body: "new dll"},
		{name: "places.bin.gz", body: "new places"},
		{name: "README.md", body: "new readme"},
		{name: "docs/reference.md", body: "new reference"},
	}
}

// makeZip is a zip of files.
func makeZip(t *testing.T, files ...zipFile) []byte {
	t.Helper()

	var buf bytes.Buffer

	w := zip.NewWriter(&buf)

	for _, f := range files {
		h := &zip.FileHeader{Name: f.name, Method: zip.Deflate}
		h.SetMode(cmpMode(f.mode))

		out, err := w.CreateHeader(h)
		if err == nil {
			_, err = out.Write([]byte(f.body))
		}

		if err != nil {
			t.Fatal(err)
		}
	}

	err := w.Close()
	if err != nil {
		t.Fatal(err)
	}

	return buf.Bytes()
}

// cmpMode is mode, or a plain file's without one.
func cmpMode(mode fs.FileMode) fs.FileMode {
	if mode == 0 {
		return 0o644
	}

	return mode
}

// SHA256SUMS gives the zip's checksum by its name, as sha256sum writes
// it, also as of a binary file.
func TestChecksum(t *testing.T) {
	t.Parallel()

	other := strings.Repeat("ab", sha256.Size)
	sums := []byte(other + "  a.zip\r\n" + sum + " *b.zip\n\n")

	got, err := checksum(sums, "b.zip")
	if err != nil || hex.EncodeToString(got[:]) != sum {
		t.Errorf("b.zip: %x %v", got, err)
	}

	got, err = checksum(sums, "a.zip")
	if err != nil || hex.EncodeToString(got[:]) != other {
		t.Errorf("a.zip: %x %v", got, err)
	}

	for name, tc := range map[string]struct {
		sums string
		want error
	}{
		"missing":     {sum + "  a.zip\n", errSums},
		"prefix only": {sum + "  b.zip.old\n", errSums},
		"short":       {sum[:10] + "  b.zip\n", ErrChecksum},
		"not hex":     {strings.Repeat("x", 64) + "  b.zip\n", ErrChecksum},
		"twice":       {sum + "  b.zip\n" + other + "  b.zip\n", ErrChecksum},
		"empty":       {"", errSums},
	} {
		_, err := checksum([]byte(tc.sums), "b.zip")
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}

	_, err = checksum([]byte(sum+"  b.zip\n"+sum+"  b.zip\n"), "b.zip")
	if err != nil {
		t.Errorf("the same sum twice: %v", err)
	}
}

// A zip is taken only with the checksum of SHA256SUMS, and GitHub's own,
// if it gives one.
func TestVerify(t *testing.T) {
	t.Parallel()

	data := []byte("the zip")
	got := sha256.Sum256(data)
	sums := []byte(fmt.Sprintf("%x  a.zip\n", got))

	for name, tc := range map[string]struct {
		data   string
		digest string
		want   error
	}{
		"good":             {"the zip", "", nil},
		"good with digest": {"the zip", fmt.Sprintf("sha256:%X", got), nil},
		"other digest":     {"the zip", "sha256:" + sum, ErrChecksum},
		"other kind":       {"the zip", "md5:abc", nil},
		"changed":          {"the zip!", "", ErrChecksum},
	} {
		err := verify([]byte(tc.data), sums, "a.zip", tc.digest)
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}
}

// The app's zip is extracted whole, with its folders.
func TestExtract(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	files := appFiles()
	files = append(files, zipFile{name: "docs/", mode: fs.ModeDir | 0o755})

	names, _, err := extract(makeZip(t, files...), dir)
	if err != nil {
		t.Fatal(err)
	}

	want := []string{"README.md", DLLName, ExeName, "docs/reference.md", "places.bin.gz"}
	if !slices.Equal(names, want) {
		t.Errorf("names %q, want %q", names, want)
	}

	for _, f := range appFiles() {
		b, err := os.ReadFile(zipPath(dir, f.name))
		if err != nil || string(b) != f.body {
			t.Errorf("%s: %q %v", f.name, b, err)
		}
	}
}

// A zip that isn't the app's, or holds what Windows refuses or mixes up,
// a link, a file of the update's own names, or more than it may, is
// refused, with nothing extracted, but for a bad exe, found as it is
// read.
func TestExtractRefused(t *testing.T) {
	t.Parallel()

	with := func(extra ...zipFile) []zipFile { return append(appFiles(), extra...) }

	many := appFiles()
	for i := range maxFiles {
		many = append(many, zipFile{name: fmt.Sprintf("f%d", i), body: "x"})
	}

	for name, files := range map[string][]zipFile{
		"no exe":         appFiles()[1:],
		"no dll":         slices.Delete(appFiles(), 1, 2),
		"exe in folder":  append(appFiles()[1:], zipFile{name: "x/" + ExeName, body: "MZ"}),
		"exe not an exe": append(appFiles()[1:], zipFile{name: ExeName, body: "#!/bin/sh"}),
		"traversal":      with(zipFile{name: "../evil.exe", body: "x"}),
		"absolute":       with(zipFile{name: "/evil.exe", body: "x"}),
		"backslash":      with(zipFile{name: `..\evil.exe`, body: "x"}),
		"drive":          with(zipFile{name: "C:/evil.exe", body: "x"}),
		"device":         with(zipFile{name: "docs/NUL.md", body: "x"}),
		"trailing dot":   with(zipFile{name: "docs./a.md", body: "x"}),
		"case clash":     with(zipFile{name: "readme.md", body: "x"}),
		"file as folder": with(zipFile{name: "README.md/x", body: "x"}),
		"old file":       with(zipFile{name: "SimConnect.dll.OLD", body: "x"}),
		"discarded file": with(zipFile{name: "SkyDemonConnect.exe.Discard", body: "x"}),
		"journal":        with(zipFile{name: JournalName, body: "{}"}),
		"staging":        with(zipFile{name: StagingName + "/x", body: "x"}),
		"kept":           with(zipFile{name: strings.ToLower(keptName) + "/SHA256SUMS", body: "x"}),
		"link":           with(zipFile{name: "link", body: "/etc/passwd", mode: fs.ModeSymlink | 0o777}),
		"too many":       many,
	} {
		dir := t.TempDir()

		_, _, err := extract(makeZip(t, files...), dir)
		if !errors.Is(err, ErrBadZip) {
			t.Errorf("%s: %v, want %v", name, err, ErrBadZip)
		}

		entries, _ := os.ReadDir(dir)
		if name != "exe not an exe" && len(entries) > 0 {
			t.Errorf("%s: extracted %v", name, entries)
		}
	}

	_, _, err := extract([]byte("not a zip"), t.TempDir())
	if !errors.Is(err, ErrBadZip) {
		t.Errorf("not a zip: %v", err)
	}
}

// An entry larger than it may be is refused by the size its header gives,
// before it is read, and one larger than its header says once read.
func TestExtractTooLarge(t *testing.T) {
	t.Parallel()

	raw := func(names []string, declared uint64, body string) []byte {
		var buf bytes.Buffer

		w := zip.NewWriter(&buf)

		for _, f := range appFiles() {
			out, err := w.Create(f.name)
			if err == nil {
				_, err = out.Write([]byte(f.body))
			}

			if err != nil {
				t.Fatal(err)
			}
		}

		for _, name := range names {
			h := &zip.FileHeader{
				Name: name, Method: zip.Store, UncompressedSize64: declared,
				CompressedSize64: uint64(len(body)), CRC32: 0,
			}

			out, err := w.CreateRaw(h)
			if err == nil {
				_, err = out.Write([]byte(body))
			}

			if err != nil {
				t.Fatal(err)
			}
		}

		err := w.Close()
		if err != nil {
			t.Fatal(err)
		}

		return buf.Bytes()
	}

	// Each of a file's size and all files' together is bounded: three
	// files of maxFile each are within the one, not the other.
	total := []string{"a", "b", "c"}

	if 3*maxFile <= maxExtracted || maxFile+1 > maxExtracted {
		t.Fatal("the bounds no longer test what they should")
	}

	for name, data := range map[string][]byte{
		"declared too large": raw([]string{"big"}, maxFile+1, "x"),
		"too large together": raw(total, maxFile, "x"),
		"larger than said":   raw([]string{"liar"}, 1, "more than one byte"),
	} {
		_, _, err := extract(data, t.TempDir())
		if !errors.Is(err, ErrBadZip) {
			t.Errorf("%s: %v, want %v", name, err, ErrBadZip)
		}
	}

	// Within both, as large as said: taken.
	_, _, err := extract(raw([]string{"fine"}, 1, "x"), t.TempDir())
	if err != nil {
		t.Errorf("within the bounds: %v", err)
	}
}

// The bounds of the entries, the size of each and of all, hold
// separately.
func TestCheckZipBounds(t *testing.T) {
	t.Parallel()

	files := appFiles()

	r, err := zip.NewReader(bytes.NewReader(makeZip(t, files...)), int64(len(makeZip(t, files...))))
	if err != nil {
		t.Fatal(err)
	}

	var largest, total uint64
	for _, f := range r.File {
		largest = max(largest, f.UncompressedSize64)
		total += f.UncompressedSize64
	}

	for name, tc := range map[string]struct {
		most bounds
		ok   bool
	}{
		"all fit":            {bounds{files: len(files), file: largest, total: total}, true},
		"too many files":     {bounds{files: len(files) - 1, file: largest, total: total}, false},
		"a file too large":   {bounds{files: len(files), file: largest - 1, total: total}, false},
		"too large together": {bounds{files: len(files), file: largest, total: total - 1}, false},
	} {
		_, err := checkZip(r.File, tc.most)
		if (err == nil) != tc.ok || (err != nil && !errors.Is(err, ErrBadZip)) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// The zip goes into StagingName, made anew; a folder that can't take it
// is ErrNotWritable, and a zip refused leaves nothing.
func TestStage(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	staging := filepath.Join(dir, StagingName)

	err := os.MkdirAll(filepath.Join(staging, "left"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	got, err := makeStaging(dir, false)
	if err != nil || got != staging {
		t.Fatalf("%s %v", got, err)
	}

	_, err = os.Stat(filepath.Join(staging, "left"))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("left from before: %v", err)
	}

	files, _, err := stage(makeZip(t, appFiles()...), staging)
	if err != nil || len(files) != len(appFiles()) {
		t.Fatalf("%q %v", files, err)
	}

	b, err := os.ReadFile(filepath.Join(staging, "docs", "reference.md"))
	if err != nil || string(b) != "new reference" {
		t.Errorf("extracted %q %v", b, err)
	}

	_, err = makeStaging(dir, false)
	if err == nil {
		_, _, err = stage(makeZip(t, appFiles()[1:]...), staging)
	}

	if !errors.Is(err, ErrBadZip) {
		t.Errorf("refused: %v", err)
	}

	_, err = os.Stat(staging)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("staging left: %v", err)
	}

	// Below a file, which can't hold a folder, as below one that is
	// read-only.
	file := filepath.Join(t.TempDir(), "file")
	write(t, filepath.Dir(file), map[string]string{"file": "x"})

	_, err = makeStaging(file, false)
	if !errors.Is(err, ErrNotWritable) {
		t.Errorf("below a file: %v, want %v", err, ErrNotWritable)
	}

	readOnly := t.TempDir()

	err = os.Chmod(readOnly, 0o500) //nolint:gosec // read-only, for the test
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(readOnly, 0o700) }) //nolint:gosec // its own again

	probe := filepath.Join(readOnly, "probe")
	if os.Mkdir(probe, 0o700) == nil {
		t.Skip("the folder is writable all the same, e.g. as root or on Windows")
	}

	_, err = makeStaging(readOnly, false)
	if !errors.Is(err, ErrNotWritable) {
		t.Errorf("read-only: %v, want %v", err, ErrNotWritable)
	}
}

// Made anew to keep the download there, the staging folder keeps it, as
// it was, and loses all else; without one, it is made.
func TestStageKeeps(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	staging := filepath.Join(dir, StagingName)

	got, err := makeStaging(dir, true)
	if err != nil || got != staging {
		t.Fatalf("none before: %s %v", got, err)
	}

	write(t, staging, map[string]string{
		ExeName: "left", "docs/a.md": "left", keptName + "/" + sumsName: "sums",
	})

	_, err = makeStaging(dir, true)
	if err != nil {
		t.Fatal(err)
	}

	entries, err := os.ReadDir(staging)
	if err != nil || len(entries) != 1 || entries[0].Name() != keptName {
		t.Errorf("left %v %v", entries, err)
	}

	b, err := os.ReadFile(filepath.Join(staging, keptName, sumsName))
	if err != nil || string(b) != "sums" {
		t.Errorf("kept %q %v", b, err)
	}
}

// A staging folder before that can't be removed, as of a file held, in a
// folder that is writable, is an error, but not ErrNotWritable, which
// would stop the checks; no probe is left.
func TestStageHeld(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	held := filepath.Join(dir, StagingName, "held")
	write(t, held, map[string]string{"file": "x"})

	// Its file can't be removed, as on Windows while a program holds it.
	err := os.Chmod(held, 0o500) //nolint:gosec // read-only, for the test
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(held, 0o700) }) //nolint:gosec // its own again

	if os.Remove(filepath.Join(held, "file")) == nil {
		t.Skip("the file can be removed all the same, e.g. as root or on Windows")
	}

	_, err = makeStaging(dir, false)
	if err == nil || errors.Is(err, ErrNotWritable) {
		t.Errorf("held: %v", err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("left %v %v", entries, err)
	}
}
