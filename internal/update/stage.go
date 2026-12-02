package update

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/zipname"
)

const (
	// ExeName is the app's exe, at the zip's top: a zip without it, or
	// without DLLName, isn't the app's.
	ExeName = "SkyDemonConnect.exe"
	// DLLName is SimConnect.dll, beside the exe.
	DLLName = "SimConnect.dll"
	// StagingName is the folder next to the exe that a zip is extracted
	// into, until Swap moves its files in.
	StagingName = "SkyDemonConnect-update"
	// OldExt ends the name a file the update replaced keeps until the
	// new version runs, e.g. SkyDemonConnect.exe.old.
	OldExt = ".old"
	// maxFiles bounds a zip's entries, maxFile one's size, and
	// maxExtracted all of them: the zip holds some ten files, the
	// largest places.bin.gz, of a few MB.
	maxFiles     = 64
	maxFile      = 128 << 20
	maxExtracted = 256 << 20
	// fileMode is the permission of the files extracted, dirMode of their
	// folders.
	fileMode = 0o644
	dirMode  = 0o755
)

var (
	// ErrChecksum is a download whose SHA-256 isn't the one its release
	// gives.
	ErrChecksum = errors.New("SHA-256 doesn't match")
	// ErrBadZip is a zip that isn't one of the app, or holds what the
	// update doesn't extract.
	ErrBadZip = errors.New("not SkyDemonConnect's zip")
	// ErrNotWritable is the exe's folder, which the update can't write
	// to, e.g. below C:\Program Files.
	ErrNotWritable = errors.New("can't write to SkyDemonConnect's folder")
	errSums        = errors.New("SHA256SUMS has no line for")
)

// checksum is the SHA-256 that SHA256SUMS, sums, as sha256sum writes it,
// gives for the file name: a line "<64 hex digits>  <name>", or with "*"
// before the name, as of a binary file. A name given twice, with two
// sums, is an error.
func checksum(sums []byte, name string) ([sha256.Size]byte, error) {
	var (
		out   [sha256.Size]byte
		found bool
	)

	for line := range strings.SplitSeq(string(sums), "\n") {
		sum, file, ok := strings.Cut(strings.TrimRight(line, "\r"), " ")
		file = strings.TrimPrefix(strings.TrimPrefix(file, " "), "*")

		if !ok || file != name {
			continue
		}

		b, err := hex.DecodeString(sum)
		if err != nil || len(b) != sha256.Size || (found && !bytes.Equal(b, out[:])) {
			return out, fmt.Errorf("%w: bad line for %s", ErrChecksum, name)
		}

		copy(out[:], b)

		found = true
	}

	if !found {
		return out, fmt.Errorf("%w %s", errSums, name)
	}

	return out, nil
}

// verify checks data, the zip, against its SHA-256 in sums, and GitHub's
// own digest of it, "sha256:<hex>", unless "".
func verify(data, sums []byte, name, digest string) error {
	want, err := checksum(sums, name)
	if err != nil {
		return err
	}

	got := sha256.Sum256(data)
	if got != want {
		return fmt.Errorf("%s: %w SHA256SUMS: %x, not %x", name, ErrChecksum, got, want)
	}

	if hexSum, ok := strings.CutPrefix(digest, "sha256:"); ok &&
		!strings.EqualFold(hexSum, hex.EncodeToString(got[:])) {
		return fmt.Errorf("%s: %w GitHub's digest %s", name, ErrChecksum, digest)
	}

	return nil
}

// extract writes the files of data, a zip, into dir, which must be there
// and empty, and returns their names, with forward slashes, sorted. A
// zip with names Windows refuses or would mix up, links, a file ending
// in OldExt, NewExt or DiscardExt, more files or bytes than the bounds,
// or without ExeName and DLLName at its top, is ErrBadZip, found before
// anything is extracted; an entry that turns out bad as it is read,
// e.g. an exe that isn't one, leaves what was extracted before it for
// the caller to remove.
func extract(data []byte, dir string) ([]string, error) {
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrBadZip, err)
	}

	files, err := checkZip(r.File, zipBounds())
	if err != nil {
		return nil, err
	}

	names := make([]string, 0, len(files))

	for _, f := range files {
		err = extractFile(f, dir)
		if err != nil {
			return nil, err
		}

		names = append(names, f.Name)
	}

	slices.Sort(names)

	return names, nil
}

// bounds are what a zip may hold: entries, and bytes of a file and of
// all.
type bounds struct {
	files       int
	file, total uint64
}

// zipBounds are the bounds of the app's zip.
func zipBounds() bounds { return bounds{files: maxFiles, file: maxFile, total: maxExtracted} }

