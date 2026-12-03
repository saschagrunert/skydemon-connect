//go:build windows

package win

import (
	"errors"
	"fmt"
	"os"
	"syscall"
	"unsafe"
)

var (
	advapi32 = syscall.NewLazyDLL("advapi32.dll")

	procGetNamedSecurityInfoW = advapi32.NewProc("GetNamedSecurityInfoW")
)

const (
	// seFileObject is SE_OBJECT_TYPE's SE_FILE_OBJECT.
	seFileObject = 1
	// ownerSecurityInformation is OWNER_SECURITY_INFORMATION.
	ownerSecurityInformation = 0x1
	// The owners that TrustedOwner trusts besides the user: the
	// Administrators group, the owner of what an administrator makes
	// elevated, and SYSTEM.
	sidAdministrators = "S-1-5-32-544"
	sidSystem         = "S-1-5-18"
)

var errNoAttributes = errors.New("no file attributes")

// IsReparsePoint reports whether the file or folder at path, itself, not
// what it may point to, is a reparse point: a symbolic link, a junction
// or a mount point, among others.
func IsReparsePoint(path string) (bool, error) {
	fi, err := os.Lstat(path)
	if err != nil {
		return false, err
	}

	data, ok := fi.Sys().(*syscall.Win32FileAttributeData)
	if !ok {
		return false, fmt.Errorf("%s: %w", path, errNoAttributes)
	}

	return data.FileAttributes&syscall.FILE_ATTRIBUTE_REPARSE_POINT != 0, nil
}

// TrustedOwner reports whether the owner of the file or folder at path is
// the Administrators group, SYSTEM or this process's user: no other user
// of the PC can have made it. Others may still change it, by its access
// list: see OthersWhoCanChange.
func TrustedOwner(path string) (bool, error) {
	owner, err := ownerSID(path)
	if err != nil {
		return false, err
	}

	if owner == sidAdministrators || owner == sidSystem {
		return true, nil
	}

	user, err := userSID()
	if err != nil {
		return false, err
	}

	return owner == user, nil
}

// ownerSID is the SID of the owner of the file or folder at path, as a
// string.
func ownerSID(path string) (string, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return "", fmt.Errorf("owner of %s: %w", path, err)
	}

	var (
		owner      *syscall.SID
		descriptor uintptr
	)

	r, _, _ := procGetNamedSecurityInfoW.Call(uintptr(unsafe.Pointer(p)), seFileObject,
		ownerSecurityInformation, uintptr(unsafe.Pointer(&owner)), 0, 0, 0,
		uintptr(unsafe.Pointer(&descriptor)))
	if r != 0 {
		return "", fmt.Errorf("owner of %s: %w", path, syscall.Errno(r))
	}

	// owner points into the security descriptor, freed once it was read.
	defer func() { _, _ = syscall.LocalFree(syscall.Handle(descriptor)) }()

	sid, err := owner.String()
	if err != nil {
		return "", fmt.Errorf("owner of %s: %w", path, err)
	}

	return sid, nil
}

// userSID is the SID of this process's user, as a string.
func userSID() (string, error) {
	token, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		return "", fmt.Errorf("process token: %w", err)
	}

	defer func() { _ = token.Close() }()

	return tokenUserSID(token)
}

// processUserSID is the SID of the user process pid runs as, as a
// string.
func processUserSID(pid uint32) (string, error) {
	const access = 0x1000 // PROCESS_QUERY_LIMITED_INFORMATION

	h, err := syscall.OpenProcess(access, false, pid)
	if err != nil {
		return "", fmt.Errorf("open process %d: %w", pid, err)
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	var token syscall.Token

	err = syscall.OpenProcessToken(h, syscall.TOKEN_QUERY, &token)
	if err != nil {
		return "", fmt.Errorf("token of process %d: %w", pid, err)
	}

	defer func() { _ = token.Close() }()

	return tokenUserSID(token)
}

// tokenUserSID is the SID of token's user, as a string.
func tokenUserSID(token syscall.Token) (string, error) {
	user, err := token.GetTokenUser()
	if err != nil {
		return "", fmt.Errorf("token user: %w", err)
	}

	sid, err := user.User.Sid.String()
	if err != nil {
		return "", fmt.Errorf("token user: %w", err)
	}

	return sid, nil
}
