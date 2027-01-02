package main

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// Texts of Save a problem report.
const (
	// reportSavedText tells of the zip, its folder, and where the facts are,
	// see reportCopiedText and reportInZipText.
	reportSavedText = "Saved %s in %s. Attach it to your bug report on GitHub%s\n\n" +
		"The logs name your routes, your aircraft, your SimBrief plans, your tablets' " +
		"addresses and folders, which may have your name. Anyone can read a bug report, " +
		"so look through them first."
	reportCopiedText = ": what its form asks of your PC is copied, to paste there."
	reportInZipText  = "; " + reportFacts + " in it has what its form asks of your PC."
	reportFailedText = "Couldn't save the problem report: "
)

const (
	// reportFacts is the file of the report's facts in its zip.
	reportFacts = "about this PC.txt"
	// reportBase begins the name of a report's zip, before when it was made.
	reportBase = "Problem report "
	// maxReportLog is how much of a log a report takes: more than one holds,
	// but for the lines past its limit, see logfile.
	maxReportLog = 48 << 20
	// minSecret is how long what a report hides is at least: a shorter user
	// name would take words out of the log that aren't it.
	minSecret = 3
)

// logFolder is a folder of logs, and what it is called in a report.
type logFolder struct{ dir, name string }

// problemReport makes the zip of Save a problem report: all logs, and what
// GitHub's form for a bug report asks of the PC.
type problemReport struct {
	log *log.Logger
	// folders are where logs may be, and facts what the form asks.
	folders []logFolder
	facts   func() string
	// hide is text without the user's folders, see hideUserFolders, and
	// secrets are the openAIP key and the SimBrief user.
	hide    func(text string) string
	secrets func() []string
	// dir is where the zip goes, docs the Documents folder, see
	// userfolders.BlockedText, and copyText copies the facts.
	dir, docs func() (string, error)
	copyText  func(text string) error
	now       func() time.Time
}

// newProblemReport is that of the copy of exe, started with c, which logs to
// l in logPath.
func newProblemReport(
	c *config, s *liveSettings, exe, logPath string, l *log.Logger,
) *problemReport {
	return &problemReport{
		log:      l,
		folders:  logFolders(exe, logPath, appDir()),
		facts:    func() string { return pcFacts(c, s) },
		hide:     hideUserFolders,
		secrets:  func() []string { return secretsIn(appDir(), os.Getenv) },
		dir:      reportsDir,
		docs:     documentsDir,
		copyText: copyText,
		now:      time.Now,
	}
}

// logFolders are the folders a log may be in, each once: next to exe, where
// the log at logPath is, and app, the app's own, see logDirsOf.
func logFolders(exe, logPath, app string) []logFolder {
	var out []logFolder

	for _, dir := range []string{filepath.Dir(exe), filepath.Dir(logPath), app} {
		if !filepath.IsAbs(dir) ||
			slices.ContainsFunc(
				out,
				func(f logFolder) bool { return fileio.SamePath(f.dir, dir) },
			) {
			continue
		}

		name := "next to the exe"
		if app != "" && fileio.SamePath(dir, app) {
			name = "in LOCALAPPDATA"
		}

		out = append(out, logFolder{dir: dir, name: name})
	}

	return out
}

// reportsDir is where the reports go: SkyDemonConnect\Problem reports in the
// Documents folder.
func reportsDir() (string, error) {
	docs, err := documentsDir()
	if err != nil {
		return "", err
	}

	return filepath.Join(docs, appName, "Problem reports"), nil
}

// pcFacts are what the bug report's form asks, as far as this copy, started
// with c, knows.
func pcFacts(c *config, s *liveSettings) string {
	admin := "no"

	switch is, err := runsElevated(); {
	case err != nil:
		admin = "not known"
	case is:
		admin = "yes"
	}

	facts := [][2]string{
		{"SkyDemonConnect", version},
		{"Windows", windowsVersion()},
		{"MSFS 2024", prose.Listed(exexml.Find().Sources())},
		{"Started with", optionsText(c)},
		{"Settings", settingsText(s)},
		{"Run as administrator", admin},
	}

	var b strings.Builder

	for _, fact := range facts {
		if fact[1] == "" {
			fact[1] = "not found"
		}

		b.WriteString(fact[0] + ": " + fact[1] + "\n")
	}

	return b.String()
}

// settingsText are the settings in the file now, e.g. "udp=192.168.1.5".
func settingsText(s *liveSettings) string {
	if s == nil {
		return "not known"
	}

	values, _, err := readSettings(s.dir)
	if err != nil {
		return "can't be read"
	}

	out := make([]string, 0, len(values))
	for name, value := range values {
		out = append(out, name+"="+value)
	}

	if len(out) == 0 {
		return "the defaults"
	}

	slices.Sort(out)

	return strings.Join(out, ", ")
}

// secretsIn are the openAIP key and the SimBrief user set up in dir, or in the
// environment, each as written there, also one that isn't valid.
func secretsIn(dir string, getenv func(string) string) []string {
	out := []string{openAIPEnvKey(getenv)}

	for _, name := range []string{openAIPKeyFile, simbriefimport.UserFile} {
		if dir == "" {
			continue
		}

		text, err := userfolders.ReadAppFile(filepath.Join(dir, name))
		if err == nil {
			out = append(out, userfolders.FirstLine(text))
		}
	}

	return slices.DeleteFunc(out, func(s string) bool { return len(s) < minSecret })
}

