// Package tray is the Windows user interface: a notification area icon
// showing the feed status, with a menu for "File on VATSIM", "Plan in
// SimBrief", "Import latest SimBrief plan", "Save route for MSFS", the
// settings window, "Check for updates now", the log and quitting. What it
// shows, and when, is portable and tested on any OS; the Win32 calls it
// makes, all through internal/win, are behind an interface.
package tray
