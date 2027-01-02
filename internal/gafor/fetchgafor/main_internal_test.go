package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json/v2"
	"errors"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// now is some time after the run of 9 UTC began, which isn't there yet.
func now() time.Time { return time.Date(2027, 1, 2, 9, 50, 0, 0, time.UTC) }

// field is a file as DWD has it for a field that is the same in all of four
// cells, see internal/grib.
func field(value float32) []byte {
	order := binary.BigEndian
	section := func(number byte, size int) []byte {
		out := make([]byte, size)
		order.PutUint32(out, uint32(size))
		out[4] = number

		return out
	}
	grid, packing, bitmap := section(3, 72), section(5, 25), section(6, 6)
	order.PutUint32(grid[6:], 4)
	order.PutUint32(packing[5:], 4)
	order.PutUint16(packing[9:], 42)
	order.PutUint32(packing[11:], math.Float32bits(value))

	bitmap[5] = 255

	body := bytes.Join([][]byte{grid, packing, bitmap, section(7, 5), []byte("7777")}, nil)
	head := []byte("GRIB\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00")
	order.PutUint64(head[8:], uint64(len(head)+len(body)))

	return append(head, body...)
}

// dwd has the model's run of 6 UTC: clouds at 1,000 m, and at 300 m from 12
// hours after it began on. wrong, which may be nil, answers instead where it
// says so.
type dwd struct {
	t     *testing.T
	wrong func(w http.ResponseWriter, path string) bool
	mutex sync.Mutex
}

func (d *dwd) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	d.mutex.Lock()
	defer d.mutex.Unlock()

	path := strings.TrimPrefix(r.URL.Path, "/")
	if d.wrong != nil && d.wrong(w, path) {
		return
	}

	name, hour, ok := strings.Cut(path, "/r/2027-01-02T06:00/s/")
	if !ok {
		http.NotFound(w, r)

		return
	}

	values := map[string]float32{
		ceiling: 1000, humidity: 60, cloud: 0, rain: 0, snow: 0, weather: 0,
		latitude: 50, longitude: 8, ground: 100,
	}

	value, ok := values[name]
	if !ok {
		d.t.Errorf("asked for %s", path)
	}

	if name == ceiling && hour >= "PT012" {
		value = 300
	}

	_, _ = w.Write(field(value))
}

