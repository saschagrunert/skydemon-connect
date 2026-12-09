//go:build windows

package simconnect

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// Constants from SimConnect.h.
const (
	// facilityListAirport is SIMCONNECT_FACILITY_LIST_TYPE_AIRPORT.
	facilityListAirport = 0
	periodSimFrame      = 3
	objectUser          = 0
	unused              = 0xFFFFFFFF
)

// LoadLibraryEx flags: look for the DLL's own imports, e.g. the VC++
// runtime, next to it, in the exe's folder and in System32, never in the
// current directory or on PATH. Given to LoadLibraryEx, they replace the
// process's default from SetDefaultDllDirectories for this load.
const (
	loadLibrarySearchDLLLoadDir  = 0x00000100
	loadLibrarySearchDefaultDirs = 0x00001000
)

var (
	kernel32                      = syscall.NewLazyDLL("kernel32.dll")
	procLoadLibraryExW            = kernel32.NewProc("LoadLibraryExW")
	procCreateEventW              = kernel32.NewProc("CreateEventW")
	procGetFinalPathNameByHandleW = kernel32.NewProc("GetFinalPathNameByHandleW")
)

type api struct {
	procOpen, procClose, procAddToDataDefinition, procRequestData,
	procRequestDataByType, procSubscribeToSystemEvent,
	procGetNextDispatch *syscall.Proc
	// procRequestAllFacilities is nil in a DLL without it: then only the
	// airports are missing.
	procRequestAllFacilities *syscall.Proc
	// procGetLastSentPacketID is nil in a DLL without it: then exceptions
	// don't name their calls.
	procGetLastSentPacketID *syscall.Proc
}

var (
	errNoAllFacilities = errors.New("SimConnect.dll lacks SimConnect_RequestAllFacilities")
	errNoSendID        = errors.New("SimConnect.dll lacks SimConnect_GetLastSentPacketID")
)

// dllCandidates are the places SimConnect.dll is looked for, in order:
// exeDir (where the exe is) and the SDK folders the environment names.
// All are absolute, as LoadLibraryEx requires.
func dllCandidates(exeDir string, getenv func(string) string) []string {
	var c []string

	if filepath.IsAbs(exeDir) {
		c = append(c, filepath.Join(exeDir, "SimConnect.dll"))
	}

	for _, env := range []string{"MSFS2024_SDK", "MSFS_SDK"} {
		if d := getenv(env); filepath.IsAbs(d) {
			c = append(c, filepath.Join(d, "SimConnect SDK", "lib", "SimConnect.dll"))
		}
	}

	// No fallbacks in folders directly under C:\, such as the SDK's
	// default C:\MSFS 2024 SDK: other users of the PC can put files there,
	// and an elevated MSFS would start us, and load their DLL, as admin.
	return c
}

// exeDir is the folder of the running exe, or "" if unknown.
func exeDir() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}

	return filepath.Dir(exe)
}

// loadLibrary loads the DLL at the absolute path without the default
// search order, so that a SimConnect.dll planted in the current directory
// or on PATH is never picked up.
func loadLibrary(path string) (*syscall.DLL, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, fmt.Errorf("path: %w", err)
	}

	h, _, err := procLoadLibraryExW.Call(uintptr(unsafe.Pointer(p)), 0,
		loadLibrarySearchDLLLoadDir|loadLibrarySearchDefaultDirs)
	if h == 0 {
		return nil, fmt.Errorf("LoadLibraryEx: %w", err)
	}

	return &syscall.DLL{Name: path, Handle: syscall.Handle(h)}, nil
}

// loadDLL loads the first of candidates that exists, held, once check,
// unless nil, passed it, see loadFirst.
func loadDLL(candidates []string, check func(path string, held heldDLL) error) (
	*syscall.DLL,
	error,
) {
	var dll *syscall.DLL

	err := loadFirst(candidates, dllSteps[heldDLL]{
		hold: holdDLL, check: check, release: heldDLL.release,
		exists: func(path string) bool {
			_, err := os.Stat(path)

			return err == nil
		},
		load: func(path string) error {
			var err error

			dll, err = loadLibrary(path)

			return err
		},
	})
	if err != nil {
		return nil, err
	}

	return dll, nil
}

