//go:build windows

package fileio

import (
	"encoding/binary"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"
	"unicode/utf16"
)

// A folder held can't be renamed, nor deleted, but files in it can be
// made, moved and deleted; once let go, it can be renamed. A junction
// isn't held.
func TestHoldDirWindows(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "folder")

	err := os.Mkdir(folder, DirMode)
	if err != nil {
		t.Fatal(err)
	}

	release, err := HoldDir(folder)
	if err != nil {
		t.Fatal(err)
	}

	file := filepath.Join(folder, "file")

	err = os.WriteFile(file, []byte("x"), Mode)
	if err == nil {
		err = os.Rename(file, file+".new")
	}

	if err == nil {
		err = os.Remove(file + ".new")
	}

	if err != nil {
		t.Errorf("files in the folder held: %v", err)
	}

	moved := filepath.Join(dir, "moved")

	if os.Rename(folder, moved) == nil || os.Remove(folder) == nil {
		t.Error("the folder held was moved or deleted")
	}

	release()

	err = os.Rename(folder, moved)
	if err != nil {
		t.Errorf("let go: %v", err)
	}

	junction := filepath.Join(dir, "junction")

	//nolint:gosec // the test's own folders
	out, err := exec.CommandContext(t.Context(), "cmd", "/c", "mklink", "/J", junction, moved).
		CombinedOutput()
	if err != nil {
		t.Skipf("mklink: %v: %s", err, out)
	}

	_, err = HoldDir(junction)
	if !errors.Is(err, ErrNotDir) {
		t.Errorf("junction: %v", err)
	}

	for p, want := range map[string]bool{junction: true, moved: false} {
		link, err := IsLink(p)
		if err != nil || link != want {
			t.Errorf("%s a link: %v, %v", p, link, err)
		}
	}
}

// fsctlSetReparsePoint is FSCTL_SET_REPARSE_POINT, reparseTagMountPoint
// IO_REPARSE_TAG_MOUNT_POINT, a junction's.
const (
	fsctlSetReparsePoint = 0x000900A4
	reparseTagMountPoint = 0xA0000003
)

// makeJunction makes the empty folder dir a junction to target, in place,
// as a user who may add files to it can, also while it is held: by
// FSCTL_SET_REPARSE_POINT, which mklink, making a new folder, can't.
func makeJunction(t *testing.T, dir, target string) {
	t.Helper()

	p, err := syscall.UTF16PtrFromString(dir)
	if err != nil {
		t.Fatal(err)
	}

	h, err := syscall.CreateFile(
		p,
		syscall.GENERIC_WRITE,
		syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE|syscall.FILE_SHARE_DELETE,
		nil,
		syscall.OPEN_EXISTING,
		syscall.FILE_FLAG_BACKUP_SEMANTICS|syscall.FILE_FLAG_OPEN_REPARSE_POINT,
		0,
	)
	if err != nil {
		t.Fatalf("open %s: %v", dir, err)
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	// REPARSE_DATA_BUFFER of a mount point: its tag, the length of what
	// follows, a reserved word, the offsets and lengths, in bytes, of the
	// substitute and the print name, and both names, each ended by a NUL.
	sub := utf16.Encode([]rune(`\??\` + target))
	name := utf16.Encode([]rune(target))
	names := append(append(append(sub, 0), name...), 0)

	const header = 8

	data := make([]byte, header+header+2*len(names))
	binary.LittleEndian.PutUint32(data[0:], reparseTagMountPoint)
	binary.LittleEndian.PutUint16(data[4:], uint16(header+2*len(names)))
	binary.LittleEndian.PutUint16(data[10:], uint16(2*len(sub)))
	binary.LittleEndian.PutUint16(data[12:], uint16(2*len(sub)+2))
	binary.LittleEndian.PutUint16(data[14:], uint16(2*len(name)))

	for i, c := range names {
		binary.LittleEndian.PutUint16(data[2*header+2*i:], c)
	}

	var n uint32

	err = syscall.DeviceIoControl(h, fsctlSetReparsePoint, &data[0], uint32(len(data)), nil, 0,
		&n, nil)
	if err != nil {
		t.Skipf("junction of %s: %v", dir, err)
	}
}

// A held folder made a junction while empty, by one who may add files to
// it, isn't written into: the new file, gone where the junction leads,
// is found there and removed, never put in place.
func TestHeldMadeJunction(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	folder := filepath.Join(dir, "FPL")
	elsewhere := filepath.Join(dir, "elsewhere")

	for _, d := range []string{folder, elsewhere} {
		err := os.Mkdir(d, DirMode)
		if err != nil {
			t.Fatal(err)
		}
	}

	h, err := Hold(folder)
	if err != nil {
		t.Fatal(err)
	}

	defer h.Release()

	makeJunction(t, folder, elsewhere)

	for name, write := range map[string]func(string, []byte) error{
		"once": h.WriteOnce, "new": h.WriteNew,
	} {
		err := write("SKYDEMON.gfp", []byte(name))
		if !errors.Is(err, ErrNotDir) {
			t.Errorf("%s into a junction made held: %v", name, err)
		}
	}

	// A virus scanner's look at a new file holds up its removal for a
	// moment, which goes on in the background then.
	var entries []os.DirEntry

	for range replaceTries + 1 {
		entries, err = os.ReadDir(elsewhere)
		if err != nil || len(entries) == 0 {
			break
		}

		time.Sleep(replaceWait)
	}

	if err != nil || len(entries) != 0 {
		t.Errorf("where the junction leads: %v, %v", entries, err)
	}
}