// fetched runs it with what wrong changes, where there is a GAFOR of the run has
// already, and gives what it wrote.
func fetched(
	t *testing.T, has time.Time, wrong func(w http.ResponseWriter, path string) bool,
) ([]byte, error) {
	t.Helper()

	server := httptest.NewServer(&dwd{t: t, wrong: wrong})
	t.Cleanup(server.Close)

	dir := t.TempDir()
	from, file := filepath.Join(dir, "places.json"), filepath.Join(dir, "out", "gafor.json")

	err := os.WriteFile(from, []byte(`[{"country":"DE","nr":"45","name":"Made up",`+
		`"refFt":1000,"ring":[[7,49],[9,49],[9,51],[7,51]]}]`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = run(
		t.Context(),
		&client{URL: server.URL + "/", Wait: 0, http: server.Client()},
		now(), has, from, file,
	)
	data, _ := os.ReadFile(file)

	return data, err
}

// The run that is there as a whole is taken, in periods of two hours from an
// even one on, also where a first try fails.
func TestRun(t *testing.T) {
	t.Parallel()

	failed := false

	data, err := fetched(t, time.Time{}, func(w http.ResponseWriter, _ string) bool {
		if failed {
			return false
		}

		failed = true

		w.WriteHeader(http.StatusBadGateway)

		return true
	})
	if err != nil {
		t.Fatal(err)
	}

	var got forecast

	err = json.Unmarshal(data, &got)
	if err != nil {
		t.Fatal(err)
	}

	start := `{"run":"2027-01-02T06:00:00Z","from":"2027-01-02T08:00:00Z","hours":2,` +
		`"places":{"DE45":[{`
	if !strings.HasPrefix(string(data), start) {
		t.Errorf("got %.120s", data)
	}

	// From 8 UTC until 6 UTC two days later.
	all := got.Places["DE45"]
	if len(all) != 23 {
		t.Fatalf("%d periods", len(all))
	}

	// The clouds come down at 18 UTC, the end of the fifth and the start of the
	// sixth. Of the fifth, that is a third.
	want := []string{"O", "O", "O", "O", "X", "X"}
	for i, class := range want {
		if all[i].Class != class {
			t.Errorf("period %d: got %+v, want %s", i, all[i], class)
		}
	}

	if up := all[0].CeilingFt; up == nil || *up != 2200 || all[0].VisibilityM != 10_000 {
		t.Errorf("got %+v", all[0])
	}
}

// A GAFOR is made once of each run: what isn't newer is never asked for.
func TestRunAgain(t *testing.T) {
	t.Parallel()

	// The run there is, and how the ones it is asked about after it began.
	six := time.Date(2027, 1, 2, 6, 0, 0, 0, time.UTC)

	tests := map[string]struct {
		has  time.Time
		made bool
		// asked are the runs asked for.
		asked []string
	}{
		"the one before": {six.Add(-every), true, []string{"T06:00", "T09:00"}},
		"the same":       {six, false, []string{"T09:00"}},
		"a later one":    {six.Add(every), false, nil},
	}

	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			asked := map[string]bool{}

			data, err := fetched(t, test.has, func(_ http.ResponseWriter, path string) bool {
				_, rest, _ := strings.Cut(path, "/r/2027-01-02")
				asked[strings.SplitN(rest, "/", 2)[0]] = true

				return false
			})
			if err != nil {
				t.Error(err)
			}

			if (data != nil) != test.made {
				t.Errorf("wrote %.80s", data)
			}

			if got := slices.Sorted(maps.Keys(asked)); !slices.Equal(got, test.asked) {
				t.Errorf("asked for %v, want %v", got, test.asked)
			}
		})
	}

	// Where there was no run for longer than it looks back, that is told.
	none := func(w http.ResponseWriter, _ string) bool {
		w.WriteHeader(http.StatusNotFound)

		return true
	}

	_, err := fetched(t, now().Add(-runs*every), none)
	if !errors.Is(err, errNoRun) {
		t.Errorf("got %v, want %v", err, errNoRun)
	}
}

// The run there is a GAFOR of is an argument that may be left out or empty.
func TestHasOf(t *testing.T) {
	t.Parallel()

	files := []string{"fetchgafor", "places.json", "gafor.json"}

	tests := map[string]struct {
		all  []string
		want time.Time
		ok   bool
	}{
		"none":     {files, time.Time{}, true},
		"empty":    {append(slices.Clone(files), ""), time.Time{}, true},
		"a run":    {append(slices.Clone(files), "2027-01-02T09:50:00Z"), now(), true},
		"no time":  {append(slices.Clone(files), "yesterday"), time.Time{}, false},
		"too few":  {files[:2], time.Time{}, false},
		"too many": {append(slices.Clone(files), "", ""), time.Time{}, false},
	}

	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, err := hasOf(test.all)
			if !got.Equal(test.want) || (err == nil) != test.ok {
				t.Errorf("got %v, %v", got, err)
			}
		})
	}
}

// Nothing is written of a run that isn't whole, or that nobody can read.
func TestRunFails(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		wrong func(w http.ResponseWriter, path string) bool
		want  error
	}{
		"no run": {func(w http.ResponseWriter, _ string) bool {
			w.WriteHeader(http.StatusNotFound)

			return true
		}, errNoRun},
		"an hour missing": {func(w http.ResponseWriter, path string) bool {
			is := strings.Contains(path, "PT020") && strings.Contains(path, "T06:00")
			if is {
				w.WriteHeader(http.StatusNotFound)
			}

			return is
		}, errNone},
		"an error each time": {func(w http.ResponseWriter, _ string) bool {
			w.WriteHeader(http.StatusForbidden)

			return true
		}, errStatus},
		"no field": {func(w http.ResponseWriter, _ string) bool {
			_, _ = w.Write([]byte("<html>"))

			return true
		}, nil},
	}

	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			data, err := fetched(t, time.Time{}, test.wrong)
			if err == nil || (test.want != nil && !errors.Is(err, test.want)) {
				t.Errorf("got %v, want %v", err, test.want)
			}

			if data != nil {
				t.Errorf("wrote %.80s", data)
			}
		})
	}
}
