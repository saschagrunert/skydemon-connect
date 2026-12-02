// Package win holds the process-wide Windows helpers, used both with the
// tray and in console mode: message boxes, the hidden windows, their
// message loop and the session's end, the single-instance check, the
// console window, the DLL search restriction, watching MSFS's process and
// opening files and URLs. It uses plain Win32 calls, without cgo.
package win