// checkZip checks the entries of a zip, see extract, within most, and
// returns its files, without its folders.
func checkZip(entries []*zip.File, most bounds) ([]*zip.File, error) {
	if len(entries) > most.files {
		return nil, fmt.Errorf("%w: %d entries", ErrBadZip, len(entries))
	}

	var (
		files []*zip.File
		total uint64
	)

	taken := zipname.NewTaken()

	for _, f := range entries {
		isFile, err := checkEntry(f, taken)
		if err != nil {
			return nil, err
		}

		if !isFile {
			continue
		}

		total += f.UncompressedSize64

		switch {
		case f.UncompressedSize64 > most.file:
			return nil, fmt.Errorf("%w: %s too large", ErrBadZip, f.Name)
		case total > most.total:
			return nil, fmt.Errorf("%w: too large together", ErrBadZip)
		}

		files = append(files, f)
	}

	for _, want := range []string{ExeName, DLLName} {
		if !slices.ContainsFunc(files, func(f *zip.File) bool { return f.Name == want }) {
			return nil, fmt.Errorf("%w: no %s", ErrBadZip, want)
		}
	}

	return files, nil
}

// checkEntry checks the zip's entry f, of the names taken so far, and
// reports whether it is a file, not a folder.
func checkEntry(f *zip.File, taken *zipname.Taken) (bool, error) {
	name := strings.TrimSuffix(f.Name, "/")

	switch {
	case !zipname.Valid(name) || strings.HasSuffix(strings.ToLower(name), OldExt) ||
		strings.HasSuffix(strings.ToLower(name), DiscardExt) ||
		strings.HasSuffix(strings.ToLower(name), NewExt) ||
		strings.EqualFold(strings.Split(name, "/")[0], StagingName) ||
		strings.EqualFold(name, JournalName):
		return false, fmt.Errorf("%w: entry %q", ErrBadZip, f.Name)
	case f.FileInfo().IsDir():
		return false, nil
	case !f.Mode().IsRegular():
		return false, fmt.Errorf("%w: %s isn't a file", ErrBadZip, f.Name)
	case !taken.Add(name):
		return false, fmt.Errorf("%w: %s twice, also in another case", ErrBadZip, f.Name)
	}

	return true, nil
}

// extractFile writes f, checked, into dir, no larger than the zip says:
// archive/zip checks its CRC-32 as its end is read.
func extractFile(f *zip.File, dir string) error {
	src, err := f.Open()
	if err != nil {
		return fmt.Errorf("%w: %s: %w", ErrBadZip, f.Name, err)
	}

	defer func() { _ = src.Close() }()

	//nolint:gosec // its size is bounded by checkZip, and the read below
	b, err := fileio.ReadAtMost(src, int64(f.UncompressedSize64))
	if err != nil {
		return fmt.Errorf("%w: %s: %w", ErrBadZip, f.Name, err)
	}

	if f.Name == ExeName && !bytes.HasPrefix(b, []byte("MZ")) {
		return fmt.Errorf("%w: %s isn't a Windows program", ErrBadZip, f.Name)
	}

	p := filepath.Join(dir, filepath.FromSlash(f.Name))

	err = os.MkdirAll(filepath.Dir(p), dirMode)
	if err != nil {
		return err
	}

	return writeSynced(p, b)
}

// writeSynced writes b to the new file p, synced to the disk: the swap
// moves it in place of the app's own, which a power cut mustn't leave
// empty.
func writeSynced(p string, b []byte) error {
	f, err := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, fileMode)
	if err != nil {
		return err
	}

	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}

	return errors.Join(err, f.Close())
}

// makeStaging makes StagingName in dir anew, empty, and returns it;
// ErrNotWritable if dir can't take it, e.g. as it is read-only. It goes
// before the download, so that a folder that can't take the update isn't
// downloaded to.
func makeStaging(dir string) (string, error) {
	staging := filepath.Join(dir, StagingName)

	err := os.RemoveAll(staging)
	if err == nil {
		err = os.Mkdir(staging, dirMode)
	}

	if err != nil {
		return "", fmt.Errorf("%w %s: %w", ErrNotWritable, dir, err)
	}

	return staging, nil
}

// stage extracts data, the zip, checked, into staging, as makeStaging
// made it, and returns its files. On an error, staging is removed.
func stage(data []byte, staging string) ([]string, error) {
	files, err := extract(data, staging)
	if err != nil {
		_ = os.RemoveAll(staging)

		return nil, err
	}

	return files, nil
}

// zipPath is name, of a zip's entry, as a path in dir.
func zipPath(dir, name string) string { return filepath.Join(dir, filepath.FromSlash(name)) }
