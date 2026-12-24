package webplan

import (
	"bytes"
	"testing"
)

// Two files are the same by their outlines only where all that a program
// reads of them is, however it is written.
func TestOutline(t *testing.T) {
	t.Parallel()

	const file = `<A><Route Level="1" Name="&amp;"><B/>one<!-- two --></Route></A>`

	read := func(text string) []byte {
		out, err := outline([]byte(text), all)
		if err != nil {
			t.Fatalf("%s: %v", text, err)
		}

		return out
	}

	want := read(file)

	for _, same := range []string{
		`<?xml version="1.0"?><A>  <Route Name='&#38;' Level="1"><B></B> one <!-- two --></Route></A>` +
			`<!-- after -->`,
		`<x:A xmlns:x="y"><x:PrimaryRoute Level="1" Name="&amp;"><B/>one<!-- two --></x:PrimaryRoute>` +
			`</x:A>`,
	} {
		if got := read(same); !bytes.Equal(got, want) {
			t.Errorf("%s: %s, want %s", same, got, want)
		}
	}

	for _, other := range []string{
		`<A><Route Level="1" Name="&amp;"><C/>one<!-- two --></Route></A>`,
		`<A><Route Level="1" Name="&amp;"><B/>on<!-- two --></Route></A>`,
		`<A><Route Level="1" Name="&amp;"><B/><!-- two --></Route></A>`,
		`<A><Route Level="1" Name="&amp;"><B/>one</Route></A>`,
		`<A><Route Level="2" Name="&amp;"><B/>one<!-- two --></Route></A>`,
		`<A><Route Name="&amp;"><B/>one<!-- two --></Route></A>`,
		`<A><Route Level="1" Name="&amp;"/><B/>one<!-- two --></A>`,
	} {
		if got := read(other); bytes.Equal(got, want) {
			t.Errorf("%s is the same: %s", other, got)
		}
	}
}
