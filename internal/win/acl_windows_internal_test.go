//go:build windows

package win

import (
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"unsafe"
)

// othersWhoCanChange is OthersWhoCanChangeOpen of the file or folder at
// path, which needs no handle to it.
func othersWhoCanChange(path string) ([]string, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, fmt.Errorf("access list of %s: %w", path, err)
	}

	others, err := othersWho(func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr {
		r, _, _ := procGetNamedSecurityInfoW.Call(uintptr(unsafe.Pointer(p)), seFileObject,
			ownerSecurityInformation|daclSecurityInformation, uintptr(unsafe.Pointer(owner)), 0,
			uintptr(unsafe.Pointer(dacl)), 0, uintptr(unsafe.Pointer(descriptor)))

		return r
	})
	if err != nil {
		return nil, fmt.Errorf("access list of %s: %w", path, err)
	}

	return others, nil
}

// ace is an ACCESS_ALLOWED_ACE of the type, flags and mask, for the SID
// S-1-authority-sub.
func ace(typ, flags byte, mask uint32, authority byte, sub uint32) []byte {
	b := []byte{typ, flags, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, authority, 0, 0, 0, 0}
	binary.LittleEndian.PutUint16(b[2:], uint16(len(b)))
	binary.LittleEndian.PutUint32(b[4:], mask)
	binary.LittleEndian.PutUint32(b[16:], sub)

	return b
}

// acl is an ACL of aces.
func acl(aces ...[]byte) []byte {
	b := []byte{2, 0, 0, 0, 0, 0, 0, 0}
	for _, a := range aces {
		b = append(b, a...)
	}

	binary.LittleEndian.PutUint16(b[2:], uint16(len(b)))
	binary.LittleEndian.PutUint16(b[4:], uint16(len(aces)))

	return b
}

