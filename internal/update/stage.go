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
	// into, until SwapStaged moves its files in.
	StagingName = "SkyDemonConnect-update"
	// keptName is the folder in StagingName that keeps the download the
	// files there were extracted from, the zip and SHA256SUMS, for a
	// later start to take up once a check offers the same SHA256SUMS,
	// signed, see Updater.kept: the signature isn't kept, as that check
	// verifies it anew.
	keptName = "SkyDemonConnect-download"
	// triedName is the file in StagingName that Installer.Install writes
	// before the swap, which removes the folder once done: left, an
	// install was tried and failed or was cut short, see LaterCheck.
	triedName = "SkyDemonConnect-tried"
	// OldExt ends the name a file the update replaced keeps until the
	// new version runs, e.g. SkyDemonConnect.exe.old.
	OldExt = ".old"
	// maxFiles bounds a zip's entries, maxFile one's size, and
	// maxExtracted all of them: the zip holds some ten files, the
	// largest places.bin.gz, of a few MB.
	maxFiles     = 64
	maxFile      = 128 << 20
	maxExtracted = 256 << 20
	// dirMode is the permission of the folders extracted; their files
	// get fileio.Mode.
	dirMode = 0o755
	// triedMode is triedName's, a file of no content.
	triedMode = 0o600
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
// and hold none of them, and returns their names, with forward slashes,
// sorted, and the SHA-256 of each, by its name. A
// zip with names Windows refuses or would mix up, links, a file ending
// in OldExt, NewExt or DiscardExt, more files or bytes than the bounds,
// or without ExeName and DLLName at its top, is ErrBadZip, found before
// anything is extracted; an entry that turns out bad as it is read,
// e.g. an exe that isn't one, leaves what was extracted before it for
// the caller to remove.
func extract(data []byte, dir string) ([]string, map[string][sha256.Size]byte, error) {
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, nil, fmt.Errorf("%w: %w", ErrBadZip, err)
	}

	files, err := checkZip(r.File, zipBounds())
	if err != nil {
		return nil, nil, err
	}

	names := make([]string, 0, len(files))
	sums := make(map[string][sha256.Size]byte, len(files))

	for _, f := range files {
		sums[f.Name], err = extractFile(f, dir)
		if err != nil {
			return nil, nil, err
		}

		names = append(names, f.Name)
	}

	slices.Sort(names)

	return names, sums, nil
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
		strings.HasSuffix(strings.ToLower(name), NewExt) || updates(name):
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

// updates reports whether name, of a zip's entry, is the update's own:
// the journal, or in the staging folder, or in the folder that keeps the
// download there.
func updates(name string) bool {
	top, _, _ := strings.Cut(name, "/")

	return strings.EqualFold(name, JournalName) || strings.EqualFold(top, StagingName) ||
		strings.EqualFold(top, keptName)
}

// extractFile writes f, checked, into dir, no larger than the zip says:
// archive/zip checks its CRC-32 as its end is read. It returns the
// SHA-256 of what it wrote. Folders on the way that are links, e.g.
// junctions, are refused: what is written goes into dir.
func extractFile(f *zip.File, dir string) ([sha256.Size]byte, error) {
	var sum [sha256.Size]byte

	src, err := f.Open()
	if err != nil {
		return sum, fmt.Errorf("%w: %s: %w", ErrBadZip, f.Name, err)
	}

	defer func() { _ = src.Close() }()

	//nolint:gosec // its size is bounded by checkZip, and the read below
	b, err := fileio.ReadAtMost(src, int64(f.UncompressedSize64))
	if err != nil {
		return sum, fmt.Errorf("%w: %s: %w", ErrBadZip, f.Name, err)
	}

	if f.Name == ExeName && !bytes.HasPrefix(b, []byte("MZ")) {
		return sum, fmt.Errorf("%w: %s isn't a Windows program", ErrBadZip, f.Name)
	}

	p := zipPath(dir, f.Name)

	err = plainFolders(dir, filepath.Dir(p), os.Lstat)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(p), dirMode)
	}

	if err != nil {
		return sum, err
	}

	// Synced to the disk: the swap moves it in place of the app's own,
	// which a power cut mustn't leave empty.
	return sha256.Sum256(b), fileio.WriteNew(p, b)
}

