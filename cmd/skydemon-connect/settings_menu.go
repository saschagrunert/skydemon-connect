package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// The tray's Settings submenu.

// Settings texts.
const (
	// restartText says how a setting that needs a restart applies.
	restartText = "It applies once SkyDemonConnect starts again: Quit and start it, " +
		"or restart MSFS if MSFS starts it."
	// noFolderText greys the items out without appDir.
	noFolderText = "no folder for settings"
	// fromEntryText greys out an item whose option MSFS's entry gave.
	fromEntryText = "set in MSFS's entry: click Start with MSFS"
	// udpOffText ends the tablet's prompt while the settings turn UDP off.
	udpOffText = " UDP is off now: leave the field empty to keep it so."
	// thisPC is where SkyDemon on this PC listens, which a tablet's
	// address comes with.
	thisPC = "127.0.0.1"
	// keyShown is how many of the openAIP key's last characters a
	// confirmation shows, of a key at least keyHidden longer.
	keyShown  = 4
	keyHidden = 8
)

var (
	errTabletAuto = errors.New("don't add a tablet to auto: it then gets every position " +
		"twice; give the tablet alone, or leave the field empty for auto")
	errNoTarget  = errors.New("give the tablet's IP address or host name")
	errNotFull   = errors.New(`give the folder's full path, e.g. D:\SkyDemon\Routes`)
	errNotAnAddr = errors.New("isn't an IP address or host name, e.g. 192.168.1.23")
)

// items are the Settings submenu's items, of the settings file now. Why
// it can't be read is logged once, not each time the menu opens, and
// told by Open settings file.
func (s *liveSettings) items() []tray.Setting {
	now, values, err := s.current()
	s.logReadErr(err)

	return []tray.Setting{
		s.tabletItem(values),
		s.trafficItem(&now),
		s.routesItem(&now),
		s.folderItem(values),
		s.simbriefItem(),
		s.openAIPItem(),
		s.fileItem(err),
	}
}

// logReadErr logs err, of reading the settings, unless it was the last
// logged: once again only after another, or after none.
func (s *liveSettings) logReadErr(err error) {
	msg := ""
	if err != nil {
		msg = err.Error()
	}

	s.mu.Lock()
	changed := msg != s.readErr
	s.readErr = msg
	s.mu.Unlock()

	if changed && err != nil {
		s.l.Printf("settings: %v", err)
	}
}

// off is why the item of the option name is greyed out, "" for none: the
// option was given at the start, e.g. by MSFS's entry of an older
// version, which a click on Start with MSFS moves into the settings, or
// there is no folder for settings.
func (s *liveSettings) off(name string) string {
	switch {
	case s.dir == "":
		return noFolderText
	case name == "" || !s.started.given[name]:
		return ""
	case s.started.auto:
		return fromEntryText
	}

	return "-" + name + " given at start"
}

// whenText is text, what changed, and when it applies: at once when live,
// else restartText. The balloon cuts what doesn't fit: text is cut short
// instead, e.g. a long folder's, so that restartText is told whole.
func whenText(text string, live bool) string {
	tail := "."
	if !live {
		tail = ". " + restartText
	}

	return balloonCut(text, tray.MaxBalloon-1-len(tail)) + tail
}

// balloonCut is text, cut to n bytes with an ellipsis if longer: a
// balloon's bytes, see tray.MaxBalloon, never fewer than its UTF-16
// units.
func balloonCut(text string, n int) string {
	const ellipsis = "…"

	if len(text) <= n {
		return text
	}

	cut := 0

	for i := range text {
		if i > n-len(ellipsis) {
			break
		}

		cut = i
	}

	return text[:cut] + ellipsis
}

// tabletPrompt asks for the tablet's address.
const tabletPrompt = "The IP address or host name of the tablet or phone with SkyDemon, " +
	"e.g. 192.168.1.23: positions then go to it and to this PC only. " +
	"Leave it empty to send to this PC and every local network again (auto)."

// tabletItem is Send to a tablet…: the tablet's address, alone with this
// PC, else auto. While the settings turn UDP off, with -com, an empty
// field keeps it off.
func (s *liveSettings) tabletItem(values map[string]string) tray.Setting {
	saved, has := values["udp"]
	udpOff := has && strings.TrimSpace(saved) == ""

	prompt, check := tabletPrompt, checkTablet
	if udpOff {
		prompt += udpOffText
		check = func(text string) error {
			if text == "" {
				return nil
			}

			return checkTablet(text)
		}
	}

	return tray.Setting{
		Text: "Send to a tablet…",
		Off:  s.off("udp"),
		Ask: &tray.Ask{
			Title:  "Send to a tablet",
			Prompt: prompt,
			Text:   tabletOf(saved),
			Check:  check,
		},
		Change: func(text string) (string, error) {
			if udpOff && text == "" {
				return "UDP stays off.", nil
			}

			value := udpFor(text)

			err := s.save(setting{name: "udp", value: value, remove: value == targets.Auto})
			if err != nil {
				return "", err
			}

			return whenText(sendingText(text), s.applyUDP(value)), nil
		},
	}
}