// Of an access list, those allowed to change count: not those who may
// only read, nor what a folder hands down only, nor denials.
func TestACLChangers(t *testing.T) {
	t.Parallel()

	const (
		modify  = 0x1301BF
		read    = 0x1200A9
		appends = 0x4
	)

	got, err := aclChangers(acl(
		ace(aceAllowed, 0, read, 5, 11),               // Authenticated Users: read
		ace(aceAllowed, inheritOnlyACE, modify, 1, 0), // for what is made in it
		ace(1, 0, modify, 1, 0),                       // a denial
		ace(aceAllowed, 0x10, appends, 5, 11),         // inherited: append
		ace(aceAllowedCallback, 0, modify, 5, 18),     // SYSTEM
		ace(aceAllowedObject, 0, read, 5, 11),         // anything
		ace(aceAllowedCallbackObject, 0, read, 5, 11), // so too
	))

	want := []string{"S-1-5-11", "S-1-5-18", "object ACE", "object ACE"}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("%q, %v, want %q", got, err, want)
	}

	for name, bad := range map[string][]byte{
		"no header":  {2, 0},
		"one short":  acl(ace(aceAllowed, 0, modify, 1, 0))[:20],
		"ACE size 0": append(acl(), 0, 0, 0, 0),
	} {
		if name == "ACE size 0" {
			binary.LittleEndian.PutUint16(bad[4:], 1)
		}

		_, err := aclChangers(bad)
		if !errors.Is(err, errBadDACL) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// A file of this user's own folder is changed by none but those trusted;
// once Everyone may change it, others can, named so; so too as it is
// open.
func TestOthersWhoCanChange(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "SimConnect.dll")

	err := os.WriteFile(path, []byte("x"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	who := map[string]func() ([]string, error){
		"path": func() ([]string, error) { return othersWhoCanChange(path) },
		"open": func() ([]string, error) { return OthersWhoCanChangeOpen(syscall.Handle(f.Fd())) },
	}

	for how, get := range who {
		others, err := get()
		if err != nil || len(others) != 0 {
			t.Errorf("own file, by %s: %q, %v", how, others, err)
		}
	}

	//nolint:gosec // the test's own file
	out, err := exec.CommandContext(t.Context(), "icacls", path, "/grant", "*S-1-1-0:(M)").
		CombinedOutput()
	if err != nil {
		t.Skipf("icacls: %v: %s", err, out)
	}

	for how, get := range who {
		others, err := get()
		if err != nil || len(others) != 1 || !strings.HasPrefix(others[0], "S-1-1-0 (") {
			t.Errorf("Everyone may change it, by %s: %q, %v", how, others, err)
		}
	}

	_, err = othersWhoCanChange(filepath.Join(path, "missing"))
	if err == nil {
		t.Error("no error for a file that isn't there")
	}
}

// A SID Windows knows has its name, in the PC's language; one it doesn't
// stays as it is.
func TestSIDName(t *testing.T) {
	t.Parallel()

	if got := sidName("S-1-5-11"); !strings.HasPrefix(got, "S-1-5-11 (") ||
		!strings.HasSuffix(got, ")") {
		t.Errorf("Authenticated Users: %q", got)
	}

	for _, sid := range []string{"S-1-5-21-1-2-3-999999", "object ACE"} {
		if got := sidName(sid); got != sid {
			t.Errorf("%s: %q", sid, got)
		}
	}
}

// icacls runs icacls with args, and skips the test without it.
func icacls(t *testing.T, args ...string) {
	t.Helper()

	//nolint:gosec // the test's own files
	out, err := exec.CommandContext(t.Context(), "icacls", args...).CombinedOutput()
	if err != nil {
		t.Skipf("icacls %q: %v: %s", args, err, out)
	}
}

// mustICACLS runs icacls with args, a line of the docs, which must work
// where icacls runs at all.
func mustICACLS(t *testing.T, args ...string) {
	t.Helper()

	//nolint:gosec // the test's own files
	out, err := exec.CommandContext(t.Context(), "icacls", args...).CombinedOutput()
	if err != nil {
		t.Fatalf("icacls %q: %v: %s", args, err, out)
	}
}

// A folder that inherits "Authenticated Users: Modify", as one directly
// under a drive does, holds a file others may change; the docs' icacls
// lines, see docs/reference.md (Run as administrator), make both the
// user's own, or, run elevated, the Administrators group's.
func TestDocsICACLS(t *testing.T) {
	t.Parallel()

	user, err := userSID()
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name  string
		lines [][]string
	}{
		{"yours", [][]string{{
			"/inheritance:r", "/grant:r", "*" + user + ":(OI)(CI)F",
			"*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F",
		}}},
		{"another administrator's", [][]string{
			{"/setowner", "*S-1-5-32-544", "/T"},
			{
				"/inheritance:r", "/grant:r", "*S-1-5-32-544:(OI)(CI)F",
				"*S-1-5-18:(OI)(CI)F", "*S-1-5-32-545:(OI)(CI)RX",
			},
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			if len(tc.lines) > 1 && !Elevated() {
				t.Skip("setting the owner needs an administrator")
			}

			drive := t.TempDir()
			icacls(t, drive, "/grant", "*S-1-5-11:(OI)(CI)M")

			dir := filepath.Join(drive, "SkyDemonConnect")
			file := filepath.Join(dir, "SimConnect.dll")

			err := os.Mkdir(dir, 0o700)
			if err == nil {
				err = os.WriteFile(file, []byte("x"), 0o600)
			}

			if err != nil {
				t.Fatal(err)
			}

			others, err := othersWhoCanChange(file)
			if err != nil || !slices.ContainsFunc(others, func(s string) bool {
				return strings.HasPrefix(s, "S-1-5-11 ")
			}) {
				t.Fatalf("inherited: %q, %v", others, err)
			}

			for _, line := range tc.lines {
				mustICACLS(t, append([]string{dir}, line...)...)
			}

			for _, p := range []string{dir, file} {
				others, err = othersWhoCanChange(p)
				if err != nil || len(others) != 0 {
					t.Errorf("%s: %q, %v", p, others, err)
				}
			}
		})
	}
}
