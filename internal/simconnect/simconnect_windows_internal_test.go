//go:build windows

package simconnect

import (
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
)

func TestDLLCandidates(t *testing.T) {
	t.Parallel()

	env := map[string]string{"MSFS2024_SDK": `D:\SDK 2024`, "MSFS_SDK": `relative\ignored`}
	c := dllCandidates(`C:\Tools\SkyDemonConnect`, func(k string) string { return env[k] })

	want := []string{
		`C:\Tools\SkyDemonConnect\SimConnect.dll`,
		`D:\SDK 2024\SimConnect SDK\lib\SimConnect.dll`,
	}
	if !slices.Equal(c, want) {
		t.Errorf("candidates %q, want %q", c, want)
	}

	// Without a usable exe folder or SDK variable, there is none: nothing
	// under C:\ that other users could have put there.
	if c := dllCandidates("", func(string) string { return "" }); len(c) != 0 {
		t.Errorf("candidates %q", c)
	}
}

func TestLoadDLLNotFound(t *testing.T) {
	t.Parallel()

	missing := filepath.Join(t.TempDir(), "SimConnect.dll")

	_, err := loadDLL([]string{missing}, nil)

	var setup *setupError
	if !errors.As(err, &setup) || !errors.Is(setup.user, errNotFound) ||
		!strings.Contains(err.Error(), "looked in "+missing) {
		t.Errorf("got %v, want errNotFound", err)
	}

	// Without a place to look, the log says so.
	_, err = loadDLL(nil, nil)
	if err == nil || !strings.HasSuffix(err.Error(), "; no candidate paths") {
		t.Errorf("no candidates: %v", err)
	}
}

// A 32-bit DLL is reported as not the 64-bit SimConnect.dll.
func TestLoadDLLWrongArchitecture(t *testing.T) {
	t.Parallel()

	dll32 := filepath.Join(os.Getenv("SystemRoot"), "SysWOW64", "kernel32.dll")

	_, err := loadLibrary(dll32)
	if errors.Is(err, syscall.ERROR_FILE_NOT_FOUND) ||
		errors.Is(err, syscall.ERROR_PATH_NOT_FOUND) {
		t.Skipf("no 32-bit kernel32.dll: %v", err)
	}

	if !errors.Is(err, syscall.Errno(errBadExeFormat)) {
		t.Fatalf("got %v, want error %d", err, errBadExeFormat)
	}

	_, err = loadDLL([]string{dll32}, nil)

	var setup *setupError
	if !errors.As(err, &setup) || !errors.Is(setup.user, errNot64Bit) {
		t.Errorf("got %v, want errNot64Bit", err)
	}
}

