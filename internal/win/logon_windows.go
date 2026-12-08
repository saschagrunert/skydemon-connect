//go:build windows

package win

import (
	"encoding/binary"
	"errors"
	"fmt"
	"syscall"
	"unsafe"
)

var (
	procRegCreateKeyExW  = advapi32.NewProc("RegCreateKeyExW")
	procRegOpenKeyExW    = advapi32.NewProc("RegOpenKeyExW")
	procRegQueryValueExW = advapi32.NewProc("RegQueryValueExW")
	procRegSetValueExW   = advapi32.NewProc("RegSetValueExW")
	procRegDeleteValueW  = advapi32.NewProc("RegDeleteValueW")
	procRegCloseKey      = advapi32.NewProc("RegCloseKey")
)

// The keys, of the user's, that Windows starts programs at logon by:
// runKey has each one's command, and approvedKey whether Task Manager's
// Startup apps turned it off.
const (
	runKey      = `Software\Microsoft\Windows\CurrentVersion\Run`
	approvedKey = `Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`
)

// logonKeys are the keys a logon start is in: runKey and approvedKey, or
// a test's.
type logonKeys struct {
	run, approved string
}

// userKeys are the user's logon keys.
func userKeys() logonKeys { return logonKeys{run: runKey, approved: approvedKey} }

const (
	hkeyCurrentUser = 0x80000001
	keyQueryValue   = 0x0001
	keySetValue     = 0x0002
	regSZ           = 1
	regExpandSZ     = 2
	errorNotFound   = 2
	// approvedOff is the bit of approvedKey's value's first byte that
	// says the program is off: 03 or 07, where 02 or 06 is on.
	approvedOff = 0x01
	// maxCommand is longer than any exe's path in quotes and an option,
	// in bytes.
	maxCommand = 4096
	utf16Bytes = 2
)

var errNotText = errors.New("not a text value")

// LogonStart returns the command Windows runs at logon as name, "" for
// none, and whether Task Manager's Startup apps turned it off.
func LogonStart(name string) (string, bool, error) { return userKeys().start(name) }

func (k logonKeys) start(name string) (string, bool, error) {
	command, err := readValue(k.run, name)
	if err != nil || command == nil {
		return "", false, err
	}

	approved, err := readValue(k.approved, name)
	if err != nil {
		return "", false, err
	}

	text, ok := command.text()
	if !ok {
		return "", false, fmt.Errorf("%s\\%s: %w", k.run, name, errNotText)
	}

	return text, approved.off(), nil
}

// SetLogonStart has Windows run command at logon as name, also when Task
// Manager's Startup apps turned name off: that is forgotten, once command
// is set.
func SetLogonStart(name, command string) error { return userKeys().set(name, command) }

func (k logonKeys) set(name, command string) error {
	data, err := syscall.UTF16FromString(command)
	if err != nil {
		return fmt.Errorf("command %q: %w", command, err)
	}

	key, err := createKey(k.run)
	if err != nil {
		return err
	}
	defer closeKey(key)

	size := uintptr(len(data)) * unsafe.Sizeof(data[0])

	r, _, _ := procRegSetValueExW.Call(key, uintptr(unsafe.Pointer(UTF16Ptr(name))), 0, regSZ,
		uintptr(unsafe.Pointer(&data[0])), size)
	if r != 0 {
		return fmt.Errorf("set %s\\%s: %w", k.run, name, syscall.Errno(r))
	}

	// Only once set: a failed set keeps an entry Task Manager turned
	// off, off.
	return deleteValue(k.approved, name)
}

// RemoveLogonStart has Windows no longer run name at logon, nor Task
// Manager list it; one not there is fine.
func RemoveLogonStart(name string) error { return userKeys().remove(name) }

func (k logonKeys) remove(name string) error {
	err := deleteValue(k.run, name)
	if err != nil {
		return err
	}

	return deleteValue(k.approved, name)
}

// regValue is a value read: its type and its bytes.
type regValue struct {
	data []byte
	kind uint32
}

// text is v as text, ok false for a value of another type.
func (v *regValue) text() (string, bool) {
	if v.kind != regSZ && v.kind != regExpandSZ {
		return "", false
	}

	u := make([]uint16, len(v.data)/utf16Bytes)
	for i := range u {
		u[i] = binary.LittleEndian.Uint16(v.data[utf16Bytes*i:])
	}

	return syscall.UTF16ToString(u), true
}

// off reports whether v, an approvedKey value, says off; nil is on.
func (v *regValue) off() bool {
	return v != nil && len(v.data) > 0 && v.data[0]&approvedOff != 0
}

// readValue reads the value name of the user's key path, nil for none,
// or none of the key.
func readValue(path, name string) (*regValue, error) {
	var key uintptr

	r, _, _ := procRegOpenKeyExW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(UTF16Ptr(path))),
		0, keyQueryValue, uintptr(unsafe.Pointer(&key)))

	switch {
	case r == errorNotFound:
		return nil, nil //nolint:nilnil // no key, no value
	case r != 0:
		return nil, fmt.Errorf("open %s: %w", path, syscall.Errno(r))
	}

	defer closeKey(key)

	v := &regValue{data: make([]byte, maxCommand), kind: 0}
	size := uint32(maxCommand)

	r, _, _ = procRegQueryValueExW.Call(key, uintptr(unsafe.Pointer(UTF16Ptr(name))), 0,
		uintptr(unsafe.Pointer(&v.kind)), uintptr(unsafe.Pointer(&v.data[0])),
		uintptr(unsafe.Pointer(&size)))

	switch {
	case r == errorNotFound:
		return nil, nil //nolint:nilnil // no value
	case r != 0:
		return nil, fmt.Errorf("read %s\\%s: %w", path, name, syscall.Errno(r))
	}

	v.data = v.data[:size]

	return v, nil
}

// deleteValue deletes the value name of the user's key path; none, or
// none of the key, is fine.
func deleteValue(path, name string) error {
	var key uintptr

	r, _, _ := procRegOpenKeyExW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(UTF16Ptr(path))),
		0, keySetValue, uintptr(unsafe.Pointer(&key)))

	switch {
	case r == errorNotFound:
		return nil
	case r != 0:
		return fmt.Errorf("open %s: %w", path, syscall.Errno(r))
	}

	defer closeKey(key)

	r, _, _ = procRegDeleteValueW.Call(key, uintptr(unsafe.Pointer(UTF16Ptr(name))))
	if r != 0 && r != errorNotFound {
		return fmt.Errorf("delete %s\\%s: %w", path, name, syscall.Errno(r))
	}

	return nil
}

// createKey opens the user's key path to set values, made if it isn't
// there.
func createKey(path string) (uintptr, error) {
	var key uintptr

	r, _, _ := procRegCreateKeyExW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(UTF16Ptr(path))),
		0, 0, 0, keySetValue, 0, uintptr(unsafe.Pointer(&key)), 0)
	if r != 0 {
		return 0, fmt.Errorf("open %s: %w", path, syscall.Errno(r))
	}

	return key, nil
}

func closeKey(key uintptr) { _, _, _ = procRegCloseKey.Call(key) }
