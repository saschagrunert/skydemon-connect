//go:build windows

package exexml

import (
	"errors"
	"io/fs"
	"os"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A read-only exe.xml, also a blank one, is reported as such before
// anything is written, also no backup, and isn't settable. Writing it would
// be retried as busy and end in access denied instead.
func TestSetReadOnly(t *testing.T) {
	t.Parallel()

	for name, content := range map[string]string{
		"with entries": sample, "empty": "", "blank": " \r\n",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, store, _ := setup(t)

			err := os.WriteFile(store, []byte(content), 0o600)
			if err != nil {
				t.Fatal(err)
			}

			err = os.Chmod(store, 0o400) // sets FILE_ATTRIBUTE_READONLY
			if err != nil {
				t.Fatal(err)
			}

			t.Cleanup(func() { _ = os.Chmod(store, 0o600) })

			_, err = (Installs{store}).Set(true, `C:\x.exe`)
			if !errors.Is(err, errReadOnly) {
				t.Errorf("%v, want %v", err, errReadOnly)
			}

			if got := testutil.ReadFile(t, store); got != content {
				t.Error("the read-only file was changed")
			}

			for _, ext := range []string{backupExt, prevExt} {
				_, err = os.Stat(store + ext)
				if !errors.Is(err, fs.ErrNotExist) {
					t.Errorf("%s: %v, want none", ext, err)
				}
			}

			if _, _, ok := settable(store, exe{path: `C:\x.exe`, short: ""}); ok {
				t.Error("settable")
			}
		})
	}
}

// A read-only exe.xml without our entry is left out of State, as Set
// can't add to it: the other file's entry reads as Ours, and can be
// removed.
func TestStateLeavesOutReadOnly(t *testing.T) {
	t.Parallel()

	installs, store, steam := setup(t)
	exe := `C:\x.exe`

	err := os.WriteFile(steam, []byte(sample), 0o400) // FILE_ATTRIBUTE_READONLY
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(steam, 0o600) })

	_, err = (Installs{store}).Set(true, exe)
	if err != nil {
		t.Fatal(err)
	}

	if got := installs.State(exe); got != Ours {
		t.Errorf("with a read-only file: %v, want Ours", got)
	}
}
