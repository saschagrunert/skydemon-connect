//go:build windows

package win

import (
	"encoding/binary"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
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
	// replaceRights are those of changeRights that let one replace a
	// folder, or what is in it, e.g. by a junction: FILE_DELETE_CHILD,
	// DELETE, WRITE_DAC, WRITE_OWNER and GENERIC_ALL; not adding files
	// or folders, which %PROGRAMDATA% lets every user do in the folders
	// made in it, nor writing to a file. On a folder, adding files is
	// FILE_WRITE_DATA, which, with its attributes, is enough to make an
	// empty folder a junction: the callers hold a folder open while they
	// write in it, which refuses one that is a link, see fileio.HoldDir.
	replaceRights = 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x10000000
	// entriesRights are those of replaceRights that let one replace what
	// is in a folder, not the folder itself: all but DELETE, which a
	// drive's root, e.g. D:\'s "Authenticated Users: Modify", grants of a
	// folder that can't be moved.
	entriesRights = replaceRights &^ 0x10000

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

// OthersWhoCanChangeOpen are the other users of the PC, or groups with
// one in them, e.g. Authenticated Users, that may change the file or
// folder open as h, with READ_CONTROL, also by an access inherited from a
// folder above it, e.g. C:\'s "Authenticated Users: Modify": its owner,
// or those an access allows to, that aren't the Administrators group,
// SYSTEM, TrustedInstaller or this process's user, each as its SID and
// name, e.g. "S-1-5-11 (NT AUTHORITY\Authenticated Users)"; none if there
// are none. TrustedOwner, of the owner only, misses an access. Unlike a
// path, h stays the file checked, which one opened without
// FILE_SHARE_DELETE nor FILE_SHARE_WRITE keeps as it is, where it is,
// until h is closed.
func OthersWhoCanChangeOpen(h syscall.Handle) ([]string, error) {
	get := func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr {
		r, _, _ := procGetSecurityInfo.Call(uintptr(h), seFileObject,
			ownerSecurityInformation|daclSecurityInformation, uintptr(unsafe.Pointer(owner)), 0,
			uintptr(unsafe.Pointer(dacl)), 0, uintptr(unsafe.Pointer(descriptor)))

		return r
	}

	others, err := othersWho(changeRights, get, false)
	if err != nil {
		return nil, fmt.Errorf("access list: %w", err)
	}

	return others, nil
}

// OthersWhoCanChange is OthersWhoCanChangeOpen of the file or folder at
// path, which needs no handle to it: for a check of where a path leads
// now, e.g. the exe's folder, not of what is then opened by it. A link
// on the way is followed.
func OthersWhoCanChange(path string) ([]string, error) {
	return othersWhoCan(changeRights, path)
}

// OthersWhoCanReplace is OthersWhoCanChange of the rights to replace the
// folder at path, or what is in it, see replaceRights, e.g. by a
// junction, besides its owner: not of those who may only add files or
// folders to it, as every user may to a folder made in %PROGRAMDATA%,
// which can't replace one there. For a folder on the way to a file to
// write, whose own name is checked as it is written.
func OthersWhoCanReplace(path string) ([]string, error) {
	return othersWhoCan(replaceRights, path)
}

// OthersWhoCanMove is OthersWhoCanReplace of a folder above the one
// checked, e.g. the exe's or the Community folder's: who may move it,
// or what is in it, on the way, and put another in its place. Of a
// drive's root, which can't be moved, only those who may replace what
// is in it count. TrustedInstaller counts as its owner too, as it owns
// C:\ and C:\Program Files.
func OthersWhoCanMove(path string) ([]string, error) {
	mask := uint32(replaceRights)
	if filepath.Dir(path) == path {
		mask = entriesRights
	}

	return othersWhoCanOf(mask, path, true)
}

// othersWhoCan is OthersWhoCanChange of the rights of mask.
func othersWhoCan(mask uint32, path string) ([]string, error) {
	return othersWhoCanOf(mask, path, false)
}

// othersWhoCanOf is othersWhoCan, trusting TrustedInstaller as the owner
// too with installerOwns.
func othersWhoCanOf(mask uint32, path string, installerOwns bool) ([]string, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, fmt.Errorf("access list of %s: %w", path, err)
	}

	get := func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr {
		r, _, _ := procGetNamedSecurityInfoW.Call(uintptr(unsafe.Pointer(p)), seFileObject,
			ownerSecurityInformation|daclSecurityInformation, uintptr(unsafe.Pointer(owner)), 0,
			uintptr(unsafe.Pointer(dacl)), 0, uintptr(unsafe.Pointer(descriptor)))

		return r
	}

	others, err := othersWho(mask, get, installerOwns)
	if err != nil {
		return nil, fmt.Errorf("access list of %s: %w", path, err)
	}

	return others, nil
}

// othersWho is OthersWhoCanChangeOpen, of the rights of mask, of what
// get gets the owner and the access list of, as GetNamedSecurityInfoW or
// GetSecurityInfo do, into a security descriptor, which is freed once
// they are read; get returns their result. With installerOwns,
// TrustedInstaller as the owner is trusted too.
func othersWho(
	mask uint32,
	get func(owner **syscall.SID, dacl **byte, descriptor *uintptr) uintptr,
	installerOwns bool,
) ([]string, error) {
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

	sids, err := aclChangers(unsafe.Slice(dacl, max(size, aclHeaderSize)), mask)
	if err != nil {
		return nil, err
	}

	return otherThan(user, owner, sids, installerOwns), nil
}

// otherThan are owner, and sids, an access list's changers, but those
// trusted besides user, see OthersWhoCanChangeOpen, and app containers,
// see appContainer, by their names: with installerOwns, TrustedInstaller
// as the owner too.
func otherThan(user, owner string, sids []string, installerOwns bool) []string {
	var others []string

	for i, sid := range append([]string{owner}, sids...) {
		if i > 0 && appContainer(sid) {
			continue
		}

		switch sid {
		case sidAdministrators, sidSystem, user:
			continue
		case sidTrustedInstaller:
			// Windows' own files' owner may change them, not own them
			// here: but the folders above them, e.g. C:\.
			if i > 0 || installerOwns {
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

// appContainer reports whether sid is an app container's, S-1-15-2-…,
// or a capability's, S-1-15-3-…: an access they are allowed applies only
// to a process in an app container, which must be allowed by its user's
// SID as well, so it gives no other user of the PC access. A Store app's
// folder grants its package's, e.g. MSFS's Community folder below
// %LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe inherits
// S-1-15-2-…:(OI)(CI)(F).
func appContainer(sid string) bool {
	return strings.HasPrefix(sid, "S-1-15-2-") || strings.HasPrefix(sid, "S-1-15-3-")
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
// a right of mask to, e.g. changeRights. Its denials are left out:
// taking them as none, it tells more SIDs, never fewer.
func aclChangers(acl []byte, mask uint32) ([]string, error) {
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

		sid, changes, err := aceChanger(aces[:size], mask)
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
// guards, with a right of mask, e.g. changeRights, and whether it does.
func aceChanger(ace []byte, mask uint32) (string, bool, error) {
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
	case binary.LittleEndian.Uint32(ace[aceHeaderSize:])&mask == 0:
		return "", false, nil
	}

	sid, err := (*syscall.SID)(unsafe.Pointer(&ace[aceSIDOffset])).String()
	if err != nil {
		return "", false, fmt.Errorf("SID: %w", err)
	}

	return sid, true, nil
}
