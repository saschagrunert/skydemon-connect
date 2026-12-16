package update

import (
	"context"
	"crypto/sha256"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// elsewhere is a folder outside the app's, with a file, which a link
// may lead to.
func elsewhere(t *testing.T) string {
	t.Helper()

	dir := t.TempDir()
	write(t, dir, map[string]string{"reference.md": "someone's", "x": "someone's"})

	return dir
}

// untouched fails t unless the files of elsewhere are as they were.
func untouched(t *testing.T, what, dir string) {
	t.Helper()

	got := contents(t, dir)
	if len(got) != 2 || got["reference.md"] != "someone's" || got["x"] != "someone's" {
		t.Errorf("%s: where the link leads: %v", what, got)
	}
}

// stagedOf is the update staged in staging, files, with their SHA-256 as
// they are.
func stagedOf(t *testing.T, staging string, files []string) *Staged {
	t.Helper()

	s := &Staged{Dir: staging, Files: files, Sums: map[string][sha256.Size]byte{}}

	for _, f := range files {
		s.Sums[f] = sha256.Sum256([]byte(testutil.ReadFile(t, staging, filepath.FromSlash(f))))
	}

	return s
}

// guard's renames, removes and folders made refuse a path through a
// folder below the app's that is a link, and leave where it leads alone;
// others go through.
func TestGuard(t *testing.T) {
	t.Parallel()

	dir, other := t.TempDir(), elsewhere(t)
	linkFolder(t, other, filepath.Join(dir, "docs"))
	write(t, dir, map[string]string{"plain/x": "mine"})

	fops := guard(dir, osOps())

	for what, err := range map[string]error{
		"rename from": fops.rename(filepath.Join(dir, "docs", "x"), filepath.Join(dir, "y")),
		"rename to":   fops.rename(filepath.Join(dir, "plain", "x"), filepath.Join(dir, "docs", "y")),
		"remove":      fops.remove(filepath.Join(dir, "docs", "x")),
		"mkdirAll":    fops.mkdirAll(filepath.Join(dir, "docs", "sub"), 0o700),
	} {
		if !errors.Is(err, errLinkedFolder) {
			t.Errorf("%s: %v", what, err)
		}
	}

	untouched(t, "guard", other)

	err := fops.mkdirAll(filepath.Join(dir, "plain", "sub"), 0o700)
	if err == nil {
		err = fops.rename(filepath.Join(dir, "plain", "x"), filepath.Join(dir, "plain", "sub", "x"))
	}

	if err == nil {
		err = fops.remove(filepath.Join(dir, "plain", "sub", "x"))
	}

	if err != nil {
		t.Errorf("plain folders: %v", err)
	}
}

// A swap moves nothing through a folder of the app's that is a link,
// e.g. a junction swapped in for docs: it fails before anything moved.
func TestSwapRefusesLinkedFolder(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	other := elsewhere(t)
	linkFolder(t, other, filepath.Join(dir, "docs"))

	err := swapUnchecked(dir, staging, files, &Journal{From: "v1.0.0", To: "v1.1.0"})
	if !errors.Is(err, errLinkedFolder) {
		t.Errorf("swap: %v", err)
	}

	untouched(t, "swap", other)

	if testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Error("the exe was swapped")
	}
}

// The journal's files are put back, cleaned up and their discarded
// copies deleted only where no folder on the way is a link: what is
// there is left alone.
func TestRecoverRefusesLinkedFolder(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0", Installer: Owner{PID: 1, Started: 1}}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	// docs, which the update added, swapped for a link.
	other := elsewhere(t)
	write(t, other, map[string]string{"reference.md" + DiscardExt: "someone's discarded"})

	err = os.RemoveAll(filepath.Join(dir, "docs"))
	if err != nil {
		t.Fatal(err)
	}

	linkFolder(t, other, filepath.Join(dir, "docs"))

	err = restoreGuarded(dir, j)
	if !errors.Is(err, errLinkedFolder) {
		t.Errorf("restore: %v", err)
	}

	err = removeDiscarded(dir, j, guard(dir, osOps()))
	if err != nil {
		t.Errorf("discarded: %v", err)
	}

	if got := testutil.ReadFile(t, other, "reference.md"+DiscardExt); got != "someone's discarded" {
		t.Errorf("discarded where the link leads: %q", got)
	}

	if testutil.ReadFile(t, dir, ExeName) != "old exe" {
		t.Error("the old exe isn't back")
	}

	err = os.Remove(filepath.Join(other, "reference.md"+DiscardExt))
	if err != nil {
		t.Fatal(err)
	}

	untouched(t, "restore", other)
}

