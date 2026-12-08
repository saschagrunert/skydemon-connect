package win

import (
	"encoding/binary"
	"testing"
	"unicode/utf16"
)

// parsedItem is a control read back from a template.
type parsedItem struct {
	text           string
	style          uint32
	id, class      uint16
	x, y, wide, hi uint16
}

// parseTemplate reads a DLGTEMPLATE back, checking that each item starts
// on a 32-bit boundary, as Windows wants it: its style, title, font and
// items.
func parseTemplate(t *testing.T, b []byte) (uint32, string, string, []parsedItem) {
	t.Helper()

	p := parseSized(t, b)
	if p.width != boxWidth || p.height != boxHeight {
		t.Errorf("size %d×%d", p.width, p.height)
	}

	return p.style, p.title, p.font, p.items
}

// parsed is a template read back.
type parsed struct {
	title, font   string
	items         []parsedItem
	style         uint32
	width, height uint16
}

// parseSized is parseTemplate, also of the box's size, unchecked.
func parseSized(t *testing.T, b []byte) parsed {
	t.Helper()

	order := binary.LittleEndian
	pos := 0

	word := func() uint16 {
		v := order.Uint16(b[pos:])
		pos += 2

		return v
	}
	dword := func() uint32 {
		v := order.Uint32(b[pos:])
		pos += 4

		return v
	}
	str := func() string {
		var u []uint16

		for w := word(); w != 0; w = word() {
			u = append(u, w)
		}

		return string(utf16.Decode(u))
	}

	style := dword()
	_ = dword() // extended style
	count := word()
	_, _ = word(), word() // x, y

	width, height := word(), word()

	if menu, class := word(), word(); menu != 0 || class != 0 {
		t.Errorf("menu %d, class %d", menu, class)
	}

	title := str()

	if points := word(); points != dialogPoints {
		t.Errorf("font size %d", points)
	}

	font := str()
	items := make([]parsedItem, count)

	for i := range items {
		if pos%4 == 2 {
			pos += 2
		}

		if pos%4 != 0 {
			t.Fatalf("item %d at %d, not 32-bit aligned", i, pos)
		}

		item := &items[i]
		item.style = dword()
		_ = dword()
		item.x, item.y, item.wide, item.hi, item.id = word(), word(), word(), word(), word()

		if atom := word(); atom != atomFollows {
			t.Fatalf("item %d: class not an atom: %x", i, atom)
		}

		item.class = word()
		item.text = str()

		if extra := word(); extra != 0 {
			t.Errorf("item %d: %d bytes of creation data", i, extra)
		}
	}

	if pos != len(b) {
		t.Errorf("%d bytes left over", len(b)-pos)
	}

	return parsed{
		title: title, font: font, items: items, style: style, width: width, height: height,
	}
}

// The template holds the box: its title and font, the prompt, the text,
// hidden when secret, OK as the default button and Cancel, each inside
// the box.
func TestInputTemplate(t *testing.T) {
	t.Parallel()

	for _, secret := range []bool{false, true} {
		style, title, font, items := parseTemplate(t,
			inputTemplate("Send to a tablet", "The tablet's address, e.g. 192.168.1.23:", secret))

		if style&dsSetFont == 0 || style&dsModalFrame == 0 || title != "Send to a tablet" ||
			font != dialogFont {
			t.Errorf("style %x, title %q, font %q", style, title, font)
		}

		if len(items) != inputItems {
			t.Fatalf("%d items", len(items))
		}

		want := []struct {
			text      string
			id, class uint16
		}{
			{"The tablet's address, e.g. 192.168.1.23:", idPrompt, classStatic},
			{"", idText, classEdit},
			{"OK", idOK, classButton},
			{"Cancel", idCancel, classButton},
		}

		for i, item := range items {
			if item.text != want[i].text || item.id != want[i].id || item.class != want[i].class {
				t.Errorf("item %d: %+v, want %+v", i, item, want[i])
			}

			if item.x+item.wide > boxWidth || item.y+item.hi > boxHeight {
				t.Errorf("item %d outside the box: %+v", i, item)
			}
		}

		if hidden := items[1].style&esPassword != 0; hidden != secret {
			t.Errorf("secret %v: text hidden %v", secret, hidden)
		}

		if items[2].style&bsDefPush == 0 || items[1].style&wsTabStop == 0 {
			t.Errorf("OK %x, text %x", items[2].style, items[1].style)
		}
	}
}

// textError is an error of its text.
type textError string

func (e textError) Error() string { return string(e) }

// After a text of its own, an error ends in one full stop, as it is
// otherwise, e.g. Windows' messages, which end in one already.
func TestFullStop(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ in, want string }{
		{"The system cannot find the file specified.", "The system cannot find the file specified."},
		{"no browser", "no browser."},
	} {
		if got := FullStop(textError(tc.in)); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSentence(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ in, want string }{
		{"no browser", "No browser."},
		{"not an IP address.", "Not an IP address."},
		{"ünter", "Ünter."},
		{"-udp: wrong", "-udp: wrong."},
	} {
		if got := Sentence(textError(tc.in)); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.in, got, tc.want)
		}
	}
}
