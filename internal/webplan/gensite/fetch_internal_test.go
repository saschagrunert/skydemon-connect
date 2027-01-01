package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// What a source gives is the page's, and where it gives none, what it gave
// some days before: as it was then, and never as fetched anew.
func TestFetch(t *testing.T) {
	t.Parallel()

	if runtime.GOOS != "linux" {
		t.Skip("tools/ci/fetch.sh runs on GitHub's Linux")
	}

	const (
		down  = "echo half > data/a.json; exit 1"
		stuck = "echo half > data/a.json; sleep 600"
	)

	ago := func(days int) string {
		return "data-0f9e-" + time.Now().UTC().AddDate(0, 0, -days).Format(time.DateOnly)
	}

	for name, tc := range map[string]struct {
		// makes is what make runs, and key that of the cache, empty without.
		makes, key string
		// said and has are what the script says and what the folder has then.
		said, has string
		fetched   bool
	}{
		"the first time":   {"echo new > data/a.json", "", "", "a.json: new", true},
		"newer":            {"echo new > data/a.json", ago(1), "", "a.json: new", true},
		"down":             {down, ago(1), "::warning::", "a.json: old, b.json: old", false},
		"down for a week":  {down, ago(7), "::warning::", "a.json: old, b.json: old", false},
		"down for longer":  {down, ago(9), "::error::", "", false},
		"down, first time": {down, "", "::error::", "", false},
		"no day":           {down, "data-0f9e", "::error::", "", false},
		"stuck":            {stuck, ago(1), "::warning::", "a.json: old, b.json: old", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			folder := filepath.Join(dir, "data")

			write(t, filepath.Join(dir, "bin", "make"),
				"#!/bin/sh\n[ \"$1\" = web-data ] || exit 3\nmkdir -p data\n"+tc.makes+"\n")

			if tc.key != "" {
				write(t, filepath.Join(folder, "a.json"), "old\n")
				write(t, filepath.Join(folder, "b.json"), "old\n")
			}

			limit := "5m"
			if tc.makes == stuck {
				limit = "1s"
			}

			said, set, err := fetch(t, dir, tc.key, limit)

			if good := tc.has != ""; (err == nil) != good || !strings.Contains(said, tc.said) ||
				(tc.said == "" && strings.Contains(said, "::")) {
				t.Errorf("%v, %s", err, said)
			}

			if (set == "fetched=true\n") != tc.fetched || (set == "") == tc.fetched {
				t.Errorf("set %q", set)
			}

			if got := content(t, folder); err == nil && got != tc.has {
				t.Errorf("the folder has %q, want %q", got, tc.has)
			}
		})
	}
}

// fetch runs tools/ci/fetch.sh in dir, with the make in its folder bin and
// limit as its LIMIT, and returns what it says, what it sets, and its error.
func fetch(t *testing.T, dir, key, limit string) (string, string, error) {
	t.Helper()

	path, err := filepath.Abs(root + "/tools/ci/fetch.sh")
	if err != nil {
		t.Fatal(err)
	}

	outputs := filepath.Join(dir, "output")

	//nolint:gosec // the script under test
	cmd := exec.CommandContext(t.Context(), path, "web-data", "data")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "PATH="+filepath.Join(dir, "bin")+":"+os.Getenv("PATH"),
		"BEFORE="+key, "LIMIT="+limit, "GITHUB_OUTPUT="+outputs)

	said, err := cmd.CombinedOutput()
	set, _ := os.ReadFile(outputs)

	return string(said), string(set), err
}

// write writes a file that may be run, and its folder.
func write(t *testing.T, path, text string) {
	t.Helper()

	err := os.MkdirAll(filepath.Dir(path), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(path, []byte(text), 0o700)
	if err != nil {
		t.Fatal(err)
	}
}

// content is each file of a folder with its text.
func content(t *testing.T, folder string) string {
	t.Helper()

	entries, _ := os.ReadDir(folder)
	texts := make([]string, 0, len(entries))

	for _, entry := range entries {
		text, err := os.ReadFile(filepath.Join(folder, entry.Name()))
		if err != nil {
			t.Fatal(err)
		}

		texts = append(texts, entry.Name()+": "+strings.TrimSpace(string(text)))
	}

	return strings.Join(texts, ", ")
}
