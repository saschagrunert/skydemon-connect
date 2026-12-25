//go:build windows

package win

import (
	"os"
	"runtime"
	"strconv"
	"testing"
)

func probeRaw(hwnd uintptr, on bool) {
	where := hwndNoTopmost
	if on {
		where = hwndTopmost
	}

	_, _, _ = procSetWindowPos.Call(hwnd, where, 0, 0, 0, 0, onlyOrder)
}

func TestProbeKinds(t *testing.T) {
	t.Parallel()

	for _, kind := range []string{"hidden", "shown", "shown once"} {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			runtime.LockOSThread()

			defer runtime.UnlockOSThread()

			hwnd, err := HiddenWindow("Probe"+kind+strconv.Itoa(os.Getpid()), "Probe", DefWindowProc)
			if err != nil {
				t.Fatal(err)
			}

			defer DestroyWindow(hwnd)

			if kind != "hidden" {
				_, _, _ = procSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, onlyOrder|0x40)
			}

			if kind == "shown once" {
				_, _, _ = procSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, onlyOrder|0x80)
			}

			bad := 0

			for range 20 {
				probeRaw(hwnd, true)

				if !OnTop(hwnd) {
					bad++
				}

				probeRaw(hwnd, false)

				if OnTop(hwnd) {
					bad++
				}
			}

			t.Logf("PROBE %s: ignored any %v", kind, bad > 0)
		})
	}
}
