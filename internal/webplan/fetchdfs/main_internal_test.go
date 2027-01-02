package main

import (
	"crypto/sha512"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// testSite is DFS's site with a file for each data set, whose checksums are those
// of what sums says it has.
func testSite(files, sums map[string]string) http.Handler {
	leaf := func(name, file string) string {
		return fmt.Sprintf(`{"type":"leaf","name":%q,"releases":[`+
			`{"type":"Excel","filename":"other.xlsx"},`+
			`{"type":"AIXM 5.1","filename":%q,"checksum":{"type":"sha512","value":"%x"}}]}`,
			name, file, sha512.Sum512([]byte(sums[file])))
	}
	later := `{"Amdt":1,"Metadata":{"datasets":[` + leaf("ED Waypoints", "next.xml") + `]}}`
	meta := `{"Amdts":[{"Amdt":0,"Metadata":{"datasets":[{"type":"group","name":"AIP data set",` +
		`"items":[` + leaf("ED Waypoints", "way 1.xml") + `,` + leaf("ED Navaids", "aids.xml") +
		`,` + leaf("ED Obstacles Area 1", "obstacles.xml") +
		`,` + leaf("ED AirportHeliport", "fields.xml") + `,` + leaf("ED Runway", "runways.xml") +
		`]}]}},` + later + `]}`

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, ok := files[strings.TrimPrefix(r.URL.Path, "/0/")]

		switch {
		case r.URL.Path == "/":
			_, _ = fmt.Fprint(w, meta)
		case ok:
			_, _ = fmt.Fprint(w, body)
		default:
			http.NotFound(w, r)
		}
	})
}

// fetched runs it with the site, and gives the folder it wrote into.
func fetched(t *testing.T, site http.Handler) (string, error) {
	t.Helper()

	server := httptest.NewServer(site)
	t.Cleanup(server.Close)

	dir := filepath.Join(t.TempDir(), "dfs")

	return dir, run(
		t.Context(),
		&client{
			URL:   server.URL + "/",
			Pages: server.URL + "/0/config.js",
			Wait:  0,
			http:  server.Client(),
		},
		dir,
	)
}

func testFiles() map[string]string {
	return map[string]string{
		"way 1.xml": "<way/>", "aids.xml": "<aids/>", "obstacles.xml": "<masts/>",
		"fields.xml": "<fields/>", "runways.xml": "<runways/>", "config.js": "const a=[]",
	}
}

// The files of the cycle now are written as they came, also where a first try
// fails.
func TestRun(t *testing.T) {
	t.Parallel()

	site, asked := testSite(testFiles(), testFiles()), 0

	dir, err := fetched(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		if asked == 1 {
			w.WriteHeader(http.StatusBadGateway)

			return
		}

		site.ServeHTTP(w, r)
	}))
	if err != nil {
		t.Fatal(err)
	}

	for name, want := range map[string]string{
		"waypoints.xml": "<way/>", "navaids.xml": "<aids/>", "obstacles.xml": "<masts/>",
		"airfields.xml": "<fields/>", "runways.xml": "<runways/>", "aip.js": "const a=[]",
	} {
		got, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(got) != want {
			t.Errorf("%s: %q, %v", name, got, err)
		}
	}
}

// Without the list of the AIP's pages there is all else.
func TestRunWithoutPages(t *testing.T) {
	t.Parallel()

	files := testFiles()
	delete(files, "config.js")

	dir, err := fetched(t, testSite(files, files))
	if err != nil {
		t.Fatal(err)
	}

	for name, want := range map[string]bool{"runways.xml": true, "aip.js": false} {
		_, err := os.Stat(filepath.Join(dir, name))
		if (err == nil) != want {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// Where a file is missing, damaged or not listed nothing is written.
func TestRunErrors(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		site http.Handler
		want error
	}{
		"damaged": {testSite(testFiles(), map[string]string{"way 1.xml": "<way/>"}), errSum},
		"missing": {testSite(map[string]string{"aids.xml": "<aids/>"}, testFiles()), errStatus},
		"unlisted": {http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = fmt.Fprint(w, `{"Amdts":[]}`)
		}), errNoSet},
	} {
		dir, err := fetched(t, tc.site)
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}

		_, err = os.Stat(dir)
		if !os.IsNotExist(err) {
			t.Errorf("%s: something was written: %v", name, err)
		}
	}

	_, err := fetched(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = fmt.Fprint(w, "<html>")
	}))
	if err == nil {
		t.Error("no error without metadata")
	}
}
