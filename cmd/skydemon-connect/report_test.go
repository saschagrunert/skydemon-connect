package main

import (
	"archive/zip"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testReport is a report of the logs next to an exe and in the app's folder,
// whose zip goes into dir, with the facts last copied in copied.
func testReport(t *testing.T, copied *string) (*problemReport, string, string, string) {
	t.Helper()

	root := t.TempDir()
	next, app, dir := filepath.Join(root, "exe"), filepath.Join(root, "app"),
		filepath.Join(root, "Problem reports")

	for _, folder := range []string{next, app} {
		err := os.Mkdir(folder, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	return &problemReport{
		log:     testutil.Log(t),
		folders: logFolders(filepath.Join(next, "x.exe"), filepath.Join(next, "x.log"), app),
		facts:   func() string { return "SkyDemonConnect: v1\nSettings: skydemon-dir=" + root + "\n" },
		hide:    func(text string) string { return strings.ReplaceAll(text, root, "%ROOT%") },
		secrets: func() []string { return []string{"pilot7", "KEY123"} },
		dir:     func() (string, error) { return dir, nil },
		docs:    func() (string, error) { return root, nil },
		copyText: func(text string) error {
			*copied = text

			return nil
		},
		now: func() time.Time { return time.Date(2027, 1, 2, 15, 4, 5, 0, time.UTC) },
	}, next, app, dir
}

// write writes text into the file name of dir.
func write(t *testing.T, dir, name, text string) {
	t.Helper()

	err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600)
	if err != nil {
		t.Fatal(err)
	}
}

// zipped are the texts of the files in the zip at path, by their names.
func zipped(t *testing.T, path string) map[string]string {
	t.Helper()

	r, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = r.Close() }()

	out := map[string]string{}

	for _, f := range r.File {
		in, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}

		b, err := io.ReadAll(in)
		if err != nil {
			t.Fatal(err)
		}

		out[f.Name] = string(b)
	}

	return out
}

