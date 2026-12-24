//go:build js && wasm

package main

import (
	"os"
	"slices"
	"strings"
	"syscall/js"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// exampleFile is a file of the page's example.
func exampleFile(t *testing.T, name string) []byte {
	t.Helper()

	b, err := os.ReadFile("../../internal/webplan/testdata/example/" + name)
	if err != nil {
		t.Fatal(err)
	}

	return b
}

// jsBytes is b as the page has a file.
func jsBytes(b []byte) js.Value {
	out := js.Global().Get("Uint8Array").New(len(b))
	js.CopyBytesToJS(out, b)

	return out
}

// The page's one function answers in JSON, takes a file's bytes, and never
// throws, whatever it is given.
func TestPublish(t *testing.T) {
	t.Parallel()

	publish(webplan.New("v1.2.3"))

	planner := js.Global().Get("planner")
	bytes := jsBytes(exampleFile(t, "airports.txt"))
	bigInt := js.Global().Get("BigInt").Invoke(1)

	for name, tc := range map[string]struct {
		args []any
		want string
	}{
		"JSON":           {[]any{"version", "{}"}, `{"version":"v1.2.3"}`},
		"bytes":          {[]any{"airports", "{}", bytes}, `{"count":2,`},
		"no bytes":       {[]any{"airports", "{}"}, `{"error":{"code":"damaged",`},
		"other bytes":    {[]any{"airports", "{}", "airports"}, `{"error":{"code":"damaged",`},
		"no such call":   {[]any{"fly", "{}"}, `{"error":{"code":"bad-call",`},
		"no JSON":        {[]any{"version"}, `{"error":{"code":"bad-call",`},
		"nothing at all": {nil, `{"error":{"code":"bad-call",`},
		"numbers":        {[]any{1, 2, 3}, `{"error":{"code":"bad-call",`},
		"a BigInt":       {[]any{"version", bigInt}, `{"error":{"code":"bad-call",`},
		"BigInts":        {[]any{bigInt, bigInt, bigInt}, `{"error":{"code":"bad-call",`},
		"other content":  {[]any{"airports", "{}", bigInt}, `{"error":{"code":"damaged",`},
	} {
		got := planner.Call("call", tc.args...)
		if text := got.Get("json").String(); !strings.HasPrefix(text, tc.want) ||
			!got.Get("bytes").IsUndefined() {
			t.Errorf("%s: %s, want %s", name, text, tc.want)
		}
	}
}

// Of a file that is too large only as much is taken as tells that.
func TestContentCut(t *testing.T) {
	t.Parallel()

	const answer = `{"fetch":{"status":"Success"}`

	large := js.Global().Get("Uint8Array").New(webplan.MaxFile + 100)
	js.CopyBytesToJS(large, []byte(answer))

	if got := content(large); len(got) != webplan.MaxFile+1 || string(got[:len(answer)]) != answer {
		t.Errorf("%d bytes", len(got))
	}

	got, ok := call(webplan.New("v1.2.3"), []js.Value{
		js.ValueOf("open"), js.ValueOf(`{"name":"plan.json"}`), large,
	}).(js.Value)
	if text := got.Get("json").String(); !ok || !strings.HasPrefix(text,
		`{"error":{"code":"too-large",`) {
		t.Errorf("answered %s", text)
	}
}

// A file made for the page comes out as it is, byte by byte.
func TestPublishBytes(t *testing.T) {
	t.Parallel()

	const name = "Diamond DA40D (D-EXXX).aircraft"

	planner := webplan.New("v1.2.3")
	file := exampleFile(t, name)
	parse := func(answer any) js.Value {
		out, ok := answer.(js.Value)
		if !ok {
			t.Fatalf("%T", answer)
		}

		return out
	}

	opened := parse(call(planner, []js.Value{
		js.ValueOf("open"), js.ValueOf(`{"name":"` + name + `"}`), jsBytes(file),
	}))
	id := js.Global().Get("JSON").Call("parse", opened.Get("json")).
		Get("file").Get("aircraft").String()

	kept := parse(call(planner, []js.Value{
		js.ValueOf("keep"), js.ValueOf(`{"aircraft":"` + id + `"}`),
	}))
	if got := content(kept.Get("bytes")); !slices.Equal(got, file) {
		t.Errorf("%s: %d bytes, want %d", kept.Get("json").String(), len(got), len(file))
	}
}
