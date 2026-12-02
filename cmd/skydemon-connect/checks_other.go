//go:build !windows

package main

// msfsUnreachable: MSFS runs on Windows only.
func msfsUnreachable() bool { return false }

// gtnOwnerCheck: files have owners of Windows' only on Windows.
func gtnOwnerCheck() func(path string) (bool, error) { return nil }
