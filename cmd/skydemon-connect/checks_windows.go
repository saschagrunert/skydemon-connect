//go:build windows

package main

import "github.com/saschagrunert/skydemon-connect/internal/win"

// msfsUnreachable reports whether MSFS runs where this copy can't reach
// it: as administrator, this copy not.
func msfsUnreachable() bool { return !win.Elevated() && win.MSFSElevated() }

// gtnOwnerCheck is what tells whether the GTN's file is the user's,
// Administrators' or SYSTEM's, see gtn.Writer.SetOwnerCheck.
func gtnOwnerCheck() func(path string) (bool, error) { return win.TrustedOwner }