// A staging folder that is a link, e.g. a junction, is removed, the
// link only, at the start, and as it is made anew; nothing is staged
// where it leads.
func TestStagingLinked(t *testing.T) {
	t.Parallel()

	for _, keep := range []bool{false, true} {
		dir := t.TempDir()
		other := elsewhere(t)
		staging := filepath.Join(dir, StagingName)
		linkFolder(t, other, staging)

		// As if a download were kept there, which tidy keeps, and empties
		// the rest of the folder.
		err := os.Mkdir(filepath.Join(other, keptName), 0o700)
		if err != nil {
			t.Fatal(err)
		}

		u, _ := newTest(t, "v1.0.0", &fakeSource{}, &channelOf{ch: Releases})
		u.cfg.Dir = dir
		u.tidy()

		untouched(t, "tidy", other)

		_, err = os.Lstat(staging)
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("tidy: the link left: %v", err)
		}

		linkFolder(t, other, staging)

		got, err := makeStaging(dir, keep)
		if err != nil || got != staging {
			t.Fatalf("keep %v: %q, %v", keep, got, err)
		}

		untouched(t, "made anew", other)

		info, err := os.Lstat(staging)
		if err != nil || !info.IsDir() {
			t.Errorf("keep %v: staging %v, %v", keep, info, err)
		}

		// A folder in it swapped for a link: nothing is extracted there.
		linkFolder(t, other, filepath.Join(staging, "docs"))

		_, _, err = stage(makeZip(t, appFiles()...), staging)
		if !errors.Is(err, errLinkedFolder) {
			t.Errorf("keep %v: extracted: %v", keep, err)
		}

		untouched(t, "extracted", other)

		// Itself swapped for a link once made: nothing is written there.
		err = os.RemoveAll(staging)
		if err != nil {
			t.Fatal(err)
		}

		linkFolder(t, other, staging)

		err = writeKept(staging, "x.zip", []byte("PK"), []byte("sums"))
		if !errors.Is(err, fileio.ErrNotDir) {
			t.Errorf("keep %v: kept: %v", keep, err)
		}

		_, _, err = stage(makeZip(t, appFiles()...), staging)
		if !errors.Is(err, fileio.ErrNotDir) {
			t.Errorf("keep %v: staged: %v", keep, err)
		}

		untouched(t, "staged", other)
	}
}

