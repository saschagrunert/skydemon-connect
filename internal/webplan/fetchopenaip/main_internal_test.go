package main

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const testKey = "a-made-up-key"

func testDay() time.Time { return time.Date(2026, time.June, 20, 1, 2, 3, 0, time.UTC) }

// testClient is a client of a server that answers with handler, without waits.
func testClient(t *testing.T, handler http.HandlerFunc) *client {
	t.Helper()

	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)

	c := newClient(server.URL+"/", testKey)
	c.Gap, c.Wait, c.Longest = 0, 0, 0

	return c
}

// answer is a page of a list of total items, each by its number.
func answer(w http.ResponseWriter, total, pages int, ids ...int) {
	items := make([]string, 0, len(ids))
	for _, id := range ids {
		items = append(items, fmt.Sprintf(`{"_id":"%d","name":"Ä"}`, id))
	}

	_, _ = fmt.Fprintf(w, `{"page":1,"totalCount":%d,"totalPages":%d,"items":[%s]}`,
		total, pages, strings.Join(items, ","))
}

// Each list is written whole, of all its pages and with the day, and the key
// goes along in the header alone.
func TestRun(t *testing.T) {
	t.Parallel()

	c := testClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(keyHeader) != testKey || strings.Contains(r.URL.String(), testKey) {
			t.Errorf("the key: %q, %s", r.Header.Get(keyHeader), r.URL)
		}

		query := r.URL.Query()
		if query.Get("sortBy") != "_id" || !strings.HasPrefix(query.Get("fields"), "_id,") {
			t.Errorf("asked for %s", r.URL)
		}

		number, _ := strconv.Atoi(query.Get("page"))
		// The FIS alone, and of all airspaces no frequencies.
		isFIS := r.URL.Path == "/airspaces" && strings.Contains(query.Get("fields"), "frequencies")
		if got := query.Get("type"); (got == "33") != isFIS {
			t.Errorf("asked for %s", r.URL)
		}

		if r.URL.Path == "/airports" {
			answer(w, 3, 3, number)

			return
		}

		answer(w, 1, 1, number)
	})
	dir := filepath.Join(t.TempDir(), "openaip")

	err := run(t.Context(), c, dir, testDay())
	if err != nil {
		t.Fatal(err)
	}

	for name, want := range map[string]int{
		"reporting-points": 1, "airports": 3, "navaids": 1, "airspaces": 1, "fis": 1,
	} {
		data, err := os.ReadFile(filepath.Join(dir, name+".json"))
		if err != nil {
			t.Fatal(err)
		}

		var got struct {
			Fetched string              `json:"fetched"`
			Items   []map[string]string `json:"items"`
		}

		err = json.Unmarshal(data, &got)
		if err != nil || got.Fetched != "2026-06-20" || len(got.Items) != want ||
			got.Items[want-1]["_id"] != strconv.Itoa(want) || got.Items[0]["name"] != "Ä" {
			t.Errorf("%s: %s: %v", name, data, err)
		}
	}
}

// A list that is never whole, an answer that is none, and a refusal leave no
// file, and no error tells the key. What may pass is asked for again.
func TestRunErrors(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		handler func(w http.ResponseWriter, number int)
		want    error
		asked   int32
	}{
		"a wrong key": {
			func(w http.ResponseWriter, _ int) { w.WriteHeader(http.StatusForbidden) },
			errRefused, 1,
		},
		"moved": {func(w http.ResponseWriter, _ int) {
			w.Header().Set("Location", "/elsewhere")
			w.WriteHeader(http.StatusFound)
		}, errRefused, 1},
		"down": {
			func(w http.ResponseWriter, _ int) { w.WriteHeader(http.StatusBadGateway) },
			errStatus, tries,
		},
		"too often": {
			func(w http.ResponseWriter, _ int) { w.WriteHeader(http.StatusTooManyRequests) },
			errStatus, tries,
		},
		"no list": {
			func(w http.ResponseWriter, _ int) { _, _ = w.Write([]byte(`{}`)) }, errNoPage, tries,
		},
		"cut": {
			func(w http.ResponseWriter, _ int) { _, _ = w.Write([]byte(`{"items":[`)) },
			errNoPage, tries,
		},
		"no ID": {func(w http.ResponseWriter, _ int) {
			_, _ = w.Write([]byte(`{"totalCount":1,"totalPages":1,"items":[{}]}`))
		}, errNoPage, 1},
		"none":  {func(w http.ResponseWriter, _ int) { answer(w, 0, 0) }, errNotAll, listTries},
		"fewer": {func(w http.ResponseWriter, _ int) { answer(w, 2, 1, 1) }, errNotAll, listTries},
		"twice": {func(w http.ResponseWriter, _ int) { answer(w, 2, 2, 1) }, errNotAll, 2 * listTries},
		"another count": {
			func(w http.ResponseWriter, number int) { answer(w, 1+number, 2, number) },
			errNotAll, 2 * listTries,
		},
	} {
		var asked atomic.Int32

		c := testClient(t, func(w http.ResponseWriter, r *http.Request) {
			asked.Add(1)

			number, _ := strconv.Atoi(r.URL.Query().Get("page"))
			tc.handler(w, number)
		})
		dir := filepath.Join(t.TempDir(), "openaip")

		err := run(t.Context(), c, dir, testDay())
		if !errors.Is(err, tc.want) || strings.Contains(err.Error(), testKey) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}

		if got := asked.Load(); got != tc.asked {
			t.Errorf("%s: asked %d times, want %d", name, got, tc.asked)
		}

		_, err = os.Stat(dir)
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s: a folder: %v", name, err)
		}
	}

	err := run(t.Context(), newClient(api, " \n"), t.TempDir(), testDay())
	if !errors.Is(err, errNoKey) {
		t.Errorf("without a key: %v", err)
	}
}

// A page that comes at a later try is as good, and a list that changed between
// its pages is asked for anew.
func TestWholeAgain(t *testing.T) {
	t.Parallel()

	var asked atomic.Int32

	c := testClient(t, func(w http.ResponseWriter, r *http.Request) {
		number, _ := strconv.Atoi(r.URL.Query().Get("page"))

		switch asked.Add(1) {
		case 1:
			w.WriteHeader(http.StatusServiceUnavailable)
		case 2:
			answer(w, 3, 2, number)
		default:
			answer(w, 2, 2, number)
		}
	})

	got, err := c.whole(t.Context(), lists()[0])
	if err != nil || len(got) != 2 || asked.Load() != 5 {
		t.Errorf("%s, asked %d times: %v", got, asked.Load(), err)
	}
}
