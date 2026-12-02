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
	// ACCESS_ALLOWED_OBJECT and ACCESS_ALLOWED_CALLBACK_OBJECT, which
	// files don't have, but which are taken as allowing anything, being
	// read no further.
	aceAllowed               = 0
	aceAllowedObject         = 5
	aceAllowedCallback       = 9
	aceAllowedCallbackObject = 0xB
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

var procGetSecurityInfo = advapi32.NewProc("GetSecurityInfo")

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
// of the owner only, misses an access. Another file may be at path a
// moment later: see OthersWhoCanChangeOpen.
func OthersWhoCanChange(path string) ([]string, error) {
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

// OthersWhoCanChangeOpen is OthersWhoCanChange of the file or folder open
// as h, with READ_CONTROL: unlike a path, h stays the file checked, which
// one opened without FILE_SHARE_DELETE nor FILE_SHARE_WRITE keeps as it
// is, where it is, until h is closed.
func OthersWhoCanChangeOpen(h syscall.Handle) ([]string, error) {
	others, err := othersWho(func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr {
		r, _, _ := procGetSecurityInfo.Call(uintptr(h), seFileObject,
			ownerSecurityInformation|daclSecurityInformation, uintptr(unsafe.Pointer(owner)), 0,
			uintptr(unsafe.Pointer(dacl)), 0, uintptr(unsafe.Pointer(descriptor)))

		return r
	})
	if err != nil {
		return nil, fmt.Errorf("access list: %w", err)
	}

	return others, nil
}

// othersWho is OthersWhoCanChange of what get gets the owner and the
// access list of, as GetNamedSecurityInfoW or GetSecurityInfo do, into a
// security descriptor, which is freed once they are read; get returns
// their result.
func othersWho(get func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr) (
	[]string,
	error,
) {
	user, err := userSID()
	if err != nil {
		return nil, err
	}

	var (
		sid        *syscall.SID
		dacl       *byte
		descriptor uintptr
	)

	r := get(&sid, &dacl, &descriptor)
	if r != 0 {
		return nil, fmt.Errorf("security info: %w", syscall.Errno(r))
	}

	// sid and dacl point into the security descriptor.
	defer func() { _, _ = syscall.LocalFree(syscall.Handle(descriptor)) }()

	owner, err := sid.String()
	if err != nil {
		return nil, fmt.Errorf("owner: %w", err)
	}

	if dacl == nil {
		return nil, errNoDACL
	}

	// The ACL's header holds its size, which bounds the rest.
	size := binary.LittleEndian.Uint16(unsafe.Slice(dacl, aclHeaderSize)[2:])

	sids, err := aclChangers(unsafe.Slice(dacl, max(size, aclHeaderSize)))
	if err != nil {
		return nil, err
	}

	return otherThan(user, owner, sids), nil
}

// otherThan are owner, and sids, an access list's changers, but those
// trusted besides user, see OthersWhoCanChange, by their names.
func otherThan(user, owner string, sids []string) []string {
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

	return others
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
	case typ == aceAllowedObject, typ == aceAllowedCallbackObject:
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
