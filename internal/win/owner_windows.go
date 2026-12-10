//go:build windows

package win

import (
	"fmt"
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

// TrustedOwner reports whether the owner of the file or folder at path is
// the Administrators group, SYSTEM or this process's user: no other user
// of the PC can have made it. Others may still change it, by its access
// list: see OthersWhoCanChange.
func TrustedOwner(path string) (bool, error) {
	owner, err := ownerSID(path)
	if err != nil {
		return false, err
	}

	if trustedSID(owner, "") {
		return true, nil
	}

	user, err := userSID()
	if err != nil {
		return false, err
	}

	return trustedSID(owner, user), nil
}

// trustedSID reports whether sid is trusted as an owner, or to change
// what this process checks: the Administrators group, SYSTEM or user,
// the SID of this process's user, "" for none but those two.
func trustedSID(sid, user string) bool {
	return sid == sidAdministrators || sid == sidSystem || (user != "" && sid == user)
}

// securityGetter gets the owner and, with daclSecurityInformation, the
// access list of a file or folder into a security descriptor, as
// GetNamedSecurityInfoW or GetSecurityInfo do, and returns their result;
// the caller frees the descriptor with LocalFree.
type securityGetter func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr

// namedSecurity is the securityGetter of the file or folder at p, by
// GetNamedSecurityInfoW, of info, e.g. ownerSecurityInformation.
func namedSecurity(p *uint16, info uintptr) securityGetter {
	return func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr {
		r, _, _ := procGetNamedSecurityInfoW.Call(uintptr(unsafe.Pointer(p)), seFileObject,
			info, uintptr(unsafe.Pointer(owner)), 0, uintptr(unsafe.Pointer(dacl)), 0,
			uintptr(unsafe.Pointer(descriptor)))

		return r
	}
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

	r := namedSecurity(p, ownerSecurityInformation)(&owner, nil, &descriptor)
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
	h, err := syscall.OpenProcess(queryLimited, false, pid)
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
