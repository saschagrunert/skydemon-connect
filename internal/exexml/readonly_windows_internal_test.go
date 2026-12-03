//go:build windows

package exexml

import (
	"errors"
	"os"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A read-only exe.xml is reported as such at once, not retried as busy,
// also a blank one, and isn't settable.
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

			start := time.Now()

			_, err = (Installs{store}).Set(true, `C:\x.exe`, nil)
			if !errors.Is(err, errReadOnly) || time.Since(start) >= 100*time.Millisecond {
				t.Errorf("after %v: %v", time.Since(start), err)
			}

			if got := testutil.ReadFile(t, store); got != content {
				t.Error("the read-only file was changed")
			}

			if _, _, ok := settable(store, exe{path: `C:\x.exe`, short: ""}, ""); ok {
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

	_, err = (Installs{store}).Set(true, exe, nil)
	if err != nil {
		t.Fatal(err)
	}

	if got := installs.State(exe, nil); got != Ours {
		t.Errorf("with a read-only file: %v, want Ours", got)
	}
}