// makeStaging makes StagingName in dir anew, empty, but with keep for
// the download kept there, keptName, and returns it; ErrNotWritable if
// dir can't take it, e.g. as it is read-only. It goes before the
// download, so that a folder that can't take the update isn't downloaded
// to. A staging folder before that can't be removed, e.g. as a virus
// scanner holds one of its files, in a folder that takes a new one all
// the same, is an error of its own, tried again later. One that is a
// link, e.g. a junction, is removed, the link only, and made anew.
func makeStaging(dir string, keep bool) (string, error) {
	staging := filepath.Join(dir, StagingName)

	err := fs.ErrNotExist
	if keep {
		err = emptyBut(staging, keptName)
	}

	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, fileio.ErrNotDir) {
		err = os.RemoveAll(staging)
		if err == nil {
			err = os.Mkdir(staging, dirMode)
		}
	}

	switch {
	case err == nil:
		return staging, nil
	case writable(dir):
		return "", fmt.Errorf("staging folder %s: %w", staging, err)
	}

	return "", fmt.Errorf("%w %s: %w", ErrNotWritable, dir, err)
}

// markTried writes triedName into staging, the folder of an update about
// to be swapped in; a failure only makes the next start check at once.
func markTried(staging string) {
	if staging == "" {
		return
	}

	_ = os.WriteFile(filepath.Join(staging, triedName), nil, triedMode)
}

// emptyBut removes all in the folder dir but name, with dir held, see
// fileio.HoldDir: a dir that is a link, e.g. a junction, is an error
// that is fileio.ErrNotDir, as nothing is removed where it leads.
func emptyBut(dir, name string) error {
	release, err := fileio.HoldDir(dir)
	if err != nil {
		return err
	}

	defer release()

	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}

	var errs []error

	for _, e := range entries {
		if e.Name() != name {
			errs = append(errs, os.RemoveAll(filepath.Join(dir, e.Name())))
		}
	}

	return errors.Join(errs...)
}

// writable reports whether dir takes a new folder: one is made, and
// removed again.
func writable(dir string) bool {
	probe, err := os.MkdirTemp(dir, StagingName+"-probe-*")
	if err != nil {
		return false
	}

	_ = os.Remove(probe)

	return true
}

// stage extracts data, the zip, checked, into staging, as makeStaging
// made it, empty but for the download kept, held meanwhile, see
// fileio.HoldDir, and returns its files and their SHA-256, see extract.
// On an error, staging is removed, the download too.
func stage(data []byte, staging string) ([]string, map[string][sha256.Size]byte, error) {
	release, err := fileio.HoldDir(staging)
	if err != nil {
		_ = os.RemoveAll(staging)

		return nil, nil, err
	}

	files, sums, err := extract(data, staging)

	release()

	if err != nil {
		_ = os.RemoveAll(staging)

		return nil, nil, err
	}

	return files, sums, nil
}

// ErrChanged is a file staged whose SHA-256 isn't the one it was
// extracted with any more, see Staged.Sums.
var ErrChanged = errors.New("changed since it was extracted")

// check reads the files of s again, from s.Dir, and returns ErrChanged
// for one that doesn't have the SHA-256 it was extracted with, see
// Sums, and an error for one that isn't a file there, or that a folder
// on the way, a link, would lead elsewhere.
func (s *Staged) check() error {
	for _, f := range s.Files {
		p := zipPath(s.Dir, f)

		err := plainFolders(s.Dir, filepath.Dir(p), os.Lstat)
		if err != nil {
			return err
		}

		info, err := os.Lstat(p)
		if err != nil {
			return err
		}

		if !replaceable(info) {
			return fmt.Errorf("%s: %w", p, fileio.ErrNotRegular)
		}

		b, err := fileio.ReadFileAtMost(p, maxFile)
		if err != nil {
			return err
		}

		want, ok := s.Sums[f]
		if got := sha256.Sum256(b); !ok || got != want {
			return fmt.Errorf("%s %w: SHA-256 %x, not %x", p, ErrChanged, got, want)
		}
	}

	return nil
}

// zipPath is name, of a zip's entry, as a path in dir.
func zipPath(dir, name string) string { return filepath.Join(dir, filepath.FromSlash(name)) }
