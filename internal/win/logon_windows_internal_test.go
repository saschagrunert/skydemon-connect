//go:build windows

package win

import (
	"testing"
	"unsafe"
)

// Every procedure of the logon start exists, as the input box's.
func TestLogonProcsExist(t *testing.T) {
	t.Parallel()

	for _, p := range []interface{ Find() error }{
		procRegCreateKeyExW, procRegOpenKeyExW, procRegQueryValueExW, procRegSetValueExW,
		procRegDeleteValueW, procRegCloseKey,
	} {
		err := p.Find()
		if err != nil {
			t.Error(err)
		}
	}
}

// testKey is a key of the user's for tests, deleted as the test ends.
const testKey = `Software\SkyDemonConnectTest`

// The logon start is set, read back, turned off as Task Manager does it,
// set again, which turns it on, and removed; one not there reads as none
// and removes fine. It works on keys of a test's own, not the user's.
func TestLogonStart(t *testing.T) {
	t.Parallel()

	keys := logonKeys{run: testKey + `\Run`, approved: testKey + `\Approved`}

	t.Cleanup(func() {
		procRegDeleteTree := advapi32.NewProc("RegDeleteTreeW")
		_, _, _ = procRegDeleteTree.Call(hkeyCurrentUser,
			uintptr(unsafe.Pointer(UTF16Ptr(testKey))))
	})

	const name = "SkyDemonConnect"

	read := func() (string, bool) {
		t.Helper()

		command, off, err := keys.start(name)
		if err != nil {
			t.Fatal(err)
		}

		return command, off
	}

	if command, off := read(); command != "" || off {
		t.Fatalf("none: %q, off %v", command, off)
	}

	err := keys.remove(name)
	if err != nil {
		t.Fatalf("remove none: %v", err)
	}

	want := `"C:\Users\Tom & Jerry\SkyDemonConnect.exe" -logon`

	err = keys.set(name, want)
	if err != nil {
		t.Fatal(err)
	}

	if command, off := read(); command != want || off {
		t.Errorf("set: %q, off %v", command, off)
	}

	// Task Manager's Startup apps turns it off.
	key, err := createKey(keys.approved)
	if err != nil {
		t.Fatal(err)
	}

	data := [12]byte{0x03}
	_, _, _ = procRegSetValueExW.Call(key, uintptr(unsafe.Pointer(UTF16Ptr(name))), 0, 3,
		uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)))
	closeKey(key)

	if _, off := read(); !off {
		t.Error("turned off: on")
	}

	err = keys.set(name, want)
	if err != nil {
		t.Fatal(err)
	}

	if _, off := read(); off {
		t.Error("set again: off")
	}

	err = keys.remove(name)
	if err != nil {
		t.Fatal(err)
	}

	if command, _ := read(); command != "" {
		t.Errorf("removed: %q", command)
	}
}