// forTray is save for the tray's Save a problem report, in the background by
// run: what it tells goes to report, or, once saved, to saved, with the
// folder, which the tray offers to open.
func (p *problemReport) forTray(
	run func(work func() (string, bool), report func(string, bool)) bool,
) func(func(string, bool), func(string, string)) {
	return func(report func(string, bool), saved func(string, string)) {
		run(func() (string, bool) {
			text, folder, err := p.save()
			if err != nil {
				p.log.Printf("tray: problem report: %v", err)

				return reportFailedText + prose.FullStop(err) +
					userfolders.BlockedText(err, folder, p.docs), true
			}

			saved(text, folder)

			return "", false
		}, report)
	}
}

// save saves the report, copies its facts and returns what to tell, and the
// folder, also with an error, "" where that is what is missing.
func (p *problemReport) save() (string, string, error) {
	folder, err := p.dir()
	if err != nil {
		return "", "", err
	}

	facts := p.hidden(p.facts())

	data, err := p.zip(facts)
	if err == nil {
		err = os.MkdirAll(folder, fileio.DirMode)
	}

	if err != nil {
		return "", folder, err
	}

	base := reportBase + p.now().Format("2006-01-02 1504")

	name, err := fileio.SaveFirstFree(folder, fileio.Copies(base, ".zip"), data, nil, nil)
	if err != nil {
		return "", folder, fmt.Errorf("save: %w", err)
	}

	p.log.Printf("tray: problem report saved as %s", filepath.Join(folder, name))

	where := reportCopiedText

	err = p.copyText(strings.ReplaceAll(facts, "\n", "\r\n"))
	if err != nil {
		p.log.Printf("tray: problem report's facts not copied: %v", err)

		where = reportInZipText
	}

	return fmt.Sprintf(reportSavedText, name, folder, where), folder, nil
}

// zip is the zip of the logs there are and of facts, to which a log that can't
// be read is added.
func (p *problemReport) zip(facts string) ([]byte, error) {
	var b bytes.Buffer

	w := zip.NewWriter(&b)

	put := func(name, text string) error {
		f, err := w.CreateHeader(&zip.FileHeader{
			Name: name, Method: zip.Deflate, Modified: p.now(),
		})
		if err == nil {
			_, err = f.Write([]byte(text))
		}

		if err != nil {
			return fmt.Errorf("zip %s: %w", name, err)
		}

		return nil
	}

	for _, folder := range p.folders {
		for _, name := range logfile.Names() {
			text, err := fileio.ReadRegularFileAtMost(filepath.Join(folder.dir, name), maxReportLog)

			switch {
			case errors.Is(err, fs.ErrNotExist):
				continue
			case err != nil:
				facts += p.hidden(fmt.Sprintf("Not read: %s, %s: %s\n", name, folder.name,
					prose.OneLineErr(err)))

				continue
			}

			err = put(folder.name+"/"+name, p.hidden(string(text)))
			if err != nil {
				return nil, err
			}
		}
	}

	err := put(reportFacts, strings.ReplaceAll(facts, "\n", "\r\n"))
	if err == nil {
		err = w.Close()
	}

	if err != nil {
		return nil, fmt.Errorf("make the zip: %w", err)
	}

	return b.Bytes(), nil
}

// hidden is text without the user's folders and the secrets: a log of an older
// version may have more of them than one of this.
func (p *problemReport) hidden(text string) string {
	text = p.hide(text)
	for _, secret := range p.secrets() {
		text = withoutWord(text, secret)
	}

	return text
}

// withoutWord is text with word, in any case of its ASCII letters, as
// "[hidden]" where it stands alone: neither a letter nor a digit is before it
// or after it, as in a SimBrief airframe's ID, which begins with the pilot's.
func withoutWord(text, word string) string {
	var b strings.Builder

	lower, wanted := lowerASCII(text), lowerASCII(word)
	from := 0

	for look := 0; ; {
		i := strings.Index(lower[look:], wanted)
		if i < 0 {
			break
		}

		start, end := look+i, look+i+len(wanted)
		before, _ := utf8.DecodeLastRuneInString(text[:start])
		after, _ := utf8.DecodeRuneInString(text[end:])

		if isWordRune(before) || isWordRune(after) {
			look = start + 1

			continue
		}

		b.WriteString(text[from:start] + "[hidden]")
		from, look = end, end
	}

	return b.String() + text[from:]
}

func isWordRune(r rune) bool {
	return r != utf8.RuneError && (unicode.IsLetter(r) || unicode.IsDigit(r))
}

// lowerASCII is text with its ASCII letters in lower case, each byte where it
// was.
func lowerASCII(text string) string {
	out := []byte(text)
	for i, c := range out {
		if c >= 'A' && c <= 'Z' {
			out[i] = c + 'a' - 'A'
		}
	}

	return string(out)
}
