package win

import (
	"encoding/binary"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// The input box's layout, as an in-memory DLGTEMPLATE, which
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
// and Esc, the text and the prompt.
const (
	idOK     = 1
	idCancel = 2
	idText   = 100
	idPrompt = 101
)

// The input box's size and its controls' places, in dialog units.
const (
	boxWidth     = 280
	boxHeight    = 96
	margin       = 7
	promptHeight = 44
	textTop      = margin + promptHeight + 4
	textHeight   = 14
	buttonTop    = textTop + textHeight + 7
	buttonWidth  = 50
	buttonHeight = 14
	buttonGap    = 4
	okLeft       = boxWidth - margin - 2*buttonWidth - buttonGap
)

// PromptRoom is about how many characters the prompt shows: dialog units
// are a quarter of the font's average character wide and an eighth of
// it high, and some of each line goes as it wraps at a word.
const PromptRoom = promptHeight / lineUnits * (boxWidth - 2*margin) / charUnits * wrapPercent / 100

// Dialog units per line and per average character, and how much of a
// line wrapping at words fills, in percent.
const (
	lineUnits   = 8
	charUnits   = 4
	wrapPercent = 80
)

// inputItems is how many controls the input box has.
const inputItems = 4

// dialogItem is a control of the template: a DLGITEMTEMPLATE, its class
// as a predefined atom, and its text.
type dialogItem struct {
	text                string
	style               uint32
	x, y, width, height uint16
	id                  uint16
	class               uint16
}

// inputTemplate is the input box's template: the prompt, the text, OK and
// Cancel. secret hides the text typed, e.g. a key.
func inputTemplate(title, prompt string, secret bool) []byte {
	text := uint32(wsChild | wsVisible | wsBorder | wsTabStop | esAutoHScroll)
	if secret {
		text |= esPassword
	}

	const button = wsChild | wsVisible | wsTabStop

	return dialogTemplate(title, boxWidth, boxHeight, []dialogItem{
		{
			text: prompt, style: wsChild | wsVisible | ssLeft | ssNoPrefix,
			x: margin, y: margin, width: boxWidth - 2*margin, height: promptHeight,
			id: idPrompt, class: classStatic,
		},
		{
			text: "", style: text,
			x: margin, y: textTop, width: boxWidth - 2*margin, height: textHeight,
			id: idText, class: classEdit,
		},
		{
			text: "OK", style: button | bsDefPush,
			x: okLeft, y: buttonTop, width: buttonWidth, height: buttonHeight,
			id: idOK, class: classButton,
		},
		{
			text: "Cancel", style: button,
			x: okLeft + buttonWidth + buttonGap, y: buttonTop, width: buttonWidth,
			height: buttonHeight, id: idCancel, class: classButton,
		},
	})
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