// The first DLL that exists is final: when it doesn't load, the next one
// is not tried, although it would load.
func TestLoadDLLFirstIsFinal(t *testing.T) {
	t.Parallel()

	broken := filepath.Join(t.TempDir(), "SimConnect.dll")

	err := os.WriteFile(broken, []byte("not a DLL"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	good := filepath.Join(os.Getenv("SystemRoot"), "System32", "version.dll")

	dll, err := loadDLL([]string{broken, good}, nil)
	if err == nil {
		_ = dll.Release()

		t.Fatal("loaded the second DLL")
	}

	if _, ok := errors.AsType[*setupError](err); !ok {
		t.Errorf("got %v, want a setup error", err)
	}
}

// A 64-bit DLL that isn't SimConnect lacks its functions.
func TestBindWrongDLL(t *testing.T) {
	t.Parallel()

	dll, err := loadLibrary(filepath.Join(os.Getenv("SystemRoot"), "System32", "version.dll"))
	if err != nil {
		t.Skipf("no version.dll: %v", err)
	}

	_, err = bind(dll)

	var setup *setupError
	if !errors.As(err, &setup) || !errors.Is(setup.user, errOldDLL) {
		t.Errorf("got %v, want errOldDLL", err)
	}
}

// The kernel32 functions are looked up lazily: a typo in a name would only
// show when it is first used. SimConnect's are bound when the DLL loads.
func TestProcsExist(t *testing.T) {
	t.Parallel()

	for _, p := range []*syscall.LazyProc{
		procLoadLibraryExW, procCreateEventW, procGetFinalPathNameByHandleW,
	} {
		err := p.Find()
		if err != nil {
			t.Errorf("%s: %v", p.Name, err)
		}
	}
}

// The real SimConnect.dll, which CI's weekly bundle job takes from the MSFS
// SDK and names in SKYDEMONCONNECT_SIMCONNECT_DLL: every function the app
// uses is bound, and without MSFS an open fails with the error the app
// takes for "MSFS isn't running". Skipped without the variable.
func TestRealDLL(t *testing.T) {
	t.Parallel()

	path := os.Getenv("SKYDEMONCONNECT_SIMCONNECT_DLL")
	if path == "" {
		t.Skip("SKYDEMONCONNECT_SIMCONNECT_DLL not set")
	}

	dll, err := loadDLL([]string{path}, nil)
	if err != nil {
		t.Fatal(err)
	}

	a, err := bind(dll)
	if err != nil {
		t.Fatal(err)
	}

	if a.procRequestAllFacilities == nil || a.procGetLastSentPacketID == nil {
		t.Errorf("optional functions missing: %+v", a)
	}

	c, err := a.open("SkyDemonConnect test")
	if err == nil {
		c.close()
		t.Fatal("open worked without MSFS")
	}

	// errNoSim (E_FAIL) is what the app takes for "MSFS isn't running".
	if !errors.Is(err, errNoSim) {
		t.Errorf("open without MSFS: %v, want %v", err, errNoSim)
	}
}

// Run as administrator, a DLL that other users may change, or in a
// folder they may, isn't loaded: one of this user's own folder is, as
// without the check.
func TestLoadDLLCheck(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	good := filepath.Join(os.Getenv("SystemRoot"), "System32", "version.dll")
	own := filepath.Join(dir, "SimConnect.dll")

	b, err := os.ReadFile(good)
	if err != nil {
		t.Skipf("no version.dll: %v", err)
	}

	err = os.WriteFile(own, b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if dllCheck(false) != nil {
		t.Error("checked unelevated")
	}

	dll, err := loadDLL([]string{own}, dllCheck(true))
	if err != nil {
		t.Fatalf("own folder: %v", err)
	}

	_ = dll.Release()

	_, err = loadDLL([]string{own}, func(string, heldDLL) error { return errOthersChange })

	var setup *setupError
	if !errors.As(err, &setup) || !errors.Is(setup.user, errUnsafeDLL) {
		t.Errorf("got %v, want errUnsafeDLL", err)
	}
}

// A DLL others may not change, in a folder they may, isn't loaded run as
// administrator either: the folder's check names who may.
func TestDLLCheckFolder(t *testing.T) {
	t.Parallel()

	token, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = token.Close() }()

	user, err := token.GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}

	sid, err := user.User.Sid.String()
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	path := filepath.Join(dir, "SimConnect.dll")

	err = os.WriteFile(path, []byte("x"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	for _, args := range [][]string{
		{dir, "/grant", "*S-1-5-11:(OI)(CI)M"},
		{path, "/inheritance:r", "/grant:r", "*" + sid + ":F", "*S-1-5-18:F"},
	} {
		//nolint:gosec // the test's own files
		out, err := exec.CommandContext(t.Context(), "icacls", args...).CombinedOutput()
		if err != nil {
			t.Skipf("icacls: %v: %s", err, out)
		}
	}

	held, err := holdDLL(path)
	if err != nil {
		t.Fatal(err)
	}

	defer held.release()

	err = dllCheck(true)(path, held)
	if !errors.Is(err, errOthersChange) || !strings.HasPrefix(err.Error(), dir+": ") ||
		!strings.Contains(err.Error(), "S-1-5-11 (") {
		t.Errorf("got %v", err)
	}
}

// While held, a DLL can't be changed, moved or deleted, nor its folder
// moved, so that the file checked is the one loaded; it can still be
// read, and once released, moved.
func TestHoldDLL(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "SkyDemonConnect")
	path := filepath.Join(dir, "SimConnect.dll")

	err := os.Mkdir(dir, 0o700)
	if err == nil {
		err = os.WriteFile(path, []byte("x"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	held, err := holdDLL(path)
	if err != nil {
		t.Fatal(err)
	}

	err = inFolder(held.file, held.dir)
	if err != nil {
		t.Errorf("not in its folder: %v", err)
	}

	b, err := os.ReadFile(path)
	if err != nil || string(b) != "x" {
		t.Errorf("read: %q %v", b, err)
	}

	for what, err := range map[string]error{
		"moved":          os.Rename(path, path+".old"),
		"written":        os.WriteFile(path, []byte("y"), 0o600),
		"deleted":        os.Remove(path),
		"folder moved":   os.Rename(dir, dir+".old"),
		"folder deleted": os.RemoveAll(dir),
	} {
		if err == nil {
			t.Errorf("%s while held", what)
		}
	}

	held.release()

	err = os.Rename(path, path+".old")
	if err != nil {
		t.Errorf("released, not moved: %v", err)
	}

	_, err = holdDLL(path)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("missing: %v", err)
	}
}
