//go:build js && wasm

// Command web is the Go part of the planner's page: internal/webplan as
// WebAssembly, which the page starts with Go's wasm_exec.js. It sets one
// global, planner, with one function, call, see web/planner.d.ts, and then
// waits for the page's calls until the page is closed.
package main

import (
	"os"
	"syscall/js"

	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

func main() {
	// The version is the page's to say, see web/page/planner.js: built in, as
	// cmd/skydemon-connect's, it would make another file of each commit, for
	// every browser to load again.
	version := "dev"
	if len(os.Args) > 1 {
		version = os.Args[1]
	}

	publish(webplan.New(version))

	select {}
}

// publish sets the global planner of p.
func publish(p *webplan.Planner) {
	object := js.Global().Get("Object").New()
	object.Set("call", js.FuncOf(func(_ js.Value, args []js.Value) any { return call(p, args) }))
	js.Global().Set("planner", object)
}

// The arguments of the page's call, and how many there are at most.
const (
	argName = iota
	argJSON
	argBytes
	argCount
)

// call answers planner.call(name, arg, bytes). An argument that is missing,
// or of another type, is one the call doesn't take, which it then says.
func call(p *webplan.Planner, args []js.Value) any {
	var given [argCount]js.Value

	copy(given[:], args)

	answer, file := p.Call(text(given[argName]), []byte(text(given[argJSON])),
		content(given[argBytes]))

	out := js.Global().Get("Object").New()
	out.Set("json", string(answer))

	if file != nil {
		bytes := js.Global().Get("Uint8Array").New(len(file))
		js.CopyBytesToJS(bytes, file)
		out.Set("bytes", bytes)
	}

	return out
}

// text is a JavaScript string, "" for anything else: also for a BigInt, for
// which Go has no type but a panic, and that would end the program.
func text(v js.Value) string {
	defer func() { _ = recover() }()

	if v.Type() != js.TypeString {
		return ""
	}

	return v.String()
}

// content is a copy of a Uint8Array, nil for anything else: of a file larger
// than any that is read, e.g. a video dropped on the page, only so much that
// it is told as too large.
func content(v js.Value) []byte {
	if !v.InstanceOf(js.Global().Get("Uint8Array")) {
		return nil
	}

	out := make([]byte, min(v.Length(), webplan.MaxFile+1))
	js.CopyBytesToGo(out, v)

	return out
}
