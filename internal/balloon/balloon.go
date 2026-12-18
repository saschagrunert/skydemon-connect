// Package balloon is a balloon of the tray icon, apart from the tray, so
// that what tells the pilot something in one, e.g. the SimBrief import,
// needn't depend on the user interface.
package balloon

// Balloon is a balloon to show, see tray.Options.Balloons: Title and
// Text, with a warning's icon with Warning, which is logged too. A click
// on it calls Show, if set, e.g. to show a file saved in Explorer, whose
// error a box tells.
type Balloon struct {
	Title, Text string
	Warning     bool
	Show        func() error
}

// MaxText is the size of NOTIFYICONDATAW's szInfo, with its NUL: a
// balloon's text is shorter, counted in bytes to be safe.
const MaxText = 256
