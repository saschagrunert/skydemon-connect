// Package tray is the Windows user interface: a notification area icon
// showing the feed status, with a menu for "File on VATSIM", "Plan in
// SimBrief", "Import latest SimBrief plan", "Save route for MSFS", "Start
// with MSFS", the settings, the updates, the log and quitting. What it
// shows, and when, is portable and tested on any OS; the plain Win32
// calls it makes, without cgo, are behind an interface.
package tray