// heldDLL is a DLL and its folder, open, see holdDLL.
type heldDLL struct {
	file, dir syscall.Handle
}

// errNotItsFolder is a DLL whose folder, opened, isn't the one it is in,
// as it is a link that leads elsewhere, or as one of the folders above
// was moved meanwhile.
var errNotItsFolder = errors.New("not in the folder checked")

// holdDLL opens the DLL at path, and its folder, to read: the DLL shared
// only to read, the folder to read and write, neither to delete. While
// they are open, no one may change the DLL, nor move or delete either,
// e.g. to put another DLL in its place between dllCheck and the load.
func holdDLL(path string) (heldDLL, error) {
	file, err := openHeld(path, syscall.FILE_SHARE_READ, 0)
	if err != nil {
		return heldDLL{}, err
	}

	dir, err := openHeld(filepath.Dir(path), syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE,
		syscall.FILE_FLAG_BACKUP_SEMANTICS)
	if err != nil {
		_ = syscall.CloseHandle(file)

		return heldDLL{}, fmt.Errorf("its folder: %w", err)
	}

	return heldDLL{file: file, dir: dir}, nil
}

// openHeld opens the file or folder at path to read, shared as share
// tells, with flags.
func openHeld(path string, share, flags uint32) (syscall.Handle, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return syscall.InvalidHandle, fmt.Errorf("path: %w", err)
	}

	h, err := syscall.CreateFile(
		p, syscall.GENERIC_READ, share, nil, syscall.OPEN_EXISTING, flags, 0,
	)
	if err != nil {
		return syscall.InvalidHandle, fmt.Errorf("open: %w", err)
	}

	return h, nil
}

