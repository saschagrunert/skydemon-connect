// Package tray is the Windows user interface: a notification area icon
// showing the feed status, with a menu for "File on VATSIM" and "Plan in
// SimBrief", each with a submenu of the routes of a multi-route file,
// "Import latest SimBrief plan", "Check SimBrief now", "Save route for
// MSFS", the settings window, "Check for updates now", the log, the help
// and quitting. What it shows, and when, is portable and tested on any
// OS; the Win32 calls it makes, all through internal/win, are behind an
// interface.
package tray