// A staged file changed since it was extracted, or one not extracted,
// e.g. swapped in, stops the swap before anything moved; one unchanged
// is swapped in.
func TestSwapStagedChanged(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		change func(t *testing.T, s *Staged)
		want   error
	}{
		{"unchanged", func(*testing.T, *Staged) {}, nil},
		{"changed", func(t *testing.T, s *Staged) {
			t.Helper()
			write(t, s.Dir, map[string]string{DLLName: "another dll"})
		}, ErrChanged},
		{"not extracted", func(_ *testing.T, s *Staged) { delete(s.Sums, "docs/reference.md") }, ErrChanged},
		{"gone", func(t *testing.T, s *Staged) {
			t.Helper()

			err := os.Remove(zipPath(s.Dir, "README.md"))
			if err != nil {
				t.Fatal(err)
			}
		}, fs.ErrNotExist},
		{"a folder", func(t *testing.T, s *Staged) {
			t.Helper()

			err := os.Remove(zipPath(s.Dir, "README.md"))
			if err == nil {
				err = os.Mkdir(zipPath(s.Dir, "README.md"), 0o700)
			}

			if err != nil {
				t.Fatal(err)
			}
		}, fileio.ErrNotRegular},
		{"a folder on the way a link", func(t *testing.T, s *Staged) {
			t.Helper()

			moved := filepath.Join(t.TempDir(), "docs")

			err := os.Rename(filepath.Join(s.Dir, "docs"), moved)
			if err != nil {
				t.Fatal(err)
			}

			linkFolder(t, moved, filepath.Join(s.Dir, "docs"))
		}, errLinkedFolder},
	} {
		dir, staging, files := installed(t)
		s := stagedOf(t, staging, files)
		tc.change(t, s)

		err := SwapStaged(dir, s, &Journal{From: "v1.0.0", To: "v1.1.0"})

		switch {
		case tc.want == nil && err != nil, tc.want != nil && !errors.Is(err, tc.want):
			t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
		case tc.want == nil:
			if testutil.ReadFile(t, dir, ExeName) != "new exe" {
				t.Errorf("%s: not swapped", tc.name)
			}

			continue
		}

		// Noted as a swap whose files couldn't be moved, tried again later.
		j, err := ReadJournal(dir)
		if err != nil || j.State != Failed || !j.Retry || j.Tries != 1 || j.At.IsZero() ||
			len(j.Files) != len(files) || testutil.ReadFile(t, dir, ExeName) != "old exe" {
			t.Errorf("%s: journal %+v %v", tc.name, j, err)
		}
	}
}

// Two swaps in a row that stop before they begin, e.g. as a virus
// scanner takes the exe extracted each time, wait as swaps that failed
// do, see Journal.Skip: no third install within the hour, which a start
// a minute after the one before would try, see LaterCheck.
func TestSwapStagedChangedWaits(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)

	for try := 1; try <= 2; try++ {
		write(t, staging, map[string]string{ExeName: "new exe"})
		s := stagedOf(t, staging, files)
		write(t, staging, map[string]string{ExeName: "quarantined"})

		err := SwapStaged(dir, s, &Journal{From: "v1.0.0", To: "v1.1.0"})

		j, readErr := ReadJournal(dir)
		if !errors.Is(err, ErrChanged) || readErr != nil || j.State != Failed || !j.Retry ||
			j.Tries != try {
			t.Fatalf("try %d: %v, journal %+v %v", try, err, j, readErr)
		}
	}

	j, err := ReadJournal(dir)
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		after time.Duration
		want  string
	}{
		{time.Minute, "v1.1.0"},
		{time.Hour, "v1.1.0"},
		{2 * time.Hour, ""},
	} {
		if got, _ := j.Skip(j.At.Add(tc.after)); got != tc.want {
			t.Errorf("after %v: skips %q, want %q", tc.after, got, tc.want)
		}
	}

	// The check of the start after it doesn't download it again.
	src := &fakeSource{}
	src.publish(t, Releases, "v1.1.0", appFiles()...)

	l, out := testutil.Logger()
	u := New(&Config{
		Source: src, Log: l, Channel: func() (Channel, bool) { return Releases, true },
		Skip: func() (string, string) {
			now, err := ReadJournal(dir)
			if err != nil {
				return "", ""
			}

			return now.Skip(time.Now())
		},
		Version: "v1.0.0", Dir: dir, Keys: testKeys(),
	})

	var failures int

	u.check(t.Context(), false, &failures)

	if u.Staged() != nil || !strings.Contains(out.String(), "waiting for a newer one") {
		t.Errorf("staged %+v\n%s", u.Staged(), out)
	}
}

