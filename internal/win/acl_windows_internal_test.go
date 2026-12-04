//go:build windows

package win

import (
	"encoding/binary"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
)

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

	list := acl(
		ace(aceAllowed, 0, read, 5, 11),               // Authenticated Users: read
		ace(aceAllowed, inheritOnlyACE, modify, 1, 0), // for what is made in it
		ace(1, 0, modify, 1, 0),                       // a denial
		ace(aceAllowed, 0x10, appends, 5, 11),         // inherited: append
		ace(aceAllowedCallback, 0, modify, 5, 18),     // SYSTEM
		ace(aceAllowedObject, 0, read, 5, 11),         // anything
		ace(aceAllowedCallbackObject, 0, read, 5, 11), // so too
	)

	got, err := aclChangers(list, changeRights)

	want := []string{"S-1-5-11", "S-1-5-18", "object ACE", "object ACE"}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("%q, %v, want %q", got, err, want)
	}

	// Who may only add to it can't replace it.
	got, err = aclChangers(list, replaceRights)

	want = []string{"S-1-5-18", "object ACE", "object ACE"}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("replace: %q, %v, want %q", got, err, want)
	}

	// Of a drive's root, DELETE alone, of the root itself, counts not.
	const deleteOnly, deleteChild = 0x10000, 0x40

	moves := acl(ace(aceAllowed, 0, deleteOnly, 5, 11), ace(aceAllowed, 0, deleteChild, 5, 18))

	got, err = aclChangers(moves, entriesRights)
	if want = []string{"S-1-5-18"}; err != nil || !slices.Equal(got, want) {
		t.Errorf("entries: %q, %v, want %q", got, err, want)
	}

	for name, bad := range map[string][]byte{
		"no header":  {2, 0},
		"one short":  acl(ace(aceAllowed, 0, modify, 1, 0))[:20],
		"ACE size 0": append(acl(), 0, 0, 0, 0),
	} {
		if name == "ACE size 0" {
			binary.LittleEndian.PutUint16(bad[4:], 1)
		}

		_, err := aclChangers(bad, changeRights)
		if !errors.Is(err, errBadDACL) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// TrustedInstaller counts as an owner of a folder above only: of the
// user's own, it is another's. App containers never count.
func TestOtherThan(t *testing.T) {
	t.Parallel()

	const user = "S-1-5-21-1-2-3-1001"

	if got := otherThan(user, sidTrustedInstaller, nil, false); len(got) != 1 ||
		!strings.HasPrefix(got[0], "owner "+sidTrustedInstaller) {
		t.Errorf("owner of the user's own: %q", got)
	}

	if got := otherThan(user, sidTrustedInstaller, nil, true); len(got) != 0 {
		t.Errorf("owner of a folder above: %q", got)
	}

	// A Store app's package and a capability give no other user access,
	// as of MSFS's Community folder of the Store; another user does.
	store := []string{
		"S-1-15-2-1-2-3-4-5-6-7", "S-1-15-3-1024-1-2-3", "S-1-5-21-1-2-3-1002",
	}
	if got := otherThan(user, user, store, false); len(got) != 1 ||
		!strings.HasPrefix(got[0], "S-1-5-21-1-2-3-1002") {
		t.Errorf("app containers: %q", got)
	}
}

// A folder the user, the Administrators group and SYSTEM alone may
// change is moved by none but those trusted; once Everyone may modify it,
// they may. In CI, where the profile's folders are as Windows makes them,
// so too the folders above its temporary folder, up to C:\.
func TestOthersWhoCanMove(t *testing.T) {
	t.Parallel()

	user, err := userSID()
	if err != nil {
		t.Fatal(err)
	}

	dir := filepath.Join(t.TempDir(), "above")

	err = os.Mkdir(dir, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	mustICACLS(t, dir, "/inheritance:r", "/grant:r", "*"+user+":(OI)(CI)F",
		"*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F")

	others, err := OthersWhoCanMove(dir)
	if err != nil || len(others) != 0 {
		t.Errorf("own folder: moved by %q, %v", others, err)
	}

	mustICACLS(t, dir, "/grant", "*S-1-1-0:(M)")

	others, err = OthersWhoCanMove(dir)
	if err != nil || len(others) != 1 || !strings.HasPrefix(others[0], "S-1-1-0 (") {
		t.Errorf("Everyone may modify it: %q, %v", others, err)
	}

	if os.Getenv("CI") == "" {
		return
	}

	for p := filepath.Dir(dir); ; p = filepath.Dir(p) {
		others, err := OthersWhoCanMove(p)
		if err != nil || len(others) != 0 {
			t.Errorf("%s: moved by %q, %v", p, others, err)
		}

		if filepath.Dir(p) == p {
			break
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
		"path": func() ([]string, error) { return OthersWhoCanChange(path) },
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

	_, err = OthersWhoCanChange(filepath.Join(path, "missing"))
	if err == nil {
		t.Error("no error for a file that isn't there")
	}
}

// A folder others may only add to, as every user may to one made in
// %PROGRAMDATA%, is one they may change, not replace; once they may
// modify it, they may replace it too.
func TestOthersWhoCanReplace(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	others, err := OthersWhoCanReplace(dir)
	if err != nil || len(others) != 0 {
		t.Errorf("own folder: %q, %v", others, err)
	}

	icacls(t, dir, "/grant", "*S-1-5-32-545:(CI)(WD,AD)")

	changers, err := OthersWhoCanChange(dir)
	if err != nil || len(changers) != 1 || !strings.HasPrefix(changers[0], "S-1-5-32-545 (") {
		t.Errorf("Users may add: changed by %q, %v", changers, err)
	}

	others, err = OthersWhoCanReplace(dir)
	if err != nil || len(others) != 0 {
		t.Errorf("Users may add: replaced by %q, %v", others, err)
	}

	mustICACLS(t, dir, "/grant", "*S-1-1-0:(M)")

	others, err = OthersWhoCanReplace(dir)
	if err != nil || len(others) != 1 || !strings.HasPrefix(others[0], "S-1-1-0 (") {
		t.Errorf("Everyone may modify it: %q, %v", others, err)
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

			others, err := OthersWhoCanChange(file)
			if err != nil || !slices.ContainsFunc(others, func(s string) bool {
				return strings.HasPrefix(s, "S-1-5-11 ")
			}) {
				t.Fatalf("inherited: %q, %v", others, err)
			}

			for _, line := range tc.lines {
				mustICACLS(t, append([]string{dir}, line...)...)
			}

			for _, p := range []string{dir, file} {
				others, err = OthersWhoCanChange(p)
				if err != nil || len(others) != 0 {
					t.Errorf("%s: %q, %v", p, others, err)
				}
			}
		})
	}
}
