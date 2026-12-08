package win

import (
	"encoding/binary"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// A dialog's layout, as an in-memory DLGTEMPLATE, which
// DialogBoxIndirectParam turns into a dialog: built here, without a
// resource file, and tested on any OS. Sizes are in dialog units, which
// Windows scales with the font and, as the exe is per-monitor DPI aware,
// with the monitor's scaling.

// Window and control styles of the template.
const (
	wsPopup         = 0x80000000
	wsChild         = 0x40000000
	wsVisible       = 0x10000000
	wsCaption       = 0x00C00000
	wsBorder        = 0x00800000
	wsSysMenu       = 0x00080000
	wsTabStop       = 0x00010000
	wsExTopmost     = 0x00000008
	dsSetFont       = 0x0040
	dsModalFrame    = 0x0080
	dsSetForeground = 0x0200
	dsCenter        = 0x0800
	esAutoHScroll   = 0x0080
	esPassword      = 0x0020
	bsDefPush       = 0x0001
	ssLeft          = 0x0000
	ssNoPrefix      = 0x0080
	classButton     = 0x0080
	classEdit       = 0x0081
	classStatic     = 0x0082
	atomFollows     = 0xFFFF
	dialogPoints    = 9
	dialogFont      = "Segoe UI"
)

// Control IDs: IDOK and IDCANCEL, which the dialog manager sends for Enter
// and Esc.
const (
	idOK     = 1
	idCancel = 2
)

// The size of OK and Cancel, and the gap between them, in dialog units.
const (
	buttonWidth  = 50
	buttonHeight = 14
	buttonGap    = 4
)

// Dialog units per line and per average character: a quarter of the
// font's average character wide and an eighth of it high, and how much
// of a line wrapping at words fills, in percent.
const (
	lineUnits   = 8
	charUnits   = 4
	wrapPercent = 80
)

// dialogItem is a control of the template: a DLGITEMTEMPLATE, its class
// as a predefined atom, and its text.
type dialogItem struct {
	text                string
	style               uint32
	x, y, width, height uint16
	id                  uint16
	class               uint16
}

// dialogTemplate is the DLGTEMPLATE of a modal box of width by height
// with items, little-endian: the box's header, its title and font, and
// each item's DLGITEMTEMPLATE, which starts on a 32-bit boundary.
func dialogTemplate(title string, width, height uint16, items []dialogItem) []byte {
	order := binary.LittleEndian

	var b []byte

	words := func(v ...uint16) {
		for _, w := range v {
			b = order.AppendUint16(b, w)
		}
	}
	str := func(s string) {
		words(utf16.Encode([]rune(s))...)
		words(0)
	}

	b = order.AppendUint32(b,
		wsPopup|wsCaption|wsSysMenu|dsModalFrame|dsSetFont|dsSetForeground|dsCenter)
	b = order.AppendUint32(b, wsExTopmost)

	words(uint16(len(items)), 0, 0, width, height) //nolint:gosec // a few dozen controls
	// No menu, the default dialog class.
	words(0, 0)
	str(title)
	words(dialogPoints)
	str(dialogFont)

	for _, item := range items {
		if len(b)%4 != 0 {
			words(0)
		}

		b = order.AppendUint32(b, item.style)
		b = order.AppendUint32(b, 0)

		words(item.x, item.y, item.width, item.height, item.id, atomFollows, item.class)
		str(item.text)
		// No creation data.
		words(0)
	}

	return b
}

// Sentence is err as a box shows it: a sentence, capitalised, with a full
// stop, where errors have neither.
func Sentence(err error) string {
	text := FullStop(err)
	r, n := utf8.DecodeRuneInString(text)

	return string(unicode.ToUpper(r)) + text[n:]
}

// FullStop is err's text with one full stop at its end, to follow a text
// of its own, e.g. "Couldn't save the plan: " + FullStop(err).
func FullStop(err error) string { return strings.TrimRight(err.Error(), ".") + "." }