// A swap that stops before it begins replaces a Confirmed journal, whose
// old files no start would delete after: it deletes them first, and
// notes the stop all the same where it can't, so that it waits, see
// Journal.Skip, as also one that stops on such a file does.
func TestSwapStagedChangedAfterConfirmed(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name          string
		held, changed bool
		want          error
	}{
		{"changed", false, true, ErrChanged},
		{"changed, an old file held", true, true, ErrChanged},
		{"an old file held", true, false, nil},
	} {
		dir, staging, files := installed(t)

		gone := map[string]string{"gone.txt" + OldExt: "gone"}
		if tc.held {
			// A folder that isn't empty can't be removed, as a file a
			// virus scanner holds can't.
			gone = map[string]string{"gone.txt" + OldExt + "/held": "held"}
		}

		write(t, dir, gone)
		write(t, dir, map[string]string{ExeName + OldExt: "older exe"})

		err := WriteJournal(dir, &Journal{
			From: "v0.9.0", To: "v1.0.0", State: Confirmed,
			Replaced: []string{ExeName}, Removed: []string{"gone.txt"},
		})
		if err != nil {
			t.Fatal(err)
		}

		s := stagedOf(t, staging, files)
		if tc.changed {
			write(t, staging, map[string]string{ExeName: "quarantined"})
		}

		err = SwapStaged(dir, s, &Journal{From: "v1.0.0", To: "v1.1.0"})
		if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}

		j, err := ReadJournal(dir)
		if err != nil || j.State != Failed || !j.Retry || j.Tries != 1 ||
			testutil.ReadFile(t, dir, ExeName) != "old exe" {
			t.Errorf("%s: journal %+v %v", tc.name, j, err)
		}

		_, err = os.Stat(zipPath(dir, ExeName+OldExt))
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s: the old exe is left: %v", tc.name, err)
		}
	}
}

// A swap holds its staging folder: one that is a link, e.g. a junction
// swapped in, swaps nothing, from where it leads either.
func TestSwapStagingLinked(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	other := t.TempDir()

	err := os.Rename(staging, filepath.Join(other, "staged"))
	if err != nil {
		t.Fatal(err)
	}

	linkFolder(t, filepath.Join(other, "staged"), staging)

	err = swapUnchecked(dir, staging, files, &Journal{From: "v1.0.0", To: "v1.1.0"})
	if !errors.Is(err, fileio.ErrNotDir) {
		t.Errorf("swap: %v", err)
	}

	if testutil.ReadFile(t, dir, ExeName) != "old exe" ||
		testutil.ReadFile(t, other, filepath.Join("staged", ExeName)) != "new exe" {
		t.Error("swapped from where the link leads")
	}
}

// Recover, of an update cut short, puts nothing back through a folder of
// the app's that is a link, nor deletes anything there.
func TestRecoverGuarded(t *testing.T) {
	t.Parallel()

	dir, staging, files := installed(t)
	j := &Journal{From: "v1.0.0", To: "v1.1.0", Installer: Owner{PID: 1, Started: 1}}

	err := swapUnchecked(dir, staging, files, j)
	if err != nil {
		t.Fatal(err)
	}

	// docs, which the update added, swapped for a link.
	other := elsewhere(t)

	err = os.RemoveAll(filepath.Join(dir, "docs"))
	if err != nil {
		t.Fatal(err)
	}

	linkFolder(t, other, filepath.Join(dir, "docs"))

	_, _, err = Recover(dir, "v1.0.0", func(Owner) bool { return false })
	if !errors.Is(err, errLinkedFolder) {
		t.Errorf("recover: %v", err)
	}

	untouched(t, "recover", other)
}

// Tidy deletes no old file through a folder of the app's that is a link.
func TestTidyGuarded(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	other := elsewhere(t)
	write(t, other, map[string]string{"reference.md" + OldExt: "someone's old"})
	linkFolder(t, other, filepath.Join(dir, "docs"))

	j := &Journal{
		From: "v1.0.0", To: "v1.1.0", State: Confirmed, Replaced: []string{"docs/reference.md"},
	}

	err := WriteJournal(dir, j)
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	_ = Tidy(ctx, dir, j)

	if got := testutil.ReadFile(t, other, "reference.md"+OldExt); got != "someone's old" {
		t.Errorf("deleted where the link leads: %q", got)
	}
}
