//go:build windows

package win

import (
	"encoding/binary"
	"errors"
	"fmt"
	"slices"
	"syscall"
	"unsafe"
)

const (
	// daclSecurityInformation is DACL_SECURITY_INFORMATION.
	daclSecurityInformation = 0x4
	// sidTrustedInstaller is the service that owns Windows' own files.
	sidTrustedInstaller = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"

	// The ACE types that allow, of ACE_HEADER's AceType: ACCESS_ALLOWED,
	// ACCESS_ALLOWED_CALLBACK, which has the same layout, and
	// ACCESS_ALLOWED_OBJECT, which files don't have, but which is taken
	// as allowing anything, being read no further.
	aceAllowed         = 0
	aceAllowedObject   = 5
	aceAllowedCallback = 9
	// inheritOnlyACE is INHERIT_ONLY_ACE: an ACE of the folder for what is
	// made in it, not for the folder itself.
	inheritOnlyACE = 0x08

	// changeRights are the rights that let one change a file, or the
	// files of a folder: FILE_WRITE_DATA (ADD_FILE), FILE_APPEND_DATA
	// (ADD_SUBDIRECTORY), FILE_DELETE_CHILD, DELETE, WRITE_DAC,
	// WRITE_OWNER, GENERIC_WRITE and GENERIC_ALL. Of an object ACE, all.
	changeRights = 0x2 | 0x4 | 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x40000000 | 0x10000000

	aclHeaderSize = 8
	aceHeaderSize = 4
	// aceSIDOffset is where an ACCESS_ALLOWED_ACE's SID starts, after its
	// header and mask.
	aceSIDOffset = aceHeaderSize + 4
	// A SID is sidHeaderSize bytes, its second the count of its
	// sub-authorities, then subAuthoritySize bytes for each.
	sidHeaderSize    = 8
	subAuthoritySize = 4
)

var (
	errNoDACL  = errors.New("no access list: everyone may change it")
	errBadDACL = errors.New("access list cut short")
)

// OthersWhoCanChange are the other users of the PC, or groups with one in
// them, e.g. Authenticated Users, that may change the file or folder at
// path, also by an access inherited from a folder above it, e.g. C:\'s
// "Authenticated Users: Modify": its owner, or those an access allows to,
// that aren't the Administrators group, SYSTEM, TrustedInstaller or this
// process's user, each as its SID and name, e.g. "S-1-5-11 (NT
// AUTHORITY\Authenticated Users)"; none if there are none. TrustedOwner,
// of the owner only, misses an access.
func OthersWhoCanChange(path string) ([]string, error) {
	user, err := userSID()
	if err != nil {
		return nil, err
	}

	owner, err := ownerSID(path)
	if err != nil {
		return nil, err
	}

	sids, err := changers(path)
	if err != nil {
		return nil, err
	}

	var others []string

	for i, sid := range append([]string{owner}, sids...) {
		switch sid {
		case sidAdministrators, sidSystem, user:
			continue
		case sidTrustedInstaller:
			// Windows' own files' owner may change them, not own them
			// here.
			if i > 0 {
				continue
			}
		}

		name := sidName(sid)
		if i == 0 {
			name = "owner " + name
		}

		if !slices.Contains(others, name) {
			others = append(others, name)
		}
	}

	return others, nil
}

// sidName is sid with its account's name, as far as Windows knows it,
// e.g. "S-1-5-11 (NT AUTHORITY\Authenticated Users)".
func sidName(sid string) string {
	s, err := syscall.StringToSid(sid)
	if err != nil {
		return sid
	}

	account, domain, _, err := s.LookupAccount("")

	switch {
	case err != nil:
		return sid
	case domain == "":
		return sid + " (" + account + ")"
	default:
		return sid + " (" + domain + `\` + account + ")"
	}
}

// changers are the SIDs, as strings, that the access list of the file or
// folder at path allows to change it, see changeRights.
func changers(path string) ([]string, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, fmt.Errorf("access list of %s: %w", path, err)
	}

	var (
		dacl       *byte
		descriptor uintptr
	)

	r, _, _ := procGetNamedSecurityInfoW.Call(uintptr(unsafe.Pointer(p)), seFileObject,
		daclSecurityInformation, 0, 0, uintptr(unsafe.Pointer(&dacl)), 0,
		uintptr(unsafe.Pointer(&descriptor)))
	if r != 0 {
		return nil, fmt.Errorf("access list of %s: %w", path, syscall.Errno(r))
	}

	// dacl points into the security descriptor, freed once it was read.
	defer func() { _, _ = syscall.LocalFree(syscall.Handle(descriptor)) }()

	if dacl == nil {
		return nil, fmt.Errorf("%s: %w", path, errNoDACL)
	}

	// The ACL's header holds its size, which bounds the rest.
	size := binary.LittleEndian.Uint16(unsafe.Slice(dacl, aclHeaderSize)[2:])

	sids, err := aclChangers(unsafe.Slice(dacl, max(size, aclHeaderSize)))
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	return sids, nil
}

// aclChangers are the SIDs that acl, an ACL as Windows lays it out, allows
// to change what it guards, see changeRights. Its denials are left out:
// taking them as none, it tells more SIDs, never fewer.
func aclChangers(acl []byte) ([]string, error) {
	if len(acl) < aclHeaderSize {
		return nil, errBadDACL
	}

	count := int(binary.LittleEndian.Uint16(acl[4:]))
	aces := acl[aclHeaderSize:]

	var out []string

	for range count {
		if len(aces) < aceHeaderSize {
			return nil, errBadDACL
		}

		size := int(binary.LittleEndian.Uint16(aces[2:]))
		if size < aceHeaderSize || size > len(aces) {
			return nil, errBadDACL
		}

		sid, changes, err := aceChanger(aces[:size])
		if err != nil {
			return nil, err
		}

		if changes {
			out = append(out, sid)
		}

		aces = aces[size:]
	}

	return out, nil
}

// aceChanger is the SID ace, an ACE of an ACL, allows to change what it
// guards, see changeRights, and whether it does.
func aceChanger(ace []byte) (string, bool, error) {
	typ, flags := ace[0], ace[1]

	switch {
	case flags&inheritOnlyACE != 0:
		return "", false, nil
	case typ == aceAllowedObject:
		return "object ACE", true, nil
	case typ != aceAllowed && typ != aceAllowedCallback:
		return "", false, nil
	case len(ace) < aceSIDOffset+sidHeaderSize,
		len(ace) < aceSIDOffset+sidHeaderSize+int(ace[aceSIDOffset+1])*subAuthoritySize:
		return "", false, errBadDACL
	case binary.LittleEndian.Uint32(ace[aceHeaderSize:])&changeRights == 0:
		return "", false, nil
	}

	sid, err := (*syscall.SID)(unsafe.Pointer(&ace[aceSIDOffset])).String()
	if err != nil {
		return "", false, fmt.Errorf("SID: %w", err)
	}

	return sid, true, nil
}