// inFolder reports, as an error, whether file, open, isn't in dir, open.
func inFolder(file, dir syscall.Handle) error {
	f, err := finalPath(file)
	if err != nil {
		return err
	}

	d, err := finalPath(dir)
	if err != nil {
		return err
	}

	if !strings.EqualFold(strings.TrimRight(filepath.Dir(f), `\`), strings.TrimRight(d, `\`)) {
		return fmt.Errorf("%s, %w %s", f, errNotItsFolder, d)
	}

	return nil
}

// finalPath is the path of the file or folder open as h, as Windows
// tells it now, e.g. \\?\C:\Tools\SimConnect.dll.
func finalPath(h syscall.Handle) (string, error) {
	buf := make([]uint16, syscall.MAX_PATH)

	for {
		n, _, err := procGetFinalPathNameByHandleW.Call(uintptr(h),
			uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)), 0)

		switch {
		case n == 0:
			return "", fmt.Errorf("GetFinalPathNameByHandle: %w", err)
		case int(n) < len(buf):
			return syscall.UTF16ToString(buf[:n]), nil
		}

		// Too short: n is the length it needs.
		buf = make([]uint16, n)
	}
}

// release closes h's files.
func (h heldDLL) release() {
	_ = syscall.CloseHandle(h.file)
	_ = syscall.CloseHandle(h.dir)
}

// errOthersChange is a DLL, or its folder, that another user may change.
var errOthersChange = errors.New("not loaded as administrator, as others may change it")

// dllCheck is loadDLL's check of a process run as administrator, as an
// elevated MSFS starts it, or of one that can't tell, as elevated tells,
// see win.ElevatedOrUnknown; nil for another: the DLL at path, and its
// folder, held, must be such that no other user of the PC may change
// them, or that user's code would run as administrator. Should that not
// be told, it isn't loaded either; nor a DLL that, a link, leads out of
// its folder. The error names who else may change it, for the log, e.g.
// Authenticated Users, which a folder directly under a drive, e.g.
// D:\SkyDemonConnect, inherits Modify for.
func dllCheck(elevated bool) func(path string, held heldDLL) error {
	if !elevated {
		return nil
	}

	return func(path string, held heldDLL) error {
		err := inFolder(held.file, held.dir)
		if err != nil {
			return fmt.Errorf("%s: %w: %w", path, errWhereNot, err)
		}

		for _, c := range []struct {
			path string
			h    syscall.Handle
		}{{path, held.file}, {filepath.Dir(path), held.dir}} {
			others, err := win.OthersWhoCanChangeOpen(c.h)

			switch {
			case err != nil:
				return fmt.Errorf("%s: %w", c.path, err)
			case len(others) > 0:
				return fmt.Errorf("%s: %w: %s", c.path, errOthersChange, strings.Join(others, ", "))
			}
		}

		return nil
	}
}

// bind looks up the functions used. A DLL that lacks one is released.
func bind(dll *syscall.DLL) (*api, error) {
	a := &api{}
	for _, p := range []struct {
		dst  **syscall.Proc
		name string
	}{
		{&a.procOpen, "SimConnect_Open"},
		{&a.procClose, "SimConnect_Close"},
		{&a.procAddToDataDefinition, "SimConnect_AddToDataDefinition"},
		{&a.procRequestData, "SimConnect_RequestDataOnSimObject"},
		{&a.procRequestDataByType, "SimConnect_RequestDataOnSimObjectType"},
		{&a.procSubscribeToSystemEvent, "SimConnect_SubscribeToSystemEvent"},
		{&a.procGetNextDispatch, "SimConnect_GetNextDispatch"},
	} {
		var err error

		*p.dst, err = dll.FindProc(p.name)
		if err != nil {
			_ = dll.Release()

			return nil, &setupError{user: errOldDLL, detail: fmt.Errorf("%s: %w", dll.Name, err)}
		}
	}

	a.procRequestAllFacilities, _ = dll.FindProc("SimConnect_RequestAllFacilities")
	a.procGetLastSentPacketID, _ = dll.FindProc("SimConnect_GetLastSentPacketID")

	return a, nil
}

// Run connects to the sim and reconnects until ctx is done. A missing or
// broken SimConnect.dll is reported through h.Failed and looked for again
// with every retry, so that copying it in takes effect without a restart.
func Run(ctx context.Context, l *log.Logger, h Handlers) {
	// A SimConnect handle must be used from a single OS thread.
	runtime.LockOSThread()

	defer runtime.UnlockOSThread()

	o := &dllOpener{log: l, check: dllCheck(win.ElevatedOrUnknown())}
	loop(ctx, l, o.open, h)
}

// dllOpener opens connections through SimConnect.dll, loading it first,
// once check, unless nil, passed it, see dllCheck.
type dllOpener struct {
	log   *log.Logger
	a     *api
	check func(path string, held heldDLL) error
}

func (o *dllOpener) open(name string) (conn, error) {
	if o.a == nil {
		dll, err := loadDLL(dllCandidates(exeDir(), os.Getenv), o.check)
		if err != nil {
			return nil, err
		}

		a, err := bind(dll)
		if err != nil {
			return nil, err
		}

		// Logged once it is usable: a DLL that bind rejects is loaded
		// again on every retry.
		o.log.Printf("simconnect: using %s", dll.Name)
		o.a = a
	}

	// Not returned directly: a nil *dllConn in a conn is not nil.
	c, err := o.a.open(name)
	if err != nil {
		return nil, err
	}

	return c, nil
}

// dllConn is a connection through SimConnect.dll. SimConnect signals
// event whenever a message is queued, so waiting needs no polling.
type dllConn struct {
	a      *api
	handle uintptr
	event  syscall.Handle
}

func (a *api) open(name string) (*dllConn, error) {
	n, err := syscall.BytePtrFromString(name)
	if err != nil {
		return nil, fmt.Errorf("client name: %w", err)
	}

	// Auto-reset, initially not signalled.
	event, _, err := procCreateEventW.Call(0, 0, 0, 0)
	if event == 0 {
		return nil, fmt.Errorf("CreateEvent: %w", err)
	}

	c := &dllConn{a: a, event: syscall.Handle(event)}

	r, _, _ := a.procOpen.Call(
		uintptr(unsafe.Pointer(&c.handle)),
		uintptr(unsafe.Pointer(n)),
		0, // no window
		0, // no window message
		event,
		0, // default configuration
	)

	err = hr(r)
	if err != nil {
		_ = syscall.CloseHandle(c.event)

		return nil, err
	}

	return c, nil
}

func (c *dllConn) addVar(define uint32, v simVar) error {
	n, err := syscall.BytePtrFromString(v.name)
	if err != nil {
		return fmt.Errorf("sim var name: %w", err)
	}

	// No unit, as for strings, is passed as NULL. The pointer is converted
	// in the call's arguments, which keeps its string alive for the call.
	var u *byte

	if v.unit != "" {
		u, err = syscall.BytePtrFromString(v.unit)
		if err != nil {
			return fmt.Errorf("sim var unit: %w", err)
		}
	}

	r, _, _ := c.a.procAddToDataDefinition.Call(c.handle, uintptr(define),
		uintptr(unsafe.Pointer(n)), uintptr(unsafe.Pointer(u)), uintptr(v.datatype),
		0 /* epsilon 0.0f */, unused)

	return hr(r)
}

func (c *dllConn) requestTraffic(request, objectType, radius uint32) error {
	r, _, _ := c.a.procRequestDataByType.Call(c.handle, uintptr(request),
		trafficDefineID, uintptr(radius), uintptr(objectType))

	return hr(r)
}

func (c *dllConn) requestAirports(request uint32) error {
	return c.requestFixes(facilityListAirport, request)
}

func (c *dllConn) requestFixes(listType, request uint32) error {
	if c.a.procRequestAllFacilities == nil {
		return errNoAllFacilities
	}

	r, _, _ := c.a.procRequestAllFacilities.Call(c.handle, uintptr(listType), uintptr(request))

	return hr(r)
}

func (c *dllConn) requestData() error {
	r, _, _ := c.a.procRequestData.Call(
		c.handle,
		requestID,
		defineID,
		objectUser,
		periodSimFrame,
		0,
		0,
		0,
		0,
	)

	return hr(r)
}

func (c *dllConn) subscribe(event uint32, name string) error {
	n, err := syscall.BytePtrFromString(name)
	if err != nil {
		return fmt.Errorf("event name: %w", err)
	}

	r, _, _ := c.a.procSubscribeToSystemEvent.Call(c.handle, uintptr(event),
		uintptr(unsafe.Pointer(n)))

	return hr(r)
}

// nextDispatch is called for every message and every wait, so it calls
// SyscallN rather than Proc.Call: Proc.Call's arguments, and p and n with
// them, escape to the heap on each call, SyscallN's stay on the stack,
// which the pointers converted in its argument list keep in place for the
// call.
func (c *dllConn) nextDispatch() []byte {
	var (
		p *byte
		n uint32
	)

	r, _, _ := syscall.SyscallN(
		c.a.procGetNextDispatch.Addr(),
		c.handle,
		uintptr(unsafe.Pointer(&p)),
		uintptr(unsafe.Pointer(&n)),
	)
	if hr(r) != nil || p == nil {
		return nil
	}

	return unsafe.Slice(p, n)
}

func (c *dllConn) lastSendID() (uint32, error) {
	if c.a.procGetLastSentPacketID == nil {
		return 0, errNoSendID
	}

	var id uint32

	r, _, _ := c.a.procGetLastSentPacketID.Call(c.handle, uintptr(unsafe.Pointer(&id)))

	return id, hr(r)
}

func (c *dllConn) wait() {
	const ms = uint32(maxWait / time.Millisecond)

	_, _ = syscall.WaitForSingleObject(c.event, ms)
}

func (c *dllConn) close() {
	_, _, _ = c.a.procClose.Call(c.handle)
	_ = syscall.CloseHandle(c.event)
}