// Save a problem report saves the logs of both folders and the facts as one
// zip, without the user's folders, the openAIP key and the SimBrief user,
// copies the facts, and says so; each click makes a file of its own.
func TestProblemReport(t *testing.T) {
	t.Parallel()

	var copied string

	p, next, app, dir := testReport(t, &copied)
	write(t, next, "SkyDemonConnect.log", "now of Pilot7, airframe pilot7x_1, key KEY123")
	write(t, next, "SkyDemonConnect.previous.log", "before "+next)
	write(t, next, "other.log", "another program's")
	write(t, app, "SkyDemonConnect.crash.log", "crashed")

	// A log that isn't a file is told of.
	err := os.Mkdir(filepath.Join(app, "SkyDemonConnect.log"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	text, folder, err := p.save()
	if err != nil || folder != dir || !strings.HasPrefix(text, "Saved Problem report 2027-01-02 "+
		"1504.zip in "+dir+". Attach it to your bug report on GitHub: what its form asks") {
		t.Fatalf("%q in %q, %v", text, folder, err)
	}

	got := zipped(t, filepath.Join(dir, "Problem report 2027-01-02 1504.zip"))
	facts := got["about this PC.txt"]
	delete(got, "about this PC.txt")

	want := map[string]string{
		"next to the exe/SkyDemonConnect.log":          "now of [hidden], airframe pilot7x_1, key [hidden]",
		"next to the exe/SkyDemonConnect.previous.log": "before " + filepath.Join("%ROOT%", "exe"),
		"in LOCALAPPDATA/SkyDemonConnect.crash.log":    "crashed",
	}
	if len(got) != len(want) {
		t.Errorf("files %v", got)
	}

	for name, text := range want {
		if got[name] != text {
			t.Errorf("%s: %q, want %q", name, got[name], text)
		}
	}

	const told = "SkyDemonConnect: v1\r\nSettings: skydemon-dir=%ROOT%\r\n"
	if copied != told || !strings.HasPrefix(facts,
		told+"Not read: SkyDemonConnect.log, in LOCALAPPDATA: ") {
		t.Errorf("facts %q, copied %q", facts, copied)
	}

	// The clipboard taken: the zip has them.
	p.copyText = func(string) error { return errTestClipboard }

	text, _, err = p.save()
	if err != nil || !strings.HasPrefix(text, "Saved Problem report 2027-01-02 1504 (2).zip in ") ||
		!strings.Contains(text, "GitHub; about this PC.txt in it has what its form asks") {
		t.Errorf("not copied: %q, %v", text, err)
	}
}

// What the tray tells of a report saved, and of one that couldn't be.
func TestProblemReportForTray(t *testing.T) {
	t.Parallel()

	var copied, told string

	p, _, _, dir := testReport(t, &copied)
	now := func(work func() (string, bool), report func(string, bool)) bool {
		report(work())

		return true
	}
	report := func(text string, isErr bool) {
		if text != "" && isErr {
			told = text
		}
	}
	saved := func(_, folder string) { told = folder }

	p.forTray(now)(report, saved)

	if told != dir {
		t.Errorf("saved: %q", told)
	}

	p.dir = func() (string, error) { return "", errTestDocuments }
	p.forTray(now)(report, saved)

	if told != "Couldn't save the problem report: no Documents folder." {
		t.Errorf("no folder: %q", told)
	}
}

// Each folder of logs is there once, and the app's own called so.
func TestLogFolders(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	exe, app := filepath.Join(root, "exe", "x.exe"), filepath.Join(root, "app")

	for _, tc := range []struct {
		exe, log, app string
		want          []string
	}{
		{exe, filepath.Join(root, "exe", "x.log"), app, []string{"next to the exe", "in LOCALAPPDATA"}},
		{exe, filepath.Join(app, "x.log"), app, []string{"next to the exe", "in LOCALAPPDATA"}},
		{"", filepath.Join(app, "x.log"), app, []string{"in LOCALAPPDATA"}},
		{exe, "", "", []string{"next to the exe"}},
	} {
		folders := logFolders(tc.exe, tc.log, tc.app)
		got := make([]string, 0, len(folders))

		for _, f := range folders {
			got = append(got, f.name)
		}

		if !slices.Equal(got, tc.want) {
			t.Errorf("%q, %q, %q: %q, want %q", tc.exe, tc.log, tc.app, got, tc.want)
		}
	}
}

// The facts are what the bug report's form asks, the settings in the file
// among them.
func TestPCFacts(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	c := flags(t, "-auto")
	s := newLiveSettings(c, dir, testutil.Log(t))

	if got := settingsText(s); got != "the defaults" {
		t.Errorf("no file: %q", got)
	}

	write(t, dir, settingsfile.Name, "udp = 192.168.1.5\nupdates = off\n")

	// CI's Windows is one.
	admin := "no"

	is, err := runsElevated()
	if err == nil && is {
		admin = "yes"
	}

	got := pcFacts(c, s)
	for _, want := range []string{
		"SkyDemonConnect: " + version + "\n", "Windows: ", "MSFS 2024: ", "Started with: ",
		"Settings: udp=192.168.1.5, updates=off\n", "Run as administrator: " + admin + "\n",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("without %q:\n%s", want, got)
		}
	}
}

// The secrets are the key of the environment, and what the key's and the user's
// file have, also where that isn't valid, but for one too short.
func TestSecretsIn(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	getenv := func(string) string { return " env-key " }
	none := func(string) string { return "" }

	write(t, dir, "openaip-key.txt", "file-key\r\n")
	write(t, dir, "simbrief-user.txt", "Some Pilot\nand more")

	if got := secretsIn(dir, getenv); !slices.Equal(got,
		[]string{"env-key", "file-key", "Some Pilot"}) {
		t.Errorf("secrets %q", got)
	}

	write(t, dir, "simbrief-user.txt", "ab")

	if got := secretsIn(dir, none); !slices.Equal(got, []string{"file-key"}) {
		t.Errorf("a short one: %q", got)
	}

	if got := secretsIn("", none); len(got) != 0 {
		t.Errorf("none: %q", got)
	}
}

// A word is hidden in any case where it stands alone, and no part of another
// is.
func TestWithoutWord(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ text, want string }{
		{"user 1234: 1234_170 is 12345, a1234", "user [hidden]: [hidden]_170 is 12345, a1234"},
		{"1234", "[hidden]"},
		{"ü1234 ü 1234ü 1234", "ü1234 ü 1234ü [hidden]"},
		{"1234 1234", "[hidden] [hidden]"},
		{"", ""},
	} {
		if got := withoutWord(tc.text, "1234"); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.text, got, tc.want)
		}
	}

	if got := withoutWord("for SASCHA", "Sascha"); got != "for [hidden]" {
		t.Errorf("case: %q", got)
	}
}