// applyUDP sends to value, a -udp checked, from now on, and reports
// whether it could: not with UDP off at the start.
func (s *liveSettings) applyUDP(value string) bool {
	if s.useUDP == nil {
		return false
	}

	spec, err := targets.Parse(value, foreflight.Port)
	if err != nil {
		s.l.Printf("settings: udp=%s: %v", value, err)

		return false
	}

	s.useUDP(spec)

	return true
}

// sendingText says where positions go, to the tablet text, see udpFor.
func sendingText(text string) string {
	value := udpFor(text)

	switch {
	case value == targets.Auto:
		return "Sending to this PC and every local network"
	case isThisPC(value):
		return "Sending to this PC only"
	case value == strings.TrimSpace(text):
		return "Sending to " + value
	}

	return "Sending to " + strings.TrimSpace(text) + " and this PC"
}

// udpFor is the -udp of the tablet text typed: auto without one, this PC
// and the tablet with one, this PC alone for it, a list, e.g. with ports,
// as it is.
func udpFor(text string) string {
	text = strings.TrimSpace(text)

	switch {
	case text == "":
		return targets.Auto
	case strings.Contains(text, ",") || isAuto(text) || isThisPC(text):
		return text
	}

	return thisPC + "," + text
}

// tabletOf is the tablet's address of a -udp value, as udpFor makes it,
// "" for auto, and the value as it is otherwise.
func tabletOf(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || isAuto(value) {
		return ""
	}

	first, rest, ok := strings.Cut(value, ",")
	first = strings.TrimSpace(first)

	if ok && !strings.Contains(rest, ",") && isThisPC(first) {
		return strings.TrimSpace(rest)
	}

	return value
}

// isThisPC reports whether a -udp target is this PC's address, with the
// port or without.
func isThisPC(target string) bool {
	return target == thisPC || target == thisPC+":"+strconv.Itoa(foreflight.Port)
}

// isAuto reports whether a -udp target is auto, with a port or not.
func isAuto(target string) bool {
	t := strings.ToLower(strings.TrimSpace(target))

	return t == targets.Auto || strings.HasPrefix(t, targets.Auto+":")
}

// checkTablet says what is wrong with the tablet text typed, nil for
// nothing: auto may not come with others, as the tablet would get every
// position twice, and the list must send somewhere.
func checkTablet(text string) error {
	value := udpFor(text)

	list := strings.Split(value, ",")
	if len(list) > 1 && slices.ContainsFunc(list, isAuto) {
		return errTabletAuto
	}

	spec, err := targets.Parse(value, foreflight.Port)
	if err != nil {
		return fmt.Errorf("%q %w", strings.TrimSpace(text), errNotAnAddr)
	}

	if spec.Empty() {
		return errNoTarget
	}

	return nil
}

// trafficItem is Send traffic, on or off at once, while the app asks MSFS
// for it.
func (s *liveSettings) trafficItem(now *config) tray.Setting {
	off := s.off("no-traffic")

	switch {
	case off != "":
	case s.started.testTraffic:
		off = "-test-traffic given at start"
	case s.started.spec.Empty():
		off = "UDP is off"
	}

	sending := !now.noTraffic

	return tray.Setting{
		Text:    "Send traffic",
		Off:     off,
		Checked: sending,
		Change: func(string) (string, error) {
			err := s.save(setting{name: "no-traffic", value: trueValue, remove: !sending})
			if err != nil {
				return "", err
			}

			if s.useTraffic != nil {
				s.useTraffic(!sending)
				s.l.Printf("settings: traffic %s", onOff(!sending))
			}

			text := "Sending the aircraft around yours"
			if sending {
				text = "Not sending the aircraft around yours"
			}

			return whenText(text, s.useTraffic != nil), nil
		},
	}
}

// routesItem is SkyDemon routes, from the next start.
func (s *liveSettings) routesItem(now *config) tray.Setting {
	routes := !now.noRoute

	return tray.Setting{
		Text:    "SkyDemon routes",
		Off:     s.off("no-route"),
		Checked: routes,
		Change: func(string) (string, error) {
			err := s.save(setting{name: "no-route", value: trueValue, remove: !routes})
			if err != nil {
				return "", err
			}

			// Back to how it runs: nothing to restart for.
			return whenText("SkyDemon routes "+onOff(!routes), routes == s.started.noRoute), nil
		},
	}
}

// folderItem is SkyDemon's Routes folder…, from the next start.
func (s *liveSettings) folderItem(values map[string]string) tray.Setting {
	return tray.Setting{
		Text: "SkyDemon's Routes folder…",
		Off:  s.off("routes"),
		Ask: &tray.Ask{
			Title: "SkyDemon's Routes folder",
			Prompt: "The folder SkyDemon saves its routes to, as a full path, e.g. " +
				`D:\SkyDemon\Routes. Leave it empty for SkyDemon's own, ` +
				`SkyDemon\Routes in Documents.`,
			Text:  values["routes"],
			Check: checkFolder,
		},
		Change: func(text string) (string, error) {
			err := s.save(setting{name: "routes", value: text, remove: text == ""})
			if err != nil {
				return "", err
			}

			where := "SkyDemon's own"
			if text != "" {
				where = text
			}

			return whenText("SkyDemon's Routes folder: "+where, text == s.started.routes), nil
		},
	}
}

