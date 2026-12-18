//go:build windows

package win

import (
	"errors"
	"fmt"
	"image"
	"unsafe"
)

var (
	gdi32 = SystemDLL("gdi32.dll")

	procCreateIconIndirect     = user32.NewProc("CreateIconIndirect")
	procDestroyIcon            = user32.NewProc("DestroyIcon")
	procGetSystemMetrics       = user32.NewProc("GetSystemMetrics")
	procGetDpiForWindow        = user32.NewProc("GetDpiForWindow")
	procGetSystemMetricsForDpi = user32.NewProc("GetSystemMetricsForDpi")
	procCreateDIBSection       = gdi32.NewProc("CreateDIBSection")
	procCreateBitmap           = gdi32.NewProc("CreateBitmap")
	procDeleteObject           = gdi32.NewProc("DeleteObject")
)

const (
	smCxSmIcon       = 49
	bitmapHeaderSize = 40
	bitsPerPixel     = 32
	bitsPerMaskWord  = 16
	bytesPerMaskWord = 2
)

type bitmapInfoHeader struct {
	Size          uint32
	Width         int32
	Height        int32
	Planes        uint16
	BitCount      uint16
	Compression   uint32
	SizeImage     uint32
	XPelsPerMeter int32
	YPelsPerMeter int32
	ClrUsed       uint32
	ClrImportant  uint32
	_             [4]byte // bmiColors[1]
}

type iconInfo struct {
	FIcon    int32
	XHotspot uint32
	YHotspot uint32
	HbmMask  uintptr
	HbmColor uintptr
}

// Compile-time layout checks against the Windows SDK sizes on amd64.
var (
	// BITMAPINFO: the 40-byte header and one bmiColors entry.
	_ [44]byte = [unsafe.Sizeof(bitmapInfoHeader{})]byte{}
	_ [32]byte = [unsafe.Sizeof(iconInfo{})]byte{}
)

var errIconSize = errors.New("icon: not square")

// deleteObject frees a GDI object.
func deleteObject(h uintptr) { _, _, _ = procDeleteObject.Call(h) }

// MakeIcon turns a size×size image into an HICON with real alpha, which
// DestroyIcon frees.
func MakeIcon(img *image.NRGBA) (uintptr, error) {
	b := img.Bounds()
	if b.Dx() != b.Dy() {
		return 0, fmt.Errorf("%w: %v", errIconSize, b.Size())
	}

	size := b.Dx()

	header := bitmapInfoHeader{
		Size:     bitmapHeaderSize,
		Width:    int32(size),  //nolint:gosec // icon sizes are small
		Height:   -int32(size), //nolint:gosec // see above; negative: top-down
		Planes:   1,
		BitCount: bitsPerPixel,
	}

	var bits unsafe.Pointer

	color, _, err := procCreateDIBSection.Call(0, uintptr(unsafe.Pointer(&header)), 0,
		uintptr(unsafe.Pointer(&bits)), 0, 0)
	if color == 0 {
		return 0, fmt.Errorf("CreateDIBSection: %w", err)
	}
	defer deleteObject(color)

	// A 32-bit DIB is BGRA, top-down here; the image is RGBA, both with
	// straight alpha.
	dib := unsafe.Slice((*byte)(bits), len(img.Pix))
	for i := 0; i+3 < len(img.Pix); i += 4 {
		dib[i], dib[i+1], dib[i+2], dib[i+3] = img.Pix[i+2], img.Pix[i+1], img.Pix[i], img.Pix[i+3]
	}

	mask := make([]byte, (size+bitsPerMaskWord-1)/bitsPerMaskWord*bytesPerMaskWord*size)

	hmask, _, err := procCreateBitmap.Call(
		uintptr(size),
		uintptr(size),
		1,
		1,
		uintptr(unsafe.Pointer(&mask[0])),
	)
	if hmask == 0 {
		return 0, fmt.Errorf("CreateBitmap: %w", err)
	}
	defer deleteObject(hmask)

	ii := iconInfo{FIcon: 1, HbmMask: hmask, HbmColor: color}

	h, _, err := procCreateIconIndirect.Call(uintptr(unsafe.Pointer(&ii)))
	if h == 0 {
		return 0, fmt.Errorf("CreateIconIndirect: %w", err)
	}

	return h, nil
}

// DestroyIcon frees the icon h, of MakeIcon.
func DestroyIcon(h uintptr) { _, _, _ = procDestroyIcon.Call(h) }

// SmallIconSize is the size of a small icon, e.g. a notification area
// icon's, at the scaling of the monitor of the window hwnd, or of the
// system's where Windows can't tell the window's; 0 if unknown.
func SmallIconSize(hwnd uintptr) int {
	if procGetDpiForWindow.Find() == nil && procGetSystemMetricsForDpi.Find() == nil {
		dpi, _, _ := procGetDpiForWindow.Call(hwnd)
		if dpi != 0 {
			size, _, _ := procGetSystemMetricsForDpi.Call(smCxSmIcon, dpi)
			if size != 0 {
				return int(size)
			}
		}
	}

	size, _, _ := procGetSystemMetrics.Call(smCxSmIcon)

	return int(size)
}
