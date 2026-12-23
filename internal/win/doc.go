// Package win holds the process-wide Windows helpers, used both with the
// tray and in console mode: message boxes, forms and file dialogs, the
// hidden windows, their message loop, timers and the session's end, the
// notification area icon, its menu and icons, the single-instance check,
// the console window, the DLL search restriction, whether this process
// or MSFS runs as administrator, watching MSFS's process, the known
// folders and long and final paths, start at logon, who else may change
// a file or folder by its owner and access list, the Windows session of
// a local TCP connection's process, the processes' open UDP ports, and
// opening files and URLs. It uses plain Win32 calls, without cgo.
package win