// checkFolder says what is wrong with a routes folder typed, nil for
// nothing: it must be a full path of a folder there, or "".
func checkFolder(text string) error {
	if text == "" {
		return nil
	}

	if !filepath.IsAbs(text) {
		return errNotFull
	}

	return isFolder(text)
}

// simbriefItem is SimBrief user…, in simbriefUserFile, which each import
// reads.
func (s *liveSettings) simbriefItem() tray.Setting {
	return tray.Setting{
		Text: "SimBrief user…",
		Off:  s.off(""),
		Ask: &tray.Ask{
			Title: "SimBrief user",
			Prompt: "Your SimBrief username, or your numeric SimBrief pilot ID, for " +
				"Import latest SimBrief plan. Leave it empty to remove it.",
			Text: s.fileLine(simbriefUserFile),
			Check: func(text string) error {
				if text == "" {
					return nil
				}

				_, err := simbrief.ParseUser(text)

				return err
			},
		},
		Change: func(text string) (string, error) {
			err := s.saveFile(simbriefUserFile, text)
			if err != nil {
				return "", err
			}

			if text == "" {
				return "SimBrief user removed.", nil
			}

			return "SimBrief user saved: Import latest SimBrief plan uses it.", nil
		},
	}
}

// openAIPItem is openAIP key…, in openAIPKeyFile, from the next start. The
// key is never logged, and a confirmation shows its end only.
func (s *liveSettings) openAIPItem() tray.Setting {
	prompt := "Your openAIP API key, from the API Clients page of your profile on " +
		"openaip.net, for the names of the route's points. Leave it empty to remove it."
	if s.getenv(openAIPKeyEnv) != "" {
		prompt += " " + openAIPKeyEnv + " is set, and goes first."
	}

	return tray.Setting{
		Text: "openAIP key…",
		Off:  s.off(""),
		Ask: &tray.Ask{
			Title:  "openAIP API key",
			Prompt: prompt,
			Text:   s.fileLine(openAIPKeyFile),
			Check: func(text string) error {
				if text != "" && !validKey(text) {
					return errBadKey
				}

				return nil
			},
			Secret: true,
		},
		Change: func(text string) (string, error) {
			err := s.saveFile(openAIPKeyFile, text)
			if err != nil {
				return "", err
			}

			if text == "" {
				return whenText("openAIP key removed", false), nil
			}

			return whenText("openAIP key saved, "+maskKey(text), false), nil
		},
	}
}

// maskKey shows a key's end only, e.g. "ending in 4f2a", and none of a
// short one.
func maskKey(key string) string {
	if len(key) < keyShown+keyHidden {
		return "hidden"
	}

	return "ending in " + key[len(key)-keyShown:]
}

// fileItem is Open settings file, made first if it isn't there, e.g. for
// -com, which has no item of its own. It tells readErr, why the file
// can't be read, so that its settings aren't used.
func (s *liveSettings) fileItem(readErr error) tray.Setting {
	text := "Open settings file"

	switch {
	case errors.Is(readErr, fileio.ErrTooBig):
		text += fmt.Sprintf(" (not used: over %d KB)", maxSettingsKB)
	case readErr != nil:
		text += " (not used: can't be read, see the log)"
	}

	return tray.Setting{
		Text: text,
		Off:  s.off(""),
		Change: func(string) (string, error) {
			path := filepath.Join(s.dir, settingsFile)

			// Also one too large opens, to be made shorter.
			_, err := os.Stat(path)
			if errors.Is(err, fs.ErrNotExist) {
				err = writeAppFile(s.dir, settingsFile, settingsHeader)
			}

			if err == nil {
				err = s.open(path)
			}

			if err != nil {
				return "", fmt.Errorf("couldn't open the settings file %s: %w", path, err)
			}

			return "", nil
		},
	}
}

// fileLine is the first line of the file name in dir, see firstLine, ""
// for none.
func (s *liveSettings) fileLine(name string) string {
	text, err := readAppFile(filepath.Join(s.dir, name))
	if err != nil {
		return ""
	}

	return firstLine(text)
}

// saveFile writes text alone to the file name in dir, or removes the
// file for "". It logs which, never the text.
func (s *liveSettings) saveFile(name, text string) error {
	var err error

	if text == "" {
		err = removeAppFile(s.dir, name)
	} else {
		err = writeAppFile(s.dir, name, text+"\r\n")
	}

	if err != nil {
		return fmt.Errorf("couldn't save %s: %w", name, err)
	}

	if text == "" {
		s.l.Printf("settings: removed %s", filepath.Join(s.dir, name))
	} else {
		s.l.Printf("settings: saved %s", filepath.Join(s.dir, name))
	}

	return nil
}
